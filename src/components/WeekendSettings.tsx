"use client";

import { useState } from "react";
import { useSettings } from "@/client/use-settings";
import { useWeekend } from "@/client/use-weekend";
import { whenText } from "@/shared/shopping";
import { plain } from "@/shared/weekend";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** This weekend: who to always include, Thursday's notification, guests, and when the newsletters were last checked. */
export function WeekendSettings() {
  const { settings, update, canEdit } = useSettings();
  const { data, reload } = useWeekend(true);
  const [name, setName] = useState("");
  const [mine, setMine] = useState<boolean | null>(null);
  const always = settings["weekend.always"];

  const addName = () => {
    const n = name.trim().slice(0, 80);
    if (plain(n).length < 3 || always.length >= 40) return;
    if (!always.some((a) => plain(a) === plain(n))) update({ "weekend.always": [...always, n] });
    setName("");
  };
  async function setNotify(on: boolean) {
    setMine(on);
    await fetch("/api/push", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ weekend: on }) }).catch(() => {});
    await reload();
    setMine(null);
  }

  return (
    <section className={ui.group} aria-labelledby="settings-weekend">
      <h2 id="settings-weekend" className={ui.groupHead}>
        This weekend
      </h2>
      <div className={ui.card}>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Notify me on Thursday</span>
            <span className={styles.hint}>How many events are picked. Only for you, and only if there are any</span>
          </span>
          <Switch label="Notify me on Thursday" on={mine ?? data?.notify ?? false} disabled={!data} onChange={(v) => void setNotify(v)} />
        </div>
        <label className={styles.row}>
          <span className={styles.label}>Thursday at</span>
          <input
            name="weekend-notify-at"
            className={styles.time}
            type="time"
            value={settings["weekend.notifyAt"]}
            disabled={!canEdit}
            onChange={(e) => HHMM.test(e.target.value) && update({ "weekend.notifyAt": e.target.value })}
          />
        </label>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Show to guests</span>
            <span className={styles.hint}>Keeps the card on the kitchen screen in guest mode</span>
          </span>
          <Switch label="Show This weekend to guests" on={settings["weekend.showToGuests"]} disabled={!canEdit} onChange={(v) => update({ "weekend.showToGuests": v })} />
        </div>
        <div className={styles.stackRow}>
          <span className={styles.body}>
            <span className={styles.label}>Always include</span>
            <span className={styles.hint}>Speakers and organisers whose talks and classes always show. A thumbs up on a talk adds its speaker</span>
          </span>
          <form
            className={styles.addRow}
            onSubmit={(e) => {
              e.preventDefault();
              addName();
            }}
          >
            <input
              name="weekend-always"
              aria-label="Speaker or organiser"
              className={ui.input}
              value={name}
              maxLength={80}
              placeholder="Speaker or organiser"
              disabled={!canEdit}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className={ui.secondary} disabled={!canEdit || plain(name).length < 3}>
              <Icon name="add" size={18} />
              Add
            </button>
          </form>
        </div>
        {always.map((n) => (
          <div key={n} className={styles.row}>
            <span className={styles.label}>{n}</span>
            <button type="button" className={ui.linkMuted} disabled={!canEdit} onClick={() => update({ "weekend.always": always.filter((x) => x !== n) })} aria-label={`Remove ${n}`}>
              Remove
            </button>
          </div>
        ))}
      </div>
      {data && (
        <p className={styles.note}>
          {!data.ready ? "No newsletter is connected yet." : data.checkedAt ? `Newsletters last checked ${whenText(data.checkedAt)}.` : "Newsletters haven't been checked yet."}
        </p>
      )}
    </section>
  );
}
