import type { NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { speak } from "@/server/speech";

/**
 * The spoken part of an announcement, as an audio clip, for the kitchen
 * screen to play after its chime. Takes { text }: the sentence the screen is
 * about to say (made from trips it already has), and nothing else. Not
 * personal in itself: it says back only what it was sent, and the screen's
 * own rules (guest mode, quiet hours) decide whether to ask.
 */
const STATUS = { bad_text: 400, not_configured: 503, limit: 429, provider: 502 } as const;

export async function POST(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  let body: { text?: unknown };
  try {
    body = (await req.json()) as { text?: unknown };
  } catch {
    return Response.json({ error: "bad_text" }, { status: 400 });
  }
  try {
    const r = await speak(getDb(), body.text);
    if (!r.ok) return Response.json({ error: r.error }, { status: STATUS[r.error] });
    return new Response(new Uint8Array(r.audio), {
      headers: { "content-type": r.type, "cache-control": "private, no-store", "content-length": String(r.audio.length) },
    });
  } catch (err) {
    logSafely("speech failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
