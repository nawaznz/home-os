import { GUEST_OFF, type GuestState } from "@/shared/guest";
import type { Renewal } from "@/shared/renewals";
import type { Trip } from "@/shared/trips";
import { applyAll } from "@/shared/sync/apply";
import { touchedIds, type Mutation, type MutationInput } from "@/shared/sync/mutations";
import { emptyState, type HistoryEntry, type PullResult, type SyncState, type Viewer } from "@/shared/sync/types";
import { newId } from "../ids";
import type { Snapshot, SnapshotStore } from "./storage";

export type SyncStatus = {
  ready: boolean;
  online: boolean;
  /** Changes made on this device the server has not confirmed yet. */
  unsent: number;
  signedOut: boolean;
  /**
   * The server refused this device's queued changes several times in a row (an
   * error answer, not a lost connection). Automatic retries have stopped; the
   * screen says the changes couldn't be saved and offers Try again or Discard.
   */
  failed: boolean;
};

/** Refusals in a row before giving up and saying so. */
export const FAIL_LIMIT = 3;
export const IDLE_STATUS: SyncStatus = { ready: false, online: true, unsent: 0, signedOut: false, failed: false };

type Pending = Snapshot["pending"][number];

/**
 * Keeps one device's copy of the household's lists.
 *
 * - `server` is the last state the server confirmed, at `version`.
 * - `pending` is this device's changes, oldest first, kept until a pull shows
 *   the server has them (ackVersion set and the pulled version has reached it).
 * - `view`, what the screen shows, is `server` with `pending` replayed on top.
 *   Replaying is safe because applying a change twice changes nothing more.
 *
 * Everything is saved to IndexedDB after each change, so the list opens with no
 * signal and queued changes survive the app being closed.
 */
export class SyncEngine {
  view: SyncState = emptyState();
  history: Record<string, HistoryEntry> = {};
  viewer: Viewer | null = null;
  /** Guest mode as last told by the server. */
  guest: GuestState = GUEST_OFF;
  /** Trips home on the way or just ended, as of the last pull. Not kept offline: old trips are no use. */
  trips: Trip[] = [];
  /** Renewals as of the last pull. Not kept offline: a short list that comes with every pull. */
  renewals: Renewal[] = [];
  status: SyncStatus = { ...IDLE_STATUS };
  /** Rows with a change on this device the server has not confirmed yet. Read-only, for the screen. */
  unsentIds: ReadonlySet<string> = new Set();
  /** Increases on every change, for React to notice. */
  tick = 0;

  private server: SyncState = emptyState();
  private version = 0;
  private pending: Pending[] = [];
  private listeners = new Set<() => void>();
  private flushing = false;
  private pulling: Promise<void> | null = null;
  private pullAgain = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryBaseMs: number;
  private retryMs: number;
  private serverFailures = 0;
  private guestTimer: ReturnType<typeof setTimeout> | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  /**
   * Asked before dropping changes the server refused. If it says this page is an
   * old build, the changes are kept for the new build to send after a reload.
   */
  isOutdated: () => Promise<boolean>;

