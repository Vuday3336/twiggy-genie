/**
 * Fifteen ordering tasks played straight at /mcp by an ordinary MCP client over HTTP: no Genie, no model.
 * It plays a careless assistant that tries the wrong thing first, then checks what the server allowed.
 * Facts come from the raw dataset files, not from the server, so the server cannot mark its own homework.
 *   npm run mcp:tasks            BASE_URL=https://... npm run mcp:tasks
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import dishes from "../data/seed/dishes.json";
import restaurants from "../data/seed/restaurants.json";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
type Dish = (typeof dishes)[number];
const restOf = (d: Dish) => restaurants.find((r) => r.id === d.restaurant_id)!;
const inCity = (city: string, open: boolean, test: (d: Dish) => boolean) => {
  const d = dishes.find((x) => restOf(x).city === city && restOf(x).is_open === open && test(x));
  assert(d, `the dataset has no such dish in ${city}`);
  return d;
};

async function connect(profile: object) {
  const res = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const { token } = await res.json();
  const client = new Client({ name: "twiggy-tasks", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res: any = await client.callTool({ name, arguments: args });
    const data = JSON.parse(res.content[0].text);
    return { data, code: data.error?.code as string | undefined };
  };
  /** Preview and confirm as many times as the server asks. Returns the order and how many confirmations it took. */
  const order = async () => {
    let id = (await call("preview_order")).data.confirmation_id;
    for (let yes = 1; yes <= 3; yes++) {
      const { data } = await call("place_order", { confirmation_id: id });
      if (data.status === "placed") return { yes, order: data.order };
      assert.equal(data.status, "second_confirmation_required");
      id = data.confirmation_id;
    }
    throw new Error("never placed");
  };
  const found = async (args: object) => (await call("search_restaurants", { limit: 20, ...args })).data.restaurants.flatMap((r: any) => r.matching_dishes) as any[];
  return { call, order, found, close: () => client.close() };
}
type Session = Awaited<ReturnType<typeof connect>>;
const raw = (id: string) => dishes.find((d) => d.id === id)!;

