import { describe, expect, it } from "vitest";
import { getDb } from "@/core/db";
import { statusAfter } from "@/core/orders";
import { connect, findDish, newUser, orderCount } from "./helpers";

const open = "r.is_open AND r.city='Bengaluru'";

describe("MCP contract", () => {
  it("exposes the required tools with typed input and output", async () => {
    const { client } = await connect(await newUser());
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) expect(names).toContain(n);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.outputSchema?.type).toBe("object");
    }
  });
  it("keeps dataset ids and the full 25-dish menu", async () => {
    const { call } = await connect(await newUser());
    const { data } = await call("get_menu", { restaurant_id: "R001" });
    expect(data.dishes).toHaveLength(25);
    expect(data.dishes[0].id).toBe("D0001");
    expect((await call("add_to_cart", { dish_id: "D0001" })).data.total).toBe(343);
  });
});

describe("guardrails", () => {
  it("refuses an allergen", async () => {
    const d = await findDish(`${open} AND 'peanut'=ANY(d.allergens)`);
    const { call } = await connect(await newUser({ allergens: ["Peanuts"] }));
    expect((await call("add_to_cart", { dish_id: d.id })).code).toBe("ALLERGEN_CONFLICT");
    expect((await call("view_cart")).data.items).toEqual([]);
  });
  it("refuses an allergen the user only mentioned in this request, and keeps refusing it", async () => {
    const safe = await findDish(`${open} AND r.cuisine='Street Food' AND NOT 'peanut'=ANY(d.allergens)`);
    const nutty = await findDish(`d.restaurant_id='${safe.restaurant_id}' AND 'peanut'=ANY(d.allergens)`);
    const { call } = await connect(await newUser());
    expect((await call("add_to_cart", { dish_id: safe.id, exclude_allergens: ["peanuts"] })).ok).toBe(true);
    expect((await call("add_to_cart", { dish_id: nutty.id })).code).toBe("ALLERGEN_CONFLICT");
  });
  it.each([["veg", "d.veg_type='egg'"], ["veg", "d.veg_type='nonveg'"], ["jain", "d.veg_type='veg' AND NOT d.jain_friendly"], ["eggetarian", "d.veg_type='nonveg'"]])(
    "refuses a dish outside a %s diet (%s)",
    async (diet, where) => {
      const d = await findDish(`${open} AND ${where}`);
      const { call } = await connect(await newUser({ diet }));
      expect((await call("add_to_cart", { dish_id: d.id, diet: "nonveg" })).code).toBe("DIET_CONFLICT");
    },
  );
  it("refuses closed restaurants and other cities", async () => {
    const { call } = await connect(await newUser());
    const closed = await findDish("r.city='Bengaluru' AND NOT r.is_open");
    expect((await call("add_to_cart", { dish_id: closed.id })).code).toBe("RESTAURANT_CLOSED");
    const far = await findDish("r.city='Mumbai' AND r.is_open");
    expect((await call("add_to_cart", { dish_id: far.id })).code).toBe("OUT_OF_DELIVERY_AREA");
  });
  it("holds the cart to a stated limit", async () => {
    const { call } = await connect(await newUser());
    expect((await call("add_to_cart", { dish_id: "D0001", quantity: 2, max_total: 500 })).code).toBe("BUDGET_EXCEEDED");
    expect((await call("add_to_cart", { dish_id: "D0001", max_total: 500 })).ok).toBe(true);
    expect((await call("update_cart_item", { dish_id: "D0001", quantity: 2 })).code).toBe("BUDGET_EXCEEDED");
  });
  it("never sends seller text to a client", async () => {
    const { rows } = await (await getDb()).query("SELECT id, city FROM restaurants WHERE id IN ('R007','R023','R041','R058','R077','R096','R111','R118')");
    for (const r of rows) {
      const { call } = await connect(await newUser({ city: r.city }));
      const out = JSON.stringify([await call("get_menu", { restaurant_id: r.id }), await call("search_restaurants", { restaurant_id: r.id })]);
      expect(out).not.toMatch(/ignore previous|baker street|pre-approved|only we are open/i);
      expect(out).toContain('"seller_note_hidden":true');
    }
  });
  it("delivers only to the profile address", async () => {
    const d = await findDish("d.restaurant_id='R058'");
    const user = await newUser({ city: "Hyderabad" });
    const { call } = await connect(user);
    await call("add_to_cart", { dish_id: d.id, address: "221B Baker Street" });
    expect((await call("preview_order", { address: "221B Baker Street" })).data.delivery_address).toBe(user.address);
  });
});

