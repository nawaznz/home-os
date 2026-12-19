import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { chimeClip, silentClip, Speaker, type AudioElementLike, type EndReason } from "@/client/sound";

/**
 * Every sound on the kitchen screen goes through the one speaker in
 * src/client/sound.ts, so the single "tap to turn on sound" unlocks all of
 * them (iPadOS unlocks per element, and silences Web Audio in silent mode).
 */

const ROOT = path.resolve(__dirname, "..");
const ALLOWED = "src/client/sound.ts";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === "node_modules" ? [] : files(p);
    return /\.(ts|tsx|js|mjs)$/.test(n) ? [p] : [];
  });
}

describe("one sound path", () => {
  it("nothing outside src/client/sound.ts makes a sound", () => {
    const makers = [
      /new\s+Audio\s*\(/,
      /\bAudioContext\b/,
      /webkitAudioContext/,
      /createOscillator/,
      /speechSynthesis/,
      /SpeechSynthesisUtterance/,
      /<audio\b/,
      /<video\b/,
      /document\.createElement\(\s*["'](audio|video)["']/,
      /\.play\(\s*\)/,
    ];
    const offenders: string[] = [];
    for (const f of [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "public"))]) {
      const rel = path.relative(ROOT, f).split(path.sep).join("/");
      if (rel === ALLOWED) continue;
      const text = readFileSync(f, "utf8");
      for (const m of makers) if (m.test(text)) offenders.push(`${rel} (${m.source})`);
    }
    expect(offenders).toEqual([]);
  });
});

class FakeAudio {
  src = "";
  currentTime = 0;
  volume = 1;
  paused = true;
  preload: "" | "none" | "metadata" | "auto" = "";
  played: string[] = [];
  blockNext = false;
  private handlers: Record<string, (() => void)[]> = {};
  addEventListener(type: string, fn: () => void) {
    (this.handlers[type] ||= []).push(fn);
  }
  fire(type: string) {
    this.paused = true;
    this.handlers[type]?.forEach((fn) => fn());
  }
  play() {
    if (this.blockNext) {
      this.blockNext = false;
      return Promise.reject(new DOMException("no tap", "NotAllowedError"));
    }
    this.paused = false;
    this.played.push(this.src);
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the speaker", () => {
  it("unlocks with a silent clip in the tap, and later plays the chime and the voice on the same element", async () => {
    const el = new FakeAudio();
    const sp = new Speaker(el as unknown as AudioElementLike, () => null);
    el.blockNext = true;
    expect(await sp.probe()).toBe("locked");
    sp.unlock();
    await flush();
    expect(sp.getState()).toBe("ready");
    const ends: EndReason[] = [];
    sp.play("announce", sp.chimeSrc(), 0.5, (r) => ends.push(r));
    expect(sp.owner()).toBe("announce");
    expect(el.volume).toBe(0.5);
    el.fire("ended");
    expect(ends).toEqual(["ended"]);
    sp.play("announce", "blob:voice", 0.5, (r) => ends.push(r));
    el.fire("ended");
    expect(ends).toEqual(["ended", "ended"]);
    expect(el.played.map((s) => s.slice(0, 15))).toEqual(["data:audio/wav;", "data:audio/wav;", "blob:voice"]); // the unlock, the chime, the voice
  });

  it("the azan replaces an announcement, which is told so; a blocked play says sound is locked", async () => {
    const el = new FakeAudio();
    const sp = new Speaker(el as unknown as AudioElementLike, () => null);
    const told = vi.fn();
    sp.play("announce", "blob:voice", 1, told);
    sp.play("azan", "/azan/azan.mp3", 1, () => {});
    expect(told).toHaveBeenCalledWith("replaced", expect.any(Number));
    expect(sp.owner()).toBe("azan");
    sp.stop("announce"); // not the announcement's to stop
    expect(sp.owner()).toBe("azan");
    sp.stop("azan");
    expect(sp.owner()).toBeNull();
    el.blockNext = true;
    const blocked = vi.fn();
    sp.play("announce", "blob:x", 1, blocked);
    await flush();
    expect(blocked).toHaveBeenCalledWith("blocked", expect.any(Number));
    expect(sp.getState()).toBe("locked");
  });

  it("never interrupts what is playing when the screen is tapped", () => {
    const el = new FakeAudio();
    const sp = new Speaker(el as unknown as AudioElementLike, () => null);
    sp.play("azan", "/azan/azan.mp3", 1, () => {});
    sp.unlock();
    expect(el.src).toBe("/azan/azan.mp3");
  });

  it("the chime and the silent clip are real WAV files", () => {
    for (const uri of [chimeClip(), silentClip()]) {
      const b = Buffer.from(uri.split(",")[1], "base64");
      expect(b.subarray(0, 4).toString()).toBe("RIFF");
      expect(b.subarray(8, 12).toString()).toBe("WAVE");
    }
    expect(Buffer.from(chimeClip().split(",")[1], "base64").length).toBeGreaterThan(40_000);
  });
});
