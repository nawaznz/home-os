import type { NextRequest } from "next/server";
import { getDb } from "@/server/db/client";
import { adultFor, calendarPatchSchema } from "@/server/calendar/api";
import { updateCalendar } from "@/server/calendar/store";
import { badRequest } from "@/server/http";

/** Changes a calendar's household settings; only an adult whose own account reaches it. */
export async function PATCH(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  const parsed = calendarPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const { key, ...patch } = parsed.data;
  const result = await updateCalendar(getDb(), viewer, key, patch);
  if (result === "forbidden") return Response.json({ error: "not_yours" }, { status: 403 });
  if (result === "bad") return badRequest();
  return Response.json({ ok: true });
}
