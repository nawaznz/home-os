"use client";

import { useState } from "react";
import { newId } from "./ids";
import { findOnList } from "./lists";
import { useSync } from "./sync/react";
import { isPlainItem, splitQuantity } from "@/shared/quick-add";
import type { MutationInput } from "@/shared/sync/mutations";

export type QuickAddOutcome = { message: string; undo?: () => void; error?: boolean };

type ParseResult = {
  groceries: { name: string; quantity: string | null; note: string | null }[];
  tasks: { title: string; owner: string; dueOn: string | null }[];
  events: {
    title: string;
    startsAt: string;
    endsAt: string;
    allDay: boolean;
    location: string | null;
    sourceText: string | null;
  }[];
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The one text box. A single plain item is added at once, with no model call:
 * to groceries, or to tasks when the tasks list is open. Anything longer is
 * sorted by the model into groceries, tasks and events, all added together with
 * one undo. Events wait as suggestions until the calendar is connected.
 */
export function useQuickAdd(target: "groceries" | "tasks", taskOwner: string) {
  const { engine, view } = useSync();
  const [busy, setBusy] = useState(false);

  const run = (inputs: MutationInput[], inverse: MutationInput[]) => {
    inputs.forEach((m) => engine?.mutate(m));
    return () => inverse.forEach((m) => engine?.mutate(m));
  };

  function addGrocery(name: string, quantity: string | null, note: string | null, done: MutationInput[], undo: MutationInput[]) {
    const existing = findOnList(view, name);
    if (existing && !existing.checked) return "already";
    if (existing && existing.checked) {
      done.push({ type: "grocery.check", itemId: existing.id, checked: false });
      undo.push({ type: "grocery.check", itemId: existing.id, checked: true });
      if (quantity && quantity !== existing.quantity) {
        done.push({ type: "grocery.update", itemId: existing.id, patch: { quantity } });
      }
      return "added";
    }
    const itemId = newId();
    done.push({ type: "grocery.add", itemId, name, quantity, note });
    undo.push({ type: "grocery.delete", itemId });
    return "added";
  }

  async function submit(text: string): Promise<QuickAddOutcome | null> {
    const trimmed = text.trim();
    if (!trimmed || !engine) return null;

    if (isPlainItem(trimmed)) {
      const done: MutationInput[] = [];
      const undo: MutationInput[] = [];
      if (target === "tasks") {
        const taskId = newId();
        done.push({ type: "task.add", taskId, title: capitalise(trimmed), owner: taskOwner });
        undo.push({ type: "task.delete", taskId });
      } else {
        const { name, quantity } = splitQuantity(trimmed);
        if (addGrocery(capitalise(name), quantity, null, done, undo) === "already") {
          return { message: `${capitalise(name)} is already on the list` };
        }
      }
      run(done, undo);
      return null;
    }

    if (!engine.status.online && !navigator.onLine) {
      return { message: "Sorting a list needs a signal. Add one item at a time for now.", error: true };
    }
    setBusy(true);
    try {
      const res = await fetch("/api/quick-add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: trimmed }),
      });
      if (res.status === 401) {
        window.location.replace("/login");
        return null;
      }
      if (!res.ok) return { message: "Couldn't sort that just now. Try again, or add items one at a time.", error: true };
      const parsed = (await res.json()) as ParseResult;
      const done: MutationInput[] = [];
      const undo: MutationInput[] = [];
      let groceries = 0;
      for (const g of parsed.groceries) {
        if (addGrocery(g.name, g.quantity, g.note, done, undo) === "added") groceries++;
      }
      for (const t of parsed.tasks) {
        const taskId = newId();
        done.push({ type: "task.add", taskId, title: t.title, owner: t.owner, dueOn: t.dueOn });
        undo.push({ type: "task.delete", taskId });
      }
      for (const e of parsed.events) {
        const suggestionId = newId();
        done.push({ type: "suggestion.add", suggestionId, source: "quick_add", kind: "event", payload: e });
        undo.push({ type: "suggestion.delete", suggestionId });
      }
      if (done.length === 0) return { message: "Nothing to add found in that.", error: true };
      const parts = [
        groceries ? plural(groceries, "grocery item") : null,
        parsed.tasks.length ? plural(parsed.tasks.length, "task") : null,
        parsed.events.length ? `${plural(parsed.events.length, "event")} to review` : null,
      ].filter(Boolean);
      return { message: `Added ${parts.join(", ")}`, undo: run(done, undo) };
    } catch {
      return { message: "Couldn't reach the server. Try again when you have a signal.", error: true };
    } finally {
      setBusy(false);
    }
  }

  return { submit, busy };
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
