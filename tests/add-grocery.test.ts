/** Adding a grocery that is already on the list: never doubled, and an amount given with it is kept. Made-up data. */
import { describe, expect, it } from "vitest";
import { amountText, planGrocery } from "@/client/add-grocery";
import { splitQuantity } from "@/shared/quick-add";
import { applyAll } from "@/shared/sync/apply";
import type { Mutation, MutationInput } from "@/shared/sync/mutations";
import { emptyState, type SyncState } from "@/shared/sync/types";

let n = 0;
const apply = (s: SyncState, inputs: MutationInput[]) =>
  applyAll(s, inputs.map((i) => ({ ...i, mid: `m${++n}`, at: ++n }) as Mutation), { actorId: "a", now: 1_000 });
const list = (name: string, quantity: string | null = null, checked = false) =>
  apply(emptyState(), [
    { type: "grocery.add", itemId: "g1", name, quantity },
    ...(checked ? [{ type: "grocery.check", itemId: "g1", checked } as const] : []),
  ]);
const add = (s: SyncState, text: string) => {
  const plan = planGrocery(s, { ...splitQuantity(text), note: null });
  const after = apply(s, plan.done);
  const items = (x: SyncState) => Object.values(x.groceries).filter((g) => !g.deletedAt).map((g) => [g.name, g.quantity, g.checked]);
  return { result: plan.result, after: items(after), undone: items(apply(after, plan.undo)) };
};

describe("adding an item already on the list", () => {
  it("sets the amount where there was none, and undoes it", () => {
    const r = add(list("Almond milk"), "Almond milk 1L");
    expect(r.result).toEqual({ kind: "amount", name: "Almond milk", quantity: "1L", was: null });
    expect(r.after).toEqual([["Almond milk", "1L", false]]);
    expect(r.undone).toEqual([["Almond milk", null, false]]);
    expect(amountText({ quantity: "1L", was: null })).toBe("amount set to 1L");
  });

  it("replaces an older amount and says from what", () => {
    const r = add(list("Milk", "1L"), "2 x milk");
    expect(r.after).toEqual([["Milk", "2x", false]]);
    expect(r.undone).toEqual([["Milk", "1L", false]]);
    expect(r.result.kind === "amount" && amountText(r.result)).toBe("amount changed from 1L to 2x");
  });

  it("moves an amount out of the name, so there are never two", () => {
    const r = add(list("Milk 2L"), "milk 1L");
    expect(r.result).toEqual({ kind: "amount", name: "Milk", quantity: "1L", was: "2L" });
    expect(r.after).toEqual([["Milk", "1L", false]]);
    expect(r.undone).toEqual([["Milk 2L", null, false]]);
  });

  it("finds an amount the sorting left in the name", () => {
    const plan = planGrocery(list("Milk"), { name: "Milk 1L", quantity: null, note: null });
    expect(plan.result).toMatchObject({ kind: "amount", quantity: "1L" });
  });

  it("changes nothing without an amount, or with the same one written differently", () => {
    for (const [s, text] of [[list("Milk", "2L"), "milk"], [list("Milk", "2L"), "milk 2 l"], [list("Eggs", "x2"), "2 eggs"]] as const)
      expect(add(s, text)).toMatchObject({ result: { kind: "already" }, after: add(s, text).undone });
  });

  it("puts one in the trolley back on the list with the new amount, and undoes both", () => {
    const r = add(list("Milk", "1L", true), "milk 2L");
    expect(r.result).toEqual({ kind: "added" });
    expect(r.after).toEqual([["Milk", "2L", false]]);
    expect(r.undone).toEqual([["Milk", "1L", true]]);
  });

  it("still adds something different", () => {
    expect(add(list("Almond milk"), "2 x milk").after).toHaveLength(2);
  });
});
