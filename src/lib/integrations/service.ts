import "server-only";
import { trustedOrigins } from "@/lib/siteConfig";

import { createHmac, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { POST as lineWebhook } from "@/app/api/line/webhook/route";
import { getAiNewsEnabled, getGeminiModel } from "@/lib/ai/gemini";
import { generateLineNewsAiDraft } from "@/lib/line/newsGeminiDraft";
import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import type { AdminActor } from "@/lib/admin/superAdminGate";
import { isProviderId, listModels, modelKey, PROVIDER_IDS, PROVIDERS, type ProviderId } from "@/lib/ai/providers";
import { decideAi, estimateCostUsd, isUuid, maskId, parseAiSettings, parseLineSettings } from "./policy";
import { isJobKind, JOB_KINDS, parseJobSettings } from "./jobsPolicy";
import { enqueue, loadJobSettings, runDueJobs } from "./jobs";
import { DEFAULT_LINE_NEWS_RULES, parsePromptRules } from "./prompt";
import {
  credentialContext, isMissingSchema, loadActivePrompt, loadAiSettings, loadLineSettings, loadUsage, resolveProviderKey, vaultKey, type DbError,
} from "./store";
import { isPlausibleApiKey, open, seal } from "./vault";
import { forget, loadStored, publicView, resolveConnection, sealSecrets, settingKey, unseal, type StoredConnection } from "./connections";
import { CONNECTION_IDS, CONNECTIONS, isConnectionId, missingFields, validateConnection, type ConnectionId } from "./connectionsPolicy";
import { testConnection } from "./connectionTests";
import { defaultLineCallbackUrl } from "@/lib/line/oauth";
import { callBroker } from "@/lib/infra/broker";

export class OpError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

type Args = Record<string, unknown>;
const db = () => createSupabaseAdminClient();

function check(error: DbError) {
  if (!error) return;
  if (isMissingSchema(error)) throw new OpError("not_installed", "ยังไม่ได้ติดตั้ง migration round50_integration_studio.sql", 409);
  console.warn("[integrations] database error", { code: error.code });
  throw new OpError("db_error", "ฐานข้อมูลตอบกลับผิดพลาด", 502);
}

async function audit(actor: AdminActor, action: string, target: string | null, detail: Args = {}) {
  const { error } = await db().from("integration_audit_log").insert({ actor_id: actor.id, actor_email: actor.email, action, target, detail });
  check(error);
}


/** Rows of an optional table: an absent table is reported, never faked. */
async function optional<T>(query: PromiseLike<{ data: T[] | null; error: DbError; count?: number | null }>) {
  const { data, error, count } = await query;
  if (error) {
    if (isMissingSchema(error)) return { available: false as const, rows: [] as T[], count: null };
    check(error);
  }
  return { available: true as const, rows: data ?? [], count: count ?? null };
}

async function lineCheck(path: string) {
  const token = (await resolveConnection("line_messaging")).values.channel_access_token;
  if (!token) return { ok: false, status: null as number | null, body: null as Record<string, unknown> | null };
  try {
    const res = await fetch(`https://api.line.me/v2/bot/${path}`, { headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    return { ok: res.ok, status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  } catch {
    return { ok: false, status: null, body: null };
  }
}

const providerArg = (v: unknown): ProviderId => {
  if (v === undefined || v === null) return "gemini";
  if (!isProviderId(v)) throw new OpError("bad_args", "ผู้ให้บริการไม่ถูกต้อง");
  return v;
};
const modelsOf = (provider: ProviderId, key: string) => listModels(provider, key).catch(() => ({ ok: false, status: 0, models: [] }));

const READS: Record<string, (args: Args, actor?: AdminActor) => Promise<unknown>> = {
  async overview() {
    const [ai, line, lm] = await Promise.all([loadAiSettings(), loadLineSettings(), resolveConnection("line_messaging")]);
    const key = await resolveProviderKey(ai.value.provider);
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const [requests, events, drafts] = await Promise.all([
      optional(db().from("ai_request_logs").select("ok,fallback,latency_ms").gte("created_at", since).limit(2000)),
      optional(db().from("line_webhook_events").select("created_at").order("created_at", { ascending: false }).limit(1)),
      optional(db().from("line_news_drafts").select("status").gte("created_at", since).limit(2000)),
    ]);
    return {
      schema: ai.state,
      vaultConfigured: !!vaultKey(),
      ai: { enabled: getAiNewsEnabled() && ai.value.enabled, freeOnly: ai.value.freeOnly, model: ai.value.primaryModel ?? getGeminiModel(), keySource: key.source },
      line: {
        newsEnabled: line.value.newsEnabled,
        messagingToken: !!lm.values.channel_access_token,
        channelSecret: !!lm.values.channel_secret,
        lastEventAt: events.available ? (events.rows[0] as { created_at?: string } | undefined)?.created_at ?? null : null,
        eventsAvailable: events.available,
      },
      last24h: {
        requestsAvailable: requests.available,
        requests: requests.rows.length,
        failures: requests.rows.filter((r) => !(r as { ok: boolean }).ok).length,
        fallbacks: requests.rows.filter((r) => (r as { fallback: boolean }).fallback).length,
        draftsAvailable: drafts.available,
        drafts: drafts.rows.length,
      },
    };
  },

  async line() {
    const line = await loadLineSettings();
    const [drafts, connections] = await Promise.all([
      optional(db().from("line_news_drafts").select("id,user_id,status,parsed_title,confirmed_at,published_news_id,created_at,expires_at,ai_output_json").order("created_at", { ascending: false }).limit(50)),
      optional(db().from("user_line_connections").select("user_id,line_display_name,linked_at,revoked_at").order("linked_at", { ascending: false }).limit(100)),
    ]);
    const ids = [...new Set([...drafts.rows, ...connections.rows].map((r) => (r as { user_id: string }).user_id))];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data, error } = await db().from("profiles").select("id,full_name,role").in("id", ids);
      check(error);
      for (const p of data ?? []) names.set(p.id, `${p.full_name ?? "ไม่ระบุชื่อ"} (${p.role})`);
    }
    return {
      schema: line.state,
      newsEnabled: line.value.newsEnabled,
      draftsAvailable: drafts.available,
      drafts: drafts.rows.map((r) => {
        const d = r as Record<string, unknown>;
        const ai = (d.ai_output_json ?? {}) as { source?: string; fallbackReason?: string };
        const stuck = !d.published_news_id && !!d.confirmed_at && Date.now() - Date.parse(String(d.confirmed_at)) > 10 * 60_000 && ["pending", "previewed"].includes(String(d.status));
        return {
          id: d.id, title: d.parsed_title ?? "(ไม่มีหัวข้อ)", status: d.status, stuck, createdAt: d.created_at, expiresAt: d.expires_at,
          author: names.get(String(d.user_id)) ?? "ไม่ทราบ", aiSource: ai.source ?? null, fallbackReason: ai.fallbackReason ?? null,
        };
      }),
      connectionsAvailable: connections.available,
      connections: connections.rows.map((r) => {
        const c = r as Record<string, unknown>;
        return { user: names.get(String(c.user_id)) ?? "ไม่ทราบ", displayName: c.line_display_name, linkedAt: c.linked_at, revokedAt: c.revoked_at };
      }),
    };
  },

  async providers() {
    const ai = await loadAiSettings();
    const key = await resolveProviderKey(ai.value.provider);
    const usage = ai.state === "ok" ? await loadUsage(ai.value.prices, ai.value.freeEligibleModels) : null;
    return {
      schema: ai.state,
      settings: ai.value,
      serverModel: getGeminiModel(),
      serverEnabled: getAiNewsEnabled(),
      keySource: key.source,
      providers: await Promise.all(PROVIDER_IDS.map(async (id) => ({ id, label: PROVIDERS[id].label, keySource: (await resolveProviderKey(id)).source }))),
      usage: usage && usage.requestsToday !== Number.MAX_SAFE_INTEGER ? usage : null,
      decision: ai.state === "ok" && usage ? decideAi(ai.value, getGeminiModel(), usage) : null,
    };
  },

  async credentials() {
    const rows = await optional(db().from("integration_credentials").select("id,provider,label,last4,status,created_at,last_validated_at,last_validation_status,last_used_at").order("created_at", { ascending: false }));
    return {
      available: rows.available, vaultConfigured: !!vaultKey(), items: rows.rows,
      environment: [...PROVIDER_IDS.map((id) => PROVIDERS[id].env), "LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", "LINE_MESSAGING_CHANNEL_SECRET", "LINE_LOGIN_CHANNEL_SECRET"].map((name) => ({ name, present: present(name) })),
    };
  },

  async prompts() {
    const rows = await optional(db().from("ai_prompt_versions").select("id,task,version,status,instructions,note,created_at,activated_at").order("version", { ascending: false }).limit(100));
    return { available: rows.available, items: rows.rows, builtIn: DEFAULT_LINE_NEWS_RULES };
  },

  async webhooks() {
    const rows = await optional(db().from("line_webhook_events").select("id,line_user_id,event_type,message_type,created_at", { count: "exact" }).order("created_at", { ascending: false }).limit(50));
    return {
      available: rows.available,
      total: rows.count,
      signatureConfigured: !!(await resolveConnection("line_messaging")).values.channel_secret,
      path: "/api/line/webhook",
      events: rows.rows.map((r) => {
        const e = r as Record<string, unknown>;
        return { id: e.id, user: maskId(e.line_user_id as string | null), eventType: e.event_type, messageType: e.message_type, at: e.created_at };
      }),
    };
  },

  async usage(args) {
    const days = [1, 7, 30, 90].includes(Number(args.days)) ? Number(args.days) : 7;
    const since = new Date(Date.now() - days * 86400_000).toISOString();
    const [ai, rows] = await Promise.all([
      loadAiSettings(),
      optional(db().from("ai_request_logs").select("task,provider,model,ok,reason,latency_ms,prompt_tokens,output_tokens,fallback,created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(5000)),
    ]);
    return {
      available: rows.available, days, truncated: rows.rows.length >= 5000,
      rows: rows.rows.map((r) => {
        const x = r as { provider: string; model: string; prompt_tokens: number | null; output_tokens: number | null };
        const key = modelKey(x.provider, x.model);
        return { ...x, model: key, costUsd: ai.value.freeEligibleModels.includes(key) ? 0 : estimateCostUsd(ai.value.prices, key, x.prompt_tokens, x.output_tokens) };
      }),
    };
  },

  async jobs() {
    const [rows, settings] = await Promise.all([
      optional(db().from("integration_jobs").select("id,kind,status,attempts,max_attempts,run_after,result,last_error,created_at,updated_at").order("created_at", { ascending: false }).limit(100)),
      loadJobSettings(),
    ]);
    return {
      available: rows.available, settings, items: rows.rows,
      kinds: Object.entries(JOB_KINDS).map(([id, k]) => ({ id, ...k })),
      schedulerConfigured: (process.env.INTEGRATION_JOBS_TOKEN?.trim().length ?? 0) >= 32,
    };
  },

  async config() {
    const [ai, line, jobs] = await Promise.all([loadAiSettings(), loadLineSettings(), loadJobSettings()]);
    const history = await optional(db().from("integration_audit_log").select("id,actor_email,target,detail,created_at").eq("action", "settings.save").order("id", { ascending: false }).limit(60));
    return { available: history.available && ai.state === "ok", current: { ai: ai.value, line: line.value, jobs }, history: history.rows };
  },

  async connections(_args, actor) {
    const site = (process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "").replace(/\/+$/, "") || null;
    const items = [];
    let schema: "ok" | "not_installed" | "error" = "ok";
    for (const id of CONNECTION_IDS) {
      const [cur, prev] = await Promise.all([loadStored(id), loadStored(id, true)]);
      if (cur.state !== "ok") schema = cur.state;
      const env = await resolveConnection(id);
      items.push({ ...publicView(id, cur.value, env), hasPrevious: !!prev.value });
    }
    const history = await optional(db().from("integration_audit_log").select("id,actor_email,action,target,detail,created_at")
      .like("action", "connection.%").order("id", { ascending: false }).limit(60));
    // Supabase Auth SMTP lives on the host; the broker reports it without secrets. Unavailable is shown as unknown.
    const smtp = actor ? await callBroker("auth.smtp_status", {}, brokerActor(actor, false, false), 15_000) : null;
    return {
      schema, vaultConfigured: !!vaultKey(), items, history: history.rows,
      smtpAuth: smtp?.ok ? smtp.data : { unavailable: true, message: smtp?.message ?? "อ่านสถานะจากเซิร์ฟเวอร์ไม่ได้" },
      urls: { lineCallback: defaultLineCallbackUrl(), lineWebhook: site ? `${site}/api/line/webhook` : null, site },
      allowedHosts: allowedHosts(),
    };
  },

  async history() {
    const rows = await optional(db().from("integration_audit_log").select("id,actor_email,action,target,detail,created_at").order("id", { ascending: false }).limit(200));
    return { available: rows.available, items: rows.rows };
  },
};

function uuidArg(args: Args) {
  if (!isUuid(args.id)) throw new OpError("bad_args", "รหัสรายการไม่ถูกต้อง");
  return args.id;
}

async function readCredential(id: string) {
  const { data, error } = await db().from("integration_credentials").select("id,provider,label,status,ciphertext,iv,auth_tag").eq("id", id).maybeSingle();
  check(error);
  if (!data) throw new OpError("not_found", "ไม่พบ credential", 404);
  return data;
}

const present = (name: string) => !!process.env[name]?.trim();

type Action = { fresh: boolean; run: (args: Args, actor: AdminActor) => Promise<unknown> };

/** Hosts this site is configured to serve (canonical + ADDITIONAL_SITE_ORIGINS), from configuration only. */
function allowedHosts(): string[] {
  const hosts = new Set<string>();
  for (const origin of trustedOrigins()) {
    try { hosts.add(new URL(origin).hostname.toLowerCase()); } catch { /* ignore */ }
  }
  return [...hosts];
}

const brokerActor = (a: AdminActor, fresh: boolean, confirmed: boolean) => ({ ...a, mfaFresh: fresh, confirmed });

function smtpPayload(values: Record<string, string>) {
  return { host: values.host, port: Number(values.port), encryption: values.encryption, username: values.username, password: values.password,
    sender_email: values.sender_email, sender_name: values.sender_name ?? "" };
}

async function brokerOrFail(op: string, args: Args, actor: AdminActor, fresh: boolean, timeout = 30_000) {
  const r = await callBroker(op, args, brokerActor(actor, fresh, true), timeout);
  if (!r.ok) throw new OpError(r.error ?? "broker_error", r.message ?? "เซิร์ฟเวอร์ปฏิเสธคำสั่ง", r.status && r.status < 500 ? r.status : 502);
  return r.data;
}

function connectionArg(args: Args): ConnectionId {
  if (!isConnectionId(args.id)) throw new OpError("bad_args", "ไม่รู้จักการเชื่อมต่อนี้");
  return args.id;
}

async function storedOrFail(id: ConnectionId, previous = false) {
  const r = await loadStored(id, previous);
  if (r.state === "not_installed") throw new OpError("not_installed", "ยังไม่ได้ติดตั้ง migration round55_integration_connections.sql", 409);
  if (r.state === "error") throw new OpError("db_error", "อ่านการตั้งค่าไม่ได้", 502);
  return r.value;
}

async function writeConnection(id: ConnectionId, value: StoredConnection | null, keepPrevious: StoredConnection | null) {
  const rows: { key: string; value: StoredConnection | null }[] = [];
  if (keepPrevious) rows.push({ key: settingKey(id, true), value: keepPrevious });
  if (value) rows.push({ key: settingKey(id), value });
  for (const r of rows) {
    const { error } = await db().from("integration_settings").upsert({ key: r.key, value: r.value, updated_at: new Date().toISOString() });
    if (error?.code === "23514") throw new OpError("not_installed", "ยังไม่ได้ติดตั้ง migration round55_integration_connections.sql", 409);
    check(error);
  }
  if (!value) {
    const { error } = await db().from("integration_settings").delete().eq("key", settingKey(id));
    check(error);
  }
  forget(id);
}

const fieldNames = (o: Record<string, unknown>) => Object.keys(o).sort();

const ACTIONS: Record<string, Action> = {
  "connection.save": {
    fresh: true,
    async run(args, actor) {
      const id = connectionArg(args);
      if (!vaultKey()) throw new OpError("vault_not_configured", "ยังไม่ได้ตั้งค่า INTEGRATION_VAULT_KEY บนเซิร์ฟเวอร์", 409);
      const cur = await storedOrFail(id);
      const v = validateConnection(id, args.values, { plain: cur?.plain ?? {}, secretKeys: Object.keys(cur?.secrets ?? {}) }, allowedHosts());
      if (!v.ok) throw new OpError("invalid", v.message);
      const next: StoredConnection = {
        enabled: typeof args.enabled === "boolean" ? args.enabled : cur?.enabled ?? false,
        plain: v.plain, secrets: { ...(cur?.secrets ?? {}), ...sealSecrets(id, v.secrets) },
        updated_at: new Date().toISOString(), last_test: null, applied: cur?.applied ?? null,
      };
      const missing = missingFields(id, next.plain, Object.keys(next.secrets));
      if (next.enabled && missing.length) throw new OpError("incomplete", `เปิดใช้งานไม่ได้: ยังขาด ${missing.join(", ")}`);
      await writeConnection(id, next, cur);
      await audit(actor, "connection.save", id, { changed: [...fieldNames(v.secrets).map((k) => `${k} (secret)`), ...fieldNames(v.plain)], enabled: next.enabled });
      return { saved: true, missing };
    },
  },
  "connection.enable": {
    fresh: true,
    async run(args, actor) {
      const id = connectionArg(args);
      if (typeof args.enabled !== "boolean") throw new OpError("bad_args", "ต้องระบุเปิดหรือปิด");
      const cur = await storedOrFail(id);
      if (!cur) throw new OpError("not_configured", "ยังไม่ได้ตั้งค่า", 409);
      const missing = missingFields(id, cur.plain, Object.keys(cur.secrets ?? {}));
      if (args.enabled && missing.length) throw new OpError("incomplete", `เปิดใช้งานไม่ได้: ยังขาด ${missing.join(", ")}`);
      await writeConnection(id, { ...cur, enabled: args.enabled, updated_at: new Date().toISOString() }, null);
      await audit(actor, args.enabled ? "connection.enable" : "connection.disable", id);
      return { enabled: args.enabled };
    },
  },
  "connection.reset": {
    fresh: true,
    async run(args, actor) {
      // Removes only this connection's saved settings. User accounts, LINE account links, history and the vault key stay.
      // The removed configuration is kept sealed as "previous" so it can be restored; it is never shown again.
      const id = connectionArg(args);
      const cur = await storedOrFail(id);
      if (!cur) return { reset: false, state: "not_configured" };
      await writeConnection(id, null, cur);
      await audit(actor, "connection.reset", id, { note: "ล้างค่าในระบบเท่านั้น ไม่ได้เพิกถอนที่ผู้ให้บริการ" });
      return { reset: true };
    },
  },
  "connection.restore": {
    fresh: true,
    async run(args, actor) {
      const id = connectionArg(args);
      const [cur, prev] = await Promise.all([storedOrFail(id), storedOrFail(id, true)]);
      if (!prev) throw new OpError("no_previous", "ไม่มีค่าก่อนหน้าให้กู้คืน", 409);
      await writeConnection(id, { ...prev, enabled: false, last_test: null, updated_at: new Date().toISOString() }, cur);
      await audit(actor, "connection.restore", id, { note: "กู้คืนค่าก่อนหน้าแล้ว (ปิดใช้งานไว้จนกว่าจะทดสอบและเปิดเอง)" });
      return { restored: true };
    },
  },
  "connection.apply": {
    fresh: true,
    async run(args, actor) {
      // SMTP only: hands the saved values to the broker, which needs an active maintenance window, tests the login,
      // recreates only the auth container and restores the previous settings by itself if auth is not healthy.
      if (args.id !== "smtp") throw new OpError("bad_args", "นำไปใช้ได้เฉพาะ SMTP");
      const cur = await storedOrFail("smtp");
      if (!cur) throw new OpError("not_configured", "ยังไม่ได้ตั้งค่า SMTP", 409);
      if (!cur.enabled) throw new OpError("disabled", "เปิดใช้งาน SMTP ก่อนจึงนำไปใช้ได้", 409);
      const values = unseal("smtp", cur);
      if (!values) throw new OpError("decrypt_failed", "ถอดรหัสไม่ได้ (กุญแจ vault อาจถูกเปลี่ยน)", 409);
      const job = await brokerOrFail("auth.smtp_apply", smtpPayload(values), actor, true);
      await audit(actor, "connection.apply", "smtp", { host: values.host, job });
      return job;
    },
  },
  "connection.apply_rollback": {
    fresh: true,
    async run(args, actor) {
      if (args.id !== "smtp") throw new OpError("bad_args", "ใช้ได้เฉพาะ SMTP");
      const job = await brokerOrFail("auth.smtp_rollback", {}, actor, true);
      await audit(actor, "connection.apply_rollback", "smtp", { job });
      return job;
    },
  },
  "connection.test": {
    fresh: false,
    async run(args, actor) {
      const id = connectionArg(args);
      const cur = await storedOrFail(id);
      if (!cur) throw new OpError("not_configured", "ยังไม่ได้ตั้งค่า", 409);
      const missing = missingFields(id, cur.plain, Object.keys(cur.secrets ?? {}));
      if (missing.length) throw new OpError("incomplete", `ยังขาด ${missing.join(", ")}`);
      const values = unseal(id, cur);
      if (!values) throw new OpError("decrypt_failed", "ถอดรหัสไม่ได้ (กุญแจ vault อาจถูกเปลี่ยน)", 409);
      // SMTP is tested from the host by the broker (the web service has no SMTP egress); the others from here.
      const result = id === "smtp"
        ? await (async () => {
          const d = await brokerOrFail("auth.smtp_test", smtpPayload(values), actor, false, 40_000) as { ok: boolean; status: string };
          return { ok: d.ok, status: d.status, detail: d.ok ? "เข้าสู่ระบบ SMTP ได้จากเซิร์ฟเวอร์ (ไม่ได้ส่งอีเมล)" : `SMTP ไม่ผ่าน: ${d.status}`, checks: [{ name: "เข้าสู่ระบบ SMTP จากเซิร์ฟเวอร์", ok: d.ok, note: d.status }] };
        })()
        : await testConnection(id, values, { callbackUrl: values.callback_url || defaultLineCallbackUrl() });
      const last_test = { ok: result.ok, status: result.status, at: new Date().toISOString() };
      await writeConnection(id, { ...cur, last_test }, null);
      await audit(actor, "connection.test", id, { ok: result.ok, status: result.status });
      return result;
    },
  },
  "settings.save": {
    fresh: true,
    async run(args, actor) {
      const key = args.key === "ai" || args.key === "line" || args.key === "jobs" ? args.key : null;
      if (!key) throw new OpError("bad_args", "ประเภทการตั้งค่าไม่ถูกต้อง");
      const parsed = { ai: parseAiSettings, line: parseLineSettings, jobs: parseJobSettings }[key](args.value);
      if (!parsed.ok) throw new OpError("invalid", parsed.message);
      const before = await db().from("integration_settings").select("value").eq("key", key).maybeSingle();
      check(before.error);
      const { error } = await db().from("integration_settings").upsert({ key, value: parsed.value, updated_by: actor.id, updated_at: new Date().toISOString() });
      check(error);
      await audit(actor, "settings.save", key, { value: parsed.value, previous: before.data?.value ?? null });
      return { saved: true };
    },
  },
  "credential.add": {
    fresh: true,
    async run(args, actor) {
      const master = vaultKey();
      if (!master) throw new OpError("vault_not_configured", "ยังไม่ได้ตั้งค่า INTEGRATION_VAULT_KEY บนเซิร์ฟเวอร์", 409);
      const label = typeof args.label === "string" ? args.label.trim() : "";
      if (!label || label.length > 80) throw new OpError("invalid", "กรุณาตั้งชื่อ (ไม่เกิน 80 ตัวอักษร)");
      if (!isPlausibleApiKey(args.secret)) throw new OpError("invalid", "รูปแบบ API key ไม่ถูกต้อง");
      const provider = providerArg(args.provider);
      const id = randomUUID();
      const { error } = await db().from("integration_credentials").insert({
        id, provider, label, last4: args.secret.slice(-4), created_by: actor.id, ...seal(master, args.secret, credentialContext(id, provider)),
      });
      check(error);
      await audit(actor, "credential.add", id, { label, provider });
      return { id };
    },
  },
  "credential.status": {
    fresh: true,
    async run(args, actor) {
      const id = uuidArg(args);
      const status = args.status;
      if (status !== "active" && status !== "disabled" && status !== "standby") throw new OpError("bad_args", "สถานะไม่ถูกต้อง");
      const row = await readCredential(id);
      if (status === "active") {
        const { error } = await db().from("integration_credentials").update({ status: "standby" }).eq("provider", row.provider).eq("status", "active");
        check(error);
      }
      const { error } = await db().from("integration_credentials").update({ status }).eq("id", id);
      check(error);
      await audit(actor, "credential.status", id, { label: row.label, status });
      return { status };
    },
  },
  "credential.delete": {
    fresh: true,
    async run(args, actor) {
      const row = await readCredential(uuidArg(args));
      if (row.status === "active") throw new OpError("in_use", "ปิดใช้งานก่อนจึงจะลบได้", 409);
      const { error } = await db().from("integration_credentials").delete().eq("id", row.id);
      check(error);
      await audit(actor, "credential.delete", row.id, { label: row.label, note: "ลบเฉพาะสำเนาในระบบ ยังต้องเพิกถอน key ที่ผู้ให้บริการ" });
      return { deleted: true };
    },
  },
  "credential.test": {
    fresh: false,
    async run(args, actor) {
      const master = vaultKey();
      if (!master) throw new OpError("vault_not_configured", "ยังไม่ได้ตั้งค่า INTEGRATION_VAULT_KEY บนเซิร์ฟเวอร์", 409);
      const row = await readCredential(uuidArg(args));
      let secret: string;
      try {
        secret = open(master, row, credentialContext(row.id, row.provider));
      } catch {
        throw new OpError("decrypt_failed", "ถอดรหัสไม่ได้ (กุญแจ vault อาจถูกเปลี่ยน)", 409);
      }
      const result = await modelsOf(providerArg(row.provider), secret);
      const status = result.ok ? "ok" : result.status ? `http_${result.status}` : "network_error";
      await db().from("integration_credentials").update({ last_validated_at: new Date().toISOString(), last_validation_status: status }).eq("id", row.id);
      await audit(actor, "credential.test", row.id, { status });
      return { ok: result.ok, status };
    },
  },
  "provider.test": {
    fresh: false,
    async run(args, actor) {
      const provider = providerArg(args.provider);
      const { key, source } = await resolveProviderKey(provider);
      if (!key) throw new OpError("not_configured", "ยังไม่มี API key ที่ใช้งานได้", 409);
      const started = Date.now();
      const result = await modelsOf(provider, key);
      await audit(actor, "provider.test", provider, { ok: result.ok, status: result.status }).catch((e) => { if (!(e instanceof OpError && e.code === "not_installed")) throw e; });
      return { ok: result.ok, status: result.status, latencyMs: Date.now() - started, keySource: source, models: result.models };
    },
  },
  "line.test": {
    fresh: false,
    async run() {
      const [info, endpoint] = await Promise.all([lineCheck("info"), lineCheck("channel/webhook/endpoint")]);
      return {
        token: info.ok ? "ok" : info.status ? `http_${info.status}` : (await resolveConnection("line_messaging")).values.channel_access_token ? "network_error" : "not_configured",
        botName: info.ok ? String(info.body?.displayName ?? "") : null,
        webhookEndpoint: endpoint.ok ? String(endpoint.body?.endpoint ?? "") : null,
        webhookActive: endpoint.ok ? endpoint.body?.active === true : null,
        secretConfigured: !!(await resolveConnection("line_messaging")).values.channel_secret,
      };
    },
  },
  "job.enqueue": {
    fresh: true,
    async run(args, actor) {
      if (!isJobKind(args.kind)) throw new OpError("bad_args", "ชนิดงานไม่ถูกต้อง");
      const out = await enqueue(args.kind, actor.id, await loadJobSettings()).catch((e) => { check(e as DbError); throw e; });
      await audit(actor, "job.enqueue", args.kind, { queued: out.queued });
      return out;
    },
  },
  "job.run": {
    fresh: true,
    async run(_args, actor) {
      const ran = await runDueJobs().catch(() => { throw new OpError("db_error", "รันคิวงานไม่ได้ (ตรวจว่าติดตั้ง round52 แล้ว)", 502); });
      await audit(actor, "job.run", null, { ran: ran.map((r) => `${r.kind}:${r.status}`) });
      return { ran };
    },
  },
  "job.update": {
    fresh: true,
    async run(args, actor) {
      const id = uuidArg(args);
      if (args.op !== "retry" && args.op !== "cancel") throw new OpError("bad_args", "คำสั่งไม่ถูกต้อง");
      const retry = args.op === "retry";
      const { data, error } = await db().from("integration_jobs")
        .update(retry ? { status: "queued", attempts: 0, run_after: new Date().toISOString(), last_error: null } : { status: "cancelled" })
        .eq("id", id).in("status", retry ? ["dead", "cancelled"] : ["queued"]).select("id");
      if (error?.code === "23505") throw new OpError("already_open", "มีงานชนิดนี้รออยู่แล้ว", 409);
      check(error);
      if (!data?.length) throw new OpError("not_eligible", "สถานะของงานนี้ทำรายการไม่ได้", 409);
      await audit(actor, `job.${args.op}`, id);
      return { done: true };
    },
  },
  "webhook.test": {
    fresh: false,
    async run() {
      // Calls our own handler in-process with an empty event list: nothing is stored, replied or sent.
      const secret = (await resolveConnection("line_messaging")).values.channel_secret;
      if (!secret) throw new OpError("not_configured", "ยังไม่ได้ตั้งค่า channel secret", 409);
      const body = JSON.stringify({ events: [] });
      const call = async (signature: string) =>
        (await lineWebhook(new NextRequest("http://localhost/api/line/webhook", { method: "POST", body, headers: { "x-line-signature": signature } }))).status;
      const valid = await call(createHmac("sha256", secret).update(body).digest("base64"));
      const forged = await call(createHmac("sha256", `${secret}-wrong`).update(body).digest("base64"));
      return { acceptsValid: valid === 200, rejectsForged: forged === 401 };
    },
  },
  "line.release_claim": {
    fresh: true,
    async run(args, actor) {
      const id = uuidArg(args);
      const { data: draft, error } = await db().from("line_news_drafts").select("id,status,parsed_title,confirmed_at,published_news_id").eq("id", id).maybeSingle();
      check(error);
      if (!draft || draft.published_news_id || !draft.confirmed_at || !["pending", "previewed"].includes(draft.status)) {
        throw new OpError("not_eligible", "ร่างนี้ไม่ได้ค้างการเผยแพร่", 409);
      }
      if (Date.now() - Date.parse(draft.confirmed_at) < 10 * 60_000) throw new OpError("not_eligible", "ต้องค้างเกิน 10 นาทีก่อนจึงปลดได้", 409);
      // If the article was in fact created, releasing the claim would let the user publish it twice.
      const dup = await db().from("news").select("id", { count: "exact", head: true }).eq("title", draft.parsed_title ?? "").gte("created_at", draft.confirmed_at);
      check(dup.error);
      if (dup.count) throw new OpError("already_created", "พบข่าวหัวข้อเดียวกันถูกสร้างแล้ว ให้ตรวจในหน้าข่าว/ประกาศ", 409);
      const upd = await db().from("line_news_drafts").update({ confirmed_at: null }).eq("id", id).eq("confirmed_at", draft.confirmed_at);
      check(upd.error);
      await audit(actor, "line.release_claim", id);
      return { released: true };
    },
  },
  "prompt.save": {
    fresh: false,
    async run(args, actor) {
      const rules = parsePromptRules(args.instructions);
      if (!rules.ok) throw new OpError("invalid", rules.message);
      const note = typeof args.note === "string" ? args.note.trim().slice(0, 200) : "";
      const last = await db().from("ai_prompt_versions").select("version").eq("task", "line_news_draft").order("version", { ascending: false }).limit(1);
      check(last.error);
      const version = (last.data?.[0]?.version ?? 0) + 1;
      const { error } = await db().from("ai_prompt_versions").insert({ task: "line_news_draft", version, instructions: rules.value, note, created_by: actor.id });
      check(error);
      await audit(actor, "prompt.save", `line_news_draft v${version}`);
      return { version };
    },
  },
  "prompt.activate": {
    fresh: true,
    async run(args, actor) {
      // No id = go back to the built-in rules.
      if (args.id === null) {
        const { error } = await db().from("ai_prompt_versions").update({ status: "archived" }).eq("task", "line_news_draft").eq("status", "active");
        check(error);
        await audit(actor, "prompt.activate", "built-in");
        return { active: null };
      }
      const id = uuidArg(args);
      const { error } = await db().rpc("activate_ai_prompt_version", { p_id: id });
      check(error);
      await audit(actor, "prompt.activate", id);
      return { active: id };
    },
  },
  "prompt.test": {
    fresh: false,
    async run(args) {
      // Synthetic or operator-typed input only; the result is returned, never saved or published.
      const rules = args.instructions === null || args.instructions === undefined ? undefined : parsePromptRules(args.instructions);
      if (rules && !rules.ok) throw new OpError("invalid", rules.message);
      const title = typeof args.title === "string" ? args.title.trim().slice(0, 180) : "";
      const content = typeof args.content === "string" ? args.content.trim().slice(0, 1500) : "";
      if (!title || !content) throw new OpError("invalid", "กรุณากรอกหัวข้อและรายละเอียดตัวอย่าง");
      const out = await generateLineNewsAiDraft(
        { title, content, category: "ประชาสัมพันธ์", excerpt: "", notesForAi: "", warnings: [], status: "draft", isFeatured: false, publishedAt: null, coverImageIntent: "none" },
        { rules: rules?.ok ? rules.value : await loadActivePrompt("line_news_draft") },
      );
      return { source: out.source, model: out.model ?? null, fallbackReason: out.fallbackReason ?? null, title: out.title, excerpt: out.excerpt, content: out.content, warnings: out.warnings };
    },
  },
};

export const isReadOp = (op: string) => Object.hasOwn(READS, op);
export const getAction = (op: string): Action | null => (Object.hasOwn(ACTIONS, op) ? ACTIONS[op] : null);
export const runRead = (op: string, args: Args, actor?: AdminActor) => READS[op](args, actor);
