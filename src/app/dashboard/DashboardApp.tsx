"use client";

import { useCallback, useEffect, useState } from "react";
import { dueLabel, sortedGroceries, todaysTasks } from "@/client/lists";
import { OURS_COLOUR, people, personById } from "@/client/people";
import { SyncProvider, useSync } from "@/client/sync/react";
import { useAzan, type Playing, type SoundState } from "@/client/use-azan";
import { useClock } from "@/client/use-clock";
import { useSettings } from "@/client/use-settings";
import { useWakeLock } from "@/client/use-wake-lock";
import { useWeather } from "@/client/use-weather";
import { FitList } from "@/components/FitList";
import { Icon } from "@/components/Icon";
import { QuickAddBox } from "@/components/QuickAddBox";
import { SyncBadge } from "@/components/SyncBadge";
import { Toast, type ToastState } from "@/components/Toast";
import { lookAt, previewLook, type Look } from "@/shared/dashboard-time";
import { hijriFor, hijriText, ramadanInfo, type RamadanInfo } from "@/shared/hijri";
import { clockText, countdownText, isFriday, nextPrayer, prayerRows, prayerTimesFor, type PrayerRow } from "@/shared/prayer";
import type { Location, SettingValues } from "@/shared/settings";
import type { Grocery, Task, Viewer } from "@/shared/sync/types";
import { addDaysToDate, homeDate } from "@/shared/time";
import { describeWeather, type WeatherResponse } from "@/shared/weather";
import styles from "./dashboard.module.css";

export function DashboardApp() {
  return (
    <SyncProvider signInPath="/pair">
      <Dashboard />
    </SyncProvider>
  );
}

/** How long a tap on the night screen brings back the full view. */
const NIGHT_PEEK_MS = 2 * 60_000;

/**
 * The kitchen screen (iPad mini, landscape, about 1133 × 744). It never
 * scrolls: lists show what fits, then "and N more". Panels for steps not built
 * yet (calendar, leave now, bins, planes, What's on) are left out entirely.
 * Data refreshes in place: the page reloads only for a new build.
 */
