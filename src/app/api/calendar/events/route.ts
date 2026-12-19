import { randomUUID } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { z } from "zod";
import type { EventsResponse } from "@/shared/calendar";
import { OURS } from "@/shared/calendar";
import { addDaysToDate, homeInstant, isRealDate } from "@/shared/time";
import { getDb } from "@/server/db/client";
import { mayReceivePersonal } from "@/server/guest";
import { adultFor, eventInputSchema } from "@/server/calendar/api";
import { googleConfig } from "@/server/calendar/google";
import { eventsFor } from "@/server/calendar/store";
import { flightsFor } from "@/server/flights";
import { createEvent, removeEvent, syncHousehold, updateEvent, type WriteResult } from "@/server/calendar/sync";
import { badRequest, unauthorised, viewerFor } from "@/server/http";
import { logSafely } from "@/server/log";
import { pushMutations } from "@/server/sync/push";

/** Longest range one request may ask for, in days. */
const MAX_DAYS = 70;

/**
 * The household's merged calendar for ?from=YYYY-MM-DD&to=YYYY-MM-DD (Auckland
 * dates, inclusive). Personal data: the kitchen screen gets nothing in guest
 * mode (mayReceivePersonal), and only calendars with "Show on kitchen screen"
 * on otherwise. Stale calendars are refreshed after the reply is sent.
 */
export async function GET(req: NextRequest) {
  const viewer = await viewerFor(req);
  if (!viewer) return unauthorised();
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  if (!isRealDate(from) || !isRealDate(to) || to < from || to > addDaysToDate(from, MAX_DAYS)) return badRequest();
  const db = getDb();
  try {
    if (!(await mayReceivePersonal(db, viewer))) {
      const body: EventsResponse = { events: [], calendars: [], hidden: true, syncedAt: null };
      return Response.json(body, { headers: { "cache-control": "no-store" } });
    }
    const body: EventsResponse = await eventsFor(db, viewer, homeInstant(from, null), homeInstant(addDaysToDate(to, 1), null));
    body.flights = await flightsFor(db, viewer, body.events);
    after(() => syncHousehold(db, viewer.householdId, { google: googleConfig() }).catch((err) => logSafely("calendar sync failed", err)));
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    logSafely("calendar events failed", err);
    return Response.json({ error: "server" }, { status: 500 });
  }
}

const reply = (r: WriteResult) =>
  r.ok
    ? Response.json(r)
    : Response.json(r, { status: r.error === "not_found" ? 404 : r.error === "google" ? 502 : r.error === "reconnect" ? 409 : 403 });

const createSchema = z.object({
  event: eventInputSchema,
  /** A quick-add suggestion this event accepts. */
  suggestionId: z.uuid().optional(),
  calendarKey: z.string().min(1).max(300).optional(),
});

/** Adds an event: to the family calendar for "Ours", else to that adult's default calendar. Adults only. */
export async function POST(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const { event, suggestionId, calendarKey } = parsed.data;
  if (event.forWhom !== OURS && !viewer.members.some((m) => m.id === event.forWhom)) return badRequest();
  const db = getDb();
  const result = await createEvent(db, { google: googleConfig() }, viewer, event, calendarKey ?? null);
  if (result.ok && suggestionId) {
    await pushMutations(db, viewer.householdId, viewer.userId, [{ mid: randomUUID(), at: Date.now(), type: "suggestion.accept", suggestionId }]);
  }
  return reply(result);
}

/** Changes an event (a repeating event's occurrence only). */
export async function PATCH(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  const parsed = z.object({ key: z.string().min(3).max(1200), event: eventInputSchema }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const { key, event } = parsed.data;
  if (event.forWhom !== OURS && !viewer.members.some((m) => m.id === event.forWhom)) return badRequest();
  return reply(await updateEvent(getDb(), { google: googleConfig() }, viewer, key, event));
}

/** Deletes an event (a repeating event's occurrence only). */
export async function DELETE(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  const parsed = z.object({ key: z.string().min(3).max(1200) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  return reply(await removeEvent(getDb(), { google: googleConfig() }, viewer, parsed.data.key));
}
