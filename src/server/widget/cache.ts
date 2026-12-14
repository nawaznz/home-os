import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { WidgetFeed } from "@/shared/widget";
import type { Db } from "../db/client";
import { household } from "../db/schema";

/**
 * Finished widget feeds, kept in memory for a minute so frequent widget
 * refreshes cost one key lookup and one version check. An entry is used only
 * while the household's change counter is unchanged, so a list change shows
 * at once; calendar changes (which don't move the counter) show within a minute.
 */
export const FEED_TTL_MS = 60_000;
const MAX_ENTRIES = 50;

type Entry = { version: number; includePrivate: boolean; builtAt: number; body: string; etag: string };
const entries = new Map<string, Entry>();

export async function householdVersion(db: Db, householdId: string): Promise<number> {
  const [row] = await db.select({ v: household.syncVersion }).from(household).where(eq(household.id, householdId));
  return row?.v ?? 0;
}

/** The cached feed for this key, or a fresh one from `build`. */
export async function cachedFeed(
  db: Db,
  key: { keyId: string; householdId: string; includePrivate: boolean },
  build: () => Promise<WidgetFeed>,
  now = Date.now(),
): Promise<{ body: string; etag: string; cached: boolean }> {
  const version = await householdVersion(db, key.householdId);
  const hit = entries.get(key.keyId);
  if (hit && hit.version === version && hit.includePrivate === key.includePrivate && now - hit.builtAt < FEED_TTL_MS) {
    return { body: hit.body, etag: hit.etag, cached: true };
  }
  const body = JSON.stringify(await build());
  const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
  entries.delete(key.keyId);
  entries.set(key.keyId, { version, includePrivate: key.includePrivate, builtAt: now, body, etag });
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  return { body, etag, cached: false };
}

/** Drops a key's feed, when the key is turned off or its private-task choice changes. */
export function forgetFeed(keyId?: string) {
  if (keyId) entries.delete(keyId);
  else entries.clear();
}
