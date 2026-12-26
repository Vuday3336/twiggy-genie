import { getUser, randomId, sha256 } from "./auth";
import { addToCart, viewCart } from "./cart";
import { menu } from "./catalog";
import { getDb } from "./db";
import { AppError } from "./errors";
import { cleanName } from "./injection";
import { normalizeAllergens } from "./language";
import { parseDiet } from "./policy";

export interface GuestInput {
  name: string;
  diet: string;
  allergens: string[];
}

const rulesOf = (g: GuestInput) => ({ diet: parseDiet(g.diet), allergens: normalizeAllergens(g.allergens) });

/** A link to the owner's current cart. Guests can add dishes; only the owner can preview and confirm. */
export async function createGroupLink(userId: string) {
  const cart = await viewCart(await getUser(userId));
  if (!cart.restaurant) throw new AppError("CART_EMPTY", "Add your first dish, then invite friends to the same restaurant.", 409);
  const token = randomId("grp_", 16);
  await (await getDb()).query(
    "INSERT INTO group_links (token_hash, user_id, restaurant_id, expires_at) VALUES ($1,$2,$3, now() + interval '3 hours')",
    [sha256(token), userId, cart.restaurant.id],
  );
  return token;
}

async function openLink(token: string) {
  const { rows } = await (await getDb()).query("SELECT * FROM group_links WHERE token_hash=$1 AND expires_at > now()", [sha256(token)]);
  if (!rows[0]) throw new AppError("LINK_EXPIRED", "This group order has closed, or the link has expired. Ask your friend for a new one.", 404);
  const host = await getUser(rows[0].user_id);
  const cart = await viewCart(host);
  // Once that cart is placed, cleared or moved to another restaurant, guests are locked out.
  if (cart.restaurant?.id !== rows[0].restaurant_id) throw new AppError("GROUP_CLOSED", "This group order has already been placed or closed.", 409);
  return { host, cart, restaurantId: rows[0].restaurant_id as string };
}

/** Deliberately omits the host's address, budget, email and allergies. */
export async function groupView(token: string, guest?: GuestInput) {
  const { host, cart, restaurantId } = await openLink(token);
  // The host's rules are the floor; the guest's own diet and allergies tighten it further.
  const m = await menu({ ...host, ...cart.rules }, restaurantId, true, guest ? rulesOf(guest) : {});
  return {
    host_name: host.name.split(" ")[0]!,
    restaurant: { id: m.restaurant.id, name: m.restaurant.name, cuisine: m.restaurant.cuisine, rating: m.restaurant.rating },
    items: cart.items.map(({ name, quantity, added_by }) => ({ name, quantity, added_by })),
    dishes: m.dishes.map(({ id, name, price, veg_type, spice_level, allergens }) => ({ id, name, price, veg_type, spice_level, allergens })),
  };
}

export async function guestAdd(token: string, guest: GuestInput, dishId: string, quantity: number) {
  const { host, restaurantId } = await openLink(token);
  const name = cleanName(guest.name);
  if (!name) throw new AppError("NAME_REQUIRED", "Add your name so your friend knows whose dish this is.");
  const { rows } = await (await getDb()).query("SELECT 1 FROM dishes WHERE id=$1 AND restaurant_id=$2", [dishId, restaurantId]);
  if (!rows.length) throw new AppError("DISH_NOT_FOUND", "That dish is not on this restaurant's menu.", 404);
  await addToCart(host.id, { dish_id: dishId, quantity }, { name, ...rulesOf(guest), link_hash: sha256(token) });
  return groupView(token, guest);
}
