import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { Db } from "@/server/db/client";
import { pullChanges } from "@/server/sync/pull";
import { pushMutations } from "@/server/sync/push";
import { SHARED } from "@/server/sync/visibility";
import { DEFAULT_SETTINGS, resolveSettings } from "@/shared/settings";
import { applyAll } from "@/shared/sync/apply";
import { mutationSchema, type Mutation, type MutationInput } from "@/shared/sync/mutations";
import { emptyState } from "@/shared/sync/types";
import { freshDb, seedHousehold } from "./setup/db";

const AUCKLAND = { lat: -36.8485, lon: 174.7633, label: "Auckland" };
const ADULT = "44444444-4444-4444-8444-444444444444";
let n = 0;
const upd = (at: number, patch: Record<string, unknown>): Mutation =>
  ({ type: "settings.update", mid: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, at, patch }) as Mutation;

describe("settings mutations", () => {
  it("accept only known keys with valid values", () => {
    const parse = (patch: unknown) =>
      mutationSchema.safeParse({ type: "settings.update", mid: randomUUID(), at: 1, patch }).success;
    expect(parse({ "prayer.method": "MoonsightingCommittee", "prayer.asr": "shafi" })).toBe(true);
    expect(parse({ location: AUCKLAND })).toBe(true);
    expect(parse({ location: null })).toBe(true);
    expect(parse({})).toBe(false);
    expect(parse({ "prayer.method": "Made up" })).toBe(false);
    expect(parse({ "prayer.offset.fajr": 45 })).toBe(false);
    expect(parse({ "hijri.adjust": 2 })).toBe(false);
    expect(parse({ "night.start": "25:00" })).toBe(false);
    expect(parse({ "azan.sunrise": true })).toBe(false);
    expect(parse({ location: { lat: 200, lon: 0, label: "x" } })).toBe(false);
    expect(parse({ "azan.volume": 60, "azan.short": true, "azan.test": 1_700_000_000_000 })).toBe(true);
    expect(parse({ "azan.volume": 0 })).toBe(false);
    expect(parse({ "azan.volume": 150 })).toBe(false);
    expect(parse({ "dashboard.preview": { look: "ramadan", until: 1_700_000_000_000 } })).toBe(true);
    expect(parse({ "dashboard.preview": { look: "party", until: 1 } })).toBe(false);
    expect(parse({ "dashboard.preview": null })).toBe(true);
  });

  it("default to Moonsighting Committee, Hanafi Asr, no offsets and night from 10 pm", () => {
    const s = resolveSettings(null);
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s["prayer.method"]).toBe("MoonsightingCommittee");
    expect(s["prayer.asr"]).toBe("hanafi");
    expect(s["night.start"]).toBe("22:00");
    expect(s.location).toBeNull();
  });

  it("are last-writer-wins per key, so two adults changing different settings both keep theirs", () => {
    const ctx = { actorId: ADULT, now: 1 };
    const a = upd(10, { "prayer.asr": "shafi" });
    const b = upd(11, { "azan.fajr": true });
    const older = upd(5, { "prayer.asr": "hanafi" });
    const ab = applyAll(emptyState(), [a, b, older], ctx);
    const ba = applyAll(emptyState(), [older, b, a], ctx);
    expect(resolveSettings(ab.settings)).toMatchObject({ "prayer.asr": "shafi", "azan.fajr": true });
    expect(ab.settings).toEqual(ba.settings);
  });

  it("can't be changed by the kitchen screen", () => {
    const s = applyAll(emptyState(), [upd(10, { "azan.enabled": false })], { actorId: null, now: 1 });
    expect(s.settings.values).toEqual({});
  });
});

describe("settings sync", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await freshDb());
  });
  afterAll(() => close());

  it("reach every device, including the kitchen screen, and only when they change", async () => {
    const home = await seedHousehold(db, "settings");
    const push = (actor: string | null, input: MutationInput, at: number) =>
      pushMutations(db, home.householdId, actor, [{ ...input, mid: randomUUID(), at } as Mutation]);

    const first = await pullChanges(db, home.householdId, 0, SHARED);
    await push(home.amal.id, { type: "settings.update", patch: { location: AUCKLAND, "azan.fajr": true } }, Date.now());

    const dash = await pullChanges(db, home.householdId, first.version, SHARED);
    expect(dash.settings?.values).toMatchObject({ location: AUCKLAND, "azan.fajr": true });

    // Nothing new: an incremental pull carries no settings.
    const again = await pullChanges(db, home.householdId, dash.version, SHARED);
    expect(again.settings).toBeNull();

    // The kitchen screen's attempt changes nothing.
    await push(null, { type: "settings.update", patch: { "azan.enabled": false } }, Date.now() + 10);
    const full = await pullChanges(db, home.householdId, 0, { kind: "person", userId: home.bilal.id });
    expect(resolveSettings(full.settings)["azan.enabled"]).toBe(true);
    expect(resolveSettings(full.settings).location).toEqual(AUCKLAND);
  });
});
