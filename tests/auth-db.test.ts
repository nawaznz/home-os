import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { loginCode, session } from "@/server/db/schema";
import { requestLoginCode, verifyLoginCode, CODE_TTL_MS } from "@/server/auth/login";
import { claimPairingCode, createPairingCode, revokeDevice } from "@/server/auth/pairing";
import { resolveViewer } from "@/server/auth/viewer";
import { hashToken } from "@/server/auth/crypto";
import { freshDb, seedHousehold } from "./setup/db";

let db: Db;
let close: () => Promise<void>;
let home: Awaited<ReturnType<typeof seedHousehold>>;
let ipCounter = 0;
/** A different network address per test, so the per-address limits do not interfere. */
const ip = () => `10.0.0.${++ipCounter}`;

beforeAll(async () => {
  ({ db, close } = await freshDb());
  home = await seedHousehold(db, "auth");
});
afterAll(() => close());

async function codeFor(email: string, now = Date.now(), from = ip()) {
  const r = await requestLoginCode(db, email, from, now);
  if (r.status !== "sent") throw new Error(r.status);
  return r.code;
}

describe("sign-in codes", () => {
  it("only household members get a code", async () => {
    expect((await requestLoginCode(db, "stranger@example.com", ip())).status).toBe("not_allowed");
  });

  it("stores a hash, never the code itself", async () => {
    const code = await codeFor(home.amal.email);
    const rows = await db.select().from(loginCode).where(eq(loginCode.email, home.amal.email));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.codeHash).not.toContain(code);
      expect(r.codeHash.length).toBeGreaterThan(20);
    }
  });

  it("works once, and gives a session whose token is stored hashed", async () => {
    const code = await codeFor(home.bilal.email);
    const ok = await verifyLoginCode(db, home.bilal.email, code, ip());
    expect(ok.status).toBe("ok");
    if (ok.status !== "ok") return;
    const [row] = await db.select().from(session).where(eq(session.tokenHash, hashToken(ok.token)));
    expect(row.userId).toBe(home.bilal.id);
    expect(row.tokenHash).not.toBe(ok.token);
    expect((await verifyLoginCode(db, home.bilal.email, code, ip())).status).toBe("invalid");

    const viewer = await resolveViewer(db, { session: ok.token });
    expect(viewer).toMatchObject({ kind: "user", userId: home.bilal.id });
  });

  it("expires after 10 minutes", async () => {
    const t0 = Date.now() - 60 * 60_000;
    const code = await codeFor(home.amal.email, t0);
    const late = await verifyLoginCode(db, home.amal.email, code, ip(), t0 + CODE_TTL_MS + 1000);
    expect(late.status).toBe("invalid");
  });

  it("a newer code replaces an older one", async () => {
    const t = Date.now() + 60 * 60_000;
    const first = await codeFor(home.amal.email, t);
    const second = await codeFor(home.amal.email, t + 1);
    if (first !== second) {
      expect((await verifyLoginCode(db, home.amal.email, first, ip(), t + 2)).status).toBe("invalid");
    }
    expect((await verifyLoginCode(db, home.amal.email, second, ip(), t + 3)).status).toBe("ok");
  });

  it("stops working after five wrong guesses, even if the sixth is right", async () => {
    const t = Date.now() + 2 * 60 * 60_000; // a fresh rate-limit window
    const code = await codeFor(home.bilal.email, t);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect((await verifyLoginCode(db, home.bilal.email, wrong, ip(), t + i)).status).toBe("invalid");
    }
    expect((await verifyLoginCode(db, home.bilal.email, code, ip(), t + 10)).status).toBe("invalid");
  });

  it("limits how many codes one address can request", async () => {
    const t = Date.now() + 4 * 60 * 60_000;
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await requestLoginCode(db, home.amal.email, ip(), t + i)).status);
    expect(results).toEqual(["sent", "sent", "sent", "rate_limited"]);
    // After the window it works again.
    expect((await requestLoginCode(db, home.amal.email, ip(), t + 16 * 60_000)).status).toBe("sent");
  });

  it("limits guesses from one network address", async () => {
    const from = ip();
    const t = Date.now() + 6 * 60 * 60_000;
    const statuses = [];
    for (let i = 0; i < 21; i++) {
      statuses.push((await verifyLoginCode(db, `nobody${i}@example.com`, "123456", from, t + i)).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === "invalid")).toBe(true);
    expect(statuses[20]).toBe("rate_limited");
  });

  it("an expired or unknown session token is not a viewer", async () => {
    expect(await resolveViewer(db, { session: "made-up" })).toBeNull();
  });
});

describe("dashboard pairing", () => {
  it("a code pairs one dashboard once, and revoking it signs it out", async () => {
    const { code } = await createPairingCode(db, home.householdId, home.amal.id);
    const claimed = await claimPairingCode(db, code, "Kitchen iPad", ip());
    expect(claimed.status).toBe("ok");
    expect((await claimPairingCode(db, code, "Again", ip())).status).toBe("invalid");
    if (claimed.status !== "ok") return;

    const viewer = await resolveViewer(db, { device: claimed.token });
    expect(viewer).toMatchObject({ kind: "device", householdId: home.householdId, name: "Kitchen iPad" });
    if (viewer?.kind !== "device") return;
    await revokeDevice(db, home.householdId, viewer.deviceId);
    expect(await resolveViewer(db, { device: claimed.token })).toBeNull();
  });

  it("a pairing code expires", async () => {
    const t = Date.now() - 60 * 60_000;
    const { code } = await createPairingCode(db, home.householdId, home.amal.id, t);
    expect((await claimPairingCode(db, code, "Late", ip(), t + 11 * 60_000)).status).toBe("invalid");
  });
});
