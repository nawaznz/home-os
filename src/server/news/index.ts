import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { OURS } from "@/shared/calendar";
import { inQuietHours } from "@/shared/planes";
import { homeMinutes } from "@/shared/prayer";
import { resolveSettings } from "@/shared/settings";
import type { Viewer } from "@/shared/sync/types";
import { addDaysToDate, homeDate, homeInstant } from "@/shared/time";
import {
  ANSWERS,
  calendarTimes,
  inWindow,
  judge,
  KINDS,
  picksFor,
  plain,
  rankOf,
  sortByWhen,
  weekendOf,
  type NewsEvent,
  type Vote,
  type WeekendEvent,
  type WeekendResponse,
} from "@/shared/weekend";
import { googleConfig } from "../calendar/google";
import { createEvent, type SyncDeps, type WriteResult } from "../calendar/sync";
import type { Db } from "../db/client";
import {
  appUser,
  calendarEvent,
  household,
  newsEvent,
  newsIssue,
  newsSource,
  newsUsage,
  personProfile,
  pushSubscription,
  weekendChoice,
  weekendNotice,
} from "../db/schema";
import { logSafely } from "../log";
import { pushTo, type PushOptions } from "../push";
import { SYNC_CHANNEL, storedSettings } from "../sync/push";
import { fetchFeed, type Issue } from "./feed";
import { askModel, sortIssue, type Ask } from "./sort";

/**
 * This weekend on the server: looks at each newsletter's feed every few
 * hours, reads each new issue once, and answers with what the household's
 * rules (src/shared/weekend.ts) let through. Logs counts only.
 */
export type Source = { key: string; name: string; feed: string | undefined; muslim: boolean };

/** A source with no feed address is off. */
export const sources = (): Source[] => [
  { key: "crescent", name: "Crescent Chronicles", feed: process.env.NEWS_FEED_CRESCENT || undefined, muslim: true },
];

export const CHECK_MS = 3 * 60 * 60_000;
const RETRY_MS = 15 * 60_000;
/** Older issues have nothing left in the next 14 days worth reading. */
const ISSUE_MAX_AGE_MS = 35 * 86_400_000;
/** Model calls for newsletters in one day. */
export const DAILY_CALLS = 6;
const MAX_TRIES = 3;

const answer = z.enum(ANSWERS);
const labelsSchema = z.object({
  kind: z.enum(KINDS),
  muslim: answer,
  music: answer,
  alcohol: answer,
  visitingScholar: answer,
  online: answer,
  auckland: answer,
});

/** The same for the same event in a later issue. */
export const eventKey = (title: string, startDate: string) => createHash("sha256").update(`${startDate}|${plain(title)}`).digest("hex").slice(0, 24);

