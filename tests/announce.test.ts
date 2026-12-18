import { describe, expect, it } from "vitest";
import {
  ANNOUNCE_STALE_MS,
  announcementsFrom,
  decide,
  dropReason,
  enqueue,
  interrupted,
  step,
  TEST_WINDOW_MS,
  type AnnounceContext,
  type Announcement,
} from "@/shared/announce";
import { DEFAULT_SETTINGS, type SettingValues } from "@/shared/settings";
import type { Trip } from "@/shared/trips";

/**
 * The kitchen screen's spoken announcements: never over the azan (queued
 * until it finishes, and said again if the azan cuts one off), quiet hours,
 * guest mode, sound locked, old news and the test button.
 */

/** 5 pm on a Monday in Auckland: outside the default quiet hours (10 pm to 7 am). */
const NOW = Date.parse("2026-12-21T17:00:00+13:00");
const ctx = (over: Partial<AnnounceContext> & { s?: Partial<SettingValues> } = {}): AnnounceContext => ({
  now: NOW,
  settings: { ...DEFAULT_SETTINGS, ...over.s },
  guestOn: false,
  azanPlaying: false,
  soundReady: true,
  speaking: false,
  ...over,
});
const a = (key: string, at = NOW - 1000, test = false): Announcement => ({ key, text: key, at, test });

describe("announcement queue", () => {
  it("plays when all is clear", () => {
    expect(decide(a("x"), ctx())).toBe("play");
  });

  it("waits while the azan plays, then plays once it has finished", () => {
    let queue = [a("start:1")];
    const during = step(queue, ctx({ azanPlaying: true }));
    expect(during.say).toBeNull();
    expect(during.queue).toHaveLength(1);
    queue = during.queue;
    const after = step(queue, ctx({ now: NOW + 3 * 60_000 }));
    expect(after.say?.key).toBe("start:1");
    expect(after.queue).toEqual([]);
  });

  it("one cut off by the azan goes back to the front and is said again afterwards", () => {
    const first = a("start:1");
    const second = a("start:2", NOW);
    const queue = interrupted([second], first);
    expect(queue.map((q) => q.key)).toEqual(["start:1", "start:2"]);
    expect(step(queue, ctx({ azanPlaying: true })).say).toBeNull();
    expect(step(queue, ctx()).say?.key).toBe("start:1");
  });

  it("never two at once: waits while one is being said", () => {
    expect(decide(a("x"), ctx({ speaking: true }))).toBe("wait");
  });

  it("waits while sound is locked, until someone taps", () => {
    expect(decide(a("x"), ctx({ soundReady: false }))).toBe("wait");
  });

  it("an azan longer than the news window drops it rather than saying it late", () => {
    const old = a("start:1", NOW - ANNOUNCE_STALE_MS - 1);
    const r = step([old], ctx({ azanPlaying: true }));
    expect(r.say).toBeNull();
    expect(r.dropped.map((d) => d.key)).toEqual(["start:1"]);
  });

  it("quiet hours drop it (default 10 pm to 7 am), and can run past midnight", () => {
    const late = Date.parse("2026-12-21T22:30:00+13:00");
    expect(decide(a("x", late), ctx({ now: late }))).toBe("drop");
    const early = Date.parse("2026-12-22T06:59:00+13:00");
    expect(decide(a("x", early), ctx({ now: early }))).toBe("drop");
    const custom = ctx({ s: { "announce.quietStart": "16:00", "announce.quietEnd": "18:00" } });
    expect(decide(a("x"), custom)).toBe("drop");
  });

  it("guest mode: silent by default; said if the household allows it", () => {
    expect(decide(a("x"), ctx({ guestOn: true }))).toBe("drop");
    expect(decide(a("x"), ctx({ guestOn: true, s: { "announce.silentInGuest": false } }))).toBe("play");
  });

  it("off means off", () => {
    expect(decide(a("x"), ctx({ s: { "announce.enabled": false } }))).toBe("drop");
  });

  it("a test plays whatever the settings say, but still waits for the azan, and only within a minute", () => {
    const t = a("test:1", NOW - 1000, true);
    expect(decide(t, ctx({ s: { "announce.enabled": false }, guestOn: true }))).toBe("play");
    expect(decide(t, ctx({ azanPlaying: true }))).toBe("wait");
    expect(decide(a("test:1", NOW - TEST_WINDOW_MS - 1, true), ctx())).toBe("drop");
  });

  it("each is queued once, in order, and not again once heard", () => {
    const q1 = enqueue([], [a("b", NOW - 500), a("a", NOW - 900)], new Set());
    expect(q1.map((q) => q.key)).toEqual(["a", "b"]);
    expect(enqueue(q1, [a("a")], new Set())).toBe(q1);
    expect(enqueue([], [a("a")], new Set(["a"]))).toEqual([]);
  });
});

