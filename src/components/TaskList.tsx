"use client";

import { useState } from "react";
import { dueLabel, ownerLabel, sortedTasks, taskSections, type TaskView } from "@/client/lists";
import { OURS_COLOUR, otherPerson, people, personById } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useNow } from "@/client/use-now";
import type { Recurrence, Task, Viewer } from "@/shared/sync/types";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import ui from "./ui.module.css";
import styles from "./lists.module.css";

const RECURRENCE_LABEL: Record<Recurrence, string> = { daily: "Every day", weekly: "Every week", monthly: "Every month" };

/** The colour of a task's owner tag: the person's colour, or the "ours" colour. */
function ownerColour(owner: string, viewer: Viewer | null) {
  return owner === "both" ? OURS_COLOUR : (personById(viewer, owner)?.colour ?? "var(--colour-text-faint)");
}

export function TaskRow({ task, onEdit, large }: { task: Task; onEdit?: () => void; large?: boolean }) {
  const { mutate, viewer, unsentIds, status } = useSync();
  const now = useNow();
  const due = task.dueOn && now ? dueLabel(task.dueOn, task.dueAt, now) : null;
  const queued = !status.online && unsentIds.has(task.id);
  const metaClass = task.done ? ui.rowMeta : due?.overdue ? ui.rowMetaError : due?.today ? ui.rowMetaPrimary : ui.rowMeta;
  const hasMeta = due || task.recurrence;
  return (
    <li className={ui.row} style={large ? { minHeight: "var(--dash-row-min)" } : undefined}>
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
        <span className={task.done ? ui.roundOn : ui.round}>{task.done && <Icon name="check" size={16} />}</span>
      </button>
      <button className={ui.rowBody} onClick={onEdit} disabled={!onEdit}>
        <span
          className={task.done ? ui.rowTitleDone : ui.rowTitleStrong}
          style={large ? { font: "var(--dash-type-item)" } : undefined}
        >
          {task.title}
        </span>
        {hasMeta && !task.done && (
          <span className={metaClass}>
            {due?.overdue && <Icon name="error" size={16} />}
            {task.recurrence && <Icon name="repeat" size={16} />}
            {[task.recurrence ? RECURRENCE_LABEL[task.recurrence] : null, due?.text].filter(Boolean).join(" · ")}
          </span>
        )}
      </button>
      {queued ? (
        <span className={ui.queued}>
          <Icon name="schedule" size={12} />
          Waiting
        </span>
      ) : task.private ? (
        <span
          className={`${ui.tag} ${styles.privateTag}`}
          style={{ background: ownerColour(task.owner, viewer), opacity: task.done ? 0.6 : 1 }}
        >
          <Icon name="lock" size={12} />
          Private
        </span>
      ) : (
        <span className={ui.tag} style={{ background: ownerColour(task.owner, viewer), opacity: task.done ? 0.6 : 1 }}>
          {ownerLabel(task.owner, viewer)}
        </span>
      )}
    </li>
  );
}

const EMPTY_TEXT: Record<TaskView, string> = {
  all: "Nothing to do. Type below to add a task.",
  mine: "Nothing just for you. Type below to add one.",
  yours: "Nothing on their list right now.",
  ours: "Nothing shared to do right now.",
};

/** Tasks in one filter, grouped by when they're due. Tap the circle to complete, the title to edit. */
export function TaskList({ view }: { view: TaskView }) {
  const { view: state, viewer } = useSync();
  const now = useNow();
  const [editing, setEditing] = useState<Task | null>(null);
  const tasks = sortedTasks(state, viewer, view);
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done).slice(0, 20);
  const sections = now ? taskSections(open, now) : [];

  return (
    <>
      {open.length === 0 && (
        <div className={ui.card}>
          <div className={ui.empty}>
            <span className={ui.emptyIcon}>
              <Icon name="check_circle" size={24} />
            </span>
            <h2 className={ui.emptyTitle}>All clear</h2>
            <p className={ui.emptyText}>{EMPTY_TEXT[view]}</p>
          </div>
        </div>
      )}
      {sections.map((s) => (
        <section key={s.key} className={ui.group} aria-labelledby={`tasks-${s.key}`}>
          <div className={ui.groupHead}>
            <h2 id={`tasks-${s.key}`} className={styles.groupTitle}>
              {s.title}
            </h2>
          </div>
          <div className={ui.card}>
            <ul className={ui.list}>
              {s.tasks.map((t) => (
                <TaskRow key={t.id} task={t} onEdit={() => setEditing(t)} />
              ))}
            </ul>
          </div>
        </section>
      ))}
      {done.length > 0 && (
        <section className={ui.group} aria-labelledby="tasks-done">
          <div className={ui.groupHead}>
            <h2 id="tasks-done" className={styles.groupTitle}>
              Done
            </h2>
          </div>
          <div className={ui.cardLow}>
            <ul className={ui.list}>
              {done.map((t) => (
                <TaskRow key={t.id} task={t} onEdit={() => setEditing(t)} />
              ))}
            </ul>
          </div>
        </section>
      )}
      {editing && <TaskEditSheet task={editing} viewer={viewer} onClose={() => setEditing(null)} />}
    </>
  );
}

/**
 * The "Private" switch: only you see the task, not the other adult or the
 * kitchen screen. Used by the task panel and the quick-add bar.
 */
