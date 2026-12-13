import { describe, expect, it } from "vitest";
import { isMonogram, isOneEmoji } from "@/shared/guest";
import { DEFAULT_SETTINGS, resolveSettings, settingsPatchSchema } from "@/shared/settings";

describe("guest warmth settings", () => {
  it("start with no pattern and no family mark", () => {
    expect(DEFAULT_SETTINGS["guest.pattern"]).toBe(false);
    expect(DEFAULT_SETTINGS["guest.mark"]).toBeNull();
  });

  it("take exactly one emoji, family emoji and flags included", () => {
    for (const ok of ["🏡", "🌙", "👨‍👩‍👧‍👦", "🇳🇿", "❤️", " 🌿 "]) expect(isOneEmoji(ok)).toBe(true);
    for (const bad of ["", "a", "🏡🏡", "hi 🏡", "N", "12"]) expect(isOneEmoji(bad)).toBe(false);
  });

  it("take a monogram of up to 4 letters in any script, with & . or -", () => {
    for (const ok of ["N", "N&N", "NAB", "N.N.", "ن&ن", "A-B"]) expect(isMonogram(ok)).toBe(true);
    for (const bad of ["", "&", "NAWAZ", "N N", "12", "🏡", "N&N&N"]) expect(isMonogram(bad)).toBe(false);
  });

  it("refuse a mark that doesn't fit, and fall back to none if one stored is bad", () => {
    expect(settingsPatchSchema.safeParse({ "guest.mark": { kind: "emoji", text: "🏡" } }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ "guest.mark": { kind: "monogram", text: "N&N" } }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ "guest.mark": { kind: "emoji", text: "home" } }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "guest.mark": { kind: "monogram", text: "NAWAZ" } }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ "guest.mark": null }).success).toBe(true);
    const s = resolveSettings({ values: { "guest.mark": { kind: "emoji", text: "no" } } as never, clock: {} });
    expect(s["guest.mark"]).toBeNull();
  });
});
