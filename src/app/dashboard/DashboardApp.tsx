"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { OVERLAY_DAYS_AHEAD } from "@/client/coming-up";
import { dueKey, dueLabel, sortedGroceries, todaysTasks } from "@/client/lists";
import { OURS_COLOUR, people, personById } from "@/client/people";
import { useAnnouncements, type AnnounceMark } from "@/client/use-announcements";
import { getSpeaker, useSound } from "@/client/sound";
import { SyncProvider, useSync } from "@/client/sync/react";
import { useAzan, type Playing, type SoundState } from "@/client/use-azan";
import { useClock } from "@/client/use-clock";
import { useSettings } from "@/client/use-settings";
import { useWakeLock } from "@/client/use-wake-lock";
import { useCalendar } from "@/client/use-calendar";
import { useLeave } from "@/client/use-leave";
import { leaveToShow } from "@/shared/leave";
import { countsText, everyText, kitchenPrompt } from "@/shared/shopping";
import { useUsual } from "@/client/use-usual";
import { usePlanes } from "@/client/use-planes";
import { useWeather } from "@/client/use-weather";
import { useWeekend } from "@/client/use-weekend";
import { useMusic } from "@/client/use-music";
import { FitList } from "@/components/FitList";
import { RenewalsStrip } from "./Renewals";
import { kitchenRenewals } from "@/shared/renewals";
import { Icon, type IconName } from "@/components/Icon";
import { QuickAddBox } from "@/components/QuickAddBox";
import type { QuickAddOutcome } from "@/client/use-quick-add";
import { DashboardSyncMark } from "@/components/SyncBadge";
import { Toast, type ToastState } from "@/components/Toast";
import { WordClamp } from "@/components/WordClamp";
import { inBriefHours, lookAt, previewLook, type Look } from "@/shared/dashboard-time";
import { binNotice, binsText, daysBetween, type BinNotice } from "@/shared/bins";
import { homeMinutes } from "@/shared/prayer";
import { ramadanInfo, type RamadanInfo } from "@/shared/hijri";
import { clockText, countdownText, nextPrayer, prayerRows, prayerTimesFor, type PrayerRow } from "@/shared/prayer";
import type { Location, SettingValues } from "@/shared/settings";
import type { Grocery, Task, Viewer } from "@/shared/sync/types";
import { addDaysToDate, homeDate } from "@/shared/time";
import { describeNow, describeWeather, type WeatherResponse } from "@/shared/weather";
import { picksFor, weekendOf } from "@/shared/weekend";
import styles from "./dashboard.module.css";
import { GuestConfirm, GuestView } from "./GuestView";
import { BinsCard, TodayCard } from "./Bins";
import { CalendarPanel, ComingUpList } from "./CalendarPanel";
import { SkyBand } from "./SkyBand";
import { FlightStrip } from "./FlightStrip";
import { stripFlights, type FlightView } from "@/shared/flights";
import { WEEKEND_COLUMN, WeekendCard, WeekendPicks } from "./Weekend";
import { HomeRoad, roadLanes } from "./HomeRoad";
import { MarkRow } from "./MarkRow";
import { MusicBar, MusicButton, MusicPanel } from "./Music";
import { BigClock, dateLine, greeting, shortDate } from "./parts";
import { guestActive } from "@/shared/guest";

export function DashboardApp() {
  return (
    <SyncProvider signInPath="/pair">
      <Dashboard />
    </SyncProvider>
  );
}

/** How long a tap on the night screen brings back the full view. */
const NIGHT_PEEK_MS = 2 * 60_000;
/** At most this many items in each list beside Coming up: as many as fit, up to five, the rest counted in the heading. */
const SIDE_ITEMS = 5;
/** Beside Coming up, the rows left out are counted in each list's heading ("· 2 more"), not on a row of their own. */
const SIDE_MORE_IN_TITLE = true;

/**
 * The kitchen screen (iPad mini, landscape, about 1133 × 744). It never
 * scrolls: lists show what fits, then "and N more". Panels for steps not built
 * yet (calendar, leave now, bins, planes, What's on) are left out entirely.
 * Data refreshes in place: the page reloads only for a new build.
 */
