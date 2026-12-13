"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AZAN_WINDOW_MS, azanKeyFor, dueAzan, dueTest, testKeyFor } from "@/shared/dashboard-time";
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
 *   device, so a reload (after a deploy) never plays it twice. A "Test azan
 *   now" from a phone plays once, within a minute.
 * - A browser blocks sound after a page load until someone taps the screen.
 *   `sound` is then "locked": the screen shows a tap prompt and a small
 *   "Sound off" mark until someone taps.
 * - Volume: iPad Safari ignores an audio element's volume, so there the sound
 *   goes through a Web Audio gain, set up inside the unlocking tap. Elsewhere
 *   the element's own volume is used.
 * - The short version plays about 30 seconds and fades out over the last 4.
 * - If the recording is missing, `sound` is "missing".
 */

/** One recording for all five prayers: see SPEC.md (Step 2a) for its source and licence. */
export const AZAN_FILE = "/azan/azan.mp3";
const CHECK_EVERY_MS = 5_000;
const PLAYED_KEY = "home-os:azan-played";
export const SHORT_MS = 30_000;
const FADE_MS = 4_000;

export type SoundState = "checking" | "locked" | "ready" | "missing";
export type Playing = Prayer | "test" | null;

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

/** iPad Safari reports volume 1 whatever it is set to. */
function volumeIsWritable(el: HTMLAudioElement) {
  const before = el.volume;
  el.volume = 0.5;
  const ok = Math.abs(el.volume - 0.5) < 0.01;
  el.volume = before;
  return ok;
}

type Graph = { ctx: AudioContext; gain: GainNode };

/** `guestOn`: guest mode is showing; the azan then follows the "Mute azan in guest mode" setting. */
export function useAzan(location: Location | null, settings: SettingValues, guestOn = false) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const graph = useRef<Graph | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const silent = useRef<string>("");
  const [sound, setSound] = useState<SoundState>("checking");
  const [playing, setPlaying] = useState<Playing>(null);
  const latest = useRef({ location, settings, guestOn });
  useEffect(() => {
    latest.current = { location, settings, guestOn };
  });

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  const setLevel = useCallback((level: number) => {
    const v = Math.max(0, Math.min(1, level));
    if (graph.current) graph.current.gain.gain.value = v;
    else if (audio.current) audio.current.volume = v;
  }, []);

  // One audio element for the life of the page: iPadOS lets it play later only if it was the one unlocked by a tap.
  useEffect(() => {
    const el = new Audio();
    el.preload = "auto";
    audio.current = el;
    silent.current = silentWav();
    const onEnded = () => {
      clearTimers();
      setPlaying(null);
    };
    el.addEventListener("ended", onEnded);

    let alive = true;
    (async () => {
      let exists = false;
      try {
        exists = (await fetch(AZAN_FILE, { method: "HEAD", cache: "no-store" })).ok;
      } catch {
        exists = false;
      }
      if (!alive) return;
      if (!exists) return setSound("missing");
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
      clearTimers();
      el.removeEventListener("ended", onEnded);
      el.pause();
      void graph.current?.ctx.close().catch(() => {});
    };
  }, []);

  /** Must run inside a tap. Unlocks sound, and on iPad sets up the volume control. */
  const unlock = useCallback(() => {
    const el = audio.current;
    if (!el) return;
    if (!graph.current && !volumeIsWritable(el)) {
      try {
        const AC =
          window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AC();
        const gain = ctx.createGain();
        ctx.createMediaElementSource(el).connect(gain).connect(ctx.destination);
        graph.current = { ctx, gain };
      } catch {
        // No Web Audio: it plays at full volume.
      }
    }
    void graph.current?.ctx.resume().catch(() => {});
    if (!el.paused) return; // Never interrupt a playing azan.
    el.src = silent.current;
    el.play()
      .then(() => setSound((s) => (s === "missing" ? s : "ready")))
      .catch(() => setSound((s) => (s === "missing" ? s : "locked")));
  }, []);

  const stop = useCallback(() => {
    clearTimers();
    audio.current?.pause();
    setPlaying(null);
  }, []);

  const start = useCallback(
    (what: Exclude<Playing, null>) => {
      const el = audio.current;
      if (!el) return;
      const s = latest.current.settings;
      const level = s["azan.volume"] / 100;
      clearTimers();
      el.src = AZAN_FILE;
      el.currentTime = 0;
      setLevel(level);
      if (graph.current && graph.current.ctx.state !== "running") void graph.current.ctx.resume().catch(() => {});
      setPlaying(what);
      el.play()
        .then(() => {
          if (!s["azan.short"]) return;
          // Fade out over the last few seconds, then stop.
          const steps = 20;
          for (let i = 1; i <= steps; i++) {
            timers.current.push(
              setTimeout(() => setLevel(level * (1 - i / steps)), SHORT_MS - FADE_MS + (FADE_MS * i) / steps),
            );
          }
          timers.current.push(setTimeout(() => stop(), SHORT_MS + 100));
        })
        .catch((err) => {
          setPlaying(null);
          if (isBlocked(err)) setSound("locked");
        });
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
      const el = audio.current;
      if (!el || sound === "missing" || sound === "checking" || !el.paused) return;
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

  return { sound, unlock, playing, stop };
}

export { AZAN_WINDOW_MS };
