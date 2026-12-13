"use client";

import { useState } from "react";
import { useClock } from "@/client/use-clock";
import { useSettings } from "@/client/use-settings";
import { PREVIEW_MS, previewLook } from "@/shared/dashboard-time";
import { clockText } from "@/shared/prayer";
import { PREVIEW_LOOKS, type PreviewLook } from "@/shared/settings";
import { Icon } from "./Icon";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./AzanSettings.module.css";

const LOOK_LABEL: Record<PreviewLook, string> = { morning: "Morning", day: "Day", evening: "Evening", night: "Night", ramadan: "Ramadan" };

/** The kitchen screen's azan: volume, short version, a test, and where the recording comes from. */
export function AzanSettings() {
  const { settings, update, canEdit } = useSettings();
  const [draft, setDraft] = useState<number | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const volume = draft ?? settings["azan.volume"];
  const commit = () => {
    if (draft !== null && draft !== settings["azan.volume"]) update({ "azan.volume": draft });
    setDraft(null);
  };

  return (
    <section className={ui.group} aria-labelledby="settings-azan">
      <h2 id="settings-azan" className={ui.groupHead}>
        Azan
      </h2>
      <div className={ui.card}>
        <label className={styles.row}>
          <span className={styles.label}>Volume</span>
          <input name="azan-volume"
            className={styles.slider}
            type="range"
            min={10}
            max={100}
            step={10}
            value={volume}
            disabled={!canEdit}
            onChange={(e) => setDraft(Number(e.target.value))}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
          <span className={styles.value}>{volume}%</span>
        </label>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Short version</span>
            <span className={styles.hint}>About 30 seconds, fading out</span>
          </span>
          <Switch
            label="Short version"
            on={settings["azan.short"]}
            disabled={!canEdit}
            onChange={(v) => update({ "azan.short": v })}
          />
        </div>
        <div className={styles.foot}>
          <button
            className={`${ui.secondary} ${ui.wide}`}
            disabled={!canEdit}
            onClick={() => {
              const at = Date.now();
              update({ "azan.test": at });
              setSentAt(at);
            }}
          >
            <Icon name="volume_up" size={18} />
            Test azan now
          </button>
          {sentAt && (
            <p className={styles.hint} role="status">
              Sent at {clockText(sentAt)}. The kitchen screen plays it within a few seconds, at this volume. If it
              shows &ldquo;Sound off&rdquo;, tap the screen within a minute.
            </p>
          )}
        </div>
      </div>
      <p className={styles.credit}>
        Azan recording by{" "}
        <a href="https://commons.wikimedia.org/wiki/User:Atcovi" target="_blank" rel="noreferrer">
          Atcovi
        </a>
        , from{" "}
        <a
          href="https://commons.wikimedia.org/wiki/File:The_Adhan_-_Muslim_Call_to_Prayer_-_Aaqib_Azeez.mp3"
          target="_blank"
          rel="noreferrer"
        >
          Wikimedia Commons
        </a>
        , licensed{" "}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
          CC BY-SA 4.0
        </a>{" "}
        (also marked CC0). Played unaltered.
      </p>
    </section>
  );
}

/** Shows a look on the kitchen screen for a few minutes, to check it without waiting for the time of day. */
export function LookPreview() {
  const { settings, update, canEdit } = useSettings();
  const now = useClock(5_000);
  const current = settings["dashboard.preview"];
  const active = now ? previewLook(now, current) : null;
  return (
    <div className={styles.preview}>
      <span className={styles.body}>
        <span className={styles.label}>Preview a look</span>
        <span className={styles.hint}>
          {active && current
            ? `Showing ${LOOK_LABEL[active].toLowerCase()} on the kitchen screen until ${clockText(current.until)}`
            : "Shows it on the kitchen screen for 10 minutes"}
        </span>
      </span>
      <div className={ui.chips} role="group" aria-label="Preview a look">
        {PREVIEW_LOOKS.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={active === l}
            className={active === l ? ui.chipOn : ui.chip}
            disabled={!canEdit}
            onClick={() => update({ "dashboard.preview": { look: l, until: Date.now() + PREVIEW_MS } })}
          >
            {LOOK_LABEL[l]}
          </button>
        ))}
        {active && (
          <button
            type="button"
            className={ui.chip}
            disabled={!canEdit}
            onClick={() => update({ "dashboard.preview": null })}
          >
            Back to live
          </button>
        )}
      </div>
    </div>
  );
}
