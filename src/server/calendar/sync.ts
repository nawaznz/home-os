/**
 * Brings the household's cached events up to date, and writes events to Google.
 *
 * Each shown calendar is fetched through one account that reaches it (the
 * family calendar through whichever adult's account works), for a window from
 * two weeks back to eight weeks ahead, and its cached events are replaced in
 * one transaction. Google calendars refresh at most every 5 minutes, ICS links
 * every 30. A refresh runs after a screen asks for events (never on a timer),
 * so it happens only while someone is looking. Nothing about events is logged.
 */
import { and, eq, inArray } from "drizzle-orm";
import { OURS } from "@/shared/calendar";
import { addDaysToDate, homeDate, homeInstant } from "@/shared/time";
import type { Db } from "../db/client";
import { calendarAccess, calendarAccount, calendarEvent, calendarSource } from "../db/schema";
import { logSafely } from "../log";
import {
  accessToken,
  deleteEvent as googleDelete,
  type EventBody,
  type GoogleConfig,
  GoogleAuthError,
  insertEvent,
  listEvents,
  patchEvent,
} from "./google";
import { fromGoogle, fromIcs, type EventRow } from "./normalise";
import { openSecret } from "./secret";
import { announceCalendar, defaultCalendarOf, WRITE_ROLES } from "./store";

export const GOOGLE_FRESH_MS = 5 * 60_000;
export const ICS_FRESH_MS = 30 * 60_000;
export const WINDOW_BACK_DAYS = 14;
export const WINDOW_AHEAD_DAYS = 56;
const ICS_MAX_BYTES = 5 * 1024 * 1024;

export type SyncDeps = { google: GoogleConfig | null; http?: typeof fetch; now?: number };

/** Access tokens last an hour; kept in memory for 50 minutes, per account. */
const tokens = new Map<string, { token: string; until: number }>();
const running = new Map<string, Promise<void>>();

export function windowAt(now: number): { from: Date; to: Date } {
  const today = homeDate(now);
  return { from: homeInstant(addDaysToDate(today, -WINDOW_BACK_DAYS), null), to: homeInstant(addDaysToDate(today, WINDOW_AHEAD_DAYS), null) };
}

async function tokenFor(deps: SyncDeps, accountId: string, sealed: string, now: number): Promise<string> {
  const cached = tokens.get(accountId);
  if (cached && cached.until > now) return cached.token;
  if (!deps.google) throw new Error("google not configured");
  const token = await accessToken(deps.google, openSecret(sealed));
  tokens.set(accountId, { token, until: now + 50 * 60_000 });
  return token;
}

export function forgetToken(accountId: string) {
  tokens.delete(accountId);
}

/** Refreshes the household's stale calendars; one run per household at a time. */
export function syncHousehold(db: Db, householdId: string, deps: SyncDeps, force = false): Promise<void> {
  const current = running.get(householdId);
  if (current) return current;
  const run = doSync(db, householdId, deps, force).finally(() => running.delete(householdId));
  running.set(householdId, run);
  return run;
}

