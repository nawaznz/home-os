"use client";

import { useCallback, useEffect, useState } from "react";
import { openTaskCounts, TASK_VIEWS, type TaskView } from "@/client/lists";
import { otherPerson, people } from "@/client/people";
import { SyncProvider, useSync } from "@/client/sync/react";
import type { QuickAddOutcome } from "@/client/use-quick-add";
import { GroceryList } from "@/components/GroceryList";
import { Icon, type IconName } from "@/components/Icon";
import { CalendarTab, type CalendarMode } from "@/components/calendar/CalendarTab";
import { PrayerPanel } from "@/components/PrayerPanel";
import { QuickAddBox } from "@/components/QuickAddBox";
import { QuickAddSummary } from "@/components/QuickAddSummary";
import { SettingsPanel } from "@/components/SettingsPanel";
import { GuestBanner, GuestToggle } from "@/components/GuestSettings";
import { SaveFailedBanner, SyncBadge, SyncBanner } from "@/components/SyncBadge";
import { RenewalList } from "@/components/RenewalList";
import { TaskList } from "@/components/TaskList";
import { TripBar } from "@/components/TripBar";
import { Toast, type ToastState } from "@/components/Toast";
import { isDeepLinkTab } from "@/shared/widget";
import { TRIP_ACTION, TRIP_CHECK, TRIP_LATE } from "@/shared/trips";
import ui from "@/components/ui.module.css";
import styles from "./phone.module.css";

export type Tab = "groceries" | "tasks" | "calendar" | "prayer" | "settings";
/** Tabs with their own address and no quick-add dock. */
type PageTab = "calendar" | "prayer" | "settings";
const PAGE_TABS: Tab[] = ["calendar", "prayer", "settings"];
/** The Renewals chip under Tasks, and its address (/?tab=renewals, from a reminder). */
const RENEWALS = "renewals";

const TABS: { tab: Tab; label: string; icon: IconName; iconOn: IconName; path: string }[] = [
  { tab: "groceries", label: "Groceries", icon: "shopping_basket", iconOn: "shopping_basket-fill", path: "/" },
  { tab: "tasks", label: "Tasks", icon: "check_circle", iconOn: "check_circle-fill", path: "/" },
  { tab: "calendar", label: "Calendar", icon: "calendar_month", iconOn: "calendar_month-fill", path: "/calendar" },
  { tab: "prayer", label: "Prayer", icon: "mosque", iconOn: "mosque-fill", path: "/prayer" },
  { tab: "settings", label: "Settings", icon: "settings", iconOn: "settings-fill", path: "/settings" },
];

export function PhoneApp({ initialTab }: { initialTab?: Tab }) {
  return (
    <SyncProvider signInPath="/login">
      <Phone initialTab={initialTab} />
    </SyncProvider>
  );
}

type Summary = { id: number; outcome: QuickAddOutcome & { summary: NonNullable<QuickAddOutcome["summary"]> } };