function Dashboard() {
  const { view, viewer, mutate } = useSync();
  const { settings } = useSettings();
  const now = useClock(1000);
  const location = settings.location;
  const weather = useWeather(location ? `${location.lat},${location.lon}` : null);
  const azan = useAzan(location, settings);
  const [toast, setToast] = useState<ToastState>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const [peekUntil, setPeekUntil] = useState(0);
  useWakeLock(true);

  const day = now ? homeDate(now) : null;
  const times = day && location ? prayerTimesFor(day, location, settings) : null;
  // An adult can preview a look from Settings for a few minutes.
  const preview = now ? previewLook(now, settings["dashboard.preview"]) : null;
  const timeLook: Look = times && now ? lookAt(now, times, settings["night.start"]) : "day";
  const baseLook: Look = preview === "ramadan" ? "day" : (preview ?? timeLook);
  const look: Look = baseLook === "night" && now !== null && now < peekUntil ? "evening" : baseLook;
  const ramadan = day
    ? ramadanInfo(day, preview === "ramadan" ? { ...settings, "ramadan.mode": "on" } : settings)
    : null;

  // Light by day, dark in the evening and at night, whatever the iPad's own setting.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = look === "day" ? "light" : "dark";
    return () => {
      delete root.dataset.theme;
    };
  }, [look]);

  if (!now || !day) return <main className={styles.page} />;

  const azanOn = settings["azan.enabled"];
  const onTap = () => {
    if (azan.sound === "locked") azan.unlock();
    if (baseLook === "night") setPeekUntil(Date.now() + NIGHT_PEEK_MS);
  };

  const previewUntil = preview ? settings["dashboard.preview"]!.until : null;
  const marks = (
    <StatusMarks
      sound={azan.sound}
      azanOn={azanOn}
      playing={azan.playing}
      onStop={azan.stop}
      preview={preview && previewUntil ? `Preview: ${preview.charAt(0).toUpperCase()}${preview.slice(1)} look until ${clockText(previewUntil)}` : null}
    />
  );
  const testWaiting = settings["azan.test"] !== null && Math.abs(now - settings["azan.test"]) < 60_000;
  const prompt = (azanOn || testWaiting) && azan.sound === "locked" && <SoundPrompt onTap={azan.unlock} />;

  if (look === "night") {
    return (
      <main className={styles.night} onPointerDown={onTap} data-look="night">
        <NightView now={now} day={day} location={location} settings={settings} weather={weather} />
        <div className={styles.nightMarks}>{marks}</div>
        {prompt}
      </main>
    );
  }

  const groceries = sortedGroceries(view).filter((g) => !g.checked);
  const tasks = todaysTasks(view, now);

  return (
    <main className={styles.page} onPointerDown={onTap} data-look={look}>
      <aside className={styles.aside}>
        <Header now={now} day={day} viewer={viewer} settings={settings} ramadan={ramadan} weather={weather} hasLocation={!!location} />
        <div className={styles.marks}>{marks}</div>
        {location ? (
          <PrayerList now={now} day={day} location={location} settings={settings} ramadan={ramadan} />
        ) : (
          <p className={styles.setup}>
            Set the home location on a phone (Settings, then Home location) to show prayer times and weather.
          </p>
        )}
      </aside>

      <div className={styles.main}>
        <div className={styles.topRow}>
          {ramadan?.active && location ? (
            <RamadanCard now={now} day={day} location={location} settings={settings} ramadan={ramadan} />
          ) : (
            weather?.weather && <Forecast weather={weather} />
          )}
        </div>

        <div className={styles.panels}>
          <section className={styles.panel} aria-labelledby="dash-groceries">
            <h2 id="dash-groceries" className={styles.panelTitle}>
              <Icon name="shopping_basket" size={28} className={styles.iconGroceries} />
              Groceries
              {groceries.length > 0 && <span className={styles.count}>{groceries.length}</span>}
            </h2>
            {groceries.length === 0 ? (
              <p className={styles.empty}>Nothing needed</p>
            ) : (
              <FitList
                items={groceries}
                keyOf={(g) => g.id}
                className={styles.list}
                moreClassName={styles.more}
                render={(g) => (
                  <GroceryRow
                    item={g}
                    viewer={viewer}
                    onTick={() => mutate({ type: "grocery.check", itemId: g.id, checked: true })}
                  />
                )}
              />
            )}
          </section>

          <section className={styles.panel} aria-labelledby="dash-tasks">
            <h2 id="dash-tasks" className={styles.panelTitle}>
              <Icon name="check_circle" size={28} className={styles.iconTasks} />
              Tasks
              {tasks.length > 0 && <span className={styles.count}>{tasks.length}</span>}
            </h2>
            {tasks.length === 0 ? (
              <p className={styles.empty}>Nothing due today</p>
            ) : (
              <FitList
                items={tasks}
                keyOf={(t) => t.id}
                className={styles.list}
                moreClassName={styles.more}
                render={(t) => (
                  <TaskLine
                    task={t}
                    viewer={viewer}
                    now={now}
                    onDone={() => mutate({ type: "task.complete", taskId: t.id, dueOn: t.dueOn })}
                  />
                )}
              />
            )}
          </section>
        </div>

        <div className={styles.add}>
          <QuickAddBox
            variant="large"
            target="groceries"
            taskOwner="both"
            onOutcome={(o) => setToast({ id: Date.now(), message: o.message, undo: o.undo, error: o.error })}
          />
        </div>
      </div>
      {prompt}
      <Toast toast={toast} onDone={clearToast} />
    </main>
  );
}

function greeting(day: string, viewer: Viewer | null, ramadan: RamadanInfo | null) {
  const names = viewer ? people(viewer).map((p) => p.name) : [];
  const to = names.length ? `, ${names.join(" & ")}` : "";
  if (ramadan?.eid === day) return `Eid Mubarak${to}`;
  if (ramadan?.active) return `Ramadan Mubarak${to}`;
  if (isFriday(day)) return `Jumu'ah Mubarak${to}`;
  return `Assalamu Alaikum${to}`;
}

function shortDate(day: string, opts: Intl.DateTimeFormatOptions) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-NZ", { ...opts, timeZone: "UTC" });
}

function dateLine(day: string, s: SettingValues) {
  const g = shortDate(day, { weekday: "short", day: "numeric", month: "short" });
  return `${g} · ${hijriText(hijriFor(day, s["hijri.adjust"]))}`;
}

function BigClock({ now, className }: { now: number; className: string }) {
  const [time, half] = clockText(now).split(" ");
  return (
    <p className={className}>
      <span>{time}</span>
      <span className={styles.ampm}>{half}</span>
    </p>
  );
}

