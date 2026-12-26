import * as z from "zod";
import { issueToken, listMcpTokens, revokeMcpToken } from "@/core/auth";
import { body, requireBrowser, route } from "@/lib/http";

export const GET = route(async (req) => ({ tokens: await listMcpTokens((await requireBrowser(req)).id) }));

export const POST = route(async (req) => {
  const user = await requireBrowser(req);
  const { label } = await body(req, z.object({ label: z.string().trim().min(1).max(40) }));
  return { token: await issueToken(user.id, "mcp", label, 90) };
});

export const DELETE = route(async (req) => {
  const user = await requireBrowser(req);
  const { id } = await body(req, z.object({ id: z.uuid() }));
  await revokeMcpToken(user.id, id);
  return { ok: true };
});
