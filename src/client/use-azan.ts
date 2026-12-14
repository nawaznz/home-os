"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AZAN_WINDOW_MS, azanKeyFor, dueAzan, dueTest, testKeyFor } from "@/shared/dashboard-time";
import { prayerTimesFor } from "@/shared/prayer";
import type { Location, Prayer, SettingValues } from "@/shared/settings";
import { homeDate } from "@/shared/time";
import { getSpeaker, useSound, type Speaker, type SoundState as UnlockState } from "./sound";

/**
 * The kitchen screen's azan.
 *
 * - Every few seconds it compares the wall clock with today's times (one long
 *   timer would drift or be paused while the tab sleeps). It plays in every
 *   look, night included.
 * - Each prayer plays at most once a day. What has played is remembered on the
 *   device, so a reload (after a deploy) never plays it twice. A "Test azan
 *   now" from a phone plays once, within a minute.
 * - It plays through the page's one speaker (src/client/sound.ts), shared
 *   with the announcements. A browser blocks sound after a page load until
 *   someone taps the screen: `sound` is then "locked", and the screen shows a
 *   tap prompt and a small "Sound off" mark until someone taps.
 * - The short version plays about 30 seconds and fades out over the last 4.
 * - If the recording is missing, `sound` is "missing".
 */

/** One recording for all five prayers: see SPEC.md (Step 2a) for its source and licence. */
export const AZAN_FILE = "/azan/azan.mp3";
const CHECK_EVERY_MS = 5_000;
const PLAYED_KEY = "home-os:azan-played";
export const SHORT_MS = 30_000;
const FADE_MS = 4_000;

export type SoundState = UnlockState | "missing";
export type Playing = Prayer | "test" | null;

function readPlayed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(PLAYED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function rememberPlayed(key: string) {
  const keys = [...readPlayed(), key].slice(-20);
  try {
    localStorage.setItem(PLAYED_KEY, JSON.stringify(keys));
  } catch {
    // Private mode: it may play again after a reload, within the few-minute window only.
  }
}

/** `guestOn`: guest mode is showing; the azan then follows the "Mute azan in guest mode" setting. */
export function useAzan(location: Location | null, settings: SettingValues, guestOn = false) {
  const speaker = useRef<Speaker | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const unlocked = useSound();
  const [missing, setMissing] = useState(false);
  const sound: SoundState = missing ? "missing" : unlocked;
  const [playing, setPlaying] = useState<Playing>(null);
  const latest = useRef({ location, settings, guestOn });
  useEffect(() => {
    latest.current = { location, settings, guestOn };
  });

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  const setLevel = useCallback((level: number) => speaker.current?.setLevel(level), []);

  useEffect(() => {
    speaker.current = getSpeaker();
    let alive = true;
    fetch(AZAN_FILE, { method: "HEAD", cache: "no-store" })
      .then((r) => alive && setMissing(!r.ok))
      .catch(() => alive && setMissing(true));
    return () => {
      alive = false;
      clearTimers();
      speaker.current?.stop("azan");
    };
  }, []);

  const stop = useCallback(() => {
    clearTimers();
    speaker.current?.stop("azan");
    setPlaying(null);
  }, []);

  const start = useCallback(
    (what: Exclude<Playing, null>) => {
      const sp = speaker.current;
      if (!sp) return;
      const s = latest.current.settings;
      const level = s["azan.volume"] / 100;
      clearTimers();
      setPlaying(what);
      // An announcement being said is replaced; it goes back in its queue.
      sp.play("azan", AZAN_FILE, level, () => {
        clearTimers();
        setPlaying(null);
      });
      if (!s["azan.short"]) return;
      // Fade out over the last few seconds, then stop.
      const steps = 20;
      for (let i = 1; i <= steps; i++) {
        timers.current.push(setTimeout(() => setLevel(level * (1 - i / steps)), SHORT_MS - FADE_MS + (FADE_MS * i) / steps));
      }
      timers.current.push(setTimeout(() => stop(), SHORT_MS + 100));
    },
    [setLevel, stop],
  );

  // A volume change while it plays takes effect at once (unless it is fading out).
  const volume = settings["azan.volume"];
  useEffect(() => {
    if (playing && timers.current.length === 0) setLevel(volume / 100);
  }, [volume, playing, setLevel]);

  useEffect(() => {
    const tick = () => {
      if (!speaker.current || sound === "missing" || sound === "checking" || speaker.current.owner() === "azan") return;
      const { location: loc, settings: s, guestOn: guest } = latest.current;
      const now = Date.now();
      const played = readPlayed();
      // If sound is locked the prompt is showing; a tap within the window still plays it.
      const testAt = s["azan.test"];
      if (testAt !== null && dueTest(now, testAt, played)) {
        if (sound === "locked") return;
        rememberPlayed(testKeyFor(testAt));
        return start("test");
      }
      if (!loc) return;
      const day = homeDate(now);
      const due = dueAzan(now, day, prayerTimesFor(day, loc, s), s, played, guest);
      if (!due || sound === "locked") return;
      rememberPlayed(azanKeyFor(day, due));
      start(due);
    };
    tick();
    const timer = setInterval(tick, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [sound, start]);

  return { sound, playing, stop };
}

export { AZAN_WINDOW_MS };
