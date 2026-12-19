import { landingSentence, type FlightView } from "./flights";
import { inQuietHours } from "./planes";
import { homeMinutes } from "./prayer";
import type { SettingValues } from "./settings";
import { arrivalAnnouncement, etaAnnouncement, startAnnouncement, tripPhase, type Trip } from "./trips";

/**
 * Spoken announcements on the kitchen screen ("<Name> is on the way home,
 * arriving about 5:40 pm"). Pure rules here; `useAnnouncements` plays them.
 *
 * - A soft chime, then the sentence as a clip made on the server
 *   (src/server/speech), both through the page's one speaker.
 * - Never over the azan: an announcement waits while it plays, and one cut
 *   off by the azan starting goes back to the front of the queue.
 * - Waits while sound is locked (until someone taps the screen).
 * - Dropped, not delayed, in quiet hours or in guest mode (when "silent in
 *   guest mode" is on), when announcements are off, and once it is old news.
 * - A test from Settings plays whatever the other settings say.
 */

export type Announcement = {
  /** Unique per event, so each is said once: "start:<trip id>", "eta:<trip id>:<time>", "home:<trip id>", "landed:<flight>", "test:<time>". */
  key: string;
  text: string;
  /** When it became news (epoch ms). */
  at: number;
  test: boolean;
};

/** An announcement still waiting after this long is old news. */
export const ANNOUNCE_STALE_MS = 10 * 60_000;
/** A landing more than this long ago isn't said, whenever the screen hears of it. */
export const LANDING_NEWS_MS = 60 * 60_000;
/** A test from Settings is said if the kitchen screen hears of it within this long. */
export const TEST_WINDOW_MS = 60_000;

export type AnnounceContext = {
  now: number;
  settings: SettingValues;
  guestOn: boolean;
  /** The azan (or its test) is playing. */
  azanPlaying: boolean;
  /** Sound has been unlocked by a tap. */
  soundReady: boolean;
  /** Another announcement is being said. */
  speaking: boolean;
};

export type Decision = "play" | "wait" | "drop";

/** Why an announcement is dropped: old news, announcements off, quiet hours, guest mode; or null if it is not. */
export type DropReason = "stale" | "off" | "quiet" | "guest";

export function dropReason(a: Announcement, ctx: Pick<AnnounceContext, "now" | "settings" | "guestOn">): DropReason | null {
  const s = ctx.settings;
  if (ctx.now - a.at > (a.test ? TEST_WINDOW_MS : ANNOUNCE_STALE_MS)) return "stale";
  if (a.test) return null;
  if (!s["announce.enabled"]) return "off";
  if (inQuietHours(homeMinutes(ctx.now), s["announce.quietStart"], s["announce.quietEnd"])) return "quiet";
  if (ctx.guestOn && s["announce.silentInGuest"]) return "guest";
  return null;
}

export function decide(a: Announcement, ctx: AnnounceContext): Decision {
  if (dropReason(a, ctx)) return "drop";
  if (ctx.azanPlaying || ctx.speaking || !ctx.soundReady) return "wait";
  return "play";
}

/** Adds announcements not heard or queued before, in order of when they became news. */
export function enqueue(queue: Announcement[], fresh: Announcement[], heard: ReadonlySet<string>): Announcement[] {
  const have = new Set(queue.map((a) => a.key));
  const added = fresh.filter((a) => !heard.has(a.key) && !have.has(a.key));
  return added.length ? [...queue, ...added].sort((x, y) => x.at - y.at) : queue;
}

/**
 * Takes the next step for the queue's head: the announcement to say now (and
 * the queue without it), or nothing. Stale and silenced ones are dropped on
 * the way and reported, so they are never said later.
 */
export function step(queue: Announcement[], ctx: AnnounceContext): { say: Announcement | null; queue: Announcement[]; dropped: Announcement[] } {
  const dropped: Announcement[] = [];
  let rest = queue;
  while (rest.length) {
    const d = decide(rest[0], ctx);
    if (d === "drop") {
      dropped.push(rest[0]);
      rest = rest.slice(1);
      continue;
    }
    if (d === "wait") return { say: null, queue: rest, dropped };
    return { say: rest[0], queue: rest.slice(1), dropped };
  }
  return { say: null, queue: rest, dropped };
}

/** The azan started while `a` was being said: it is cut off and said again first, afterwards. */
export const interrupted = (queue: Announcement[], a: Announcement): Announcement[] => [a, ...queue.filter((q) => q.key !== a.key)];

/**
 * What the trips and settings have to say right now. Start announcements for
 * trips still out, and their latest new arrival time (back on the road, or
 * moved by more than ten minutes); arrival ones (if turned on) only for trips
 * that ended at home on evidence, never for one that expired; and a test
 * pressed in Settings in the last minute. Landings (if "announce.flights" is
 * on): "<Name> has landed in Wellington.", news from when the lookup saw it.
 */
export function announcementsFrom(
  trips: Trip[],
  nameOf: (userId: string) => string | null,
  settings: SettingValues,
  now: number,
  flights: FlightView[] = [],
): Announcement[] {
  const out: Announcement[] = [];
  for (const t of trips) {
    const name = nameOf(t.userId);
    if (!name) continue;
    const phase = tripPhase(t, now);
    if (phase.kind !== "ended") {
      out.push({ key: `start:${t.id}`, text: startAnnouncement(name, t.arrivesAt), at: t.startedAt, test: false });
      if (t.etaNews) out.push({ key: `eta:${t.id}:${t.etaNews.at}`, text: etaAnnouncement(name, t.etaNews), at: t.etaNews.at, test: false });
    } else if (settings["announce.arrival"] && phase.by === "home") {
      out.push({ key: `home:${t.id}`, text: arrivalAnnouncement(name), at: phase.at, test: false });
    }
  }
  if (settings["announce.flights"]) {
    for (const v of flights) {
      const f = v.data;
      if (v.state !== "found" || !f || f.landedAt === null || now - f.landedAt > LANDING_NEWS_MS) continue;
      const name = v.traveller.userId ? nameOf(v.traveller.userId) : null;
      if (v.traveller.userId && !name) continue;
      out.push({ key: `landed:${f.faId}`, text: landingSentence(f, v.ident, name), at: Math.max(f.landedAt, v.checkedAt ?? f.landedAt), test: false });
    }
  }
  const test = settings["announce.test"];
  if (test && now - test.at < TEST_WINDOW_MS) {
    const name = nameOf(test.userId) ?? "Someone";
    out.push({ key: `test:${test.at}`, text: startAnnouncement(name, test.at + 25 * 60_000), at: test.at, test: true });
  }
  return out;
}
