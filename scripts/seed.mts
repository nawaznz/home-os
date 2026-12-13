/** Creates the household and its two members from HOUSEHOLD_NAME and HOUSEHOLD_MEMBERS. Idempotent. */
import { createDb } from "../src/server/db/client";
import { ensureHousehold, parseMembers } from "../src/server/household-setup";
import { loadEnv } from "./load-env";

loadEnv();
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const members = parseMembers(process.env.HOUSEHOLD_MEMBERS ?? "");
if (members.length === 0) throw new Error("HOUSEHOLD_MEMBERS is empty");

const { pool, db } = createDb(url);
await ensureHousehold(db, process.env.HOUSEHOLD_NAME || "Home", members);
await pool.end();
console.log(`household ready with ${members.length} member(s)`);
