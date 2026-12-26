import { createDemoUser, issueToken } from "@/core/auth";
import { clientIp, rateLimit, route, setSession } from "@/lib/http";

/** One click into the app: a fresh user with a profile that makes the guardrails visible. */
export const POST = route(async (req) => {
  rateLimit(`demo:${clientIp(req)}`, 20);
  await setSession(await issueToken(await createDemoUser(), "web", "demo", 2));
  return { ok: true };
});
