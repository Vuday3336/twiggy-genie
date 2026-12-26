import * as z from "zod";
import { issueToken, logIn } from "@/core/auth";
import { body, clientIp, rateLimit, route, SESSION_DAYS, setSession } from "@/lib/http";

const schema = z.object({ email: z.string().max(200), password: z.string().max(200) });

export const POST = route(async (req) => {
  const { email, password } = await body(req, schema);
  rateLimit(`auth:${clientIp(req)}`, 20);
  // Keyed on address and email together, so nobody can lock a stranger out by guessing at their email.
  rateLimit(`login:${clientIp(req)}:${email.toLowerCase()}`, 8);
  await setSession(await issueToken(await logIn(email, password), "web", "browser", SESSION_DAYS));
  return { ok: true };
});