function Phone({ initialTab }: { initialTab?: Tab }) {
  const { view, viewer, renewals } = useSync();
  const [storedTab, setStoredTab] = useStoredState<"groceries" | "tasks">("hos.tab", "groceries");
  const [pageTab, setPageTab] = useState<PageTab | null>(
    initialTab && PAGE_TABS.includes(initialTab) ? (initialTab as PageTab) : null,
  );
  const tab: Tab = pageTab ?? storedTab;
  const docked = pageTab === null;
  const [storedView, setTaskView] = useStoredState<string>("hos.taskView", "all");
  const taskView: TaskView = (TASK_VIEWS as string[]).includes(storedView) ? (storedView as TaskView) : "all";
  // Renewals (rego, WOF) sit beside the task filters, as one more chip.
  const showRenewals = storedView === RENEWALS;
  const [toast, setToast] = useState<ToastState>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  // The Android shortcut opens /?action=on-my-way: start a trip at once.
  const [autoTrip, setAutoTrip] = useState(false);
  // "Home yet?" opens /?trip=check (or /?trip=late from its Running late button): the trip card.
  const [tripCheck, setTripCheck] = useState<"check" | "late" | null>(null);
  const tripChecked = useCallback(() => {
    setTripCheck(null);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  // Thursday's notification opens /?tab=weekend: the Calendar tab on What's on.
  const [calendarMode, setCalendarMode] = useState<CalendarMode>("agenda");
  const autoStarted = useCallback(() => {
    setAutoTrip(false);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const clearToast = useCallback(() => setToast(null), []);
  const closeSummary = useCallback(() => setSummary(null), []);

  const me = people(viewer).find((p) => p.isMe) ?? null;
  const other = otherPerson(viewer);
  const openGroceries = Object.values(view.groceries).filter((g) => !g.deletedAt && !g.checked).length;
  const counts = openTaskCounts(view, viewer);
  // A task typed under a filter belongs to that filter's person; under All it is ours.
  const taskOwner =
    taskView === "mine" && me ? me.id : taskView === "yours" && other ? other.id : "both";

  // The summary steps aside after a while; it never blocks anything meanwhile.
  useEffect(() => {
    if (!summary) return;
    const t = setTimeout(closeSummary, 20_000);
    return () => clearTimeout(t);
  }, [summary, closeSummary]);

  // A deep link from the home screen widget: /?tab=calendar opens that tab, then the address is tidied.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const tab = query.get("tab");
    const tripQuery = query.get("trip");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address on arrival
    if (query.get("action") === TRIP_ACTION) setAutoTrip(true);
    else if (tripQuery === TRIP_CHECK || tripQuery === TRIP_LATE) {
      setTripCheck(tripQuery);
    }
    else if (isDeepLinkTab(tab)) go(tab);
    else if (tab === RENEWALS) {
      setTaskView(RENEWALS);
      go("tasks");
    }
    else if (tab === "weekend") {
      setCalendarMode("weekend");
      go("calendar");
    }
    else if (tab !== null) window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  function go(next: Tab) {
    setSummary(null);
    if (PAGE_TABS.includes(next)) {
      setPageTab(next as PageTab);
      window.history.replaceState(null, "", `/${next}`);
    } else {
      setPageTab(null);
      setStoredTab(next as "groceries" | "tasks");
      window.history.replaceState(null, "", "/");
    }
    window.scrollTo({ top: 0 });
  }

  function onOutcome(o: QuickAddOutcome) {
    if (o.summary) {
      setToast(null);
      setSummary({ id: Date.now(), outcome: o as Summary["outcome"] });
    } else {
      setToast({ id: Date.now(), message: o.message, undo: o.undo, error: o.error });
    }
  }

  const title = { groceries: "Groceries", tasks: "Tasks", calendar: "Calendar", prayer: "Prayer times", settings: "Settings" }[tab];
  const count =
    tab === "groceries" ? (openGroceries ? `${openGroceries} left` : null) : tab === "tasks" ? (counts.all ? `${counts.all} open` : null) : null;

  return (
    <div className={docked && !(tab === "tasks" && showRenewals) ? styles.page : styles.pageNoDock}>
      <header className={styles.header}>
        <div className={styles.headerMain}>
          <h1 className={styles.title}>{title}</h1>
          <SyncBadge />
        </div>
        <div className={styles.headerSide}>
          {count && <span className={styles.count}>{count}</span>}
          <GuestToggle />
          {me && (
            <span className={styles.me} style={{ background: me.colour }} title={`Signed in as ${me.name}`}>
              {me.initial}
            </span>
          )}
        </div>
      </header>

      <main className={styles.main}>
        <SaveFailedBanner />
        <GuestBanner />
        {tab !== "settings" && <TripBar autoStart={autoTrip} onAutoStarted={autoStarted} check={tripCheck} onChecked={tripChecked} />}
        {tab === "groceries" && <GroceryList />}
        {tab === "tasks" && (
          <>
            <SyncBanner otherName={other?.name ?? null} />
            <div className={styles.filters} role="group" aria-label="Show tasks">
              {TASK_VIEWS.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={!showRenewals && taskView === v}
                  className={!showRenewals && taskView === v ? ui.chipOn : ui.chip}
                  onClick={() => setTaskView(v)}
                >
                  {v.charAt(0).toUpperCase() + v.slice(1)} ({counts[v]})
                </button>
              ))}
              <button
                type="button"
                ref={(b) => {
                  if (b && showRenewals) b.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
                aria-pressed={showRenewals}
                className={showRenewals ? ui.chipOn : ui.chip}
                onClick={() => setTaskView(RENEWALS)}
              >
                Renewals ({renewals.length})
              </button>
            </div>
            {showRenewals ? <RenewalList onToast={setToast} /> : <TaskList view={taskView} />}
          </>
        )}
        {tab === "calendar" && <CalendarTab key={calendarMode} initialMode={calendarMode} onSettings={() => go("settings")} />}
        {tab === "prayer" && <PrayerPanel onSetLocation={() => go("settings")} />}
        {tab === "settings" && <SettingsPanel />}
      </main>

      {(tab === "groceries" || (tab === "tasks" && !showRenewals)) && (
        <QuickAddBox
          variant="dock"
          target={tab}
          taskOwner={taskOwner}
          onOutcome={onOutcome}
          above={
            summary && (
              <QuickAddSummary
                key={summary.id}
                summary={summary.outcome.summary}
                undo={summary.outcome.undo}
                onClose={closeSummary}
              />
            )
          }
        />
      )}

      <nav className={styles.tabBar} aria-label="Main">
        {TABS.map((t) => {
          const on = tab === t.tab;
          return (
            <a
              key={t.tab}
              href={t.path}
              aria-current={on ? "page" : undefined}
              className={on ? styles.tabOn : styles.tab}
              onClick={(e) => {
                e.preventDefault();
                go(t.tab);
              }}
            >
              <Icon name={on ? t.iconOn : t.icon} size={24} />
              <span>{t.label}</span>
            </a>
          );
        })}
      </nav>

      <Toast toast={toast} onDone={clearToast} />
    </div>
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
