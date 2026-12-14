/**
 * Step 2b calendars: the merged view's rules (each event once, Busy and private
 * events without details, declined events hidden, tentative marked, all-day and
 * multi-day events, other time zones shown in Pacific/Auckland), encryption of
 * stored connections, the Google sign-in's state, and the database: each adult
 * sees and changes only their own connections, the family calendar survives
 * either adult disconnecting, the kitchen screen switch, and nothing about
 * events in the logs. All data here is made up.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  byDay,
  clockText,
  eventSpan,
  itemTime,
  mergeEvents,
  nearestCalColour,
  rangeText,
  upcomingOn,
  type CalEvent,
  type CalendarInfo,
} from "@/shared/calendar";
import { homeInstant } from "@/shared/time";
import type { Db } from "@/server/db/client";
import { calendarAccount, calendarEvent, calendarSource } from "@/server/db/schema";
import { fromGoogle, fromIcs } from "@/server/calendar/normalise";
import { openSecret, sealSecret } from "@/server/calendar/secret";
import { checkState, newState, STATE_TTL_MS } from "@/server/calendar/oauth-state";
import type { GoogleCalendar, GoogleConfig, GoogleEvent } from "@/server/calendar/google";
import {
  accountsOf,
  disconnectAccount,
  eventsFor,
  saveGoogleAccount,
  saveIcsAccount,
  setDefaultCalendar,
  updateCalendar,
} from "@/server/calendar/store";
import { bodyOf, createEvent, icsUrl, syncHousehold, targetCalendar, windowAt } from "@/server/calendar/sync";
import type { Viewer } from "@/shared/sync/types";
import { freshDb, seedHousehold } from "./setup/db";

const KEY = Buffer.alloc(32, 7).toString("base64");
beforeAll(() => {
  process.env.CALENDAR_TOKEN_KEY = KEY;
});

const t = (iso: string) => Date.parse(iso);

function ev(partial: Partial<CalEvent> & { key: string }): CalEvent {
  const [calendarKey, eventId] = partial.key.split("|");
  return {
    calendarKey,
    eventId,
    icalUid: null,
    allDay: false,
    start: t("2026-12-21T09:00:00+13:00"),
    end: t("2026-12-21T10:00:00+13:00"),
    startDate: null,
    endDate: null,
    title: "Dentist",
    location: null,
    busy: false,
    tentative: false,
    forWhom: null,
    editable: false,
    recurring: false,
    ...partial,
  };
}

describe("the merged view", () => {
  const cals: CalendarInfo[] = [
    { key: "family", name: "Family", owner: "ours", colour: "orange", family: true },
    { key: "a-primary", name: "A", owner: "a", colour: "blue", family: false },
  ];

  it("shows an event once: same calendar and event through two accounts, or the same invitation on two calendars", () => {
    const merged = mergeEvents(
      [
        ev({ key: "family|e1", icalUid: "uid-1" }),
        ev({ key: "family|e1", icalUid: "uid-1" }),
        // The same invitation on the adult's own calendar: the family copy wins.
        ev({ key: "a-primary|x9", icalUid: "uid-1" }),
        // Same invitation, a different day (a separate occurrence): kept.
        ev({ key: "a-primary|x10", icalUid: "uid-1", start: t("2026-12-28T09:00:00+13:00"), end: t("2026-12-28T10:00:00+13:00") }),
      ],
      cals,
    );
    expect(merged.map((e) => e.key)).toEqual(["family|e1", "a-primary|x10"]);
  });

  it("prefers a copy with details over a Busy one", () => {
    const merged = mergeEvents(
      [ev({ key: "a-primary|b", icalUid: "u", busy: true, title: null }), ev({ key: "other|c", icalUid: "u" })],
      [...cals, { key: "other", name: "O", owner: "b", colour: "green", family: false }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].busy).toBe(false);
  });

  it("lays multi-day and all-day events on each of their Auckland days", () => {
    const allDay = ev({
      key: "family|trip",
      allDay: true,
      startDate: "2026-12-24",
      endDate: "2026-12-27",
      start: homeInstant("2026-12-24", null).getTime(),
      end: homeInstant("2026-12-27", null).getTime(),
    });
    const overnight = ev({ key: "family|flight", start: t("2026-12-22T21:00:00+13:00"), end: t("2026-12-23T06:30:00+13:00") });
    const toMidnight = ev({ key: "family|party", start: t("2026-12-22T19:00:00+13:00"), end: t("2026-12-23T00:00:00+13:00") });
    expect(eventSpan(allDay)).toEqual(["2026-12-24", "2026-12-26"]);
    expect(eventSpan(toMidnight)).toEqual(["2026-12-22", "2026-12-22"]);
    const days = byDay([allDay, overnight, toMidnight], "2026-12-22", "2026-12-27");
    const on = (d: string) => days.find((x) => x.day === d)!.items.map((i) => `${i.event.eventId}:${itemTime(i)}`);
    expect(on("2026-12-22")).toEqual(["party:7:00 pm to 12:00 am", "flight:From 9:00 pm"]);
    expect(on("2026-12-23")).toEqual(["flight:Until 6:30 am"]);
    expect(on("2026-12-24")).toEqual(["trip:All day, day 1 of 3"]);
    expect(on("2026-12-26")).toEqual(["trip:All day, day 3 of 3"]);
    expect(on("2026-12-27")).toEqual([]);
  });

  it("says times with 'to', in Auckland", () => {
    expect(rangeText(t("2026-12-21T09:00:00+13:00"), t("2026-12-21T10:30:00+13:00"))).toBe("9:00 to 10:30 am");
    expect(rangeText(t("2026-12-21T11:00:00+13:00"), t("2026-12-21T12:30:00+13:00"))).toBe("11:00 am to 12:30 pm");
    expect(clockText(t("2026-12-21T00:05:00Z"))).toBe("1:05 pm");
  });

  it("shows only what's still to come today on the kitchen screen", () => {
    const past = ev({ key: "family|past", start: t("2026-12-21T08:00:00+13:00"), end: t("2026-12-21T09:00:00+13:00") });
    const later = ev({ key: "family|later", start: t("2026-12-21T15:00:00+13:00"), end: t("2026-12-21T16:00:00+13:00") });
    const days = byDay([past, later], "2026-12-21", "2026-12-21");
    expect(upcomingOn(days, "2026-12-21", t("2026-12-21T12:00:00+13:00")).map((i) => i.event.eventId)).toEqual(["later"]);
  });

  it("picks a palette colour near Google's", () => {
    expect(nearestCalColour("#16a765")).toBe("green");
    expect(nearestCalColour("#4986e7")).toBe("blue");
    expect(nearestCalColour(null)).toBe("blue");
  });
});

describe("Google events", () => {
  const full = { privacy: "full" as const, role: "owner" };
  const base: GoogleEvent = {
    id: "g1",
    iCalUID: "g1@google.com",
    summary: "Swimming lesson",
    location: "Pool",
    start: { dateTime: "2026-12-21T16:00:00+13:00" },
    end: { dateTime: "2026-12-21T16:45:00+13:00" },
  };

  it("hides declined and cancelled events, and working-location markers", () => {
    expect(fromGoogle({ ...base, attendees: [{ self: true, responseStatus: "declined" }] }, full)).toBeNull();
    expect(fromGoogle({ ...base, status: "cancelled" }, full)).toBeNull();
    expect(fromGoogle({ ...base, eventType: "workingLocation" }, full)).toBeNull();
    // Someone else declining doesn't hide it.
    expect(fromGoogle({ ...base, attendees: [{ responseStatus: "declined" }, { self: true, responseStatus: "accepted" }] }, full)).not.toBeNull();
  });

  it("marks tentative events, whether the adult said maybe or the event is tentative", () => {
    expect(fromGoogle({ ...base, attendees: [{ self: true, responseStatus: "tentative" }] }, full)?.tentative).toBe(true);
    expect(fromGoogle({ ...base, status: "tentative" }, full)?.tentative).toBe(true);
    expect(fromGoogle(base, full)?.tentative).toBe(false);
  });

  it("keeps the location, and who Home OS made it for", () => {
    const row = fromGoogle({ ...base, extendedProperties: { private: { homeosFor: "ours" } } }, full)!;
    expect(row.location).toBe("Pool");
    expect(row.forWhom).toBe("ours");
  });

  it("drops the title and place of private events, Busy calendars and free/busy-only access", () => {
    for (const row of [
      fromGoogle({ ...base, visibility: "private" }, full),
      fromGoogle({ ...base, visibility: "confidential" }, full),
      fromGoogle(base, { privacy: "busy", role: "owner" }),
      fromGoogle(base, { privacy: "full", role: "freeBusyReader" }),
    ]) {
      expect(row).toMatchObject({ busy: true, title: null, location: null });
    }
    expect(fromGoogle(base, full)).toMatchObject({ busy: false, title: "Swimming lesson" });
  });

  it("keeps all-day and multi-day events as local dates, end exclusive", () => {
    const row = fromGoogle({ ...base, start: { date: "2026-12-24" }, end: { date: "2026-12-27" } }, full)!;
    expect(row).toMatchObject({ allDay: true, startDate: "2026-12-24", endDate: "2026-12-27" });
    expect(row.startsAt.toISOString()).toBe("2026-12-23T11:00:00.000Z");
    const one = fromGoogle({ ...base, start: { date: "2026-12-24" }, end: { date: "2026-12-24" } }, full)!;
    expect(one.endDate).toBe("2026-12-25");
  });

  it("reads events made in another time zone as exact instants, shown in Auckland", () => {
    // 9 am in Los Angeles on the 20th is 6 am in Auckland on the 21st.
    const row = fromGoogle({ ...base, start: { dateTime: "2026-12-20T09:00:00-08:00", timeZone: "America/Los_Angeles" }, end: { dateTime: "2026-12-20T10:00:00-08:00" } }, full)!;
    expect(row.startsAt.toISOString()).toBe("2026-12-20T17:00:00.000Z");
    expect(clockText(row.startsAt.getTime())).toBe("6:00 am");
    expect(eventSpan({ allDay: false, start: row.startsAt.getTime(), end: row.endsAt.getTime(), startDate: null, endDate: null })[0]).toBe("2026-12-21");
  });

  it("writes Auckland times and inclusive all-day ends for Google", () => {
    expect(bodyOf({ title: "Fair", allDay: true, startDate: "2026-12-24", endDate: "2026-12-26", startTime: null, endTime: null, location: null, forWhom: "ours" })).toMatchObject({
      start: { date: "2026-12-24" },
      end: { date: "2026-12-27" },
    });
    expect(bodyOf({ title: "Call", allDay: false, startDate: "2026-12-21", endDate: "2026-12-21", startTime: "09:00", endTime: "09:30", location: "Home", forWhom: "ours" })).toMatchObject({
      start: { dateTime: "2026-12-20T20:00:00.000Z", timeZone: "Pacific/Auckland" },
      end: { dateTime: "2026-12-20T20:30:00.000Z" },
    });
  });
});

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//Made up//EN
BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:STANDARD
DTSTART:19701101T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
TZNAME:EST
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700308T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
TZNAME:EDT
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:ny-call
DTSTART;TZID=America/New_York:20261221T170000
DTEND;TZID=America/New_York:20261221T180000
SUMMARY:Call with the New York office
LOCATION:Video
END:VEVENT
BEGIN:VEVENT
UID:floating
DTSTART:20261222T100000
DTEND:20261222T110000
SUMMARY:Floating time
END:VEVENT
BEGIN:VEVENT
UID:sydney
DTSTART;TZID=Australia/Sydney:20261223T090000
DTEND;TZID=Australia/Sydney:20261223T100000
SUMMARY:Sydney stand-up
END:VEVENT
BEGIN:VEVENT
UID:conference
DTSTART;VALUE=DATE:20261228
DTEND;VALUE=DATE:20261231
SUMMARY:Conference
END:VEVENT
BEGIN:VEVENT
UID:weekly
DTSTART;TZID=America/New_York:20261201T080000
DTEND;TZID=America/New_York:20261201T083000
RRULE:FREQ=WEEKLY;COUNT=10
EXDATE;TZID=America/New_York:20261215T080000
SUMMARY:Weekly check-in
END:VEVENT
BEGIN:VEVENT
UID:weekly
RECURRENCE-ID;TZID=America/New_York:20261222T080000
DTSTART;TZID=America/New_York:20261222T090000
DTEND;TZID=America/New_York:20261222T093000
SUMMARY:Weekly check-in (moved)
END:VEVENT
BEGIN:VEVENT
UID:secret
CLASS:PRIVATE
DTSTART:20261224T010000Z
DTEND:20261224T020000Z
SUMMARY:Private appointment
LOCATION:Clinic
END:VEVENT
BEGIN:VEVENT
UID:gone
STATUS:CANCELLED
DTSTART:20261224T030000Z
DTEND:20261224T040000Z
SUMMARY:Cancelled thing
END:VEVENT
BEGIN:VEVENT
UID:maybe
STATUS:TENTATIVE
DTSTART:20261224T050000Z
DTEND:20261224T060000Z
SUMMARY:Maybe thing
END:VEVENT
END:VCALENDAR`;

describe("ICS links", () => {
  const from = new Date("2026-12-14T00:00:00+13:00");
  const to = new Date("2027-02-08T00:00:00+13:00");
  const rows = fromIcs(ICS, from, to, "full");
  const byUid = (id: string) => rows.filter((r) => r.eventId.startsWith(id));

  it("converts the file's own time zones, IANA names it doesn't define, and floating times", () => {
    // 5 pm New York (EST, -5) on the 21st is 11 am Auckland on the 22nd.
    expect(byUid("ny-call")[0].startsAt.toISOString()).toBe("2026-12-21T22:00:00.000Z");
    expect(byUid("ny-call")[0].location).toBe("Video");
    // Floating: read as Auckland time.
    expect(byUid("floating")[0].startsAt.toISOString()).toBe("2026-12-21T21:00:00.000Z");
    // Sydney isn't defined in the file: read by its IANA name (AEDT, +11).
    expect(byUid("sydney")[0].startsAt.toISOString()).toBe("2026-12-22T22:00:00.000Z");
  });

  it("keeps all-day multi-day events as dates", () => {
    expect(byUid("conference")[0]).toMatchObject({ allDay: true, startDate: "2026-12-28", endDate: "2026-12-31" });
  });

  it("expands repeats inside the window, skips excluded dates and applies moved ones", () => {
    const weekly = byUid("weekly").map((r) => r.startsAt.toISOString()).sort();
    // From 1 Dec weekly; window starts 14 Dec; 15 Dec excluded; 22 Dec moved to 9 am; up to 10 occurrences (to 2 Feb).
    expect(weekly).toEqual([
      "2026-12-22T14:00:00.000Z",
      "2026-12-29T13:00:00.000Z",
      "2027-01-05T13:00:00.000Z",
      "2027-01-12T13:00:00.000Z",
      "2027-01-19T13:00:00.000Z",
      "2027-01-26T13:00:00.000Z",
      "2027-02-02T13:00:00.000Z",
    ]);
    expect(byUid("weekly").find((r) => r.startsAt.toISOString() === "2026-12-22T14:00:00.000Z")?.title).toBe("Weekly check-in (moved)");
    expect(byUid("weekly").every((r) => r.recurring)).toBe(true);
    expect(new Set(byUid("weekly").map((r) => r.eventId)).size).toBe(7);
  });

  it("treats private events as Busy, hides cancelled ones, marks tentative ones", () => {
    expect(byUid("secret")[0]).toMatchObject({ busy: true, title: null, location: null });
    expect(byUid("gone")).toEqual([]);
    expect(byUid("maybe")[0].tentative).toBe(true);
  });

  it("drops every title when the calendar is Busy", () => {
    expect(fromIcs(ICS, from, to, "busy").every((r) => r.busy && r.title === null && r.location === null)).toBe(true);
  });

  it("accepts https and webcal links to public hosts only", () => {
    expect(icsUrl("webcal://calendar.example.com/x/basic.ics", false)?.toString()).toBe("https://calendar.example.com/x/basic.ics");
    expect(icsUrl("http://calendar.example.com/basic.ics", false)).toBeNull();
    for (const bad of ["https://localhost/x.ics", "https://127.0.0.1/x.ics", "https://10.0.0.5/x.ics", "https://192.168.1.2/x.ics", "https://169.254.169.254/latest", "https://printer.local/x", "https://user:pw@calendar.example.com/x", "not a url"]) {
      expect(icsUrl(bad, false)).toBeNull();
    }
  });
});

describe("stored secrets and the sign-in state", () => {
  it("seals and opens a token, and refuses a tampered or foreign one", () => {
    const sealed = sealSecret("1//refresh-token-made-up");
    expect(sealed).not.toContain("refresh-token");
    expect(openSecret(sealed)).toBe("1//refresh-token-made-up");
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => openSecret(parts.join("."))).toThrow();
    process.env.CALENDAR_TOKEN_KEY = Buffer.alloc(32, 9).toString("base64");
    expect(() => openSecret(sealed)).toThrow();
    process.env.CALENDAR_TOKEN_KEY = "short";
    expect(() => sealSecret("x")).toThrow(/CALENDAR_TOKEN_KEY/);
    process.env.CALENDAR_TOKEN_KEY = KEY;
  });

  it("accepts Google's reply only for the same adult, the same state, within 10 minutes", () => {
    const now = Date.now();
    const { state, cookie } = newState("user-a", "verifier-1", now);
    expect(checkState(cookie, state, "user-a", now + 1000)).toBe("verifier-1");
    expect(checkState(cookie, state, "user-b", now)).toBeNull();
    expect(checkState(cookie, "other-state", "user-a", now)).toBeNull();
    expect(checkState(cookie, state, "user-a", now + STATE_TTL_MS + 1)).toBeNull();
    expect(checkState(cookie.replace(/.$/, (c) => (c === "A" ? "B" : "A")), state, "user-a", now)).toBeNull();
    expect(checkState(undefined, state, "user-a", now)).toBeNull();
  });
});

/* The database: two adults, each with their own accounts, sharing a family calendar. */

