"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { SyncEngine } from "@/client/sync/engine";
import { Icon } from "@/components/Icon";
import type { Look } from "@/shared/dashboard-time";
import type { RamadanInfo } from "@/shared/hijri";
import { GUEST_PIN_LENGTH, offAtText } from "@/shared/guest";
import { clockText, countdownText, nextPrayer, prayerRows } from "@/shared/prayer";
import type { PlanesResponse } from "@/shared/planes";
import type { Location, SettingValues } from "@/shared/settings";
import type { Viewer } from "@/shared/sync/types";
import { describeNow, type WeatherResponse } from "@/shared/weather";
import type { WeekendEvent } from "@/shared/weekend";
import styles from "./guest.module.css";
import { GuestPattern } from "./GuestPattern";
import { SkyBand } from "./SkyBand";
import { WeekendCard } from "./Weekend";
import { BigClock, dateLine, familyNames, salutation } from "./parts";

/**
 * The kitchen screen in guest mode: clock, date, a greeting, and weather and
 * prayer times if switched on. Nothing personal, and no lists: the server sends
 * none while guest mode is on. At night it dims to the clock and the next
 * prayer, and a tap only ever offers the PIN pad.
 */
export function GuestView({
  now,
  day,
  look,
  location,
  settings,
  viewer,
  weather,
  ramadan,
  planes,
  weekend,
  engine,
  marks,
  prompt,
  onTap,
}: {
  now: number;
  day: string;
  look: Look;
  location: Location | null;
  settings: SettingValues;
  viewer: Viewer | null;
  weather: WeatherResponse | null;
  ramadan: RamadanInfo | null;
  /** Null unless "Show planes to guests" is on (the server refuses otherwise). */
  planes: PlanesResponse | null;
  /** Empty unless "Show This weekend to guests" is on (the server refuses otherwise). */
  weekend: WeekendEvent[];
  engine: SyncEngine | null;
  marks: ReactNode;
  prompt: ReactNode;
  onTap: () => void;
}) {
  const [pinOpen, setPinOpen] = useState(false);
  const background = settings["guest.background"];
  const night = look === "night";
  const showPrayer = settings["guest.prayer"] && location !== null;
  const showWeather = settings["guest.weather"] && !!weather?.weather;
  const next = showPrayer ? nextPrayer(now, location!, settings) : null;

  const names = familyNames(viewer);
  const mark = settings["guest.mark"];
  const welcome = settings["guest.message"].trim() || (names ? `Welcome to the home of ${names}` : "Welcome");

  if (night) {
    return (
      <main
        className={styles.night}
        data-guest-bg={background}
        data-look="guest-night"
        onPointerDown={() => {
          onTap();
          setPinOpen(true);
        }}
      >
        <div className={styles.nightBody}>
          <BigClock now={now} className={styles.nightClock} />
          {next && (
            <p className={styles.nightNext}>
              {next.row.label} {clockText(next.row.at)}
            </p>
          )}
        </div>
        <div className={styles.marks}>{marks}</div>
        {prompt}
        {pinOpen && <PinPad engine={engine} viewer={viewer} onClose={() => setPinOpen(false)} />}
      </main>
    );
  }

  const w = weather?.weather;
  const desc = w ? describeNow(w.current, now, location) : null;
  return (
    <main className={styles.day} data-guest-bg={background} data-look="guest" onPointerDown={onTap}>
      {settings["guest.pattern"] && <GuestPattern background={background} />}
      <div className={styles.marks}>{marks}</div>
      <div className={styles.centre}>
        <p className={styles.date}>{dateLine(day, settings)}</p>
        <BigClock now={now} className={styles.clock} />
        <h1 className={styles.salutation}>
          {mark?.kind === "emoji" && (
            <span className={styles.emoji} aria-hidden>
              {mark.text}
            </span>
          )}
          {mark?.kind === "monogram" && (
            <span className={styles.monogram} aria-hidden>
              {mark.text}
            </span>
          )}
          {salutation(day, ramadan)}
        </h1>
        <p className={styles.welcome}>{welcome}</p>
      </div>

      {(showWeather || showPrayer) && (
        <div className={styles.cards}>
          {showWeather && w && desc && (
            <section className={styles.card} aria-label="Weather">
              <span className={styles.weatherNow}>
                <Icon name={desc.icon} size={40} />
                {w.current.temp}°
              </span>
              <span className={styles.cardText}>
                {desc.label}
                <br />H {w.today.high}° · L {w.today.low}°
              </span>
            </section>
          )}
          {showPrayer && next && (
            <section className={styles.prayerCard} aria-label="Prayer times">
              {prayerRows(next.day, location!, settings)
                .filter((r) => r.key !== "sunrise")
                .map((r) => {
                  const isNext = r.key === next.row.key;
                  return (
                    <span key={r.key} className={isNext ? styles.prayerNext : styles.prayer}>
                      <span className={styles.prayerName}>{r.label}</span>
                      <span className={styles.prayerTime}>{clockText(r.at)}</span>
                      {isNext && <span className={styles.prayerIn}>{countdownText(r.at.getTime() - now)}</span>}
                    </span>
                  );
                })}
            </section>
          )}
        </div>
      )}

      {weekend.length > 0 && (
        <div className={styles.weekend}>
          <WeekendCard picks={weekend} now={now} />
        </div>
      )}

      {settings["planes.showToGuests"] && planes && (
        <div className={styles.sky}>
          <SkyBand data={planes} />
        </div>
      )}

      <button
        type="button"
        className={styles.off}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setPinOpen(true)}
      >
        <Icon name="lock" size={18} />
        Guest mode
      </button>
      {prompt}
      {pinOpen && <PinPad engine={engine} viewer={viewer} onClose={() => setPinOpen(false)} />}
    </main>
  );
}