async function doSync(db: Db, householdId: string, deps: SyncDeps, force: boolean) {
  const now = deps.now ?? Date.now();
  const sources = await db
    .select()
    .from(calendarSource)
    .where(and(eq(calendarSource.householdId, householdId), eq(calendarSource.shown, true)));
  const stale = sources.filter((s) => {
    const fresh = s.calendarKey.startsWith("ics:") ? ICS_FRESH_MS : GOOGLE_FRESH_MS;
    return force || !s.syncedAt || now - s.syncedAt.getTime() >= fresh;
  });
  if (stale.length === 0) return;
  const access = await db
    .select({ key: calendarAccess.calendarKey, role: calendarAccess.role, account: calendarAccount })
    .from(calendarAccess)
    .innerJoin(calendarAccount, eq(calendarAccount.id, calendarAccess.accountId))
    .where(and(eq(calendarAccess.householdId, householdId), inArray(calendarAccess.calendarKey, stale.map((s) => s.calendarKey))));
  const { from, to } = windowAt(now);
  let changed = false;

  for (const source of stale) {
    // Accounts that work first, and ones that can see details before free/busy-only ones.
    const routes = access
      .filter((a) => a.key === source.calendarKey)
      .sort((a, b) => Number(a.account.status !== "ok") - Number(b.account.status !== "ok") || Number(a.role === "freeBusyReader") - Number(b.role === "freeBusyReader"));
    for (const route of routes) {
      try {
        const privacy = source.privacy === "busy" ? "busy" : "full";
        let rows: EventRow[];
        if (route.account.kind === "google") {
          const token = await tokenFor(deps, route.account.id, route.account.secret, now);
          const items = await listEvents(deps.google!, token, source.calendarKey, from, to);
          rows = items.map((e) => fromGoogle(e, { privacy, role: route.role })).filter((r): r is EventRow => r !== null);
        } else {
          rows = fromIcs(await fetchIcs(openSecret(route.account.secret), deps.http ?? fetch), from, to, privacy);
        }
        await replaceEvents(db, householdId, source.calendarKey, rows, now);
        if (route.account.status !== "ok" || !route.account.lastSyncedAt || now - route.account.lastSyncedAt.getTime() > 60_000) {
          await db.update(calendarAccount).set({ status: "ok", lastSyncedAt: new Date(now) }).where(eq(calendarAccount.id, route.account.id));
          route.account.status = "ok";
        }
        changed = true;
        break;
      } catch (err) {
        logSafely("calendar sync failed", err);
        const status = err instanceof GoogleAuthError ? "reconnect" : route.account.kind === "ics" ? "error" : null;
        if (status) {
          forgetToken(route.account.id);
          await db.update(calendarAccount).set({ status }).where(eq(calendarAccount.id, route.account.id));
          route.account.status = status;
        }
        // Try the next account that reaches this calendar.
      }
    }
  }
  if (changed) await announceCalendar(db, householdId);
}

async function replaceEvents(db: Db, householdId: string, calendarKey: string, rows: EventRow[], now: number) {
  await db.transaction(async (tx) => {
    await tx.delete(calendarEvent).where(and(eq(calendarEvent.householdId, householdId), eq(calendarEvent.calendarKey, calendarKey)));
    // The same event id twice (a feed that repeats itself) is kept once.
    const unique = [...new Map(rows.map((r) => [r.eventId, r])).values()];
    for (let i = 0; i < unique.length; i += 500) {
      await tx.insert(calendarEvent).values(unique.slice(i, i + 500).map((r) => ({ ...r, householdId, calendarKey })));
    }
    await tx
      .update(calendarSource)
      .set({ syncedAt: new Date(now) })
      .where(and(eq(calendarSource.householdId, householdId), eq(calendarSource.calendarKey, calendarKey)));
  });
}

/** Hosts a pasted link may not point at: this machine and private networks. */
const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

/**
 * Normalises a pasted link: webcal:// becomes https://. Only https to a public
 * host is accepted (http://localhost only in tests), so a link can't make the
 * server fetch something on its own network.
 */