type Fake = {
  http: typeof fetch;
  events: Map<string, GoogleEvent[]>;
  /** Refresh tokens Google no longer accepts. */
  revoked: Set<string>;
  /** Which access token read which calendar. */
  reads: { calendar: string; token: string }[];
  inserted: { calendar: string; body: Record<string, unknown> }[];
  /** Calendars that answer with a server error whose body holds a title. */
  failing: Set<string>;
};

function fakeGoogle(): Fake {
  const fake: Fake = { events: new Map(), revoked: new Set(), reads: [], inserted: [], failing: new Set(), http: null as unknown as typeof fetch };
  fake.http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.href.startsWith("https://oauth2.googleapis.com/token")) {
      const refresh = new URLSearchParams(String(init?.body)).get("refresh_token") ?? "";
      if (fake.revoked.has(refresh)) return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: `at:${refresh}`, expires_in: 3600 });
    }
    const m = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events$/);
    if (m) {
      const calendar = decodeURIComponent(m[1]);
      const token = String((init?.headers as Record<string, string>)?.authorization ?? "").replace("Bearer ", "");
      // Revoking a connection ends its access tokens too.
      if (fake.revoked.has(token.replace(/^at:/, ""))) return Response.json({ error: { code: 401 } }, { status: 401 });
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        fake.inserted.push({ calendar, body });
        return Response.json({ id: `new-${fake.inserted.length}`, iCalUID: `new-${fake.inserted.length}@google.com`, ...body });
      }
      fake.reads.push({ calendar, token });
      if (fake.failing.has(calendar)) return new Response(JSON.stringify({ error: { message: "Secret title in an error" } }), { status: 500 });
      return Response.json({ items: fake.events.get(calendar) ?? [] });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return fake;
}

