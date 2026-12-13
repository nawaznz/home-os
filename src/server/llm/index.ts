import type { z } from "zod";

/**
 * The one place the app talks to a language model. Any OpenAI-compatible chat
 * API works; the base URL, key and model come from the environment, so the
 * provider can be changed without touching callers. Only the text being parsed
 * is sent.
 */

export type LlmConfig = { baseUrl: string; apiKey: string; model: string };

export const DEFAULT_BASE_URL = "https://api.together.xyz/v1";
export const DEFAULT_MODEL = "MiniMaxAI/MiniMax-M3.1-Flash";

export function llmConfig(): LlmConfig {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new LlmError("not_configured", "LLM_API_KEY is not set");
  return {
    baseUrl: (process.env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    apiKey,
    model: process.env.LLM_MODEL || DEFAULT_MODEL,
  };
}

export class LlmError extends Error {
  constructor(
    readonly reason: "not_configured" | "timeout" | "http" | "bad_output",
    message: string,
  ) {
    super(message);
  }
}

export type JsonRequest<T> = {
  system: string;
  user: string;
  /** JSON schema sent to the API as a structured-output constraint. */
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  /** The same shape as a Zod schema, checked again on our side. */
  parse: z.ZodType<T>;
  timeoutMs?: number;
  maxTokens?: number;
};

/** Removes a leading reasoning block some models put before their answer. */
export function stripReasoning(content: string): string {
  return content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "").trim();
}

export async function completeJson<T>(
  req: JsonRequest<T>,
  config: LlmConfig = llmConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: req.maxTokens ?? 2000,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: req.schemaName, schema: req.jsonSchema, strict: true },
        },
      }),
      signal: AbortSignal.timeout(req.timeoutMs ?? 20_000),
    });
  } catch (err) {
    const name = (err as Error).name;
    if (name === "TimeoutError" || name === "AbortError") throw new LlmError("timeout", "model timed out");
    throw new LlmError("http", `model request failed: ${(err as Error).message}`);
  }
  if (!res.ok) {
    // The body may echo the request; log only the status.
    throw new LlmError("http", `model returned ${res.status}`);
  }
  const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new LlmError("bad_output", "model returned no content");
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripReasoning(content));
  } catch {
    throw new LlmError("bad_output", "model did not return JSON");
  }
  const result = req.parse.safeParse(parsed);
  if (!result.success) throw new LlmError("bad_output", "model JSON did not match the schema");
  return result.data;
}
