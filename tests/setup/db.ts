import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { inject } from "vitest";
import { createDb, type Db } from "@/server/db/client";
import { appUser, household } from "@/server/db/schema";

let counter = 0;

/** A fresh, migrated database for one test file. */
export async function freshDb(): Promise<{ db: Db; url: string; close: () => Promise<void> }> {
  const base = inject("pgBaseUrl");
  const name = `t_${process.pid}_${Date.now()}_${counter++}`;
  const admin = new Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = `${base}/${name}`;
  const { pool, db } = createDb(url);
  await migrate(db, { migrationsFolder: "drizzle" });
  return { db, url, close: () => pool.end() };
}

/**
 * A household with two adults. Usernames must be unique across the database.
 * Password hashes are placeholders; auth tests make real ones.
 */
export async function seedHousehold(db: Db, tag = "a") {
  const [home] = await db.insert(household).values({ name: `Home ${tag}` }).returning();
  const users = await db
    .insert(appUser)
    .values([
      { householdId: home.id, name: "Amal", username: `amal-${tag}`, passwordHash: "x" },
      { householdId: home.id, name: "Bilal", username: `bilal-${tag}`, passwordHash: "x" },
    ])
    .returning();
  return { householdId: home.id, amal: users[0], bilal: users[1] };
}
