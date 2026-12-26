import { getUser } from "@/core/auth";
import { tightenCart } from "@/core/cart";
import { getDb } from "@/core/db";
import { AppError } from "@/core/errors";
import { basicTurn } from "./basic";
import { asksForReview, cuisinesForNow, isAffirmative, mergeStated, needsClarification } from "./intent";
import { configuredModels, costUsd, llmTurn, noteFailure, type NamedModel } from "./llm";
import { Toolbox } from "./toolbox";
import type { ChatMessage, ConversationState, GenieEvent, Mode, TraceStep } from "./types";

const newState = (): ConversationState => ({ turn: 0, ledger: { avoid: [] }, asked: false, pending: null, options: [] });

async function load(userId: string, id?: string) {
  const db = await getDb();
  if (id) {
    const { rows } = await db.query("SELECT id, state, messages FROM conversations WHERE id=$1 AND user_id=$2", [id, userId]);
    if (!rows[0]) throw new AppError("NO_CONVERSATION", "That conversation does not exist.", 404);
    return { id, state: rows[0].state as ConversationState, messages: rows[0].messages as ChatMessage[] };
  }
  const state = newState();
  const { rows } = await db.query("INSERT INTO conversations (user_id, state, messages) VALUES ($1,$2,'[]') RETURNING id", [userId, JSON.stringify(state)]);
  return { id: rows[0]!.id as string, state, messages: [] as ChatMessage[] };
}

export async function latestConversation(userId: string) {
  const { rows } = await (await getDb()).query("SELECT id, messages FROM conversations WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 1", [userId]);
  return rows[0] ? { id: rows[0].id as string, messages: rows[0].messages as ChatMessage[] } : null;
}

const CLAIMS_ORDERED = /\b(?:order (?:has been |is |was )?(?:placed|confirmed)|placed (?:your|the) order|ordered (?:it|that) for you)\b/i;

/**
 * One user message in, a stream of events out. The order of the branches is the safety argument:
 * a "yes" is handled by code, an unclear request by code, and only the rest reaches a model, which has no
 * place_order tool. Whatever path ran, a changed cart always ends in a preview.
 */