export function PrivateSwitch({
  on,
  onChange,
  otherName,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  otherName: string | null;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} className={styles.privateRow} onClick={() => onChange(!on)}>
      <Icon name="lock" size={20} />
      <span className={styles.privateText}>
        <span className={styles.privateTitle}>Private</span>
        <span className={styles.privateHint}>
          {on
            ? `Only you can see it. ${otherName ?? "The other adult"} and the kitchen screen can't.`
            : `${otherName ?? "The other adult"} and the kitchen screen can see it.`}
        </span>
      </span>
      <span className={on ? styles.switchTrackOn : styles.switchTrack} aria-hidden>
        <span className={styles.switchThumb} />
      </span>
    </button>
  );
}

/** Owner choices: Mine, the other adult by name, Ours. On the dashboard, both names and Ours. */
export function ownerChoices(viewer: Viewer | null): { value: string; label: string; colour: string }[] {
  const ours = { value: "both", label: "Ours", colour: OURS_COLOUR };
  if (!viewer) return [ours];
  const everyone = people(viewer);
  if (viewer.kind === "user") {
    const me = everyone.filter((p) => p.isMe);
    const others = everyone.filter((p) => !p.isMe);
    return [
      ...me.map((p) => ({ value: p.id, label: "Mine", colour: p.colour })),
      ...others.map((p) => ({ value: p.id, label: p.name, colour: p.colour })),
      ours,
    ];
  }
  return [...everyone.map((p) => ({ value: p.id, label: p.name, colour: p.colour })), ours];
}

const REPEAT_CHOICES: { value: Recurrence | ""; label: string }[] = [
  { value: "", label: "Doesn't repeat" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
];

function TaskEditSheet({ task, viewer, onClose }: { task: Task; viewer: Viewer | null; onClose: () => void }) {
  const { mutate } = useSync();
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note ?? "");
  const [owner, setOwner] = useState(task.owner);
  const [dueOn, setDueOn] = useState(task.dueOn ?? "");
  const [dueAt, setDueAt] = useState(task.dueAt ?? "");
  const [recurrence, setRecurrence] = useState<Recurrence | "">(task.recurrence ?? "");
  const [isPrivate, setPrivate] = useState(task.private === true);
  const me = viewer?.kind === "user" ? viewer.userId : null;
  // Only the person who created a task can make it private.
  const canMakePrivate = me !== null && task.createdBy === me;
  const otherName = otherPerson(viewer)?.name ?? null;

  function save() {
    const patch: {
      title?: string;
      note?: string | null;
      owner?: string;
      dueOn?: string | null;
      dueAt?: string | null;
      recurrence?: Recurrence | null;
      private?: boolean;
    } = {};
    if (canMakePrivate && isPrivate !== (task.private === true)) patch.private = isPrivate;
    if (title.trim() && title.trim() !== task.title) patch.title = title.trim();
    if ((note.trim() || null) !== task.note) patch.note = note.trim() || null;
    if (owner !== task.owner && !(isPrivate && owner !== me)) patch.owner = owner;
    if ((dueOn || null) !== task.dueOn) patch.dueOn = dueOn || null;
    // A time only goes with a date.
    const time = dueOn ? dueAt || null : null;
    if (time !== (task.dueAt ?? null)) patch.dueAt = time;
    if ((recurrence || null) !== task.recurrence) patch.recurrence = recurrence || null;
    if (Object.keys(patch).length) mutate({ type: "task.update", taskId: task.id, patch });
    onClose();
  }

  return (
    <Sheet title="Edit task" onClose={onClose}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className={ui.field}>
          Task
          <input name="title"
            className={title.trim() ? ui.input : ui.inputInvalid}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoCapitalize="sentences"
          />
        </label>
        {canMakePrivate && (
          <PrivateSwitch
            on={isPrivate}
            otherName={otherName}
            onChange={(on) => {
              setPrivate(on);
              if (on && me) setOwner(me);
            }}
          />
        )}
        <div className={ui.field}>
          Whose
          <div className={ui.chips} role="radiogroup" aria-label="Whose task">
            {ownerChoices(viewer).map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={owner === c.value}
                className={owner === c.value ? ui.chipOn : ui.chip}
                disabled={isPrivate && c.value !== me}
                onClick={() => setOwner(c.value)}
              >
                <span className={styles.swatch} style={{ background: c.colour }} aria-hidden />
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div className={ui.field}>
          <span className={styles.fieldHead}>
            <label htmlFor="task-due">Due (optional)</label>
            {dueOn && (
              <button
                type="button"
                className={styles.fieldAction}
                onClick={() => {
                  setDueOn("");
                  setDueAt("");
                }}
              >
                Clear
              </button>
            )}
          </span>
          <div className={styles.dueRow}>
            <input id="task-due" className={ui.input} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
            <input
              id="task-due-time"
              aria-label="Time (optional)"
              className={ui.input}
              type="time"
              value={dueOn ? dueAt : ""}
              disabled={!dueOn}
              onChange={(e) => setDueAt(e.target.value)}
            />
          </div>
          {dueOn && <span className={ui.hint}>Time is optional. With a time, a shared task also shows in Coming up on the kitchen screen.</span>}
        </div>
        <div className={ui.field}>
          Repeats
          <div className={ui.chips} role="radiogroup" aria-label="Repeats">
            {REPEAT_CHOICES.map((c) => (
              <button
                key={c.value || "none"}
                type="button"
                role="radio"
                aria-checked={recurrence === c.value}
                className={recurrence === c.value ? ui.chipOn : ui.chip}
                onClick={() => setRecurrence(c.value)}
              >
                {c.value && <Icon name="repeat" size={14} />}
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <label className={ui.field}>
          Note (optional)
          <input name="note" className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {task.lastCompletedAt && (
          <p className={ui.hint}>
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
            <Icon name="delete" size={18} />
            Delete
          </button>
          <button type="submit" className={ui.button} disabled={!title.trim()}>
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}
