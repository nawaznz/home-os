import type { Song } from "@/shared/songs";
import type { EndReason, Speaker } from "./sound";

/**
 * The kitchen screen's music: one shuffled playlist through the page's one
 * speaker (src/client/sound.ts), as its lowest-priority owner.
 *
 * - It starts only from a tap (start, resume, next, a song in the list), or
 *   from an adult's "Play a test song" in Settings. Never by itself.
 * - The azan, an announcement (its chime included) or anything else that
 *   plays takes the speaker at once, at its own volume. Music remembers where
 *   it was and, a moment after the speaker is free, carries on from there.
 * - At the end of the shuffle it shuffles again and carries on, until it is
 *   paused or stopped, the sleep timer ends, or it has played for two hours
 *   without anyone touching it (then it fades out and stops).
 * - "Lullabies only" plays just the songs marked as lullabies.
 *
 * Plain class with its timers and sources passed in, so tests can drive it.
 */

export type MusicStatus = "off" | "playing" | "paused" | "waiting";

export type MusicView = {
  status: MusicStatus;
  song: Song | null;
  lullabiesOnly: boolean;
  /** When the sleep timer stops it (ms), if set. */
  sleepAt: number | null;
  /** The sleep timer chosen (15, 30 or 60), if any. */
  sleepMinutes: number | null;
  /** The test from Settings is playing. */
  testing: boolean;
  /** A short line when it couldn't play ("No songs saved on this screen yet"). */
  message: string | null;
};

export type MusicSpeaker = Pick<Speaker, "play" | "stop" | "owner" | "busy" | "onIdle" | "setLevel">;

export type MusicDeps = {
  speaker: MusicSpeaker;
  /** A playable address for a song (this screen's copy, or the network), or null if neither. */
  source: (song: Song) => Promise<string | null>;
  /** The address is no longer needed (a copy's in-memory address is let go). */
  release: (url: string) => void;
  now: () => number;
  later: (fn: () => void, ms: number) => void;
  random?: () => number;
};

/** How long after the speaker is free the music carries on. */
export const RESUME_AFTER_MS = 1_000;
/** With no sleep timer, it stops after this long without a tap. */
export const CONTINUOUS_MS = 2 * 60 * 60_000;
/** Fades out over this long before the sleep timer or the two-hour stop. */
export const FADE_MS = 8_000;
/** "Play a test song" plays this long, fading out at the end. */
export const TEST_MS = 20_000;
export const SLEEP_MINUTES = [15, 30, 60] as const;

export const NO_SONGS = "No songs to play";
const NOT_SAVED = "Songs not saved on this screen yet";
const TAP_AGAIN = "Tap to play";

export class MusicPlayer {
  private songs: Song[] = [];
  private queue: string[] = [];
  private status: MusicStatus = "off";
  private song: Song | null = null;
  private url: string | null = null;
  /** Seconds into the song, kept while paused or waiting. */
  private at = 0;
  private level = 0.7;
  private lullabiesOnly = false;
  private sleepAt: number | null = null;
  private sleepMinutes: number | null = null;
  private stopAt: number | null = null;
  private testing = false;
  private failures = 0;
  private message: string | null = null;
  /** Bumped for every play, so a late answer for an old one is ignored. */
  private token = 0;
  private snapshot: MusicView;
  private listeners = new Set<() => void>();

  constructor(private readonly deps: MusicDeps) {
    this.snapshot = this.makeView();
    deps.speaker.onIdle(() => this.onIdle());
  }

  getView = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private makeView(): MusicView {
    return {
      status: this.status,
      song: this.song,
      lullabiesOnly: this.lullabiesOnly,
      sleepAt: this.sleepAt,
      sleepMinutes: this.sleepMinutes,
      testing: this.testing,
      message: this.message,
    };
  }

  private emit() {
    const next = this.makeView();
    const prev = this.snapshot;
    const same = (Object.keys(next) as (keyof MusicView)[]).every((k) => next[k] === prev[k]);
    if (same) return;
    this.snapshot = next;
    this.listeners.forEach((fn) => fn());
  }

  private eligible(): Song[] {
    return this.lullabiesOnly ? this.songs.filter((s) => s.lullaby) : this.songs;
  }