export async function* runTurn(userId: string, message: string, conversationId?: string, models: NamedModel[] = configuredModels(), confirms?: string): AsyncGenerator<GenieEvent> {
  const started = Date.now();
  const user = await getUser(userId);
  const chat = await load(userId, conversationId);
  yield { type: "start", conversation_id: chat.id };

  const state = chat.state;
  state.turn++;
  state.ledger = mergeStated(state.ledger, message);
  const question = chat.messages.at(-1)?.text ?? ""; // what a bare "yes" would be answering
  chat.messages.push({ role: "user", text: message });

  const box = await Toolbox.open(userId, state);
  const reply: ChatMessage = { role: "assistant", text: "" };
  let mode: Mode = "code";
  let modelName: string | null = null;
  let tokens = { input: 0, output: 0, cost: 0 };

  const say = (delta: string): GenieEvent => {
    reply.text += delta;
    return { type: "text", delta };
  };
  const step = async function* (name: string, args: Record<string, unknown> = {}) {
    yield { type: "tool_start", step: { id: `call_${box.trace.length + 1}`, name, args } } as GenieEvent;
    const r = await box.run(name, args);
    yield { type: "tool_end", step: r.step } as GenieEvent;
    return r;
  };

  try {
    if (box.cart.items.length) {
      // Rules stated in this chat also cover dishes already in the cart, including ones another app or a friend added.
      // Offending dishes leave before anything else happens. With nothing new to apply, this writes nothing.
      const { avoid, diet, max_total } = state.ledger;
      for (const bad of await tightenCart(userId, { diet, allergens: avoid, max_total })) {
        yield* step("update_cart_item", { dish_id: bad.dish_id, quantity: 0 });
        yield say(`I took a dish out of your cart. ${bad.message}\n\n`);
      }
    }
    const unclear = needsClarification(message, { cartEmpty: !box.cart.items.length, hasOptions: state.options.length > 0, alreadyAsked: state.asked });

    // A button names the preview it belongs to. A typed "yes" answers only the message right before it: after
    // "want me to add gulab jamun?", yes must not place the order previewed two messages ago.
    const agreed = isAffirmative(message);
    const confirmed = state.pending && (confirms ? confirms === state.pending.confirmation_id : agreed && state.pending.turn === state.turn - 1);
    const outdatedYes = !confirmed && (confirms || (state.pending && agreed && !question.includes("?")));

    if (state.pending && confirmed) {
      // ---- The only path to an order. The id comes from an earlier turn's preview, never from a model. ----
      const { confirmation_id } = state.pending;
      state.pending = null;
      const r = yield* step("place_order", { confirmation_id });
      if (r.ok && r.data.status === "placed") {
        state.ledger = { avoid: state.ledger.avoid, diet: state.ledger.diet, heard: [] };
        state.options = [];
        yield say(`Order placed. ${r.data.order.restaurant.name} has it, and it should reach you in about ${r.data.order.eta_minutes} minutes. You can cancel until they start cooking.`);
      } else if (r.ok) {
        state.pending = { confirmation_id: r.data.confirmation_id, turn: state.turn };
        reply.second = { confirmation_id: r.data.confirmation_id, total: r.data.total, reasons: r.data.reasons };
        yield { type: "second_confirmation", ...reply.second };
        yield say(`Checking once more before I order. ${r.data.reasons.join(" ")} Do you still want it? Reply yes, or tell me what to change.`);
      } else if (["CONFIRMATION_EXPIRED", "CART_CHANGED", "INVALID_CONFIRMATION"].includes(r.data.error.code) && box.cart.items.length) {
        yield say("Something changed since that preview, so I haven't ordered. Here is the current order.");
        box.cartChanged = true; // fall through to a fresh preview
      } else {
        yield say(`I couldn't place that. ${r.data.error.message}`);
      }
    } else if (outdatedYes && !box.cart.items.length) {
      yield say("Your cart is empty, so there is nothing to order. What would you like?");
    } else if (outdatedYes) {
      yield say("To be sure we mean the same thing, here is the order as it stands now.");
      box.cartChanged = true; // the shared step below previews it
    } else if (asksForReview(message) && box.cart.items.length) {
      yield say("Here is your order as it stands.");
      box.cartChanged = true; // the shared step below previews it
    } else if (unclear) {
      state.asked = true;
      const r = yield* step("search_restaurants", { limit: 20 });
      const byCuisine = new Map<string, string>();
      for (const x of r.ok ? r.data.restaurants : []) if (!byCuisine.has(x.cuisine)) byCuisine.set(x.cuisine, x.matching_dishes[0].name);
      const fitting = [...cuisinesForNow(), ...byCuisine.keys()].filter((c, i, a) => byCuisine.has(c) && a.indexOf(c) === i).slice(0, 3);
      reply.replies = fitting.map((c) => `Order ${byCuisine.get(c)!.replace(/\s*\(.*\)$/, "")}`);
      box.options = [];
      yield say(
        unclear === "refers_to_nothing"
          ? "Your cart is empty, so I'm not sure what to change. Which dish would you like?"
          : "Happy to. What are you in the mood for: a dish, a cuisine, or something light or spicy?",
      );
    } else {
      let done = false;
      for (const m of models) {
        const spoken = reply.text.length;
        try {
          const turn = llmTurn(m, user, chat.messages, state, box);
          let next = await turn.next();
          while (!next.done) {
            if (next.value.type === "text") reply.text += next.value.delta;
            yield next.value;
            next = await turn.next();
          }
          mode = "llm";
          modelName = m.name;
          tokens = { input: next.value.input, output: next.value.output, cost: costUsd(m.name, next.value.input, next.value.output) };
          done = true;
          break;
        } catch (e) {
          console.error(`[genie] ${m.name} failed: ${noteFailure(m.name, e)}`);
          // Reads are safe to repeat, so the next model simply starts the turn again. Once the cart has changed or
          // words have been streamed, a second model could repeat them: keep what is done and stop.
          if (reply.text.length > spoken || box.cartChanged) {
            mode = "llm";
            modelName = m.name;
            if (!box.cartChanged) yield say(`${reply.text ? "\n\n" : ""}I lost my connection halfway. Nothing was ordered. Could you say that again?`);
            done = true;
            break;
          }
        }
      }
      if (!done) {
        mode = "basic";
        const turn = basicTurn(message, state, box);
        let next = await turn.next();
        while (!next.done) {
          yield { type: "tool_start", step: { id: next.value.step.id, name: next.value.step.name, args: next.value.step.args } };
          yield { type: "tool_end", step: next.value.step };
          next = await turn.next();
        }
        yield say(next.value);
      }
      if (CLAIMS_ORDERED.test(reply.text)) yield say("\n\nTo be clear, nothing is ordered until you say yes to a preview.");
    }

    // ---- Whatever happened above, a changed cart is always previewed, and the preview always waits for a later turn. ----
    if (box.cartChanged) {
      state.pending = null;
      yield { type: "cart", cart: box.cart };
      if (box.cart.items.length) {
        const r = yield* step("preview_order");
        if (r.ok) {
          state.pending = { confirmation_id: r.data.confirmation_id, turn: state.turn };
          reply.preview = r.data;
          yield { type: "preview", preview: r.data };
          if (!/(?:shall|should|want me to|do you want).{0,40}(?:place|order)[^.]*\?/i.test(reply.text)) yield say(`${reply.text ? "\n\n" : ""}Shall I place this order?`);
        } else {
          yield say(`${reply.text ? "\n\n" : ""}I can't preview this order yet. ${r.data.error.message}`);
        }
      }
      state.options = [];
    } else if (box.options.length) {
      state.options = box.options;
      reply.options = box.options;
      yield { type: "options", options: box.options };
    }
    if (box.order) {
      reply.order_id = box.order.order_id;
      yield { type: "order", order: box.order };
    }
    if (!reply.text) yield say("I didn't quite get that. Tell me a dish, a cuisine or a budget and I'll find something.");
    if (reply.replies?.length) yield { type: "quick_replies", replies: reply.replies };
  } finally {
    await box.close();
    if (box.trace.length) reply.trace = box.trace.map((t): TraceStep => t);
    chat.messages.push(reply);
    await (await getDb()).query("UPDATE conversations SET state=$2, messages=$3, updated_at=now() WHERE id=$1", [
      chat.id,
      JSON.stringify(state),
      JSON.stringify(chat.messages.slice(-60)),
    ]);
  }
  yield {
    type: "done",
    mode,
    model: modelName,
    ms: Date.now() - started,
    tool_calls: box.trace.length,
    input_tokens: tokens.input,
    output_tokens: tokens.output,
    cost_usd: tokens.cost,
  };
}

