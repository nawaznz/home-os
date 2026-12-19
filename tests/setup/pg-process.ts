/**
 * Keeps the test Postgres from outliving its run. Each run's folder records the
 * Vitest process that owns it (OWNER_FILE), with the database in DATA beneath it
 * (initdb wants an empty folder). At exit the owner stops its own
 * server synchronously, which still works when Vitest leaves with process.exit
 * or on Ctrl+C. If the owner was killed outright, the next run finds the folder,
 * sees the owner gone, stops that server and deletes the folder.
 *
 * Only servers whose owner is gone are touched: a run still going in another
 * terminal is left alone, and a process id is only killed if it is still Postgres.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DIR_PREFIX = "home-os-test-pg-";
export const OWNER_FILE = "home-os-owner.pid";
export const DATA = "data";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** True only if `pid` is running and is a Postgres server, so a reused id is never killed. */
export function isPostgres(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return false;
  if (process.platform === "win32") {
    const r = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true });
    return /^"postgres\.exe"/im.test(r.stdout ?? "");
  }
  const r = spawnSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" });
  return /postgres/.test(r.stdout ?? "");
}

/** The postmaster's process id, from the data folder's postmaster.pid (its first line). */
export function postmasterPid(dataDir: string): number | null {
  try {
    const pid = Number(readFileSync(join(dataDir, "postmaster.pid"), "utf8").split(/\r?\n/)[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

type Proc = { pid: number; ppid: number; command: string };

/** Every running Postgres process (Windows), with its parent and command line. One PowerShell call. */
function windowsPostgres(): Proc[] {
  const r = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name='postgres.exe'\" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  try {
    const raw = JSON.parse(r.stdout || "[]");
    return (Array.isArray(raw) ? raw : [raw]).map((p: { ProcessId: number; ParentProcessId: number; CommandLine: string | null }) => ({
      pid: p.ProcessId,
      ppid: p.ParentProcessId,
      command: p.CommandLine ?? "",
    }));
  } catch {
    return [];
  }
}

function taskkill(pids: number[]): void {
  if (pids.length === 0) return;
  spawnSync("taskkill", ["/f", ...pids.flatMap((p) => ["/pid", String(p)])], { windowsHide: true, stdio: "ignore" });
}

/**
 * Stops a Postgres server and all its child processes at once, synchronously (safe inside
 * process.on("exit")). On Windows the children are listed first and killed together with the
 * server: taskkill /t can miss children once their parent has gone, and they stay running.
 */
export function stopNow(pid: number): void {
  if (!isPostgres(pid)) return;
  if (process.platform === "win32") {
    const procs = windowsPostgres();
    const tree = new Set([pid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of procs) if (tree.has(p.ppid) && !tree.has(p.pid)) (tree.add(p.pid), (grew = true));
    }
    taskkill([...tree]);
  } else {
    // SIGQUIT: immediate shutdown; the postmaster takes its backends with it.
    try {
      process.kill(pid, "SIGQUIT");
    } catch {}
  }
}

/**
 * Windows only: this repo's embedded Postgres child processes whose server has gone (their parent
 * is dead). Nothing else can stop them. A server itself is never matched, only its children.
 */
export function orphanChildren(binDir: string): number[] {
  if (process.platform !== "win32") return [];
  const bin = binDir.replace(/\\/g, "/").toLowerCase();
  return windowsPostgres()
    .filter((p) => p.command.replace(/\\/g, "/").toLowerCase().includes(bin) && p.command.includes("--forkchild") && !alive(p.ppid))
    .map((p) => p.pid);
}

export function claim(runDir: string): void {
  writeFileSync(join(runDir, OWNER_FILE), String(process.pid));
}

function ownerAlive(runDir: string): boolean {
  try {
    const pid = Number(readFileSync(join(runDir, OWNER_FILE), "utf8").trim());
    return Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid);
  } catch {
    // No owner recorded (an older run, or one that died before claiming): stale.
    return false;
  }
}

/**
 * Stops and deletes every leftover test database in `root` whose run is gone, then (with `binDir`,
 * the embedded Postgres binaries) any of their child processes left running. Returns how many
 * folders it removed.
 */
export function cleanStale(root: string, binDir?: string): number {
  let removed = 0;
  for (const name of readdirSync(root)) {
    if (!name.startsWith(DIR_PREFIX)) continue;
    const dir = join(root, name);
    if (ownerAlive(dir)) continue;
    // Older runs kept the database in the folder itself.
    const pid = postmasterPid(join(dir, DATA)) ?? postmasterPid(dir);
    if (pid) stopNow(pid);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    if (!existsSync(dir)) removed++;
  }
  if (binDir) taskkill(orphanChildren(binDir));
  return removed;
}