/** Version -1: something outside the sync engine changed (as for calendars). */
async function tellHomes(db: Pick<Db, "execute">, householdIds: string[]) {
  for (const householdId of householdIds) {
    await db.execute(sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version: -1, onlyUser: null })})`);
  }
}

/** Takes one of the day's model calls, in one statement so two at once can't both take the last. */
async function claimCall(db: Db, now: number): Promise<boolean> {
  const rows = await db
    .insert(newsUsage)
    .values({ day: homeDate(now), calls: 1 })
    .onConflictDoUpdate({ target: newsUsage.day, set: { calls: sql`${newsUsage.calls} + 1` }, setWhere: sql`${newsUsage.calls} < ${DAILY_CALLS}` })
    .returning({ calls: newsUsage.calls });
  return rows.length > 0;
}

export type NewsDeps = { http?: typeof fetch; ask?: Ask; list?: Source[] };

/** Run each minute (timer.ts); looks at a feed only when it is due. */
export async function lookAtNews(db: Db, now = Date.now(), deps: NewsDeps = {}): Promise<void> {
  for (const source of deps.list ?? sources()) {
    if (!source.feed) continue;
    const at = new Date(now);
    const claimed = await db
      .insert(newsSource)
      .values({ source: source.key, checkedAt: at })
      .onConflictDoUpdate({ target: newsSource.source, set: { checkedAt: at }, setWhere: lte(newsSource.checkedAt, new Date(now - CHECK_MS)) })
      .returning({ source: newsSource.source });
    if (claimed.length === 0) continue;
    try {
      await readSource(db, source, await fetchFeed(source.feed, deps.http), now, deps.ask ?? askModel());
    } catch (err) {
      logSafely(`newsletter ${source.key} failed`, err);
      await db.update(newsSource).set({ checkedAt: new Date(now - CHECK_MS + RETRY_MS) }).where(eq(newsSource.source, source.key));
    }
  }
}

async function readSource(db: Db, source: Source, feed: Issue[], now: number, ask: Ask) {
  const recent = feed.filter((i) => i.publishedAt > now - ISSUE_MAX_AGE_MS).sort((a, b) => b.publishedAt - a.publishedAt);
  if (recent.length === 0) return;
  const known = await db
    .select()
    .from(newsIssue)
    .where(and(eq(newsIssue.source, source.key), inArray(newsIssue.guid, recent.map((i) => i.guid))));
  for (const issue of recent) {
    const before = known.find((k) => k.guid === issue.guid);
    if (before && (before.complete || before.tries >= MAX_TRIES)) continue;
    await readIssue(db, source, issue, (before?.tries ?? 0) + 1, now, ask);
  }
}

async function readIssue(db: Db, source: Source, issue: Issue, tries: number, now: number, ask: Ask) {
  let calls = 0;
  const { events, complete } = await sortIssue(issue, source, async (system, user) => {
    if (!(await claimCall(db, now))) throw new Error("no calls left today");
    calls++;
    return ask(system, user);
  });
  const homes = (await db.select({ id: household.id }).from(household)).map((h) => h.id);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(newsIssue)
      .values({ source: source.key, guid: issue.guid, url: issue.url, publishedAt: new Date(issue.publishedAt), complete, tries })
      .onConflictDoUpdate({ target: [newsIssue.source, newsIssue.guid], set: { complete, tries } })
      .returning({ id: newsIssue.id });
    await tx.delete(newsEvent).where(eq(newsEvent.issueId, row.id));
    if (events.length > 0) {
      await tx.insert(newsEvent).values(events.map((e, n) => ({ ...e, issueId: row.id, n, eventKey: eventKey(e.title, e.startDate) })));
    }
    await tellHomes(tx, homes);
  });
  console.log(`newsletter ${source.key}: ${events.length} events, ${calls} model calls${complete ? "" : ", incomplete"}`);
}

/**
 * Every event still to come in the next 14 days, once each. An event in a
 * later issue replaces the same one in earlier issues, changed dates included.
 */
export async function upcoming(db: Db, now: number): Promise<NewsEvent[]> {
  const names = new Map(sources().map((s) => [s.key, s.name]));
  const rows = await db
    .select({ e: newsEvent, source: newsIssue.source, url: newsIssue.url })
    .from(newsEvent)
    .innerJoin(newsIssue, eq(newsIssue.id, newsEvent.issueId))
    .where(gte(newsIssue.publishedAt, new Date(now - ISSUE_MAX_AGE_MS)))
    .orderBy(desc(newsIssue.publishedAt), asc(newsEvent.n));
  const newest = new Map<string, string>();
  const seen = new Set<string>();
  return rows.flatMap(({ e, source, url }): NewsEvent[] => {
    const name = `${source}|${plain(e.title)}`;
    if (!newest.has(name)) newest.set(name, e.issueId);
    if (newest.get(name) !== e.issueId || seen.has(e.eventKey)) return [];
    seen.add(e.eventKey);
    const labels = labelsSchema.safeParse(e.labels);
    if (!labels.success || !inWindow(e, now)) return [];
    const { title, startDate, endDate, startTime, endTime, venue, cost, link, about } = e;
    return [
      { id: e.eventKey, title, startDate, endDate, startTime, endTime, venue, cost, link, about, source: names.get(source) ?? source, issueUrl: url, labels: labels.data },
    ];
  });
}

async function settingsOf(db: Db, householdId: string) {
  const [home] = await db.select({ settings: household.settings }).from(household).where(eq(household.id, householdId));
  return resolveSettings(storedSettings(home?.settings).settings);
}

async function eventsFor(db: Db, householdId: string, now: number): Promise<WeekendEvent[]> {
  const always = (await settingsOf(db, householdId))["weekend.always"];
  const choices = await db.select().from(weekendChoice).where(eq(weekendChoice.householdId, householdId));
  const added = choices.some((c) => c.calendarEventKey)
    ? await db.select({ c: calendarEvent.calendarKey, e: calendarEvent.eventId }).from(calendarEvent).where(eq(calendarEvent.householdId, householdId))
    : [];
  const onCalendar = new Set(added.map((r) => `${r.c}|${r.e}`));
  const kindVotes = new Map<string, number>();
  for (const c of choices) kindVotes.set(c.kind, (kindVotes.get(c.kind) ?? 0) + c.vote);
  const list = (await upcoming(db, now)).flatMap(({ labels, ...e }): WeekendEvent[] => {
    const { place, reason } = judge({ ...e, labels }, always);
    if (place === "out") return [];
    const c = choices.find((x) => x.eventKey === e.id);
    const vote = Math.sign(c?.vote ?? 0) as Vote;
    const rank = rankOf(labels, vote, kindVotes.get(labels.kind) ?? 0);
    return [{ ...e, kind: labels.kind, place, reason, vote, rank, added: !!c?.calendarEventKey && onCalendar.has(c.calendarEventKey) }];
  });
  return sortByWhen(list);
}

/** Everything for an adult's phone; only the card's picks for the kitchen screen, and in guest mode only if the household allows it. */
export async function weekendFor(db: Db, viewer: Viewer, personal: boolean, now = Date.now()): Promise<WeekendResponse> {
  const ready = sources().some((s) => s.feed);
  if (!personal && !(await settingsOf(db, viewer.householdId))["weekend.showToGuests"]) return { events: [], hidden: true, checkedAt: null, ready };
  const events = await eventsFor(db, viewer.householdId, now);
  if (viewer.kind !== "user") {
    const picks = picksFor(events, now);
    // Guests see the events, not what the household thinks of them or has planned.
    return { events: personal ? picks : picks.map((e) => ({ ...e, reason: "", vote: 0 as const, rank: 0, added: false })), checkedAt: null, ready };
  }
  const [last] = await db.select({ at: newsSource.checkedAt }).from(newsSource).orderBy(desc(newsSource.checkedAt)).limit(1);
  const [me] = await db.select({ on: personProfile.pushWeekend }).from(personProfile).where(eq(personProfile.userId, viewer.userId));
  return { events, checkedAt: last?.at.getTime() ?? null, ready, notify: me?.on ?? false };
}

const choiceOf = (householdId: string, id: string) => and(eq(weekendChoice.householdId, householdId), eq(weekendChoice.eventKey, id));
const choiceKey = [weekendChoice.householdId, weekendChoice.eventKey];

export async function voteOn(db: Db, householdId: string, id: string, vote: Vote, now = Date.now()): Promise<boolean> {
  const event = (await eventsFor(db, householdId, now)).find((e) => e.id === id);
  if (!event) return false;
  await db.insert(weekendChoice).values({ householdId, eventKey: id, kind: event.kind, vote }).onConflictDoUpdate({ target: choiceKey, set: { vote } });
  await tellHomes(db, [householdId]);
  return true;
}

/**
 * Adds a listed event to the family calendar with its place. The kitchen
 * screen (no userId) may do this too: it sends only the event's id, so all it
 * can add is something the household's own list already shows.
 */
export async function addToCalendar(
  db: Db,
  householdId: string,
  userId: string | null,
  id: string,
  now = Date.now(),
  deps: SyncDeps = { google: googleConfig() },
): Promise<WriteResult> {
  const event = (await eventsFor(db, householdId, now)).find((e) => e.id === id);
  if (!event) return { ok: false, error: "not_found" };
  if (event.added) return { ok: true, key: id };
  // The account that writes: this adult's first, else any in the household that can.
  const as = userId ?? (await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.householdId, householdId)).orderBy(appUser.createdAt).limit(1))[0]?.id;
  if (!as) return { ok: false, error: "not_writable" };
  const at = new Date(now);
  const claimed = await db
    .insert(weekendChoice)
    .values({ householdId, eventKey: id, kind: event.kind, addingAt: at })
    .onConflictDoUpdate({
      target: choiceKey,
      set: { addingAt: at },
      setWhere: or(isNull(weekendChoice.addingAt), lte(weekendChoice.addingAt, new Date(now - 60_000))),
    })
    .returning({ id: weekendChoice.eventKey });
  // Another tap is adding it right now.
  if (claimed.length === 0) return { ok: true, key: id };
  let result: WriteResult = { ok: false, error: "google" };
  try {
    result = await createEvent(db, deps, { userId: as, householdId }, { title: event.title, ...calendarTimes(event), location: event.venue, forWhom: OURS });
  } finally {
    await db
      .update(weekendChoice)
      .set({ addingAt: null, ...(result.ok && { calendarEventKey: result.key }) })
      .where(choiceOf(householdId, id));
  }
  if (result.ok) await tellHomes(db, [householdId]);
  return result;
}

const CATCH_UP_MS = 2 * 60 * 60_000;

/** Thursday's notification, to the adults who turned it on. None when there are no picks. */
export async function sendWeekendNotices(db: Db, now = Date.now(), opts: PushOptions = {}): Promise<number> {
  const day = homeDate(now);
  if (addDaysToDate(day, 1) !== weekendOf(now).friday) return 0;
  let total = 0;
  for (const { id } of await db.select({ id: household.id }).from(household)) {
    try {
      total += await noticeFor(db, id, day, now, opts);
    } catch (err) {
      logSafely("weekend notice failed", err);
    }
  }
  return total;
}

async function noticeFor(db: Db, householdId: string, day: string, now: number, opts: PushOptions): Promise<number> {
  const s = await settingsOf(db, householdId);
  const due = homeInstant(day, s["weekend.notifyAt"]).getTime();
  if (now < due || now >= due + CATCH_UP_MS || inQuietHours(homeMinutes(now), s["announce.quietStart"], s["announce.quietEnd"])) return 0;
  const to = await db
    .selectDistinct({ id: personProfile.userId })
    .from(personProfile)
    .innerJoin(pushSubscription, eq(pushSubscription.userId, personProfile.userId))
    .where(and(eq(personProfile.householdId, householdId), eq(personProfile.pushWeekend, true)));
  if (to.length === 0) return 0;
  const count = picksFor(await eventsFor(db, householdId, now), now).length;
  if (count === 0) return 0;
  // Claimed before sending, so a restart or a second server can't send twice.
  const claimed = await db.insert(weekendNotice).values({ householdId, day, sentAt: new Date(now) }).onConflictDoNothing().returning({ day: weekendNotice.day });
  if (claimed.length === 0) return 0;
  const message = { title: "This weekend", body: `${count} ${count === 1 ? "event" : "events"} picked for you`, url: "/?tab=weekend", tag: "weekend" };
  const { sent, failed } = await pushTo(db, to.map((t) => t.id), message, CATCH_UP_MS / 1000, opts);
  if (sent === 0) await db.delete(weekendNotice).where(and(eq(weekendNotice.householdId, householdId), eq(weekendNotice.day, day)));
  console.log(`weekend notice: ${sent} sent, ${failed} failed`);
  return sent;
}
