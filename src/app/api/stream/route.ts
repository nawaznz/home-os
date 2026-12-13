import type { NextRequest } from "next/server";
import { unauthorised, viewerFor } from "@/server/http";
import { hub } from "@/server/realtime/hub";
import { audienceOf, hearsChange } from "@/server/sync/visibility";

const HEARTBEAT_MS = 20_000;

/**
 * Server-sent events: tells a device the household's version moved, so it pulls
 * the changes. The message carries only a number; data always comes from
 * /api/sync. A heartbeat keeps proxies from closing an idle connection.
 * A change to someone's private tasks is announced only to that person's devices.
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
      // The first message also carries the server's build, so a page from an older build knows to reload.
      send(`data: ${JSON.stringify({ version: -1, build: process.env.APP_BUILD_ID ?? null })}\n\n`);
      const audience = audienceOf(viewer);
      const unsubscribe = hub.subscribe(viewer.householdId, (version, onlyUser) => {
        if (!hearsChange(audience, onlyUser)) return;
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
