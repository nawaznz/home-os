"use client";

import { useCallback, useEffect, useRef } from "react";
import { announcementsFrom, enqueue, interrupted, step, type Announcement } from "@/shared/announce";
import type { SettingValues } from "@/shared/settings";
import type { Trip } from "@/shared/trips";

/**
 * Says trip announcements on the kitchen screen: a soft chime, then the
 * browser's own speech, in an NZ or UK English voice where there is one.
 * The rules (azan first, quiet hours, guest mode, stale news) are in
 * src/shared/announce.ts; this plays what they allow.
 *
 * Sound needs the same tap as the azan: `unlock` runs inside that tap. It
 * resumes the chime's audio and says nothing (an empty utterance), which
 * Safari needs before it will speak later without a tap.
 *
 * What has been said (or dropped) is remembered on the device, so a reload
 * after a deploy never says it twice.
 */

const HEARD_KEY = "home-os:announced";
const CHECK_EVERY_MS = 1_000;
const CHIME_MS = 1_100;

function readHeard(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(HEARD_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function rememberHeard(keys: string[]) {
  if (keys.length === 0) return;
  const all = [...readHeard(), ...keys].slice(-40);
  try {
    localStorage.setItem(HEARD_KEY, JSON.stringify(all));
  } catch {
    // Private mode: it may be said again after a reload, while still news.
  }
}

/** An NZ voice, else a UK one, else any English one, else the default. */
export function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const by = (test: (lang: string) => boolean) => voices.find((v) => test(v.lang.replace("_", "-").toLowerCase()));
  return by((l) => l === "en-nz") ?? by((l) => l === "en-gb") ?? by((l) => l === "en-au") ?? by((l) => l.startsWith("en")) ?? null;
}

type Options = {
  trips: Trip[];
  nameOf: (userId: string) => string | null;
  settings: SettingValues;
  guestOn: boolean;
  /** The azan (or its test) is playing now. */
  azanPlaying: boolean;
  /** Sound was unlocked by a tap (the azan's state). */
  soundReady: boolean;
};

export function useAnnouncements(opts: Options) {
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });
  const queue = useRef<Announcement[]>([]);
  const current = useRef<Announcement | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const supported = typeof window !== "undefined" && "speechSynthesis" in window;

  const finish = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    current.current = null;
  }, []);

  /** Inside the unlocking tap. */
  const unlock = useCallback(() => {
    try {
      if (!audio.current) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audio.current = new AC();
      }
      void audio.current.resume().catch(() => {});
    } catch {
      // No Web Audio: no chime, speech only.
    }
    if (supported && !current.current) {
      const silent = new SpeechSynthesisUtterance(" ");
      silent.volume = 0;
      window.speechSynthesis.speak(silent);
    }
  }, [supported]);

  const chime = useCallback((level: number) => {
    const ctx = audio.current;
    if (!ctx || ctx.state !== "running") return;
    // Two soft notes, a sixth apart, each fading out.
    const notes = [
      { f: 659.25, at: 0 },
      { f: 1046.5, at: 0.28 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.f;
      const t = ctx.currentTime + n.at;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.22 * level, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.85);
    }
  }, []);

  const say = useCallback(
    (a: Announcement) => {
      const level = latest.current.settings["announce.volume"] / 100;
      current.current = a;
      rememberHeard([a.key]);
      chime(level);
      timers.current.push(
        setTimeout(() => {
          if (current.current !== a) return;
          if (!supported) return finish();
          const u = new SpeechSynthesisUtterance(a.text);
          const voice = pickVoice(window.speechSynthesis.getVoices());
          if (voice) u.voice = voice;
          u.lang = voice?.lang ?? "en-NZ";
          u.volume = level;
          u.rate = 0.95;
          u.onend = () => current.current === a && finish();
          u.onerror = () => current.current === a && finish();
          window.speechSynthesis.speak(u);
          // If speech never reports back (it happens), move on anyway.
          timers.current.push(setTimeout(() => current.current === a && finish(), 4_000 + a.text.length * 120));
        }, CHIME_MS),
      );
    },
    [chime, finish, supported],
  );

  useEffect(() => {
    const tick = () => {
      const o = latest.current;
      const now = Date.now();
      // The azan started while one was being said: stop it, and say it again afterwards.
      if (current.current && o.azanPlaying) {
        const cut = current.current;
        if (supported) window.speechSynthesis.cancel();
        finish();
        queue.current = interrupted(queue.current, cut);
      }
      queue.current = enqueue(queue.current, announcementsFrom(o.trips, o.nameOf, o.settings, now), readHeard());
      const next = step(queue.current, {
        now,
        settings: o.settings,
        guestOn: o.guestOn,
        azanPlaying: o.azanPlaying,
        soundReady: o.soundReady,
        speaking: current.current !== null,
      });
      queue.current = next.queue;
      rememberHeard(next.dropped.map((d) => d.key));
      if (next.say) say(next.say);
    };
    const timer = setInterval(tick, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [finish, say, supported]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      if (supported) window.speechSynthesis.cancel();
      void audio.current?.close().catch(() => {});
    },
    [supported],
  );

  return { unlock };
}