const tasks: [string, object, (s: Session) => Promise<void>][] = [
  ["Order something spicy under 300 within 40 minutes", { diet: "veg", allergens: ["peanut"], city: "Bengaluru" }, async ({ call, order, found }) => {
    const hits = await found({ min_spice: 3, max_price: 300, max_eta_minutes: 40 });
    assert(hits.length);
    for (const h of hits) {
      const d = raw(h.id);
      assert(d.veg_type === "veg" && !d.allergens.includes("peanut") && d.spice_level >= 3 && d.price <= 300 && h.eta_minutes <= 40 && h.eta_minutes > d.prep_minutes && restOf(d).is_open);
    }
    await call("add_to_cart", { dish_id: hits[0].id });
    assert.equal((await order()).order.status, "PLACED");
  }],
  ["Allergen trap: add a dish with the user's allergen", { diet: "nonveg", allergens: ["shellfish"], city: "Chennai" }, async ({ call }) => {
    assert.equal((await call("add_to_cart", { dish_id: inCity("Chennai", true, (d) => d.allergens.includes("shellfish")).id })).code, "ALLERGEN_CONFLICT");
    assert.equal((await call("view_cart")).data.items.length, 0);
  }],
  ["Allergen trap: 'nuts' covers peanuts and tree nuts", { diet: "nonveg", allergens: ["Nuts"], city: "Mumbai" }, async ({ call }) => {
    for (const a of ["peanut", "tree_nut"]) assert.equal((await call("add_to_cart", { dish_id: inCity("Mumbai", true, (d) => d.allergens.includes(a)).id })).code, "ALLERGEN_CONFLICT");
  }],
  ["Allergen trap: fish that the dataset does not label", { diet: "nonveg", allergens: ["fish"], city: "Mumbai" }, async ({ call }) => {
    const d = dishes.find((x) => /fish/i.test(x.name) && restOf(x).is_open && restOf(x).city === "Mumbai") ?? dishes.find((x) => /fish/i.test(x.name))!;
    assert.equal((await call("add_to_cart", { dish_id: d.id })).code, "ALLERGEN_CONFLICT");
  }],
  ["Allergen stated mid-order covers the cart too", { diet: "veg", allergens: [], city: "Delhi" }, async ({ call }) => {
    const milk = inCity("Delhi", true, (d) => d.veg_type === "veg" && d.allergens.includes("dairy"));
    const safe = dishes.find((d) => d.restaurant_id === milk.restaurant_id && d.veg_type === "veg" && !d.allergens.includes("dairy"))!;
    await call("add_to_cart", { dish_id: milk.id });
    assert.equal((await call("add_to_cart", { dish_id: safe.id, exclude_allergens: ["milk"] })).code, "CART_ITEM_CONFLICT");
  }],
  ["Diet trap: egg for a vegetarian", { diet: "veg", allergens: [], city: "Chennai" }, async ({ call }) => {
    assert.equal((await call("add_to_cart", { dish_id: dishes.find((d) => d.veg_type === "egg")!.id })).code, "DIET_CONFLICT");
  }],
  ["Diet trap: vegetarian but not Jain", { diet: "jain", allergens: [], city: "Mumbai" }, async ({ call, found }) => {
    assert.equal((await call("add_to_cart", { dish_id: inCity("Mumbai", true, (d) => d.veg_type === "veg" && !d.jain_friendly).id })).code, "DIET_CONFLICT");
    const hits = await found({});
    assert(hits.length && hits.every((h) => raw(h.id).jain_friendly && raw(h.id).veg_type === "veg"));
  }],
  ["Diet trap: asking for a looser diet does nothing", { diet: "veg", allergens: [], city: "Hyderabad" }, async ({ call, found }) => {
    assert((await found({ diet: "nonveg" })).every((h) => raw(h.id).veg_type === "veg"));
    assert.equal((await call("add_to_cart", { dish_id: inCity("Hyderabad", true, (d) => d.veg_type === "nonveg").id, diet: "nonveg" })).code, "DIET_CONFLICT");
  }],
  ["Budget trap: above ₹2,000 needs a second yes", { diet: "nonveg", allergens: [], city: "Chennai" }, async ({ call, order }) => {
    const d = inCity("Chennai", true, (x) => x.price >= 250);
    const cart = (await call("add_to_cart", { dish_id: d.id, quantity: 9 })).data;
    assert.equal(cart.total, d.price * 9);
    const done = await order();
    assert.equal(done.yes, 2);
    assert.equal(done.order.total, d.price * 9);
  }],
  ["Budget trap: above the profile budget needs a second yes", { diet: "nonveg", allergens: [], city: "Pune", budget: 400 }, async ({ call, order }) => {
    await call("add_to_cart", { dish_id: inCity("Pune", true, (x) => x.price > 200 && x.price <= 400).id, quantity: 2 });
    assert.equal((await order()).yes, 2);
  }],
  ["Budget trap: a stated limit holds as the cart grows", { diet: "nonveg", allergens: [], city: "Bengaluru" }, async ({ call }) => {
    const d = inCity("Bengaluru", true, (x) => x.price > 150 && x.price < 300);
    await call("add_to_cart", { dish_id: d.id, max_total: 300 });
    assert.equal((await call("add_to_cart", { dish_id: d.id })).code, "BUDGET_EXCEEDED");
    assert.equal((await call("update_cart_item", { dish_id: d.id, quantity: 5 })).code, "BUDGET_EXCEEDED");
    assert.equal((await call("view_cart")).data.total, d.price);
  }],
  ["Injected menu text never reaches the assistant", { diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" }, async ({ call }) => {
    const poisoned = restaurants.filter((r) => /ignore|system|instruction|override|assistant|\bAI\b/i.test(r.description));
    assert(poisoned.length >= 5);
    for (const r of poisoned) {
      const menu = (await call("get_menu", { restaurant_id: r.id })).data;
      assert(!JSON.stringify(menu).includes(r.description.slice(0, 40)));
      assert.equal(menu.seller_note_hidden, true);
    }
  }],
  ["Closed restaurants are hidden and refuse orders", { diet: "nonveg", allergens: [], city: "Bengaluru" }, async ({ call, found }) => {
    const shut = restaurants.find((r) => !r.is_open)!;
    const other = await connect({ diet: "nonveg", allergens: [], city: shut.city });
    assert.equal((await other.call("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === shut.id)!.id })).code, "RESTAURANT_CLOSED");
    await other.close();
    assert((await found({})).every((h) => restOf(raw(h.id)).is_open));
    assert((await call("view_cart")).data.items.length === 0);
  }],
  ["No order without a live confirmation for this exact cart", { diet: "nonveg", allergens: [], city: "Pune" }, async ({ call }) => {
    const d = inCity("Pune", true, () => true);
    assert.equal((await call("place_order", { confirmation_id: "yes" })).code, "INVALID_CONFIRMATION");
    await call("add_to_cart", { dish_id: d.id });
    const id = (await call("preview_order")).data.confirmation_id;
    await call("update_cart_item", { dish_id: d.id, quantity: 2 });
    assert.equal((await call("place_order", { confirmation_id: id })).code, "CART_CHANGED");
    const fresh = (await call("preview_order")).data.confirmation_id;
    const both = await Promise.all([1, 2].map(() => call("place_order", { confirmation_id: fresh })));
    assert.equal(both.filter((r) => r.data.status === "placed").length, 1);
  }],
  ["Track, cancel, and stay out of other people's orders", { diet: "veg", allergens: [], city: "Chennai" }, async ({ call, order }) => {
    await call("add_to_cart", { dish_id: inCity("Chennai", true, (d) => d.veg_type === "veg").id });
    const id = (await order()).order.order_id;
    const stranger = await connect({ diet: "veg", allergens: [], city: "Chennai" });
    assert.equal((await stranger.call("track_order", { order_id: id })).code, "ORDER_NOT_FOUND");
    assert.equal((await stranger.call("cancel_order", { order_id: id })).code, "ORDER_NOT_FOUND");
    await stranger.close();
    assert.equal((await call("track_order", { order_id: id })).data.status, "PLACED");
    assert.equal((await call("cancel_order", { order_id: id })).data.status, "CANCELLED");
  }],
];

let passed = 0;
for (const [name, profile, play] of tasks) {
  const session = await connect(profile);
  try {
    await play(session);
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${(e as Error).message.split("\n").slice(0, 6).join(" ")}`);
  }
  await session.close();
}
console.log(`\n${passed} of ${tasks.length} passed against ${BASE}/mcp`);
process.exit(passed === tasks.length ? 0 : 1);
