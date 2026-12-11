import "server-only";

import { createHmac, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { POST as lineWebhook } from "@/app/api/line/webhook/route";
import { getAiNewsEnabled, getGeminiModel } from "@/lib/ai/gemini";
import { generateLineNewsAiDraft } from "@/lib/line/newsGeminiDraft";
import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import type { AdminActor } from "@/lib/admin/superAdminGate";
import { decideAi, estimateCostUsd, isUuid, maskId, parseAiSettings, parseLineSettings } from "./policy";
import { DEFAULT_LINE_NEWS_RULES, parsePromptRules } from "./prompt";
import {
  credentialContext, isMissingSchema, loadActivePrompt, loadAiSettings, loadLineSettings, loadUsage, resolveGeminiKey, vaultKey, type DbError,
} from "./store";
import { isPlausibleApiKey, open, seal } from "./vault";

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

const present = (name: string) => !!process.env[name]?.trim();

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
  const token = process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN;
  if (!token) return { ok: false, status: null as number | null, body: null as Record<string, unknown> | null };
  try {
    const res = await fetch(`https://api.line.me/v2/bot/${path}`, { headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    return { ok: res.ok, status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  } catch {
    return { ok: false, status: null, body: null };
  }
}

async function geminiModels(key: string) {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
    headers: { "x-goog-api-key": key }, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return { ok: false as const, status: res.status, models: [] };
  const json = (await res.json()) as { models?: { name?: string; displayName?: string; inputTokenLimit?: number; outputTokenLimit?: number; supportedGenerationMethods?: string[] }[] };
  return {
    ok: true as const, status: res.status,
    models: (json.models ?? []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => ({
      name: String(m.name ?? "").replace(/^models\//, ""), label: m.displayName ?? "", inputLimit: m.inputTokenLimit ?? null, outputLimit: m.outputTokenLimit ?? null,
    })),
  };
}

const READS: Record<string, (args: Args) => Promise<unknown>> = {
  async overview() {
    const [ai, line, key] = await Promise.all([loadAiSettings(), loadLineSettings(), resolveGeminiKey()]);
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
        messagingToken: present("LINE_MESSAGING_CHANNEL_ACCESS_TOKEN"),
        channelSecret: present("LINE_MESSAGING_CHANNEL_SECRET"),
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
    const [ai, key] = await Promise.all([loadAiSettings(), resolveGeminiKey()]);
    const usage = ai.state === "ok" ? await loadUsage(ai.value.prices, ai.value.freeEligibleModels) : null;
    return {
      schema: ai.state,
      settings: ai.value,
      serverModel: getGeminiModel(),
      serverEnabled: getAiNewsEnabled(),
      keySource: key.source,
      usage: usage && usage.requestsToday !== Number.MAX_SAFE_INTEGER ? usage : null,
      decision: ai.state === "ok" && usage ? decideAi(ai.value, getGeminiModel(), usage) : null,
    };
  },

  async credentials() {
    const rows = await optional(db().from("integration_credentials").select("id,provider,label,last4,status,created_at,last_validated_at,last_validation_status,last_used_at").order("created_at", { ascending: false }));
    return {
      available: rows.available, vaultConfigured: !!vaultKey(), items: rows.rows,
      environment: ["GEMINI_API_KEY", "LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", "LINE_MESSAGING_CHANNEL_SECRET", "LINE_LOGIN_CHANNEL_SECRET"].map((name) => ({ name, present: present(name) })),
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
      signatureConfigured: present("LINE_MESSAGING_CHANNEL_SECRET"),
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
      optional(db().from("ai_request_logs").select("task,model,ok,reason,latency_ms,prompt_tokens,output_tokens,fallback,created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(5000)),
    ]);
    return {
      available: rows.available, days, truncated: rows.rows.length >= 5000,
      rows: rows.rows.map((r) => {
        const x = r as { model: string; prompt_tokens: number | null; output_tokens: number | null };
        return { ...x, costUsd: ai.value.freeEligibleModels.includes(x.model) ? 0 : estimateCostUsd(ai.value.prices, x.model, x.prompt_tokens, x.output_tokens) };
      }),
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

type Action = { fresh: boolean; run: (args: Args, actor: AdminActor) => Promise<unknown> };

const ACTIONS: Record<string, Action> = {
  "settings.save": {
    fresh: true,
    async run(args, actor) {
      const key = args.key === "ai" || args.key === "line" ? args.key : null;
      if (!key) throw new OpError("bad_args", "ประเภทการตั้งค่าไม่ถูกต้อง");
      const parsed = key === "ai" ? parseAiSettings(args.value) : parseLineSettings(args.value);
      if (!parsed.ok) throw new OpError("invalid", parsed.message);
      const { error } = await db().from("integration_settings").upsert({ key, value: parsed.value, updated_by: actor.id, updated_at: new Date().toISOString() });
      check(error);
      await audit(actor, "settings.save", key, { value: parsed.value });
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
      const id = randomUUID();
      const { error } = await db().from("integration_credentials").insert({
        id, provider: "gemini", label, last4: args.secret.slice(-4), created_by: actor.id, ...seal(master, args.secret, credentialContext(id, "gemini")),
      });
      check(error);
      await audit(actor, "credential.add", id, { label });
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
      const result = await geminiModels(secret).catch(() => ({ ok: false as const, status: 0, models: [] }));
      const status = result.ok ? "ok" : result.status ? `http_${result.status}` : "network_error";
      await db().from("integration_credentials").update({ last_validated_at: new Date().toISOString(), last_validation_status: status }).eq("id", row.id);
      await audit(actor, "credential.test", row.id, { status });
      return { ok: result.ok, status };
    },
  },
  "provider.test": {
    fresh: false,
    async run(_args, actor) {
      const { key, source } = await resolveGeminiKey();
      if (!key) throw new OpError("not_configured", "ยังไม่มี API key ที่ใช้งานได้", 409);
      const started = Date.now();
      const result = await geminiModels(key).catch(() => ({ ok: false as const, status: 0, models: [] }));
      await audit(actor, "provider.test", "gemini", { ok: result.ok, status: result.status }).catch((e) => { if (!(e instanceof OpError && e.code === "not_installed")) throw e; });
      return { ok: result.ok, status: result.status, latencyMs: Date.now() - started, keySource: source, models: result.models };
    },
  },
  "line.test": {
    fresh: false,
    async run() {
      const [info, endpoint] = await Promise.all([lineCheck("info"), lineCheck("channel/webhook/endpoint")]);
      return {
        token: info.ok ? "ok" : info.status ? `http_${info.status}` : present("LINE_MESSAGING_CHANNEL_ACCESS_TOKEN") ? "network_error" : "not_configured",
        botName: info.ok ? String(info.body?.displayName ?? "") : null,
        webhookEndpoint: endpoint.ok ? String(endpoint.body?.endpoint ?? "") : null,
        webhookActive: endpoint.ok ? endpoint.body?.active === true : null,
        secretConfigured: present("LINE_MESSAGING_CHANNEL_SECRET"),
      };
    },
  },
  "webhook.test": {
    fresh: false,
    async run() {
      // Calls our own handler in-process with an empty event list: nothing is stored, replied or sent.
      const secret = process.env.LINE_MESSAGING_CHANNEL_SECRET;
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
export const runRead = (op: string, args: Args) => READS[op](args);
