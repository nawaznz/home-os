/**
 * Resets a member's password and signs them out on every device.
 *
 *   npm run user:password -- <username>
 *
 * Asks for the new password twice without showing it. It never takes the
 * password as an argument, so it does not end up in shell history. Uses
 * DATABASE_URL from the environment, or from .env.local if that is not set.
 */
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { setPassword } from "../src/server/auth/login";
import { createDb } from "../src/server/db/client";
import { loadEnv } from "./load-env";

loadEnv();
const username = process.argv[2];
if (!username) {
  console.error("Usage: npm run user:password -- <username>");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

async function readHidden(prompt: string): Promise<string> {
  if (!stdin.isTTY) {
    // Piped in: read one line.
    const rl = createInterface({ input: stdin });
    for await (const line of rl) {
      rl.close();
      return line;
    }
    return "";
  }
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let value = "";
    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off("data", onData);
        stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        stdout.write("\n");
        process.exit(130);
      } else if (ch === "\u007f" || ch === "\b") {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

const first = await readHidden(`New password for ${username}: `);
if (stdin.isTTY) {
  const second = await readHidden("Type it again: ");
  if (first !== second) {
    console.error("The two passwords did not match. Nothing changed.");
    process.exit(1);
  }
}

const { pool, db } = createDb(url);
const result = await setPassword(db, username, first);
await pool.end();
if (result.status === "unknown_user") {
  console.error(`No member with username "${username}". Nothing changed.`);
  process.exit(1);
}
if (result.status === "weak") {
  console.error(`The password ${result.problem}. Nothing changed.`);
  process.exit(1);
}
console.log(`Password changed for ${username}. Signed out of ${result.sessionsEnded} session(s).`);
