/**
 * Starts a real Postgres for the database tests (embedded-postgres, no install
 * needed). A real server matters: the ordering test needs two transactions
 * running at once.
 *
 * It never outlives the run (pg-process.ts): leftovers from a killed run are
 * stopped first, and this run's server and all its child processes are
 * stopped synchronously at teardown, or when the process exits. Ctrl+C and Vitest's own "close timed out" both end in
 * process.exit, where the library's async exit hook never gets to run.
 */
import EmbeddedPostgres from "embedded-postgres";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { claim, cleanStale, DATA, DIR_PREFIX, postmasterPid, stopNow } from "./pg-process";

const PORT = 54331;

export default async function setup(project: TestProject) {
  cleanStale(tmpdir(), join(process.cwd(), "node_modules", "@embedded-postgres"));
  const dir = mkdtempSync(join(tmpdir(), DIR_PREFIX));
  claim(dir);
  // Synchronous, so it runs inside process.exit.
  const onExit = () => {
    const pid = postmasterPid(join(dir, DATA));
    if (pid) stopNow(pid);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {}
  };
  process.once("exit", onExit);

  const pg = new EmbeddedPostgres({
    databaseDir: join(dir, DATA),
    user: "postgres",
    password: "postgres",
    // UTF-8 like the hosted database. Without it Windows picks its own code page,
    // which can't store emoji or Arabic names.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    port: PORT,
    persistent: false,
    onLog: () => {},
  });
  await pg.initialise();
  await pg.start();

  project.provide("pgBaseUrl", `postgres://postgres:postgres@localhost:${PORT}`);
  // Not pg.stop(): on Windows its taskkill /t can leave the server's children running. stopNow lists
  // them first and kills them all; after it, pg.stop() would wait for an exit that has already happened.
  return () => {
    process.off("exit", onExit);
    onExit();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    pgBaseUrl: string;
  }
}