export function icsUrl(input: string, allowLocal = process.env.NODE_ENV === "test"): URL | null {
  try {
    const url = new URL(input.trim().replace(/^webcals?:\/\//i, "https://"));
    if (allowLocal && url.hostname === "localhost") return url;
    if (url.protocol !== "https:" || PRIVATE_HOST.test(url.hostname) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Fetches an ICS file politely: 15-second limit, at most 5 MB, must look like a calendar. */
export async function fetchIcs(url: string, http: typeof fetch): Promise<string> {
  const res = await http(url, { headers: { accept: "text/calendar" }, signal: AbortSignal.timeout(15_000), redirect: "follow" });
  if (!res.ok) throw new Error(`ics ${res.status}`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > ICS_MAX_BYTES) throw new Error("ics too large");
  const text = await res.text();
  if (text.length > ICS_MAX_BYTES) throw new Error("ics too large");
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("not a calendar");
  return text;
}

/* Writing events */

export type EventInput = {
  title: string;
  allDay: boolean;
  /** Local dates and times in Auckland. All-day: endDate inclusive (the last day). */
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  /** A user id or "ours". */
  forWhom: string;
};

export function bodyOf(input: EventInput): EventBody {
  const zone = "Pacific/Auckland";
  return input.allDay
    ? {
        summary: input.title,
        location: input.location,
        start: { date: input.startDate },
        end: { date: addDaysToDate(input.endDate < input.startDate ? input.startDate : input.endDate, 1) },
        forWhom: input.forWhom,
      }
    : {
        summary: input.title,
        location: input.location,
        start: { dateTime: homeInstant(input.startDate, input.startTime).toISOString(), timeZone: zone },
        end: { dateTime: homeInstant(input.endDate, input.endTime ?? input.startTime).toISOString(), timeZone: zone },
        forWhom: input.forWhom,
      };
}

type Route = { calendarKey: string; accountId: string; secret: string };

/** An account that can write to the calendar: this adult's own first, then the other adult's. */
async function writeRoute(db: Db, householdId: string, userId: string, calendarKey: string): Promise<Route | null> {
  const rows = await db
    .select({ accountId: calendarAccount.id, secret: calendarAccount.secret, userId: calendarAccount.userId })
    .from(calendarAccess)
    .innerJoin(calendarAccount, eq(calendarAccount.id, calendarAccess.accountId))
    .where(
      and(
        eq(calendarAccess.householdId, householdId),
        eq(calendarAccess.calendarKey, calendarKey),
        inArray(calendarAccess.role, WRITE_ROLES),
        eq(calendarAccount.kind, "google"),
        eq(calendarAccount.status, "ok"),
      ),
    );
  const best = rows.sort((a, b) => Number(a.userId !== userId) - Number(b.userId !== userId))[0];
  return best ? { calendarKey, accountId: best.accountId, secret: best.secret } : null;
}

/**
 * Where a new event goes: "ours" to the family calendar; an adult's to that
 * adult's default calendar, else the family calendar. An explicit calendar
 * wins when someone can write to it.
 */
export async function targetCalendar(db: Db, householdId: string, forWhom: string, explicit: string | null): Promise<string | null> {
  if (explicit) return explicit;
  const [family] = await db
    .select({ key: calendarSource.calendarKey })
    .from(calendarSource)
    .where(and(eq(calendarSource.householdId, householdId), eq(calendarSource.family, true)));
  if (forWhom === OURS) return family?.key ?? null;
  return (await defaultCalendarOf(db, forWhom)) ?? family?.key ?? null;
}

export type WriteResult = { ok: true; key: string } | { ok: false; error: "no_calendar" | "not_writable" | "reconnect" | "not_found" | "google" };

async function cacheOne(db: Db, householdId: string, calendarKey: string, row: EventRow | null, eventId: string) {
  await db.transaction(async (tx) => {
    await tx
      .delete(calendarEvent)
      .where(and(eq(calendarEvent.householdId, householdId), eq(calendarEvent.calendarKey, calendarKey), eq(calendarEvent.eventId, eventId)));
    if (row) await tx.insert(calendarEvent).values({ ...row, householdId, calendarKey });
    await announceCalendar(tx, householdId);
  });
}

async function privacyOf(db: Db, householdId: string, key: string): Promise<"full" | "busy"> {
  const [s] = await db
    .select({ privacy: calendarSource.privacy })
    .from(calendarSource)
    .where(and(eq(calendarSource.householdId, householdId), eq(calendarSource.calendarKey, key)));
  return s?.privacy === "busy" ? "busy" : "full";
}

async function withRoute<T>(
  db: Db,
  deps: SyncDeps,
  viewer: { userId: string; householdId: string },
  calendarKey: string,
  fn: (token: string, route: Route) => Promise<T>,
): Promise<T | WriteResult> {
  if (!deps.google) return { ok: false, error: "google" };
  const route = await writeRoute(db, viewer.householdId, viewer.userId, calendarKey);
  if (!route) return { ok: false, error: "not_writable" };
  try {
    return await fn(await tokenFor(deps, route.accountId, route.secret, deps.now ?? Date.now()), route);
  } catch (err) {
    logSafely("calendar write failed", err);
    if (err instanceof GoogleAuthError) {
      forgetToken(route.accountId);
      await db.update(calendarAccount).set({ status: "reconnect" }).where(eq(calendarAccount.id, route.accountId));
      return { ok: false, error: "reconnect" };
    }
    return { ok: false, error: "google" };
  }
}

export async function createEvent(db: Db, deps: SyncDeps, viewer: { userId: string; householdId: string }, input: EventInput, explicit: string | null = null): Promise<WriteResult> {
  const calendarKey = await targetCalendar(db, viewer.householdId, input.forWhom, explicit);
  if (!calendarKey) return { ok: false, error: "no_calendar" };
  const result = await withRoute(db, deps, viewer, calendarKey, async (token) => {
    const made = await insertEvent(deps.google!, token, calendarKey, bodyOf(input));
    const row = fromGoogle(made, { privacy: await privacyOf(db, viewer.householdId, calendarKey), role: "writer" });
    await cacheOne(db, viewer.householdId, calendarKey, row, made.id);
    return { ok: true as const, key: `${calendarKey}|${made.id}` };
  });
  return result;
}

/** Changes an event someone in the household can write to; a repeating event's occurrence only. */
export async function updateEvent(db: Db, deps: SyncDeps, viewer: { userId: string; householdId: string }, key: string, input: EventInput): Promise<WriteResult> {
  const found = await cachedEvent(db, viewer.householdId, key);
  if (!found) return { ok: false, error: "not_found" };
  if (found.busy) return { ok: false, error: "not_writable" };
  return withRoute(db, deps, viewer, found.calendarKey, async (token) => {
    const changed = await patchEvent(deps.google!, token, found.calendarKey, found.eventId, bodyOf(input));
    const row = fromGoogle(changed, { privacy: await privacyOf(db, viewer.householdId, found.calendarKey), role: "writer" });
    await cacheOne(db, viewer.householdId, found.calendarKey, row, found.eventId);
    return { ok: true as const, key };
  });
}

export async function removeEvent(db: Db, deps: SyncDeps, viewer: { userId: string; householdId: string }, key: string): Promise<WriteResult> {
  const found = await cachedEvent(db, viewer.householdId, key);
  if (!found) return { ok: false, error: "not_found" };
  if (found.busy) return { ok: false, error: "not_writable" };
  return withRoute(db, deps, viewer, found.calendarKey, async (token) => {
    await googleDelete(deps.google!, token, found.calendarKey, found.eventId);
    await cacheOne(db, viewer.householdId, found.calendarKey, null, found.eventId);
    return { ok: true as const, key };
  });
}

async function cachedEvent(db: Db, householdId: string, key: string) {
  const cut = key.indexOf("|");
  if (cut <= 0) return null;
  const calendarKey = key.slice(0, cut);
  const eventId = key.slice(cut + 1);
  const [row] = await db
    .select({ calendarKey: calendarEvent.calendarKey, eventId: calendarEvent.eventId, busy: calendarEvent.busy })
    .from(calendarEvent)
    .where(and(eq(calendarEvent.householdId, householdId), eq(calendarEvent.calendarKey, calendarKey), eq(calendarEvent.eventId, eventId)));
  return row ?? null;
}
