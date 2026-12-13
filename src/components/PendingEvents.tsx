"use client";

import { useSync } from "@/client/sync/react";
import { Icon } from "./Icon";
import { eventWhen } from "./QuickAddSummary";
import ui from "./ui.module.css";
import styles from "./lists.module.css";

/**
 * Events from quick add, waiting for the calendar (Step 2). They can be
 * dismissed now and accepted into the calendar once it is connected.
 */
export function PendingEvents() {
  const { view, mutate } = useSync();
  const pending = Object.values(view.suggestions)
    .filter((s) => s.deletedAt === null && s.status === "pending" && s.kind === "event")
    .sort((a, b) => a.payload.startsAt.localeCompare(b.payload.startsAt));
  if (pending.length === 0) return null;
  return (
    <section className={ui.group} aria-labelledby="pending-events">
      <div className={ui.groupHead}>
        <h2 id="pending-events" className={styles.groupTitle}>
          For the calendar ({pending.length})
        </h2>
      </div>
      <div className={ui.card}>
        <ul className={ui.list}>
          {pending.map((s) => (
            <li key={s.id} className={ui.row} style={{ paddingLeft: "var(--space-4)", gap: "var(--space-3)" }}>
              <Icon name="calendar_today" className={styles.eventIcon} />
              <div className={ui.rowBody}>
                <span className={ui.rowTitleStrong}>{s.payload.title}</span>
                <span className={ui.rowMeta}>
                  {eventWhen(s.payload.startsAt, s.payload.allDay)}
                  {s.payload.location ? ` · ${s.payload.location}` : ""}
                </span>
              </div>
              <button className={ui.linkMuted} onClick={() => mutate({ type: "suggestion.dismiss", suggestionId: s.id })}>
                Dismiss
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className={ui.hint} style={{ padding: "0 var(--space-1)" }}>
        These go into the calendar once it&apos;s connected.
      </p>
    </section>
  );
}