function Dashboard() {
  const { view, viewer, mutate, guest, engine, trips, renewals } = useSync();
  const { settings } = useSettings();
  const now = useClock(1000);
  const guestOn = now !== null && guestActive(guest, now);
  const location = settings.location;
  const weather = useWeather(location ? `${location.lat},${location.lon}` : null);
  const azan = useAzan(location, settings, guestOn);
  const unlocked = useSound();
  const household = people(viewer);
  // The calendar's flights, for landing announcements; filled in once the calendar has loaded (below).
  const voiceFlights = useRef<FlightView[]>([]);
  const announce = useAnnouncements({
    trips,
    nameOf: (id) => household.find((p) => p.id === id)?.name ?? null,
    settings,
    guestOn,
    azanPlaying: azan.playing !== null,
    soundReady: unlocked === "ready",
    flights: voiceFlights,
  });
  const [toast, setToast] = useState<ToastState>(null);
  const clearToast = useCallback(() => setToast(null), [setToast]);
  const [peekUntil, setPeekUntil] = useState(0);
  const [openList, setOpenList] = useState<ListKind | "calendar" | "weekend" | null>(null);
  const [askGuest, setAskGuest] = useState(false);
  const [tasksHidden, setTasksHidden] = useState(0);
  const [groceriesHidden, setGroceriesHidden] = useState(0);
  const wake = useWakeLock(true);
  // Songs: they start only from a tap here (or a test from Settings), and give way to every other sound.
  const music = useMusic(settings, unlocked);
  const [musicOpen, setMusicOpen] = useState(false);
  // Guest mode closes any open list, so it is not there when guest mode ends.
  if (guestOn && (openList || askGuest)) {
    setOpenList(null);
    setAskGuest(false);
  }

  const day = now ? homeDate(now) : null;
  const times = day && location ? prayerTimesFor(day, location, settings) : null;
  // An adult can preview a look from Settings for a few minutes.
  const preview = now ? previewLook(now, settings["dashboard.preview"]) : null;
  const timeLook: Look = times && now ? lookAt(now, times, settings["night.start"]) : "day";
  const baseLook: Look = preview === "ramadan" || preview === "morning" ? "day" : (preview ?? timeLook);
  // A tap on the night look shows the lists for a while; never in guest mode.
  const look: Look = baseLook === "night" && !guestOn && now !== null && now < peekUntil ? "evening" : baseLook;
  // Planes: not at night, and in guest mode only if the household allows it (the server checks too).
  const planes = usePlanes(
    settings["planes.enabled"] && !!location && look !== "night" && (!guestOn || settings["planes.showToGuests"]),
  );
  // The night look has no lists, so it closes an open one: it must not be there when the lists come back.
  if (look === "night" && openList) setOpenList(null);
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

  // Calendars: today and the next 13 days (the panel shows fewer), never in guest mode (the server sends nothing then either).
  const calendar = useCalendar(day && !guestOn ? day : null, day && !guestOn ? addDaysToDate(day, OVERLAY_DAYS_AHEAD) : null);
  // Landings to announce: never in guest mode (the server sends no calendar then either).
  useEffect(() => {
    voiceFlights.current = !guestOn && !calendar.data?.hidden ? (calendar.data?.flights ?? []) : [];
  });
  const leaveAll = useLeave(!guestOn && (calendar.data?.calendars.length ?? 0) > 0 && !calendar.data?.hidden);
  // What the household usually buys: never in guest mode (the server sends nothing then either).
  const usual = useUsual(day !== null && !guestOn);
  // This weekend: Thursday to Sunday, and in guest mode only if the household allows it (the server checks too).
  const weekend = useWeekend(!!now && weekendOf(now).cardDay && (!guestOn || settings["weekend.showToGuests"]));
  if (!now || !day) return <main className={styles.page} />;

  const picks = weekend.data ? picksFor(weekend.data.events, now) : [];

  // The morning brief: 6 to 9 am while the day look shows (or previewed from Settings). Never in guest mode.
  const brief =
    !guestOn &&
    look === "day" &&
    settings["brief.enabled"] &&
    (preview === "morning" || (preview === null && inBriefHours(now)));
  // Bins: "tonight" from 4 pm the day before, "today" until 9 am, and all week when a public holiday moves
  // the collection a day later. A preview of the morning shows today's, if any.
  const bins = binNotice(
    day,
    preview === "morning" ? 7 * 60 : homeMinutes(now),
    settings["bins.schedule"],
    settings["bins.later"],
  );

  const calendarOn = !guestOn && (calendar.data?.calendars.length ?? 0) > 0 && !calendar.data?.hidden;
  const allFlights = calendarOn ? (calendar.data?.flights ?? []) : [];
  // Leave now: the next event with a place, or in the morning brief each of today's (up to three).
  const leave = leaveToShow(leaveAll, brief, day);

  const azanOn = settings["azan.enabled"];
  // One tap unlocks every sound: the azan, the chime and the spoken announcement share one speaker.
  const unlockSound = () => getSpeaker().unlock();
  const onTap = () => {
    if (unlocked !== "ready") unlockSound();
    if (baseLook === "night" && !guestOn) setPeekUntil(Date.now() + NIGHT_PEEK_MS);
  };

  // Music: a button beside Guest mode; while it plays, a slim bar first on that line instead.
  const unlockForMusic = () => {
    if (unlocked !== "ready") unlockSound();
  };
  const musicOn = music.view.status !== "off";
  const musicLead = musicOn ? <MusicBar music={music} unlock={unlockForMusic} onOpen={() => setMusicOpen(true)} /> : null;
  const musicTail = musicOn ? null : <MusicButton music={music} unlock={unlockForMusic} />;
  const musicSheet = musicOpen && (
    <Overlay title="Music" icon="music_note" iconClassName={styles.iconCalendar} onClose={() => setMusicOpen(false)}>
      <MusicPanel music={music} unlock={unlockForMusic} onClose={() => setMusicOpen(false)} />
    </Overlay>
  );

  const previewUntil = preview ? settings["dashboard.preview"]!.until : null;
  const marks = (
    <StatusMarks
      sound={azan.sound}
      azanOn={azanOn}
      playing={azan.playing}
      onStop={azan.stop}
      announce={announce.mark}
      unlocked={unlocked}
      screenMaySleep={wake === "unavailable"}
      preview={preview && previewUntil ? `Preview: ${preview.charAt(0).toUpperCase()}${preview.slice(1)} look until ${clockText(previewUntil)}` : null}
    />
  );
  const testWaiting = settings["azan.test"] !== null && Math.abs(now - settings["azan.test"]) < 60_000;
  const announceTest = settings["announce.test"];
  const announceWaiting = (settings["announce.enabled"] && trips.length > 0) || (announceTest !== null && now - announceTest.at < 60_000);
  const prompt = (azanOn || testWaiting || announceWaiting) && unlocked === "locked" && <SoundPrompt onTap={unlockSound} />;

  if (guestOn) {
    return (
      <GuestView
        now={now}
        day={day}
        look={look}
        location={location}
        settings={settings}
        viewer={viewer}
        weather={weather}
        ramadan={ramadan}
        planes={planes}
        weekend={picks}
        engine={engine}
        marks={
          <>
            {musicLead}
            {marks}
            {musicTail}
          </>
        }
        prompt={
          <>
            {prompt}
            {musicSheet}
          </>
        }
        onTap={onTap}
      />
    );
  }

  if (look === "night") {
    return (
      <main className={styles.night} onPointerDown={onTap} data-look="night">
        <NightView now={now} day={day} location={location} settings={settings} weather={weather} bins={bins} />
        <div className={styles.nightRoad}>
          <HomeRoad trips={trips} people={household} now={now} compact />
        </div>
        <div className={styles.nightMarks}>
          {musicLead}
          {marks}
          {musicTail}
        </div>
        {prompt}
        {musicSheet}
      </main>
    );
  }

  const groceries = sortedGroceries(view).filter((g) => !g.checked);
  const tasks = todaysTasks(view, now);
  // Rego, WOF and the like due within a week or overdue: two short lines at the top of Tasks. Never in guest mode.
  const dueRenewals = guestOn ? [] : kitchenRenewals(renewals, day);
  // Beside Coming up: as many items as fit, up to five each.
  const listMax = calendarOn ? SIDE_ITEMS : undefined;
  const moreInTitle = calendarOn && SIDE_MORE_IN_TITLE;
  const roadShows = roadLanes(trips, household, now).length > 0;
  // A flight on the calendar takes the planes strip's place (and its corner of the road) while it shows.
  const flightsShown = stripFlights(allFlights, now);
  const sky = (side?: "left" | "right") =>
    flightsShown.length > 0 ? <FlightStrip shown={flightsShown} all={allFlights} people={household} now={now} inline={side} /> : <SkyBand data={planes} inline={side} />;

  // Before the shop, the same prompt as the phones' reminders.
  const prompted = usual.loaded
    ? kitchenPrompt(now, settings, { shopped: usual.shopped, open: usual.open, missing: usual.usual.length })
    : null;

  const groceriesPanel = (
    <section
      className={styles.panel}
      aria-labelledby="dash-groceries"
      onClick={(e) => openUnlessRow(e, () => setOpenList("groceries"))}
    >
      <h2 id="dash-groceries" className={styles.panelTitle}>
        <button type="button" className={styles.panelOpen} onClick={() => setOpenList("groceries")}>
          <Icon name="shopping_basket" size={28} className={styles.iconGroceries} />
          <span className={styles.titleText}>Groceries</span>
          {groceries.length > 0 && <span className={styles.count}>{groceries.length}</span>}
          {moreInTitle && groceries.length > 0 && groceriesHidden > 0 && <span className={styles.moreHead}>· {groceriesHidden} more</span>}
          <Icon name="open_in_full" size={20} className={styles.openIcon} label="Show the full list" />
        </button>
      </h2>
      {prompted && (
        <button type="button" className={styles.shopPrompt} onClick={() => setOpenList("groceries")}>
          <strong>{prompted}</strong>
          <span>{countsText(usual.open, usual.usual.length, true)}</span>
        </button>
      )}
      {groceries.length === 0 ? (
        <p className={styles.empty}>Nothing needed</p>
      ) : (
        <FitList
          items={groceries}
          keyOf={(g) => g.id}
          className={styles.list}
          moreClassName={styles.more}
          max={listMax}
          onHidden={moreInTitle ? setGroceriesHidden : undefined}
          onMore={() => setOpenList("groceries")}
          render={(g) => (
            <GroceryRow item={g} viewer={viewer} onTick={() => mutate({ type: "grocery.check", itemId: g.id, checked: true })} />
          )}
        />
      )}
    </section>
  );

  const tasksPanel = (
    <section
      className={styles.tasksPanel}
      aria-labelledby="dash-tasks"
      onClick={(e) => openUnlessRow(e, () => setOpenList("tasks"))}
    >
      <h2 id="dash-tasks" className={styles.panelTitle}>
        <button type="button" className={styles.panelOpen} onClick={() => setOpenList("tasks")}>
          <Icon name="check_circle" size={28} className={styles.iconTasks} />
          <span className={styles.titleText}>Tasks</span>
          {tasks.length > 0 && <span className={styles.count}>{tasks.length}</span>}
          {moreInTitle && tasks.length > 0 && tasksHidden > 0 && <span className={styles.moreHead}>· {tasksHidden} more</span>}
          <Icon name="open_in_full" size={20} className={styles.openIcon} label="Show the full list" />
        </button>
      </h2>
      <RenewalsStrip due={dueRenewals} day={day} />
      {tasks.length === 0 ? (
        <p className={styles.empty}>Nothing due today</p>
      ) : (
        <FitList
          items={tasks}
          keyOf={(t) => t.id}
          className={styles.list}
          moreClassName={styles.more}
          max={listMax}
          tighten={calendarOn}
          onHidden={moreInTitle ? setTasksHidden : undefined}
          onMore={() => setOpenList("tasks")}
          render={(t, roomy) => (
            <TaskLine
              task={t}
              titleLines={roomy ? 2 : 1}
              viewer={viewer}
              now={now}
              onDone={() => mutate({ type: "task.complete", taskId: t.id, dueOn: t.dueOn })}
            />
          )}
        />
      )}
    </section>
  );

  const weekendCard = picks.length > 0 && <WeekendCard picks={picks} now={now} onOpen={() => setOpenList("weekend")} />;

  return (
    <main className={styles.page} onPointerDown={onTap} data-look={look}>
      <aside className={styles.aside}>
        <Header now={now} day={day} viewer={viewer} settings={settings} ramadan={ramadan} weather={weather} hasLocation={!!location} />
        <div className={styles.marks}>
          {musicLead}
          {marks}
          {musicOn ? null : <MusicButton music={music} unlock={unlockForMusic} labelClassName={styles.guestLabel} />}
          {!musicOn && (
            <button
              type="button"
              className={styles.markGuest}
              aria-label="Guest mode"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setAskGuest(true)}
            >
              <Icon name="waving_hand" size={16} />
              <span className={styles.guestLabel}>Guest mode</span>
            </button>
          )}
        </div>
        {location ? (
          <PrayerList now={now} day={day} location={location} settings={settings} ramadan={ramadan} />
        ) : (
          <p className={styles.setup}>
            Set the home location on a phone (Settings, then Home location) to show prayer times and weather.
          </p>
        )}
      </aside>

      <div className={styles.main}>
        {/* With a car on the road, the plane rides in the road's top corner instead of a strip of its own. */}
        {!roadShows && sky()}
        <HomeRoad trips={trips} people={household} now={now} sky={sky} />
        {brief ? (
          (bins || weather?.weather) && (
            <div className={styles.briefRow}>
              {bins && <BinsCard notice={bins} large />}
              {weather?.weather && <TodayCard today={weather.weather.today} />}
            </div>
          )
        ) : (
          <div className={styles.topRow}>
            {bins && <BinsCard notice={bins} />}
            {ramadan?.active && location ? (
              <RamadanCard now={now} day={day} location={location} settings={settings} ramadan={ramadan} />
            ) : (
              weather?.weather && <Forecast weather={weather} />
            )}
          </div>
        )}

        {calendarOn && calendar.data ? (
          // Coming up wide on the left; a narrower column with tasks over groceries, three of each.
          <div className={styles.panelsCal}>
            <div className={`${styles.calCol} ${WEEKEND_COLUMN}`}>
              <CalendarPanel data={calendar.data} tasks={view.tasks} day={day} now={now} viewer={viewer} brief={brief} leave={leave} onOpen={() => setOpenList("calendar")} />
              {weekendCard}
            </div>
            <div className={dueRenewals.length > 0 ? styles.sideRenewals : styles.side}>
              {tasksPanel}
              {groceriesPanel}
            </div>
          </div>
        ) : (
          <div className={brief ? styles.panelsBrief : styles.panels}>
            {groceriesPanel}
            {tasksPanel}
          </div>
        )}

        {!(calendarOn && calendar.data) && weekendCard}

        <div className={styles.add}>
          <QuickAddBox
            variant="large"
            target="groceries"
            taskOwner="both"
            onOutcome={(o) => setToast({ id: Date.now(), message: o.message, undo: o.undo, error: o.error })}
          />
        </div>
      </div>
      {openList === "calendar" && calendarOn && calendar.data && (
        <Overlay title="Coming up" icon="calendar_month" iconClassName={styles.iconCalendar} onClose={() => setOpenList(null)}>
          <ComingUpList data={calendar.data} tasks={view.tasks} day={day} now={now} viewer={viewer} leave={leave} />
        </Overlay>
      )}
      {openList === "weekend" && (
        <Overlay title="This weekend" icon="celebration" iconClassName={styles.iconCalendar} onClose={() => setOpenList(null)}>
          <WeekendPicks picks={picks} onAdd={weekend.add} />
        </Overlay>
      )}
      {(openList === "groceries" || openList === "tasks") && (
        <ListOverlay
          kind={openList}
          now={now}
          usual={usual}
          onClose={() => setOpenList(null)}
          onOutcome={(o) => setToast({ id: Date.now(), message: o.message, undo: o.undo, error: o.error })}
        />
      )}
      {askGuest && <GuestConfirm engine={engine} settings={settings} onClose={() => setAskGuest(false)} />}
      {musicSheet}
      {prompt}
      <Toast toast={toast} onDone={clearToast} />
    </main>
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
  const desc = w ? describeNow(w.current, now, settings.location) : null;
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
                {r.label}
                {isNext ? (
                  <span className={styles.prayerCountdown}>{countdownText(r.at.getTime() - now)}</span>
                ) : (
                  ramadan?.active && r.key === "maghrib" && <span className={styles.prayerCountdown}>Iftar</span>
                )}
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
            <span className={styles.forecastLeft}>
              <span className={styles.forecastName}>{shortDate(d.date, { weekday: "short" })}</span>
              {d.rainChance !== null && (
                <span className={styles.forecastRain}>
                  <Icon name="water_drop" size={14} />
                  {d.rainChance}%
                </span>
              )}
            </span>
            <Icon name={desc.icon} size={32} label={desc.label} />
            <span className={styles.forecastTemps}>
              <span>{d.high}°</span>
              <span className={styles.forecastLow}>{d.low}°</span>
            </span>
          </div>
        );
      })}
    </section>
  );
}

