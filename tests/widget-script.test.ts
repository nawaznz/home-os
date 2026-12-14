import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { binDayFeed, emptyFeed, SAMPLE_NOW, sampleFeed } from "./setup/widget-fixtures";
import { filledScript, runWidget, SCRIPT_PATH, textsOf, urlsOf } from "./setup/scriptable";

/**
 * The iPhone widget script (public/widget/home-os-widget.js), run against a
 * mock of Scriptable. Checks its key handling, states and tap targets; the
 * look is checked from the preview renders (scripts/widget-preview.mts).
 */

const KEY = `hosw_${"k".repeat(43)}`;
const APP = "https://home.example.test";
const KEYCHAIN = "home-os.widget-key";
const ok = (body: unknown = sampleFeed()) => ({ status: 200, body, headers: { ETag: '"abc"' } });
const FAMILIES = ["small", "medium", "large", "accessoryRectangular", "accessoryInline", "accessoryCircular"];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(SAMPLE_NOW);
});
afterEach(() => vi.useRealTimers());

describe("the script as copied from Settings", () => {
  it("has the address and key filled in and nothing left to fill", () => {
    const text = filledScript(APP, KEY);
    expect(text).toContain(`const APP = "${APP}";`);
    expect(text).toContain(`const SETUP_KEY = "${KEY}";`);
    expect(text).not.toMatch(/__HOME_OS_[A-Z]+__/);
    // The template itself holds no key or address.
    expect(readFileSync(SCRIPT_PATH, "utf8")).not.toMatch(/hosw_[A-Za-z0-9]|nawazahmed/);
  });
});

