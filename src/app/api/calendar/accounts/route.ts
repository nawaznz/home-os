import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { adultFor } from "@/server/calendar/api";
import { googleConfig, revoke } from "@/server/calendar/google";
import { calendarKeyConfigured, openSecret } from "@/server/calendar/secret";
import { accountsOf, disconnectAccount, saveIcsAccount } from "@/server/calendar/store";
import { fetchIcs, forgetToken, icsUrl, syncHousehold } from "@/server/calendar/sync";
import { badRequest } from "@/server/http";
import { logSafely } from "@/server/log";
import { defaultCalendarOf } from "@/server/calendar/store";

/** The signed-in adult's own calendar connections (never the other adult's), and whether Google is set up. */
export async function GET(req: NextRequest) {
  const viewer = await adultFor(req, false);
  if (viewer instanceof Response) return viewer;
  const db = getDb();
  return Response.json(
    {
      accounts: await accountsOf(db, viewer),
      defaultCalendar: await defaultCalendarOf(db, viewer.userId),
      googleReady: googleConfig() !== null && calendarKeyConfigured(),
      icsReady: calendarKeyConfigured(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

const icsSchema = z.object({ url: z.string().trim().min(1).max(2000), name: z.string().trim().min(1).max(60) });

/** Adds a calendar by private ICS link, after checking the link really is a calendar. */
export async function POST(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  if (!calendarKeyConfigured()) return Response.json({ error: "not_set_up" }, { status: 503 });
  const parsed = icsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const url = icsUrl(parsed.data.url);
  if (!url) return badRequest("bad_link");
  try {
    await fetchIcs(url.toString(), fetch);
  } catch (err) {
    logSafely("ics check failed", err);
    return badRequest("not_a_calendar");
  }
  const db = getDb();
  const id = await saveIcsAccount(db, viewer, url.toString(), parsed.data.name);
  after(() => syncHousehold(db, viewer.householdId, { google: googleConfig() }, true).catch((err) => logSafely("calendar sync failed", err)));
  return Response.json({ id });
}

/** Disconnects one of the adult's own connections: revoked at Google, token and cached events deleted. */
export async function DELETE(req: NextRequest) {
  const viewer = await adultFor(req, true);
  if (viewer instanceof Response) return viewer;
  const parsed = z.object({ id: z.uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  const removed = await disconnectAccount(getDb(), viewer, parsed.data.id);
  if (!removed) return Response.json({ error: "not_found" }, { status: 404 });
  forgetToken(parsed.data.id);
  const cfg = googleConfig();
  if (removed.kind === "google" && cfg) {
    const token = (() => {
      try {
        return openSecret(removed.secret);
      } catch {
        return null;
      }
    })();
    if (token) after(() => revoke(cfg, token));
  }
  return Response.json({ ok: true });
}
