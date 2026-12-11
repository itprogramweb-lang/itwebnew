// Pure AI/integration policy. No framework imports: unit-tested directly with `node --test`.
import { isProviderId, modelKey, type ProviderId } from "../ai/providers.ts";

export type ModelPrice = { inputPerMTok: number; outputPerMTok: number };

export type AiSettings = {
  enabled: boolean;
  provider: ProviderId;
  /** null = same provider as the primary. */
  fallbackProvider: ProviderId | null;
  /** When on, only models listed in freeEligibleModels may be called (fails closed). */
  freeOnly: boolean;
  /** null = keep the server's configured model. */
  primaryModel: string | null;
  fallbackModel: string | null;
  freeEligibleModels: string[];
  maxOutputTokens: number | null;
  timeoutSeconds: number;
  dailyRequestLimit: number | null;
  perUserDailyLimit: number | null;
  monthlyBudgetUsd: number | null;
  prices: Record<string, ModelPrice>;
};

export type LineSettings = { newsEnabled: boolean };

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: true, provider: "gemini", fallbackProvider: null, freeOnly: false, primaryModel: null, fallbackModel: null, freeEligibleModels: [],
  maxOutputTokens: null, timeoutSeconds: 60, dailyRequestLimit: null, perUserDailyLimit: null,
  monthlyBudgetUsd: null, prices: {},
};

export const DEFAULT_LINE_SETTINGS: LineSettings = { newsEnabled: true };

// "/" and ":" appear in some providers' ids; "//", "/." and ".." never do, so URLs and paths are refused.
const MODEL_RE = /^(?!.*\.\.)[a-z0-9](?:[a-z0-9._-]|[:/](?![/.])){1,95}$/i;
export const isModelName = (v: unknown): v is string => typeof v === "string" && MODEL_RE.test(v);

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function optionalInt(v: unknown, min: number, max: number): number | null | undefined {
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
}

export function parseAiSettings(raw: unknown): Result<AiSettings> {
  if (!isObject(raw)) return { ok: false, message: "รูปแบบการตั้งค่าไม่ถูกต้อง" };
  const fail = (message: string) => ({ ok: false as const, message });
  const model = (v: unknown) => (v === null || v === undefined || v === "" ? null : isModelName(v) ? v : undefined);
  const primaryModel = model(raw.primaryModel);
  const fallbackModel = model(raw.fallbackModel);
  if (primaryModel === undefined || fallbackModel === undefined) return fail("ชื่อโมเดลไม่ถูกต้อง");
  const provider = raw.provider ?? "gemini";
  const fallbackProvider = raw.fallbackProvider || null;
  if (!isProviderId(provider) || (fallbackProvider !== null && !isProviderId(fallbackProvider))) return fail("ผู้ให้บริการไม่ถูกต้อง");
  if (provider !== "gemini" && !primaryModel) return fail("ผู้ให้บริการนี้ต้องระบุโมเดลหลัก");
  if (fallbackProvider && !fallbackModel) return fail("ระบุผู้ให้บริการสำรองแล้วต้องระบุโมเดลสำรองด้วย");
  const list = raw.freeEligibleModels ?? [];
  if (!Array.isArray(list) || list.length > 30 || !list.every(isModelName)) return fail("รายชื่อโมเดลที่ยืนยันว่าฟรีไม่ถูกต้อง");
  const maxOutputTokens = optionalInt(raw.maxOutputTokens, 256, 8192);
  const dailyRequestLimit = optionalInt(raw.dailyRequestLimit, 0, 100000);
  const perUserDailyLimit = optionalInt(raw.perUserDailyLimit, 1, 1000);
  const timeoutSeconds = optionalInt(raw.timeoutSeconds ?? 60, 5, 120);
  if (maxOutputTokens === undefined) return fail("ขนาดผลลัพธ์ต้องอยู่ระหว่าง 256–8192");
  if (dailyRequestLimit === undefined || perUserDailyLimit === undefined) return fail("โควตาต่อวันไม่ถูกต้อง");
  if (timeoutSeconds === undefined || timeoutSeconds === null) return fail("timeout ต้องอยู่ระหว่าง 5–120 วินาที");
  const budget = raw.monthlyBudgetUsd;
  const monthlyBudgetUsd = budget === null || budget === undefined || budget === "" ? null
    : typeof budget === "number" && Number.isFinite(budget) && budget >= 0 && budget <= 100000 ? budget : undefined;
  if (monthlyBudgetUsd === undefined) return fail("งบประมาณรายเดือนไม่ถูกต้อง");
  const rawPrices = raw.prices ?? {};
  if (!isObject(rawPrices) || Object.keys(rawPrices).length > 30) return fail("ตารางราคาไม่ถูกต้อง");
  const prices: Record<string, ModelPrice> = {};
  for (const [name, p] of Object.entries(rawPrices)) {
    const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 10000;
    if (!isModelName(name) || !isObject(p) || !ok(p.inputPerMTok) || !ok(p.outputPerMTok)) return fail("ตารางราคาไม่ถูกต้อง");
    prices[name] = { inputPerMTok: p.inputPerMTok, outputPerMTok: p.outputPerMTok };
  }
  return {
    ok: true,
    value: {
      enabled: raw.enabled !== false, provider, fallbackProvider, freeOnly: raw.freeOnly === true, primaryModel, fallbackModel,
      freeEligibleModels: [...new Set(list as string[])], maxOutputTokens, timeoutSeconds,
      dailyRequestLimit, perUserDailyLimit, monthlyBudgetUsd, prices,
    },
  };
}

