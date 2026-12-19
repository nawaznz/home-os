import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { household, renewal, renewalNotice } from "@/server/db/schema";
import { setGuest } from "@/server/guest";
import { saveSubscription, type Sender, type Vapid } from "@/server/push";
import {
  addRenewal,
  deleteRenewal,
  editRenewal,
  moveRenewal,
  renewalsOf,
  sendRenewalNotices,
  setPushRenewals,
  type RenewalInput,
} from "@/server/renewals";
import { pullChanges } from "@/server/sync/pull";
import { SHARED } from "@/server/sync/visibility";
import {
  countdownText,
  daysUntil,
  dueStage,
  kitchenRenewals,
  MAX_RENEWALS,
  noticeText,
  proposedNext,
  repeatText,
  shortDate,
  stageOn,
  type Renewal,
} from "@/shared/renewals";
import { freshDb, seedHousehold } from "./setup/db";

/**
 * Renewals (rego, WOF): the kitchen countdown, "Renewed" and its proposed
 * date, the reminders (a week before, the day before, on the day, once 3 days
 * after) and who gets them, guest mode, and that one household can't reach
 * another's. Due date Sunday 14 March 2027 (NZ daylight time, +13:00).
 */

const DUE = "2027-03-14";
const at = (iso: string) => Date.parse(iso);
const r = (over: Partial<Renewal> = {}): Renewal => ({ id: randomUUID(), name: "Corolla rego", dueOn: DUE, repeatMonths: 12, owner: "both", note: null, ...over });

describe("the countdown", () => {
  it("counts whole days in Auckland's calendar", () => {
    expect(daysUntil(DUE, "2027-03-07")).toBe(7);
    expect(daysUntil(DUE, DUE)).toBe(0);
    expect(daysUntil(DUE, "2027-03-17")).toBe(-3);
  });

  it("reads today, tomorrow, in N days, and overdue", () => {
    expect(countdownText(DUE, DUE)).toBe("today");
    expect(countdownText(DUE, "2027-03-13")).toBe("tomorrow");
    expect(countdownText(DUE, "2027-03-09")).toBe("in 5 days");
    expect(countdownText(DUE, "2027-03-15")).toBe("1 day overdue");
    expect(countdownText(DUE, "2027-03-17")).toBe("3 days overdue");
  });

  it("the kitchen screen shows only those due within 7 days or overdue, most urgent first, at most 2", () => {
    const today = "2027-03-10";
    const list = [
      r({ name: "WOF", dueOn: "2027-03-17" }), // in 7 days: shown
      r({ name: "Insurance", dueOn: "2027-03-18" }), // in 8 days: not yet
      r({ name: "Rego", dueOn: "2027-03-08" }), // 2 days overdue: first
      r({ name: "Licence", dueOn: "2027-03-12" }), // in 2 days
    ];
    expect(kitchenRenewals(list, today).map((x) => x.name)).toEqual(["Rego", "Licence"]);
    expect(kitchenRenewals(list.slice(0, 2), today).map((x) => x.name)).toEqual(["WOF"]);
    expect(kitchenRenewals([r({ dueOn: "2027-06-01" })], today)).toEqual([]);
  });

  it("dates read short, with the year only when it isn't this year's", () => {
    expect(shortDate(DUE, "2027-01-01")).toBe("Sun 14 Mar");
    expect(shortDate("2028-03-14", "2027-03-14")).toBe("Tue 14 Mar 2028");
    expect(repeatText(12)).toBe("Every year");
    expect(repeatText(6)).toBe("Every 6 months");
    expect(repeatText(24)).toBe("Every 2 years");
    expect(repeatText(null)).toBe("Once");
  });
});

describe("Renewed proposes the next date", () => {
  it("is the old due date plus the repeat, not today plus the repeat", () => {
    expect(proposedNext({ dueOn: DUE, repeatMonths: 12 })).toBe("2028-03-14");
    expect(proposedNext({ dueOn: DUE, repeatMonths: 6 })).toBe("2027-09-14");
  });

  it("keeps to the end of a short month", () => {
    expect(proposedNext({ dueOn: "2027-01-31", repeatMonths: 1 })).toBe("2027-02-28");
    expect(proposedNext({ dueOn: "2028-02-29", repeatMonths: 12 })).toBe("2029-02-28");
  });

  it("suggests a year on for one that doesn't repeat", () => {
    expect(proposedNext({ dueOn: DUE, repeatMonths: null })).toBe("2028-03-14");
  });
});

