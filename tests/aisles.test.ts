/**
 * Grocery aisles: common items are placed as they are saved, the rest are
 * sorted in the background by the model (sent only the names), every answer is
 * remembered so a repeat never asks again, a person's choice always wins, and
 * turning grouping off stops all of it.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { MODEL_PAUSE_MS, resetAislePauses, sortUnsorted, type AskModel } from "@/server/aisles";
import type { Db } from "@/server/db/client";
import { groceryAisle } from "@/server/db/schema";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { SHARED } from "@/server/sync/visibility";
import { groupByAisle, guessAisle } from "@/shared/aisles";
import { DEFAULT_SETTINGS } from "@/shared/settings";
import { mutationSchema } from "@/shared/sync/mutations";
import type { Grocery } from "@/shared/sync/types";
import { freshDb, seedHousehold } from "./setup/db";

describe("common items", () => {
  it("are placed by name, plural or not, with quantities and brands around them", () => {
    expect(guessAisle("Bananas")).toBe("produce");
    expect(guessAisle("Tomatoes")).toBe("produce");
    expect(guessAisle("2L blue top milk")).toBe("dairy");
    expect(guessAisle("Frozen peas")).toBe("frozen");
    expect(guessAisle("Peas")).toBe("produce");
    expect(guessAisle("Chocolate milk")).toBe("dairy");
    expect(guessAisle("Milk chocolate")).toBe("snacks");
    expect(guessAisle("Toilet paper")).toBe("household");
    expect(guessAisle("Halal chicken thighs")).toBe("meat");
    expect(guessAisle("Medjool dates")).toBe("produce");
  });

  it("leave anything else to the model", () => {
    expect(guessAisle("Sumac")).toBeNull();
    expect(guessAisle("Za'atar")).toBeNull();
  });
});

describe("the grouped list", () => {
  const g = (name: string, category: string | null) => ({ id: name, name, category }) as Grocery;
  it("puts items not sorted yet first, then aisles in walking order", () => {
    const groups = groupByAisle([g("Soap", "health"), g("Sumac", null), g("Milk", "dairy"), g("Apples", "produce"), g("Odd", "nonsense")]);
    expect(groups.map((x) => [x.aisle, x.items.map((i) => i.name)])).toEqual([
      [null, ["Sumac", "Odd"]],
      ["produce", ["Apples"]],
      ["dairy", ["Milk"]],
      ["health", ["Soap"]],
    ]);
  });

  it("lets a person set an aisle, but only a real one", () => {
    const base = { mid: randomUUID(), at: 1, type: "grocery.update", itemId: randomUUID() };
    expect(mutationSchema.safeParse({ ...base, patch: { category: "dairy" } }).success).toBe(true);
    expect(mutationSchema.safeParse({ ...base, patch: { category: "spaceship" } }).success).toBe(false);
  });

  it("is on by default", () => {
    expect(DEFAULT_SETTINGS["groceries.aisles"]).toBe(true);
  });
});

describe("sorting in the background", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(() => close());
  beforeEach(() => resetAislePauses());

  const add = (name: string) => ({ type: "grocery.add" as const, mid: randomUUID(), at: Date.now(), itemId: randomUUID(), name });
  const items = async (householdId: string) =>
    Object.fromEntries((await pullChanges(db, householdId, 0, SHARED)).groceries.map((g) => [g.name, g.category]));
  /** A pretend model that records what it was sent. */
  function fakeModel(answers: Record<string, string>) {
    const calls: string[][] = [];
    const ask: AskModel = async (names) => {
      calls.push(names);
      return Object.fromEntries(names.map((n) => [n, answers[n] ?? "other"])) as Awaited<ReturnType<AskModel>>;
    };
    return { calls, ask };
  }

  it("places common items as they are saved, and sorts the rest with one call that sends only the names", async () => {
    const fam = await seedHousehold(db, "aisles-1");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Milk"), add("Bananas"), add("Sumac"), add("Rose syrup")]);
    expect(await items(fam.householdId)).toEqual({ Milk: "dairy", Bananas: "produce", Sumac: null, "Rose syrup": null });

    const model = fakeModel({ Sumac: "pantry", "Rose syrup": "pantry" });
    const before = (await pullChanges(db, fam.householdId, 0, SHARED)).version;
    expect(await sortUnsorted(db, fam.householdId, { ask: model.ask })).toEqual({ sorted: 2, asked: 2 });
    expect(model.calls).toEqual([["Sumac", "Rose syrup"]]);
    expect(await items(fam.householdId)).toMatchObject({ Sumac: "pantry", "Rose syrup": "pantry" });
    // Devices see it as a new change.
    const since = await pullChanges(db, fam.householdId, before, SHARED);
    expect(since.groceries.map((g) => g.name).sort()).toEqual(["Rose syrup", "Sumac"]);
  });

  it("remembers the model's answer, so a repeat is placed on save and the model isn't asked again", async () => {
    const fam = await seedHousehold(db, "aisles-2");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Sumac")]);
    const model = fakeModel({ Sumac: "pantry" });
    await sortUnsorted(db, fam.householdId, { ask: model.ask });
    // Bought, cleared, added again next week (different spacing and case).
    await pushMutations(db, fam.householdId, fam.bilal.id, [add("  sumac ")]);
    const list = (await pullChanges(db, fam.householdId, 0, SHARED)).groceries.filter((g) => g.name.trim().toLowerCase() === "sumac");
    expect(list.map((g) => g.category)).toEqual(["pantry", "pantry"]);
    expect(await sortUnsorted(db, fam.householdId, { ask: model.ask })).toEqual({ sorted: 0, asked: 0 });
    expect(model.calls).toHaveLength(1);
  });

  it("keeps a person's choice and never lets the model replace it", async () => {
    const fam = await seedHousehold(db, "aisles-3");
    const first = add("Sumac");
    await pushMutations(db, fam.householdId, fam.amal.id, [first]);
    await pushMutations(db, fam.householdId, fam.amal.id, [
      { type: "grocery.update", mid: randomUUID(), at: Date.now(), itemId: first.itemId, patch: { category: "deli" } },
    ]);
    const [mem] = await db
      .select()
      .from(groceryAisle)
      .where(and(eq(groceryAisle.householdId, fam.householdId), eq(groceryAisle.nameKey, "sumac")));
    expect(mem).toMatchObject({ aisle: "deli", source: "person" });

    // Even common items follow the person: they keep halloumi with the deli things.
    const h = add("Halloumi");
    await pushMutations(db, fam.householdId, fam.amal.id, [h]);
    await pushMutations(db, fam.householdId, fam.amal.id, [
      { type: "grocery.update", mid: randomUUID(), at: Date.now(), itemId: h.itemId, patch: { category: "deli" } },
    ]);
    await pushMutations(db, fam.householdId, fam.bilal.id, [add("Sumac"), add("Halloumi")]);
    const list = (await pullChanges(db, fam.householdId, 0, SHARED)).groceries;
    expect(list.map((g) => g.category)).toEqual(["deli", "deli", "deli", "deli"]);
  });

  it("does nothing at all when grouping is off", async () => {
    const fam = await seedHousehold(db, "aisles-4");
    await pushMutations(db, fam.householdId, fam.amal.id, [
      { type: "settings.update", mid: randomUUID(), at: Date.now(), patch: { "groceries.aisles": false } },
    ]);
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Milk"), add("Sumac")]);
    expect(await items(fam.householdId)).toEqual({ Milk: null, Sumac: null });
    const model = fakeModel({});
    expect(await sortUnsorted(db, fam.householdId, { ask: model.ask })).toEqual({ sorted: 0, asked: 0 });
    expect(model.calls).toEqual([]);
  });

  it("after the model fails, leaves items unsorted and waits before asking again", async () => {
    const fam = await seedHousehold(db, "aisles-5");
    await pushMutations(db, fam.householdId, fam.amal.id, [add("Sumac")]);
    let calls = 0;
    const broken: AskModel = async () => {
      calls++;
      throw new Error("down");
    };
    const now = Date.now();
    expect(await sortUnsorted(db, fam.householdId, { ask: broken, now })).toEqual({ sorted: 0, asked: 0 });
    await sortUnsorted(db, fam.householdId, { ask: broken, now: now + MODEL_PAUSE_MS - 1 });
    expect(calls).toBe(1);
    expect(await items(fam.householdId)).toEqual({ Sumac: null });
    const model = fakeModel({ Sumac: "pantry" });
    expect(await sortUnsorted(db, fam.householdId, { ask: model.ask, now: now + MODEL_PAUSE_MS })).toEqual({ sorted: 1, asked: 1 });
  });

  it("leaves ticked and deleted items alone", async () => {
    const fam = await seedHousehold(db, "aisles-6");
    const a = add("Sumac");
    const b = add("Rose syrup");
    await pushMutations(db, fam.householdId, fam.amal.id, [a, b]);
    await pushMutations(db, fam.householdId, fam.amal.id, [
      { type: "grocery.check", mid: randomUUID(), at: Date.now(), itemId: a.itemId, checked: true },
      { type: "grocery.delete", mid: randomUUID(), at: Date.now(), itemId: b.itemId },
    ]);
    const model = fakeModel({});
    expect(await sortUnsorted(db, fam.householdId, { ask: model.ask })).toEqual({ sorted: 0, asked: 0 });
    expect(model.calls).toEqual([]);
  });
});
