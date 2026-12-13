import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

type Holder = { pool?: Pool; db?: Db };
const holder = globalThis as unknown as { __homeOsDb?: Holder };
holder.__homeOsDb ??= {};

export function createDb(connectionString: string): { pool: Pool; db: Db } {
  const pool = new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  // An idle client losing its connection should not crash the server.
  pool.on("error", (err) => console.error("postgres pool error", err.message));
  return { pool, db: drizzle(pool, { schema }) };
}

/** The app's shared connection pool, made on first use. */
export function getDb(): Db {
  const h = holder.__homeOsDb!;
  if (!h.db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const made = createDb(url);
    h.pool = made.pool;
    h.db = made.db;
  }
  return h.db;
}
