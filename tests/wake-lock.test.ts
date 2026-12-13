/**
 * The kitchen screen's wake lock: asked for at start, again whenever the page
 * is shown, straight away when the system drops it, on a touch and on a timer
 * while not held, and reported so the dashboard can say "Screen may sleep".
 */
import { describe, expect, it } from "vitest";
import { keepScreenOn, WAKE_RETRY_MS, type WakeEnv, type WakeStatus } from "@/client/wake-lock";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

type L = () => void;
class Target {
  listeners = new Map<string, Set<L>>();
  addEventListener(t: string, l: L) {
    if (!this.listeners.has(t)) this.listeners.set(t, new Set());
    this.listeners.get(t)!.add(l);
  }
  removeEventListener(t: string, l: L) {
    this.listeners.get(t)?.delete(l);
  }
  fire(t: string) {
    for (const l of [...(this.listeners.get(t) ?? [])]) l();
  }
  count() {
    return [...this.listeners.values()].reduce((n, s) => n + s.size, 0);
  }
}

class FakeSentinel extends Target {
  released = false;
  async release() {
    if (this.released) return;
    this.released = true;
    this.fire("release");
  }
  /** The system drops the lock. */
  drop() {
    this.released = true;
    this.fire("release");
  }
}

function setup({ refuse = false, supported = true } = {}) {
  const doc = Object.assign(new Target(), { visibilityState: "visible" });
  const win = new Target();
  const sentinels: FakeSentinel[] = [];
  const state = { refuse, requests: 0, timer: null as null | (() => void), cleared: false };
  const env: WakeEnv = {
    wakeLock: supported
      ? {
          request: async () => {
            state.requests++;
            if (state.refuse) throw new Error("NotAllowedError");
            const s = new FakeSentinel();
            sentinels.push(s);
            return s;
          },
        }
      : undefined,
    doc,
    win,
    setInterval: (fn, ms) => {
      expect(ms).toBe(WAKE_RETRY_MS);
      state.timer = fn;
      return 1;
    },
    clearInterval: () => {
      state.cleared = true;
    },
  };
  const statuses: WakeStatus[] = [];
  const stop = keepScreenOn(env, (s) => statuses.push(s));
  return { doc, win, sentinels, state, statuses, stop, last: () => statuses[statuses.length - 1] };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("screen wake lock", () => {
  it("asks for the lock at start and reports it held", async () => {
    const t = setup();
    await settle();
    expect(t.state.requests).toBe(1);
    expect(t.statuses).toEqual(["asking", "held"]);
  });

  it("asks again when the page becomes visible after being hidden", async () => {
    const t = setup();
    await settle();
    // Hidden: the browser drops the lock; nothing is asked while hidden.
    t.doc.visibilityState = "hidden";
    t.sentinels[0].drop();
    t.doc.fire("visibilitychange");
    await settle();
    expect(t.state.requests).toBe(1);
    // Shown again (a home screen app returning from the app switcher, or the cover opened).
    t.doc.visibilityState = "visible";
    t.doc.fire("visibilitychange");
    await settle();
    expect(t.state.requests).toBe(2);
    expect(t.last()).toBe("held");
    // pageshow and focus also count, but not while already held.
    t.win.fire("pageshow");
    t.win.fire("focus");
    await settle();
    expect(t.state.requests).toBe(2);
  });

  it("asks again at once when the system drops the lock while the page shows", async () => {
    const t = setup();
    await settle();
    t.sentinels[0].drop();
    await settle();
    expect(t.state.requests).toBe(2);
    expect(t.statuses).toEqual(["asking", "held", "unavailable", "held"]);
  });

  it("reports unavailable when refused, and retries on a touch and on the timer", async () => {
    const t = setup({ refuse: true });
    await settle();
    expect(t.last()).toBe("unavailable");
    t.state.timer!();
    await settle();
    expect(t.state.requests).toBe(2);
    expect(t.last()).toBe("unavailable");
    // Low Power Mode turned off; the next touch gets it.
    t.state.refuse = false;
    t.win.fire("pointerdown");
    await settle();
    expect(t.state.requests).toBe(3);
    expect(t.last()).toBe("held");
    // Touches and the timer do nothing while held.
    t.win.fire("pointerdown");
    t.state.timer!();
    await settle();
    expect(t.state.requests).toBe(3);
  });

  it("reports unavailable at once where the API is missing", () => {
    const t = setup({ supported: false });
    expect(t.statuses).toEqual(["unavailable"]);
    expect(t.win.count() + t.doc.count()).toBe(0);
  });

  it("releases the lock and stops listening when the dashboard closes", async () => {
    const t = setup();
    await settle();
    t.stop();
    await settle();
    expect(t.sentinels[0].released).toBe(true);
    expect(t.state.cleared).toBe(true);
    expect(t.win.count() + t.doc.count()).toBe(0);
    expect(t.state.requests).toBe(1);
    expect(t.statuses).toEqual(["asking", "held"]);
  });

  it("is used by the dashboard, which shows the mark when the lock is not held", () => {
    const src = readFileSync("src/app/dashboard/DashboardApp.tsx", "utf8");
    expect(src).toMatch(/const wake = useWakeLock\(true\)/);
    expect(src).toMatch(/screenMaySleep=\{wake === "unavailable"\}/);
    expect(src).toContain("Screen may sleep");
  });

  it("launches from the home screen as a standalone web app", () => {
    const manifest = readFileSync("src/app/manifest.ts", "utf8");
    expect(manifest).toMatch(/display: "standalone"/);
    expect(readFileSync("src/app/layout.tsx", "utf8")).toMatch(/appleWebApp: \{ capable: true/);
  });

  it("sends the paired iPad from the home screen icon's start address to the dashboard", () => {
    const res = proxy(new NextRequest("https://home.example/", { headers: { cookie: "hos_device=x" } }));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/dashboard");
    const unpaired = proxy(new NextRequest("https://home.example/dashboard"));
    expect(new URL(unpaired.headers.get("location")!).pathname).toBe("/pair");
  });
});
