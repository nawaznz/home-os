import { eq, sql } from "drizzle-orm";
import { guestStateAt, isGuestPin, type GuestState } from "@/shared/guest";
import { resolveSettings } from "@/shared/settings";
import type { Viewer } from "@/shared/sync/types";
import { hashPassword, verifyPassword } from "./auth/passwords";
import type { Db } from "./db/client";
import { household } from "./db/schema";
import { SYNC_CHANNEL, storedSettings } from "./sync/push";

/** Wrong PINs on the kitchen screen before it locks. */
export const PIN_TRIES = 5;
/** How long it stays locked, and how long a wrong try is remembered. */
export const PIN_LOCK_MS = 15 * 60_000;

type Reader = Pick<Db, "select">;

/** Guest mode for a household as of `now`, worked out on the server (the device's clock plays no part). */
export async function loadGuest(db: Reader, householdId: string, now = Date.now()): Promise<GuestState> {
  const [row] = await db
    .select({ since: household.guestSince, pinHash: household.guestPinHash, settings: household.settings })
    .from(household)
    .where(eq(household.id, householdId));
  if (!row) throw new Error("unknown household");
  return guestFromRow(row, now);
}

export function guestFromRow(
  row: { since: Date | null; pinHash: string | null; settings: unknown },
  now: number,
): GuestState {
  const offAt = resolveSettings(storedSettings(row.settings).settings)["guest.offAt"];
  return guestStateAt(row.since?.getTime() ?? null, offAt, row.pinHash !== null, now);
}

/**
 * The one rule for personal data (lists, and later the calendar, inbox, leave
 * now and suggestions): a person always gets it; a device such as the kitchen
 * screen gets none while guest mode is on.
 */
export async function mayReceivePersonal(db: Reader, viewer: Viewer, now = Date.now()): Promise<boolean> {
  if (viewer.kind === "user") return true;
  return !(await loadGuest(db, viewer.householdId, now)).on;
}

/** Bumps the household's version and tells every device, so they all pull the new guest state. */
async function announce(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], householdId: string) {
  const [bumped] = await tx
    .update(household)
    .set({ syncVersion: sql`${household.syncVersion} + 1` })
    .where(eq(household.id, householdId))
    .returning({ version: household.syncVersion });
  await tx.execute(
    sql`select pg_notify(${SYNC_CHANNEL}, ${JSON.stringify({ householdId, version: bumped.version, onlyUser: null })})`,
  );
}

/** Turns guest mode on (from a phone or the kitchen screen) or off (from a phone; the kitchen screen needs the PIN). */
export async function setGuest(db: Db, householdId: string, on: boolean, now = Date.now()): Promise<GuestState> {
  return db.transaction(async (tx) => {
    const current = await loadGuest(tx, householdId, now);
    if (current.on === on) return current;
    await tx
      .update(household)
      .set({ guestSince: on ? new Date(now) : null })
      .where(eq(household.id, householdId));
    await announce(tx, householdId);
    return loadGuest(tx, householdId, now);
  });
}

/** Sets or changes the PIN, from a phone. Stored as an Argon2id hash only. */
export async function setGuestPin(db: Db, householdId: string, pin: string): Promise<void> {
  if (!isGuestPin(pin)) throw new Error("bad pin");
  const pinHash = await hashPassword(pin);
  await db.transaction(async (tx) => {
    await tx.update(household).set({ guestPinHash: pinHash }).where(eq(household.id, householdId));
    await announce(tx, householdId);
  });
  await db.execute(sql`delete from rate_limit where key = ${pinKey(householdId)}`);
}

export type PinResult =
  | { ok: true; guest: GuestState }
  | { ok: false; error: "not_on" | "no_pin" | "bad_pin" }
  | { ok: false; error: "wrong_pin"; triesLeft: number }
  | { ok: false; error: "locked"; retryInMs: number };

const pinKey = (householdId: string) => `guest-pin:${householdId}`;

/**
 * Takes one PIN try for the household, in one atomic statement so parallel
 * tries cannot slip past. Counts tries made within 15 minutes of each other;
 * the 5th starts a 15-minute lock, during which every try (even the right
 * PIN) is refused and the lock is not extended. Returns the try's number, or
 * the lock's remaining time.
 */
async function takeTry(db: Db, householdId: string, now: number): Promise<{ n: number } | { lockedForMs: number }> {
  const cutoff = new Date(now - PIN_LOCK_MS);
  const at = new Date(now);
  const result = await db.execute<{ count: number; window_start: Date | string }>(sql`
    insert into rate_limit (key, window_start, count)
    values (${pinKey(householdId)}, ${at}, 1)
    on conflict (key) do update set
      count = case when rate_limit.window_start <= ${cutoff} then 1 else rate_limit.count + 1 end,
      window_start = case
        when rate_limit.window_start > ${cutoff} and rate_limit.count >= ${PIN_TRIES} then rate_limit.window_start
        else ${at} end
    returning count, window_start
  `);
  const row = result.rows[0];
  const n = Number(row.count);
  if (n <= PIN_TRIES) return { n };
  const lockedAt = new Date(row.window_start).getTime();
  return { lockedForMs: Math.max(0, lockedAt + PIN_LOCK_MS - now) };
}

/** The kitchen screen's way to turn guest mode off: the household's PIN, with wrong tries limited. */
export async function turnOffWithPin(db: Db, householdId: string, pin: unknown, now = Date.now()): Promise<PinResult> {
  const [row] = await db
    .select({ since: household.guestSince, pinHash: household.guestPinHash, settings: household.settings })
    .from(household)
    .where(eq(household.id, householdId));
  if (!row) throw new Error("unknown household");
  if (!guestFromRow(row, now).on) return { ok: false, error: "not_on" };
  if (!row.pinHash) return { ok: false, error: "no_pin" };
  if (!isGuestPin(pin)) return { ok: false, error: "bad_pin" };

  const taken = await takeTry(db, householdId, now);
  if ("lockedForMs" in taken) return { ok: false, error: "locked", retryInMs: taken.lockedForMs };
  if (!(await verifyPassword(row.pinHash, pin))) {
    if (taken.n >= PIN_TRIES) return { ok: false, error: "locked", retryInMs: PIN_LOCK_MS };
    return { ok: false, error: "wrong_pin", triesLeft: PIN_TRIES - taken.n };
  }
  await db.execute(sql`delete from rate_limit where key = ${pinKey(householdId)}`);
  return { ok: true, guest: await setGuest(db, householdId, false, now) };
}
