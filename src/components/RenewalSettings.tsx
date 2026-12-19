"use client";

import { useEffect, useState } from "react";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

/** Renewal reminders (rego, WOF): on for each adult unless they turn them off. */
export function RenewalSettings() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/push", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ renewals?: boolean }>) : null))
      .then((d) => live && d && setOn(d.renewals ?? true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  async function change(v: boolean) {
    const was = on;
    setOn(v);
    const res = await fetch("/api/push", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ renewals: v }) }).catch(() => null);
    if (!res?.ok) setOn(was);
  }
  return (
    <section className={ui.group} aria-labelledby="settings-renewals">
      <h2 id="settings-renewals" className={ui.groupHead}>
        Renewals
      </h2>
      <div className={ui.card}>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Remind me</span>
            <span className={styles.hint}>
              Yours and shared ones: a week before, the day before, on the day, and 3 days after if not renewed. Only for you
            </span>
          </span>
          <Switch label="Renewal reminders" on={on ?? true} disabled={on === null} onChange={(v) => void change(v)} />
        </div>
      </div>
    </section>
  );
}