export function parseLineSettings(raw: unknown): Result<LineSettings> {
  if (!isObject(raw) || typeof raw.newsEnabled !== "boolean") return { ok: false, message: "การตั้งค่า LINE ไม่ถูกต้อง" };
  return { ok: true, value: { newsEnabled: raw.newsEnabled } };
}

/** null when the price of a model is unknown. */
export function estimateCostUsd(prices: AiSettings["prices"], model: string, inputTokens: number | null, outputTokens: number | null): number | null {
  const price = prices[model];
  if (!price || inputTokens === null || outputTokens === null) return null;
  return (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000;
}

export type Usage = { requestsToday: number; monthCostUsd: number | null };

export type AiTarget = { provider: ProviderId; model: string };
export type AiDecision = { allowed: true; models: string[]; targets: AiTarget[] } | { allowed: false; reason: "disabled" | "daily_limit" | "free_only" | "budget" };

/** Which models may be called right now, in order. Anything that cannot be established is refused. */
export function decideAi(settings: AiSettings, defaultModel: string, usage: Usage): AiDecision {
  if (!settings.enabled) return { allowed: false, reason: "disabled" };
  if (settings.dailyRequestLimit !== null && usage.requestsToday >= settings.dailyRequestLimit) return { allowed: false, reason: "daily_limit" };
  const key = (t: AiTarget) => modelKey(t.provider, t.model);
  const wanted: AiTarget[] = [{ provider: settings.provider, model: settings.primaryModel ?? defaultModel }];
  if (settings.fallbackModel) wanted.push({ provider: settings.fallbackProvider ?? settings.provider, model: settings.fallbackModel });
  let targets = wanted.filter((t, i) => wanted.findIndex((o) => key(o) === key(t)) === i);
  if (settings.freeOnly) {
    targets = targets.filter((t) => settings.freeEligibleModels.includes(key(t)));
    if (!targets.length) return { allowed: false, reason: "free_only" };
  }
  if (settings.monthlyBudgetUsd !== null) {
    const exhausted = usage.monthCostUsd === null || usage.monthCostUsd >= settings.monthlyBudgetUsd;
    targets = targets.filter((t) => settings.freeEligibleModels.includes(key(t)) || (!exhausted && !!settings.prices[key(t)]));
    if (!targets.length) return { allowed: false, reason: "budget" };
  }
  return { allowed: true, models: targets.map((t) => t.model), targets };
}

const FALLBACK_REASONS = new Set(["gemini_http_404_model_not_found", "gemini_http_429_quota_exceeded", "gemini_http_5xx", "gemini_network_error"]);
export const shouldTryFallback = (reason: string) => FALLBACK_REASONS.has(reason);

export const maskId = (value: string | null | undefined) => (value && value.length > 6 ? `${value.slice(0, 3)}…${value.slice(-3)}` : value ? "•••" : null);

export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
