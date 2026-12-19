import { clockText } from "./calendar";
import { addDaysToDate, homeDate, homeInstant, inHome } from "./time";

/**
 * This weekend: events read from newsletters, and the household's rules about
 * them. The model (or the fixed layout) only labels an event; what is shown is
 * decided here, so nothing a newsletter says, and no thumb, can get past an
 * exclusion.
 */

export const KINDS = ["market", "food", "community", "family", "arts", "sport", "talk", "class", "camp", "concert", "fundraiser", "other"] as const;
export type Kind = (typeof KINDS)[number];
/** "unsure" never reaches the card. */
export const ANSWERS = ["yes", "no", "unsure"] as const;
export type Answer = (typeof ANSWERS)[number];

export type Labels = {
  kind: Kind;
  /** A halal or Muslim community event. */
  muslim: Answer;
  /** Music is the main draw. */
  music: Answer;
  /** yes: the focus. unsure: served or sold there. no: not mentioned, or said to be alcohol-free. */
  alcohol: Answer;
  /** A visiting or touring scholar from overseas. */
  visitingScholar: Answer;
  online: Answer;
  auckland: Answer;
};

export type NewsEvent = {
  id: string;
  title: string;
  /** Auckland dates, both inclusive, with HH:MM times when given. */
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  venue: string | null;
  cost: string | null;
  link: string | null;
  about: string | null;
  source: string;
  issueUrl: string;
  labels: Labels;
};

export type Verdict = { place: "card" | "other" | "out"; reason: string };
export type Vote = -1 | 0 | 1;
export type WeekendEvent = Omit<NewsEvent, "labels"> & { reason: string; kind: Kind; place: "card" | "other"; vote: Vote; rank: number; added: boolean };
export type WeekendResponse = { events: WeekendEvent[]; hidden?: boolean; checkedAt: number | null; ready: boolean; notify?: boolean };

export const DAYS_AHEAD = 14;
export const CARD_PICKS = 6;

/** Lower case, letters and digits only, for comparing names. */
export const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The name on the always-include list that this event mentions, if any. Whole words only. */
export function alwaysMatch(e: Pick<NewsEvent, "title" | "about">, always: readonly string[]): string | null {
  const text = ` ${plain(`${e.title} ${e.about ?? ""}`)} `;
  return always.find((name) => plain(name).length >= 3 && text.includes(` ${plain(name)} `)) ?? null;
}

const out = (reason: string): Verdict => ({ place: "out", reason });
const other = (reason: string): Verdict => ({ place: "other", reason });
const card = (reason: string): Verdict => ({ place: "card", reason });

/**
 * Card, "Other" on the phone, or nowhere. Firm exclusions come first. The
 * always-include list can bring in a local talk or class, and nothing else.
 */
export function judge(e: NewsEvent, always: readonly string[]): Verdict {
  const l = e.labels;
  if (l.kind === "fundraiser") return out("Fundraising appeal");
  if (l.online === "yes") return out("Online only");
  if (l.auckland === "no") return out("Outside Auckland");
  if (l.kind === "concert" || l.music === "yes") return out("Concert or music");
  if (l.alcohol === "yes") return out("Centred on alcohol");

  const named = alwaysMatch(e, always);
  const teaching = l.kind === "talk" || l.kind === "class";
  if (teaching && !named && l.visitingScholar === "no") return out("Local class or talk");

  if (l.auckland === "unsure") return other("Not sure it's in Auckland");
  if (l.online === "unsure") return other("May be online only");
  if (l.music === "unsure") return other("May be a concert");
  if (l.alcohol === "unsure") return other("Alcohol may be served");
  if (named) return card(`${named} is on your list`);
  if (l.kind === "talk" || l.kind === "class") return l.visitingScholar === "yes" ? card("Visiting scholar") : other("Not sure the speaker is visiting");
  if (l.kind === "camp") return other("Camp or course, not a day out");
  if (l.kind === "other") return other("Not sure what this is");
  if (l.kind === "market") return card(l.muslim === "yes" ? "Muslim community market" : "Market");
  if (l.kind === "food") return card(l.muslim === "yes" ? "Halal food event" : "Food event");
  if (l.muslim === "yes") return card("Muslim community event");
  return card({ community: "Community event", family: "Family day out", arts: "Arts and culture", sport: "Sport" }[l.kind]);
}

/** Still to come (or still on) at `now`. */
export function notOver(e: Pick<NewsEvent, "startDate" | "endDate" | "endTime">, now: number): boolean {
  const end = e.endTime ? homeInstant(e.endDate, e.endTime) : homeInstant(addDaysToDate(e.endDate, 1), null);
  return end.getTime() > now;
}

export function inWindow(e: Pick<NewsEvent, "startDate" | "endDate" | "endTime">, now: number): boolean {
  return e.startDate <= addDaysToDate(homeDate(now), DAYS_AHEAD) && notOver(e, now);
}

