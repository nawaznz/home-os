import type { NextRequest } from "next/server";
import { unauthorised, viewerFor } from "@/server/http";
import { hub } from "@/server/realtime/hub";

const HEARTBEAT_MS = 20_000;

/**
 * Server-sent events: tells a device the household's version moved, so it pulls
 * the changes. The message carries only a number; data always comes from
 * /api/sync. A heartbeat keeps proxies from closing an idle connection.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      send("retry: 3000\n\n");
      send(`data: ${JSON.stringify({ version: -1 })}\n\n`);
      const unsubscribe = hub.subscribe(viewer.householdId, (version) => {
        send(`data: ${JSON.stringify({ version })}\n\n`);
      });
      const heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
