"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { TaskView } from "@/client/lists";
import { SyncProvider, useSync } from "@/client/sync/react";
import { GroceryList } from "@/components/GroceryList";
import { PendingEvents } from "@/components/PendingEvents";
import { QuickAddBox } from "@/components/QuickAddBox";
import { SyncBadge } from "@/components/SyncBadge";
import { TaskList } from "@/components/TaskList";
import { Toast, type ToastState } from "@/components/Toast";
import ui from "@/components/ui.module.css";
import styles from "./phone.module.css";

type Tab = "groceries" | "tasks";

export function PhoneApp() {
  return (
    <SyncProvider signInPath="/login">
      <Phone />
    </SyncProvider>
  );
}

function Phone() {
  const { view, viewer } = useSync();
  const [tab, setTab] = useStoredState<Tab>("hos.tab", "groceries");
  const [taskView, setTaskView] = useStoredState<TaskView>("hos.taskView", "mine");
  const [toast, setToast] = useState<ToastState>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const openGroceries = Object.values(view.groceries).filter((g) => !g.deletedAt && !g.checked).length;
  const openTasks = Object.values(view.tasks).filter((t) => !t.deletedAt && !t.done).length;
  const me = viewer?.kind === "user" ? viewer.userId : "both";
  // A task typed on "Mine" is mine; on "All" it is ours.
  const taskOwner = taskView === "mine" ? me : "both";

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Home</h1>
        <SyncBadge />
        <Link href="/settings" className={styles.settings} aria-label="Settings">
          ⚙︎
        </Link>
      </header>

      <div className={styles.sticky}>
        <QuickAddBox
          target={tab}
          taskOwner={taskOwner}
          onOutcome={(o) => setToast({ id: Date.now(), message: o.message, undo: o.undo })}
        />
        <div className={ui.segmented} role="tablist" style={{ marginTop: "var(--space-3)" }}>
          <button
            role="tab"
            aria-selected={tab === "groceries"}
            className={tab === "groceries" ? ui.segmentOn : ui.segment}
            onClick={() => setTab("groceries")}
          >
            Groceries{openGroceries ? ` · ${openGroceries}` : ""}
          </button>
          <button
            role="tab"
            aria-selected={tab === "tasks"}
            className={tab === "tasks" ? ui.segmentOn : ui.segment}
            onClick={() => setTab("tasks")}
          >
            Tasks{openTasks ? ` · ${openTasks}` : ""}
          </button>
        </div>
      </div>

      {tab === "groceries" ? (
        <GroceryList />
      ) : (
        <>
          <div className={styles.taskFilter}>
            <button
              className={taskView === "mine" ? styles.filterOn : styles.filter}
              onClick={() => setTaskView("mine")}
            >
              Mine
            </button>
            <button
              className={taskView === "all" ? styles.filterOn : styles.filter}
              onClick={() => setTaskView("all")}
            >
              All
            </button>
          </div>
          <TaskList view={taskView} />
          <PendingEvents />
        </>
      )}
      <Toast toast={toast} onDone={clearToast} />
    </main>
  );
}

/** useState that remembers its value on this device. */
function useStoredState<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const saved = localStorage.getItem(key) as T | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
    if (saved) setValue(saved);
  }, [key]);
  return [
    value,
    (v: T) => {
      setValue(v);
      localStorage.setItem(key, v);
    },
  ];
}
