"use client";

import { useCallback, useState } from "react";
import { sortedGroceries, todaysTasks } from "@/client/lists";
import { personById } from "@/client/people";
import { SyncProvider, useSync } from "@/client/sync/react";
import { useNow } from "@/client/use-now";
import { Icon } from "@/components/Icon";
import { QuickAddBox } from "@/components/QuickAddBox";
import { SyncBadge } from "@/components/SyncBadge";
import { TaskRow } from "@/components/TaskList";
import { Toast, type ToastState } from "@/components/Toast";
import styles from "./dashboard.module.css";

export function DashboardApp() {
  return (
    <SyncProvider signInPath="/pair">
      <Dashboard />
    </SyncProvider>
  );
}

/**
 * Step 1 dashboard: the grocery list and today's open tasks, large enough to
 * read across the room, plus the quick-add box. The clock, weather, calendar
 * and prayer times arrive in Step 2, with the landscape layout.
 */
function Dashboard() {
  const { view, viewer, mutate } = useSync();
  const [toast, setToast] = useState<ToastState>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const now = useNow();
  const groceries = sortedGroceries(view).filter((g) => !g.checked);
  const tasks = now ? todaysTasks(view, now) : [];

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.add}>
          <QuickAddBox
            variant="large"
            target="groceries"
            taskOwner="both"
            onOutcome={(o) => setToast({ id: Date.now(), message: o.message, undo: o.undo, error: o.error })}
          />
        </div>
        <SyncBadge />
      </header>

      <div className={styles.columns}>
        <section className={styles.panel} aria-labelledby="dash-groceries">
          <h2 id="dash-groceries" className={styles.panelTitle}>
            <Icon name="shopping_basket" size={32} className={styles.panelIconGroceries} />
            Groceries
            {groceries.length > 0 && <span className={styles.count}>{groceries.length}</span>}
          </h2>
          {groceries.length === 0 ? (
            <p className={styles.empty}>Nothing needed</p>
          ) : (
            <ul className={styles.list}>
              {groceries.map((g) => {
                const by = personById(viewer, g.addedBy);
                return (
                  <li key={g.id}>
                    <button
                      className={styles.item}
                      onClick={() => mutate({ type: "grocery.check", itemId: g.id, checked: true })}
                      aria-label={`Tick ${g.name}`}
                    >
                      <span className={styles.box} aria-hidden />
                      <span className={styles.itemName}>
                        {g.name}
                        {g.quantity && <span className={styles.qty}> ({g.quantity})</span>}
                      </span>
                      {by && <span className={styles.dot} style={{ background: by.colour }} title={`Added by ${by.name}`} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="dash-tasks">
          <h2 id="dash-tasks" className={styles.panelTitle}>
            <Icon name="check_circle" size={32} className={styles.panelIconTasks} />
            Today
            {tasks.length > 0 && <span className={styles.count}>{tasks.length}</span>}
          </h2>
          {tasks.length === 0 ? (
            <p className={styles.empty}>No tasks due</p>
          ) : (
            <ul className={styles.list}>
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} large />
              ))}
            </ul>
          )}
        </section>
      </div>
      <Toast toast={toast} onDone={clearToast} />
    </main>
  );
}
