"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { sortedGroceries, todaysTasks } from "@/client/lists";
import { SyncProvider, useSync } from "@/client/sync/react";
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
 * and prayer times arrive in Step 2.
 */
function Dashboard() {
  const { view, mutate } = useSync();
  const [toast, setToast] = useState<ToastState>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const now = useMinute();
  const groceries = sortedGroceries(view).filter((g) => !g.checked);
  const tasks = now ? todaysTasks(view, now) : [];

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.add}>
          <QuickAddBox
            target="groceries"
            taskOwner="both"
            large
            onOutcome={(o) => setToast({ id: Date.now(), message: o.message, undo: o.undo })}
          />
        </div>
        <SyncBadge />
      </header>

      <div className={styles.columns}>
        <section className={styles.panel} aria-labelledby="dash-groceries">
          <h2 id="dash-groceries" className={styles.panelTitle}>
            Groceries <span className={styles.count}>{groceries.length || ""}</span>
          </h2>
          {groceries.length === 0 ? (
            <p className={styles.empty}>Nothing needed</p>
          ) : (
            <ul className={styles.list}>
              {groceries.map((g) => (
                <li key={g.id}>
                  <button
                    className={styles.item}
                    onClick={() => mutate({ type: "grocery.check", itemId: g.id, checked: true })}
                    aria-label={`Tick ${g.name}`}
                  >
                    <span className={styles.dot} aria-hidden />
                    <span>
                      {g.name}
                      {g.quantity && <span className={styles.qty}> · {g.quantity}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="dash-tasks">
          <h2 id="dash-tasks" className={styles.panelTitle}>
            Today <span className={styles.count}>{tasks.length || ""}</span>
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

/**
 * The current time to the minute, so "today" rolls over at midnight. The page
 * shell is built ahead of time with no clock; the real time fills in on the device.
 */
function useMinute() {
  return useSyncExternalStore(subscribeMinute, () => Math.floor(Date.now() / 60_000) * 60_000, () => 0);
}

function subscribeMinute(onChange: () => void) {
  const t = setInterval(onChange, 15_000);
  return () => clearInterval(t);
}
