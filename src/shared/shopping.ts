import { clockText } from "./calendar";
import { itemKey } from "./item-name";
import { inQuietHours } from "./planes";
import { homeMinutes } from "./prayer";
import type { SettingValues } from "./settings";
import { addDaysToDate, homeDate, homeInstant } from "./time";

/**
 * Smart groceries (Step 6): how often the household buys each item, learned
 * from its purchase history; what is usually bought around the next shop; when
 * a shop has happened; and the reminders before it. Worked out in code, with
 * no model, all in Pacific/Auckland days.
 */

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

export type Purchase = { name: string; at: number };

/* ---------- The week and its shop ---------- */

/** The usual shop: its days after Monday, and its time. */
const SHOP_AT = { friday: { offset: 4, time: "18:00" }, saturday: { offset: 5, time: "10:00" } } as const;
export type ShopDay = keyof typeof SHOP_AT;

/** A shop is this many different items ticked within SHOP_SPAN_MS, from Thursday to Sunday. */
export const SHOP_ITEMS = 5;
export const SHOP_SPAN_MS = 2 * 60 * 60_000;

/** The Monday of the week a date is in. Each shopping week runs Monday to Sunday. */
export function weekOf(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDaysToDate(day, -((weekday + 6) % 7));
}

/** When this week's shop happened (its fifth item), or null. Midweek top-ups never count. */
export function shopHappened(purchases: Purchase[], week: string): number | null {
  const from = homeInstant(addDaysToDate(week, 3), null).getTime();
  const to = homeInstant(addDaysToDate(week, 7), null).getTime();
  const ticks = purchases
    .filter((p) => p.at >= from && p.at < to)
    .map((p) => ({ key: itemKey(p.name), at: p.at }))
    .sort((a, b) => a.at - b.at);
  for (let end = 0; end < ticks.length; end++) {
    const span = ticks.slice(0, end + 1).filter((t) => ticks[end].at - t.at <= SHOP_SPAN_MS);
    if (new Set(span.map((t) => t.key)).size >= SHOP_ITEMS) return ticks[end].at;
  }
  return null;
}

/** The week whose shop is next: this one, or the following one once this week's shop has happened. */
export function comingWeek(purchases: Purchase[], now: number): string {
  const week = weekOf(homeDate(now));
  return shopHappened(purchases, week) === null ? week : addDaysToDate(week, 7);
}

export const shopDate = (week: string, day: ShopDay) => addDaysToDate(week, SHOP_AT[day].offset);
export const shopInstant = (week: string, day: ShopDay) => homeInstant(shopDate(week, day), SHOP_AT[day].time).getTime();

/* ---------- What is usually bought ---------- */

/** Purchases on this many different days before an item is suggested. */
export const MIN_PURCHASE_DAYS = 2;

export type Usual = { key: string; name: string; everyDays: number; lastDay: string };

/** Each item's usual gap: the median number of days between the days it was bought. */
export function learn(purchases: Purchase[]): Usual[] {
  const items = new Map<string, { name: string; at: number; days: Set<string> }>();
  for (const p of purchases) {
    const key = itemKey(p.name);
    const item = items.get(key) ?? { name: p.name, at: p.at, days: new Set<string>() };
    if (p.at >= item.at) Object.assign(item, { name: p.name, at: p.at });
    item.days.add(homeDate(p.at));
    items.set(key, item);
  }
  const out: Usual[] = [];
  for (const [key, item] of items) {
    const days = [...item.days].sort();
    if (days.length < MIN_PURCHASE_DAYS) continue;
    const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d)).sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
    out.push({ key, name: item.name, everyDays: Math.max(1, Math.round(median)), lastDay: days.at(-1)! });
  }
  return out;
}

/** An item not bought for this many of its usual gaps (and at least four weeks) is taken to be given up. */
const GIVEN_UP_GAPS = 3;
const GIVEN_UP_DAYS = 28;

/**
 * Items usually bought around the coming shop: due nearer that shop than the
 * one a week later, at least half way through their gap (so what was bought
 * yesterday isn't asked for today), and not given up. Most overdue first.
 */
export function usualNow(purchases: Purchase[], day: ShopDay, now: number): Usual[] {
  const today = homeDate(now);
  const shop = shopDate(comingWeek(purchases, now), day);
  return learn(purchases)
    .filter((u) => {
      const since = daysBetween(u.lastDay, today);
      return (
        addDaysToDate(u.lastDay, u.everyDays) <= addDaysToDate(shop, 3) &&
        since * 2 >= u.everyDays &&
        since >= 1 &&
        since <= Math.max(GIVEN_UP_DAYS, u.everyDays * GIVEN_UP_GAPS)
      );
    })
    .sort((a, b) => addDaysToDate(a.lastDay, a.everyDays).localeCompare(addDaysToDate(b.lastDay, b.everyDays)) || a.name.localeCompare(b.name));
}

/** The usual items that are not on the list. `onList` is the names still to buy. */
export function missingFrom(usual: Usual[], onList: string[]): Usual[] {
  const keys = new Set(onList.map(itemKey));
  return usual.filter((u) => !keys.has(u.key));
}

/** "about every 2 weeks", "about every 5 days", "about monthly". */
export function everyText(days: number): string {
  if (days === 1) return "about every day";
  if (days < 6) return `about every ${days} days`;
  if (days >= 27 && days <= 33) return "about monthly";
  const weeks = Math.round(days / 7);
  return weeks === 1 ? "about weekly" : `about every ${weeks} weeks`;
}

