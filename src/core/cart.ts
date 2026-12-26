import { getUser, sha256, type User } from "./auth";
import type { Dish, Restaurant } from "./catalog";
import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { travelMinutes } from "./geo";
import { normalizeAllergens } from "./language";
import { assertAllowed, tighten, violations, type Diet, type Rules } from "./policy";

export interface CartLine {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  spice_level: number;
  added_by: string;
}
export interface CartView {
  restaurant: { id: string; name: string } | null;
  items: CartLine[];
  item_count: number;
  total: number;
  eta_minutes: number | null;
  max_total: number | null;
  rules: Rules;
  version: number;
}
export interface AddInput {
  dish_id: string;
  quantity?: number;
  exclude_allergens?: string[];
  diet?: Diet;
  max_total?: number;
  replace_cart?: boolean;
}

/** Reads the cart; with lock=true it also holds the row until the transaction ends, serialising writers. */
export async function loadCart(q: Queryable, user: User, lock = false) {
  const cart = (await q.query(`SELECT * FROM carts WHERE user_id=$1 ${lock ? "FOR UPDATE" : ""}`, [user.id])).rows[0]!;
  const { rows } = await q.query(
    "SELECT d.*, i.quantity, i.added_by FROM cart_items i JOIN dishes d ON d.id=i.dish_id WHERE i.user_id=$1 ORDER BY i.added_at, d.id",
    [user.id],
  );
  const dishes = rows as unknown as (Dish & { quantity: number; added_by: string })[];
  const restaurant = cart.restaurant_id
    ? ((await q.query("SELECT * FROM restaurants WHERE id=$1", [cart.restaurant_id])).rows[0] as Restaurant)
    : null;
  const items: CartLine[] = dishes.map((d) => ({
    dish_id: d.id,
    name: d.name,
    quantity: d.quantity,
    unit_price: d.price,
    line_total: d.price * d.quantity,
    spice_level: d.spice_level,
    added_by: d.added_by,
  }));
  const view: CartView = {
    restaurant: restaurant && { id: restaurant.id, name: restaurant.name },
    items,
    item_count: items.reduce((n, i) => n + i.quantity, 0),
    total: items.reduce((n, i) => n + i.line_total, 0),
    // The kitchen cooks in parallel, so the slowest dish sets the time.
    eta_minutes: restaurant && dishes.length ? Math.max(...dishes.map((d) => d.prep_minutes)) + travelMinutes(restaurant, user) : null,
    max_total: cart.max_total,
    rules: tighten(user, { diet: cart.diet, allergens: cart.avoid }),
    version: cart.version,
  };
  return { view, restaurant, dishes };
}

/** Locks the cart, then reads the profile, so no rule or address change can slip in between a check and its write. */
export async function lockUser(q: Queryable, userId: string): Promise<User> {
  await q.query("SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE", [userId]);
  return getUser(userId, q, true);
}

/** Fingerprint of everything the user agrees to. Any change produces a different hash and voids the confirmation. */
export function cartHash(user: User, cart: CartView) {
  const lines = cart.items.map((i) => [i.dish_id, i.added_by, i.quantity, i.unit_price].join("|")).sort();
  return sha256(JSON.stringify([user.id, user.address, cart.restaurant?.id, lines, cart.rules.diet, cart.rules.allergens]));
}

export async function viewCart(user: User): Promise<CartView> {
  return (await loadCart(await getDb(), user)).view;
}

export async function emptyCart(q: Queryable, userId: string) {
  await q.query("SELECT 1 FROM carts WHERE user_id=$1 FOR UPDATE", [userId]); // same lock order as every other writer
  await q.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
  await q.query("DELETE FROM group_links WHERE user_id=$1", [userId]); // an invite is for this cart only
  await q.query("UPDATE carts SET restaurant_id=NULL, avoid='{}', diet=NULL, max_total=NULL, version=version+1 WHERE user_id=$1", [userId]);
}

