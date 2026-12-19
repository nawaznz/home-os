/**
 * Calendar connections and the household's calendar choices.
 *
 * - An account (a Google account or an ICS link) belongs to the adult who
 *   connected it. Only they can list, change or disconnect it.
 * - Calendars are kept once per household by key, whichever accounts reach
 *   them. Their settings (shown, owner, colour, privacy, kitchen, family) can be
 *   changed by any adult whose own account reaches that calendar.
 * - Every shown calendar is shared with the whole household; the kitchen screen
 *   gets only those with "kitchen" on, and nothing in guest mode.
 */
import { and, eq, gt, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import type { CalEvent, CalendarInfo, EventsResponse, Privacy } from "@/shared/calendar";
import { CAL_COLOURS, nearestCalColour, OURS } from "@/shared/calendar";
import type { Viewer } from "@/shared/sync/types";
import type { Db } from "../db/client";
import { calendarAccess, calendarAccount, calendarEvent, calendarPref, calendarSource, flightOverride } from "../db/schema";
import { SYNC_CHANNEL } from "../sync/push";
import type { GoogleCalendar } from "./google";
import { sealSecret } from "./secret";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Exec = Db | Tx;

export const WRITE_ROLES = ["owner", "writer"];

/** Tells every device of the household to look again (the version number -1 means "check"). */
export async function announceCalendar(db: Exec, householdId: string) {
  await db.execute(sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version: -1, onlyUser: null })})`);
}

/** Which calendars start shown: your own and ones you can edit (the family calendar), not subscriptions such as holidays. */
const shownByDefault = (c: GoogleCalendar) => !c.hidden && (c.primary || c.accessRole === "owner" || c.accessRole === "writer");

/**
 * Saves a Google connection for this adult (the same Google account connected
 * again replaces its token), and the calendars it reaches. A calendar new to
 * the household gets defaults: shown if it is the adult's own or one they can
 * edit, owned by them, a colour near Google's, full details, on the kitchen screen.
 */
export async function saveGoogleAccount(
  db: Db,
  viewer: { userId: string; householdId: string },
  account: { sub: string; email: string; refreshToken: string },
  calendars: GoogleCalendar[],
): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(calendarAccount)
      .values({
        householdId: viewer.householdId,
        userId: viewer.userId,
        kind: "google",
        label: account.email.slice(0, 200),
        googleSub: account.sub,
        secret: sealSecret(account.refreshToken),
        status: "ok",
      })
      .onConflictDoUpdate({
        target: [calendarAccount.userId, calendarAccount.googleSub],
        set: { secret: sealSecret(account.refreshToken), status: "ok", label: account.email.slice(0, 200) },
      })
      .returning({ id: calendarAccount.id });
    await setAccess(tx, viewer, row.id, calendars.map((c) => ({
      key: c.id,
      name: (c.summaryOverride ?? c.summary ?? c.id).slice(0, 200),
      role: c.accessRole,
      shown: shownByDefault(c),
      colour: nearestCalColour(c.backgroundColor),
    })));
    await announceCalendar(tx, viewer.householdId);
    return row.id;
  });
}

/** Adds a private ICS link for this adult, shown, owned by them, read-only. */
export async function saveIcsAccount(db: Db, viewer: { userId: string; householdId: string }, url: string, name: string): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(calendarAccount)
      .values({ householdId: viewer.householdId, userId: viewer.userId, kind: "ics", label: name.slice(0, 100), secret: sealSecret(url) })
      .returning({ id: calendarAccount.id });
    const used = await tx.select({ colour: calendarSource.colour }).from(calendarSource).where(eq(calendarSource.householdId, viewer.householdId));
    const colour = CAL_COLOURS.find((c) => !used.some((u) => u.colour === c)) ?? "grey";
    await setAccess(tx, viewer, row.id, [{ key: `ics:${row.id}`, name: name.slice(0, 100), role: "reader", shown: true, colour }]);
    await announceCalendar(tx, viewer.householdId);
    return row.id;
  });
}

async function setAccess(
  tx: Tx,
  viewer: { userId: string; householdId: string },
  accountId: string,
  calendars: { key: string; name: string; role: string; shown: boolean; colour: string }[],
) {
  await tx.delete(calendarAccess).where(eq(calendarAccess.accountId, accountId));
  if (calendars.length === 0) return;
  await tx.insert(calendarAccess).values(calendars.map((c) => ({ accountId, householdId: viewer.householdId, calendarKey: c.key, role: c.role })));
  for (const c of calendars) {
    await tx
      .insert(calendarSource)
      .values({ householdId: viewer.householdId, calendarKey: c.key, name: c.name, shown: c.shown, owner: viewer.userId, colour: c.colour })
      // Already known (the family calendar through the other adult's account): keep the household's choices.
      .onConflictDoUpdate({ target: [calendarSource.householdId, calendarSource.calendarKey], set: { name: c.name } });
  }
}

export type AccountView = {
  id: string;
  kind: "google" | "ics";
  label: string;
  status: "ok" | "reconnect" | "error";
  lastSyncedAt: number | null;
  calendars: (CalendarInfo & { shown: boolean; privacy: Privacy; kitchen: boolean; role: string; writable: boolean })[];
};

/** This adult's own connections and the calendars each reaches. Never another adult's. */
export async function accountsOf(db: Db, viewer: { userId: string; householdId: string }): Promise<AccountView[]> {
  const accounts = await db
    .select({ id: calendarAccount.id, kind: calendarAccount.kind, label: calendarAccount.label, status: calendarAccount.status, lastSyncedAt: calendarAccount.lastSyncedAt })
    .from(calendarAccount)
    .where(and(eq(calendarAccount.userId, viewer.userId), eq(calendarAccount.householdId, viewer.householdId)))
    .orderBy(calendarAccount.createdAt);
  if (accounts.length === 0) return [];
  const rows = await db
    .select({ accountId: calendarAccess.accountId, role: calendarAccess.role, source: calendarSource })
    .from(calendarAccess)
    .innerJoin(calendarSource, and(eq(calendarSource.householdId, calendarAccess.householdId), eq(calendarSource.calendarKey, calendarAccess.calendarKey)))
    .where(inArray(calendarAccess.accountId, accounts.map((a) => a.id)));
  return accounts.map((a) => ({
    id: a.id,
    kind: a.kind as AccountView["kind"],
    label: a.label,
    status: a.status as AccountView["status"],
    lastSyncedAt: a.lastSyncedAt?.getTime() ?? null,
    calendars: rows
      .filter((r) => r.accountId === a.id)
      .map((r) => ({
        key: r.source.calendarKey,
        name: r.source.name,
        owner: r.source.owner,
        colour: r.source.colour as CalendarInfo["colour"],
        family: r.source.family,
        shown: r.source.shown,
        privacy: r.source.privacy as Privacy,
        kitchen: r.source.kitchen,
        role: r.role,
        writable: a.kind === "google" && WRITE_ROLES.includes(r.role),
      }))
      .sort((x, y) => Number(y.shown) - Number(x.shown) || x.name.localeCompare(y.name)),
  }));
}

/** Whether this adult's own accounts reach a calendar (and with which roles). */
async function myRoles(db: Exec, viewer: { userId: string; householdId: string }, key: string): Promise<string[]> {
  const rows = await db
    .select({ role: calendarAccess.role, kind: calendarAccount.kind })
    .from(calendarAccess)
    .innerJoin(calendarAccount, eq(calendarAccount.id, calendarAccess.accountId))
    .where(and(eq(calendarAccount.userId, viewer.userId), eq(calendarAccess.householdId, viewer.householdId), eq(calendarAccess.calendarKey, key)));
  return rows.map((r) => (r.kind === "google" ? r.role : "ics"));
}

export type CalendarPatch = Partial<{ shown: boolean; owner: string; colour: string; privacy: Privacy; kitchen: boolean; family: boolean }>;

/**
 * Changes one calendar's household settings, if this adult's own account
 * reaches it. Marking the family calendar unmarks any other and makes it
 * "Ours". Hiding it or making it Busy clears what was stored for it at once.
 */
export async function updateCalendar(
  db: Db,
  viewer: { userId: string; householdId: string; members: { id: string }[] },
  key: string,
  patch: CalendarPatch,
): Promise<"ok" | "forbidden" | "bad"> {
  if (patch.owner !== undefined && patch.owner !== OURS && !viewer.members.some((m) => m.id === patch.owner)) return "bad";
  return db.transaction(async (tx) => {
    if ((await myRoles(tx, viewer, key)).length === 0) return "forbidden";
    if (patch.family) {
      await tx
        .update(calendarSource)
        .set({ family: false })
        .where(and(eq(calendarSource.householdId, viewer.householdId), eq(calendarSource.family, true)));
    }
    const set: Partial<typeof calendarSource.$inferInsert> = {};
    if (patch.shown !== undefined) set.shown = patch.shown;
    if (patch.owner !== undefined) set.owner = patch.owner;
    if (patch.colour !== undefined) set.colour = patch.colour;
    if (patch.privacy !== undefined) set.privacy = patch.privacy;
    if (patch.kitchen !== undefined) set.kitchen = patch.kitchen;
    if (patch.family !== undefined) {
      set.family = patch.family;
      if (patch.family) set.owner = OURS;
    }
    // A change in what is stored means fetching again.
    if (patch.privacy !== undefined || patch.shown) set.syncedAt = null;
    const where = and(eq(calendarSource.householdId, viewer.householdId), eq(calendarSource.calendarKey, key));
    await tx.update(calendarSource).set(set).where(where);
    const eventsOf = and(eq(calendarEvent.householdId, viewer.householdId), eq(calendarEvent.calendarKey, key));
    if (patch.shown === false) await tx.delete(calendarEvent).where(eventsOf);
    if (patch.privacy === "busy") await tx.update(calendarEvent).set({ title: null, location: null, busy: true }).where(eventsOf);
    await announceCalendar(tx, viewer.householdId);
    return "ok";
  });
}

/** Sets this adult's calendar for new events: one their own Google account can write to. */
export async function setDefaultCalendar(db: Db, viewer: { userId: string; householdId: string }, key: string | null): Promise<"ok" | "forbidden"> {
  if (key !== null && !(await myRoles(db, viewer, key)).some((r) => WRITE_ROLES.includes(r))) return "forbidden";
  await db
    .insert(calendarPref)
    .values({ userId: viewer.userId, householdId: viewer.householdId, defaultCalendarKey: key })
    .onConflictDoUpdate({ target: calendarPref.userId, set: { defaultCalendarKey: key } });
  return "ok";
}

export async function defaultCalendarOf(db: Exec, userId: string): Promise<string | null> {
  const [row] = await db.select({ key: calendarPref.defaultCalendarKey }).from(calendarPref).where(eq(calendarPref.userId, userId));
  return row?.key ?? null;
}

/**
 * Removes one of this adult's connections: its token, its access, and every
 * calendar (and cached event) no other connected account still reaches. The
 * family calendar stays while the other adult's account reaches it. Returns
 * the sealed secret so the caller can revoke it at Google, or null if the
 * account isn't this adult's.
 */
export async function disconnectAccount(
  db: Db,
  viewer: { userId: string; householdId: string },
  accountId: string,
): Promise<{ kind: string; secret: string } | null> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .delete(calendarAccount)
      .where(and(eq(calendarAccount.id, accountId), eq(calendarAccount.userId, viewer.userId), eq(calendarAccount.householdId, viewer.householdId)))
      .returning({ kind: calendarAccount.kind, secret: calendarAccount.secret });
    if (!account) return null;
    await removeOrphans(tx, viewer.householdId);
    await announceCalendar(tx, viewer.householdId);
    return account;
  });
}

/** Deletes calendars no account reaches any more, their events, and default choices pointing at them. */
async function removeOrphans(tx: Tx, householdId: string) {
  const reached = tx.selectDistinct({ key: calendarAccess.calendarKey }).from(calendarAccess).where(eq(calendarAccess.householdId, householdId));
  await tx.delete(calendarEvent).where(and(eq(calendarEvent.householdId, householdId), notInArray(calendarEvent.calendarKey, reached)));
  await tx.delete(calendarSource).where(and(eq(calendarSource.householdId, householdId), notInArray(calendarSource.calendarKey, reached)));
  await tx
    .update(calendarPref)
    .set({ defaultCalendarKey: null })
    .where(and(eq(calendarPref.householdId, householdId), notInArray(calendarPref.defaultCalendarKey, reached)));
}

/**
 * The merged calendar for a viewer between two instants: every shown calendar
 * for an adult; for the kitchen screen only those with "kitchen" on. The guest
 * mode check is the caller's (mayReceivePersonal).
 */
export async function eventsFor(db: Db, viewer: Viewer, from: Date, to: Date): Promise<Omit<EventsResponse, "syncedAt"> & { syncedAt: number | null }> {
  const sources = await db
    .select()
    .from(calendarSource)
    .where(
      and(
        eq(calendarSource.householdId, viewer.householdId),
        eq(calendarSource.shown, true),
        viewer.kind === "device" ? eq(calendarSource.kitchen, true) : undefined,
      ),
    );
  if (sources.length === 0) return { events: [], calendars: [], syncedAt: null };
  const keys = sources.map((s) => s.calendarKey);
  const writable = new Set(
    (
      await db
        .selectDistinct({ key: calendarAccess.calendarKey })
        .from(calendarAccess)
        .innerJoin(calendarAccount, eq(calendarAccount.id, calendarAccess.accountId))
        .where(
          and(
            eq(calendarAccess.householdId, viewer.householdId),
            inArray(calendarAccess.calendarKey, keys),
            inArray(calendarAccess.role, WRITE_ROLES),
            eq(calendarAccount.kind, "google"),
            eq(calendarAccount.status, "ok"),
          ),
        )
    ).map((r) => r.key),
  );
  const rows = await db
    .select()
    .from(calendarEvent)
    .where(
      and(
        eq(calendarEvent.householdId, viewer.householdId),
        inArray(calendarEvent.calendarKey, keys),
        lt(calendarEvent.startsAt, to),
        or(gt(calendarEvent.endsAt, from), and(eq(calendarEvent.endsAt, calendarEvent.startsAt), gt(calendarEvent.startsAt, from))),
      ),
    )
    .orderBy(calendarEvent.startsAt)
    .limit(3000);
  // Flight numbers typed on a phone win over those found in the event.
  const typed = new Map(
    (
      await db
        .select({ eventKey: flightOverride.eventKey, idents: flightOverride.idents })
        .from(flightOverride)
        .where(eq(flightOverride.householdId, viewer.householdId))
    ).map((o) => [o.eventKey, o.idents]),
  );
  const flightOf = (r: (typeof rows)[number], key: string): CalEvent["flight"] => {
    if (r.busy || r.allDay) return undefined;
    const t = typed.get(key);
    if (t) return { idents: t, manual: true };
    return r.flightIdents?.length ? { idents: r.flightIdents, manual: false } : undefined;
  };
  const events: CalEvent[] = rows.map((r) => ({
    key: `${r.calendarKey}|${r.eventId}`,
    calendarKey: r.calendarKey,
    eventId: r.eventId,
    icalUid: r.icalUid,
    allDay: r.allDay,
    start: r.startsAt.getTime(),
    end: r.endsAt.getTime(),
    startDate: r.startDate,
    endDate: r.endDate,
    title: r.busy ? null : r.title,
    location: r.busy ? null : r.location,
    busy: r.busy,
    tentative: r.tentative,
    forWhom: r.forWhom,
    editable: !r.busy && writable.has(r.calendarKey),
    recurring: r.recurring,
    flight: flightOf(r, `${r.calendarKey}|${r.eventId}`),
  }));
  const synced = sources.map((s) => s.syncedAt?.getTime() ?? 0).filter((n) => n > 0);
  return {
    events,
    calendars: sources.map((s) => ({ key: s.calendarKey, name: s.name, owner: s.owner, colour: s.colour as CalendarInfo["colour"], family: s.family })),
    syncedAt: synced.length ? Math.min(...synced) : null,
  };
}
