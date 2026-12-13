import { sql } from "drizzle-orm";
import type { Db } from "../db/client";

export type Limit = { max: number; windowMs: number };

export const LIMITS = {
  /** Code emails per address. */
  codeRequestPerEmail: { max: 3, windowMs: 15 * 60_000 },
  /** Code emails per network address. */
  codeRequestPerIp: { max: 10, windowMs: 60 * 60_000 },
  /** Code checks per address, across all its codes. */
  verifyPerEmail: { max: 10, windowMs: 60 * 60_000 },
  /** Code checks per network address. */
  verifyPerIp: { max: 20, windowMs: 60 * 60_000 },
  /** Dashboard pairing attempts per network address. */
  pairPerIp: { max: 10, windowMs: 60 * 60_000 },
} satisfies Record<string, Limit>;

/** Wrong guesses allowed on one code before it stops working. */
export const MAX_ATTEMPTS_PER_CODE = 5;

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
