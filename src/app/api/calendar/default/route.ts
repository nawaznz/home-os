import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { adultFor } from "@/server/calendar/api";
import { setDefaultCalendar } from "@/server/calendar/store";
import { badRequest } from "@/server/http";

/** Sets the adult's own calendar for new events (one their own Google account can write to), or clears it. */
export async function PUT(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  const parsed = z.object({ key: z.string().min(1).max(300).nullable() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const result = await setDefaultCalendar(getDb(), viewer, parsed.data.key);
  if (result === "forbidden") return Response.json({ error: "not_writable" }, { status: 403 });
  return Response.json({ ok: true });
}
