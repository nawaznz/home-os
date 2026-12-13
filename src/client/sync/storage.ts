import { openDB, type IDBPDatabase } from "idb";
import type { GuestState } from "@/shared/guest";
import type { Mutation } from "@/shared/sync/mutations";
import type { HistoryEntry, SyncState, Viewer } from "@/shared/sync/types";

/** What a device keeps between launches, so it opens with no signal. */
export type Snapshot = {
  viewer: Viewer | null;
  server: SyncState;
  version: number;
  history: Record<string, HistoryEntry>;
  pending: { m: Mutation; ackVersion: number | null }[];
  /** Guest mode as last told by the server (copies saved before guest mode have none). */
  guest?: GuestState;
};

export interface SnapshotStore {
  load(): Promise<Snapshot | null>;
  save(snapshot: Snapshot): Promise<void>;
  clear(): Promise<void>;
}

const KEY = "snapshot";

export function indexedDbStore(name = "home-os"): SnapshotStore {
  let dbPromise: Promise<IDBPDatabase> | null = null;
  const db = () =>
    (dbPromise ??= openDB(name, 1, {
      upgrade(d) {
        d.createObjectStore("kv");
      },
    }));
  return {
    async load() {
      return ((await (await db()).get("kv", KEY)) as Snapshot | undefined) ?? null;
    },
    async save(snapshot) {
      await (await db()).put("kv", snapshot, KEY);
    },
    async clear() {
      await (await db()).delete("kv", KEY);
    },
  };
}

export function memoryStore(): SnapshotStore {
  let value: Snapshot | null = null;
  return {
    async load() {
      return value ? structuredClone(value) : null;
    },
    async save(s) {
      value = structuredClone(s);
    },
    async clear() {
      value = null;
    },
  };
}
