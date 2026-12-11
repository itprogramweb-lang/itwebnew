// Providers, routing, job queue and settings history through the real app, on the synthetic backend
// (PostgreSQL built from this repository's migrations) with a loopback stand-in for the AI providers.
// Build first (see admin-api.mjs), then: node tests/e2e/jobs-providers.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { PASSWORD, startSynthetic } from "../../scripts/dev/synthetic-supabase.mjs";
import { appEnv } from "../../scripts/dev/app-env.mjs";

const APP = "http://127.0.0.1:18998";
const JOBS_TOKEN = randomBytes(24).toString("hex");
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); }
};

const calls = [];
const fail = { anthropic: null, models: null };
const answer = JSON.stringify({ title: "หัวข้อจากตัวจำลอง", excerpt: "สรุป", content: "เนื้อหา", content_html: "<p>เนื้อหา</p>" });
const stub = http.createServer(async (req, res) => {
  const [, provider, ...rest] = req.url.split("?")[0].split("/");
  const path = rest.join("/");
  let body = "";
  for await (const chunk of req) body += chunk;
  calls.push({ provider, path, headers: req.headers, body: body ? JSON.parse(body) : null });
  const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  if (path === "models") return fail.models === provider ? send(401, {}) : send(200, { data: [{ id: "stub-model" }] });
  if (path === "messages") return fail.anthropic ? send(fail.anthropic, {}) : send(200, { content: [{ type: "text", text: answer }], stop_reason: "end_turn", usage: { input_tokens: 3, output_tokens: 4 } });
  if (path === "chat/completions") return send(200, { choices: [{ message: { content: answer }, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
  send(404, {});
});
await new Promise((r) => stub.listen(0, "127.0.0.1", r));

const backend = await startSynthetic({ port: 18999 });
const env = appEnv(process.cwd(), { supabaseUrl: backend.url, anonKey: backend.anonKey, serviceKey: backend.serviceKey, siteUrl: "https://synthetic.invalid" });
const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", "18998"], {
  env: { ...env, PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", AI_NEWS_ENABLED: "true", AI_PROVIDER_TEST_BASE: `http://127.0.0.1:${stub.address().port}`, INTEGRATION_JOBS_TOKEN: JOBS_TOKEN },
  stdio: "ignore",
});

try {
  for (let i = 0; ; i++) {
    try { await fetch(APP + "/login"); break; } catch { if (i > 80) throw new Error("app did not start"); await new Promise((r) => setTimeout(r, 500)); }
  }
  // The app was built against 127.0.0.1:18999, so the synthetic backend must listen there.
  const login = await (await fetch(`${backend.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: backend.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ email: "super_admin@synthetic.invalid", password: PASSWORD }) })).json();
  const auth = { Authorization: `Bearer ${login.access_token}` };
  const read = async (op) => (await (await fetch(`${APP}/api/admin/integrations/${op}`, { headers: auth })).json()).data;
  const act = async (op, args) => {
    const res = await fetch(`${APP}/api/admin/integrations/${op}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json", Origin: APP }, body: JSON.stringify({ args, confirmed: true }) });
    const json = await res.json();
    if (!res.ok) throw new Error(`${op}: ${res.status} ${json.error} ${json.message}`);
    return json.data;
  };
  const sql = async (text) => (await backend.db.query(text)).rows;
  const ai = (patch) => ({ provider: "anthropic", fallbackProvider: "openai", primaryModel: "stub-model", fallbackModel: "stub-model", freeEligibleModels: [], prices: {}, timeoutSeconds: 10, ...patch });

  await check("vault credentials per provider are used with the right header", async () => {
    for (const provider of ["anthropic", "openai"]) {
      const { id } = await act("credential.add", { provider, label: `synthetic ${provider}`, secret: `synthetic-${provider}-key-000000` });
      await act("credential.status", { id, status: "active" });
    }
    assert.equal((await act("provider.test", { provider: "anthropic" })).ok, true);
    assert.equal(calls.at(-1).headers["x-api-key"], "synthetic-anthropic-key-000000");
    assert.ok(!JSON.stringify(await read("credentials")).includes("synthetic-anthropic-key"));
  });

  await check("drafts route to the chosen provider and fall back to the second one", async () => {
    await act("settings.save", { key: "ai", value: ai({}) });
    const first = await act("prompt.test", { title: "สมมติ", content: "ข้อความสมมติ" });
    assert.equal(first.title, "หัวข้อจากตัวจำลอง");
    assert.equal(calls.at(-1).provider, "anthropic");
    fail.anthropic = 429;
    const second = await act("prompt.test", { title: "สมมติ", content: "ข้อความสมมติ" });
    fail.anthropic = null;
    assert.equal(second.title, "หัวข้อจากตัวจำลอง");
    assert.equal(calls.at(-1).provider, "openai");
    const logs = await sql("select provider, ok, fallback from ai_request_logs order by id");
    assert.deepEqual(logs.map((l) => `${l.provider}:${l.ok}:${l.fallback}`), ["anthropic:true:false", "anthropic:false:false", "openai:true:true"]);
  });

  await check("Free Only blocks an unlisted provider model before any call", async () => {
    await act("settings.save", { key: "ai", value: ai({ freeOnly: true, freeEligibleModels: ["stub-model"] }) });
    const before = calls.length;
    const out = await act("prompt.test", { title: "สมมติ", content: "ข้อความสมมติ" });
    assert.equal(out.fallbackReason, "ai_policy_free_only");
    assert.equal(calls.length, before);
  });

  await check("expired drafts job runs once and is not queued twice", async () => {
    await sql(`insert into line_news_drafts (user_id, line_user_id, status, parsed_title, expires_at)
      values ('00000000-0000-4000-8000-000000000001','U-synthetic','pending','หมดอายุ', now() - interval '1 hour'),
             ('00000000-0000-4000-8000-000000000002','U-synthetic-2','pending','ยังไม่หมด', now() + interval '1 hour')`);
    await act("settings.save", { key: "jobs", value: { scheduled: [], logRetentionDays: 30, maxAttempts: 1 } });
    assert.equal((await act("job.enqueue", { kind: "line.expire_drafts" })).queued, true);
    assert.equal((await act("job.enqueue", { kind: "line.expire_drafts" })).queued, false);
    assert.deepEqual((await act("job.run", {})).ran.map((r) => r.status), ["done"]);
    assert.deepEqual((await sql("select status from line_news_drafts order by parsed_title")).map((r) => r.status).sort(), ["expired", "pending"]);
  });

  await check("a failing job becomes a dead letter and can be retried", async () => {
    fail.models = "openai";
    await act("job.enqueue", { kind: "credential.health" });
    await act("job.run", {});
    const dead = (await read("jobs")).items.find((j) => j.kind === "credential.health");
    assert.equal(dead.status, "dead");
    assert.match(dead.last_error, /credential_check_failed/);
    assert.ok(!dead.last_error.includes("synthetic-openai-key"));
    fail.models = null;
    await act("job.update", { id: dead.id, op: "retry" });
    await act("job.run", {});
    assert.equal((await read("jobs")).items.find((j) => j.id === dead.id).status, "done");
  });

  await check("scheduler endpoint needs its token and runs scheduled retention", async () => {
    await sql("insert into ai_request_logs (task, provider, model, ok, created_at) values ('line_news_draft','gemini','old',true, now() - interval '400 days')");
    await act("settings.save", { key: "jobs", value: { scheduled: ["logs.prune"], logRetentionDays: 30, maxAttempts: 2 } });
    const run = (token) => fetch(`${APP}/api/internal/jobs`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {} });
    assert.equal((await run()).status, 404);
    assert.equal((await run("x".repeat(48))).status, 404);
    const out = await run(JOBS_TOKEN);
    const body = await out.json();
    assert.deepEqual(body.ran, [{ kind: "logs.prune", status: "done" }]);
    assert.deepEqual((await (await run(JOBS_TOKEN)).json()).ran, []);
    assert.equal((await sql("select count(*)::int as n from ai_request_logs where model = 'old'"))[0].n, 0);
  });

  await check("settings history keeps the previous value for rollback", async () => {
    const config = await read("config");
    const last = config.history.find((h) => h.target === "jobs");
    assert.deepEqual(last.detail.previous.scheduled, []);
    await act("settings.save", { key: "jobs", value: last.detail.previous });
    assert.deepEqual((await read("config")).current.jobs.scheduled, []);
  });

  await check("developer status lists the new migration as applied", async () => {
    const data = (await (await fetch(`${APP}/api/admin/developer/status`, { headers: auth })).json()).data;
    assert.equal(data.migrations.find((m) => m.file === "round52_providers_jobs.sql").state, "applied");
  });
} finally {
  app.kill("SIGTERM");
  await new Promise((r) => app.once("exit", r));
  await backend.close();
  stub.closeAllConnections();
  stub.close();
}
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
console.log(`${results.filter(([ok]) => ok).length}/${results.length} passed`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
