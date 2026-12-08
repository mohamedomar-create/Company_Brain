import "server-only";
import type { AiConfig } from "./config";

export type Usage = { inputTokens: number | null; outputTokens: number | null };

export class AiError extends Error {
  constructor(
    public code: "timeout" | "http" | "invalid_output" | "network",
    message: string,
    /** True when the provider may have processed (and billed) the request. */
    public maybeBilled: boolean,
  ) {
    super(message);
  }
}

/**
 * One structured call to an OpenAI-compatible chat completions endpoint
 * (works with OpenAI, Gemini's OpenAI endpoint, OpenRouter, Groq, …).
 * The model only returns JSON matching `schema`; it never gets tools or DB access.
 */
export async function structuredCall(
  cfg: AiConfig,
  args: { system: string; user: string; schemaName: string; schema: object },
  fetchImpl: typeof fetch = fetch,
): Promise<{ json: unknown; usage: Usage }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: cfg.maxOutputTokens,
        temperature: 0,
        messages: [
          { role: "system", content: args.system },
          { role: "user", content: args.user },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: args.schemaName, strict: true, schema: args.schema },
        },
      }),
    });
  } catch (e) {
    const aborted = (e as Error).name === "AbortError";
    throw new AiError(aborted ? "timeout" : "network", (e as Error).message, aborted);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    // Body may contain request details; keep only the status in errors/logs.
    throw new AiError("http", `provider status ${res.status}`, res.status >= 500);
  }
  const body = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const usage: Usage = {
    inputTokens: body.usage?.prompt_tokens ?? null,
    outputTokens: body.usage?.completion_tokens ?? null,
  };
  const text = body.choices?.[0]?.message?.content;
  try {
    return { json: JSON.parse(text ?? ""), usage };
  } catch {
    throw Object.assign(new AiError("invalid_output", "model returned non-JSON", true), { usage });
  }
}
