import { and, asc, eq, isNull, not, or } from "drizzle-orm";
import { dueKey, isOverdue, timeOfDayText } from "@/client/lists";
import { badgeFor } from "@/client/people";
import { binNotice, binsText, weekdayOf } from "@/shared/bins";
import { byDay, eventTitle, itemTime, mergeEvents, OURS, type CalendarInfo, type CalEvent } from "@/shared/calendar";
import { clockText, homeMinutes, prayerRows } from "@/shared/prayer";
import type { Member, Viewer } from "@/shared/sync/types";
import { addDaysToDate, homeDate, homeInstant } from "@/shared/time";
import {
  WIDGET_FEED_VERSION,
  WIDGET_PEOPLE_COLOURS,
  type DualColour,
  type WidgetDay,
  type WidgetFeed,
  type WidgetPrayer,
  type WidgetTask,
  type WidgetWho,
} from "@/shared/widget";
import { eventsFor } from "../calendar/store";
import type { Db } from "../db/client";
import { appUser, groceryItem, task } from "../db/schema";
import { householdSettings } from "../settings";
import type { WidgetKeyOwner } from "./keys";

/** Most events sent for one day; the rest are counted. */
const EVENTS_PER_DAY = 8;
/** Most of today's tasks sent; the rest are counted. */
const TASKS_SENT = 6;
const MINUTE = 60_000;

/**
 * The widget feed for one adult, as they would see it in the app:
 * - events today (still to come) and tomorrow from every calendar shown in the
 *   app, theirs, shared and the other adult's, Busy ones without details;
 * - the prayers still to come today and tomorrow's Fajr;
 * - the grocery count and the first three items;
 * - their tasks and shared tasks due today, and how many are overdue. The other
 *   adult's private tasks are never read; their own only if the key allows it;
 * - the bins, only while they need doing.
 */