describe("when reminders go", () => {
  const quiet = ["22:00", "07:00"] as const;

  it("a week before, the day before, on the day and 3 days after, and on no other day", () => {
    expect(stageOn(DUE, "2027-03-07")).toBe("week");
    expect(stageOn(DUE, "2027-03-13")).toBe("day");
    expect(stageOn(DUE, DUE)).toBe("due");
    expect(stageOn(DUE, "2027-03-17")).toBe("overdue");
    for (const d of ["2027-02-12", "2027-03-06", "2027-03-08", "2027-03-12", "2027-03-15", "2027-03-16", "2027-03-18", "2027-03-24"]) {
      expect(stageOn(DUE, d)).toBeNull();
    }
  });

  it("from 9 am until the end of that day", () => {
    expect(dueStage({ dueOn: DUE }, at("2027-03-07T08:59+13:00"), ...quiet)).toBeNull();
    expect(dueStage({ dueOn: DUE }, at("2027-03-07T09:00+13:00"), ...quiet)).toBe("week");
    // A server that was down catches up later the same day, but not in quiet hours.
    expect(dueStage({ dueOn: DUE }, at("2027-03-07T18:30+13:00"), ...quiet)).toBe("week");
    expect(dueStage({ dueOn: DUE }, at("2027-03-07T22:30+13:00"), ...quiet)).toBeNull();
    expect(dueStage({ dueOn: DUE }, at("2027-03-08T09:00+13:00"), ...quiet)).toBeNull();
  });

  it("waits for quiet hours to end when 9 am is in them", () => {
    expect(dueStage({ dueOn: DUE }, at("2027-03-14T09:00+13:00"), "08:00", "10:00")).toBeNull();
    expect(dueStage({ dueOn: DUE }, at("2027-03-14T10:00+13:00"), "08:00", "10:00")).toBe("due");
  });

  it("says what is due and when", () => {
    const x = { name: "Corolla WOF", dueOn: DUE };
    expect(noticeText(x, "week", "2027-03-07").body).toBe("Corolla WOF is due in 7 days (Sun 14 Mar).");
    expect(noticeText(x, "day", "2027-03-13").body).toBe("Corolla WOF is due tomorrow (Sun 14 Mar).");
    expect(noticeText(x, "due", DUE).body).toBe("Corolla WOF is due today.");
    expect(noticeText(x, "overdue", "2027-03-17").body).toBe("Corolla WOF was due 3 days ago (Sun 14 Mar). If it's done, mark it renewed.");
  });
});