function GroceryRow({ item, viewer, onTick }: { item: Grocery; viewer: Viewer | null; onTick: () => void }) {
  const by = personById(viewer, item.addedBy);
  return (
    <button className={item.checked ? styles.itemDone : styles.item} onClick={onTick} data-row aria-label={`${item.checked ? "Untick" : "Tick"} ${item.name}`}>
      <span className={item.checked ? styles.boxOn : styles.box} aria-hidden>
        {item.checked && <Icon name="check" size={18} />}
      </span>
      <WordClamp
        className={styles.itemName}
        text={item.name}
        after={item.quantity && <span className={styles.qty}> ({item.quantity})</span>}
      />
      {by && <span className={styles.dot} style={{ background: by.colour }} title={`Added by ${by.name}`} />}
    </button>
  );
}

function TaskLine({
  task,
  viewer,
  now,
  onDone,
  showDue = false,
  titleLines = 2,
}: {
  task: Task;
  /** Two lines where there is room; one where the list must tighten to fit. */
  titleLines?: number;
  viewer: Viewer | null;
  now: number;
  onDone: () => void;
  showDue?: boolean;
}) {
  const owner = task.owner === "both" ? null : personById(viewer, task.owner);
  const due = task.dueOn ? dueLabel(task.dueOn, task.dueAt, now) : null;
  // Today's list needn't say "Due today"; anything with a time, overdue, or (in the full list) later, says when.
  const when = due && (due.overdue || task.dueAt || (showDue && !due.today)) ? due.text : null;
  const ownerName = owner?.name ?? "Ours";
  return (
    <button className={styles.item} onClick={onDone} data-row aria-label={`Mark ${task.title} done (${ownerName})`}>
      <span className={styles.round} aria-hidden />
      <span className={styles.itemText}>
        <WordClamp className={styles.itemName} text={task.title} lines={titleLines} />
        {when && (
          <span className={due?.overdue ? styles.dueOverdue : styles.due}>
            {due?.overdue && <Icon name="error" size={16} />}
            <WordClamp text={when} />
          </span>
        )}
      </span>
      <span className={styles.badge} style={{ background: owner?.colour ?? OURS_COLOUR }} title={ownerName}>
        {owner?.badge ?? "Us"}
      </span>
    </button>
  );
}

