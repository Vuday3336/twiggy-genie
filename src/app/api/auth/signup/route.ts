import * as z from "zod";
import { issueToken, signUp } from "@/core/auth";
import { body, clientIp, profileSchema, rateLimit, route, SESSION_DAYS, setSession } from "@/lib/http";

const schema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(8, "Use at least 8 characters.").max(200),
  name: z.string().trim().min(1, "Enter your name.").max(60),
  profile: profileSchema,
});

export const POST = route(async (req) => {
  rateLimit(`auth:${clientIp(req)}`, 20);
  const userId = await signUp(await body(req, schema));
  await setSession(await issueToken(userId, "web", "browser", SESSION_DAYS));
  return { ok: true };
});
