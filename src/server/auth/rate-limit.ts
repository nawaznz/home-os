import { sql } from "drizzle-orm";
import type { Db } from "../db/client";

export type Limit = { max: number; windowMs: number };

export const LIMITS = {
  /** Sign-in attempts for one username, from anywhere. */
  loginPerUsername: { max: 10, windowMs: 60 * 60_000 },
  /** Sign-in attempts from one network address, for any username. */
  loginPerIp: { max: 20, windowMs: 60 * 60_000 },
  /** Dashboard pairing attempts per network address. */
  pairPerIp: { max: 10, windowMs: 60 * 60_000 },
  /** Widget feed reads per widget key. iOS refreshes a widget a few times an hour; this leaves room for several widgets. */
  widgetPerKey: { max: 120, windowMs: 60 * 60_000 },
  /** Unknown or turned-off widget keys per network address. */
  widgetBadKeyPerIp: { max: 20, windowMs: 60 * 60_000 },
  /** New widget keys per adult. */
  widgetNewKeyPerUser: { max: 10, windowMs: 60 * 60_000 },
  /** Trips started per adult. Each asks Google for a drive time, so this also caps what it can cost. */
  tripStartPerUser: { max: 20, windowMs: 60 * 60_000 },
  /** Stops, resumes, running late and quiet refreshes per adult. Those with a position may ask Google for a drive time. */
  tripUpdatePerUser: { max: 30, windowMs: 60 * 60_000 },
  /** Arrival calls per arrival key (a phone joins the home Wi-Fi a few times a day). */
  arrivePerKey: { max: 30, windowMs: 60 * 60_000 },
  /** Unknown or turned-off arrival keys per network address. */
  arriveBadKeyPerIp: { max: 20, windowMs: 60 * 60_000 },
  /** New arrival keys per adult. */
  arrivalNewKeyPerUser: { max: 10, windowMs: 60 * 60_000 },
  /** Face photo changes per adult. */
  photoPerUser: { max: 20, windowMs: 60 * 60_000 },
  /** Renewal adds, edits, Renewed and deletes per adult. */
  renewalPerUser: { max: 60, windowMs: 60 * 60_000 },
  /** Flight numbers typed, cleared or chosen per adult. Never a FlightAware lookup: those follow the timer's schedule. */
  flightPerUser: { max: 60, windowMs: 60 * 60_000 },
  /** Song uploads per adult (the playlist holds 60; this leaves room to replace some). */
  songUploadPerUser: { max: 120, windowMs: 60 * 60_000 },
  /** Song title, lullaby, order and delete changes per adult. */
  songEditPerUser: { max: 300, windowMs: 60 * 60_000 },
} satisfies Record<string, Limit>;

/**
 * Counts one attempt against `key` in a fixed window and says whether it is
 * within the limit. One atomic statement, so parallel requests cannot slip past.
 */
export async function hit(db: Db, key: string, limit: Limit, now = Date.now()): Promise<boolean> {
  const windowStart = new Date(now - limit.windowMs);
  const result = await db.execute<{ count: number }>(sql`
    insert into rate_limit (key, window_start, count)
    values (${key}, ${new Date(now)}, 1)
    on conflict (key) do update set
      count = case when rate_limit.window_start <= ${windowStart} then 1 else rate_limit.count + 1 end,
      window_start = case when rate_limit.window_start <= ${windowStart} then ${new Date(now)} else rate_limit.window_start end
    returning count
  `);
  return Number(result.rows[0].count) <= limit.max;
}

/** Clears a counter, after a successful sign-in. */
export async function reset(db: Db, key: string) {
  await db.execute(sql`delete from rate_limit where key = ${key}`);
}
