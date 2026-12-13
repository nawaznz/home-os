"use client";

import { useState } from "react";
import { dueLabel, ownerLabel, sortedTasks, type TaskView } from "@/client/lists";
import { useSync } from "@/client/sync/react";
import type { Recurrence, Task, Viewer } from "@/shared/sync/types";
import { Sheet } from "./Sheet";
import ui from "./ui.module.css";

const RECURRENCE_LABEL: Record<Recurrence, string> = { daily: "Every day", weekly: "Every week", monthly: "Every month" };

export function TaskRow({ task, onEdit, large }: { task: Task; onEdit?: () => void; large?: boolean }) {
  const { mutate, viewer } = useSync();
  const due = task.dueOn ? dueLabel(task.dueOn) : null;
  const meta = [
    ownerLabel(task.owner, viewer),
    task.recurrence ? RECURRENCE_LABEL[task.recurrence] : null,
  ].filter(Boolean);
  return (
    <li className={ui.row} style={large ? { minHeight: 72 } : undefined}>
      <button
        className={ui.check}
        onClick={() =>
          mutate(
            task.done
              ? { type: "task.reopen", taskId: task.id }
              : { type: "task.complete", taskId: task.id, dueOn: task.dueOn },
          )
        }
        aria-label={task.done ? `Mark ${task.title} not done` : `Mark ${task.title} done`}
        aria-pressed={task.done}
      >
        <span className={task.done ? ui.boxOn : ui.box}>{task.done ? "✓" : ""}</span>
      </button>
      <button className={ui.rowBody} onClick={onEdit} disabled={!onEdit}>
        <span className={task.done ? ui.rowTitleDone : ui.rowTitle} style={large ? { fontSize: "var(--dash-text-md)" } : undefined}>
          {task.title}
        </span>
        <span className={ui.rowMeta}>
          {due && <span className={due.overdue ? ui.overdue : undefined}>{due.text} · </span>}
          {meta.join(" · ")}
        </span>
      </button>
    </li>
  );
}

/** Tasks, mine or everyone's. Tap the circle to complete, the title to edit. */
export function TaskList({ view }: { view: TaskView }) {
  const { view: state, viewer } = useSync();
  const [editing, setEditing] = useState<Task | null>(null);
  const tasks = sortedTasks(state, viewer, view);
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done).slice(0, 20);

  return (
    <>
      {open.length === 0 && <p className={ui.empty}>Nothing to do. Type above to add a task.</p>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {open.map((t) => (
          <TaskRow key={t.id} task={t} onEdit={() => setEditing(t)} />
        ))}
      </ul>
      {done.length > 0 && (
        <>
          <div className={ui.sectionHead}>Done</div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {done.map((t) => (
              <TaskRow key={t.id} task={t} onEdit={() => setEditing(t)} />
            ))}
          </ul>
        </>
      )}
      {editing && <TaskEditSheet task={editing} viewer={viewer} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Owner choices: Mine, the other adult by name, Ours. On the dashboard, both names and Ours. */
export function ownerChoices(viewer: Viewer | null): { value: string; label: string }[] {
  if (!viewer) return [{ value: "both", label: "Ours" }];
  if (viewer.kind === "user") {
    const others = viewer.members.filter((m) => m.id !== viewer.userId);
    return [
      { value: viewer.userId, label: "Mine" },
      ...others.map((m) => ({ value: m.id, label: m.name })),
      { value: "both", label: "Ours" },
    ];
  }
  return [...viewer.members.map((m) => ({ value: m.id, label: m.name })), { value: "both", label: "Ours" }];
}

function TaskEditSheet({ task, viewer, onClose }: { task: Task; viewer: Viewer | null; onClose: () => void }) {
  const { mutate } = useSync();
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note ?? "");
  const [owner, setOwner] = useState(task.owner);
  const [dueOn, setDueOn] = useState(task.dueOn ?? "");
  const [recurrence, setRecurrence] = useState<Recurrence | "">(task.recurrence ?? "");

  function save() {
    const patch: {
      title?: string;
      note?: string | null;
      owner?: string;
      dueOn?: string | null;
      recurrence?: Recurrence | null;
    } = {};
    if (title.trim() && title.trim() !== task.title) patch.title = title.trim();
    if ((note.trim() || null) !== task.note) patch.note = note.trim() || null;
    if (owner !== task.owner) patch.owner = owner;
    if ((dueOn || null) !== task.dueOn) patch.dueOn = dueOn || null;
    if ((recurrence || null) !== task.recurrence) patch.recurrence = recurrence || null;
    if (Object.keys(patch).length) mutate({ type: "task.update", taskId: task.id, patch });
    onClose();
  }

  return (
    <Sheet title="Edit task" onClose={onClose}>
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className={ui.field}>
          Task
          <input className={ui.input} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className={ui.field}>
          Whose
          <div className={ui.segmented} role="radiogroup" aria-label="Whose task">
            {ownerChoices(viewer).map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={owner === c.value}
                className={owner === c.value ? ui.segmentOn : ui.segment}
                onClick={() => setOwner(c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <label className={ui.field}>
          Due (optional)
          <input className={ui.input} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </label>
        <label className={ui.field}>
          Repeats
          <select
            className={ui.input}
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as Recurrence | "")}
          >
            <option value="">Doesn&apos;t repeat</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
            <option value="monthly">Every month</option>
          </select>
        </label>
        <label className={ui.field}>
          Note (optional)
          <input className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {task.lastCompletedAt && (
          <p className={ui.rowMeta}>
            Last done{" "}
            {new Date(task.lastCompletedAt).toLocaleString("en-NZ", {
              timeZone: "Pacific/Auckland",
              weekday: "short",
              day: "numeric",
              month: "short",
              hour: "numeric",
              minute: "2-digit",
            })}
          </p>
        )}
        <div className={ui.sheetActions}>
          <button
            type="button"
            className={ui.danger}
            onClick={() => {
              mutate({ type: "task.delete", taskId: task.id });
              onClose();
            }}
          >
            Delete
          </button>
          <button type="submit" className={ui.button}>
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}
