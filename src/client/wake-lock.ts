/**
 * Keeps the kitchen screen on with the Screen Wake Lock API, and says whether
 * the lock is held. Written without React so the rules can be tested in Node.
 *
 * The browser drops the lock whenever the page is hidden, and iPadOS may also
 * drop it while the page is showing (Low Power Mode, a low battery, the system
 * deciding). So the lock is asked for again: when the page becomes visible
 * (visibilitychange, pageshow, focus), straight away when it is dropped while
 * visible, on any touch while it is not held (a touch counts as user activation
 * on iPadOS), and every 30 seconds while it is not held. Home screen web apps
 * on iPadOS hold the lock from iPadOS 18.4; Guided Access and Auto-Lock "Never"
 * remain the main safeguard (SPEC.md, iPad setup).
 */

/** held: the screen is kept on; asking: a request is pending; unavailable: not supported or refused, the screen may sleep. */
export type WakeStatus = "held" | "asking" | "unavailable";

type Sentinel = {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
};

type Listener = () => void;
type Target = { addEventListener(type: string, l: Listener): void; removeEventListener(type: string, l: Listener): void };

export type WakeEnv = {
  wakeLock?: { request(type: "screen"): Promise<Sentinel> };
  doc: Target & { readonly visibilityState: string };
  win: Target;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
};

/** How often to try again while the lock is not held and the page is showing. */
export const WAKE_RETRY_MS = 30_000;

/** Starts keeping the screen on; returns a function that stops and releases the lock. */
export function keepScreenOn(env: WakeEnv, onStatus: (s: WakeStatus) => void): () => void {
  const wakeLock = env.wakeLock;
  if (!wakeLock) {
    onStatus("unavailable");
    return () => {};
  }
  let sentinel: Sentinel | null = null;
  let pending = false;
  let stopped = false;
  let status: WakeStatus | null = null;
  const set = (s: WakeStatus) => {
    if (s !== status && !stopped) onStatus((status = s));
  };
  const visible = () => env.doc.visibilityState === "visible";
  const held = () => sentinel !== null && !sentinel.released;

  const request = async () => {
    if (stopped || pending || held() || !visible()) return;
    pending = true;
    if (status !== "unavailable") set("asking");
    try {
      const s = await wakeLock.request("screen");
      if (stopped) {
        void s.release().catch(() => {});
        return;
      }
      sentinel = s;
      s.addEventListener("release", () => {
        if (sentinel !== s) return;
        sentinel = null;
        if (stopped) return;
        // Dropped while showing (the system, not us): say so and ask again at once.
        if (visible()) {
          set("unavailable");
          void request();
        }
      });
      set("held");
    } catch {
      // Refused (Low Power Mode, not visible yet, not allowed): the retries below try again.
      set("unavailable");
    } finally {
      pending = false;
    }
  };

  const onShow = () => {
    if (visible()) void request();
  };
  const onTouch = () => {
    if (!held()) void request();
  };
  env.doc.addEventListener("visibilitychange", onShow);
  env.win.addEventListener("pageshow", onShow);
  env.win.addEventListener("focus", onShow);
  env.win.addEventListener("pointerdown", onTouch);
  const timer = env.setInterval(onTouch, WAKE_RETRY_MS);
  void request();

  return () => {
    stopped = true;
    env.doc.removeEventListener("visibilitychange", onShow);
    env.win.removeEventListener("pageshow", onShow);
    env.win.removeEventListener("focus", onShow);
    env.win.removeEventListener("pointerdown", onTouch);
    env.clearInterval(timer);
    const s = sentinel;
    sentinel = null;
    void s?.release().catch(() => {});
  };
}
