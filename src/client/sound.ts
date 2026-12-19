"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * The kitchen screen's one way to make a sound. The azan, the announcement
 * chime and the spoken announcement all play through the single audio element
 * here, so the one "tap to turn on sound" unlocks all of them.
 *
 * Why one element: iPadOS lets a page play sound later, without a tap, only
 * through an element that a tap has already played. Sound made any other way
 * (a second element, Web Audio oscillators, the browser's speech) is
 * separately locked, and Web Audio is also silenced by the iPad's silent
 * mode, which is why the old chime and speech were never heard while the
 * azan was. A test (tests/sound-path.test.ts) fails if anything outside this
 * file makes a sound.
 *
 * - Volume: iPad Safari ignores an element's volume, so there the element is
 *   routed through a Web Audio gain, set up inside the unlocking tap.
 *   Elsewhere the element's own volume is used.
 * - One sound at a time. Each play has an owner ("azan", "announce" or
 *   "music") and is told how it ended, and where it had got to: "ended",
 *   "stopped", "replaced" (another play took over: the azan replaces an
 *   announcement, and both replace music), "blocked" (the browser wants a
 *   tap) or "failed" (the clip would not load or play).
 * - Music waits its turn: it plays only when nothing else is, and is told
 *   when the speaker is free again (`onIdle`), so it can carry on where it
 *   stopped. An announcement holds the speaker between its chime and its
 *   voice (`hold`), so music does not slip in between.
 */

export type SoundState = "checking" | "locked" | "ready";
export type SoundOwner = "azan" | "announce" | "music";
export type EndReason = "ended" | "stopped" | "replaced" | "blocked" | "failed";

type Graph = { ctx: AudioContext; gain: GainNode };
/** `at`: seconds into the clip when it ended (for music to carry on from). */
type Current = { id: number; owner: SoundOwner; onEnd: (r: EndReason, at: number) => void };

/** The parts of an audio element the speaker uses (a fake one in tests). */
export type AudioElementLike = Pick<
  HTMLAudioElement,
  "play" | "pause" | "src" | "currentTime" | "volume" | "paused" | "preload" | "addEventListener"
>;

const isBlocked = (err: unknown) => err instanceof DOMException && err.name === "NotAllowedError";

/** iPad Safari reports volume 1 whatever it is set to. */
function volumeIsWritable(el: AudioElementLike) {
  const before = el.volume;
  el.volume = 0.5;
  const ok = Math.abs(el.volume - 0.5) < 0.01;
  el.volume = before;
  return ok;
}

function wavDataUri(samples: Int16Array, rate: number): string {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(binary)}`;
}

/** 0.1 s of silence, for checking and unlocking sound without making any. */
export function silentClip(): string {
  return wavDataUri(new Int16Array(800), 8000);
}

/** The announcement chime: two soft notes a sixth apart, each fading out (about 1.1 s). */
export function chimeClip(): string {
  const rate = 22050;
  const out = new Int16Array(Math.round(rate * 1.15));
  const notes = [
    { f: 659.25, at: 0 },
    { f: 1046.5, at: 0.28 },
  ];
  for (const n of notes) {
    const start = Math.round(n.at * rate);
    for (let i = 0; start + i < out.length && i < rate * 0.85; i++) {
      const t = i / rate;
      const env = t < 0.02 ? t / 0.02 : Math.exp(-(t - 0.02) * 6);
      out[start + i] += Math.round(Math.sin(2 * Math.PI * n.f * t) * env * 0.4 * 32767);
    }
  }
  return wavDataUri(out, rate);
}

export class Speaker {
  private graph: Graph | null = null;
  private current: Current | null = null;
  private nextId = 1;
  private silent = "";
  private chime = "";
  private state: SoundState = "checking";
  private listeners = new Set<() => void>();
  private probed = false;
  private holds = new Set<string>();
  private idleListeners = new Set<() => void>();
  /** Where to start the clip being loaded, once it can seek. */
  private seekTo = 0;

  constructor(
    private readonly el: AudioElementLike,
    private readonly makeContext: () => AudioContext | null = defaultContext,
  ) {
    el.preload = "auto";
    el.addEventListener("ended", () => this.end("ended"));
    el.addEventListener("error", () => this.end("failed"));
    el.addEventListener("loadedmetadata", () => {
      if (this.seekTo <= 0) return;
      const at = this.seekTo;
      this.seekTo = 0;
      try {
        this.el.currentTime = at;
      } catch {
        // It starts at the beginning instead.
      }
    });
  }

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private setState(s: SoundState) {
    if (s === this.state) return;
    this.state = s;
    this.listeners.forEach((fn) => fn());
  }

  /** Who is playing now, if anyone. */
  owner(): SoundOwner | null {
    return this.current?.owner ?? null;
  }

  /** Something is playing, or an announcement is between its chime and its voice. */
  busy(): boolean {
    return this.current !== null || this.holds.size > 0;
  }

  /** Keeps the speaker busy between two clips of one thing (an announcement's chime and voice). */
  hold(key: string): void {
    this.holds.add(key);
  }

  release(key: string): void {
    if (this.holds.delete(key)) this.idleSoon();
  }

  /** Told each time the speaker becomes free. */
  onIdle(fn: () => void): () => void {
    this.idleListeners.add(fn);
    return () => this.idleListeners.delete(fn);
  }

  /** After whoever just finished has had the chance to play its next clip. */
  private idleSoon() {
    queueMicrotask(() => {
      if (!this.busy()) this.idleListeners.forEach((fn) => fn());
    });
  }

  private position(): number {
    const t = Number(this.el.currentTime);
    return Number.isFinite(t) && t > 0 ? t : 0;
  }

  chimeSrc(): string {
    return (this.chime ||= chimeClip());
  }

  private silentSrc(): string {
    return (this.silent ||= silentClip());
  }

  /** Once per page: can it play without a tap? */
  async probe(): Promise<SoundState> {
    if (this.probed) return this.state;
    this.probed = true;
    this.el.src = this.silentSrc();
    try {
      await this.el.play();
      this.setState("ready");
    } catch (err) {
      this.setState(isBlocked(err) ? "locked" : "ready");
    }
    return this.state;
  }

  /** Must run inside a tap. Unlocks the element (and on iPad sets up the volume control). */
  unlock(): void {
    if (!this.graph && !volumeIsWritable(this.el)) {
      try {
        const ctx = this.makeContext();
        if (ctx) {
          const gain = ctx.createGain();
          ctx.createMediaElementSource(this.el as HTMLAudioElement).connect(gain).connect(ctx.destination);
          this.graph = { ctx, gain };
        }
      } catch {
        // No Web Audio: it plays at full volume.
      }
    }
    void this.graph?.ctx.resume().catch(() => {});
    if (this.current) return; // Never interrupt what is playing.
    this.el.src = this.silentSrc();
    this.el
      .play()
      .then(() => this.setState("ready"))
      .catch(() => this.setState("locked"));
  }

  setLevel(level: number): void {
    const v = Math.max(0, Math.min(1, level));
    if (this.graph) this.graph.gain.gain.value = v;
    else this.el.volume = v;
  }

  /**
   * Plays a clip, replacing whatever is playing. `onEnd` is called once, however it ends.
   * `startAt`: seconds into the clip to start from (music carrying on).
   */
  play(owner: SoundOwner, src: string, level: number, onEnd: (r: EndReason, at: number) => void, startAt = 0): void {
    const before = this.current;
    const me: Current = { id: this.nextId++, owner, onEnd };
    this.current = me;
    if (before) before.onEnd("replaced", this.position());
    this.el.src = src;
    this.seekTo = startAt > 0 ? startAt : 0;
    try {
      this.el.currentTime = this.seekTo;
    } catch {
      // Not loaded yet: it seeks once it has loaded (see the constructor).
    }
    this.setLevel(level);
    if (this.graph && this.graph.ctx.state !== "running") void this.graph.ctx.resume().catch(() => {});
    this.el.play().catch((err) => {
      if (this.current?.id !== me.id) return;
      if (isBlocked(err)) this.setState("locked");
      this.end(isBlocked(err) ? "blocked" : "failed");
    });
  }

  /** Stops the sound if it is `owner`'s (or anyone's, with no owner). */
  stop(owner?: SoundOwner): void {
    if (!this.current || (owner && this.current.owner !== owner)) return;
    const at = this.position();
    this.el.pause();
    this.end("stopped", at);
  }

  private end(reason: EndReason, at = this.position()) {
    const c = this.current;
    if (!c) return;
    this.current = null;
    c.onEnd(reason, at);
    this.idleSoon();
  }
}

function defaultContext(): AudioContext | null {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return AC ? new AC() : null;
}

let shared: Speaker | null = null;

/** The page's one speaker (created on first use, in the browser only). */
export function getSpeaker(): Speaker {
  return (shared ||= new Speaker(new Audio()));
}

/** The speaker's sound state; checks once per page whether sound needs a tap. */
export function useSound(): SoundState {
  const state = useSyncExternalStore(
    (fn) => getSpeaker().subscribe(fn),
    () => getSpeaker().getState(),
    () => "checking" as const,
  );
  useEffect(() => {
    void getSpeaker().probe();
  }, []);
  return state;
}