describe("renewals in the database", () => {
  let db: Db;
  let close: () => Promise<void>;
  let tag = 0;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(async () => close());
  // The timer looks at every household: start each test with no renewals anywhere.
  afterEach(async () => {
    await db.delete(renewal);
  });

  type Home = Awaited<ReturnType<typeof seedHousehold>>;
  const newHome = () => seedHousehold(db, `r${++tag}`);
  const who = (home: Home, name: "amal" | "bilal") => ({ userId: home[name].id, householdId: home.householdId });
  const input = (over: Partial<RenewalInput> = {}): RenewalInput => ({ name: "Corolla rego", dueOn: DUE, repeatMonths: 12, owner: "both", note: null, ...over });

  const VAPID: Vapid = { publicKey: "pub", privateKey: "priv", subject: "https://home.example.test" };
  function recorder() {
    const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
    const send: Sender = async (s, payload) => {
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
      return { statusCode: 201 };
    };
    return { sent, send, opts: { vapid: VAPID, send } };
  }
  const subscribe = (home: Home, name: "amal" | "bilal") =>
    saveSubscription(db, who(home, name), {
      endpoint: `https://push.example.test/send/${name}-${randomUUID()}`,
      keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    });
  const nine = (day: string) => at(`${day}T09:00+13:00`);

  it("adds, edits, marks renewed and deletes; the list rides with every pull", async () => {
    const home = await newHome();
    const { result, id } = await addRenewal(db, who(home, "amal"), input());
    expect(result).toBe("ok");
    const before = await pullChanges(db, home.householdId, 0, { kind: "person", userId: home.bilal.id });
    expect(before.renewals).toEqual([{ id, ...input() }]);
    expect(await editRenewal(db, who(home, "bilal"), id!, input({ name: "Corolla WOF", repeatMonths: 6, owner: home.bilal.id }))).toBe("ok");
    // Renewed: only from the date the phone saw, so two taps move it once.
    expect(await moveRenewal(db, who(home, "amal"), id!, DUE, "2027-09-14")).toBe("ok");
    expect(await moveRenewal(db, who(home, "bilal"), id!, DUE, "2027-09-14")).toBe("moved");
    // Undo puts the old date back.
    expect(await moveRenewal(db, who(home, "amal"), id!, "2027-09-14", DUE)).toBe("ok");
    const [row] = await renewalsOf(db, home.householdId);
    expect(row).toMatchObject({ name: "Corolla WOF", dueOn: DUE, repeatMonths: 6, owner: home.bilal.id });
    // The kitchen screen gets them too.
    expect((await pullChanges(db, home.householdId, 0, SHARED)).renewals).toHaveLength(1);
    expect(await deleteRenewal(db, who(home, "amal"), id!)).toBe("ok");
    expect(await renewalsOf(db, home.householdId)).toEqual([]);
  });

  it("a change moves the household's version on, so devices pull", async () => {
    const home = await newHome();
    const v = async () => (await db.select({ v: household.syncVersion }).from(household).where(eq(household.id, home.householdId)))[0].v;
    const v0 = await v();
    const { id } = await addRenewal(db, who(home, "amal"), input());
    const v1 = await v();
    expect(v1).toBeGreaterThan(v0);
    await moveRenewal(db, who(home, "amal"), id!, DUE, "2028-03-14");
    expect(await v()).toBeGreaterThan(v1);
  });

  it("one household can't read or change another's, or name the other's adult as owner", async () => {
    const a = await newHome();
    const b = await newHome();
    const { id } = await addRenewal(db, who(a, "amal"), input());
    expect((await pullChanges(db, b.householdId, 0, { kind: "person", userId: b.amal.id })).renewals).toEqual([]);
    expect(await editRenewal(db, who(b, "amal"), id!, input({ name: "x" }))).toBe("not_found");
    expect(await moveRenewal(db, who(b, "amal"), id!, DUE, "2030-01-01")).toBe("not_found");
    expect(await deleteRenewal(db, who(b, "amal"), id!)).toBe("not_found");
    expect((await addRenewal(db, who(b, "amal"), input({ owner: a.bilal.id }))).result).toBe("bad_owner");
    expect((await renewalsOf(db, a.householdId))[0].name).toBe("Corolla rego");
  });

  it("is a short list", async () => {
    const home = await newHome();
    for (let i = 0; i < MAX_RENEWALS; i++) expect((await addRenewal(db, who(home, "amal"), input({ name: `R${i}` }))).result).toBe("ok");
    expect((await addRenewal(db, who(home, "amal"), input())).result).toBe("full");
  });

  it("guest mode: the kitchen screen gets none; the adults' phones still do", async () => {
    const home = await newHome();
    await addRenewal(db, who(home, "amal"), input());
    await setGuest(db, home.householdId, true);
    expect((await pullChanges(db, home.householdId, 0, SHARED)).renewals).toEqual([]);
    expect((await pullChanges(db, home.householdId, 0, { kind: "person", userId: home.amal.id })).renewals).toHaveLength(1);
  });

  it("reminds the owner only, at each stage, once", async () => {
    const home = await newHome();
    await subscribe(home, "amal");
    await subscribe(home, "bilal");
    await addRenewal(db, who(home, "amal"), input({ owner: home.bilal.id }));
    const rec = recorder();
    expect(await sendRenewalNotices(db, at("2027-03-07T08:59+13:00"), rec.opts)).toBe(0);
    for (const day of ["2027-03-07", "2027-03-13", DUE, "2027-03-17"]) {
      expect(await sendRenewalNotices(db, nine(day), rec.opts)).toBe(1);
      // The next minute: already sent.
      expect(await sendRenewalNotices(db, nine(day) + 60_000, rec.opts)).toBe(0);
    }
    // No 30-day reminder, and nothing on the days between.
    for (const day of ["2027-02-12", "2027-03-08", "2027-03-15", "2027-03-18"]) expect(await sendRenewalNotices(db, nine(day), rec.opts)).toBe(0);
    expect(rec.sent).toHaveLength(4);
    expect(rec.sent.every((s) => s.endpoint.includes("/bilal-"))).toBe(true);
    expect(rec.sent.map((s) => s.payload.body)).toEqual([
      "Corolla rego is due in 7 days (Sun 14 Mar).",
      "Corolla rego is due tomorrow (Sun 14 Mar).",
      "Corolla rego is due today.",
      "Corolla rego was due 3 days ago (Sun 14 Mar). If it's done, mark it renewed.",
    ]);
    expect(rec.sent[0].payload).toMatchObject({ title: "Renewal", url: "/?tab=renewals" });
  });

  it("goes to both adults for a shared one, except an adult who turned reminders off", async () => {
    const home = await newHome();
    await subscribe(home, "amal");
    await subscribe(home, "bilal");
    await addRenewal(db, who(home, "amal"), input());
    const rec = recorder();
    expect(await sendRenewalNotices(db, nine("2027-03-07"), rec.opts)).toBe(2);
    await setPushRenewals(db, who(home, "amal"), false);
    expect(await sendRenewalNotices(db, nine("2027-03-13"), rec.opts)).toBe(1);
    expect(rec.sent.slice(2).map((s) => s.endpoint.includes("/bilal-"))).toEqual([true]);
  });

  it("marked renewed: no overdue reminder; Undo doesn't send the ones already sent again", async () => {
    const home = await newHome();
    await subscribe(home, "amal");
    const { id } = await addRenewal(db, who(home, "amal"), input({ owner: home.amal.id }));
    const rec = recorder();
    expect(await sendRenewalNotices(db, nine(DUE), rec.opts)).toBe(1);
    await moveRenewal(db, who(home, "amal"), id!, DUE, "2028-03-14");
    expect(await sendRenewalNotices(db, nine("2027-03-17"), rec.opts)).toBe(0);
    // Renewed, then Undo the same morning: today's reminder isn't sent twice.
    await moveRenewal(db, who(home, "amal"), id!, "2028-03-14", DUE);
    expect(await sendRenewalNotices(db, nine(DUE) + 3_600_000, rec.opts)).toBe(0);
    expect(rec.sent).toHaveLength(1);
  });

  it("with no phone to send to, nothing is marked sent, so a phone turned on later that day still gets it", async () => {
    const home = await newHome();
    const { id } = await addRenewal(db, who(home, "amal"), input({ owner: home.amal.id }));
    const rec = recorder();
    expect(await sendRenewalNotices(db, nine(DUE), rec.opts)).toBe(0);
    expect(await db.select().from(renewalNotice).where(eq(renewalNotice.renewalId, id!))).toEqual([]);
    await subscribe(home, "amal");
    expect(await sendRenewalNotices(db, nine(DUE) + 2 * 3_600_000, rec.opts)).toBe(1);
  });

  it("quiet hours hold a reminder back until they end", async () => {
    const home = await newHome();
    await subscribe(home, "amal");
    await addRenewal(db, who(home, "amal"), input({ owner: home.amal.id }));
    await db
      .update(household)
      .set({ settings: { values: { "announce.quietStart": "21:00", "announce.quietEnd": "10:30" }, clock: {}, version: 1 } })
      .where(eq(household.id, home.householdId));
    const rec = recorder();
    expect(await sendRenewalNotices(db, nine(DUE), rec.opts)).toBe(0);
    expect(await sendRenewalNotices(db, at(`${DUE}T10:30+13:00`), rec.opts)).toBe(1);
  });

  it("the minute timer sends them", () => {
    expect(readFileSync("src/server/shopping/timer.ts", "utf8")).toMatch(/await sendRenewalNotices\(getDb\(\)\)/);
  });
});
