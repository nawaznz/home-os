/**
 * Runs a local Postgres for development in .local/pg (git-ignored), on port 54330.
 * Leave it running in its own terminal. Use this DATABASE_URL in .env.local:
 *   postgres://postgres:postgres@localhost:54330/homeos
 */
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const dir = resolve(".local/pg");
const fresh = !existsSync(dir);
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: "postgres",
  password: "postgres",
  // UTF-8 like the hosted database. Without it Windows picks its own code page,
  // which can't store emoji or Arabic names. (Applies when .local/pg is first created.)
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  port: 54330,
  persistent: true,
});

if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase("homeos");
console.log("Postgres running: postgres://postgres:postgres@localhost:54330/homeos (Ctrl+C to stop)");

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
