import * as z from "zod";
import { listOrders, placeOrder } from "@/core/orders";
import { body, requireUser, route } from "@/lib/http";

export const GET = route(async (req) => ({ orders: await listOrders((await requireUser(req)).id) }));

export const POST = route(async (req) => {
  const user = await requireUser(req);
  const { confirmation_id } = await body(req, z.object({ confirmation_id: z.string().max(100) }));
  return placeOrder(user.id, confirmation_id);
});
