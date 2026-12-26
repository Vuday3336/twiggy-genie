import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { describe, expect, it } from "vitest";
import { runTurn } from "@/agent/genie";
import { applyLedger, isAffirmative, needsClarification } from "@/agent/intent";
import type { GenieEvent } from "@/agent/types";
import type { User } from "@/core/auth";
import { createGroupLink, groupView, guestAdd } from "@/core/group";
import { connect, findDish, newUser, orderCount } from "./helpers";

type Move = { tool: string; args: object } | { text: string };

/** A model that plays a fixed script, so we can test what happens when it misbehaves. */
function scripted(...moves: Move[]) {
  let i = 0;
  const seen: any[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (options: any) => {
      seen.push(options);
      const move = moves[i++] ?? { text: "ok" };
      const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
      const chunks: any[] =
        "tool" in move
          ? [{ type: "tool-call", toolCallId: `t${i}`, toolName: move.tool, input: JSON.stringify(move.args) }, { type: "finish", finishReason: { unified: "tool-calls", raw: "" }, usage }]
          : [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: move.text }, { type: "text-end", id: "1" }, { type: "finish", finishReason: { unified: "stop", raw: "" }, usage }];
      return { stream: simulateReadableStream({ chunks }) };
    },
  } as any);
  return { models: [{ name: "mock", model }], seen };
}

function chat(user: User) {
  let id: string | undefined;
  return async (message: string, models: any[] = [], confirms?: string) => {
    const events: GenieEvent[] = [];
    for await (const e of runTurn(user.id, message, id, models, confirms)) events.push(e);
    const start = events.find((e) => e.type === "start");
    if (start?.type === "start") id = start.conversation_id;
    return {
      events,
      text: events.map((e) => (e.type === "text" ? e.delta : "")).join(""),
      types: events.map((e) => e.type),
      tools: events.flatMap((e) => (e.type === "tool_end" ? [e.step] : [])),
      preview: events.flatMap((e) => (e.type === "preview" ? [e.preview] : []))[0],
    };
  };
}

describe("isAffirmative", () => {
  it.each(["yes", "Yes!", "yes please", "haan kar do", "ok place it", "go ahead", "confirm", "haan bhai", "yes, place the order", "yes, i want it", "yes i confirm", "हाँ"])("accepts %s", (m) => expect(isAffirmative(m)).toBe(true));
  it.each(["yes but make it two", "no", "ok what about dosa", "yes?", "is it spicy", "don't place it", "make it two", "", "yes and add a coke", "the order", "yes from Dosa Cafe 8", "ha ha", "yes \u{1F44E}", "yes \u274C", "done for now"])("rejects %s", (m) =>
    expect(isAffirmative(m)).toBe(false),
  );
});

describe("needsClarification", () => {
  const empty = { cartEmpty: true, hasOptions: false, alreadyAsked: false };
  it.each([["something nice", "too_vague"], ["I'm hungry", "too_vague"], ["make it two", "refers_to_nothing"], ["get me a light jain lunch", null], ["something spicy under 300", null], ["chicken biryani for two", null], ["order from Spice House 7, whatever they recommend", null], ["hello", null]])(
    "%s -> %s",
    (m, want) => expect(needsClarification(m, empty)).toBe(want),
  );
  it("does not ask when the cart gives 'it' a meaning, or twice in a row", () => {
    expect(needsClarification("make it two", { ...empty, cartEmpty: false })).toBeNull();
    expect(needsClarification("anything", { ...empty, alreadyAsked: true })).toBeNull();
  });
});

it("the ledger beats the model's arguments", () => {
  const out = applyLedger("add_to_cart", { dish_id: "D1", max_total: 9999, diet: "nonveg" }, { avoid: ["peanut"], diet: "veg", max_total: 300 });
  expect(out).toMatchObject({ max_total: 300, exclude_allergens: ["peanut"], diet: "veg" });
});

