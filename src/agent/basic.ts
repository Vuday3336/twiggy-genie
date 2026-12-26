import { contentTokens, extractConstraints, stem } from "@/core/language";
import { isAffirmative } from "./intent";
import type { Toolbox, ToolResult } from "./toolbox";
import type { ConversationState } from "./types";

/**
 * Rule-based Genie. Used when no model is configured or every model fails, so ordering keeps working through an
 * LLM outage or an exhausted quota. Same MCP tools, same guardrails, plainer conversation. Also the eval baseline.
 */
const VOCABULARY = new Set(
  ("aloo paratha bhel puri butter chicken chettinad kathi roll chilli paneer chocolate brownie chole bhature crab masala dabeli dal makhani egg biryani fried rice " +
    "fish fry fruit custard grilled bowl gulab jamun hyderabadi idli sambar jeera kadai kung pao lemon dosa medu vada millet khichdi mutton mysore tikka salad pani " +
    "pav bhaji peanut chikki prawn curry quinoa rasmalai rava upma rogan josh schezwan sprouts chaat veg dum hakka noodles manchurian thali " +
    "chinese north south indian seafood street desserts healthy").split(" ").map(stem),
);
const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, ek: 1, do: 2, teen: 3 };

function quantityIn(text: string): number | null {
  const m = text.match(/\b(?:for|make (?:it|that|them)|x|order|get|add|want|to)\s+(\d{1,2}|one|two|three|four|five|six|ten)\b(?!\s*(?:min|rs|rupees|₹))/);
  return m ? (NUMBERS[m[1]!] ?? Number(m[1])) : null;
}
const spiceFilters = (text: string) =>
  /\b(?:less spicy|not spicy|mild|non spicy)\b/.test(text) ? { max_spice: 1 } : /\b(?:spicy|teekha|hot)\b/.test(text) ? { min_spice: 3 } : {};