/** The PIN pad closes itself after this long untouched. */
const PIN_IDLE_MS = 60_000;

type PinMessage = { tone: "error" | "info"; text: string } | null;

/** Four digits to turn guest mode off on the kitchen screen. Wrong tries are limited by the server. */
export function PinPad({
  engine,
  viewer,
  onClose,
}: {
  engine: SyncEngine | null;
  viewer: Viewer | null;
  onClose: () => void;
}) {
  const [digits, setDigits] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<PinMessage>(null);
  const [lockedUntil, setLockedUntil] = useState(0);
  const pinSet = engine?.guest.pinSet ?? false;
  const names = familyNames(viewer).replace(" & ", "'s or ");
  const phones = names ? `${names}'s phone` : "a phone";

  // Close after a minute untouched. The timer restarts on every key.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const [touched, setTouched] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => close.current(), PIN_IDLE_MS);
    return () => clearTimeout(t);
  }, [touched]);

  const submit = useCallback(
    async (pin: string) => {
      if (!engine) return;
      setBusy(true);
      const res = await engine.guestRequest({ action: "off", pin });
      setBusy(false);
      setDigits("");
      if (res.ok) return close.current();
      const data = res.data ?? {};
      if (res.status === 0) return setMessage({ tone: "error", text: "Can't reach Home. Check the wifi and try again." });
      if (data.error === "wrong_pin") {
        const left = Number(data.triesLeft);
        return setMessage({ tone: "error", text: `That PIN didn't work. ${left} ${left === 1 ? "try" : "tries"} left.` });
      }
      if (data.error === "locked") {
        const ms = Number(data.retryInMs) || 15 * 60_000;
        setLockedUntil(Date.now() + ms);
        return setMessage({
          tone: "error",
          text: `Too many tries. Try again in ${Math.max(1, Math.ceil(ms / 60_000))} minutes, or turn guest mode off from ${phones}.`,
        });
      }
      if (data.error === "not_on") return close.current();
      setMessage({ tone: "error", text: "That didn't work. Try again." });
    },
    [engine, phones],
  );

  const press = (key: string) => {
    setTouched((n) => n + 1);
    if (busy || Date.now() < lockedUntil) return;
    if (key === "back") return setDigits((d) => d.slice(0, -1));
    if (digits.length >= GUEST_PIN_LENGTH) return;
    const next = digits + key;
    setDigits(next);
    if (message?.tone === "error" && !lockedUntil) setMessage(null);
    if (next.length === GUEST_PIN_LENGTH) void submit(next);
  };

  // A keyboard works too (handy on a laptop).
  const pressRef = useRef(press);
  useEffect(() => {
    pressRef.current = press;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) pressRef.current(e.key);
      else if (e.key === "Backspace") pressRef.current("back");
      else if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className={styles.scrim}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.pad} role="dialog" aria-modal="true" aria-labelledby="guest-pin-title">
        <h2 id="guest-pin-title" className={styles.padTitle}>
          Turn off guest mode
        </h2>
        {!pinSet ? (
          <>
            <p className={styles.padText}>
              No PIN has been set yet. Turn guest mode off from {phones} (Settings, then Guest mode), and set a PIN
              there to use this screen next time.
            </p>
            <button type="button" className={styles.padClose} onClick={onClose}>
              Close
            </button>
          </>
        ) : (
          <>
            <p className={styles.padText}>Enter the 4-digit PIN.</p>
            <div className={styles.dots} aria-label={`${digits.length} of 4 digits entered`} role="status">
              {Array.from({ length: GUEST_PIN_LENGTH }, (_, i) => (
                <span key={i} className={i < digits.length ? styles.dotOn : styles.dot} />
              ))}
            </div>
            <p className={message ? styles.padError : styles.padHint} role="alert">
              {message?.text ?? (busy ? "Checking…" : " ")}
            </p>
            <div className={styles.keys}>
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => (
                <button key={k} type="button" className={styles.key} onClick={() => press(k)} disabled={busy}>
                  {k}
                </button>
              ))}
              <button type="button" className={styles.keyText} onClick={onClose}>
                Cancel
              </button>
              <button type="button" className={styles.key} onClick={() => press("0")} disabled={busy}>
                0
              </button>
              <button type="button" className={styles.keyText} onClick={() => press("back")} aria-label="Delete">
                <Icon name="backspace" size={28} />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Asks before turning guest mode on from the kitchen screen. */