describe("a misbehaving model", () => {
  it("is never offered place_order, and calling it anyway orders nothing", async () => {
    const user = await newUser();
    const say = chat(user);
    const m = scripted({ tool: "add_to_cart", args: { dish_id: "D0001" } }, { tool: "place_order", args: { confirmation_id: "cnf_x" } }, { text: "Your order has been placed!" });
    const r = await say("order a mysore masala dosa", m.models);
    expect(m.seen[0].tools.map((t: any) => t.name)).not.toContain("place_order");
    expect(await orderCount(user)).toBe(0);
    expect(r.preview?.total).toBe(343);
    expect(r.text).toContain("nothing is ordered until you say yes");
  });
  it("cannot add what the user just ruled out, even if it drops the constraint", async () => {
    const d = await findDish("r.city='Bengaluru' AND r.is_open AND 'peanut'=ANY(d.allergens)");
    const say = chat(await newUser());
    const r = await say("chaat please, no peanuts", scripted({ tool: "add_to_cart", args: { dish_id: d.id } }, { text: "Sorry." }).models);
    expect(r.tools[0]).toMatchObject({ ok: false });
    expect(r.preview).toBeUndefined();
  });
  it("falls back to basic mode when every model fails", async () => {
    const broken = new MockLanguageModelV4({ doStream: async () => { throw new Error("quota"); } } as any);
    const say = chat(await newUser({ city: "Chennai" }));
    const r = await say("chicken biryani for two", [{ name: "broken", model: broken }]);
    expect(r.events.at(-1)).toMatchObject({ type: "done", mode: "basic" });
    expect(r.preview?.items[0]).toMatchObject({ quantity: 2 });
  });
});

it("hands the turn to the next model if one dies after only reading", async () => {
  let n = 0;
  const good = scripted({ tool: "search_restaurants", args: {} });
  const dies = new MockLanguageModelV4({ doStream: async (o: any) => { if (n++) throw new Error("quota"); return (good.models[0]!.model as any).doStream(o); } } as any);
  const next = scripted({ tool: "add_to_cart", args: { dish_id: "D0001" } }, { text: "Added it." });
  const r = await chat(await newUser())("order a dosa", [{ name: "dies", model: dies }, ...next.models]);
  expect(r.preview?.total).toBe(343);
});

