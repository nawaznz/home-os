"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AZAN_WINDOW_MS, azanKeyFor, dueAzan } from "@/shared/dashboard-time";
import { prayerTimesFor } from "@/shared/prayer";
import type { Location, Prayer, SettingValues } from "@/shared/settings";
import { homeDate } from "@/shared/time";

/**
 * The kitchen screen's azan.
 *
 * - Every few seconds it compares the wall clock with today's times (one long
 *   timer would drift or be paused while the tab sleeps). It plays in every
 *   look, night included.
 * - Each prayer plays at most once a day. What has played is remembered on the
 *   device, so a reload (after a deploy) never plays it twice.
 * - A browser blocks sound after a page load until someone taps the screen.
 *   `sound` is then "locked": the screen shows a tap prompt and a small
 *   "Sound off" mark until someone taps.
 * - If the recording is missing, `sound` is "missing".
 */

export const AZAN_FILE = "/azan/azan.mp3";
export const AZAN_FAJR_FILE = "/azan/azan-fajr.mp3";
const CHECK_EVERY_MS = 5_000;
const PLAYED_KEY = "home-os:azan-played";

export type SoundState = "checking" | "locked" | "ready" | "missing";

/** 0.1 s of silence, for checking and unlocking sound without making any. */
function silentWav(): string {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(binary)}`;
}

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

const isBlocked = (err: unknown) => err instanceof DOMException && err.name === "NotAllowedError";

export function useAzan(location: Location | null, settings: SettingValues) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const silent = useRef<string>("");
  const [sound, setSound] = useState<SoundState>("checking");
  const [playing, setPlaying] = useState<Prayer | null>(null);
  const [hasFajrFile, setHasFajrFile] = useState(false);
  const latest = useRef({ location, settings });
  useEffect(() => {
    latest.current = { location, settings };
  });

  // One audio element for the life of the page: iPadOS lets it play later only if it was the one unlocked by a tap.
  useEffect(() => {
    const el = new Audio();
    el.preload = "auto";
    audio.current = el;
    silent.current = silentWav();
    const onEnded = () => setPlaying(null);
    el.addEventListener("ended", onEnded);

    let alive = true;
    (async () => {
      const exists = async (path: string) => {
        try {
          return (await fetch(path, { method: "HEAD", cache: "no-store" })).ok;
        } catch {
          return false;
        }
      };
      const [main, fajr] = await Promise.all([exists(AZAN_FILE), exists(AZAN_FAJR_FILE)]);
      if (!alive) return;
      setHasFajrFile(fajr);
      if (!main) return setSound("missing");
      el.src = silent.current;
      try {
        await el.play();
        if (alive) setSound("ready");
      } catch (err) {
        if (alive) setSound(isBlocked(err) ? "locked" : "ready");
      }
    })();
    return () => {
      alive = false;
      el.removeEventListener("ended", onEnded);
      el.pause();
    };
  }, []);

  /** Must run inside a tap. */
  const unlock = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    el.src = silent.current;
    el.play()
      .then(() => setSound((s) => (s === "missing" ? s : "ready")))
      .catch(() => setSound((s) => (s === "missing" ? s : "locked")));
  }, []);

  const stop = useCallback(() => {
    audio.current?.pause();
    setPlaying(null);
  }, []);

  useEffect(() => {
    const tick = () => {
      const el = audio.current;
      const { location: loc, settings: s } = latest.current;
      if (!el || !loc || sound === "missing" || sound === "checking") return;
      const now = Date.now();
      const day = homeDate(now);
      const today = prayerTimesFor(day, loc, s);
      const due = dueAzan(now, day, today, s, readPlayed());
      if (!due) return;
      if (sound === "locked") return; // The prompt is showing; a tap within the window still plays it.
      rememberPlayed(azanKeyFor(day, due));
      el.src = due === "fajr" && hasFajrFile ? AZAN_FAJR_FILE : AZAN_FILE;
      el.currentTime = 0;
      setPlaying(due);
      el.play().catch((err) => {
        setPlaying(null);
        if (isBlocked(err)) setSound("locked");
      });
    };
    tick();
    const timer = setInterval(tick, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [sound, hasFajrFile]);

  return { sound, unlock, playing, stop };
}

export { AZAN_WINDOW_MS };
