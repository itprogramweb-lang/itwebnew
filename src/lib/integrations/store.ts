import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import {
  DEFAULT_AI_SETTINGS, DEFAULT_LINE_SETTINGS, estimateCostUsd, parseAiSettings, parseLineSettings,
  type AiSettings, type LineSettings, type Usage,
} from "./policy";
import { open, parseVaultKey } from "./vault";
import { modelKey, PROVIDERS, type ProviderId } from "@/lib/ai/providers";

export type DbError = { code?: string; message?: string } | null;

/** The Round 50 migration has not been applied (PostgreSQL or PostgREST schema-cache wording). */
export const isMissingSchema = (error: DbError) => !!error && ["42P01", "PGRST205", "PGRST202", "42883"].includes(error.code ?? "");

export type Loaded<T> = { state: "ok" | "not_installed" | "error"; value: T };

async function loadSetting<T>(key: "ai" | "line", fallback: T, parse: (raw: unknown) => { ok: true; value: T } | { ok: false }): Promise<Loaded<T>> {
  try {
    const { data, error } = await createSupabaseAdminClient().from("integration_settings").select("value").eq("key", key).maybeSingle();
    if (error) return { state: isMissingSchema(error) ? "not_installed" : "error", value: fallback };
    if (!data) return { state: "ok", value: fallback };
    const parsed = parse(data.value);
    return parsed.ok ? { state: "ok", value: parsed.value } : { state: "error", value: fallback };
  } catch {
    return { state: "error", value: fallback };
  }
}

export const loadAiSettings = () => loadSetting<AiSettings>("ai", DEFAULT_AI_SETTINGS, parseAiSettings);
export const loadLineSettings = () => loadSetting<LineSettings>("line", DEFAULT_LINE_SETTINGS, parseLineSettings);

export async function loadActivePrompt(task: string): Promise<string | null> {
  try {
    const { data } = await createSupabaseAdminClient().from("ai_prompt_versions").select("instructions").eq("task", task).eq("status", "active").maybeSingle();
    return data?.instructions ?? null;
  } catch {
    return null;
  }
}

export const vaultKey = () => parseVaultKey(process.env.INTEGRATION_VAULT_KEY);
export const credentialContext = (id: string, provider: string) => `${provider}:${id}`;

/** The active vault credential if one exists and can be decrypted, otherwise the server environment key. */
export async function resolveProviderKey(provider: ProviderId): Promise<{ key: string | null; source: "vault" | "env" | "none"; credentialId?: string }> {
  const env = process.env[PROVIDERS[provider].env]?.trim() || null;
  const fromEnv = { key: env, source: env ? ("env" as const) : ("none" as const) };
  const master = vaultKey();
  if (!master) return fromEnv;
  try {
    const { data } = await createSupabaseAdminClient().from("integration_credentials")
      .select("id,provider,ciphertext,iv,auth_tag").eq("provider", provider).eq("status", "active").maybeSingle();
    if (!data) return fromEnv;
    return { key: open(master, data, credentialContext(data.id, data.provider)), source: "vault", credentialId: data.id };
  } catch {
    console.warn("[integrations] active credential unusable");
    // An operator chose a vault credential; do not silently fall back to a different key.
    return { key: null, source: "none" };
  }
}

export async function loadUsage(prices: AiSettings["prices"], freeModels: string[]): Promise<Usage> {
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const admin = createSupabaseAdminClient();
  const today = await admin.from("ai_request_logs").select("id", { count: "exact", head: true }).gte("created_at", dayStart);
  const month = await admin.from("ai_request_logs").select("provider,model,prompt_tokens,output_tokens").eq("ok", true).gte("created_at", monthStart).limit(10000);
  if (today.error || month.error) return { requestsToday: Number.MAX_SAFE_INTEGER, monthCostUsd: null };
  let cost: number | null = (month.data?.length ?? 0) >= 10000 ? null : 0;
  for (const row of month.data ?? []) {
    const key = modelKey(row.provider, row.model);
    if (cost === null || freeModels.includes(key)) continue;
    const c = estimateCostUsd(prices, key, row.prompt_tokens, row.output_tokens);
    cost = c === null ? null : cost + c;
  }
  return { requestsToday: today.count ?? 0, monthCostUsd: cost };
}

export async function logAiRequest(row: {
  task: string; provider: string; model: string; ok: boolean; reason: string | null;
  latency_ms: number; prompt_tokens: number | null; output_tokens: number | null; fallback: boolean;
}) {
  try {
    const { error } = await createSupabaseAdminClient().from("ai_request_logs").insert(row);
    if (error && !isMissingSchema(error)) console.warn("[integrations] request log failed", { code: error.code });
  } catch { /* usage logging must never break the caller */ }
}

export async function touchCredential(id: string) {
  try {
    await createSupabaseAdminClient().from("integration_credentials").update({ last_used_at: new Date().toISOString() }).eq("id", id);
  } catch { /* best effort */ }
}