  private shuffled(ids: string[], avoidFirst: string | null): string[] {
    const out = [...ids];
    const random = this.deps.random ?? Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    // Never the same song twice in a row across a reshuffle.
    if (avoidFirst && out.length > 1 && out[0] === avoidFirst) [out[0], out[1]] = [out[1], out[0]];
    return out;
  }

  /** The playlist changed (from the server). A song that was deleted while playing is skipped. */
  setSongs(list: Song[]): void {
    this.songs = list;
    const ids = new Set(list.map((s) => s.id));
    this.queue = this.queue.filter((id) => ids.has(id));
    if (this.song) {
      const fresh = list.find((s) => s.id === this.song!.id);
      if (fresh) this.song = fresh;
      else if (this.status === "playing") void this.playNext();
      else this.dropSong();
    }
    this.emit();
  }

  /** The music volume (0 to 1). */
  setLevel(level: number): void {
    this.level = level;
    if (this.status === "playing" && this.deps.speaker.owner() === "music" && this.fadeLeft() === null) this.deps.speaker.setLevel(level);
  }

  // From a tap

  /** Shuffles the playlist and plays. */
  start(): void {
    this.testing = false;
    this.message = null;
    this.stopAt = this.deps.now() + CONTINUOUS_MS;
    this.failures = 0;
    this.queue = this.shuffled(
      this.eligible().map((s) => s.id),
      null,
    );
    this.dropSong();
    void this.playNext();
  }

  /** The bar's play/pause button. */
  toggle(): void {
    if (this.status === "playing" || this.status === "waiting") this.pause();
    else if (this.status === "paused") this.resume();
    else this.start();
  }

  pause(): void {
    if (this.status === "waiting") {
      this.status = "paused";
      return this.emit();
    }
    if (this.status !== "playing") return;
    this.status = "paused";
    this.emit();
    // The speaker tells `ended` where it stopped.
    this.deps.speaker.stop("music");
  }

  resume(): void {
    if (this.status !== "paused") return;
    this.testing = false;
    this.message = null;
    this.stopAt = this.deps.now() + CONTINUOUS_MS;
    this.failures = 0;
    if (this.song) void this.playCurrent(this.at);
    else void this.playNext();
  }

  next(): void {
    if (this.status === "off") return this.start();
    this.testing = false;
    this.message = null;
    this.stopAt = this.deps.now() + CONTINUOUS_MS;
    this.failures = 0;
    void this.playNext();
  }

  /** A song tapped in the list. */
  playSong(id: string): void {
    const s = this.songs.find((x) => x.id === id);
    if (!s) return;
    this.testing = false;
    this.message = null;
    this.stopAt = this.deps.now() + CONTINUOUS_MS;
    this.failures = 0;
    this.dropSong();
    this.queue = this.shuffled(
      this.eligible()
        .map((x) => x.id)
        .filter((x) => x !== id),
      null,
    );
    this.song = s;
    void this.playCurrent(0);
  }

  stop(message: string | null = null): void {
    this.token++;
    const was = this.status;
    this.status = "off";
    this.testing = false;
    this.sleepAt = null;
    this.sleepMinutes = null;
    this.stopAt = null;
    this.message = message;
    if (was === "playing") this.deps.speaker.stop("music");
    this.dropSong();
    this.emit();
  }

  setLullabiesOnly(on: boolean): void {
    if (on === this.lullabiesOnly) return;
    this.lullabiesOnly = on;
    const current = this.song?.id ?? null;
    this.queue = this.shuffled(
      this.eligible()
        .map((s) => s.id)
        .filter((id) => id !== current),
      null,
    );
    if (on && this.song && !this.song.lullaby) {
      if (this.status === "playing") void this.playNext();
      else this.dropSong(); // waiting or paused: the next lullaby plays when it carries on
    }
    if (on && this.eligible().length === 0 && this.status !== "off") this.stop(NO_SONGS);
    this.emit();
  }

  /** Minutes until it stops, or null for no sleep timer (it then stops after two hours). */
  setSleep(minutes: number | null): void {
    this.sleepAt = minutes === null ? null : this.deps.now() + minutes * 60_000;
    this.sleepMinutes = minutes;
    this.emit();
  }

  /** The short line has been shown long enough. */
  clearMessage(): void {
    this.message = null;
    this.emit();
  }