/** Friday to Sunday of this week. The card shows from Thursday. */
export function weekendOf(now: number): { friday: string; sunday: string; cardDay: boolean } {
  const day = homeDate(now);
  const sinceMonday = (inHome(now).getDay() + 6) % 7;
  const friday = addDaysToDate(day, 4 - sinceMonday);
  return { friday, sunday: addDaysToDate(friday, 2), cardDay: sinceMonday >= 3 };
}

/**
 * Order on the card: Muslim, market and food events first, moved by the thumb
 * on the event itself and, gently, by past thumbs on its kind. Never in or out.
 */
export const rankOf = (l: Pick<Labels, "kind" | "muslim">, vote: Vote, kindVotes: number) =>
  (l.kind === "market" || l.kind === "food" ? 2 : 0) + (l.muslim === "yes" ? 2 : 0) + vote * 5 + Math.max(-2, Math.min(2, kindVotes));

const byWhen = (a: WeekendEvent, b: WeekendEvent) => `${a.startDate}${a.startTime ?? ""}`.localeCompare(`${b.startDate}${b.startTime ?? ""}`) || a.title.localeCompare(b.title);

/** The card's picks: up to six for Friday to Sunday, best first. Whatever the day; the screen decides when to show them. */
export function picksFor(events: readonly WeekendEvent[], now: number): WeekendEvent[] {
  const { friday, sunday } = weekendOf(now);
  return events
    .filter((e) => e.place === "card" && e.startDate <= sunday && e.endDate >= friday && notOver(e, now))
    .sort((a, b) => b.rank - a.rank || byWhen(a, b))
    .slice(0, CARD_PICKS);
}

export const sortByWhen = (events: readonly WeekendEvent[]) => [...events].sort(byWhen);

const dayText = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");

/** "Sat 19 Dec, 11:00 am to 4:00 pm". */
export function eventWhen(e: Pick<NewsEvent, "startDate" | "endDate" | "startTime" | "endTime">): string {
  const days = e.startDate === e.endDate ? dayText(e.startDate) : `${dayText(e.startDate)} to ${dayText(e.endDate)}`;
  if (!e.startTime) return days;
  const at = (t: string) => clockText(homeInstant(e.startDate, t).getTime());
  return `${days}, ${at(e.startTime)}${e.endTime ? ` to ${at(e.endTime)}` : ""}`;
}

/**
 * The short form for the kitchen screen's one-line card: the weekday only and
 * no ":00", "Sun, 10 am to 3 pm", "Sat to Sun", "Sat, 7:30 pm". The weekend is
 * at most three days away, so the weekday is enough.
 */
export function eventWhenShort(e: Pick<NewsEvent, "startDate" | "endDate" | "startTime" | "endTime">): string {
  const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "short", timeZone: "UTC" });
  const days = e.startDate === e.endDate ? weekday(e.startDate) : `${weekday(e.startDate)} to ${weekday(e.endDate)}`;
  if (!e.startTime) return days;
  const at = (t: string) => clockText(homeInstant(e.startDate, t).getTime()).replace(":00 ", " ");
  return `${days}, ${at(e.startTime)}${e.endTime ? ` to ${at(e.endTime)}` : ""}`;
}

/** For the family calendar. With no finish given, an hour is set aside. */
export function calendarTimes(e: Pick<NewsEvent, "startDate" | "endDate" | "startTime" | "endTime">) {
  if (!e.startTime || e.startDate !== e.endDate) return { allDay: true, startDate: e.startDate, endDate: e.endDate, startTime: null, endTime: null };
  if (e.endTime && e.endTime > e.startTime) return { allDay: false, startDate: e.startDate, endDate: e.startDate, startTime: e.startTime, endTime: e.endTime };
  const [h, m] = e.startTime.split(":").map(Number);
  const next = h === 23;
  return {
    allDay: false,
    startDate: e.startDate,
    endDate: next ? addDaysToDate(e.startDate, 1) : e.startDate,
    startTime: e.startTime,
    endTime: `${String((h + 1) % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
  };
}

/** The speaker to add to the always-include list when a talk gets a thumbs up, from a title such as "Sheikh Name Auckland Tour 2026". */
export function speakerIn(title: string): string | null {
  const m = /\b(?:Sheikh|Shaykh|Shaikh|Ustadha?|Ustaz|Imam|Mufti|Moulana|Maulana|Dr\.?)\s+((?:[A-Z][\p{L}'’-]+\s?){1,4})/u.exec(title);
  if (!m) return null;
  const words: string[] = [];
  for (const w of m[1].trim().split(/\s+/)) {
    if (/^(Auckland|New|NZ|Tour|Live|Lecture|Talk|Series|Visit|In|At|On|National|World)$/i.test(w)) break;
    words.push(w);
  }
  return words.length > 0 ? words.join(" ") : null;
}
