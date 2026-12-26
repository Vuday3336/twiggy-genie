import * as z from "zod";
import { getUser } from "@/core/auth";
import { addToCart, clearCart, setQuantity, viewCart } from "@/core/cart";
import { body, requireUser, route } from "@/lib/http";

export const GET = route(async (req) => viewCart(await requireUser(req)));

export const POST = route(async (req) => {
  const user = await requireUser(req);
  const schema = z.object({
    dish_id: z.string().max(20),
    quantity: z.number().optional(),
    exclude_allergens: z.array(z.string().max(40)).max(20).optional(),
    max_total: z.number().positive().optional(),
    replace_cart: z.boolean().optional(),
  });
  return addToCart(user.id, await body(req, schema));
});

export const PATCH = route(async (req) => {
  const user = await requireUser(req);
  return setQuantity(user.id, await body(req, z.object({ dish_id: z.string().max(20), quantity: z.number(), added_by: z.string().max(60).optional() })));
});

export const DELETE = route(async (req) => {
  const user = await requireUser(req);
  await clearCart(user.id);
  return viewCart(await getUser(user.id));
});