/* ---------- Reminders ---------- */

export type ReminderKind = "thursday" | "friday";
export const REMINDER_KINDS: ReminderKind[] = ["thursday", "friday"];

/** A reminder missed at its time (the server was down) is still sent within this long, the same day. */
export const CATCH_UP_MS = 2 * 60 * 60_000;

const REMINDER_OFFSET = { thursday: 3, friday: 4 } as const;
const reminderTime = (s: SettingValues, kind: ReminderKind) => s[kind === "thursday" ? "shop.thursdayAt" : "shop.fridayAt"];

/** The household's quiet hours: the ones set for announcements. */
const quietAt = (ms: number, s: SettingValues) => inQuietHours(homeMinutes(ms), s["announce.quietStart"], s["announce.quietEnd"]);

export function reminderAt(week: string, kind: ReminderKind, s: SettingValues): { day: string; at: number } {
  const day = addDaysToDate(week, REMINDER_OFFSET[kind]);
  return { day, at: homeInstant(day, reminderTime(s, kind)).getTime() };
}

export type ShoppingState = {
  /** This week's shop has happened. */
  shopped: boolean;
  /** Items still to buy. */
  open: number;
  /** Usual items not on the list. */
  missing: number;
};

/** The reminder to send at `now`, if any. The caller makes sure each is sent once. */
export function reminderDue(now: number, s: SettingValues, state: ShoppingState): { kind: ReminderKind; day: string } | null {
  if (state.shopped || quietAt(now, s)) return null;
  const today = homeDate(now);
  for (const kind of REMINDER_KINDS) {
    const { day, at } = reminderAt(weekOf(today), kind, s);
    if (day !== today || now < at || now >= at + CATCH_UP_MS) continue;
    // Friday's only if there is still something to say.
    if (kind === "friday" && state.open === 0 && state.missing === 0) continue;
    return { kind, day };
  }
  return null;
}

/** The next reminder that is set to go, for Settings. Skips ones already sent and times inside quiet hours. */
export function nextReminder(now: number, s: SettingValues, shopped: boolean, sent: string[] = []): { kind: ReminderKind; day: string; at: number } | null {
  const week = weekOf(homeDate(now));
  for (const w of shopped ? [addDaysToDate(week, 7)] : [week, addDaysToDate(week, 7)]) {
    for (const kind of REMINDER_KINDS) {
      const { day, at } = reminderAt(w, kind, s);
      if (now >= at + CATCH_UP_MS || sent.includes(`${kind}|${day}`) || quietAt(at, s)) continue;
      return { kind, day, at };
    }
  }
  return null;
}

/** Whether a reminder's time falls in quiet hours, so it would never be sent. */
export const inQuiet = (s: SettingValues, kind: ReminderKind) => {
  const t = reminderTime(s, kind);
  return inQuietHours(Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), s["announce.quietStart"], s["announce.quietEnd"]);
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The counts in words. The usual items are left out when none is missing. */
export function countsText(open: number, missing: number, short = false): string {
  const list = open === 0 ? "The list is empty" : short ? `${open} on the list` : `${plural(open, "item")} on the list`;
  return missing === 0 ? list : `${list}, ${short ? `${missing} usual missing` : `${plural(missing, "usual item")} missing`}`;
}

/** What the phones are told. Friday's works whether the shop is that evening or the next morning. */
export function reminderMessage(kind: ReminderKind, shop: ShopDay, open: number, missing: number): { title: string; body: string } {
  if (kind === "friday") return { title: "Shop tonight or tomorrow", body: countsText(open, missing, true) };
  return { title: shop === "friday" ? "Shopping tomorrow" : "Shopping on Saturday", body: countsText(open, missing) };
}

/**
 * The same prompt on the kitchen screen: from Thursday's reminder time until
 * the shop happens, or Saturday at 2 pm. Null when there is nothing to show.
 */
export function kitchenPrompt(now: number, s: SettingValues, state: ShoppingState): string | null {
  if (state.shopped) return null;
  const today = homeDate(now);
  const week = weekOf(today);
  if (now < reminderAt(week, "thursday", s).at || now >= homeInstant(addDaysToDate(week, 5), "14:00").getTime()) return null;
  if (today === addDaysToDate(week, 3)) return reminderMessage("thursday", s["shop.day"], 0, 0).title;
  if (state.open === 0 && state.missing === 0) return null;
  return today === addDaysToDate(week, 4) ? reminderMessage("friday", s["shop.day"], 0, 0).title : "Shopping today";
}

/** "Thu 17 Dec, 7:30 pm". */
export function whenText(at: number): string {
  const day = new Date(`${homeDate(at)}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return `${day.replace(",", "")}, ${clockText(at)}`;
}

/* ---------- What the server sends ---------- */

export type UsualResponse = {
  /** Usually bought around now, less dismissed and stopped ones. The screens leave out what is on the list. */
  usual: Usual[];
  stopped: { key: string; name: string }[];
  shopped: boolean;
  hidden?: boolean;
  /** For an adult's phone only. */
  reminders?: {
    next: { kind: ReminderKind; at: number } | null;
    /** This adult wants them. */
    mine: boolean;
    /** The adults who will get them: wanted, and a phone with notifications on. */
    to: string[];
    /** When the server's timer last looked; null if it isn't running. */
    checkedAt: number | null;
    /** The last one sent. */
    last: { kind: ReminderKind; at: number } | null;
  };
};
