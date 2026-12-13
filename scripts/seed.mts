/**
 * Creates the household and its two members from HOUSEHOLD_NAME and MEMBER_1_* /
 * MEMBER_2_*. Idempotent: existing members keep their current passwords.
 */
import { createDb } from "../src/server/db/client";
import { ensureHousehold, membersFromEnv } from "../src/server/household-setup";
import { loadEnv } from "./load-env";

loadEnv();
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const members = membersFromEnv();
if (members.length === 0) throw new Error("Set MEMBER_1_NAME, MEMBER_1_USERNAME and MEMBER_1_PASSWORD");

const { pool, db } = createDb(url);
const { created } = await ensureHousehold(db, process.env.HOUSEHOLD_NAME || "Home", members);
await pool.end();
console.log(
  `household ready with ${members.length} member(s)` + (created.length ? `; created ${created.join(", ")}` : ""),
);
