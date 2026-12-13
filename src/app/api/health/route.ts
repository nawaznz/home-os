import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/server/db/client";

/**
 * For Railway's healthcheck: 200 when the app can reach the database, 503 when
 * it cannot. Says nothing else about the app.
 */
export async function GET() {
  await connection();
  try {
    await Promise.race([
      getDb().execute(sql`select 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
    ]);
    return Response.json(
      { ok: true, build: process.env.APP_BUILD_ID ?? null },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