  constructor(
    private store: SnapshotStore,
    private http: typeof fetch = (...args) => fetch(...args),
    private clock: () => number = Date.now,
    options: { isOutdated?: () => Promise<boolean>; retryMs?: number } = {},
  ) {
    this.retryBaseMs = options.retryMs ?? 2000;
    this.retryMs = this.retryBaseMs;
    this.isOutdated = options.isOutdated ?? (async () => false);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Loads the saved copy, then checks in with the server. */
  async start() {
    const saved = await this.store.load();
    if (saved) {
      this.viewer = saved.viewer;
      // Copies saved before settings existed have none.
      this.server = { ...saved.server, settings: saved.server.settings ?? emptyState().settings };
      this.version = saved.version;
      this.history = saved.history;
      this.pending = saved.pending;
      this.guest = saved.guest ?? GUEST_OFF;
    }
    this.status = { ...this.status, ready: true };
    this.recompute();
    await this.refreshViewer();
    void this.flush();
    await this.pull();
  }

  /** A device (the kitchen screen) in guest mode holds no lists and makes no changes to them. */
  private get guestDevice() {
    return this.viewer?.kind === "device" && this.guest.on;
  }

  /** Records a change on this device at once and sends it when it can. */
  mutate(input: MutationInput): Mutation {
    const m = { ...input, mid: newId(), at: this.clock() } as Mutation;
    if (this.guestDevice) return m;
    this.pending.push({ m, ackVersion: null });
    this.recompute();
    this.save();
    void this.flush();
    return m;
  }

  /** Fetches changes newer than what this device has. Calls during a pull are folded into one more pull. */
  pull(): Promise<void> {
    if (this.pulling) {
      this.pullAgain = true;
      return this.pulling;
    }
    this.pulling = (async () => {
      do {
        this.pullAgain = false;
        await this.pullOnce();
      } while (this.pullAgain);
    })().finally(() => (this.pulling = null));
    return this.pulling;
  }

  /** The server says the household is at `version` (or -1: unknown). */
  onRemoteVersion(version: number) {
    if (version < 0 || version > this.version) void this.pull();
  }

  setOnline(online: boolean) {
    if (online === this.status.online) return;
    this.status = { ...this.status, online };
    this.emit();
    if (online) {
      void this.flush();
      void this.pull();
    }
  }

  async signOut() {
    await this.store.clear();
    this.viewer = null;
    this.server = emptyState();
    this.version = 0;
    this.pending = [];
    this.history = {};
    this.recompute();
  }

  getVersion() {
    return this.version;
  }

  private async refreshViewer() {
    try {
      const res = await this.http("/api/me", { cache: "no-store" });
      if (res.status === 401) return this.markSignedOut();
      if (!res.ok) return;
      const viewer = (await res.json()) as Viewer;
      if (this.viewer && this.viewer.householdId !== viewer.householdId) {
        // Another household's copy must not survive a sign-in.
        await this.signOut();
      }
      this.viewer = viewer;
      this.save();
      this.emit();
    } catch {
      this.setOnline(false);
    }
  }

  private async pullOnce() {
    try {
      const res = await this.http(`/api/sync?since=${this.version}`, { cache: "no-store" });
      if (res.status === 401) return this.markSignedOut();
      if (!res.ok) throw new Error(`pull ${res.status}`);
      this.applyPull((await res.json()) as PullResult);
      this.setOnline(true);
    } catch {
      this.setOnline(false);
    }
  }

  /** Exposed for tests. */
  applyPull(result: PullResult) {
    if (result.full) {
      this.server = emptyState();
      this.history = {};
    } else {
      this.server = {
        groceries: { ...this.server.groceries },
        tasks: { ...this.server.tasks },
        suggestions: { ...this.server.suggestions },
        settings: this.server.settings,
      };
      this.history = { ...this.history };
    }
    for (const g of result.groceries) {
      if (g.deletedAt === null) this.server.groceries[g.id] = g;
      else delete this.server.groceries[g.id];
    }
    for (const t of result.tasks) {
      if (t.deletedAt === null) this.server.tasks[t.id] = t;
      else delete this.server.tasks[t.id];
    }
    if (result.settings) this.server.settings = result.settings;
    // Tasks their creator has made private since this device last saw them.
    for (const id of result.removedTaskIds ?? []) delete this.server.tasks[id];
    for (const s of result.suggestions) {
      if (s.deletedAt === null) this.server.suggestions[s.id] = s;
      else delete this.server.suggestions[s.id];
    }
    for (const h of result.history) this.history[h.nameKey] = h;
    this.version = Math.max(this.version, result.version);
    if (result.guest) this.setGuestState(result.guest);
    if (result.trips) this.trips = result.trips;
    if (result.renewals) this.renewals = result.renewals;
    // Names, cars and photos change rarely; take the latest with each pull.
    if (result.members && this.viewer) this.viewer = { ...this.viewer, members: result.members };
    if (this.guestDevice) {
      // Guest mode: the server sent no lists; keep none, and start from scratch once it ends.
      this.pending = [];
      this.version = 0;
    }
    // A change is confirmed once the server state we hold includes its version.
    this.pending = this.pending.filter((p) => p.ackVersion === null || p.ackVersion > this.version);
    this.recompute();
    this.save();
  }

  private async flush() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (;;) {
        const batch = this.pending.filter((p) => p.ackVersion === null).slice(0, 100);
        if (batch.length === 0) break;
        let res: Response;
        try {
          res = await this.http("/api/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ mutations: batch.map((p) => p.m) }),
          });
        } catch {
          this.setOnline(false);
          this.scheduleRetry();
          return;
        }
        if (res.status === 401) return this.markSignedOut();
        if (res.status === 400) {
          // Most likely this page is an older build than the server: keep the changes and let it reload.
          if (await this.isOutdated()) return;
          // Otherwise the server refused them: count it like any other error answer.
          return this.serverRefused();
        }
        if (res.status === 409 && ((await res.json().catch(() => null)) as { error?: string } | null)?.error === "guest_mode") {
          // Guest mode started: the kitchen screen's own list changes are dropped with its lists.
          this.pending = [];
          this.recompute();
          this.save();
          void this.pull();
          return;
        }
        if (!res.ok) return this.serverRefused();
        const { version } = (await res.json()) as { version: number };
        const sent = new Set(batch.map((p) => p.m.mid));
        for (const p of this.pending) if (sent.has(p.m.mid)) p.ackVersion = version;
        this.retryMs = this.retryBaseMs;
        this.serverFailures = 0;
        if (this.status.failed) this.status = { ...this.status, failed: false };
        this.setOnline(true);
        this.save();
        await this.pull();
      }
    } finally {
      this.flushing = false;
      this.updateUnsent();
    }
  }

  /** The server answered with an error. Retry a few times, then stop and say so. */
  private serverRefused() {
    this.serverFailures++;
    if (this.serverFailures < FAIL_LIMIT) return this.scheduleRetry();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.status = { ...this.status, failed: true };
    this.emit();
  }

  /**
   * Takes the guest state the server sent, and arranges a fresh pull when it
   * ends by itself, so the screen goes back without waiting for another change.
   */
  private setGuestState(guest: GuestState) {
    this.guest = guest;
    if (this.guestTimer) clearTimeout(this.guestTimer);
    this.guestTimer = null;
    if (!guest.on || guest.until === null) return;
    // If this device's clock runs ahead of the server's, the server still says "on": ask again shortly.
    const left = guest.until - this.clock();
    const wait = left > 0 ? left + 2000 : 15_000;
    this.guestTimer = setTimeout(() => void this.pull(), Math.min(wait, 2 ** 31 - 1));
  }

  /**
   * Turns guest mode on or off, or sets the PIN, through the server. Returns the
   * server's answer; on success the new state applies here at once and every
   * device pulls it.
   */
  async guestRequest(
    body: { action: "on" } | { action: "off"; pin?: string } | { action: "pin"; pin: string },
  ): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
    let res: Response;
    try {
      res = await this.http("/api/guest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return { ok: false, status: 0, data: null };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data?.guest) {
      this.setGuestState(data.guest as GuestState);
      if (this.guestDevice) {
        this.server = { ...emptyState(), settings: this.server.settings };
        this.history = {};
        this.pending = [];
        this.version = 0;
      }
      this.recompute();
      this.save();
      void this.pull();
    }
    return { ok: res.ok, status: res.status, data };
  }

  /** "Try again" after the server refused changes. */
  retryNow() {
    this.serverFailures = 0;
    this.retryMs = this.retryBaseMs;
    this.status = { ...this.status, failed: false };
    this.emit();
    void this.flush();
  }

  /** "Discard" after the server refused changes: drop this device's unsent changes. */
  discardUnsent() {
    this.pending = this.pending.filter((p) => p.ackVersion !== null);
    this.serverFailures = 0;
    this.status = { ...this.status, failed: false };
    this.recompute();
    this.save();
    void this.pull();
  }

  private scheduleRetry() {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, 60_000);
  }

  private markSignedOut() {
    this.status = { ...this.status, signedOut: true };
    this.emit();
  }

  private recompute() {
    const actorId = this.viewer?.kind === "user" ? this.viewer.userId : null;
    this.view = applyAll(
      this.server,
      this.pending.map((p) => p.m),
      { actorId, now: this.clock() },
    );
    this.updateUnsent();
  }

  private updateUnsent() {
    const waiting = this.pending.filter((p) => p.ackVersion === null);
    const ids = new Set<string>();
    for (const p of waiting) {
      const t = touchedIds(p.m);
      for (const id of [...t.groceries, ...t.tasks, ...t.suggestions]) ids.add(id);
    }
    this.unsentIds = ids;
    this.status = { ...this.status, unsent: waiting.length };
    this.emit();
  }

  private save() {
    const snapshot: Snapshot = {
      viewer: this.viewer,
      server: this.server,
      version: this.version,
      history: this.history,
      pending: this.pending.map((p) => ({ ...p })),
      guest: this.guest,
    };
    this.saveChain = this.saveChain
      .then(() => this.store.save(snapshot))
      .catch((err) => console.error("saving offline copy failed", err));
  }

  /** Resolves when everything queued has been written to storage. For tests. */
  saved() {
    return this.saveChain;
  }

  private emit() {
    this.tick++;
    this.listeners.forEach((l) => l());
  }
}
