import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import { listModels, PROVIDER_IDS } from "@/lib/ai/providers";
import { afterFailure, DEFAULT_JOB_SETTINGS, isJobKind, parseJobSettings, STALE_RUNNING_MS, type JobKind, type JobSettings } from "./jobsPolicy";
import { resolveProviderKey, type DbError } from "./store";

const db = () => createSupabaseAdminClient();
const must = <T extends { error: DbError }>(r: T) => { if (r.error) throw new Error(r.error.code ?? "db_error"); return r; };

export async function loadJobSettings(): Promise<JobSettings> {
  const { data, error } = await db().from("integration_settings").select("value").eq("key", "jobs").maybeSingle();
  const parsed = error || !data ? null : parseJobSettings(data.value);
  return parsed?.ok ? parsed.value : DEFAULT_JOB_SETTINGS;
}

/** Handlers are idempotent: running one twice does no more than running it once. */
const HANDLERS: Record<JobKind, (settings: JobSettings) => Promise<Record<string, unknown>>> = {
  async "credential.health"() {
    const result: Record<string, unknown> = {};
    for (const provider of PROVIDER_IDS) {
      const { key, credentialId } = await resolveProviderKey(provider);
      if (!key) continue;
      const check = await listModels(provider, key);
      result[provider] = check.ok ? "ok" : `http_${check.status}`;
      if (credentialId) {
        must(await db().from("integration_credentials").update({ last_validated_at: new Date().toISOString(), last_validation_status: check.ok ? "ok" : `http_${check.status}` }).eq("id", credentialId));
      }
    }
    // A key that does not work is a failed job, so it is retried and then shows up in the dead letters.
    if (Object.values(result).some((v) => v !== "ok")) throw new Error(`credential_check_failed ${JSON.stringify(result)}`);
    return result;
  },
  async "line.expire_drafts"() {
    const { data } = must(await db().from("line_news_drafts").update({ status: "expired" })
      .in("status", ["pending", "previewed"]).is("confirmed_at", null).lt("expires_at", new Date().toISOString()).select("id"));
    return { expired: data?.length ?? 0 };
  },
  async "logs.prune"(settings) {
    const before = new Date(Date.now() - settings.logRetentionDays * 86400_000).toISOString();
    const { data } = must(await db().from("ai_request_logs").delete().lt("created_at", before).select("id"));
    return { deleted: data?.length ?? 0, before };
  },
};

export async function enqueue(kind: JobKind, createdBy: string | null, settings: JobSettings) {
  const { data, error } = await db().from("integration_jobs").insert({ kind, dedupe_key: kind, max_attempts: settings.maxAttempts, created_by: createdBy }).select("id").maybeSingle();
  if (error?.code === "23505") return { queued: false, reason: "already_open" as const };
  if (error) throw error;
  return { queued: true, id: data?.id as string };
}

/** Queue each scheduled kind unless one was already created today. */
async function enqueueScheduled(settings: JobSettings, now: number) {
  const dayStart = new Date(now - (now % 86400_000)).toISOString();
  for (const kind of settings.scheduled) {
    const { data } = must(await db().from("integration_jobs").select("id").eq("kind", kind).gte("created_at", dayStart).limit(1));
    if (!data?.length) await enqueue(kind, null, settings);
  }
}

export async function runDueJobs({ scheduled = false, limit = 5 } = {}) {
  const settings = await loadJobSettings();
  const now = Date.now();
  if (scheduled) await enqueueScheduled(settings, now);
  must(await db().from("integration_jobs").update({ status: "queued", updated_at: new Date(now).toISOString() })
    .eq("status", "running").lt("updated_at", new Date(now - STALE_RUNNING_MS).toISOString()));
  const { data: due } = must(await db().from("integration_jobs").select("id,kind,attempts,max_attempts")
    .eq("status", "queued").lte("run_after", new Date().toISOString()).order("created_at", { ascending: true }).limit(limit));
  const done: { id: string; kind: string; status: string }[] = [];
  for (const job of due ?? []) {
    const attempts = job.attempts + 1;
    // Claim by compare-and-set so two runners never execute the same job.
    const { data: claimed } = must(await db().from("integration_jobs").update({ status: "running", attempts, updated_at: new Date().toISOString() })
      .eq("id", job.id).eq("status", "queued").select("id"));
    if (!claimed?.length) continue;
    let patch: Record<string, unknown>;
    try {
      if (!isJobKind(job.kind)) throw new Error("unknown_kind");
      patch = { status: "done", result: await HANDLERS[job.kind](settings), last_error: null };
    } catch (error) {
      const next = afterFailure(attempts, job.max_attempts, Date.now());
      patch = { status: next.status, run_after: new Date(next.runAfter).toISOString(), last_error: (error instanceof Error ? error.message : "error").slice(0, 200) };
    }
    must(await db().from("integration_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", job.id));
    done.push({ id: job.id, kind: job.kind, status: patch.status as string });
  }
  return done;
}

