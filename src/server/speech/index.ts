import { createHash } from "node:crypto";
import { eq, lt, sql } from "drizzle-orm";
import { homeDate } from "@/shared/time";
import type { Db } from "../db/client";
import { speechClip, speechUsage } from "../db/schema";
import { DEFAULT_BASE_URL } from "../llm";

/**
 * Spoken announcements as audio clips, made on the server by a text-to-speech
 * service, because the browser's own speech is unreliable in an installed
 * iPad app. Together AI by default (the quick-add key, LLM_API_KEY), model
 * Kokoro-82M with a British English voice.
 *
 * - Only the sentence to be said is sent.
 * - Each sentence is made once: clips are kept in the database under a hash of
 *   the model, voice and sentence (the sentence itself is not stored) for 30 days.
 * - At most TTS_DAILY_CAP clips are made a day (default 50); cached ones are free.
 * - The sentence is never logged: only status codes and the day's count.
 *
 * Settings: TTS_MODEL, TTS_VOICE, TTS_DAILY_CAP, and optionally TTS_BASE_URL /
 * TTS_API_KEY (otherwise LLM_BASE_URL / LLM_API_KEY).
 */

type Env = Record<string, string | undefined>;

export const DEFAULT_TTS_MODEL = "hexgrad/Kokoro-82M";
export const DEFAULT_TTS_VOICE = "bf_emma";
export const DEFAULT_TTS_DAILY_CAP = 50;
export const MAX_SPEECH_CHARS = 200;
const KEEP_MS = 30 * 24 * 3600_000;
const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 15_000;

export type SpeechConfig = { baseUrl: string; apiKey: string; model: string; voice: string; cap: number };

export function speechConfig(env: Env = process.env): SpeechConfig | null {
  const apiKey = env.TTS_API_KEY || env.LLM_API_KEY;
  if (!apiKey) return null;
  const cap = Number(env.TTS_DAILY_CAP);
  return {
    baseUrl: (env.TTS_BASE_URL || env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    apiKey,
    model: env.TTS_MODEL || DEFAULT_TTS_MODEL,
    voice: env.TTS_VOICE || DEFAULT_TTS_VOICE,
    cap: Number.isInteger(cap) && cap >= 0 ? cap : DEFAULT_TTS_DAILY_CAP,
  };
}

export type SpeechResult =
  | { ok: true; audio: Buffer; type: string; cached: boolean }
  | { ok: false; error: "bad_text" | "not_configured" | "limit" | "provider" };

export type SpeechOptions = { env?: Env; fetch?: typeof fetch; now?: number };

/** A clean sentence to say, or null. */
export function speechText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  return text.length > 0 && text.length <= MAX_SPEECH_CHARS ? text : null;
}

export function clipHash(c: Pick<SpeechConfig, "model" | "voice">, text: string): string {
  return createHash("sha256").update(`${c.model}\n${c.voice}\n${text}`).digest("hex");
}

/** What kind of audio the bytes are. */
export function audioType(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE") return "audio/wav";
  if (b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  return null;
}

/** Takes one of today's clips, or says no when the cap is reached. */
export async function claimSpeech(db: Db, cap: number, now: number): Promise<boolean> {
  if (cap <= 0) return false;
  const day = homeDate(now);
  const [row] = await db
    .insert(speechUsage)
    .values({ day, made: 1 })
    .onConflictDoUpdate({ target: speechUsage.day, set: { made: sql`${speechUsage.made} + 1` }, setWhere: sql`${speechUsage.made} < ${cap}` })
    .returning();
  if (!row) return false;
  console.log(`speech clips ${day}: ${row.made} of ${cap}`);
  return true;
}

export async function speak(db: Db, raw: unknown, opts: SpeechOptions = {}): Promise<SpeechResult> {
  const text = speechText(raw);
  if (!text) return { ok: false, error: "bad_text" };
  const config = speechConfig(opts.env ?? process.env);
  if (!config) return { ok: false, error: "not_configured" };
  const now = opts.now ?? Date.now();
  const hash = clipHash(config, text);
  const [hit] = await db.select().from(speechClip).where(eq(speechClip.hash, hash));
  if (hit) return { ok: true, audio: hit.audio, type: hit.type, cached: true };
  if (!(await claimSpeech(db, config.cap, now))) return { ok: false, error: "limit" };

  const made = await synthesise(config, text, opts.fetch ?? fetch);
  if (!made) return { ok: false, error: "provider" };
  await db.insert(speechClip).values({ hash, audio: made.audio, type: made.type, createdAt: new Date(now) }).onConflictDoNothing();
  await db.delete(speechClip).where(lt(speechClip.createdAt, new Date(now - KEEP_MS)));
  return { ok: true, ...made, cached: false };
}

/** One request to the service: MP3, or WAV if the model refuses MP3. Logs status codes only. */
async function synthesise(c: SpeechConfig, text: string, f: typeof fetch): Promise<{ audio: Buffer; type: string } | null> {
  for (const format of ["mp3", "wav"]) {
    let res: Response;
    try {
      res = await f(`${c.baseUrl}/audio/speech`, {
        method: "POST",
        headers: { authorization: `Bearer ${c.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model: c.model, input: text, voice: c.voice, response_format: format }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      console.error(`speech request failed: ${err instanceof Error ? err.name : "error"}`);
      return null;
    }
    if (res.ok) {
      const audio = Buffer.from(await res.arrayBuffer());
      const type = audioType(audio);
      if (!type || audio.length > MAX_BYTES) {
        console.error(`speech reply not usable audio (${audio.length} bytes)`);
        return null;
      }
      return { audio, type };
    }
    void res.body?.cancel().catch(() => {});
    console.error(`speech request answered ${res.status} (${format})`);
    if (res.status !== 400 && res.status !== 422) return null;
  }
  return null;
}
