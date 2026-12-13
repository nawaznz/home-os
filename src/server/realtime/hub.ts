import { Client } from "pg";
import { SYNC_CHANNEL } from "../sync/push";

/** `onlyUser` set: the change was to that person's private tasks only, so nobody else may hear of it. */
type Listener = (version: number, onlyUser: string | null) => void;

/**
 * One LISTEN connection per server process, fanned out to every open stream.
 * Notifications are sent by pushMutations inside its transaction, so they
 * arrive only after the change is committed. If the connection drops it
 * reconnects, and every stream is told to re-check, in case it missed one.
 */
class Hub {
  private listeners = new Map<string, Set<Listener>>();
  private client: Client | null = null;
  private connecting: Promise<void> | null = null;
  private retryMs = 1000;

  subscribe(householdId: string, listener: Listener): () => void {
    let set = this.listeners.get(householdId);
    if (!set) this.listeners.set(householdId, (set = new Set()));
    set.add(listener);
    void this.ensureConnected();
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(householdId);
    };
  }

  private ensureConnected(): Promise<void> {
    if (this.client) return Promise.resolve();
    this.connecting ??= this.connect().finally(() => (this.connecting = null));
    return this.connecting;
  }

  private async connect() {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    client.on("notification", (msg) => {
      if (msg.channel !== SYNC_CHANNEL || !msg.payload) return;
      try {
        const { householdId, version, onlyUser } = JSON.parse(msg.payload) as {
          householdId: string;
          version: number;
          onlyUser?: string | null;
        };
        this.listeners.get(householdId)?.forEach((l) => l(version, onlyUser ?? null));
      } catch {
        // Ignore a malformed payload.
      }
    });
    const onLost = () => {
      if (this.client !== client) return;
      this.client = null;
      client.end().catch(() => {});
      setTimeout(() => {
        void this.ensureConnected().then(() => this.nudgeAll());
      }, this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 30_000);
    };
    client.on("error", onLost);
    client.on("end", onLost);
    try {
      await client.connect();
      await client.query(`LISTEN ${SYNC_CHANNEL}`);
      this.client = client;
      this.retryMs = 1000;
    } catch (err) {
      console.error("realtime listen failed", (err as Error).message);
      client.end().catch(() => {});
      setTimeout(() => void this.ensureConnected().then(() => this.nudgeAll()), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 30_000);
    }
  }

  /** Version -1 means "something may have changed; pull to be sure". */
  private nudgeAll() {
    this.listeners.forEach((set) => set.forEach((l) => l(-1, null)));
  }
}

const holder = globalThis as unknown as { __homeOsHub?: Hub };
export const hub = (holder.__homeOsHub ??= new Hub());
