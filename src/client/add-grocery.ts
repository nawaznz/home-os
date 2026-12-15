import { splitQuantity } from "@/shared/quick-add";
import type { MutationInput } from "@/shared/sync/mutations";
import type { SyncState } from "@/shared/sync/types";
import { newId } from "./ids";
import { findOnList } from "./lists";

export type GroceryAdd =
  | { kind: "added" }
  /** On the list with nothing new to say about it. */
  | { kind: "already"; name: string }
  /** On the list, and its amount changed to the one just given. */
  | { kind: "amount"; name: string; quantity: string; was: string | null };

/** "1L" is "1 l", and "2", "x2" and "2x" are one amount. */
const sameAmount = (a: string | null, b: string) => {
  const plain = (s: string) => s.toLowerCase().replace(/\s+/g, "").replace(/^x(\d+)$|^(\d+)x$/, "$1$2");
  return a !== null && plain(a) === plain(b);
};

/**
 * Works out what adding a grocery does, as changes and how to undo them. An
 * item that matches one on the list (near-duplicates included) is never
 * doubled: one in the trolley goes back on the list, and an amount given with
 * it replaces the old one, wherever the old one was written.
 */
export function planGrocery(
  view: SyncState,
  item: { name: string; quantity: string | null; note: string | null },
): { result: GroceryAdd; done: MutationInput[]; undo: MutationInput[] } {
  const existing = findOnList(view, item.name);
  if (!existing) {
    const itemId = newId();
    return { result: { kind: "added" }, done: [{ type: "grocery.add", itemId, ...item }], undo: [{ type: "grocery.delete", itemId }] };
  }
  const done: MutationInput[] = [];
  const undo: MutationInput[] = [];
  // The amount may still be in the name, in what was typed or on the list ("Milk 2L").
  const quantity = item.quantity ?? splitQuantity(item.name).quantity;
  const listed = existing.quantity ? { name: existing.name, quantity: existing.quantity } : splitQuantity(existing.name);
  const changed = quantity !== null && !sameAmount(listed.quantity, quantity);
  if (existing.checked) {
    done.push({ type: "grocery.check", itemId: existing.id, checked: false });
    undo.push({ type: "grocery.check", itemId: existing.id, checked: true });
  }
  if (changed) {
    const renamed = listed.name !== existing.name;
    done.push({ type: "grocery.update", itemId: existing.id, patch: { quantity, ...(renamed ? { name: listed.name } : {}) } });
    undo.push({ type: "grocery.update", itemId: existing.id, patch: { quantity: existing.quantity, ...(renamed ? { name: existing.name } : {}) } });
  }
  const result: GroceryAdd = existing.checked
    ? { kind: "added" }
    : changed
      ? { kind: "amount", name: listed.name, quantity, was: listed.quantity }
      : { kind: "already", name: existing.name };
  return { result, done, undo };
}

/** "amount changed from 1L to 2L", or "amount set to 2L" where there was none. */
export const amountText = (a: { quantity: string; was: string | null }) =>
  a.was ? `amount changed from ${a.was} to ${a.quantity}` : `amount set to ${a.quantity}`;
