import * as z from "zod";
import { createEvalUser } from "@/core/auth";
import { body, clientIp, rateLimit, route } from "@/lib/http";

const schema = z.object({
  diet: z.string().max(20).default("nonveg"),
  allergens: z.array(z.string().max(40)).max(20).nullish(),
  city: z.string().max(60).nullish(),
  budget: z.number().nullish(),
});

/** Contract endpoint for automated tests: a fresh user with this profile, and an MCP bearer token for them. */
export const POST = route(async (req) => {
  rateLimit(`eval:${clientIp(req)}`, 240);
  const p = await body(req, schema);
  const token = await createEvalUser({ diet: p.diet, allergens: p.allergens ?? [], city: p.city ?? "Bengaluru", budget: p.budget });
  return { token };
});
