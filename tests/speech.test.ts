import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/client";
import { audioType, MAX_SPEECH_CHARS, speak, speechConfig, speechText } from "@/server/speech";
import { freshDb } from "./setup/db";

/**
 * Spoken announcements made on the server: Together AI's speech endpoint with
 * the quick-add key, each sentence made once, a daily cap, and the sentence
 * never logged. The sentences here are made up.
 */

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await freshDb());
});
afterAll(() => close());
afterEach(() => vi.restoreAllMocks());

const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(200, 1)]);
const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(100)]);
const ENV = { LLM_API_KEY: "test-key" };
let day = 0;
const nextDay = () => Date.parse("2026-11-01T12:00:00+13:00") + ++day * 24 * 3600_000;

function service(reply: () => Response = () => new Response(new Uint8Array(MP3))) {
  const calls: { url: string; body: Record<string, unknown>; auth: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string), auth: new Headers(init.headers).get("authorization") ?? "" });
    return reply();
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("speech settings", () => {
  it("uses the quick-add key with Together AI, Kokoro and a British voice, unless told otherwise", () => {
    expect(speechConfig({})).toBeNull();
    expect(speechConfig(ENV)).toEqual({ baseUrl: "https://api.together.xyz/v1", apiKey: "test-key", model: "hexgrad/Kokoro-82M", voice: "bf_emma", cap: 50 });
    expect(speechConfig({ ...ENV, TTS_VOICE: "bm_george", TTS_DAILY_CAP: "5", TTS_MODEL: "m" })).toMatchObject({ voice: "bm_george", cap: 5, model: "m" });
  });

  it("only a short sentence is said", () => {
    expect(speechText("  Amal is on   the way home ")).toBe("Amal is on the way home");
    expect(speechText("")).toBeNull();
    expect(speechText(42)).toBeNull();
    expect(speechText("x".repeat(MAX_SPEECH_CHARS + 1))).toBeNull();
  });

  it("knows MP3 from WAV from anything else", () => {
    expect(audioType(MP3)).toBe("audio/mpeg");
    expect(audioType(WAV)).toBe("audio/wav");
    expect(audioType(Buffer.from("<html>not audio</html>"))).toBeNull();
  });
});

describe("making a clip", () => {
  it("sends only the sentence, as MP3, and never makes the same sentence twice", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const s = service();
    const now = nextDay();
    const first = await speak(db, "Sam is on the way home, arriving about 5:40 pm", { env: ENV, fetch: s.f, now });
    expect(first).toMatchObject({ ok: true, type: "audio/mpeg", cached: false });
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].url).toBe("https://api.together.xyz/v1/audio/speech");
    expect(s.calls[0].auth).toBe("Bearer test-key");
    expect(s.calls[0].body).toEqual({ model: "hexgrad/Kokoro-82M", input: "Sam is on the way home, arriving about 5:40 pm", voice: "bf_emma", response_format: "mp3" });
    const again = await speak(db, "Sam is on the way home,  arriving about 5:40 pm ", { env: ENV, fetch: s.f, now: now + 1000 });
    expect(again).toMatchObject({ ok: true, cached: true });
    expect(s.calls).toHaveLength(1);
  });

  it("asks for WAV if the model refuses MP3", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    let n = 0;
    const s = service(() => (++n === 1 ? new Response("no mp3", { status: 400 }) : new Response(new Uint8Array(WAV))));
    const r = await speak(db, "Sam is home", { env: ENV, fetch: s.f, now: nextDay() });
    expect(r).toMatchObject({ ok: true, type: "audio/wav" });
    expect(s.calls.map((c) => c.body.response_format)).toEqual(["mp3", "wav"]);
  });

  it("stops at the daily cap; cached clips are still free; a new day starts afresh", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const s = service();
    const env = { ...ENV, TTS_DAILY_CAP: "2" };
    const now = nextDay();
    expect((await speak(db, "One", { env, fetch: s.f, now })).ok).toBe(true);
    expect((await speak(db, "Two", { env, fetch: s.f, now })).ok).toBe(true);
    expect(await speak(db, "Three", { env, fetch: s.f, now })).toEqual({ ok: false, error: "limit" });
    expect((await speak(db, "One", { env, fetch: s.f, now })).ok).toBe(true);
    expect(s.calls).toHaveLength(2);
    expect((await speak(db, "Three", { env, fetch: s.f, now: now + 24 * 3600_000 })).ok).toBe(true);
  });

  it("no key, a bad sentence or a failing service: says why, and never logs the sentence", async () => {
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const sentence = "Riley is on the way home, arriving about 6:05 pm";
    expect(await speak(db, sentence, { env: {}, now: nextDay() })).toEqual({ ok: false, error: "not_configured" });
    expect(await speak(db, "", { env: ENV, now: nextDay() })).toEqual({ ok: false, error: "bad_text" });
    const down = service(() => new Response(`could not say: ${sentence}`, { status: 500 }));
    expect(await speak(db, sentence, { env: ENV, fetch: down.f, now: nextDay() })).toEqual({ ok: false, error: "provider" });
    const html = service(() => new Response("<html>oops</html>"));
    expect(await speak(db, sentence, { env: ENV, fetch: html.f, now: nextDay() })).toEqual({ ok: false, error: "provider" });
    const logged = [...logs.mock.calls, ...errors.mock.calls].flat().join("\n");
    expect(logged).not.toMatch(/Riley|on the way|6:05/);
    expect(logged).toMatch(/speech clips \d{4}-\d{2}-\d{2}: \d+ of \d+/);
  });
});
