/**
 * Starts a real Postgres for the database tests (embedded-postgres, no install
 * needed). A real server matters: the ordering test needs two transactions
 * running at once.
 */
import EmbeddedPostgres from "embedded-postgres";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

const PORT = 54331;

export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), "home-os-test-pg-"));
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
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
  return async () => {
    await pg.stop();
    rmSync(dir, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    pgBaseUrl: string;
  }
}