describe("the key", () => {
  it("moves into the Keychain on the first run and out of the script, then works from the Keychain", async () => {
    const first = await runWidget({ family: "medium", setupKey: KEY, reply: ok(), inWidget: false });
    expect(first.keychain.get(KEYCHAIN)).toBe(KEY);
    expect(first.scriptText).not.toContain(KEY);
    expect(first.scriptText).toContain('const SETUP_KEY = "";');
    expect(first.alerts[0]).toMatchObject({ title: "Widget key saved" });
    expect(first.requests[0]).toMatchObject({ url: `${APP}/api/widget/feed`, headers: { Authorization: `Bearer ${KEY}` } });

    // Later runs, in the widget, read the cleaned script and the Keychain.
    const later = await runWidget({ family: "small", keychain: first.keychain, files: first.files, reply: ok() });
    expect(later.requests[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(later.alerts).toEqual([]);
    expect(textsOf(later.widget)).toContain("ASR");
  });

  it("also works when the first run is the widget itself", async () => {
    const r = await runWidget({ family: "small", setupKey: KEY, reply: ok() });
    expect(r.keychain.get(KEYCHAIN)).toBe(KEY);
    expect(r.scriptText).not.toContain(KEY);
  });

  it("with iCloud Drive off, cleans the script kept on the phone", async () => {
    const r = await runWidget({ family: "medium", setupKey: KEY, reply: ok(), iCloud: false, inWidget: false });
    expect(r.keychain.get(KEYCHAIN)).toBe(KEY);
    expect(r.scriptText).not.toContain(KEY);
  });

  it("if the script can't be rewritten, the key still goes in the Keychain and the alert says how to remove it", async () => {
    const r = await runWidget({ family: "medium", setupKey: KEY, reply: ok(), inWidget: false, readOnlyScript: true });
    expect(r.keychain.get(KEYCHAIN)).toBe(KEY);
    expect(r.scriptText).toContain(KEY);
    expect(r.alerts[0].message).toMatch(/still contains it/);
    expect(textsOf(r.widget)).toContain("Swimming lessons at the Parnell Baths");
  });

  it("a newly pasted key replaces the one in the Keychain", async () => {
    const keychain = new Map([[KEYCHAIN, `hosw_${"o".repeat(43)}`]]);
    const r = await runWidget({ family: "small", setupKey: KEY, keychain, reply: ok() });
    expect(r.keychain.get(KEYCHAIN)).toBe(KEY);
    expect(r.requests[0].headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it("with no key anywhere, asks to finish setting up and links to Settings", async () => {
    const r = await runWidget({ family: "medium", reply: ok() });
    expect(r.requests).toEqual([]);
    expect(textsOf(r.widget)).toContain("Finish setting up");
    expect(r.widget.url).toBe(`${APP}/?tab=settings`);
  });

  it("turned off, says so kindly, links to Settings and forgets the saved feed", async () => {
    const first = await runWidget({ family: "medium", setupKey: KEY, reply: ok() });
    const r = await runWidget({ family: "medium", keychain: first.keychain, files: first.files, reply: { status: 401, body: { error: "revoked" } } });
    expect(textsOf(r.widget)).toContain("This widget's key was turned off");
    expect(r.widget.url).toBe(`${APP}/?tab=settings`);
    expect([...r.files.keys()].some((p) => p.endsWith("home-os-widget.json"))).toBe(false);
  });
});

describe("states", () => {
  it.each(FAMILIES)("%s draws from a good feed, with when it was updated", async (family) => {
    const r = await runWidget({ family, keychain: new Map([[KEYCHAIN, KEY]]), reply: ok() });
    const texts = textsOf(r.widget).join(" | ");
    if (family === "accessoryCircular") expect(texts).toContain("Asr");
    else expect(texts).toMatch(/Asr|ASR/);
    if (!["accessoryInline", "accessoryCircular"].includes(family)) expect(texts).toContain("5:00 pm");
    expect(r.widget.refreshAfter).toBeGreaterThanOrEqual(SAMPLE_NOW + 5 * 60_000);
  });

  it("offline, shows the last feed it had and says it's offline", async () => {
    const keychain = new Map([[KEYCHAIN, KEY]]);
    const first = await runWidget({ family: "medium", keychain, reply: ok() });
    vi.setSystemTime(SAMPLE_NOW + 40 * 60_000);
    const r = await runWidget({ family: "medium", keychain, files: first.files, reply: "offline" });
    const texts = textsOf(r.widget);
    expect(texts).toContain("Offline · 5:00 pm");
    // As of now: the swimming lesson (5:30 to 6:15) is still on at 5:40.
    expect(texts).toContain("Swimming lessons at the Parnell Baths");
  });

  it("offline with nothing saved, says it will try again", async () => {
    const r = await runWidget({ family: "small", keychain: new Map([[KEYCHAIN, KEY]]), reply: "offline" });
    expect(textsOf(r.widget)).toContain("Can't reach Home OS");
    expect(r.widget.refreshAfter).toBe(SAMPLE_NOW + 15 * 60_000);
  });

  it("asks with the saved ETag and uses the saved feed on 304", async () => {
    const keychain = new Map([[KEYCHAIN, KEY]]);
    const first = await runWidget({ family: "medium", keychain, reply: ok() });
    const r = await runWidget({ family: "medium", keychain, files: first.files, reply: (h) => (h["If-None-Match"] === '"abc"' ? { status: 304 } : ok()) });
    expect(r.requests[0].headers["If-None-Match"]).toBe('"abc"');
    expect(textsOf(r.widget)).toContain("Updated 5:00 pm");
  });

  it("an old feed is shown as of now: past prayers and events gone", async () => {
    const keychain = new Map([[KEYCHAIN, KEY]]);
    const first = await runWidget({ family: "large", keychain, reply: ok() });
    vi.setSystemTime(Date.parse("2026-12-21T20:45:00+13:00"));
    const r = await runWidget({ family: "large", keychain, files: first.files, reply: "offline" });
    const texts = textsOf(r.widget);
    expect(texts).not.toContain("Asr");
    expect(texts).not.toContain("Maghrib");
    expect(texts[0]).toBe("Isha");
    expect(texts).not.toContain("Swimming lessons at the Parnell Baths");
  });

  it("a quiet day and no location set read sensibly", async () => {
    const r = await runWidget({ family: "large", keychain: new Map([[KEYCHAIN, KEY]]), reply: ok(emptyFeed()) });
    const texts = textsOf(r.widget);
    expect(texts).toContain("Set the home location for prayer times");
    expect(texts).toContain("Nothing more today");
    expect(texts).toContain("No tasks today");
    expect(texts).toContain("No groceries");
  });

  it("shows the bins on bin night", async () => {
    const r = await runWidget({ family: "medium", keychain: new Map([[KEYCHAIN, KEY]]), reply: ok(binDayFeed()) });
    expect(textsOf(r.widget)).toContain("Rubbish and recycling out tonight");
  });
});

describe("taps", () => {
  it("medium and large open the tab for what was tapped", async () => {
    for (const family of ["medium", "large"]) {
      const r = await runWidget({ family, keychain: new Map([[KEYCHAIN, KEY]]), reply: ok() });
      const urls = new Set(urlsOf(r.widget));
      for (const tab of ["prayer", "calendar", "tasks", "groceries"]) expect(urls).toContain(`${APP}/?tab=${tab}`);
    }
  });

  it("small and lock screen open the most relevant tab", async () => {
    const keychain = new Map([[KEYCHAIN, KEY]]);
    // 5 pm: swimming at 5:30 comes before Asr at 6:26.
    expect((await runWidget({ family: "small", keychain, reply: ok() })).widget.url).toBe(`${APP}/?tab=calendar`);
    // 6:20 pm: Asr in six minutes, nothing before it.
    vi.setSystemTime(Date.parse("2026-12-21T18:20:00+13:00"));
    expect((await runWidget({ family: "accessoryRectangular", keychain, reply: ok() })).widget.url).toBe(`${APP}/?tab=prayer`);
    // A quiet day with an overdue task.
    const quiet = emptyFeed();
    quiet.tasks.overdue = 2;
    expect((await runWidget({ family: "small", keychain, reply: ok(quiet) })).widget.url).toBe(`${APP}/?tab=tasks`);
  });
});