const cal = (id: string, role: GoogleCalendar["accessRole"], extra: Partial<GoogleCalendar> = {}): GoogleCalendar => ({ id, summary: id, accessRole: role, ...extra });
const gEvent = (id: string, title: string, day = "2026-12-21", extra: Partial<GoogleEvent> = {}): GoogleEvent => ({
  id,
  iCalUID: `${id}@google.com`,
  summary: title,
  start: { dateTime: `${day}T10:00:00+13:00` },
  end: { dateTime: `${day}T11:00:00+13:00` },
  ...extra,
});

describe("calendars in the database", () => {
  let db: Db;
  let close: () => Promise<void>;
  let home: Awaited<ReturnType<typeof seedHousehold>>;
  let fake: Fake;
  let cfg: GoogleConfig;
  const NOW = t("2026-12-20T12:00:00+13:00");
  const FAMILY = "family123@group.calendar.google.com";
  const A_PRIMARY = "amal@example.com";
  const A_WORK = "amal@work.example";
  const B_PRIMARY = "bilal@example.com";
  let aPersonal: string, aWork: string, bPersonal: string;
  const adult = (u: { id: string }) => ({ userId: u.id, householdId: home.householdId, members: [{ id: home.amal.id }, { id: home.bilal.id }] });
  const asViewer = (u: { id: string; name: string }): Viewer => ({ kind: "user", userId: u.id, householdId: home.householdId, name: u.name, members: [] });
  const kitchen = (): Viewer => ({ kind: "device", deviceId: randomUUID(), householdId: home.householdId, name: "Kitchen", members: [] });
  const win = () => windowAt(NOW);
  const sync = () => syncHousehold(db, home.householdId, { google: cfg, now: NOW }, true);
  const titles = async (v: Viewer) => (await eventsFor(db, v, win().from, win().to)).events.map((e) => e.title ?? `busy:${e.eventId}`).sort();

  beforeAll(async () => {
    ({ db, close } = await freshDb());
    home = await seedHousehold(db, "cal");
    fake = fakeGoogle();
    cfg = { clientId: "id", clientSecret: "secret", redirectUri: "https://home.example/api/calendar/callback", http: fake.http };
    fake.events.set(FAMILY, [gEvent("f1", "School concert"), gEvent("f2", "Dinner at Nani's", "2026-12-22")]);
    fake.events.set(A_PRIMARY, [gEvent("a1", "Haircut"), gEvent("a2", "Declined thing", "2026-12-21", { attendees: [{ self: true, responseStatus: "declined" }] })]);
    fake.events.set(A_WORK, [gEvent("w1", "Board meeting"), gEvent("w2", "Private review", "2026-12-21", { visibility: "private", location: "Room 4" }), gEvent("w3", "Maybe offsite", "2026-12-23", { attendees: [{ self: true, responseStatus: "tentative" }] })]);
    fake.events.set(B_PRIMARY, [gEvent("b1", "Football")]);
    aPersonal = await saveGoogleAccount(db, adult(home.amal), { sub: "sub-a", email: A_PRIMARY, refreshToken: "rt-a" }, [
      cal(A_PRIMARY, "owner", { primary: true }),
      cal(FAMILY, "owner"),
      cal("en.new_zealand#holiday@group.v.calendar.google.com", "reader"),
    ]);
    aWork = await saveGoogleAccount(db, adult(home.amal), { sub: "sub-aw", email: A_WORK, refreshToken: "rt-aw" }, [cal(A_WORK, "owner", { primary: true })]);
    bPersonal = await saveGoogleAccount(db, adult(home.bilal), { sub: "sub-b", email: B_PRIMARY, refreshToken: "rt-b" }, [cal(B_PRIMARY, "owner", { primary: true }), cal(FAMILY, "writer")]);
  });
  afterAll(async () => close());
  afterEach(() => vi.restoreAllMocks());

  it("keeps tokens sealed, never in the clear", async () => {
    const rows = await db.select({ secret: calendarAccount.secret }).from(calendarAccount);
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.secret).not.toMatch(/rt-/);
  });

  it("keeps the family calendar once, with subscriptions such as holidays off by default", async () => {
    const sources = await db.select().from(calendarSource).where(eq(calendarSource.householdId, home.householdId));
    expect(sources.filter((s) => s.calendarKey === FAMILY)).toHaveLength(1);
    expect(sources.find((s) => s.calendarKey.includes("holiday"))?.shown).toBe(false);
    expect(sources.filter((s) => s.shown)).toHaveLength(4);
  });

  it("shows each adult only their own connections", async () => {
    const a = await accountsOf(db, adult(home.amal));
    const b = await accountsOf(db, adult(home.bilal));
    expect(a.map((x) => x.label)).toEqual([A_PRIMARY, A_WORK]);
    expect(b.map((x) => x.label)).toEqual([B_PRIMARY]);
    expect(JSON.stringify(b)).not.toContain(A_WORK);
  });

  it("merges every calendar with full details for both adults, work included; declined hidden; private and tentative marked", async () => {
    await sync();
    const expected = ["Board meeting", "Dinner at Nani's", "Football", "Haircut", "Maybe offsite", "School concert", "busy:w2"];
    expect(await titles(asViewer(home.amal))).toEqual(expected);
    expect(await titles(asViewer(home.bilal))).toEqual(expected);
    const all = (await eventsFor(db, asViewer(home.bilal), win().from, win().to)).events;
    expect(all.find((e) => e.eventId === "w2")).toMatchObject({ busy: true, title: null, location: null, editable: false });
    expect(all.find((e) => e.eventId === "w3")?.tentative).toBe(true);
    // The private event's title and place were never stored.
    const [stored] = await db.select().from(calendarEvent).where(eq(calendarEvent.eventId, "w2"));
    expect(stored.title).toBeNull();
    expect(stored.location).toBeNull();
    // The family calendar was read once, through one account.
    expect(fake.reads.filter((r) => r.calendar === FAMILY)).toHaveLength(1);
  });

  it("lets an adult change only calendars their own accounts reach; the family mark is unique and makes it Ours", async () => {
    expect(await updateCalendar(db, adult(home.bilal), A_WORK, { privacy: "busy" })).toBe("forbidden");
    expect(await updateCalendar(db, adult(home.bilal), FAMILY, { family: true })).toBe("ok");
    expect(await updateCalendar(db, adult(home.amal), A_PRIMARY, { family: true })).toBe("ok");
    let rows = await db.select().from(calendarSource).where(eq(calendarSource.family, true));
    expect(rows.map((r) => r.calendarKey)).toEqual([A_PRIMARY]);
    expect(await updateCalendar(db, adult(home.amal), FAMILY, { family: true })).toBe("ok");
    await updateCalendar(db, adult(home.amal), A_PRIMARY, { family: false, owner: home.amal.id });
    rows = await db.select().from(calendarSource).where(eq(calendarSource.family, true));
    expect(rows.map((r) => [r.calendarKey, r.owner])).toEqual([[FAMILY, "ours"]]);
    expect(await updateCalendar(db, adult(home.amal), A_PRIMARY, { owner: randomUUID() })).toBe("bad");
  });

  it("leaves a calendar off the kitchen screen with its switch off, but not off the phones", async () => {
    await updateCalendar(db, adult(home.amal), A_WORK, { kitchen: false });
    const onWall = await titles(kitchen());
    expect(onWall).not.toContain("Board meeting");
    expect(onWall).toContain("School concert");
    expect(await titles(asViewer(home.bilal))).toContain("Board meeting");
    await updateCalendar(db, adult(home.amal), A_WORK, { kitchen: true });
  });

  it("strips stored details at once when a calendar is made Busy", async () => {
    await updateCalendar(db, adult(home.amal), A_WORK, { privacy: "busy" });
    const rows = await db.select().from(calendarEvent).where(eq(calendarEvent.calendarKey, A_WORK));
    expect(rows.every((r) => r.busy && r.title === null && r.location === null)).toBe(true);
    await sync();
    expect((await db.select().from(calendarEvent).where(eq(calendarEvent.calendarKey, A_WORK))).every((r) => r.title === null)).toBe(true);
    await updateCalendar(db, adult(home.amal), A_WORK, { privacy: "full" });
    await sync();
    expect(await titles(asViewer(home.amal))).toContain("Board meeting");
  });

  it("puts new events in the family calendar for Ours and in the adult's chosen calendar otherwise", async () => {
    expect(await targetCalendar(db, home.householdId, "ours", null)).toBe(FAMILY);
    // No choice yet: the family calendar.
    expect(await targetCalendar(db, home.householdId, home.bilal.id, null)).toBe(FAMILY);
    // An adult can't choose a calendar their own account can't write to.
    expect(await setDefaultCalendar(db, adult(home.bilal), A_WORK)).toBe("forbidden");
    expect(await setDefaultCalendar(db, adult(home.amal), A_WORK)).toBe("ok");
    expect(await targetCalendar(db, home.householdId, home.amal.id, null)).toBe(A_WORK);
    const made = await createEvent(db, { google: cfg, now: NOW }, adult(home.bilal), {
      title: "Plumber",
      allDay: false,
      startDate: "2026-12-22",
      endDate: "2026-12-22",
      startTime: "08:00",
      endTime: "09:00",
      location: "Home",
      forWhom: "ours",
    });
    expect(made.ok).toBe(true);
    expect(fake.inserted.at(-1)?.calendar).toBe(FAMILY);
    expect(fake.inserted.at(-1)?.body.extendedProperties).toEqual({ private: { homeosFor: "ours" } });
    // Shown straight away, before the next refresh.
    expect(await titles(asViewer(home.amal))).toContain("Plumber");
  });

  it("keeps the family calendar working through the other account when one stops working", async () => {
    fake.revoked.add("rt-a");
    fake.events.set(FAMILY, [gEvent("f1", "School concert"), gEvent("f3", "Picnic", "2026-12-24")]);
    await sync();
    const [a] = await db.select().from(calendarAccount).where(eq(calendarAccount.id, aPersonal));
    expect(a.status).toBe("reconnect");
    expect(await titles(asViewer(home.bilal))).toContain("Picnic");
    expect(fake.reads.filter((r) => r.calendar === FAMILY).at(-1)?.token).toBe("at:rt-b");
    fake.revoked.delete("rt-a");
  });

  it("never logs event titles, even from Google's error replies", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
    fake.failing.add(B_PRIMARY);
    await sync();
    fake.failing.delete(B_PRIMARY);
    expect(logs.length).toBeGreaterThan(0);
    const text = logs.join("\n");
    for (const secret of ["Secret title", "Football", "School concert", "rt-b", "at:rt-b"]) expect(text).not.toContain(secret);
  });

  it("refuses to disconnect another adult's account", async () => {
    expect(await disconnectAccount(db, adult(home.bilal), aWork)).toBeNull();
    expect(await db.select().from(calendarAccount).where(eq(calendarAccount.id, aWork))).toHaveLength(1);
  });

  it("disconnecting removes the token and that account's events, but keeps the family calendar while the other adult reaches it", async () => {
    await sync();
    const removed = await disconnectAccount(db, adult(home.amal), aPersonal);
    expect(removed?.kind).toBe("google");
    expect(await db.select().from(calendarAccount).where(eq(calendarAccount.id, aPersonal))).toHaveLength(0);
    const left = await titles(asViewer(home.bilal));
    expect(left).not.toContain("Haircut");
    expect(left).toContain("Picnic");
    expect(await db.select().from(calendarSource).where(eq(calendarSource.calendarKey, A_PRIMARY))).toHaveLength(0);
    // The family mark survives, and it still refreshes through the other adult's account.
    expect((await db.select().from(calendarSource).where(eq(calendarSource.calendarKey, FAMILY)))[0].family).toBe(true);
    fake.events.set(FAMILY, [gEvent("f4", "Beach day", "2026-12-27")]);
    await sync();
    expect(await titles(asViewer(home.amal))).toContain("Beach day");
  });

  it("when the last account reaching the family calendar goes, its events go too", async () => {
    await disconnectAccount(db, adult(home.bilal), bPersonal);
    expect(await db.select().from(calendarEvent).where(eq(calendarEvent.calendarKey, FAMILY))).toHaveLength(0);
    expect(await db.select().from(calendarSource).where(eq(calendarSource.calendarKey, FAMILY))).toHaveLength(0);
    expect(await titles(asViewer(home.amal))).toEqual(["Board meeting", "Maybe offsite", "busy:w2"]);
  });

  it("adds an ICS link sealed, read-only, shown on the kitchen screen by default", async () => {
    const id = await saveIcsAccount(db, adult(home.bilal), "https://calendar.example.com/private-abc/basic.ics", "Work");
    const [row] = await db.select().from(calendarAccount).where(eq(calendarAccount.id, id));
    expect(row.secret).not.toContain("private-abc");
    const [source] = await db.select().from(calendarSource).where(eq(calendarSource.calendarKey, `ics:${id}`));
    expect(source).toMatchObject({ shown: true, kitchen: true, privacy: "full", owner: home.bilal.id });
    const accounts = await accountsOf(db, adult(home.bilal));
    expect(accounts.find((a) => a.id === id)?.calendars[0].writable).toBe(false);
  });
});

