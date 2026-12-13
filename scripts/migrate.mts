/** Applies the migrations in drizzle/ to DATABASE_URL. Railway runs this before each deploy. */
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/server/db/client";
import { loadEnv } from "./load-env";

loadEnv();
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const { pool, db } = createDb(url);
await migrate(db, { migrationsFolder: "drizzle" });
await pool.end();
console.log("migrations applied");
