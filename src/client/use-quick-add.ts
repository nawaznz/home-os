"use client";

import { useState } from "react";
import { newId } from "./ids";
import { amountText, planGrocery } from "./add-grocery";
import { dueLabel } from "./lists";
import { useSync } from "./sync/react";
import { isPlainItem, splitQuantity } from "@/shared/quick-add";
import type { MutationInput } from "@/shared/sync/mutations";

/** What a sorted sentence turned into, for the summary panel. Everything in it is already added. */
export type QuickAddSummary = {
  text: string;
  groceries: { name: string; quantity: string | null }[];
  /** Grocery items that were already on the list, so nothing changed. */
  alreadyOnList: string[];
  /** Grocery items already on the list whose amount was changed to the one given. */
  amounts: { name: string; quantity: string; was: string | null }[];
  tasks: { title: string; owner: string; dueOn: string | null; dueAt: string | null; private: boolean }[];
  /** Events wait as suggestions until someone adds them from the Calendar tab. */
  events: { suggestionId: string; title: string; startsAt: string; allDay: boolean; location: string | null }[];
};

export type QuickAddOutcome = { message: string; undo?: () => void; error?: boolean; summary?: QuickAddSummary };

type ParseResult = {
  groceries: { name: string; quantity: string | null; note: string | null }[];
  tasks: { title: string; owner: string; dueOn: string | null; dueAt?: string | null }[];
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
 * one undo. Events wait as suggestions until someone adds them from the Calendar tab.
 *
 * With `privateTasks`, every task this add makes is private from its first
 * write (never shared, even briefly) and belongs to the person adding it.
 * Groceries and events from the same sentence stay shared.
 */
export function useQuickAdd(target: "groceries" | "tasks", taskOwner: string) {
  const { engine, view, viewer } = useSync();
  const me = viewer?.kind === "user" ? viewer.userId : null;
  const [busy, setBusy] = useState(false);

  const run = (inputs: MutationInput[], inverse: MutationInput[]) => {
    inputs.forEach((m) => engine?.mutate(m));
    return () => inverse.forEach((m) => engine?.mutate(m));
  };

  function addGrocery(name: string, quantity: string | null, note: string | null, done: MutationInput[], undo: MutationInput[]) {
    const plan = planGrocery(view, { name, quantity, note });
    done.push(...plan.done);
    undo.push(...plan.undo);
    return plan.result;
  }

  async function submit(text: string, options: { privateTasks?: boolean } = {}): Promise<QuickAddOutcome | null> {
    const trimmed = text.trim();
    if (!trimmed || !engine) return null;
    const isPrivate = options.privateTasks === true && me !== null;
    const taskFields = (owner: string) => (isPrivate ? { owner: me!, private: true } : { owner });

    if (isPlainItem(trimmed)) {
      const done: MutationInput[] = [];
      const undo: MutationInput[] = [];
      if (target === "tasks") {
        const taskId = newId();
        done.push({ type: "task.add", taskId, title: capitalise(trimmed), ...taskFields(taskOwner) });
        undo.push({ type: "task.delete", taskId });
      } else {
        const { name, quantity } = splitQuantity(trimmed);
        const result = addGrocery(capitalise(name), quantity, null, done, undo);
        if (result.kind === "already") return { message: `${result.name} is already on the list` };
        if (result.kind === "amount") {
          return { message: `${result.name} is already on the list: ${amountText(result)}`, undo: run(done, undo) };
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
      const summary: QuickAddSummary = { text: trimmed, groceries: [], alreadyOnList: [], amounts: [], tasks: [], events: [] };
      for (const g of parsed.groceries) {
        const result = addGrocery(g.name, g.quantity, g.note, done, undo);
        if (result.kind === "added") summary.groceries.push({ name: g.name, quantity: g.quantity });
        else if (result.kind === "amount") summary.amounts.push(result);
        else summary.alreadyOnList.push(result.name);
      }
      for (const t of parsed.tasks) {
        const taskId = newId();
        const fields = taskFields(t.owner);
        const dueAt = t.dueOn ? (t.dueAt ?? null) : null;
        done.push({ type: "task.add", taskId, title: t.title, dueOn: t.dueOn, dueAt, ...fields });
        undo.push({ type: "task.delete", taskId });
        summary.tasks.push({ title: t.title, owner: fields.owner, dueOn: t.dueOn, dueAt, private: isPrivate });
      }
      for (const e of parsed.events) {
        const suggestionId = newId();
        done.push({ type: "suggestion.add", suggestionId, source: "quick_add", kind: "event", payload: e });
        undo.push({ type: "suggestion.delete", suggestionId });
        summary.events.push({
          suggestionId,
          title: e.title,
          startsAt: e.startsAt,
          allDay: e.allDay,
          location: e.location,
        });
      }
      if (done.length === 0) {
        return summary.alreadyOnList.length
          ? { message: `Already on the list: ${summary.alreadyOnList.join(", ")}` }
          : { message: "Nothing to add found in that.", error: true };
      }
      const parts = [
        summary.groceries.length ? plural(summary.groceries.length, "grocery item") : null,
        summary.tasks.length ? plural(summary.tasks.length, isPrivate ? "private task" : "task") + tasksDue(summary.tasks) : null,
        summary.events.length ? `${plural(summary.events.length, "event")} to review` : null,
      ].filter(Boolean);
      const changed = summary.amounts.map((a) => `${a.name}: ${amountText(a)}`).join(", ");
      const message = [parts.length ? `Added ${parts.join(", ")}` : null, changed || null].filter(Boolean).join(". ");
      return { message, undo: run(done, undo), summary };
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

/** For one dated task, when it is due, so a misread day or time is seen while Undo is still there. */
function tasksDue(tasks: QuickAddSummary["tasks"]): string {
  if (tasks.length !== 1 || !tasks[0].dueOn) return "";
  const label = dueLabel(tasks[0].dueOn, tasks[0].dueAt).text.replace(/^Overdue · /, "").replace(/^Due today$/, "Today");
  return ` due ${label.replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase())}`;
}
