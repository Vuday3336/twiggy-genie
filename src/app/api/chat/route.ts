import * as z from "zod";
import { latestConversation, runTurn } from "@/agent/genie";
import { AppError } from "@/core/errors";
import { body, rateLimit, requireUser, route } from "@/lib/http";

export const maxDuration = 60;

const schema = z.object({ message: z.string().trim().min(1).max(1000), conversation_id: z.uuid().optional(), confirms: z.string().max(100).optional() });

export const GET = route(async (req) => ({ conversation: await latestConversation((await requireUser(req)).id) }));

/** Streams GenieEvents as SSE. Accepts the browser session or a bearer token, so the eval script runs the real thing. */
export const POST = route(async (req) => {
  const user = await requireUser(req);
  rateLimit(`chat:${user.id}`, 20);
  const { message, conversation_id, confirms } = await body(req, schema);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // The reader left. Let the turn finish so the conversation is saved consistently.
        }
      };
      try {
        for await (const event of runTurn(user.id, message, conversation_id, undefined, confirms)) send(event);
      } catch (e) {
        if (!(e instanceof AppError)) console.error("[chat]", e);
        send({ type: "error", message: e instanceof AppError ? e.message : "Something went wrong. Nothing was ordered. Try again." });
      }
      try {
        controller.close();
      } catch {}
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
});
