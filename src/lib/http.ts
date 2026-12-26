import { cookies } from "next/headers";
import * as z from "zod";
import { userForToken, type User } from "@/core/auth";
import { AppError } from "@/core/errors";

export const SESSION_COOKIE = "twiggy_session";
const SESSION_DAYS = 14;

export async function setSession(token: string) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}
export { SESSION_DAYS };

export function bearer(req: Request): string | null {
  return req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
}

/** A bearer token wins over the cookie. Used by every REST route that touches user data. */
export async function requireUser(req: Request): Promise<User> {
  const token = bearer(req);
  const cookie = token ? undefined : (await cookies()).get(SESSION_COOKIE)?.value;
  const user = token ? await userForToken(token) : cookie ? await userForToken(cookie, "web") : null;
  if (!user) throw new AppError("UNAUTHENTICATED", "Log in first, or send a valid bearer token.", 401);
  return user;
}

/** For account changes. An assistant's token can order food, but cannot mint more tokens or rewrite the allergies. */
export async function requireBrowser(req: Request): Promise<User> {
  if (bearer(req)) throw new AppError("BROWSER_ONLY", "Change this on the Twiggy site. Assistant tokens cannot edit the account.", 403);
  return requireUser(req);
}

/** Cookie-authenticated writes must come from our own pages. Bearer requests carry no ambient credential. */
function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  // Only a request riding on the session cookie can be forged by another site. Token and anonymous calls
  // (the eval harness, curl, an assistant) carry nothing ambient and are left alone.
  if (bearer(req) || !req.headers.get("cookie")?.includes(`${SESSION_COOKIE}=`)) return;
  // Browsers say where a request came from even when they omit Origin. Anything but our own pages is refused.
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new AppError("BAD_ORIGIN", "Cross-site request refused.", 403);
  // A form on another site can only post as text or form data, never as JSON, so a body must say it is JSON.
  const type = req.headers.get("content-type") ?? "";
  if (Number(req.headers.get("content-length") ?? 0) > 0 && !type.includes("application/json")) {
    throw new AppError("BAD_CONTENT_TYPE", "Send the body as application/json.", 415);
  }
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  // "Origin: null" (sandboxed frames, some redirects) does not parse: treat it as a foreign origin, not a crash.
  const from = URL.canParse(origin) ? new URL(origin).host : null;
  if (from !== host) throw new AppError("BAD_ORIGIN", "Cross-site request refused.", 403);
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response | object>;

/** Wraps a route: JSON out, AppError and validation errors as clean 4xx, everything else logged as a plain 500. */
export function route<C = unknown>(handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      if (req.method !== "GET") assertSameOrigin(req);
      const out = await handler(req, ctx);
      return out instanceof Response ? out : Response.json(out);
    } catch (e) {
      if (e instanceof AppError) return Response.json({ error: { code: e.code, message: e.message, ...e.details } }, { status: e.status });
      if (e instanceof z.ZodError) {
        const first = e.issues[0]!;
        const field = first.path.join(".");
        return Response.json({ error: { code: "INVALID_INPUT", message: `${field ? `${field}: ` : ""}${first.message}` } }, { status: 400 });
      }
      console.error(`[${req.method} ${new URL(req.url).pathname}]`, e);
      return Response.json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Try again." } }, { status: 500 });
    }
  };
}

const MAX_BODY_BYTES = 32_000;

/** Reads a JSON body, refusing anything larger than any real request here could be. */
export async function body<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const tooBig = () => new AppError("BODY_TOO_LARGE", "The request body is too large.", 413);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw tooBig();
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw tooBig();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AppError("INVALID_JSON", "The request body must be JSON.");
  }
  return schema.parse(raw);
}

// Best-effort limiter, per server instance. A multi-instance deployment would move this to Redis.
const hits = new Map<string, number[]>();
export function rateLimit(key: string, max: number, windowMs = 60_000) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
  if (recent.length >= max) throw new AppError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429);
  recent.push(now);
  // Keep the map bounded without forgetting live counters: drop expired keys first, then the oldest ones.
  if (hits.size > MAX_KEYS) {
    for (const [k, times] of hits) if (times.at(-1)! <= now - windowMs) hits.delete(k);
    for (const k of hits.keys()) {
      if (hits.size <= MAX_KEYS) break;
      hits.delete(k);
    }
  }
  hits.delete(key); // re-insert so the map stays ordered by last use
  hits.set(key, recent);
}
const MAX_KEYS = 50_000;

/**
 * The caller's address, from the header the hosting platform sets itself. With no trusted proxy in front, the
 * headers are whatever the caller typed, so they are ignored and every caller shares one bucket: a forged
 * header can then never buy a fresh allowance.
 */
export const clientIp = (req: Request) => {
  if (!behindProxy()) return "direct";
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "direct";
};
/** Forwarding headers are believed only where a proxy we trust writes them: on Vercel, or when TRUST_PROXY=1 says so. */
const behindProxy = () => Boolean(process.env.VERCEL) || process.env.TRUST_PROXY === "1";

export const profileSchema = z.object({
  city: z.string().max(60),
  area: z.string().max(60).optional(),
  street: z.string().max(200).optional(),
  diet: z.string().max(20),
  allergens: z.array(z.string().max(40)).max(20),
  budget: z.number().nullable().optional(),
});
