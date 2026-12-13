"use client";

import { useClock } from "@/client/use-clock";
import { useSettings } from "@/client/use-settings";
import { BIN_KINDS, BIN_LABEL, binsText, nextCollection, nextTwoOn, type BinKind, type BinSchedule } from "@/shared/bins";
import { homeDate } from "@/shared/time";
import ui from "./ui.module.css";
import styles from "./GuestSettings.module.css";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const short = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const dayMonth = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Bin day, set once on a phone: the collection weekday, and for each bin
 * whether it goes weekly, fortnightly (and which week) or not at all.
 */
export function BinSettings() {
  const { settings, update, canEdit } = useSettings();
  const now = useClock(60_000);
  const schedule = settings["bins.schedule"];
  const today = now ? homeDate(now) : null;
  const save = (s: BinSchedule | null) => update({ "bins.schedule": s });
  const weeks = schedule && today ? nextTwoOn(today, schedule.weekday) : null;
  const next = schedule && today ? nextCollection(today, schedule) : null;

  const setBin = (kind: BinKind, value: string) => {
    if (!schedule || !weeks) return;
    const bins = { ...schedule.bins };
    if (value === "off") delete bins[kind];
    else if (value === "weekly") bins[kind] = { every: 1, from: weeks[0] };
    else bins[kind] = { every: 2, from: value === "next" ? weeks[1] : weeks[0] };
    save({ ...schedule, bins });
  };
  const valueOf = (kind: BinKind) => {
    const r = schedule?.bins[kind];
    if (!r || !weeks) return "off";
    if (r.every === 1) return "weekly";
    // Which of the next two collection days this fortnightly bin falls on.
    const gap = Math.round((Date.parse(weeks[0]) - Date.parse(r.from)) / 86_400_000);
    return ((gap % 14) + 14) % 14 === 0 ? "this" : "next";
  };

  return (
    <section className={ui.group} aria-labelledby="settings-bins">
      <h2 id="settings-bins" className={ui.groupHead}>
        Bin day
      </h2>
      <div className={ui.card}>
        <label className={styles.row}>
          <span className={styles.body}>
            <span className={styles.label}>Collection day</span>
            <span className={styles.hint}>
              {next ? `Next: ${binsText(next.kinds).toLowerCase()} on ${short(next.day)}` : "The kitchen screen reminds you the evening before"}
            </span>
          </span>
          <select
            name="bins-day"
            className={styles.time}
            value={schedule ? String(schedule.weekday) : ""}
            disabled={!canEdit}
            onChange={(e) => {
              if (e.target.value === "") return save(null);
              const weekday = Number(e.target.value);
              const [first] = today ? nextTwoOn(today, weekday) : [""];
              // A new weekday starts the usual Auckland pattern: rubbish and food scraps weekly, recycling fortnightly.
              save(
                schedule
                  ? { weekday, bins: Object.fromEntries(Object.entries(schedule.bins).map(([k, r]) => [k, { ...r!, from: first }])) }
                  : { weekday, bins: { rubbish: { every: 1, from: first }, recycling: { every: 2, from: first }, food: { every: 1, from: first } } },
              );
            }}
          >
            <option value="">Not set</option>
            {DAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
        </label>
        {schedule &&
          weeks &&
          BIN_KINDS.map((kind) => (
            <label key={kind} className={styles.stackRow}>
              <span className={styles.body}>
                <span className={styles.label}>{BIN_LABEL[kind]}</span>
              </span>
              <select
                name={`bins-${kind}`}
                className={styles.time}
                value={valueOf(kind)}
                disabled={!canEdit}
                onChange={(e) => setBin(kind, e.target.value)}
              >
                <option value="off">Not collected</option>
                <option value="weekly">Every week</option>
                <option value="this">Every 2nd week, next {dayMonth(weeks[0])}</option>
                <option value="next">Every 2nd week, next {dayMonth(weeks[1])}</option>
              </select>
            </label>
          ))}
      </div>
    </section>
  );
}