function Header({
  now,
  day,
  viewer,
  settings,
  ramadan,
  weather,
  hasLocation,
}: {
  now: number;
  day: string;
  viewer: Viewer | null;
  settings: SettingValues;
  ramadan: RamadanInfo | null;
  weather: WeatherResponse | null;
  hasLocation: boolean;
}) {
  const w = weather?.weather;
  const desc = w ? describeWeather(w.current.code, w.current.isDay) : null;
  return (
    <header className={styles.header}>
      <p className={styles.date}>{dateLine(day, settings)}</p>
      <p className={styles.greeting}>{greeting(day, viewer, ramadan)}</p>
      <BigClock now={now} className={styles.clock} />
      {w && desc && (
        <div className={styles.weatherNow}>
          <span className={styles.temp}>
            <Icon name={desc.icon} size={36} />
            {w.current.temp}°
          </span>
          <span className={styles.weatherText}>
            {desc.label} · H {w.today.high}° L {w.today.low}°
            {w.today.rainChance !== null && ` · ${w.today.rainChance}% rain`}
            {w.stale && <span className={styles.stale}> · as of {clockText(w.fetchedAt)}</span>}
          </span>
        </div>
      )}
      {hasLocation && !w && weather && <p className={styles.weatherText}>Weather unavailable</p>}
    </header>
  );
}

