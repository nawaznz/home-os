import type { NextRequest } from "next/server";
import { z } from "zod";
import { LlmError } from "@/server/llm";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { badRequest, guestModeOn, sameOrigin, unauthorised, viewerFor } from "@/server/http";
import { parseQuickAdd } from "@/server/quick-add/parse";
import { logSafely } from "@/server/log";

const body = z.object({ text: z.string().trim().min(1).max(2000) });

/**
 * Sorts free text into groceries, tasks and events. Nothing is saved here: the
 * device adds the results as ordinary changes, so they sync, work with undo and
 * follow the same rules as anything typed by hand.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return badRequest();
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  // Quick add is hidden on the kitchen screen in guest mode.
  if (!(await mayReceivePersonal(getDb(), viewer))) return guestModeOn();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();

  const speaker = viewer.kind === "user" ? viewer.name : null;
  try {
    return Response.json(await parseQuickAdd(parsed.data.text, viewer.members, speaker));
  } catch (err) {
    if (err instanceof LlmError) {
      // LlmError messages are fixed strings and never contain the text or the model's reply.
      console.error(`quick add failed: ${err.reason}: ${err.message}`);
      return Response.json({ error: err.reason }, { status: 502 });
    }
    logSafely("quick add failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}