  /** "Play a test song" from Settings: the first song, briefly, at the music volume. Not over music already on. */
  test(): boolean {
    if (this.status === "playing" || this.status === "waiting") return false;
    const first = this.songs[0];
    if (!first) return false;
    this.dropSong();
    this.testing = true;
    this.message = null;
    this.stopAt = this.deps.now() + TEST_MS;
    this.song = first;
    this.queue = [];
    void this.playCurrent(0);
    return true;
  }

  // Timers

  private endAt(): number | null {
    if (this.testing) return this.stopAt;
    return this.sleepAt ?? this.stopAt;
  }

  private fadeLeft(): number | null {
    const end = this.endAt();
    if (end === null) return null;
    const left = end - this.deps.now();
    return left < FADE_MS ? left : null;
  }

  /** Called every second or so: the sleep timer, the two-hour stop and their fade. */
  tick(): void {
    if (this.status === "off") return;
    const now = this.deps.now();
    if (this.status === "paused") {
      if (this.sleepAt !== null && now >= this.sleepAt) this.stop();
      return;
    }
    const end = this.endAt();
    if (end === null) return;
    if (now >= end) return this.stop();
    const left = this.fadeLeft();
    if (left !== null && this.status === "playing" && this.deps.speaker.owner() === "music") {
      this.deps.speaker.setLevel(this.level * Math.max(0, left / FADE_MS));
    }
  }

  // Playing

  private dropSong() {
    if (this.url) this.deps.release(this.url);
    this.url = null;
    this.song = null;
    this.at = 0;
  }

  private nextId(): string | null {
    const ids = this.eligible().map((s) => s.id);
    if (ids.length === 0) return null;
    if (this.queue.length === 0) this.queue = this.shuffled(ids, this.song?.id ?? null);
    return this.queue.shift() ?? null;
  }

  private async playNext(): Promise<void> {
    const id = this.nextId();
    const s = id ? this.songs.find((x) => x.id === id) : undefined;
    if (!s) return this.stop(NO_SONGS);
    if (this.url) this.deps.release(this.url);
    this.url = null;
    this.song = s;
    this.at = 0;
    return this.playCurrent(0);
  }

  private async playCurrent(startAt: number): Promise<void> {
    const t = ++this.token;
    const s = this.song;
    if (!s) return this.playNext();
    this.status = "playing";
    this.emit();
    if (!this.url) {
      const url = await this.deps.source(s).catch(() => null);
      if (t !== this.token) {
        if (url) this.deps.release(url);
        return;
      }
      if (!url) return this.failed(NOT_SAVED);
      this.url = url;
    }
    // Paused while it was being fetched: it starts from here on the next tap.
    if ((this.status as MusicStatus) === "paused") {
      this.at = startAt;
      return this.emit();
    }
    // Something else started while the song was being fetched: wait for it.
    if (this.deps.speaker.busy() && this.deps.speaker.owner() !== "music") {
      this.status = "waiting";
      this.at = startAt;
      return this.emit();
    }
    const level = this.fadeLeft() === null ? this.level : this.level * Math.max(0, this.fadeLeft()! / FADE_MS);
    this.deps.speaker.play("music", this.url, level, (r, at) => this.ended(t, r, at), startAt);
  }

  private failed(message: string) {
    this.failures++;
    if (this.url) this.deps.release(this.url);
    this.url = null;
    if (this.testing || this.failures >= Math.max(1, this.eligible().length)) return this.stop(message);
    void this.playNext();
  }

  private ended(t: number, r: EndReason, at: number) {
    if (t !== this.token) return;
    switch (r) {
      case "ended":
        this.failures = 0;
        if (this.testing) return this.stop();
        void this.playNext();
        return;
      case "replaced":
        // The azan, an announcement or the chime took over: carry on from here afterwards.
        this.status = "waiting";
        this.at = at;
        return this.emit();
      case "stopped":
        if (this.status === "paused") this.at = at;
        return this.emit();
      case "blocked":
        this.status = "paused";
        this.at = at;
        this.message = TAP_AGAIN;
        return this.emit();
      case "failed":
        return this.failed(NOT_SAVED);
    }
  }

  private onIdle() {
    if (this.status !== "waiting") return;
    this.deps.later(() => {
      if (this.status !== "waiting" || this.deps.speaker.busy()) return;
      if (this.song) void this.playCurrent(this.at);
      else void this.playNext();
    }, RESUME_AFTER_MS);
  }
}