/** Yields each tool result as it lands; returns the reply text. */
export async function* basicTurn(message: string, state: ConversationState, box: Toolbox): AsyncGenerator<ToolResult, string> {
  const text = message.toLowerCase();
  const run = async function* (name: string, args: Record<string, unknown> = {}): AsyncGenerator<ToolResult, ToolResult> {
    const r = await box.run(name, args);
    yield r;
    return r;
  };
  const said = (r: ToolResult, ok: string) => (r.ok ? ok : r.data.error.message);

  if (isAffirmative(message) && state.options[0]) {
    const o = state.options[0];
    return said(yield* run("add_to_cart", { dish_id: o.dish_id }), `Added ${o.name} from ${o.restaurant_name}.`);
  }
  if (/\bcancel\b/.test(text) && /\border\b|^cancel( it)?\W*$/.test(text)) return said(yield* run("cancel_order"), "Done, that order is cancelled.");
  if (/\b(?:track|status|where is|where's|kahan)\b/.test(text)) {
    const r = yield* run("track_order");
    return said(r, `Your order from ${r.data.restaurant?.name} is ${String(r.data.status).toLowerCase().replace(/_/g, " ")}.`);
  }
  if (/\b(?:start over|empty|clear)\b/.test(text)) return said(yield* run("clear_cart"), "Your cart is empty. What would you like?");
  if (/\busual\b/.test(text)) {
    const r = yield* run("get_usual", {});
    const pick = r.ok && r.data.usual.find((u: any) => u.orderable);
    if (!pick) return "I don't have a usual for you yet that I can order right now. Tell me a dish and I'll find it.";
    return said(yield* run("add_to_cart", { dish_id: pick.dish_id, quantity: pick.usual_quantity }), `Added your usual: ${pick.name} from ${pick.restaurant_name}.`);
  }

  // "gluten free" or "allergic to soy" is a rule (already in the ledger), not a dish to look for.
  const dishText = text.replace(/\b(?:allergic to|no|without)\s+[a-z]+(?:\s+(?:and|or)\s+[a-z]+)?|\b[a-z]+[\s-]free\b/g, " ");
  const words = contentTokens(dishText).filter((t) => VOCABULARY.has(t));
  const items = box.cart.items.filter((i) => !i.added_by);
  const mentioned = items.find((i) => words.some((w) => i.name.toLowerCase().split(/\W+/).map(stem).includes(w))) ?? items.at(-1);

  if (mentioned && /\b(?:make (?:it|that|them)|quantity)\b/.test(text)) {
    const n = quantityIn(text);
    if (n) return said(yield* run("update_cart_item", { dish_id: mentioned.dish_id, quantity: n }), `${mentioned.name} is now × ${n}.`);
  }
  if (mentioned && /\b(?:remove|delete|drop)\b/.test(text)) {
    return said(yield* run("update_cart_item", { dish_id: mentioned.dish_id, quantity: 0 }), `Removed ${mentioned.name}.`);
  }
  if (mentioned && /\b(?:swap|replace|change)\b/.test(text)) {
    const wanted = text.split(/\b(?:for|with|to)\b/).slice(1).join(" ");
    const milder = /\bless spicy|milder|mild\b/.test(text);
    const r = yield* run("search_restaurants", {
      restaurant_id: box.cart.restaurant!.id,
      query: contentTokens(wanted).filter((t) => VOCABULARY.has(t)).join(" "),
      ...(milder ? { max_spice: Math.max(0, mentioned.spice_level - 1) } : spiceFilters(wanted)),
    });
    const next = r.ok && r.data.restaurants[0]?.matching_dishes.find((d: any) => d.id !== mentioned.dish_id);
    if (!next) return "I couldn't find a safe swap at the same restaurant, so I left your cart as it is.";
    yield* run("update_cart_item", { dish_id: mentioned.dish_id, quantity: 0 });
    return said(yield* run("add_to_cart", { dish_id: next.id, quantity: mentioned.quantity }), `Swapped ${mentioned.name} for ${next.name}, spice ${next.spice_level} of 5.`);
  }

  const rules = extractConstraints(message);
  const filters = spiceFilters(text);
  const named = text.match(/\bfrom ([a-z. ]+?\d+)\b/)?.[1];
  const unknown = contentTokens(dishText);
  const goAhead =
    !!words.length || !!named || !!Object.keys(filters).length || !!rules.diet || !!rules.avoid.length || !!rules.maxTotal || !!rules.maxEta ||
    /\b(?:light|cheap\w*|quick\w*|fast\w*|sweet|meetha|recommend\w*|anything|whatever|surprise|best|any of (?:those|them)|you (?:choose|pick|decide))\b/.test(text);
  if (!goAhead) {
    if (/^\W*(?:no|nope|nahi|nahin|don'?t|do not|stop|wait|not now)\b/.test(text)) return "Okay, nothing is ordered. Tell me what you'd like instead.";
    if (!unknown.length || /^\W*(?:hi|hello|hey|namaste|thanks|thank you|cool|bye)\b/.test(text)) return "Tell me a dish, a cuisine or a budget and I'll find something that suits you.";
  }

  const quantity = quantityIn(text) ?? 1;
  const limit = state.ledger.max_total;
  const r = yield* run("search_restaurants", {
    ...(named || words.length ? { query: named ?? words.join(" ") } : goAhead ? {} : { query: unknown.join(" ") }),
    ...filters,
    ...(limit ? { max_price: Math.floor(limit / quantity) } : {}),
    limit: 5,
  });
  if (!r.ok) return r.data.error.message;
  const best = r.data.restaurants[0];
  if (best && !/\b(?:show|options|what's good|browse|suggest)\b/.test(text)) {
    const dish = best.matching_dishes[0];
    const added = yield* run("add_to_cart", { dish_id: dish.id, quantity });
    return said(added, `I picked ${dish.name} from ${best.name}: ₹${dish.price}, about ${dish.eta_minutes} minutes, spice ${dish.spice_level} of 5.`);
  }
  if (best) return "Here are the best matches near you. Tell me which one you'd like.";
  if (named && r.data.did_you_mean.length) return `I can't find that restaurant in ${r.data.city}. Did you mean ${r.data.did_you_mean.map((x: any) => x.name).join(" or ")}?`;
  const why =
    r.data.hidden_for_safety.reasons[0] ??
    ((words.length || !goAhead) && !r.data.near_misses.length ? `No open restaurant in ${r.data.city} has ${(words.length ? words : unknown).join(" ")}.` : "Nothing matches all of that right now.");
  return r.data.alternatives.length ? `${why} These are safe for you instead. Want one of them?` : `${why} Try a different dish or a higher limit.`;
}
