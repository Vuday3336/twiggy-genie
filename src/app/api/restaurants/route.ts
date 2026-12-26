import * as z from "zod";
import { search } from "@/core/catalog";
import { requireUser, route } from "@/lib/http";

const num = z.coerce.number().optional();
const bool = z.enum(["true", "false"]).transform((v) => v === "true").optional();
const schema = z.object({
  query: z.string().max(200).optional(),
  cuisine: z.string().max(60).optional(),
  restaurant_id: z.string().max(20).optional(),
  veg_only: bool,
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  exclude_allergens: z.string().max(400).transform((s) => s.split(",")).optional(),
  min_price: num, max_price: num, min_rating: num, max_eta_minutes: num, min_spice: num, max_spice: num,
  include_closed: bool,
  sort: z.enum(["best", "price", "eta", "rating"]).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

/** GET /api/restaurants?cuisine=Chinese&max_price=300&max_eta_minutes=40 */
export const GET = route(async (req) => {
  const user = await requireUser(req);
  return search(user, schema.parse(Object.fromEntries(new URL(req.url).searchParams)));
});
