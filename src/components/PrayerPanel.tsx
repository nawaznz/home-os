"use client";

import { useClock } from "@/client/use-clock";
import { useSettings } from "@/client/use-settings";
import { eidAlAdha, eidAlFitr, hijriFor, hijriText, ramadanInfo } from "@/shared/hijri";
import { clockText, countdownText, nextPrayer, prayerRows } from "@/shared/prayer";
import {
  METHOD_LABEL,
  METHODS,
  azanKey,
  offsetKey,
  TIMES,
  type Method,
  type PrayerTime,
  type SettingValues,
  type SettingsPatch,
} from "@/shared/settings";
import { homeDate } from "@/shared/time";
import { Icon } from "./Icon";
import ui from "./ui.module.css";
import styles from "./PrayerPanel.module.css";

const TIME_LABEL: Record<PrayerTime, string> = {
  fajr: "Fajr",
  sunrise: "Sunrise",
  dhuhr: "Dhuhr",
  asr: "Asr",
  maghrib: "Maghrib",
  isha: "Isha",
};

function longDate(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

/**
 * The phone's prayer screen: today's times, the kitchen screen's azan
 * switches, the Hijri and Eid nudges, Ramadan mode and the timetable settings.
 * Prayer times are shown only; nothing here records whether anyone prayed.
 */
export function PrayerPanel({ onSetLocation }: { onSetLocation: () => void }) {
  const { settings, update, canEdit } = useSettings();
  const now = useClock(30_000);
  if (!now) return null;
  const day = homeDate(now);
  const location = settings.location;
  const hijri = hijriText(hijriFor(day, settings["hijri.adjust"]));

  return (
    <div className={styles.stack}>
      {location ? (
        <TodayCard now={now} day={day} hijri={hijri} settings={settings} update={update} canEdit={canEdit} />
      ) : (
        <div className={ui.cardPadded}>
          <p className={styles.text}>Set the home location to work out prayer times for where you live.</p>
          <button className={`${ui.button} ${ui.wide}`} onClick={onSetLocation}>
            <Icon name="location_on" size={18} />
            Set home location
          </button>
        </div>
      )}

      <section className={ui.group} aria-labelledby="prayer-azan">
        <h2 id="prayer-azan" className={ui.groupHead}>
          Azan on the kitchen screen
        </h2>
        <div className={ui.card}>
          <SwitchRow
            label="Play the azan"
            hint="Plays at each prayer switched on above. Volume, a short version and a test are in Settings."
            on={settings["azan.enabled"]}
            disabled={!canEdit}
            onChange={(v) => update({ "azan.enabled": v })}
          />
        </div>
      </section>

      <section className={ui.group} aria-labelledby="prayer-calendar">
        <h2 id="prayer-calendar" className={ui.groupHead}>
          Hijri calendar
        </h2>
        <div className={ui.card}>
          <Nudge
            label="Hijri date"
            value={hijri}
            hint="Move a day if the local moon sighting differs."
            nudge={settings["hijri.adjust"]}
            disabled={!canEdit}
            onChange={(n) => update({ "hijri.adjust": n })}
          />
          <EidRow day={day} settings={settings} update={update} canEdit={canEdit} />
          <div className={styles.row}>
            <span className={styles.rowLabel}>Ramadan look</span>
            <div className={ui.chips} role="group" aria-label="Ramadan look">
              {(["auto", "on", "off"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={settings["ramadan.mode"] === m}
                  className={settings["ramadan.mode"] === m ? ui.chipOn : ui.chip}
                  disabled={!canEdit}
                  onClick={() => update({ "ramadan.mode": m })}
                >
                  {m === "auto" ? "In Ramadan" : m === "on" ? "On" : "Off"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className={ui.group} aria-labelledby="prayer-timetable">
        <h2 id="prayer-timetable" className={ui.groupHead}>
          Timetable
        </h2>
        <div className={ui.card}>
          <label className={styles.row}>
            <span className={styles.rowLabel}>Method</span>
            <select name="method"
              className={styles.select}
              value={settings["prayer.method"]}
              disabled={!canEdit}
              onChange={(e) => update({ "prayer.method": e.target.value as Method })}
            >
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.row}>
            <span className={styles.rowLabel}>Asr</span>
            <div className={ui.chips} role="group" aria-label="Asr">
              {(["hanafi", "shafi"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={settings["prayer.asr"] === a}
                  className={settings["prayer.asr"] === a ? ui.chipOn : ui.chip}
                  disabled={!canEdit}
                  onClick={() => update({ "prayer.asr": a })}
                >
                  {a === "hanafi" ? "Hanafi (later)" : "Shafi'i (earlier)"}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className={styles.note}>Minutes to add or take away, to match your mosque&apos;s timetable.</p>
        <div className={ui.card}>
          {TIMES.map((t) => (
            <Stepper
              key={t}
              label={TIME_LABEL[t]}
              value={settings[offsetKey(t)]}
              disabled={!canEdit}
              onChange={(v) => update({ [offsetKey(t)]: v } as SettingsPatch)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function TodayCard({
  now,
  day,
  hijri,
  settings,
  update,
  canEdit,
}: {
  now: number;
  day: string;
  hijri: string;
  settings: SettingValues;
  update: (p: SettingsPatch) => void;
  canEdit: boolean;
}) {
  const location = settings.location!;
  const next = nextPrayer(now, location, settings);
  const rows = prayerRows(next.day, location, settings);
  const ramadan = ramadanInfo(day, settings);
  return (
    <>
      <div className={styles.next}>
        <p className={styles.nextLabel}>Next prayer</p>
        <p className={styles.nextName}>
          {next.row.label} <span className={styles.nextTime}>{clockText(next.row.at)}</span>
        </p>
        <p className={styles.nextIn}>{countdownText(next.row.at.getTime() - now)}</p>
        <p className={styles.nextMeta}>
          {longDate(day)} · {hijri}
          {ramadan.active && ramadan.dayNumber ? ` · Ramadan day ${ramadan.dayNumber}` : ""}
        </p>
      </div>

      <section className={ui.group} aria-labelledby="prayer-today">
        <h2 id="prayer-today" className={ui.groupHead}>
          {next.day === day ? "Today" : "Tomorrow"} · {location.label}
        </h2>
        <div className={ui.card}>
          <ul className={ui.list}>
            {rows.map((r) => (
              <li key={r.key} className={r.key === next.row.key ? styles.timeRowNext : styles.timeRow}>
                <span className={r.key === "sunrise" ? styles.sunrise : styles.timeName}>{r.label}</span>
                <span className={styles.time}>{clockText(r.at)}</span>
                {r.azan === null ? (
                  <span className={styles.switchGap} />
                ) : (
                  <Switch
                    label={`Azan for ${r.label}`}
                    on={r.azan}
                    disabled={!canEdit || !settings["azan.enabled"]}
                    onChange={(v) => update({ [azanKey(r.key as Exclude<typeof r.key, "sunrise">)]: v } as SettingsPatch)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
        <p className={styles.note}>The switches choose which prayers play the azan on the kitchen screen.</p>
      </section>
    </>
  );
}

function EidRow({
  day,
  settings,
  update,
  canEdit,
}: {
  day: string;
  settings: SettingValues;
  update: (p: SettingsPatch) => void;
  canEdit: boolean;
}) {
  const fitr = eidAlFitr(day, settings);
  const adha = eidAlAdha(day, settings);
  const value = [fitr && `al-Fitr ${longDate(fitr)}`, adha && `al-Adha ${longDate(adha)}`].filter(Boolean).join(" · ");
  return (
    <Nudge
      label="Eid expected"
      value={value || "Not known yet"}
      hint="Move Eid a day once the moon is sighted."
      nudge={settings["eid.adjust"]}
      disabled={!canEdit}
      onChange={(n) => update({ "eid.adjust": n })}
    />
  );
}

function Nudge({
  label,
  value,
  hint,
  nudge,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  hint: string;
  nudge: -1 | 0 | 1;
  disabled: boolean;
  onChange: (n: -1 | 0 | 1) => void;
}) {
  return (
    <div className={styles.rowTall}>
      <div className={styles.rowBody}>
        <span className={styles.rowLabel}>{label}</span>
        <span className={styles.rowValue}>{value}</span>
        <span className={styles.rowHint}>{hint}</span>
      </div>
      <div className={ui.chips} role="group" aria-label={`${label}: move by a day`}>
        {([-1, 0, 1] as const).map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={nudge === n}
            className={nudge === n ? ui.chipOn : ui.chip}
            disabled={disabled}
            onClick={() => onChange(n)}
          >
            {n === 0 ? "0" : n > 0 ? "+1" : "−1"}
          </button>
        ))}
      </div>
    </div>
  );
}

function Stepper({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (v: number) => void;
}) {
  const text = value === 0 ? "No change" : `${value > 0 ? "+" : "−"}${Math.abs(value)} min`;
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}</span>
      <div className={styles.stepper}>
        <button
          type="button"
          className={ui.iconButton}
          aria-label={`${label} one minute earlier`}
          disabled={disabled || value <= -30}
          onClick={() => onChange(value - 1)}
        >
          <Icon name="remove" size={20} />
        </button>
        <span className={styles.stepValue} aria-live="polite">
          {text}
        </span>
        <button
          type="button"
          className={ui.iconButton}
          aria-label={`${label} one minute later`}
          disabled={disabled || value >= 30}
          onClick={() => onChange(value + 1)}
        >
          <Icon name="add" size={20} />
        </button>
      </div>
    </div>
  );
}

function SwitchRow({
  label,
  hint,
  on,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  on: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className={styles.rowTall}>
      <div className={styles.rowBody}>
        <span className={styles.rowLabel}>{label}</span>
        <span className={styles.rowHint}>{hint}</span>
      </div>
      <Switch label={label} on={on} disabled={disabled} onChange={onChange} />
    </div>
  );
}

export function Switch({
  label,
  on,
  disabled,
  onChange,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={on ? styles.switchOn : styles.switch}
      onClick={() => onChange(!on)}
    >
      <span className={styles.knob} />
    </button>
  );
}
