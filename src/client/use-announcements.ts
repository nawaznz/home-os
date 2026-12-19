"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { announcementsFrom, dropReason, enqueue, interrupted, step, type Announcement, type DropReason } from "@/shared/announce";
import type { FlightView } from "@/shared/flights";
import type { SettingValues } from "@/shared/settings";
import type { Trip } from "@/shared/trips";
import { getSpeaker, type EndReason, type Speaker } from "./sound";

/**
 * Says trip announcements on the kitchen screen: a soft chime, then the
 * sentence as an audio clip made on the server (POST /api/announce/speech),
 * both through the page's one speaker (src/client/sound.ts), the same one the
 * azan plays through, so the one tap that turns on sound covers them too.
 * The rules (azan first, quiet hours, guest mode, stale news) are in
 * src/shared/announce.ts; this plays what they allow.
 *
 * Music on the screen gives way: the chime replaces it, and the speaker is
 * held from the chime to the end of the voice, so the music carries on only
 * after the whole announcement.
 *
 * The clip is asked for as the chime starts. If the azan starts, it replaces
 * the announcement, which is said again afterwards. What has been said (or
 * dropped) is remembered on the device, so a reload never says it twice.
 *
 * `mark` tells the screen what happened, so silent and failed look different:
 * "playing", "failed" (with why), or "silent" (dropped on purpose: quiet
 * hours, guest mode, announcements off, or old news because sound was off).
 */

const HEARD_KEY = "home-os:announced";
const CHECK_EVERY_MS = 1_000;
/** How long a "failed" or "silent" mark stays on the screen. */
export const MARK_MS = 2 * 60_000;
const CLIP_WAIT_MS = 15_000;
/** Holds the speaker from the chime to the end of the voice (see src/client/sound.ts). */
const HOLD = "announce";

export type AnnounceMark =
  | { kind: "playing" }
  | { kind: "failed"; why: string; at: number }
  | { kind: "silent"; why: DropReason; at: number }
  | null;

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

/** Short (11 characters at most), so the mark fits one line on the kitchen screen. */
const CLIP_ERRORS: Record<string, string> = {
  not_configured: "no key",
  limit: "daily cap",
  provider: "voice error",
  bad_text: "too long",
};

/** Asks the server for the sentence as audio; resolves to a playable URL, or throws with a reason. */
async function fetchClip(text: string): Promise<string> {
  const res = await fetch("/api/announce/speech", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(CLIP_WAIT_MS),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(CLIP_ERRORS[body?.error ?? ""] ?? (res.status === 401 ? "signed out" : "voice error"));
  }
  return URL.createObjectURL(await res.blob());
}

/**
 * Plays one announcement through the speaker: the chime, then the voice (the
 * clip, asked for as the chime starts), each at the announcement volume. The
 * speaker is held from the chime to the end of the voice, so music waits for
 * the whole of it. `still` says whether this announcement is still the one
 * being said (the azan may have replaced it). `done` is told how the sound
 * ended; `noClip` that the voice never came.
 */
export function playAnnouncement(
  speaker: Pick<Speaker, "hold" | "release" | "play" | "chimeSrc">,
  level: () => number,
  clip: Promise<string>,
  still: () => boolean,
  on: { done: (r: EndReason) => void; noClip: (err: unknown) => void },
  revoke: (url: string) => void = (url) => URL.revokeObjectURL(url),
): void {
  clip.catch(() => {}); // handled below, after the chime
  speaker.hold(HOLD);
  speaker.play("announce", speaker.chimeSrc(), level(), (r) => {
    if (r !== "ended") {
      speaker.release(HOLD);
      return on.done(r);
    }
    clip.then(
      (url) => {
        if (!still()) {
          speaker.release(HOLD);
          return revoke(url);
        }
        speaker.play("announce", url, level(), (r2) => {
          revoke(url);
          speaker.release(HOLD);
          on.done(r2);
        });
      },
      (err: unknown) => {
        speaker.release(HOLD);
        if (still()) on.noClip(err);
      },
    );
  });
}

type Options = {
  trips: Trip[];
  nameOf: (userId: string) => string | null;
  settings: SettingValues;
  guestOn: boolean;
  /** The azan (or its test) is playing now. */
  azanPlaying: boolean;
  /** Sound was unlocked by a tap (the speaker's state). */
  soundReady: boolean;
  /** The calendar's flights, for landing announcements (filled in once the calendar has loaded). */
  flights?: { current: FlightView[] };
};

export function useAnnouncements(opts: Options) {
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });
  const queue = useRef<Announcement[]>([]);
  const current = useRef<Announcement | null>(null);
  const [mark, setMark] = useState<AnnounceMark>(null);

  const say = useCallback((a: Announcement) => {
    current.current = a;
    rememberHeard([a.key]);
    setMark({ kind: "playing" });
    const clip = fetchClip(a.text);
    playAnnouncement(getSpeaker(), () => latest.current.settings["announce.volume"] / 100, clip, () => current.current === a, {
      done: (r) => {
        if (current.current !== a) return;
        current.current = null;
        if (r === "ended" || r === "stopped") return setMark(null);
        if (r === "replaced") {
          // The azan took over: say it again afterwards.
          queue.current = interrupted(queue.current, a);
          return setMark(null);
        }
        if (r === "blocked") queue.current = interrupted(queue.current, a); // said after the next tap, if still news
        setMark({ kind: "failed", why: r === "blocked" ? "sound off" : "playback", at: Date.now() });
      },
      noClip: (err) => {
        if (current.current !== a) return;
        current.current = null;
        setMark({ kind: "failed", why: err instanceof Error && err.name !== "TimeoutError" ? err.message : "voice error", at: Date.now() });
      },
    });
  }, []);

  useEffect(() => {
    const tick = () => {
      const o = latest.current;
      const now = Date.now();
      // The azan started while one was being said (the speaker normally reports this itself).
      if (current.current && o.azanPlaying && getSpeaker().owner() !== "announce") {
        queue.current = interrupted(queue.current, current.current);
        current.current = null;
        getSpeaker().release(HOLD);
        setMark(null);
      }
      queue.current = enqueue(queue.current, announcementsFrom(o.trips, o.nameOf, o.settings, now, o.flights?.current ?? []), readHeard());
      const ctx = { now, settings: o.settings, guestOn: o.guestOn, azanPlaying: o.azanPlaying, soundReady: o.soundReady, speaking: current.current !== null };
      const next = step(queue.current, ctx);
      queue.current = next.queue;
      rememberHeard(next.dropped.map((d) => d.key));
      const last = next.dropped.at(-1);
      if (last) setMark({ kind: "silent", why: dropReason(last, ctx) ?? "stale", at: now });
      if (next.say) say(next.say);
      setMark((m) => (m && m.kind !== "playing" && now - m.at > MARK_MS ? null : m));
    };
    const timer = setInterval(tick, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [say]);

  useEffect(
    () => () => {
      getSpeaker().stop("announce");
      getSpeaker().release(HOLD);
    },
    [],
  );

  return { mark };
}
