import * as z from "zod";
import { groupView, guestAdd } from "@/core/group";
import { body, clientIp, rateLimit, route } from "@/lib/http";

type Ctx = { params: Promise<{ token: string }> };
const guest = z.object({ name: z.string().max(60), diet: z.string().max(20), allergens: z.array(z.string().max(40)).max(20) });

export const GET = route<Ctx>(async (_req, { params }) => groupView((await params).token));

/** With dish_id: add it. Without: the menu filtered for this guest. */
export const POST = route<Ctx>(async (req, { params }) => {
  rateLimit(`group:${clientIp(req)}`, 60);
  const { token } = await params;
  const input = await body(req, z.object({ guest, dish_id: z.string().max(20).optional(), quantity: z.number().optional() }));
  return input.dish_id ? guestAdd(token, input.guest, input.dish_id, input.quantity ?? 1) : groupView(token, input.guest);
});