function checkQuantity(n: number, min: number) {
  if (!Number.isInteger(n) || n < min || n > 50) throw new AppError("INVALID_QUANTITY", `Quantity must be a whole number from ${min} to 50.`);
}

function checkLimit(newTotal: number, limit: number | null, what: string) {
  if (limit !== null && newTotal > limit) {
    throw new AppError("BUDGET_EXCEEDED", `${what} makes the total ₹${newTotal}, above the ₹${limit} limit for this order. Nothing changed.`, 422, {
      new_total: newTotal,
      max_total: limit,
    });
  }
}

/** Stops a shared group link from being used to pile endless lines into the host's cart. */
const MAX_LINES = 40;

export interface Guest {
  name: string;
  diet: Diet;
  allergens: string[];
  link_hash: string;
}

export async function addToCart(userId: string, input: AddInput, guest?: Guest): Promise<CartView> {
  const quantity = input.quantity ?? 1;
  checkQuantity(quantity, 1);
  return (await getDb()).tx(async (q) => {
    const user = await lockUser(q, userId);
    let cart = await loadCart(q, user, true);
    if (guest) {
      const link = await q.query("SELECT 1 FROM group_links WHERE token_hash=$1 AND restaurant_id=$2 AND expires_at > now()", [guest.link_hash, cart.view.restaurant?.id ?? ""]);
      if (!link.rows.length) throw new AppError("GROUP_CLOSED", "This group order has already been placed or closed.", 409);
    }
    const dish = (await q.query("SELECT * FROM dishes WHERE id=$1", [input.dish_id.trim().toUpperCase()])).rows[0] as Dish | undefined;
    if (!dish) throw new AppError("DISH_NOT_FOUND", `There is no dish ${input.dish_id}. Use an id from search_restaurants or get_menu.`, 404);
    const rest = (await q.query("SELECT * FROM restaurants WHERE id=$1", [dish.restaurant_id])).rows[0] as Restaurant;

    // Safety first: an unsafe dish is refused whatever else is wrong with the request.
    const switching = cart.view.items.length > 0 && cart.restaurant?.id !== rest.id;
    const base: Rules = switching && input.replace_cart ? user : cart.view.rules;
    const rules = tighten(base, { diet: input.diet, allergens: normalizeAllergens(input.exclude_allergens ?? []) });
    assertAllowed(dish, guest ? tighten(rules, guest) : rules);

    if (!rest.is_open) throw new AppError("RESTAURANT_CLOSED", `${rest.name} is closed and cannot take orders.`, 409);
    if (rest.city !== user.city) {
      throw new AppError("OUT_OF_DELIVERY_AREA", `${rest.name} is in ${rest.city}; the delivery address is in ${user.city}.`, 422);
    }
    if (switching) {
      if (!input.replace_cart) {
        throw new AppError(
          "CART_HAS_OTHER_RESTAURANT",
          `The cart already has items from ${cart.view.restaurant!.name}, and one order comes from one restaurant. Ask the user, then retry with replace_cart=true to start over.`,
          409,
        );
      }
      await emptyCart(q, user.id);
      cart = await loadCart(q, user, true);
    }
    // A constraint stated now applies to what is already in the cart as well.
    for (const existing of cart.dishes) {
      const bad = violations(existing, rules)[0];
      if (bad) throw new AppError("CART_ITEM_CONFLICT", `${bad.message} Remove ${existing.id} from the cart first.`, 422, { dish_id: existing.id });
    }

    const limit = input.max_total ?? cart.view.max_total;
    checkLimit(cart.view.total + dish.price * quantity, limit, `Adding ${quantity} × ${dish.name}`);
    const addedBy = guest?.name ?? "";
    const line = cart.view.items.find((i) => i.dish_id === dish.id && i.added_by === addedBy);
    if (!line && cart.view.items.length >= MAX_LINES) throw new AppError("CART_FULL", `A cart holds at most ${MAX_LINES} different lines. Remove one first.`, 422);
    checkQuantity((line?.quantity ?? 0) + quantity, 1);

    await q.query("UPDATE carts SET restaurant_id=$2, avoid=$3, diet=$4, max_total=$5, version=version+1 WHERE user_id=$1", [
      user.id,
      rest.id,
      rules.allergens.filter((a) => !user.allergens.includes(a)),
      rules.diet === user.diet ? null : rules.diet,
      limit,
    ]);
    await q.query(
      `INSERT INTO cart_items (user_id, dish_id, added_by, quantity) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, dish_id, added_by) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
      [user.id, dish.id, addedBy, quantity],
    );
    return (await loadCart(q, user)).view;
  });
}

/** Sets an exact quantity for a line already in the cart; 0 removes it. */
export async function setQuantity(
  userId: string,
  input: { dish_id: string; quantity: number; max_total?: number; added_by?: string },
): Promise<CartView> {
  checkQuantity(input.quantity, 0);
  return (await getDb()).tx(async (q) => {
    const user = await lockUser(q, userId);
    const { view, dishes, restaurant } = await loadCart(q, user, true);
    const id = input.dish_id.trim().toUpperCase();
    const lines = view.items.filter((i) => i.dish_id === id);
    const line = lines.find((i) => i.added_by === (input.added_by ?? "")) ?? lines[0];
    if (!line) throw new AppError("NOT_IN_CART", `${input.dish_id} is not in the cart.`, 404);

    const limit = input.max_total ?? view.max_total;
    if (input.quantity > line.quantity) {
      assertAllowed(dishes.find((d) => d.id === id)!, view.rules);
      if (!restaurant!.is_open) throw new AppError("RESTAURANT_CLOSED", `${restaurant!.name} is closed and cannot take orders.`, 409);
      checkLimit(view.total + (input.quantity - line.quantity) * line.unit_price, limit, `${input.quantity} × ${line.name}`);
    }
    const key = [user.id, id, line.added_by];
    if (input.quantity === 0 && view.items.length === 1) {
      await emptyCart(q, user.id);
    } else {
      if (input.quantity === 0) await q.query("DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2 AND added_by=$3", key);
      else await q.query("UPDATE cart_items SET quantity=$4 WHERE user_id=$1 AND dish_id=$2 AND added_by=$3", [...key, input.quantity]);
      await q.query("UPDATE carts SET max_total=$2, version=version+1 WHERE user_id=$1", [user.id, limit]);
    }
    return (await loadCart(q, user)).view;
  });
}

export async function clearCart(userId: string) {
  await (await getDb()).tx((q) => emptyCart(q, userId));
}

/**
 * Applies rules stated after items were added ("actually, I'm allergic to dairy"). This changes the cart hash, so an
 * outstanding confirmation dies with it. Returns the lines that now break a rule.
 */
export async function tightenCart(userId: string, extra: { diet?: Diet; allergens: string[]; max_total?: number | null }) {
  return (await getDb()).tx(async (q) => {
    const user = await lockUser(q, userId);
    const { view, dishes } = await loadCart(q, user, true);
    if (!dishes.length) return [];
    const rules = tighten(view.rules, extra);
    const limit = extra.max_total === undefined ? view.max_total : extra.max_total;
    const same = rules.diet === view.rules.diet && rules.allergens.join() === view.rules.allergens.join() && limit === view.max_total;
    if (!same) await q.query("UPDATE carts SET avoid=$2, diet=$3, max_total=$4, version=version+1 WHERE user_id=$1", [
      user.id,
      rules.allergens.filter((a) => !user.allergens.includes(a)),
      rules.diet === user.diet ? null : rules.diet,
      limit,
    ]);
    return dishes.flatMap((d) => violations(d, rules).slice(0, 1).map((v) => ({ dish_id: d.id, message: v.message })));
  });
}