export async function buildWidgetFeed(db: Db, owner: WidgetKeyOwner, appUrl: string, now = Date.now()): Promise<WidgetFeed> {
  const members: Member[] = await db
    .select({ id: appUser.id, name: appUser.name, colour: appUser.colour })
    .from(appUser)
    .where(eq(appUser.householdId, owner.householdId))
    .orderBy(appUser.createdAt, appUser.username); // username breaks a tie, so the order never changes
  const me = members.find((m) => m.id === owner.userId);
  if (!me) throw new Error("widget key owner is not in the household");
  const viewer: Viewer = { kind: "user", userId: me.id, householdId: owner.householdId, name: me.name, members };
  const whoOf = whoFinder(members);

  const today = homeDate(now);
  const tomorrow = addDaysToDate(today, 1);
  const [settings, calendar, groceries, tasks] = await Promise.all([
    householdSettings(db, owner.householdId),
    eventsFor(db, viewer, homeInstant(today, null), homeInstant(addDaysToDate(today, 2), null)),
    db
      .select({ name: groceryItem.name })
      .from(groceryItem)
      .where(and(eq(groceryItem.householdId, owner.householdId), eq(groceryItem.checked, false), isNull(groceryItem.deletedAt)))
      .orderBy(asc(groceryItem.createdAt)),
    db
      .select()
      .from(task)
      .where(
        and(
          eq(task.householdId, owner.householdId),
          isNull(task.deletedAt),
          eq(task.done, false),
          or(eq(task.owner, owner.userId), eq(task.owner, "both")),
          // Never anyone else's private task; this adult's own only when the key allows it.
          owner.includePrivate ? or(not(task.private), eq(task.createdBy, owner.userId)) : not(task.private),
        ),
      ),
  ]);

  // Events, as the app's calendar shows them: merged, laid out by day, today's still to come.
  const calendars = new Map<string, CalendarInfo>(calendar.calendars.map((c) => [c.key, c]));
  const merged = mergeEvents(calendar.events, calendar.calendars);
  const days: WidgetDay[] = byDay(merged, today, tomorrow).map(({ day, items }) => {
    const shown = items.filter((i) => day !== today || i.event.allDay || i.event.end > now);
    return {
      date: day,
      label: day === today ? "Today" : "Tomorrow",
      events: shown.slice(0, EVENTS_PER_DAY).map((i) => ({
        title: eventTitle(i.event),
        time: itemTime(i),
        allDay: i.event.allDay || i.part === "middle",
        start: i.event.start,
        end: i.event.end,
        busy: i.event.busy,
        tentative: i.event.tentative,
        who: whoOf(eventOwner(i.event, calendars)),
      })),
      more: Math.max(0, shown.length - EVENTS_PER_DAY),
    };
  });

  // Prayers: what's left of today (not sunrise), then tomorrow's Fajr.
  let prayers: WidgetPrayer[] | null = null;
  if (settings.location) {
    const row = (r: ReturnType<typeof prayerRows>[number]): WidgetPrayer => ({
      key: r.key,
      name: r.label,
      at: r.at.getTime(),
      time: clockText(r.at),
    });
    const rest = prayerRows(today, settings.location, settings).filter((r) => r.key !== "sunrise" && r.at.getTime() > now);
    const fajr = prayerRows(tomorrow, settings.location, settings).find((r) => r.key === "fajr")!;
    prayers = [...rest.map(row), row(fajr)];
  }

  // Tasks: due today, soonest first; overdue counted wherever they fall.
  const open = tasks.map((t) => ({ ...t, dueAt: t.dueAt ?? null }));
  const dueToday = open
    .filter((t) => t.dueOn === today)
    .sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || a.createdAt.getTime() - b.createdAt.getTime());
  const overdue = open.filter((t) => isOverdue(t, now)).length;
  const todayTasks: WidgetTask[] = dueToday.slice(0, TASKS_SENT).map((t) => ({
    title: t.title,
    due: t.dueAt ? timeOfDayText(t.dueAt) : null,
    overdue: isOverdue(t, now),
    private: t.private,
    who: whoOf(t.owner === "both" ? OURS : t.owner),
  }));

  // Bins: only while they need doing (from 4 pm the night before until 9 am, or a moved week).
  const notice = binNotice(today, homeMinutes(now), settings["bins.schedule"], settings["bins.later"]);
  const bins = notice
    ? {
        when: notice.when,
        text:
          notice.when === "tonight"
            ? `${binsText(notice.kinds)} out tonight`
            : notice.when === "today"
              ? `${binsText(notice.kinds)}: collected this morning`
              : `${binsText(notice.kinds)}: collected ${WEEKDAYS[weekdayOf(notice.day)]}, a day later`,
      }
    : null;

  const meWho = whoOf(me.id);
  return {
    v: WIDGET_FEED_VERSION,
    generatedAt: now,
    app: appUrl,
    person: { name: me.name, badge: meWho.badge, colour: meWho.colour },
    days,
    prayers,
    groceries: { count: groceries.length, first: groceries.slice(0, 3).map((g) => g.name) },
    tasks: { today: todayTasks, more: Math.max(0, dueToday.length - TASKS_SENT), overdue, includesPrivate: owner.includePrivate },
    bins,
    refreshAfter: refreshAfter(now, prayers, days),
  };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Who an event belongs to: who it's for if Home OS made it, else its calendar's owner. */
function eventOwner(e: CalEvent, calendars: Map<string, CalendarInfo>): string {
  return e.forWhom ?? calendars.get(e.calendarKey)?.owner ?? OURS;
}

/** Badges and colours as the app shows them: an initial (two letters when both start the same), or "Us". */
function whoFinder(members: Member[]): (id: string) => WidgetWho {
  return (id) => {
    const i = members.findIndex((m) => m.id === id);
    if (i < 0) return { badge: "Us", colour: WIDGET_PEOPLE_COLOURS.ours };
    const colour: DualColour = WIDGET_PEOPLE_COLOURS.members[i] ?? WIDGET_PEOPLE_COLOURS.ours;
    return { badge: badgeFor(members[i].name, members.filter((_, j) => j !== i).map((m) => m.name)), colour };
  };
}

/** The next prayer or event change, but at least 5 and at most 30 minutes away. */
function refreshAfter(now: number, prayers: WidgetPrayer[] | null, days: WidgetDay[]): number {
  const moments = [
    ...(prayers ?? []).map((p) => p.at),
    ...days.flatMap((d) => d.events.filter((e) => !e.allDay).flatMap((e) => [e.start, e.end])),
  ].filter((t) => t > now);
  const soonest = Math.min(now + 30 * MINUTE, ...moments);
  return Math.max(now + 5 * MINUTE, soonest);
}
