"use client";

import { useSettings } from "@/client/use-settings";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

/** Groceries: whether the list is grouped by supermarket aisle. */
export function GrocerySettings() {
  const { settings, update, canEdit } = useSettings();
  const on = settings["groceries.aisles"];
  return (
    <section className={ui.group} aria-labelledby="settings-groceries">
      <h2 id="settings-groceries" className={ui.groupHead}>
        Groceries
      </h2>
      <div className={ui.card}>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Group by aisle</span>
            <span className={styles.hint}>
              {on
                ? "New items appear at once and move into their aisle a moment later. Change an item's aisle by tapping it."
                : "One list in the order things were added"}
            </span>
          </span>
          <Switch label="Group by aisle" on={on} disabled={!canEdit} onChange={(v) => update({ "groceries.aisles": v })} />
        </div>
      </div>
    </section>
  );
}
