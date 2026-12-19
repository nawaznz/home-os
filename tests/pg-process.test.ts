import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanStale, DATA, DIR_PREFIX, isPostgres, OWNER_FILE } from "./setup/pg-process";

/** A process id that has certainly ended: a child that ran and exited. */
function deadPid(): number {
  return spawnSync(process.execPath, ["-e", ""]).pid!;
}

let root = "";
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(name: string, owner: number | null, postmaster: number | null) {
  const dir = join(root, DIR_PREFIX + name);
  mkdirSync(join(dir, DATA), { recursive: true });
  if (owner !== null) writeFileSync(join(dir, OWNER_FILE), String(owner));
  if (postmaster !== null) writeFileSync(join(dir, DATA, "postmaster.pid"), `${postmaster}\n${join(dir, DATA)}\n0\n54331\n`);
  return dir;
}

describe("leftover test databases", () => {
  it("removes a run whose owner is gone, and one with no owner recorded", () => {
    root = mkdtempSync(join(tmpdir(), "pg-process-test-"));
    const gone = run("gone", deadPid(), deadPid());
    const unowned = run("unowned", null, null);
    expect(cleanStale(root)).toBe(2);
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(unowned)).toBe(false);
  });

  it("leaves a run whose owner is still going", () => {
    root = mkdtempSync(join(tmpdir(), "pg-process-test-"));
    const live = run("live", process.ppid, null);
    expect(cleanStale(root)).toBe(0);
    expect(existsSync(live)).toBe(true);
  });

  it("never kills a process that isn't Postgres, even if a stale folder names it", () => {
    root = mkdtempSync(join(tmpdir(), "pg-process-test-"));
    expect(isPostgres(process.pid)).toBe(false);
    run("reused", deadPid(), process.pid);
    expect(cleanStale(root)).toBe(1);
    // Still here to check.
    expect(isPostgres(process.pid)).toBe(false);
  });

  it("ignores folders that aren't test databases", () => {
    root = mkdtempSync(join(tmpdir(), "pg-process-test-"));
    mkdirSync(join(root, "something-else"));
    expect(cleanStale(root)).toBe(0);
    expect(existsSync(join(root, "something-else"))).toBe(true);
  });
});
