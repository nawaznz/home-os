"use client";

import { useEffect, useState } from "react";
import { useSettings } from "@/client/use-settings";
import type { PlanesResponse } from "@/shared/planes";
import { Switch } from "./PrayerPanel";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

const RADII = [2, 4, 8, 12, 16, 25];
const ALTITUDES = [0, 500, 1000, 2000, 5000, 10000];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Phone settings for planes overhead on the kitchen screen. */
export function PlaneSettings() {
  const { settings, update, canEdit } = useSettings();
  const enabled = settings["planes.enabled"];
  const [tally, setTally] = useState<number | null>(null);

  // Today's tally, asked once when the card opens.
  useEffect(() => {
    if (!enabled || !settings.location) return;
    let alive = true;
    fetch("/api/planes", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<PlanesResponse>) : null))
      .then((b) => alive && b && setTally(b.tally))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [enabled, settings.location]);

  const radius = settings["planes.radiusKm"];
  const minAlt = settings["planes.minAltitudeFt"];
  return (
    <section className={ui.group} aria-labelledby="settings-planes">
      <h2 id="settings-planes" className={ui.groupHead}>
        Planes overhead
      </h2>
      <div className={ui.card}>
        <div className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Show planes on the kitchen screen</span>
            <span className={styles.hint}>
              {!settings.location
                ? "Set the home location first"
                : enabled && tally !== null
                  ? `${tally} ${tally === 1 ? "plane" : "planes"} seen today`
                  : "Airline, aircraft and route of planes passing near home"}
            </span>
          </span>
          <Switch label="Show planes" on={enabled} disabled={!canEdit} onChange={(v) => update({ "planes.enabled": v })} />
        </div>
        {enabled && (
          <>
            <label className={styles.row}>
              <span className={styles.body}>
                <span className={styles.label}>Distance from home</span>
              </span>
              <select
                name="planes-radius"
                className={styles.time}
                value={RADII.includes(radius) ? radius : 8}
                disabled={!canEdit}
                onChange={(e) => update({ "planes.radiusKm": Number(e.target.value) })}
              >
                {RADII.map((r) => (
                  <option key={r} value={r}>
                    {r} km
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.row}>
              <span className={styles.body}>
                <span className={styles.label}>Lowest altitude</span>
                <span className={styles.hint}>Leaves out planes on the ground and low circuits</span>
              </span>
              <select
                name="planes-min-altitude"
                className={styles.time}
                value={ALTITUDES.includes(minAlt) ? minAlt : 500}
                disabled={!canEdit}
                onChange={(e) => update({ "planes.minAltitudeFt": Number(e.target.value) })}
              >
                {ALTITUDES.map((a) => (
                  <option key={a} value={a}>
                    {a === 0 ? "Any" : `${a.toLocaleString("en-NZ")} ft`}
                  </option>
                ))}
              </select>
            </label>
            <div className={styles.row}>
              <span className={styles.body}>
                <span className={styles.label}>Quiet hours</span>
                <span className={styles.hint}>No planes shown or looked up</span>
              </span>
            </div>
            <div className={styles.subRow}>
              <input
                name="planes-quiet-start"
                aria-label="Quiet from"
                className={styles.time}
                type="time"
                value={settings["planes.quietStart"]}
                disabled={!canEdit}
                onChange={(e) => HHMM.test(e.target.value) && update({ "planes.quietStart": e.target.value })}
              />
              <span className={styles.hint}>to</span>
              <input
                name="planes-quiet-end"
                aria-label="Quiet until"
                className={styles.time}
                type="time"
                value={settings["planes.quietEnd"]}
                disabled={!canEdit}
                onChange={(e) => HHMM.test(e.target.value) && update({ "planes.quietEnd": e.target.value })}
              />
            </div>
            <div className={styles.row}>
              <span className={styles.body}>
                <span className={styles.label}>Show planes to guests</span>
                <span className={styles.hint}>In guest mode, planes are hidden unless this is on</span>
              </span>
              <Switch
                label="Show planes to guests"
                on={settings["planes.showToGuests"]}
                disabled={!canEdit}
                onChange={(v) => update({ "planes.showToGuests": v })}
              />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
