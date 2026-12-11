// Black-box test of the admin APIs and LINE webhook against a production build and the synthetic backend.
// Build first with the same public values, then: node tests/e2e/admin-api.mjs
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { startFakeBackend, token } from "./fake-backend.mjs";

const BACKEND_PORT = 18999;
const APP_PORT = 18998;
const APP = `http://127.0.0.1:${APP_PORT}`;
const SECRET = "synthetic-line-channel-secret";
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); }
};

async function withApp(installed, run, extraEnv = {}) {
  const backend = await startFakeBackend({ port: BACKEND_PORT, installed });
  const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", String(APP_PORT)], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: backend.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service",
      NEXT_PUBLIC_SITE_URL: "https://synthetic.invalid", SITE_URL: "https://synthetic.invalid",
      INTEGRATION_VAULT_KEY: randomBytes(32).toString("base64"), LINE_MESSAGING_CHANNEL_SECRET: SECRET,
      ITWEB_INFRA_BROKER_SOCKET: "/nonexistent/broker.sock",
      ITWEB_NOTIFY_SOCKET: "/nonexistent/notify.sock",
      ...extraEnv,
    },
    stdio: "ignore",
  });
  try {
    for (let i = 0; ; i++) {
      try { await fetch(APP + "/login"); break; } catch { if (i > 60) throw new Error("app did not start"); await new Promise((r) => setTimeout(r, 500)); }
    }
    await run(backend);
  } finally {
    app.kill("SIGTERM");
    await new Promise((r) => app.once("exit", r));
    backend.server.close();
  }
}