function PrayerList({
  now,
  day,
  location,
  settings,
  ramadan,
}: {
  now: number;
  day: string;
  location: Location;
  settings: SettingValues;
  ramadan: RamadanInfo | null;
}) {
  const next = nextPrayer(now, location, settings);
  // After Isha the list moves on to tomorrow, with Fajr highlighted.
  const shownDay = next.day;
  const rows = prayerRows(shownDay, location, settings);
  return (
    <section className={styles.prayers} aria-labelledby="dash-prayers">
      <h2 id="dash-prayers" className={styles.prayersTitle}>
        {shownDay === day ? "Prayer times" : "Tomorrow"}
        <span className={styles.prayersNote}>{settings["azan.enabled"] ? "Azan on" : "Azan off"}</span>
      </h2>
      <ul className={styles.prayerList}>
        {rows.map((r) => {
          const isNext = r.key === next.row.key;
          const cls = isNext ? styles.prayerNext : r.key === "sunrise" ? styles.prayerSunrise : styles.prayer;
          return (
            <li key={r.key} className={cls}>
              <span className={styles.prayerName}>
                {prayerLabel(r, ramadan)}
                {isNext && <span className={styles.prayerCountdown}>{countdownText(r.at.getTime() - now)}</span>}
              </span>
              <span className={styles.prayerTime}>{clockText(r.at)}</span>
              <AzanMark row={r} azanOn={settings["azan.enabled"]} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function prayerLabel(r: PrayerRow, ramadan: RamadanInfo | null) {
  if (ramadan?.active && r.key === "maghrib") return "Maghrib · Iftar";
  return r.label;
}

function AzanMark({ row, azanOn }: { row: PrayerRow; azanOn: boolean }) {
  if (row.azan === null) return <span className={styles.azanMark} aria-hidden />;
  const on = azanOn && row.azan;
  return (
    <span className={styles.azanMark} aria-label={on ? "Azan on" : "Azan muted"} role="img">
      <Icon name={on ? "volume_up" : "volume_off"} size={20} />
    </span>
  );
}

function RamadanCard({
  now,
  day,
  location,
  settings,
  ramadan,
}: {
  now: number;
  day: string;
  location: Location;
  settings: SettingValues;
  ramadan: RamadanInfo;
}) {
  const today = prayerTimesFor(day, location, settings);
  const tomorrow = prayerTimesFor(addDaysToDate(day, 1), location, settings);
  const beforeFajr = now < today.fajr.getTime();
  const fasting = !beforeFajr && now < today.maghrib.getTime();
  const suhoor = beforeFajr ? today.fajr : tomorrow.fajr;
  const headline = fasting
    ? `Iftar ${countdownText(today.maghrib.getTime() - now)}`
    : `Suhoor ends ${countdownText(suhoor.getTime() - now)}`;
  return (
    <article className={styles.ramadan} aria-label="Ramadan">
      <div>
        <p className={styles.ramadanDay}>
          {ramadan.dayNumber ? `Ramadan · day ${ramadan.dayNumber} of ${ramadan.daysInMonth ?? 30}` : "Ramadan"}
        </p>
        <p className={styles.ramadanHeadline}>{headline}</p>
      </div>
      <div className={styles.ramadanTimes}>
        <span>
          <span className={styles.ramadanLabel}>{beforeFajr ? "Suhoor ends" : "Suhoor ends tomorrow"}</span>
          <span className={styles.ramadanTime}>{clockText(suhoor)}</span>
        </span>
        <span>
          <span className={styles.ramadanLabel}>Iftar</span>
          <span className={styles.ramadanTime}>{clockText(today.maghrib)}</span>
        </span>
        {ramadan.eid && (
          <span>
            <span className={styles.ramadanLabel}>Eid al-Fitr expected</span>
            <span className={styles.ramadanTime}>{shortDate(ramadan.eid, { weekday: "short", day: "numeric", month: "short" })}</span>
          </span>
        )}
      </div>
    </article>
  );
}

function Forecast({ weather }: { weather: WeatherResponse }) {
  const w = weather.weather!;
  return (
    <section className={styles.forecast} aria-label="Next three days">
      {w.days.map((d) => {
        const desc = describeWeather(d.code);
        return (
          <div key={d.date} className={styles.forecastDay}>
            <span className={styles.forecastName}>{shortDate(d.date, { weekday: "short" })}</span>
            <Icon name={desc.icon} size={28} label={desc.label} />
            <span className={styles.forecastTemps}>
              {d.high}° <span className={styles.forecastLow}>{d.low}°</span>
            </span>
            {d.rainChance !== null && (
              <span className={styles.forecastRain}>
                <Icon name="water_drop" size={14} />
                {d.rainChance}%
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
}

function GroceryRow({ item, viewer, onTick }: { item: Grocery; viewer: Viewer | null; onTick: () => void }) {
  const by = personById(viewer, item.addedBy);
  return (
    <button className={styles.item} onClick={onTick} aria-label={`Tick ${item.name}`}>
      <span className={styles.box} aria-hidden />
      <span className={styles.itemName}>
        {item.name}
        {item.quantity && <span className={styles.qty}> ({item.quantity})</span>}
      </span>
      {by && <span className={styles.dot} style={{ background: by.colour }} title={`Added by ${by.name}`} />}
    </button>
  );
}

function TaskLine({ task, viewer, now, onDone }: { task: Task; viewer: Viewer | null; now: number; onDone: () => void }) {
  const owner = task.owner === "both" ? null : personById(viewer, task.owner);
  const due = task.dueOn ? dueLabel(task.dueOn, now) : null;
  return (
    <button className={styles.item} onClick={onDone} aria-label={`Mark ${task.title} done`}>
      <span className={styles.round} aria-hidden />
      <span className={styles.itemName}>
        {task.title}
        {due?.overdue && <span className={styles.overdue}> · overdue</span>}
      </span>
      <span className={styles.tag} style={{ background: owner?.colour ?? OURS_COLOUR }}>
        {owner?.name ?? "Ours"}
      </span>
    </button>
  );
}

function StatusMarks({
  sound,
  azanOn,
  playing,
  onStop,
  preview,
}: {
  sound: SoundState;
  azanOn: boolean;
  playing: Playing;
  onStop: () => void;
  preview: string | null;
}) {
  return (
    <>
      {preview && <span className={styles.markPreview}>{preview}</span>}
      {playing && (
        <button className={styles.markPlaying} onClick={onStop}>
          <Icon name="volume_up" size={16} />
          {playing === "test" ? "Test azan" : "Azan"} playing · tap to stop
        </button>
      )}
      {azanOn && sound === "locked" && (
        <span className={styles.markOff}>
          <Icon name="volume_off" size={16} />
          Sound off
        </span>
      )}
      {azanOn && sound === "missing" && (
        <span className={styles.markOff}>
          <Icon name="volume_off" size={16} />
          No azan recording
        </span>
      )}
      <SyncBadge />
    </>
  );
}

function SoundPrompt({ onTap }: { onTap: () => void }) {
  return (
    <button className={styles.soundPrompt} onClick={onTap}>
      <Icon name="volume_up" size={32} />
      <span>
        <strong>Tap to turn on sound for the azan</strong>
        <span className={styles.soundPromptHint}>The browser blocks sound until someone taps the screen.</span>
      </span>
    </button>
  );
}

function NightView({
  now,
  day,
  location,
  settings,
  weather,
}: {
  now: number;
  day: string;
  location: Location | null;
  settings: SettingValues;
  weather: WeatherResponse | null;
}) {
  const next = location ? nextPrayer(now, location, settings) : null;
  const w = weather?.weather;
  const desc = w ? describeWeather(w.current.code, w.current.isDay) : null;
  return (
    <div className={styles.nightBody}>
      <p className={styles.date}>{dateLine(day, settings)}</p>
      <BigClock now={now} className={styles.nightClock} />
      {next && (
        <p className={styles.nightNext}>
          {next.row.label} {clockText(next.row.at)} · {countdownText(next.row.at.getTime() - now)}
        </p>
      )}
      {w && desc && (
        <p className={styles.nightWeather}>
          <Icon name={desc.icon} size={24} />
          {w.current.temp}° · {desc.label}
        </p>
      )}
      <p className={styles.nightHint}>Tap to see the lists</p>
    </div>
  );
}
