import type { NextRequest } from "next/server";
import type { ResolvedViewer } from "../auth/viewer";
import { unauthorised } from "../http";

/** An adult, signed in (never the kitchen screen): uploads and changes. Pass the route's own viewerFor(req). */
export function songAdult(viewer: ResolvedViewer | null) {
  if (!viewer) return unauthorised();
  if (viewer.kind !== "user") return Response.json({ error: "adults_only" }, { status: 403 });
  return { userId: viewer.userId, householdId: viewer.householdId };
}

/** Anyone of the household: a signed-in adult or a paired screen (guest mode included: songs hold nothing personal). */
export function songListener(viewer: ResolvedViewer | null) {
  if (!viewer) return unauthorised();
  return { householdId: viewer.householdId };
}

/** The request body, or "too_big" once it passes `max` bytes (read in pieces, never all at once past the cap). */
export async function readCapped(req: NextRequest, max: number): Promise<Uint8Array | "too_big" | null> {
  const declared = Number(req.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > max) return "too_big";
  if (!req.body) return null;
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return "too_big";
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
