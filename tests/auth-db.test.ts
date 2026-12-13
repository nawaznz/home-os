import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { appUser, session } from "@/server/db/schema";
import { login, SESSION_TTL_MS, setPassword } from "@/server/auth/login";
import { claimPairingCode, createPairingCode, revokeDevice } from "@/server/auth/pairing";
import { resolveViewer } from "@/server/auth/viewer";
import { hashToken } from "@/server/auth/crypto";
import { ensureHousehold, membersFromEnv } from "@/server/household-setup";
import { freshDb } from "./setup/db";

let db: Db;
let close: () => Promise<void>;
let householdId: string;
let ipCounter = 0;
/** A different network address per test, so the per-address limit does not interfere. */
const ip = () => `10.0.0.${++ipCounter}`;

const AMAL_PW = "correct horse battery";
const BILAL_PW = "staple-tea-garden-42";

beforeAll(async () => {
  ({ db, close } = await freshDb());
  const members = membersFromEnv({
    MEMBER_1_NAME: "Amal",
    MEMBER_1_USERNAME: "Amal",
    MEMBER_1_PASSWORD: AMAL_PW,
    MEMBER_2_NAME: "Bilal",
    MEMBER_2_USERNAME: "bilal",
    MEMBER_2_PASSWORD: BILAL_PW,
  });
  ({ householdId } = await ensureHousehold(db, "Home", members));
});
afterAll(() => close());

describe("seeding the two accounts", () => {
  it("stores an argon2id hash, never the password", async () => {
    const rows = await db.select().from(appUser);
    expect(rows.map((r) => r.username).sort()).toEqual(["amal", "bilal"]);
    for (const r of rows) {
      expect(r.passwordHash.startsWith("$argon2id$")).toBe(true);
      expect(r.passwordHash).not.toContain(AMAL_PW);
      expect(r.passwordHash).not.toContain(BILAL_PW);
    }
  });

  it("running again keeps the current password and updates the name", async () => {
    const before = await db.select().from(appUser).where(eq(appUser.username, "amal"));
    await ensureHousehold(db, "Home", [{ name: "Amal K", username: "amal", password: "a different password" }]);
    const [after] = await db.select().from(appUser).where(eq(appUser.username, "amal"));
    expect(after.passwordHash).toBe(before[0].passwordHash);
    expect(after.name).toBe("Amal K");
  });

  it("refuses a short initial password", async () => {
    await expect(ensureHousehold(db, "Home", [{ name: "C", username: "carol", password: "short" }])).rejects.toThrow(
      /at least 10/,
    );
  });

  it("requires name and username together", () => {
    expect(() => membersFromEnv({ MEMBER_1_NAME: "Amal" })).toThrow();
    expect(() => membersFromEnv({ MEMBER_1_NAME: "A", MEMBER_1_USERNAME: "has space" })).toThrow();
  });
});

describe("signing in", () => {
  it("works with the right password, any username case, and gives a year-long session stored hashed", async () => {
    const now = Date.now();
    const ok = await login(db, " AMAL ", AMAL_PW, ip(), now);
    expect(ok.status).toBe("ok");
    if (ok.status !== "ok") return;
    expect(ok.expiresAt.getTime()).toBe(now + SESSION_TTL_MS);
    expect(SESSION_TTL_MS).toBe(365 * 24 * 60 * 60_000);
    const [row] = await db.select().from(session).where(eq(session.tokenHash, hashToken(ok.token)));
    expect(row.tokenHash).not.toBe(ok.token);
    expect(await resolveViewer(db, { session: ok.token })).toMatchObject({ kind: "user", name: "Amal K" });
  });

  it("gives the same answer for a wrong password and an unknown user", async () => {
    expect(await login(db, "amal", "wrong password!", ip())).toEqual({ status: "invalid" });
    expect(await login(db, "nobody", "wrong password!", ip())).toEqual({ status: "invalid" });
  });

  it("limits guesses at one username, from any address", async () => {
    const t = Date.now() + 2 * 60 * 60_000;
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await login(db, "bilal", `guess ${i}`, ip(), t + i)).status);
    expect(statuses.slice(0, 10).every((s) => s === "invalid")).toBe(true);
    expect(statuses[10]).toBe("rate_limited");
    // Even the right password waits until the window ends.
    expect((await login(db, "bilal", BILAL_PW, ip(), t + 20)).status).toBe("rate_limited");
    expect((await login(db, "bilal", BILAL_PW, ip(), t + 61 * 60_000)).status).toBe("ok");
  });

  it("limits guesses from one network address, across usernames", async () => {
    const from = ip();
    const t = Date.now() + 4 * 60 * 60_000;
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await login(db, `user${i}`, "nope nope nope", from, t + i)).status);
    expect(statuses.slice(0, 20).every((s) => s === "invalid")).toBe(true);
    expect(statuses[20]).toBe("rate_limited");
  });

  it("an unknown session token is not a viewer", async () => {
    expect(await resolveViewer(db, { session: "made-up" })).toBeNull();
  });
});

describe("resetting a password", () => {
  it("changes it and signs the person out everywhere", async () => {
    const t = Date.now() + 6 * 60 * 60_000;
    const before = await login(db, "amal", AMAL_PW, ip(), t);
    if (before.status !== "ok") throw new Error("expected sign-in");
    const result = await setPassword(db, "AMAL", "a brand new password");
    expect(result).toMatchObject({ status: "ok" });
    expect(await resolveViewer(db, { session: before.token })).toBeNull();
    expect((await login(db, "amal", AMAL_PW, ip(), t + 1)).status).toBe("invalid");
    expect((await login(db, "amal", "a brand new password", ip(), t + 2)).status).toBe("ok");
  });

  it("refuses an unknown user or a weak password", async () => {
    expect(await setPassword(db, "nobody", "long enough password")).toEqual({ status: "unknown_user" });
    expect((await setPassword(db, "amal", "short")).status).toBe("weak");
  });
});

describe("dashboard pairing", () => {
  it("a code pairs one dashboard once, and revoking it signs it out", async () => {
    const [amal] = await db.select().from(appUser).where(eq(appUser.username, "amal"));
    const { code } = await createPairingCode(db, householdId, amal.id);
    const claimed = await claimPairingCode(db, code, "Kitchen iPad", ip());
    expect(claimed.status).toBe("ok");
    expect((await claimPairingCode(db, code, "Again", ip())).status).toBe("invalid");
    if (claimed.status !== "ok") return;

    const viewer = await resolveViewer(db, { device: claimed.token });
    expect(viewer).toMatchObject({ kind: "device", householdId, name: "Kitchen iPad" });
    if (viewer?.kind !== "device") return;
    await revokeDevice(db, householdId, viewer.deviceId);
    expect(await resolveViewer(db, { device: claimed.token })).toBeNull();
  });

  it("a pairing code expires", async () => {
    const [amal] = await db.select().from(appUser).where(eq(appUser.username, "amal"));
    const t = Date.now() - 60 * 60_000;
    const { code } = await createPairingCode(db, householdId, amal.id, t);
    expect((await claimPairingCode(db, code, "Late", ip(), t + 11 * 60_000)).status).toBe("invalid");
  });
});
