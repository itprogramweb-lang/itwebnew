import "server-only";

import { generateGeminiJson, getAiNewsEnabled, getGeminiModel, type GeminiJsonResult } from "@/lib/ai/gemini";
import { decideAi, shouldTryFallback } from "./policy";
import { loadActivePrompt, loadAiSettings, loadUsage, logAiRequest, resolveProviderKey, touchCredential } from "./store";

export type AiRuntime =
  | { allowed: false; reason: "disabled" | "daily_limit" | "free_only" | "budget" | "unavailable" }
  | {
      allowed: true;
      rules: string | null;
      models: string[];
      generate<T>(prompt: string, defaultMaxOutputTokens: number): Promise<GeminiJsonResult<T>>;
    };

/**
 * Policy gate in front of every AI call. Before the Round 50 migration is applied this reproduces the
 * environment-only behaviour; once it is, an unreadable policy blocks the call rather than ignoring it.
 */
export async function resolveAiRuntime(task: "line_news_draft"): Promise<AiRuntime> {
  const settings = await loadAiSettings();
  const defaultModel = getGeminiModel();

  if (settings.state === "not_installed") {
    return {
      allowed: true, rules: null, models: [defaultModel],
      generate: (prompt, maxOutputTokens) => generateGeminiJson(prompt, { maxOutputTokens }),
    };
  }
  if (settings.state === "error") return { allowed: false, reason: "unavailable" };

  const policy = settings.value;
  const needsUsage = policy.dailyRequestLimit !== null || policy.monthlyBudgetUsd !== null;
  const usage = needsUsage ? await loadUsage(policy.prices, policy.freeEligibleModels) : { requestsToday: 0, monthCostUsd: 0 };
  const decision = decideAi(policy, defaultModel, usage);
  if (!decision.allowed) return decision;

  const [resolved, rules] = await Promise.all([
    Promise.all(decision.targets.map(async (t) => [t.provider, await resolveProviderKey(t.provider)] as const)),
    loadActivePrompt(task),
  ]);
  const credentials = new Map(resolved);

  return {
    allowed: true,
    rules,
    models: decision.models,
    async generate<T>(prompt: string, defaultMaxOutputTokens: number) {
      let result!: GeminiJsonResult<T>;
      for (const [index, { provider, model }] of decision.targets.entries()) {
        const credential = credentials.get(provider)!;
        const started = Date.now();
        let tokens = { promptTokens: null as number | null, outputTokens: null as number | null };
        result = await generateGeminiJson<T>(prompt, {
          maxOutputTokens: policy.maxOutputTokens ?? defaultMaxOutputTokens,
          model,
          provider,
          apiKey: credential.key,
          timeoutMs: policy.timeoutSeconds * 1000,
          onUsage: (u) => { tokens = u; },
        });
        const reason = result.ok ? null : result.reason;
        if (credential.key && getAiNewsEnabled()) {
          await logAiRequest({
            task, provider, model, ok: result.ok, reason,
            latency_ms: Date.now() - started, prompt_tokens: tokens.promptTokens, output_tokens: tokens.outputTokens,
            fallback: index > 0,
          });
          if (result.ok && credential.credentialId) await touchCredential(credential.credentialId);
        }
        if (result.ok || !shouldTryFallback(result.reason)) break;
      }
      return result;
    },
  };
}