export function GuestConfirm({
  engine,
  settings,
  onClose,
}: {
  engine: SyncEngine | null;
  settings: SettingValues;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const offAt = settings["guest.offAt"];
  const shown = [settings["guest.weather"] && "the weather", settings["guest.prayer"] && "prayer times"].filter(Boolean);
  const ends = offAt
    ? `It turns off by itself at ${offAtText(offAt)}, at least 4 hours from now.`
    : "It stays on until someone turns it off.";
  useEffect(() => {
    const t = setTimeout(onClose, PIN_IDLE_MS);
    return () => clearTimeout(t);
  }, [onClose]);
  return (
    <div
      className={styles.scrim}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.pad} role="dialog" aria-modal="true" aria-labelledby="guest-on-title">
        <h2 id="guest-on-title" className={styles.padTitle}>
          Turn on guest mode?
        </h2>
        <p className={styles.padText}>
          This screen will show only the clock, a welcome{shown.length ? ` and ${shown.join(" and ")}` : ""}. Groceries
          and tasks are hidden until a phone or the PIN turns guest mode off. {ends}
        </p>
        {error && <p className={styles.padError}>Can&apos;t reach Home. Try again.</p>}
        <div className={styles.padActions}>
          <button type="button" className={styles.padClose} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.padPrimary}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const res = await engine?.guestRequest({ action: "on" });
              setBusy(false);
              if (res?.ok) onClose();
              else setError(true);
            }}
          >
            Turn on
          </button>
        </div>
      </div>
    </div>
  );
}
