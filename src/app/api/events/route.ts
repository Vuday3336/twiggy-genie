import { getUser } from "@/core/auth";
import { viewCart } from "@/core/cart";
import { trackOrder } from "@/core/orders";
import { rateLimit, requireUser, route } from "@/lib/http";

export const maxDuration = 60;
const STREAM_MS = 50_000; // under the serverless limit; EventSource reconnects by itself
const POLL_MS = 1_500;

/**
 * Live cart and order updates (SSE). Reads the database rather than an in-process bus, so changes made from
 * Claude Desktop, a friend's group link or another server instance all show up here.
 */
export const GET = route(async (req) => {
  const { id } = await requireUser(req);
  // A page reconnects about once a minute. This leaves room for several tabs and stops one user holding every connection.
  rateLimit(`events:${id}`, 30);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const sent: Record<string, string> = {};
      const send = (event: string, data: unknown) => {
        const text = JSON.stringify(data);
        if (sent[event] === text) return;
        sent[event] = text;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${text}\n\n`));
      };
      const until = Date.now() + STREAM_MS;
      try {
        while (!req.signal.aborted && Date.now() < until) {
          send("cart", await viewCart(await getUser(id)));
          send("order", await trackOrder(id).catch(() => null));
          controller.enqueue(encoder.encode(": ping\n\n"));
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
        controller.close();
      } catch {
        // The browser went away mid-write, or the database blinked. Either way EventSource reconnects.
        try { controller.close(); } catch {}
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
});
