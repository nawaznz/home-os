"use client";

import { useSync } from "@/client/sync/react";
import ui from "./ui.module.css";

const when = (startsAt: string, allDay: boolean) =>
  new Date(startsAt).toLocaleString("en-NZ", {
    timeZone: "Pacific/Auckland",
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(allDay ? {} : { hour: "numeric", minute: "2-digit" }),
  });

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
    <section className={ui.card} style={{ marginTop: "var(--space-4)" }} aria-label="Events to add">
      <div className={ui.sectionHead} style={{ paddingTop: 0 }}>
        Events to add to the calendar ({pending.length})
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {pending.map((s) => (
          <li key={s.id} className={ui.row} style={{ borderBottom: "none", paddingLeft: 0 }}>
            <div className={ui.rowBody}>
              <span className={ui.rowTitle}>{s.payload.title}</span>
              <span className={ui.rowMeta}>
                {when(s.payload.startsAt, s.payload.allDay)}
                {s.payload.location ? ` · ${s.payload.location}` : ""}
              </span>
            </div>
            <button className={ui.link} onClick={() => mutate({ type: "suggestion.dismiss", suggestionId: s.id })}>
              Dismiss
            </button>
          </li>
        ))}
      </ul>
      <p className={ui.rowMeta} style={{ margin: "var(--space-2) 0 0" }}>
        These go into the calendar once it is connected.
      </p>
    </section>
  );
}
