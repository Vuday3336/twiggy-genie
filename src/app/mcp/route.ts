import { createMcpHandler } from "@modelcontextprotocol/server";
import { userForToken } from "@/core/auth";
import { AppError } from "@/core/errors";
import { bearer, rateLimit } from "@/lib/http";
import { createMcpServer } from "@/mcp/server";

export const maxDuration = 60;

// Stateless Streamable HTTP: every request gets a fresh server bound to the token's user, so any instance can serve it.
const handler = createMcpHandler((ctx) => createMcpServer(ctx.authInfo!.clientId));

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "mcp-session-id, www-authenticate",
};

async function serve(req: Request) {
  // Bearer only. The browser session cookie is ignored here, so the open CORS policy exposes nothing.
  const token = bearer(req);
  const user = token ? await userForToken(token, "mcp") : null;
  if (!token || !user) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing or invalid bearer token. Create one on the Connect page or with POST /api/eval/token." } },
      { status: 401, headers: { ...CORS, "WWW-Authenticate": 'Bearer realm="twiggy"' } },
    );
  }
  // Generous for an assistant working through an order, low enough that one token cannot swamp the database.
  try {
    rateLimit(`mcp:${user.id}`, 600);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32029, message: e.message } }, { status: 429, headers: { ...CORS, "Retry-After": "60" } });
  }
  const res = await handler.fetch(req, { authInfo: { token, clientId: user.id, scopes: ["order"] } });
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

export { serve as GET, serve as POST, serve as DELETE };
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
