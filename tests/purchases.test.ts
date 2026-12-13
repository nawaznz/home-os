import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import type { Db } from "@/server/db/client";
import { groceryPurchase } from "@/server/db/schema";
import { pullChanges } from "@/server/sync/pull";
import { PURCHASE_UNDO_MS, pushMutations } from "@/server/sync/push";
import { SHARED } from "@/server/sync/visibility";
import { freshDb, seedHousehold } from "./setup/db";

/** Purchase history: one row per tick, taken back by an untick within a few minutes. */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());

type Home = Awaited<ReturnType<typeof seedHousehold>>;
let tag = 0;
const newHome = () => seedHousehold(db, `b${++tag}`);

const START = Date.now() - 60 * 60_000;
const at = (minutes: number) => START + minutes * 60_000;

function push(home: Home, actor: string | null, ...steps: [number, MutationInput][]) {
  const mutations = steps.map(([t, input]) => ({ ...input, mid: randomUUID(), at: t }) as Mutation);
  return pushMutations(db, home.householdId, actor, mutations);
}

async function addItem(home: Home, name: string) {
  const itemId = randomUUID();
  await push(home, home.amal.id, [at(0), { type: "grocery.add", itemId, name }]);
  return itemId;
}

const tick = (itemId: string, checked = true): MutationInput => ({ type: "grocery.check", itemId, checked });

const purchases = (home: Home) =>
  db
    .select()
    .from(groceryPurchase)
    .where(eq(groceryPurchase.householdId, home.householdId))
    .orderBy(asc(groceryPurchase.boughtAt));

describe("purchase history", () => {
  it("records the tidied name, who ticked it and when", async () => {
    const home = await newHome();
    const itemId = await addItem(home, "  Oat   Milk ");
    await push(home, home.bilal.id, [at(1), tick(itemId)]);
    const rows = await purchases(home);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      itemId,
      name: "Oat Milk",
      nameKey: "oat milk",
      boughtBy: home.bilal.id,
      boughtAt: new Date(at(1)),
    });
  });

  it("an untick within a few minutes takes the purchase back; a later one does not", async () => {
    const home = await newHome();
    const quick = await addItem(home, "Rice");
    await push(home, home.amal.id, [at(1), tick(quick)]);
    await push(home, home.amal.id, [at(1) + PURCHASE_UNDO_MS - 1000, tick(quick, false)]);
    expect(await purchases(home)).toHaveLength(0);

    const slow = await addItem(home, "Bread");
    await push(home, home.amal.id, [at(2), tick(slow)]);
    await push(home, home.amal.id, [at(2) + PURCHASE_UNDO_MS + 60_000, tick(slow, false)]);
    expect((await purchases(home)).map((p) => p.name)).toEqual(["Bread"]);
  });

  it("each real tick is one purchase: tick, untick, tick again leaves one; buying it again next week adds one", async () => {
    const home = await newHome();
    const itemId = await addItem(home, "Eggs");
    await push(home, home.amal.id, [at(1), tick(itemId)], [at(2), tick(itemId, false)], [at(3), tick(itemId)]);
    expect(await purchases(home)).toHaveLength(1);
    // A week later it is back on the list (unticked) and bought again.
    await push(home, home.amal.id, [at(7 * 24 * 60), tick(itemId, false)]);
    await push(home, home.bilal.id, [at(7 * 24 * 60 + 30), tick(itemId)]);
    const rows = await purchases(home);
    expect(rows.map((r) => r.boughtBy)).toEqual([home.amal.id, home.bilal.id]);
  });

  it("nothing is recorded when nothing was ticked off", async () => {
    const home = await newHome();
    const itemId = await addItem(home, "Tea");
    await push(home, home.amal.id, [at(5), tick(itemId)]);
    // Already ticked; a stale tick from another phone; a resent batch; clearing ticked items; deleting.
    await push(home, home.bilal.id, [at(6), tick(itemId)]);
    await push(home, home.bilal.id, [at(4), tick(itemId)]);
    const mid = randomUUID();
    const resend = [{ type: "grocery.check", itemId, checked: false, mid, at: at(5) + 1000 } as Mutation];
    await pushMutations(db, home.householdId, home.amal.id, resend);
    await push(home, home.amal.id, [at(7), tick(itemId)]);
    await pushMutations(db, home.householdId, home.amal.id, resend);
    await push(home, home.amal.id, [at(8), { type: "grocery.clearChecked", itemIds: [itemId] }]);
    await push(home, home.amal.id, [at(9), { type: "grocery.delete", itemId }]);
    expect(await purchases(home)).toHaveLength(1);
  });

  it("ticks from the kitchen screen are recorded without a person", async () => {
    const home = await newHome();
    const itemId = await addItem(home, "Butter");
    await push(home, null, [at(1), tick(itemId)]);
    expect((await purchases(home))[0].boughtBy).toBeNull();
  });

  it("is kept on the server: nothing about it is sent to devices", async () => {
    const home = await newHome();
    const itemId = await addItem(home, "Dates");
    const before = await pullChanges(db, home.householdId, 0, SHARED);
    await push(home, home.amal.id, [at(1), tick(itemId)]);
    const after = await pullChanges(db, home.householdId, 0, SHARED);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(JSON.stringify(after)).not.toContain("bought");
  });

  it("one household's ticks never touch another's history", async () => {
    const a = await newHome();
    const b = await newHome();
    const itemId = await addItem(a, "Honey");
    await push(a, a.amal.id, [at(1), tick(itemId)]);
    // The other household sends an untick for an id that is not theirs.
    await push(b, b.amal.id, [at(2), tick(itemId, false)]);
    expect(await purchases(a)).toHaveLength(1);
    expect(await purchases(b)).toHaveLength(0);
  });
});