/** Short, so the notes fit on one line; the full wording is the note's title. */
const SILENT_TEXT: Record<"stale" | "off" | "quiet" | "guest", { short: string; full: string }> = {
  stale: { short: "Skipped: too late", full: "Announcement skipped: too late" },
  off: { short: "Silent: turned off", full: "Announcement silent: turned off" },
  quiet: { short: "Silent: quiet hours", full: "Announcement silent: quiet hours" },
  guest: { short: "Silent: guest mode", full: "Announcement silent: guest mode" },
};

function StatusMarks({
  sound,
  azanOn,
  playing,
  onStop,
  announce,
  unlocked,
  preview,
  screenMaySleep,
}: {
  sound: SoundState;
  azanOn: boolean;
  playing: Playing;
  onStop: () => void;
  announce: AnnounceMark;
  unlocked: string;
  preview: string | null;
  /** The screen wake lock is not held (unsupported, refused or dropped), so the iPad's own Auto-Lock decides. */
  screenMaySleep: boolean;
}) {
  return (
    <MarkRow className={styles.markRow} chipClassName={styles.markMore}>
      {preview && <span className={styles.markPreview}>{preview}</span>}
      {playing && (
        <button className={styles.markPlaying} onClick={onStop}>
          <Icon name="volume_up" size={16} />
          {playing === "test" ? "Test azan" : "Azan"} playing · tap to stop
        </button>
      )}
      {announce?.kind === "playing" && !playing && (
        <span className={styles.markPlaying} role="status">
          <Icon name="campaign" size={16} />
          Announcing
        </span>
      )}
      {announce?.kind === "failed" && (
        <span className={styles.markFailed} role="alert" title="The announcement could not be heard. See Settings, Announcements.">
          <Icon name="error" size={16} />
          Announcement failed: {announce.why}
        </span>
      )}
      {announce?.kind === "silent" && (
        <span className={styles.markOff} role="status" title={SILENT_TEXT[announce.why].full} aria-label={SILENT_TEXT[announce.why].full}>
          <Icon name="campaign" size={16} />
          {SILENT_TEXT[announce.why].short}
        </span>
      )}
      {(azanOn || announce) && sound !== "missing" && unlocked === "locked" && (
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
      {screenMaySleep && (
        <span className={styles.markOff} title="The screen wake lock isn't held. Check Auto-Lock and Low Power Mode (SPEC.md, iPad setup).">
          <Icon name="bedtime" size={16} />
          Screen may sleep
        </span>
      )}
      <DashboardSyncMark className={styles.markOff} buttonClassName={styles.markFailed} />
    </MarkRow>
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
  bins,
}: {
  now: number;
  day: string;
  location: Location | null;
  settings: SettingValues;
  weather: WeatherResponse | null;
  bins: BinNotice | null;
}) {
  const next = location ? nextPrayer(now, location, settings) : null;
  const w = weather?.weather;
  const desc = w ? describeNow(w.current, now, location) : null;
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
      {bins?.when === "tonight" && (
        <p className={styles.nightBins}>
          <Icon name="recycling" size={24} />
          Bins out tonight: {binsText(bins.kinds).toLowerCase()}
        </p>
      )}
      {/* The usual bins-out night in a week the collection moved: say not tonight. */}
      {bins?.when === "later" && daysBetween(day, bins.day) === 2 && (
        <p className={styles.nightBins}>
          <Icon name="recycling" size={24} />
          Not tonight: bins out tomorrow night, collected {shortDate(bins.day, { weekday: "long" })}
        </p>
      )}
      <p className={styles.nightHint}>Tap to see the lists</p>
    </div>
  );
}

type ListKind = "groceries" | "tasks";

/** A tap on a panel opens its full list, unless it landed on a row (which ticks it). */
function openUnlessRow(e: MouseEvent, open: () => void) {
  if ((e.target as Element).closest("[data-row], button")) return;
  open();
}

/** How long an overlay stays open with nobody touching it. */
const OVERLAY_IDLE_MS = 2 * 60_000;

/**
 * A full list over the dashboard: groceries, tasks, Coming up or This weekend. It scrolls
 * (the dashboard behind it never does) and closes itself after two minutes
 * without a touch. Like the dashboard, it never has private tasks.
 */
function Overlay({
  title,
  icon,
  iconClassName,
  onClose,
  footer,
  children,
}: {
  title: string;
  icon: IconName;
  iconClassName: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // The parent re-renders every second (the clock), so keep the latest onClose
  // in a ref: the idle timer must restart only on a touch, never on a render.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  const touched = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => close.current(), OVERLAY_IDLE_MS);
  }, []);

  useEffect(() => {
    touched();
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => (e.key === "Escape" ? close.current() : touched());
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [touched]);

  return (
    <div className={styles.scrim} onPointerDown={touched}>
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-labelledby="dash-sheet-title">
        <div className={styles.sheetHead}>
          <h2 id="dash-sheet-title" className={styles.panelTitle}>
            <Icon name={icon} size={28} className={iconClassName} />
            {title}
          </h2>
          <button ref={closeRef} type="button" className={styles.close} onClick={onClose}>
            <Icon name="close" size={24} />
            Close
          </button>
        </div>
        <div className={styles.sheetBody} onScroll={touched}>
          {children}
        </div>
        {footer && <div className={styles.sheetAdd}>{footer}</div>}
      </div>
    </div>
  );
}

/** The full grocery or task list, to read, tick and add. */
function ListOverlay({
  kind,
  now,
  usual,
  onClose,
  onOutcome,
}: {
  kind: ListKind;
  now: number;
  usual: ReturnType<typeof useUsual>;
  onClose: () => void;
  onOutcome: (o: QuickAddOutcome) => void;
}) {
  const { view, viewer, mutate } = useSync();
  let body: ReactNode;
  if (kind === "groceries") {
    const all = sortedGroceries(view);
    const open = all.filter((g) => !g.checked);
    const ticked = all.filter((g) => g.checked);
    const row = (g: Grocery) => (
      <li key={g.id}>
        <GroceryRow
          item={g}
          viewer={viewer}
          onTick={() => mutate({ type: "grocery.check", itemId: g.id, checked: !g.checked })}
        />
      </li>
    );
    body = (
      <>
        {usual.usual.length > 0 && (
          <>
            <h3 className={styles.sheetSection}>Usually buy around now</h3>
            <ul className={styles.sheetList}>
              {usual.usual.map((u) => (
                <li key={u.key} className={styles.usualRow}>
                  <span className={styles.itemText}>
                    <WordClamp className={styles.itemName} text={u.name} />
                    <span className={styles.due}>{everyText(u.everyDays)}</span>
                  </span>
                  <button type="button" className={styles.usualQuiet} onClick={() => void usual.choose("stop", u)} aria-label={`Stop suggesting ${u.name}`}>
                    Stop suggesting
                  </button>
                  <button type="button" className={styles.usualQuiet} onClick={() => void usual.choose("skip", u)} aria-label={`Not this week: ${u.name}`}>
                    Not this week
                  </button>
                  <button type="button" className={styles.usualAdd} onClick={() => usual.add(u)} aria-label={`Add ${u.name}`}>
                    <Icon name="add" size={22} />
                    Add
                  </button>
                </li>
              ))}
            </ul>
            <h3 className={styles.sheetSection}>On the list</h3>
          </>
        )}
        {open.length === 0 && <p className={styles.empty}>Nothing needed</p>}
        <ul className={styles.sheetList}>{open.map(row)}</ul>
        {ticked.length > 0 && (
          <>
            <h3 className={styles.sheetSection}>Ticked</h3>
            <ul className={styles.sheetList}>{ticked.map(row)}</ul>
          </>
        )}
      </>
    );
  } else {
    const today = todaysTasks(view, now);
    const todayIds = new Set(today.map((t) => t.id));
    const later = Object.values(view.tasks)
      .filter((t) => t.deletedAt === null && !t.done && t.private !== true && !todayIds.has(t.id))
      .sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || a.createdAt - b.createdAt);
    const row = (t: Task) => (
      <li key={t.id}>
        <TaskLine
          task={t}
          viewer={viewer}
          now={now}
          showDue
          onDone={() => mutate({ type: "task.complete", taskId: t.id, dueOn: t.dueOn })}
        />
      </li>
    );
    body = (
      <>
        <h3 className={styles.sheetSection}>Today</h3>
        {today.length === 0 ? <p className={styles.empty}>Nothing due today</p> : <ul className={styles.sheetList}>{today.map(row)}</ul>}
        {later.length > 0 && (
          <>
            <h3 className={styles.sheetSection}>Coming up</h3>
            <ul className={styles.sheetList}>{later.map(row)}</ul>
          </>
        )}
      </>
    );
  }

  return (
    <Overlay
      title={kind === "groceries" ? "Groceries" : "Tasks"}
      icon={kind === "groceries" ? "shopping_basket" : "check_circle"}
      iconClassName={kind === "groceries" ? styles.iconGroceries : styles.iconTasks}
      onClose={onClose}
      footer={<QuickAddBox variant="large" target={kind} taskOwner="both" onOutcome={onOutcome} />}
    >
      {body}
    </Overlay>
  );
}
