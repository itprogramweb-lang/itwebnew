// Black-box test of the management gateway authorization route (nginx auth_request) against a
// production build and the synthetic backend. Build first, as for admin-api.mjs.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startFakeBackend, token, USERS, userObject } from "./fake-backend.mjs";

const APP = "http://127.0.0.1:18998";
const KEY = "synthetic-gateway-key";
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); }
};

const cookie = (who, options) => `sb-127-auth-token=base64-${Buffer.from(JSON.stringify({
  access_token: token(who, options), refresh_token: "synthetic", token_type: "bearer",
  expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: userObject(USERS[who]),
})).toString("base64url")}`;

const ask = async ({ who, key = KEY, service = "studio", source = "127.0.0.1", ...options } = {}) => (await fetch(`${APP}/api/internal/management/authorize`, {
  redirect: "manual",
  headers: {
    "x-itweb-management-gateway-key": key, "x-itweb-management-service": service,
    "x-itweb-management-source": source, "x-request-id": randomUUID(), ...(who ? { cookie: cookie(who, options) } : {}),
  },
})).status;

async function withApp(extraEnv, run) {
  const backend = await startFakeBackend({ port: 18999 });
  const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", "18998"], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: backend.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service",
      NEXT_PUBLIC_SITE_URL: "https://synthetic.invalid", SITE_URL: "https://synthetic.invalid", ...extraEnv,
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

await withApp({}, async () => {
  await check("without a configured gateway key the route does not exist", async () => {
    assert.equal(await ask({ who: "super" }), 404);
    assert.equal(await ask({ who: "super", key: "" }), 404);
  });
});

await withApp({ ITWEB_MANAGEMENT_GATEWAY_KEY: KEY, ITWEB_MANAGEMENT_ALLOW_LOOPBACK_TUNNEL: "true" }, async (backend) => {
  const grant = (who, permission) => backend.db.infrastructure_permission_grants.push({ id: randomUUID(), user_id: USERS[who].id, permission });
  await check("forged key, unknown service and foreign source are refused", async () => {
    assert.equal(await ask({ who: "super", key: "wrong" }), 404);
    assert.equal(await ask({ who: "super", service: "shell" }), 404);
    assert.equal(await ask({ who: "super", source: "198.51.100.7" }), 403);
  });
  await check("no session is refused", async () => assert.equal(await ask(), 401));
  await check("Super Admin without a permission grant is refused", async () => assert.equal(await ask({ who: "super" }), 403));
  await check("a grant opens only its own service, and only with a recent TOTP", async () => {
    grant("super", "infrastructure.studio.access");
    assert.equal(await ask({ who: "super" }), 204);
    assert.equal(await ask({ who: "super", service: "cockpit" }), 403);
    assert.equal(await ask({ who: "super", aal: "aal1" }), 403);
    assert.equal(await ask({ who: "super", totpAgeSeconds: 16 * 60 }), 403);
    assert.equal(await ask({ who: "staff" }), 403);
  });
  await check("a suspended account is refused even with a grant", async () => {
    backend.db.profiles.find((p) => p.id === USERS.super.id).status = "suspended";
    assert.equal(await ask({ who: "super" }), 401);
    backend.db.profiles.find((p) => p.id === USERS.super.id).status = "active";
  });
  await check("decisions are audited, and nothing is allowed when the audit cannot be written", async () => {
    assert.ok(backend.db.infrastructure_access_audit.some((r) => r.result === "allow"));
    assert.ok(backend.db.infrastructure_access_audit.some((r) => r.reason === "missing_permission"));
    delete backend.db.infrastructure_access_audit;
    assert.equal(await ask({ who: "super" }), 503);
  });
});

for (const [ok, name] of results) console.log(ok ? "ok  " : "FAIL", name);
console.log(`${results.filter(([ok]) => ok).length}/${results.length}`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