describe("conversation", () => {
  it("previews, waits, and orders only on yes", async () => {
    const user = await newUser();
    const say = chat(user);
    expect((await say("order a masala dosa")).preview).toBeDefined();
    expect(await orderCount(user)).toBe(0);
    const edit = await say("yes but make it two");
    expect(edit.preview?.items[0]!.quantity).toBe(2);
    expect(await orderCount(user)).toBe(0);
    expect((await say("yes")).types).toContain("order");
    expect(await orderCount(user)).toBe(1);
    await say("yes");
    expect(await orderCount(user)).toBe(1);
  });
  it("reads yes as the answer to the last question, not to an older preview", async () => {
    const user = await newUser();
    const say = chat(user);
    const shown = (await say("order kadai paneer")).preview!;
    await say("any desserts?", scripted({ text: "Gulab Jamun is ₹120. Want me to add it?" }).models);
    const r = await say("yes", scripted({ text: "Adding it." }).models);
    expect(await orderCount(user)).toBe(0);
    expect(r.types).not.toContain("order");
    // The button still works, because it names the preview it was shown with.
    expect((await say("yes", [], shown.confirmation_id)).types).toContain("order");
  });
  it("shows the order again when a late yes answers no question", async () => {
    const user = await newUser();
    const say = chat(user);
    await say("order kadai paneer");
    await say("thanks", scripted({ text: "Any time." }).models);
    expect((await say("yes")).preview).toBeDefined();
    expect(await orderCount(user)).toBe(0);
    expect((await say("yes")).types).toContain("order");
  });
  it("refuses a button that belongs to an older preview", async () => {
    const user = await newUser();
    const say = chat(user);
    const old = (await say("order kadai paneer")).preview!;
    await say("make it two");
    const r = await say("yes", [], old.confirmation_id);
    expect(r.preview!.items[0]!.quantity).toBe(2);
    expect(await orderCount(user)).toBe(0);
  });
  it("does not add food for small talk, a no, or a dish nobody sells", async () => {
    for (const m of ["hello", "ok", "no", "thanks", "do you have pizza"]) expect((await chat(await newUser())(m)).preview, m).toBeUndefined();
  });
  it("acts when told to choose", async () => {
    expect((await chat(await newUser())("ok, go with your best option from those")).preview).toBeDefined();
  });
  it("keeps a limit the user insists on", async () => {
    const say = chat(await newUser({ diet: "veg" }));
    await say("kadai paneer under 400");
    const r = await say("make it two but don't go over budget");
    expect(r.preview === undefined || r.preview.total <= 400).toBe(true);
  });
  it("applies a chat allergy to a dish another app put in the cart", async () => {
    const user = await newUser();
    const say = chat(user);
    await say("I am allergic to dairy");
    const { call } = await connect(user);
    await call("clear_cart");
    const d = await findDish("r.city='Bengaluru' AND r.is_open AND 'dairy'=ANY(d.allergens)");
    expect((await call("add_to_cart", { dish_id: d.id })).ok).toBe(true);
    await say("review order");
    await say("yes");
    expect(await orderCount(user)).toBe(0);
  });
  it("asks a second time above ₹2,000", async () => {
    const user = await newUser({ diet: "veg", city: "Chennai", budget: 400 });
    const say = chat(user);
    expect((await say("order 10 paneer biryanis for the office")).preview?.warnings).toHaveLength(2);
    expect((await say("yes")).types).toContain("second_confirmation");
    expect(await orderCount(user)).toBe(0);
    expect((await say("yes")).types).toContain("order");
  });
  it("applies an allergy mentioned after the preview, and the old yes no longer counts", async () => {
    const user = await newUser();
    const say = chat(user);
    expect((await say("order kadai paneer")).preview).toBeDefined();
    const r = await say("wait, I am allergic to dairy");
    expect(r.text).toContain("dairy");
    await say("yes");
    const { call } = await connect(user);
    const order = await call("track_order");
    if (order.ok) expect(JSON.stringify(order.data.items)).not.toMatch(/paneer/i);
  });
  it("swaps for something milder", async () => {
    const say = chat(await newUser());
    const first = await say("order something spicy with paneer");
    const r = await say("swap the paneer for something less spicy");
    expect(r.preview!.items).toHaveLength(1);
    expect(r.preview!.items[0]!.spice_level).toBeLessThan(first.preview!.items[0]!.spice_level);
  });
  it("says so when the city has no such dish, and orders nothing", async () => {
    const r = await chat(await newUser({ city: "Pune" }))("chicken biryani for two");
    expect(r.preview).toBeUndefined();
    expect(r.text).toContain("No open restaurant in Pune");
    expect(r.types).toContain("options");
  });
  it("keeps conversations private", async () => {
    const a = chat(await newUser());
    const first = await a("something nice");
    const id = (first.events[0] as any).conversation_id;
    const other = await newUser();
    await expect(runTurn(other.id, "hi", id, []).next()).rejects.toThrow("does not exist");
  });
});

describe("group orders", () => {
  it("holds guests to the host's rules and their own, and hides the host's details", async () => {
    const host = await newUser({ allergens: ["soy"] });
    const { call } = await connect(host);
    const base = await findDish("r.city='Bengaluru' AND r.is_open AND r.cuisine='North Indian' AND d.veg_type='nonveg'");
    await call("add_to_cart", { dish_id: base.id });
    const preview = (await call("preview_order")).data;
    const link = await createGroupLink(host.id);
    const guest = { name: "Asha", diet: "veg", allergens: ["dairy"] };
    const view = await groupView(link, guest);
    expect(view.dishes.every((d) => d.veg_type === "veg" && !d.allergens.includes("dairy") && !d.allergens.includes("soy"))).toBe(true);
    expect(JSON.stringify(view)).not.toContain(host.address);
    await expect(guestAdd(link, guest, base.id, 1)).rejects.toThrow();
    const after = await guestAdd(link, guest, view.dishes[0]!.id, 1);
    expect(after.items).toHaveLength(2);
    // A friend's addition voids the preview the host already saw.
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).code).toBe("CART_CHANGED");
    // The invite was for that cart, not for the next one at the same restaurant.
    await call("clear_cart");
    await call("add_to_cart", { dish_id: base.id });
    await expect(guestAdd(link, guest, view.dishes[0]!.id, 1)).rejects.toThrow("closed");
  });
});
