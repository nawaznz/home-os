import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { routesUsage } from "../db/schema";

/**
 * A budget for Google Routes API calls, so leave now can never use up the
 * key's daily cap and "On my way home" always gets its drive time.
 *
 * Calls are counted per Google quota day (Google resets daily caps at
 * midnight Pacific time: 9 pm in Auckland in summer, 8 or 10 pm otherwise).
 * Every call claims a slot first, in one statement, so two at once can't both
 * take the last one:
 * - "On my way home" may call while the day's total is under the cap;
 * - leave now only while it is under the cap less the trip reserve.
 * The cap and reserve come from ROUTES_DAILY_CAP (default 100) and
 * ROUTES_TRIP_RESERVE (default 40). Each claim logs the day's counts, numbers only.
 */

export type RoutesPurpose = "trip" | "leave";
type Env = Record<string, string | undefined>;

const QUOTA_ZONE = "America/Los_Angeles";

function int(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

export function routesBudget(env: Env = process.env) {
  const cap = int(env.ROUTES_DAILY_CAP, 100);
  const reserve = Math.min(int(env.ROUTES_TRIP_RESERVE, 40), cap);
  return { cap, reserve, leaveLimit: cap - reserve };
}

/** Google's quota day for an instant, as YYYY-MM-DD. */
export function quotaDay(now: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: QUOTA_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** When Google's quota day after `now` begins. */
export function quotaResetsAt(now: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: QUOTA_ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const intoDay = (Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000 + (now % 1000);
  return now - intoDay + 24 * 3600_000;
}

/** Takes a slot for one Routes call, or says no when the budget for this purpose is spent. */
export async function claimRoutesCall(db: Db, purpose: RoutesPurpose, now = Date.now(), env: Env = process.env): Promise<boolean> {
  const { cap, leaveLimit } = routesBudget(env);
  const limit = purpose === "trip" ? cap : leaveLimit;
  if (limit <= 0) return false;
  const day = quotaDay(now);
  const t = purpose === "trip" ? 1 : 0;
  const l = purpose === "leave" ? 1 : 0;
  const [row] = await db
    .insert(routesUsage)
    .values({ day, trip: t, leave: l })
    .onConflictDoUpdate({
      target: routesUsage.day,
      set: { trip: sql`${routesUsage.trip} + ${t}`, leave: sql`${routesUsage.leave} + ${l}` },
      setWhere: sql`${routesUsage.trip} + ${routesUsage.leave} < ${limit}`,
    })
    .returning();
  if (!row) return false;
  console.log(`routes calls ${day}: ${row.trip + row.leave} (trip ${row.trip}, leave ${row.leave})`);
  return true;
}

export type RoutesUsage = { day: string; trip: number; leave: number; total: number; cap: number; leaveLimit: number; resetsAt: number };

export async function routesUsageToday(db: Db, now = Date.now(), env: Env = process.env): Promise<RoutesUsage> {
  const day = quotaDay(now);
  const rows = await db.select().from(routesUsage).where(sql`${routesUsage.day} = ${day}`);
  const trip = rows[0]?.trip ?? 0;
  const leave = rows[0]?.leave ?? 0;
  const { cap, leaveLimit } = routesBudget(env);
  return { day, trip, leave, total: trip + leave, cap, leaveLimit, resetsAt: quotaResetsAt(now) };
}