describe("what is announced", () => {
  const trip = (over: Partial<Trip>): Trip => ({
    id: "t1",
    userId: "u1",
    startedAt: NOW - 60_000,
    arrivesAt: Date.parse("2026-12-21T17:35:00+13:00"),
    stoppedAt: null,
    legStartedAt: NOW - 60_000,
    legProgress: 0,
    etaNews: null,
    endedAt: null,
    endedBy: null,
    ...over,
  });
  const nameOf = (id: string) => (id === "u1" ? "Amal" : null);

  it("a trip on the way: its start, with the arrival time", () => {
    expect(announcementsFrom([trip({})], nameOf, DEFAULT_SETTINGS, NOW)).toEqual([
      { key: "start:t1", text: "Amal is on the way home, arriving about 5:35 pm.", at: NOW - 60_000, test: false },
    ]);
  });

  it("without an arrival time, only that they are on the way", () => {
    expect(announcementsFrom([trip({ arrivesAt: null })], nameOf, DEFAULT_SETTINGS, NOW)[0].text).toBe("Amal is on the way home.");
  });

  it("arrival is said only when turned on, and never for a cancel", () => {
    const home = trip({ endedAt: NOW - 1000, endedBy: "home" });
    expect(announcementsFrom([home], nameOf, DEFAULT_SETTINGS, NOW)).toEqual([]);
    const on = { ...DEFAULT_SETTINGS, "announce.arrival": true };
    expect(announcementsFrom([home], nameOf, on, NOW)[0]).toMatchObject({ key: "home:t1", text: "Amal is home." });
    expect(announcementsFrom([trip({ endedAt: NOW - 1000, endedBy: "cancel" })], nameOf, on, NOW)).toEqual([]);
  });

  it("a new arrival time is said once more, after the start; an expired trip says nothing", () => {
    const news = { kind: "resumed" as const, at: NOW - 1000, arrivesAt: Date.parse("2026-12-21T17:50:00+13:00") };
    const said = announcementsFrom([trip({ etaNews: news })], nameOf, DEFAULT_SETTINGS, NOW);
    expect(said.map((x) => [x.key, x.text])).toEqual([
      ["start:t1", "Amal is on the way home, arriving about 5:35 pm."],
      [`eta:t1:${NOW - 1000}`, "Amal is back on the road, arriving about 5:50 pm."],
    ]);
    const changed = { kind: "changed" as const, at: NOW - 1000, arrivesAt: Date.parse("2026-12-21T18:05:00+13:00") };
    expect(announcementsFrom([trip({ etaNews: changed })], nameOf, DEFAULT_SETTINGS, NOW)[1].text).toBe("Amal is now arriving about 6:05 pm.");
    const on = { ...DEFAULT_SETTINGS, "announce.arrival": true };
    expect(announcementsFrom([trip({ startedAt: NOW - 5 * 60 * 60_000, legStartedAt: NOW - 5 * 60 * 60_000, arrivesAt: NOW - 4 * 60 * 60_000 })], nameOf, on, NOW)).toEqual([]);
  });

  it("the test button says it in the name of whoever pressed it", () => {
    const s = { ...DEFAULT_SETTINGS, "announce.test": { at: NOW - 5_000, userId: "u1" } };
    const [t] = announcementsFrom([], nameOf, s, NOW);
    expect(t).toMatchObject({ test: true, key: `test:${NOW - 5_000}` });
    expect(t.text).toMatch(/^Amal is on the way home, arriving about /);
  });
});

describe("why one was dropped, for the kitchen screen's mark", () => {
  it("names the reason, so a silent announcement can be told from a failed one", () => {
    expect(dropReason(a("x"), ctx())).toBeNull();
    expect(dropReason(a("x", NOW - 11 * 60_000), ctx())).toBe("stale");
    expect(dropReason(a("x"), ctx({ s: { "announce.enabled": false } }))).toBe("off");
    expect(dropReason(a("x", Date.parse("2026-12-21T23:00:00+13:00")), ctx({ now: Date.parse("2026-12-21T23:00:30+13:00") }))).toBe("quiet");
    expect(dropReason(a("x"), ctx({ guestOn: true }))).toBe("guest");
    expect(dropReason(a("test:1", NOW - 1000, true), ctx({ guestOn: true, s: { "announce.enabled": false } }))).toBeNull();
  });
});