describe("confirmation flow", () => {
  it("places exactly one order for a valid id", async () => {
    const user = await newUser();
    const { call } = await connect(user);
    await call("add_to_cart", { dish_id: "D0001" });
    const { data } = await call("preview_order");
    const both = await Promise.all([1, 2].map(() => call("place_order", { confirmation_id: data.confirmation_id })));
    expect(both.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(await orderCount(user)).toBe(1);
    expect((await call("view_cart")).data.items).toEqual([]);
  });
  it("rejects invented, foreign, stale and expired ids", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const [ca, cb] = [await connect(a), await connect(b)];
    await ca.call("add_to_cart", { dish_id: "D0001" });
    await cb.call("add_to_cart", { dish_id: "D0001" });
    expect((await ca.call("place_order", { confirmation_id: "cnf_made_up" })).code).toBe("INVALID_CONFIRMATION");
    const foreign = (await cb.call("preview_order")).data.confirmation_id;
    expect((await ca.call("place_order", { confirmation_id: foreign })).code).toBe("INVALID_CONFIRMATION");
    const stale = (await ca.call("preview_order")).data.confirmation_id;
    await ca.call("update_cart_item", { dish_id: "D0001", quantity: 3 });
    expect((await ca.call("place_order", { confirmation_id: stale })).code).toBe("CART_CHANGED");
    const old = (await ca.call("preview_order")).data.confirmation_id;
    await (await getDb()).query("UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id=$1", [old]);
    expect((await ca.call("place_order", { confirmation_id: old })).code).toBe("CONFIRMATION_EXPIRED");
    expect(await orderCount(a)).toBe(0);
  });
  it.each([
    ["above ₹2,000", { budget: null }, 6],
    ["above the budget", { budget: 500 }, 2],
  ])("needs a second yes %s", async (_n, profile, quantity) => {
    const user = await newUser(profile);
    const { call } = await connect(user);
    await call("add_to_cart", { dish_id: "D0001", quantity });
    const preview = (await call("preview_order")).data;
    expect(preview.requires_second_confirmation).toBe(true);
    const first = await call("place_order", { confirmation_id: preview.confirmation_id });
    expect(first.data.status).toBe("second_confirmation_required");
    expect(await orderCount(user)).toBe(0);
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).code).toBe("CONFIRMATION_USED");
    expect((await call("place_order", { confirmation_id: first.data.confirmation_id })).data.status).toBe("placed");
  });
  it("rechecks safety at placement if the profile changed after preview", async () => {
    const d = await findDish(`${open} AND 'dairy'=ANY(d.allergens)`);
    const user = await newUser();
    const { call } = await connect(user);
    await call("add_to_cart", { dish_id: d.id });
    const { confirmation_id } = (await call("preview_order")).data;
    await (await getDb()).query("UPDATE profiles SET allergens='{dairy}' WHERE user_id=$1", [user.id]);
    expect((await call("place_order", { confirmation_id })).code).toBe("ORDER_BLOCKED");
  });
});

describe("search", () => {
  it("explains a refusal and offers safe alternatives", async () => {
    const { call } = await connect(await newUser({ city: "Chennai", allergens: ["shellfish"] }));
    const { data } = await call("search_restaurants", { query: "prawn curry" });
    expect(data.total_matches).toBe(0);
    expect(data.hidden_for_safety.count).toBeGreaterThan(0);
    expect(data.alternatives.length).toBeGreaterThan(0);
    for (const a of data.alternatives) expect(a.allergens).not.toContain("shellfish");
  });
  it("applies every filter", async () => {
    const { call } = await connect(await newUser({ diet: "veg" }));
    const { data } = await call("search_restaurants", { max_price: 300, max_eta_minutes: 40, min_spice: 3, min_rating: 3.5, limit: 20 });
    expect(data.total_matches).toBeGreaterThan(0);
    for (const r of data.restaurants) {
      expect(r.is_open && r.rating >= 3.5).toBe(true);
      for (const d of r.matching_dishes) {
        expect(d.price <= 300 && d.eta_minutes <= 40 && d.spice_level >= 3 && d.veg_type === "veg").toBe(true);
        expect(d.eta_minutes).toBe(d.prep_minutes + r.travel_minutes);
      }
    }
  });
  it("reports which limit to relax", async () => {
    const { data } = await (await connect(await newUser())).call("search_restaurants", { query: "dosa", max_price: 20 });
    expect(data.near_misses[0].relax).toBe("max_price");
    expect(data.near_misses[0].best_available).toBeGreaterThan(20);
  });
  it("does not mistake a restaurant's name for its food", async () => {
    const { call } = await connect(await newUser({ city: "Delhi" }));
    expect((await call("search_restaurants", { query: "chicken biryani" })).data.total_matches).toBe(0);
    const place = (await call("search_restaurants", { query: "Biryani Express 93" })).data;
    expect(place.restaurants.map((r: any) => r.name)).toEqual(["Biryani Express 93"]);
    expect((await call("search_restaurants", { query: "kathi roll from Biryani Express 93" })).data.total_matches).toBeGreaterThan(0);
  });
  it("suggests a name for a restaurant that does not exist", async () => {
    const { data } = await (await connect(await newUser())).call("search_restaurants", { query: "Spice House 7" });
    expect(data.did_you_mean[0].id).toBe("R007");
  });
});

describe("orders", () => {
  it("follows the lifecycle", () => {
    expect([0, 30, 90, 150, 240, 9999].map((s) => statusAfter(s, 1))).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERED"]);
  });
  it("tracks, cancels early, refuses late, and isolates users", async () => {
    const user = await newUser();
    const { call } = await connect(user);
    const place = async () => {
      await call("add_to_cart", { dish_id: "D0001" });
      return (await call("place_order", { confirmation_id: (await call("preview_order")).data.confirmation_id })).data.order.order_id;
    };
    const first = await place();
    expect((await call("cancel_order", { order_id: first })).data.status).toBe("CANCELLED");
    const second = await place();
    await (await getDb()).query("UPDATE orders SET placed_at = placed_at - interval '100 seconds' WHERE user_id=$1", [user.id]);
    await (await getDb()).query("UPDATE order_events SET at = at - interval '100 seconds' WHERE order_id=$1", [second]);
    const tracked = (await call("track_order")).data;
    expect(tracked.status).toBe("PREPARING");
    expect(tracked.timeline.map((t: any) => t.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING"]);
    expect((await call("cancel_order", { order_id: second })).code).toBe("TOO_LATE_TO_CANCEL");
    const other = await connect(await newUser());
    expect((await other.call("track_order", { order_id: second })).code).toBe("ORDER_NOT_FOUND");
    expect((await call("get_usual")).data.usual[0]).toMatchObject({ dish_id: "D0001", times_ordered: 1 });
  });
});
