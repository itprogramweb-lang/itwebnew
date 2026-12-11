// AI provider adapters. Endpoints are fixed here: no URL ever comes from a request or from the database.
// Pure apart from fetch, so it is unit-tested directly.

export const PROVIDER_IDS = ["gemini", "anthropic", "openai", "openrouter"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDERS: Record<ProviderId, { label: string; base: string; env: string }> = {
  gemini: { label: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta", env: "GEMINI_API_KEY" },
  anthropic: { label: "Anthropic Claude", base: "https://api.anthropic.com/v1", env: "ANTHROPIC_API_KEY" },
  openai: { label: "OpenAI", base: "https://api.openai.com/v1", env: "OPENAI_API_KEY" },
  openrouter: { label: "OpenRouter", base: "https://openrouter.ai/api/v1", env: "OPENROUTER_API_KEY" },
};

export const isProviderId = (v: unknown): v is ProviderId => (PROVIDER_IDS as readonly string[]).includes(v as string);

/** Key used in the Free Only list and price table: bare model for Gemini, "provider:model" otherwise. */
export const modelKey = (provider: string, model: string) => (provider === "gemini" ? model : `${provider}:${model}`);

/** Tests may redirect providers to a loopback stub. Anything that is not 127.0.0.1 is ignored. */
export function baseUrl(provider: ProviderId, env: Record<string, string | undefined> = process.env) {
  const test = env.AI_PROVIDER_TEST_BASE;
  return test && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(test) ? `${test}/${provider}` : PROVIDERS[provider].base;
}

function headers(provider: ProviderId, key: string): Record<string, string> {
  if (provider === "gemini") return { "x-goog-api-key": key };
  if (provider === "anthropic") return { "x-api-key": key, "anthropic-version": "2026-10-21" };
  return { Authorization: `Bearer ${key}` };
}

export type TextResult =
  | { ok: true; text: string; truncated: boolean; promptTokens: number | null; outputTokens: number | null }
  | { ok: false; status: number };

type Request = { model: string; prompt: string; key: string; maxOutputTokens: number; timeoutMs: number };

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One completion from a non-Gemini provider (Gemini keeps its own long-standing call path). */
export async function generateText(provider: Exclude<ProviderId, "gemini">, req: Request, fetcher: typeof fetch = fetch): Promise<TextResult> {
  const anthropic = provider === "anthropic";
  const messages = [{ role: "user", content: req.prompt }];
  // Claude counts thinking inside max_tokens, so a small news-sized cap would cut the answer off.
  const body = anthropic
    ? { model: req.model, max_tokens: Math.max(req.maxOutputTokens, 8000), messages }
    : provider === "openai"
      ? { model: req.model, max_completion_tokens: req.maxOutputTokens, messages }
      : { model: req.model, max_tokens: req.maxOutputTokens, messages };
  const res = await fetcher(`${baseUrl(provider)}${anthropic ? "/messages" : "/chat/completions"}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers(provider, req.key) },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(req.timeoutMs),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const usage = (json?.usage ?? {}) as Record<string, unknown>;
  if (anthropic) {
    const blocks = Array.isArray(json?.content) ? (json.content as { type?: string; text?: string }[]) : [];
    // A refusal is returned as no text, so the caller falls back to the typed draft.
    const text = json?.stop_reason === "refusal" ? "" : blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
    return { ok: true, text, truncated: json?.stop_reason === "max_tokens", promptTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens) };
  }
  const choice = (Array.isArray(json?.choices) ? json.choices[0] : null) as { message?: { content?: unknown }; finish_reason?: string } | null;
  const content = choice?.message?.content;
  return {
    ok: true, text: typeof content === "string" ? content.trim() : "", truncated: choice?.finish_reason === "length",
    promptTokens: count(usage.prompt_tokens), outputTokens: count(usage.completion_tokens),
  };
}

export type ModelInfo = { name: string; label: string; inputLimit: number | null; outputLimit: number | null };

export async function listModels(provider: ProviderId, key: string, fetcher: typeof fetch = fetch): Promise<{ ok: boolean; status: number; models: ModelInfo[] }> {
  const query = provider === "gemini" ? "?pageSize=200" : provider === "anthropic" ? "?limit=100" : "";
  const res = await fetcher(`${baseUrl(provider)}/models${query}`, { headers: headers(provider, key), redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return { ok: false, status: res.status, models: [] };
  const json = (await res.json().catch(() => null)) as { models?: Record<string, unknown>[]; data?: Record<string, unknown>[] } | null;
  const rows = provider === "gemini"
    ? (json?.models ?? []).filter((m) => (m.supportedGenerationMethods as string[] | undefined)?.includes("generateContent"))
    : json?.data ?? [];
  return {
    ok: true, status: res.status,
    models: rows.slice(0, 500).map((m) => ({
      name: String(m.name && provider === "gemini" ? m.name : m.id ?? "").replace(/^models\//, ""),
      label: String(m.displayName ?? m.display_name ?? m.name ?? ""),
      inputLimit: count(m.inputTokenLimit ?? m.max_input_tokens ?? m.context_length),
      outputLimit: count(m.outputTokenLimit ?? m.max_tokens),
    })),
  };
}
