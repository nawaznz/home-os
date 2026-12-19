"use client";

import { useState } from "react";
import { OURS_COLOUR, personById } from "@/client/people";
import { useSync } from "@/client/sync/react";
import { useNow } from "@/client/use-now";
import {
  byUrgency,
  countdownText,
  DEFAULT_REPEAT_MONTHS,
  isOverdue,
  MAX_RENEWALS,
  MAX_REPEAT_MONTHS,
  proposedNext,
  repeatText,
  shortDate,
  type Renewal,
} from "@/shared/renewals";
import { homeDate } from "@/shared/time";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { ownerChoices } from "./TaskList";
import type { ToastState } from "./Toast";
import ui from "./ui.module.css";
import styles from "./lists.module.css";

type Post =
  | ({ action: "add" } & Omit<Renewal, "id">)
  | ({ action: "edit" } & Renewal)
  | { action: "move"; id: string; from: string; to: string }
  | { action: "delete"; id: string };

const PROBLEM: Record<string, string> = {
  moved: "Someone changed that date a moment ago. Have another look.",
  full: `That's the most renewals the list holds (${MAX_RENEWALS}).`,
  too_many: "That's a lot of changes this hour. Try again later.",
};

/** Sends a change; devices (this one included) see it through sync. Returns an error message or null. */
function useRenewalChange() {
  const { engine } = useSync();
  return async (body: Post): Promise<string | null> => {
    try {
      const res = await fetch("/api/renewals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) {
        void engine?.pull();
        return null;
      }
      const { error } = ((await res.json().catch(() => ({}))) ?? {}) as { error?: string };
      if (error === "moved") void engine?.pull();
      return PROBLEM[error ?? ""] ?? "Couldn't save that. Check your connection and try again.";
    } catch {
      return "Couldn't reach Home OS. Try again in a moment.";
    }
  };
}

/**
 * Renewals, under Tasks: rego, WOF and the like, shared by both adults. Tap a
 * name to edit it; "Renewed" proposes the next due date, which can be changed
 * before it is saved, and Undo puts the old one back.
 */