const call = async (path, { who, body, origin = APP, ...tokenOptions } = {}) => {
  const res = await fetch(APP + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(who ? { Authorization: `Bearer ${token(who, tokenOptions)}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: origin }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
};
const read = (op, o = { who: "super" }) => call(`/api/admin/integrations/${op}`, o);
const act = (op, args, o = {}) => call(`/api/admin/integrations/${op}`, { who: "super", body: { args, confirmed: true }, ...o });

await withApp(true, async (backend) => {
  const reads = ["overview", "line", "providers", "credentials", "prompts", "webhooks", "usage", "history"];
  await check("every read requires login, Super Admin and MFA", async () => {
    for (const op of reads) {
      assert.equal((await read(op, {})).status, 401, op);
      assert.equal((await read(op, { who: "staff" })).status, 403, op);
      assert.equal((await read(op, { who: "super", aal: "aal1" })).json.error, "mfa_required", op);
      const ok = await read(op);
      assert.equal(ok.status, 200, `${op} ${JSON.stringify(ok.json)}`);
      assert.match(ok.headers.get("cache-control"), /no-store/);
    }
  });
  await check("MFA is not forced: a Super Admin without MFA can look but not change; one with MFA must still verify", async () => {
    for (const op of reads) {
      const ok = await read(op, { who: "fresh", aal: "aal1" });
      assert.equal(ok.status, 200, `${op} ${JSON.stringify(ok.json)}`);
    }
    assert.equal((await call("/api/admin/developer/status", { who: "fresh", aal: "aal1" })).status, 200);
    assert.equal((await call("/api/admin/infrastructure/overview", { who: "fresh", aal: "aal1" })).status !== 403, true);
    for (const [path, args] of [["integrations/settings.save", { key: "ai", value: {} }], ["integrations/credential.add", {}], ["integrations/job.run", {}], ["infrastructure/settings.set", {}], ["infrastructure/deploy.rollback", {}], ["notifications/prefs.set", { prefs: {} }]]) {
      const r = await call(`/api/admin/${path}`, { who: "fresh", aal: "aal1", body: { args, confirmed: true } });
      assert.equal(r.status, 403, path);
      assert.equal(r.json.error, "mfa_required", path);
    }
    assert.equal((await read("overview", { who: "staff", aal: "aal1" })).status, 403);
    assert.equal((await read("overview", { who: "super", aal: "aal1" })).json.error, "mfa_required");
    assert.equal((await act("settings.save", { key: "ai", value: { freeOnly: false } }, { who: "super", aal: "aal1" })).json.error, "mfa_required");
  });
  await check("unknown and prototype operations are 404", async () => {
    for (const op of ["exec", "toString", "__proto__", "constructor"]) {
      assert.equal((await read(op)).status, 404, op);
      assert.equal((await act(op, {})).status, 404, op);
    }
  });
  await check("actions enforce origin, confirmation and fresh TOTP", async () => {
    assert.equal((await act("settings.save", {}, { origin: "https://evil.invalid" })).json.error, "bad_origin");
    assert.equal((await act("settings.save", {}, { body: { args: {} } })).json.error, "confirmation_required");
    assert.equal((await act("settings.save", { key: "ai", value: {} }, { totpAgeSeconds: 3600 })).json.error, "mfa_stale");
    assert.equal((await act("settings.save", { key: "ai", value: {} }, { who: "staff" })).status, 403);
  });
  await check("developer status: Super Admin only, booleans only, pending migrations visible", async () => {
    const path = "/api/admin/developer/status";
    assert.equal((await call(path, {})).status, 401);
    assert.equal((await call(path, { who: "staff" })).status, 403);
    assert.equal((await call(path, { who: "super", aal: "aal1" })).status, 403);
    const res = await call(path, { who: "super" });
    assert.equal(res.status, 200);
    const text = JSON.stringify(res.json);
    for (const secret of ["synthetic-service", SECRET]) assert.ok(!text.includes(secret), "value leaked");
    assert.ok(res.json.data.environment.some((e) => e.name === "LINE_MESSAGING_CHANNEL_SECRET" && e.configured));
    const state = Object.fromEntries(res.json.data.migrations.map((m) => [m.file, m.state]));
    assert.equal(state["round50_integration_studio.sql"], "applied");
    assert.equal(state["round51_learning_facilities.sql"], "missing");
  });
  await check("webhook self-test accepts a valid and rejects a forged signature", async () => {
    assert.deepEqual((await act("webhook.test", {})).json.data, { acceptsValid: true, rejectsForged: true });
  });
  await check("settings are validated, saved and audited", async () => {
    assert.equal((await act("settings.save", { key: "ai", value: { primaryModel: "../x" } })).status, 400);
    assert.equal((await act("settings.save", { key: "ai", value: { freeOnly: true } })).status, 200);
    const p = (await read("providers")).json.data;
    assert.equal(p.settings.freeOnly, true);
    assert.deepEqual(p.decision, { allowed: false, reason: "free_only" });
    assert.equal((await read("history")).json.data.items[0].action, "settings.save");
  });
  await check("vault never returns or stores the plaintext key", async () => {
    const secret = "SYNTHETIC_key_value_0123456789ABCD";
    const added = await act("credential.add", { label: "synthetic", secret });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    const listed = JSON.stringify((await read("credentials")).json);
    assert.ok(!listed.includes(secret) && !listed.includes("ciphertext") && listed.includes("ABCD"));
    assert.ok(!JSON.stringify(backend.db).includes(secret));
    const id = added.json.data.id;
    assert.equal((await act("credential.status", { id, status: "active" })).status, 200);
    assert.equal((await read("overview")).json.data.ai.keySource, "vault");
    assert.equal((await act("credential.delete", { id })).json.error, "in_use");
    assert.equal((await act("credential.status", { id, status: "disabled" })).status, 200);
    assert.equal((await act("credential.delete", { id })).status, 200);
  });
  await check("prompt versions: save, activate, return to built-in", async () => {
    assert.equal((await act("prompt.save", { instructions: "short" })).status, 400);
    assert.equal((await act("prompt.save", { instructions: "- กติกาสังเคราะห์สำหรับทดสอบเท่านั้น ยาวพอ", note: "t" })).json.data.version, 1);
    const id = (await read("prompts")).json.data.items[0].id;
    assert.equal((await act("prompt.activate", { id })).status, 200);
    assert.equal((await read("prompts")).json.data.items[0].status, "active");
    assert.equal((await act("prompt.activate", { id: null })).status, 200);
    assert.equal((await read("prompts")).json.data.items[0].status, "archived");
  });
  await check("prompt test respects policy and publishes nothing", async () => {
    const r = await act("prompt.test", { title: "สมมติ", content: "ข้อความสมมติ" });
    assert.equal(r.json.data.source, "fallback");
    assert.equal(r.json.data.fallbackReason, "ai_policy_free_only");
    assert.equal(backend.db.news.length, 0);
  });
  await check("stuck draft claim: refused when the article exists, released otherwise", async () => {
    const draft = backend.db.line_news_drafts[0];
    assert.equal((await read("line")).json.data.drafts[0].stuck, true);
    backend.db.news.push({ id: "n1", title: draft.parsed_title, created_at: new Date().toISOString() });
    assert.equal((await act("line.release_claim", { id: draft.id })).json.error, "already_created");
    backend.db.news.length = 0;
    assert.equal((await act("line.release_claim", { id: draft.id })).status, 200);
    assert.equal(draft.confirmed_at, null);
  });
  await check("webhook list masks LINE user ids", async () => {
    const body = JSON.stringify((await read("webhooks")).json);
    assert.ok(!body.includes("Usynthetic000000abc") && body.includes("Usy…abc"));
  });
  await check("LINE webhook still rejects bad signatures and accepts good ones", async () => {
    const raw = JSON.stringify({ events: [] });
    const post = (signature) => fetch(APP + "/api/line/webhook", { method: "POST", headers: { "x-line-signature": signature }, body: raw });
    assert.equal((await post("AAAA")).status, 401);
    assert.equal((await post(createHmac("sha256", SECRET).update(raw).digest("base64"))).status, 200);
  });
  await check("infrastructure API still enforces roles and reports an unavailable broker honestly", async () => {
    const path = "/api/admin/infrastructure/overview";
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, { who: "staff" })).status, 403);
    const r = await call(path, { who: "super" });
    assert.equal(r.status, 503);
    assert.equal(r.json.error, "broker_unavailable");
  });
});

await withApp(true, async () => {
  await check("notification API: roles, allowlist, and honest 'not installed'", async () => {
    const path = "/api/admin/notifications/status";
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, { who: "staff" })).status, 403);
    assert.equal((await call("/api/admin/notifications/exec", { who: "super" })).status, 404);
    assert.equal((await call(path, { who: "super" })).json.error, "not_installed");
    const stale = await call("/api/admin/notifications/recipient.remove", { who: "super", totpAgeSeconds: 3600, body: { args: {}, confirmed: true } });
    assert.equal(stale.json.error, "mfa_stale");
  });
});

await withApp(false, async () => {
  await check("without the migration: reads degrade, writes are refused, nothing is faked", async () => {
    const o = (await read("overview")).json.data;
    assert.equal(o.schema, "not_installed");
    assert.equal(o.last24h.requestsAvailable, false);
    for (const op of ["providers", "credentials", "prompts", "usage", "history"]) assert.equal((await read(op)).status, 200, op);
    const w = await act("settings.save", { key: "ai", value: {} });
    assert.equal(w.status, 409, JSON.stringify(w.json));
    assert.equal(w.json.error, "not_installed");
  });
});


// Required Enrollment switched back on by the host operator: everyone must verify, nobody is redirected in a loop.
await withApp(true, async () => {
  await check("Required Enrollment: an account without MFA is refused until it enrolls; a verified one still works", async () => {
    assert.equal((await (await fetch(APP + "/api/auth/mfa-policy")).json()).policy, "required");
    const refused = await read("overview", { who: "fresh", aal: "aal1" });
    assert.equal(refused.status, 403);
    assert.equal(refused.json.error, "mfa_required");
    assert.equal((await read("overview", { who: "super" })).status, 200);
    assert.equal((await read("overview", { who: "staff", aal: "aal1" })).status, 403);
    assert.equal((await read("overview", {})).status, 401);
  });
}, { MFA_ENROLLMENT_POLICY: "required" });

for (const [ok, name] of results) console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
