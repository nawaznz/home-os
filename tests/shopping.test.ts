/**
 * Smart groceries: names that match, buying intervals learned from purchases,
 * what is due for the coming shop, noticing that a shop happened, and the
 * reminders' timing in Pacific/Auckland, sent once each and caught up after
 * downtime. All data here is made up.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { itemKey } from "@/shared/item-name";
import { DEFAULT_SETTINGS, type SettingValues } from "@/shared/settings";
import {
  comingWeek,
  countsText,
  everyText,
  kitchenPrompt,
  learn,
  missingFrom,
  nextReminder,
  reminderDue,
  reminderMessage,
  shopHappened,
  usualNow,
  weekOf,
  whenText,
  type Purchase,
} from "@/shared/shopping";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import { addDaysToDate, homeInstant } from "@/shared/time";
import type { Db } from "@/server/db/client";
import { groceryPurchase, shopReminder } from "@/server/db/schema";
import { saveSubscription, type Sender, type Vapid } from "@/server/push";
import { setPushShopping } from "@/server/people";
import { choose, sendDueReminders, sendTestReminder, usualFor } from "@/server/shopping";
import { pushMutations } from "@/server/sync/push";
import { freshDb, seedHousehold } from "./setup/db";

const at = (day: string, time: string) => homeInstant(day, time).getTime();
const buy = (name: string, day: string, time = "18:30"): Purchase => ({ name, at: at(day, time) });
// Thursday 17 December 2026 is the day of the first reminder.
const THU = "2026-12-17";
const FRI = "2026-12-18";
const WEEK = "2026-12-14";
const S: SettingValues = { ...DEFAULT_SETTINGS };
const state = (over = {}) => ({ shopped: false, open: 12, missing: 3, ...over });

describe("names that match", () => {
  it.each([
    ["Almond Milk 1L", "almond milk"],
    ["2 x almond milks", "almond milk"],
    ["almond-milk x2", "almond milk"],
    ["Jalapeños", "jalapeno"],
    ["Tomatoes", "tomato"],
    ["1.5 kg of potatoes", "potato"],
    ["2 cans chickpeas", "chickpea"],
    ["a dozen eggs", "egg"],
    ["12 eggs", "eggs"],
    ["6 x 330ml lemonade", "lemonade"],
    ["cookies", "cookie"],
    ["strawberries", "strawberry"],
    ["2 loaves bread", "bread"],
    ["Courgettes", "zucchini"],
    ["loo paper", "toilet rolls"],
    ["Bin liners", "rubbish bags"],
    ["yogurt", "Yoghurt 1kg"],
  ])("%s is %s", (a, b) => expect(itemKey(a)).toBe(itemKey(b)));

  it.each([
    ["almond milk", "milk"],
    ["chocolate milk", "milk chocolate"],
    ["blue top milk", "green top milk"],
    ["hummus", "hum"],
    ["vitamin B12", "vitamin C"],
    ["tomatoes", "tomato sauce"],
    ["bred", "bread"],
  ])("%s is not %s", (a, b) => expect(itemKey(a)).not.toBe(itemKey(b)));

  it("never gives an empty key", () => {
    for (const n of ["2 x", "500g", "a", "x2", "!!", "牛奶"]) expect(itemKey(n)).not.toBe("");
  });
});

describe("learning how often", () => {
  it("needs two different Auckland days, whatever the clock in UTC says", () => {
    expect(learn([buy("Milk", "2026-12-04")])).toEqual([]);
    // 8 am and 8 pm on one Auckland day are two days in UTC.
    expect(learn([buy("Milk", "2026-12-04", "08:00"), buy("Milk", "2026-12-04", "20:00")])).toEqual([]);
    expect(learn([buy("Milk", "2026-12-04"), buy("milk 2L", "2026-12-11")])).toEqual([
      { key: "milk", name: "milk 2L", everyDays: 7, lastDay: "2026-12-11" },
    ]);
  });

  it("uses the median gap, so one odd week doesn't move it, and refines with more purchases", () => {
    const days = ["2026-10-02", "2026-10-16", "2026-10-30", "2026-12-04", "2026-12-18"]; // 14, 14, 35, 14
    expect(learn(days.map((d) => buy("Rice", d)))[0].everyDays).toBe(14);
    expect(learn(["2026-12-01", "2026-12-04", "2026-12-14"].map((d) => buy("Rice", d)))[0].everyDays).toBe(7); // 3 and 10
  });

  it("counts whole days across both daylight saving changes", () => {
    expect(learn([buy("A", "2026-09-25"), buy("A", "2026-10-02")])[0].everyDays).toBe(7);
    expect(learn([buy("A", "2027-04-02"), buy("A", "2027-04-09")])[0].everyDays).toBe(7);
  });

  it("says it in words", () => {
    expect([1, 4, 7, 14, 21, 30].map(everyText)).toEqual(["about every day", "about every 4 days", "about weekly", "about every 2 weeks", "about every 3 weeks", "about monthly"]);
  });
});

describe("usually bought around the coming shop", () => {
  const names = (p: Purchase[], now = at(THU, "19:30"), day: "friday" | "saturday" = "friday") => usualNow(p, day, now).map((u) => u.name);

  it("has a weekly item even when last week's shop was an hour later than this week's", () => {
    expect(names([buy("Bread", "2026-12-04"), buy("Bread", "2026-12-11", "19:00")])).toEqual(["Bread"]);
  });

  it("has a fortnightly item only in its week", () => {
    const p = [buy("Almond milk", "2026-11-20"), buy("Almond milk", "2026-12-04")];
    expect(names(p, at("2026-12-10", "19:30"))).toEqual([]);
    expect(names(p)).toEqual(["Almond milk"]);
  });

  it("doesn't ask for what was just bought, and gives up on what is no longer bought", () => {
    expect(names([buy("Eggs", "2026-12-09"), buy("Eggs", "2026-12-16")])).toEqual([]);
    expect(names([buy("Old", "2026-10-30"), buy("Old", "2026-11-06")])).toEqual([]);
  });

  it("puts the most overdue first, and leaves out what is on the list under another spelling", () => {
    const p = [buy("Bread", "2026-12-04"), buy("Bread", "2026-12-11"), buy("Rice", "2026-11-20"), buy("Rice", "2026-12-02")];
    const usual = usualNow(p, "friday", at(THU, "19:30"));
    expect(usual.map((u) => u.name)).toEqual(["Rice", "Bread"]);
    expect(missingFrom(usual, ["2 breads"]).map((u) => u.name)).toEqual(["Rice"]);
  });
});

describe("noticing a shop", () => {
  const five = (day: string, from: string, stepMin = 10, names = ["a1", "b1", "c1", "d1", "e1"]) =>
    names.map((name, i) => ({ name: `item ${name}`, at: at(day, from) + i * stepMin * 60_000 }));

  it("is five different items within two hours, from Thursday to Sunday", () => {
    for (const day of [THU, FRI, "2026-12-19", "2026-12-20"]) expect(shopHappened(five(day, "18:00"), WEEK)).toBe(at(day, "18:40"));
    expect(shopHappened(five(FRI, "18:00").slice(0, 4), WEEK)).toBeNull();
    expect(shopHappened(five(FRI, "12:00", 60), WEEK)).toBeNull(); // spread over four hours
    expect(shopHappened(five(FRI, "18:00", 5, ["a1", "a1", "a1", "a1", "a1"]), WEEK)).toBeNull(); // one item
  });

  it("is not a midweek top-up, nor last week's", () => {
    expect(shopHappened(five("2026-12-16", "22:00"), WEEK)).toBeNull();
    expect(shopHappened(five("2026-12-11", "18:00"), WEEK)).toBeNull();
  });

  it("resets for the following week, and rolls over on Monday without one", () => {
    expect(weekOf("2026-12-20")).toBe(WEEK);
    expect(comingWeek(five(FRI, "18:00"), at(FRI, "20:00"))).toBe("2026-12-21");
    expect(comingWeek([], at("2026-12-20", "23:59"))).toBe(WEEK);
    expect(comingWeek([], at("2026-12-21", "00:01"))).toBe("2026-12-21");
  });
});

describe("when the reminders go", () => {
  const kind = (now: number, st = state(), s = S) => reminderDue(now, s, st)?.kind ?? null;

  it("is Thursday 7:30 pm and Friday 3 pm in Auckland, summer and winter", () => {
    expect(new Date(at(THU, "19:30")).toISOString()).toBe("2026-12-17T06:30:00.000Z");
    expect(kind(at(THU, "19:29"))).toBeNull();
    expect(kind(at(THU, "19:30"))).toBe("thursday");
    expect(kind(at(FRI, "14:59"))).toBeNull();
    expect(kind(at(FRI, "15:00"))).toBe("friday");
    const winter = Date.parse("2027-07-01T07:30:00.000Z"); // Thursday, NZST
    expect(kind(winter - 60_000)).toBeNull();
    expect(kind(winter)).toBe("thursday");
    expect(kind(at("2026-12-16", "19:30"))).toBeNull(); // Wednesday
  });

  it("catches up for two hours after downtime, the same day only", () => {
    expect(kind(at(THU, "21:29"))).toBe("thursday");
    expect(kind(at(THU, "21:30"))).toBeNull();
    const late = { ...S, "shop.thursdayAt": "23:30", "announce.quietStart": "00:00", "announce.quietEnd": "00:00" };
    expect(kind(at(THU, "23:45"), state(), late)).toBe("thursday");
    expect(kind(at(FRI, "00:15"), state(), late)).toBeNull();
  });

  it("follows changed times, and never sends in quiet hours", () => {
    const s = { ...S, "shop.thursdayAt": "21:00" };
    expect(kind(at(THU, "20:59"), state(), s)).toBeNull();
    expect(kind(at(THU, "21:59"), state(), s)).toBe("thursday");
    expect(kind(at(THU, "22:00"), state(), s)).toBeNull();
  });

  it("sends Thursday's with an empty list, Friday's only when there is something left, and neither after the shop", () => {
    const nothing = state({ open: 0, missing: 0 });
    expect(kind(at(THU, "19:30"), nothing)).toBe("thursday");
    expect(kind(at(FRI, "15:00"), nothing)).toBeNull();
    expect(kind(at(FRI, "15:00"), state({ open: 0, missing: 1 }))).toBe("friday");
    expect(kind(at(FRI, "15:00"), state({ shopped: true }))).toBeNull();
    expect(kind(at(THU, "19:30"), state({ shopped: true }))).toBeNull();
  });

  it("says how many, and leaves the usual items out when none is missing", () => {
    expect(reminderMessage("thursday", "friday", 12, 3)).toEqual({ title: "Shopping tomorrow", body: "12 items on the list, 3 usual items missing" });
    expect(reminderMessage("thursday", "friday", 1, 1).body).toBe("1 item on the list, 1 usual item missing");
    expect(reminderMessage("thursday", "friday", 5, 0).body).toBe("5 items on the list");
    expect(reminderMessage("thursday", "friday", 0, 0).body).toBe("The list is empty");
    expect(reminderMessage("thursday", "saturday", 5, 0).title).toBe("Shopping on Saturday");
    // Friday's reads the same whichever day the shop is.
    expect(reminderMessage("friday", "friday", 8, 2)).toEqual(reminderMessage("friday", "saturday", 8, 2));
    expect(reminderMessage("friday", "friday", 8, 2)).toEqual({ title: "Shop tonight or tomorrow", body: "8 on the list, 2 usual missing" });
    expect(countsText(0, 2)).toBe("The list is empty, 2 usual items missing");
  });

  it("tells Settings which is next", () => {
    const next = (now: number, shopped = false, sent: string[] = [], s = S) => {
      const n = nextReminder(now, s, shopped, sent);
      return n && `${n.kind} ${whenText(n.at)}`;
    };
    expect(next(at("2026-12-16", "12:00"))).toBe("thursday Thu 17 Dec, 7:30 pm");
    expect(next(at(THU, "19:31"), false, [`thursday|${THU}`])).toBe("friday Fri 18 Dec, 3:00 pm");
    expect(next(at(FRI, "20:00"), true)).toBe("thursday Thu 24 Dec, 7:30 pm");
    expect(next(at("2026-12-20", "12:00"))).toBe("thursday Thu 24 Dec, 7:30 pm");
    expect(next(at("2026-12-16", "12:00"), false, [], { ...S, "shop.thursdayAt": "23:00" })).toBe("friday Fri 18 Dec, 3:00 pm");
  });

  it("shows on the kitchen screen from Thursday's reminder until the shop", () => {
    const p = (now: number, st = state()) => kitchenPrompt(now, S, st);
    expect(p(at(THU, "19:29"))).toBeNull();
    expect(p(at(THU, "19:30"))).toBe("Shopping tomorrow");
    expect(p(at(THU, "19:30"), state({ open: 0, missing: 0 }))).toBe("Shopping tomorrow");
    expect(p(at(FRI, "09:00"))).toBe("Shop tonight or tomorrow");
    expect(p(at(FRI, "19:00"), state({ shopped: true }))).toBeNull();
    expect(p(at("2026-12-19", "09:00"))).toBe("Shopping today");
    expect(p(at("2026-12-19", "14:00"))).toBeNull();
  });
});

describe("with the database", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(() => close());

  const vapid: Vapid = { publicKey: "p", privateKey: "k", subject: "mailto:x@example.com" };
  const sent: { to: string; body: { title: string; body: string; url: string }; ttl: number }[] = [];
  const send: Sender = async (sub, payload, _v, ttl) => {
    sent.push({ to: sub.endpoint, body: JSON.parse(payload), ttl });
    return { statusCode: 201 };
  };
  let tag = 0;
  let fam: Awaited<ReturnType<typeof seedHousehold>>;
  const logs = vi.spyOn(console, "log").mockImplementation(() => {});
  beforeEach(async () => {
    await db.delete(shopReminder); // earlier homes' phones are below, so only this home's matter
    fam = await seedHousehold(db, `shop${++tag}`);
    for (const u of [fam.amal, fam.bilal])
      await saveSubscription(db, { userId: u.id, householdId: fam.householdId }, { endpoint: `https://push.example/${u.username}`, keys: { p256dh: "p".repeat(60), auth: "a".repeat(20) } });
    sent.length = 0;
    logs.mockClear();
  });
  const mine = () => sent.filter((s) => s.to.endsWith(`-shop${tag}`));
  const push = (...inputs: MutationInput[]) =>
    pushMutations(db, fam.householdId, fam.amal.id, inputs.map((i) => ({ ...i, mid: randomUUID(), at: 1_000 }) as Mutation));
  const bought = (name: string, ...days: string[]) =>
    db.insert(groceryPurchase).values(days.map((d) => ({ householdId: fam.householdId, itemId: randomUUID(), nameKey: name.toLowerCase(), name, boughtAt: new Date(at(d, "18:00")) })));
  const viewer = () => ({ kind: "user" as const, userId: fam.amal.id, householdId: fam.householdId, members: [] }) as unknown as Parameters<typeof usualFor>[1];
  const device = () => ({ kind: "device" as const, deviceId: randomUUID(), householdId: fam.householdId, members: [] }) as unknown as Parameters<typeof usualFor>[1];

  it("sends both phones the counts, once, however often the timer looks", async () => {
    await push({ type: "grocery.add", itemId: randomUUID(), name: "Bread 700g" }, { type: "grocery.add", itemId: randomUUID(), name: "Tea" });
    await bought("Bread", "2026-12-04", "2026-12-11");
    await bought("Almond milk", "2026-12-04", "2026-12-11");
    await sendDueReminders(db, at(THU, "19:29"), { vapid, send });
    expect(mine()).toEqual([]);
    await Promise.all([1, 2, 3].map(() => sendDueReminders(db, at(THU, "19:30"), { vapid, send })));
    await sendDueReminders(db, at(THU, "19:31"), { vapid, send });
    expect(mine()).toHaveLength(2);
    expect(mine()[0].body).toMatchObject({ title: "Shopping tomorrow", body: "2 items on the list, 1 usual item missing", url: "/?tab=groceries" });
    expect(mine()[0].ttl).toBe(2 * 60 * 60);
    expect(JSON.stringify(logs.mock.calls)).not.toMatch(/bread|milk|tea/i);
  });

  it("catches up after downtime, then sends Friday's the next day", async () => {
    await push({ type: "grocery.add", itemId: randomUUID(), name: "Tea" });
    await sendDueReminders(db, at(THU, "20:50"), { vapid, send });
    await sendDueReminders(db, at(FRI, "15:00"), { vapid, send });
    expect(mine().map((s) => s.body.title).sort()).toEqual(["Shop tonight or tomorrow", "Shop tonight or tomorrow", "Shopping tomorrow", "Shopping tomorrow"]);
  });

  it("leaves out an adult who turned them off", async () => {
    await setPushShopping(db, { userId: fam.bilal.id, householdId: fam.householdId }, false);
    await sendDueReminders(db, at(THU, "19:30"), { vapid, send });
    expect(mine().map((s) => s.to)).toEqual([`https://push.example/amal-shop${tag}`]);
    expect(mine()[0].body.body).toBe("The list is empty");
  });

  it("tries again next minute if the push service refused every phone", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const down: Sender = async () => Promise.reject(Object.assign(new Error("down"), { statusCode: 503 }));
    await sendDueReminders(db, at(THU, "19:30"), { vapid, send: down });
    await sendDueReminders(db, at(THU, "19:31"), { vapid, send });
    expect(mine()).toHaveLength(2);
    errors.mockRestore();
  });

  it("sends Friday's only if the shop hasn't happened", async () => {
    await push({ type: "grocery.add", itemId: randomUUID(), name: "Tea" });
    for (const n of ["One", "Two", "Three", "Four", "Five"]) await bought(`${n} thing`, THU);
    await sendDueReminders(db, at(FRI, "15:00"), { vapid, send });
    expect(mine()).toEqual([]);
  });

  it("hides an item this week or for good, for everyone, and can bring it back", async () => {
    await bought("Almond milk", "2026-12-04", "2026-12-11");
    const usual = async (now: number) => (await usualFor(db, viewer(), now)).usual.map((u) => u.name);
    const now = at(THU, "12:00");
    expect(await usual(now)).toEqual(["Almond milk"]);
    await choose(db, fam.householdId, "skip", "almond milks", now);
    expect(await usual(now)).toEqual([]);
    expect(await usual(at("2026-12-22", "12:00"))).toEqual(["Almond milk"]);
    await choose(db, fam.householdId, "stop", "Almond milk", now);
    expect(await usual(at("2026-12-22", "12:00"))).toEqual([]);
    expect((await usualFor(db, viewer(), now)).stopped.map((s) => s.name)).toEqual(["Almond milk"]);
    await choose(db, fam.householdId, "resume", "Almond milk", now);
    expect(await usual(now)).toEqual(["Almond milk"]);
  });

  it("never shows one household another's, and tells the kitchen screen nothing about reminders", async () => {
    await bought("Almond milk", "2026-12-04", "2026-12-11");
    const other = await seedHousehold(db, `other${tag}`);
    const theirs = await usualFor(db, { ...viewer(), householdId: other.householdId, userId: other.amal.id } as never, at(THU, "12:00"));
    expect(theirs.usual).toEqual([]);
    const kitchen = await usualFor(db, device(), at(THU, "12:00"));
    expect(kitchen.usual).toHaveLength(1);
    expect(kitchen.reminders).toBeUndefined();
  });

  it("a test goes only to the adult who asked, and doesn't use up the real one", async () => {
    expect(await sendTestReminder(db, { userId: fam.amal.id, householdId: fam.householdId }, at(THU, "12:00"), { vapid, send })).toBe(1);
    expect(mine()[0].body.title).toBe("Test: Shopping tomorrow");
    expect(await db.select().from(shopReminder).where(eq(shopReminder.householdId, fam.householdId))).toEqual([]);
  });

  it("weeks are Monday to Sunday", () => expect(addDaysToDate(weekOf(THU), 3)).toBe(THU));
});