export function RenewalList({ onToast }: { onToast: (t: ToastState) => void }) {
  const { renewals, viewer } = useSync();
  const now = useNow();
  const [editing, setEditing] = useState<Renewal | "new" | null>(null);
  const [renewing, setRenewing] = useState<Renewal | null>(null);
  const change = useRenewalChange();
  if (!now) return null;
  const today = homeDate(now);
  const list = [...renewals].sort(byUrgency);
  const me = viewer?.kind === "user" ? viewer.userId : null;
  const ownerColour = (owner: string) => (owner === "both" ? OURS_COLOUR : (personById(viewer, owner)?.colour ?? "var(--colour-text-faint)"));
  // Who gets the reminders.
  const ownerText = (owner: string) => (owner === "both" ? "Both" : owner === me ? "You" : (personById(viewer, owner)?.name ?? "Someone"));

  return (
    <section className={ui.group} aria-labelledby="renewals-head">
      <div className={ui.groupHead}>
        <h2 id="renewals-head" className={styles.groupTitle}>
          Renewals
        </h2>
        <button type="button" className={ui.groupAction} onClick={() => setEditing("new")} disabled={renewals.length >= MAX_RENEWALS}>
          Add
        </button>
      </div>
      <div className={ui.card}>
        {list.length === 0 ? (
          <div className={ui.empty}>
            <span className={ui.emptyIcon}>
              <Icon name="event_repeat" size={24} />
            </span>
            <h2 className={ui.emptyTitle}>No renewals yet</h2>
            <p className={ui.emptyText}>Add each car&apos;s rego and WOF. The kitchen screen shows them a week before they&apos;re due.</p>
          </div>
        ) : (
          <ul className={ui.list}>
            {list.map((r) => {
              const late = isOverdue(r.dueOn, today);
              return (
                <li key={r.id} className={ui.row}>
                  <button type="button" className={ui.rowBody} onClick={() => setEditing(r)}>
                    <span className={ui.rowTitleStrong}>{r.name}</span>
                    <span className={late ? ui.rowMetaError : ui.rowMeta}>
                      {late && <Icon name="error" size={16} />}
                      {shortDate(r.dueOn, today)} · {countdownText(r.dueOn, today)}
                    </span>
                    <span className={ui.rowMeta}>
                      {repeatText(r.repeatMonths)} ·{" "}
                      <span className={styles.swatch} style={{ background: ownerColour(r.owner) }} aria-hidden /> {ownerText(r.owner)}
                    </span>
                  </button>
                  <button type="button" className={`${ui.secondary} ${styles.renewedButton}`} onClick={() => setRenewing(r)}>
                    Renewed
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {editing && (
        <RenewalEditSheet
          renewal={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            const problem = await change(body);
            if (problem) onToast({ id: Date.now(), message: problem, error: true });
            else setEditing(null);
          }}
        />
      )}
      {renewing && (
        <RenewedSheet
          renewal={renewing}
          today={today}
          onClose={() => setRenewing(null)}
          onConfirm={async (to) => {
            const r = renewing;
            const problem = await change({ action: "move", id: r.id, from: r.dueOn, to });
            if (problem) {
              onToast({ id: Date.now(), message: problem, error: true });
              return;
            }
            setRenewing(null);
            onToast({
              id: Date.now(),
              message: `${r.name} now due ${shortDate(to, today)}`,
              undo: () => {
                void change({ action: "move", id: r.id, from: to, to: r.dueOn }).then(
                  (p) => p && onToast({ id: Date.now(), message: p, error: true }),
                );
              },
            });
          }}
        />
      )}
    </section>
  );
}

/** "Renewed": the proposed next due date (old due date plus the repeat), editable before saving. */
function RenewedSheet({
  renewal,
  today,
  onClose,
  onConfirm,
}: {
  renewal: Renewal;
  today: string;
  onClose: () => void;
  onConfirm: (to: string) => Promise<void>;
}) {
  const proposed = proposedNext(renewal);
  const [to, setTo] = useState(proposed);
  const [saving, setSaving] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(to) && to !== renewal.dueOn;
  return (
    <Sheet title={`${renewal.name} renewed`} onClose={onClose}>
      <form
        className={styles.form}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid || saving) return;
          setSaving(true);
          await onConfirm(to);
          setSaving(false);
        }}
      >
        <p className={ui.hint}>
          Was due {shortDate(renewal.dueOn, today)}. {renewal.repeatMonths === null ? "It doesn't repeat, so a year on is suggested." : `${repeatText(renewal.repeatMonths)} from then is suggested.`}
        </p>
        <label className={ui.field}>
          Next due date
          <input name="next-due" className={valid ? ui.input : ui.inputInvalid} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <p className={ui.hint}>
          A WOF runs from the day of the inspection, and rego can be bought for different lengths. Change the date if it isn&apos;t right.
        </p>
        <div className={ui.sheetActions}>
          <button type="button" className={ui.secondary} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={ui.button} disabled={!valid || saving}>
            <Icon name="check" size={18} />
            Save new date
          </button>
        </div>
      </form>
    </Sheet>
  );
}

const REPEATS: { months: number | null; label: string }[] = [
  { months: 12, label: "Every year" },
  { months: 6, label: "Every 6 months" },
  { months: 3, label: "Every 3 months" },
  { months: null, label: "Once" },
];

function RenewalEditSheet({
  renewal,
  onClose,
  onSave,
}: {
  renewal: Renewal | null;
  onClose: () => void;
  onSave: (body: Post) => Promise<void>;
}) {
  const { viewer } = useSync();
  const [name, setName] = useState(renewal?.name ?? "");
  const [dueOn, setDueOn] = useState(renewal?.dueOn ?? "");
  const [repeat, setRepeat] = useState<number | null>(renewal ? renewal.repeatMonths : DEFAULT_REPEAT_MONTHS);
  const [owner, setOwner] = useState(renewal?.owner ?? "both");
  const [note, setNote] = useState(renewal?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const custom = repeat !== null && !REPEATS.some((c) => c.months === repeat);
  const repeatOk = repeat === null || (Number.isInteger(repeat) && repeat >= 1 && repeat <= MAX_REPEAT_MONTHS);
  const valid = name.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(dueOn) && repeatOk;

  async function save(body: Post) {
    if (saving) return;
    setSaving(true);
    await onSave(body);
    setSaving(false);
  }

  return (
    <Sheet title={renewal ? "Edit renewal" : "New renewal"} onClose={onClose}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          const fields = { name: name.trim(), dueOn, repeatMonths: repeat, owner, note: note.trim() || null };
          void save(renewal ? { action: "edit", id: renewal.id, ...fields } : { action: "add", ...fields });
        }}
      >
        <label className={ui.field}>
          What
          <input name="name" className={ui.input} value={name} maxLength={80} placeholder="Corolla rego" onChange={(e) => setName(e.target.value)} autoCapitalize="sentences" />
        </label>
        <label className={ui.field}>
          Due
          <input name="due" className={ui.input} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </label>
        <div className={ui.field}>
          Repeats
          <div className={ui.chips} role="radiogroup" aria-label="Repeats">
            {REPEATS.map((c) => (
              <button
                key={c.label}
                type="button"
                role="radio"
                aria-checked={repeat === c.months}
                className={repeat === c.months ? ui.chipOn : ui.chip}
                onClick={() => setRepeat(c.months)}
              >
                {c.label}
              </button>
            ))}
            <button type="button" role="radio" aria-checked={custom} className={custom ? ui.chipOn : ui.chip} onClick={() => setRepeat(custom ? repeat : 24)}>
              Other
            </button>
          </div>
          {custom && (
            <label className={styles.repeatOther}>
              Every
              <input
                name="repeat-months"
                className={repeatOk ? ui.input : ui.inputInvalid}
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_REPEAT_MONTHS}
                value={repeat ?? ""}
                onChange={(e) => setRepeat(e.target.value === "" ? 0 : Number(e.target.value))}
              />
              months
            </label>
          )}
          <span className={ui.hint}>&quot;Renewed&quot; suggests the next date from this, and you can change it then.</span>
        </div>
        <div className={ui.field}>
          Reminders go to
          <div className={ui.chips} role="radiogroup" aria-label="Reminders go to">
            {ownerChoices(viewer).map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={owner === c.value}
                className={owner === c.value ? ui.chipOn : ui.chip}
                onClick={() => setOwner(c.value)}
              >
                <span className={styles.swatch} style={{ background: c.colour }} aria-hidden />
                {c.value === "both" ? "Both" : c.label}
              </button>
            ))}
          </div>
          <span className={ui.hint}>A week before, the day before, on the day, and once more 3 days after if it isn&apos;t marked renewed.</span>
        </div>
        <label className={ui.field}>
          Note (optional)
          <input name="note" className={ui.input} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className={ui.sheetActions}>
          {renewal &&
            (confirmDelete ? (
              <button type="button" className={ui.danger} disabled={saving} onClick={() => void save({ action: "delete", id: renewal.id })}>
                <Icon name="delete" size={18} />
                Yes, delete
              </button>
            ) : (
              <button type="button" className={ui.danger} onClick={() => setConfirmDelete(true)}>
                <Icon name="delete" size={18} />
                Delete
              </button>
            ))}
          <button type="submit" className={ui.button} disabled={!valid || saving}>
            {renewal ? "Save" : "Add"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