describe("calendar routes", () => {
  it("are for adults only, except reading events, which checks guest mode", async () => {
    const { readFileSync } = await import("node:fs");
    for (const r of ["accounts", "callback", "calendars", "connect", "default"]) {
      const src = readFileSync(`src/app/api/calendar/${r}/route.ts`, "utf8");
      expect(src.includes("adultFor(") || src.includes('viewer.kind !== "user"'), r).toBe(true);
    }
    const events = readFileSync("src/app/api/calendar/events/route.ts", "utf8");
    expect(events).toContain("mayReceivePersonal(db, viewer)");
    expect(events.match(/adultFor\(req, true\)/g)).toHaveLength(3);
  });

  it("an accepted quick-add suggestion is marked accepted", async () => {
    const { applyAll } = await import("@/shared/sync/apply");
    const { emptyState } = await import("@/shared/sync/types");
    const id = randomUUID();
    const ctx = { actorId: null, now: 2 };
    let state = applyAll(emptyState(), [
      {
        mid: randomUUID(),
        at: 1,
        type: "suggestion.add",
        suggestionId: id,
        source: "quick_add",
        kind: "event",
        payload: { title: "Dentist", startsAt: "2026-12-21T20:00:00.000Z", endsAt: "2026-12-21T21:00:00.000Z", allDay: false, location: null, sourceText: null },
      },
    ], ctx);
    state = applyAll(state, [{ mid: randomUUID(), at: 3, type: "suggestion.accept", suggestionId: id }], ctx);
    expect(state.suggestions[id].status).toBe("accepted");
  });
});
