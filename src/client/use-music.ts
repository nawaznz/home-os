"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SettingValues } from "@/shared/settings";
import type { Song, SongsResponse } from "@/shared/songs";
import { MusicPlayer, type MusicView } from "./music";
import { releaseSource, SongCache, type CacheState } from "./song-cache";
import { getSpeaker, type SoundState } from "./sound";
import { REMOTE_EVENT } from "./use-calendar";

/**
 * Music on the kitchen screen: the playlist from the server (kept on the
 * device for when there's no signal), this screen's copies of the songs, and
 * the one player. Playing starts only from a tap on the screen, or from an
 * adult's "Play a test song" in Settings (heard within a few seconds, if sound
 * is on).
 */

const LIST_KEY = "hos.songs";
const TESTED_KEY = "home-os:music-tested";
const REFRESH_MS = 10 * 60_000;
/** Downloads start a little after the page opens, so the screen loads first. */
const DOWNLOAD_DELAY_MS = 5_000;
/** A test pressed longer ago than this is not played (the screen was off, or sound was off). */
const TEST_WINDOW_MS = 60_000;

let shared: { player: MusicPlayer; cache: SongCache } | null = null;

function music() {
  if (!shared) {
    const cache = new SongCache();
    const player = new MusicPlayer({
      speaker: getSpeaker(),
      source: (s) => cache.source(s),
      release: releaseSource,
      now: () => Date.now(),
      later: (fn, ms) => void setTimeout(fn, ms),
    });
    shared = { player, cache };
  }
  return shared;
}

function readList(): Song[] {
  try {
    return (JSON.parse(localStorage.getItem(LIST_KEY) ?? "[]") as Song[]).filter((s) => s && typeof s.id === "string");
  } catch {
    return [];
  }
}

const OFF: MusicView = { status: "off", song: null, lullabiesOnly: false, sleepAt: null, sleepMinutes: null, testing: false, message: null };
/** How long a short line ("No songs to play") stays. */
const MESSAGE_MS = 8_000;
const NO_CACHE: CacheState = { saved: 0, total: 0, full: false, downloading: false };

export function useMusic(settings: SettingValues, sound: SoundState) {
  const [songs, setSongs] = useState<Song[]>([]);
  const view = useSyncExternalStore(
    (fn) => music().player.subscribe(fn),
    () => music().player.getView(),
    () => OFF,
  );
  const cacheState = useSyncExternalStore(
    (fn) => music().cache.subscribe(fn),
    () => music().cache.getState(),
    () => NO_CACHE,
  );

  // The playlist: the device's copy at once, then the server's, again when it says something changed.
  useEffect(() => {
    let alive = true;
    const local = readList();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show the offline copy straight away
    if (local.length) setSongs(local);
    const load = async () => {
      try {
        const res = await fetch("/api/songs", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as SongsResponse;
        if (!alive) return;
        setSongs(body.songs);
        localStorage.setItem(LIST_KEY, JSON.stringify(body.songs));
      } catch {
        // No signal: keep the device's copy.
      }
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener(REMOTE_EVENT, load);
    window.addEventListener("online", load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(REMOTE_EVENT, load);
      window.removeEventListener("online", load);
    };
  }, []);

  // The player and this screen's copies follow the playlist.
  useEffect(() => {
    music().player.setSongs(songs);
    const t = setTimeout(() => void music().cache.refresh(songs), DOWNLOAD_DELAY_MS);
    return () => clearTimeout(t);
  }, [songs]);

  const level = settings["music.volume"] / 100;
  useEffect(() => {
    music().player.setLevel(level);
  }, [level]);

  // The sleep timer, the two-hour stop and their fade.
  const on = view.status !== "off";
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => music().player.tick(), 1_000);
    return () => clearInterval(t);
  }, [on]);

  const message = view.message;
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => music().player.clearMessage(), MESSAGE_MS);
    return () => clearTimeout(t);
  }, [message]);

  // "Play a test song" from Settings: once per press, if sound is on.
  const testAt = settings["music.test"];
  const tested = useRef<number | null>(null);
  useEffect(() => {
    if (testAt === null || sound !== "ready" || songs.length === 0) return;
    if (Math.abs(Date.now() - testAt) > TEST_WINDOW_MS) return;
    if (tested.current === testAt || localStorage.getItem(TESTED_KEY) === String(testAt)) return;
    tested.current = testAt;
    try {
      localStorage.setItem(TESTED_KEY, String(testAt));
    } catch {
      // Private mode: a reload within the minute may play it again.
    }
    music().player.test();
  }, [testAt, sound, songs.length]);

  const p = () => music().player;
  return {
    songs,
    view,
    cache: cacheState,
    start: () => p().start(),
    toggle: () => p().toggle(),
    next: () => p().next(),
    stop: () => p().stop(),
    playSong: (id: string) => p().playSong(id),
    setLullabiesOnly: (on: boolean) => p().setLullabiesOnly(on),
    setSleep: (minutes: number | null) => p().setSleep(minutes),
  };
}

export type Music = ReturnType<typeof useMusic>;
