"use client";

import { amountText } from "@/client/add-grocery";
import { dueLabel, ownerLabel } from "@/client/lists";
import { useSync } from "@/client/sync/react";
import type { QuickAddSummary as Summary } from "@/client/use-quick-add";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./QuickAddSummary.module.css";

export const eventWhen = (startsAt: string, allDay: boolean) =>
  new Date(startsAt).toLocaleString("en-NZ", {
    timeZone: "Pacific/Auckland",
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(allDay ? {} : { hour: "numeric", minute: "2-digit" }),
  });

/**
 * What quick add understood from a sentence. Groceries and tasks are already
 * added; this only reports them, with one Undo. Events are the one thing that
 * waits: they stay as suggestions until someone adds them on the Calendar tab. Nothing here
 * blocks the screen; the bar below stays usable.
 */
export function QuickAddSummary({
  summary,
  undo,
  onClose,
}: {
  summary: Summary;
  undo?: () => void;
  onClose: () => void;
}) {
  const { viewer, view, mutate } = useSync();
  const added = summary.groceries.length + summary.tasks.length;
  const waiting = summary.events.filter(
    (e) => view.suggestions[e.suggestionId]?.status === "pending",
  );
  const title = [
    added ? `Added ${added}` : null,
    summary.amounts.length ? `${summary.amounts.length} updated` : null,
    summary.events.length ? `${summary.events.length} to check` : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <section
      className={styles.panel}
      aria-label="Quick add summary"
      role="status"
    >
      <div className={styles.head}>
        <Icon name="bolt" className={styles.bolt} />
        <h2 className={styles.title}>{title}</h2>
        <button
          type="button"
          className={ui.iconButton}
          onClick={onClose}
          aria-label="Close summary"
        >
          <Icon name="close" />
        </button>
      </div>
      <div className={styles.body}>
        <p className={styles.quote}>“{summary.text}”</p>

        {summary.groceries.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupHeadGroceries}>
              <Icon name="shopping_basket" size={16} />
              Added to groceries ({summary.groceries.length})
            </span>
            <p className={styles.items}>
              {summary.groceries
                .map((g) => (g.quantity ? `${g.name} (${g.quantity})` : g.name))
                .join(", ")}
            </p>
          </div>
        )}

        {summary.amounts.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupHeadGroceries}>
              <Icon name="shopping_basket" size={16} />
              Already on the list, amount updated ({summary.amounts.length})
            </span>
            <p className={styles.items}>
              {summary.amounts.map((a) => `${a.name}: ${amountText(a)}`).join(", ")}
            </p>
          </div>
        )}

        {summary.tasks.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupHeadTasks}>
              <Icon name="check_circle" size={16} />
              Added to tasks ({summary.tasks.length})
            </span>
            <ul className={styles.list}>
              {summary.tasks.map((t, i) => (
                <li key={i}>
                  <span className={styles.itemTitle}>{t.title}</span>
                  <span className={styles.itemMeta}>
                    {t.dueOn ? dueLabel(t.dueOn, t.dueAt).text : "No due date"} ·{" "}
                    {t.private ? (
                      <>
                        <Icon name="lock" size={12} /> Private, only you can see it
                      </>
                    ) : (
                      ownerLabel(t.owner, viewer)
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {summary.events.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupHeadEvents}>
              <Icon name="calendar_today" size={16} />
              For the calendar ({summary.events.length}), waiting for you
            </span>
            <ul className={styles.list}>
              {summary.events.map((e) => {
                const pending = waiting.some(
                  (w) => w.suggestionId === e.suggestionId,
                );
                return (
                  <li key={e.suggestionId} className={styles.eventRow}>
                    <span className={styles.eventText}>
                      <span className={styles.itemTitle}>{e.title}</span>
                      <span className={styles.itemMeta}>
                        {eventWhen(e.startsAt, e.allDay)}
                        {e.location ? ` · ${e.location}` : ""}
                      </span>
                    </span>
                    {pending ? (
                      <button
                        type="button"
                        className={ui.linkMuted}
                        onClick={() =>
                          mutate({
                            type: "suggestion.dismiss",
                            suggestionId: e.suggestionId,
                          })
                        }
                      >
                        Dismiss
                      </button>
                    ) : (
                      <span className={styles.itemMeta}>Dismissed</span>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className={styles.note}>
              Check them and add them from the Calendar tab.
            </p>
          </div>
        )}

        {summary.alreadyOnList.length > 0 && (
          <p className={styles.note}>
            Already on the list: {summary.alreadyOnList.join(", ")}
          </p>
        )}
      </div>

      <div className={styles.actions}>
        {undo && (
          <button
            type="button"
            className={ui.secondary}
            onClick={() => {
              undo();
              onClose();
            }}
          >
            <Icon name="undo" size={18} />
            Undo
          </button>
        )}
        <button type="button" className={ui.button} onClick={onClose}>
          Done
        </button>
      </div>
    </section>
  );
}
