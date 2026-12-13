// Synthetic, in-memory stand-in for the parts of Supabase (Auth + PostgREST) that the admin
// workspaces use. Loopback only, no real data. For tests: never point production at this.
import http from "node:http";
import { randomUUID } from "node:crypto";

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export const USERS = {
  super: { id: "00000000-0000-4000-8000-000000000001", email: "super@synthetic.invalid", role: "super_admin" },
  // A Super Admin who has not enabled MFA (no TOTP factor): may look, may not change anything.
  fresh: { id: "00000000-0000-4000-8000-000000000003", email: "fresh@synthetic.invalid", role: "super_admin", enrolled: false },
  staff: { id: "00000000-0000-4000-8000-000000000002", email: "staff@synthetic.invalid", role: "website_admin" },
};

export function token(who, { aal = "aal2", totpAgeSeconds = 10 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const u = USERS[who];
  const amr = [{ method: "password", timestamp: now }, ...(aal === "aal2" ? [{ method: "totp", timestamp: now - totpAgeSeconds }] : [])];
  return `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: u.id, email: u.email, aal, amr, exp: now + 3600, role: "authenticated", session_id: randomUUID() })}.c3ludGhldGlj`;
}

export const userObject = (u) => ({
  id: u.id, email: u.email, aud: "authenticated", role: "authenticated", app_metadata: { role: u.role }, user_metadata: {},
  created_at: new Date().toISOString(), factors: u.enrolled === false ? [] : [{ id: randomUUID(), factor_type: "totp", status: "verified", friendly_name: "synthetic", created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
});

function tables(installed) {
  const now = new Date().toISOString();
  const base = {
    profiles: Object.values(USERS).map((u) => ({ id: u.id, email: u.email, full_name: `ผู้ใช้สังเคราะห์ (${u.role})`, role: u.role, is_active: true, status: "active", created_at: now })),
    user_permission_overrides: [],
    infrastructure_permission_grants: [],
    infrastructure_access_audit: [],
    news: [],
    line_webhook_events: [{ id: randomUUID(), line_user_id: "Usynthetic000000abc", event_type: "message", message_type: "text", created_at: now }],
    line_news_drafts: [{ id: "10000000-0000-4000-8000-000000000001", user_id: USERS.staff.id, status: "previewed", parsed_title: "ข่าวสมมติค้างเผยแพร่", confirmed_at: new Date(Date.now() - 3600_000).toISOString(), published_news_id: null, created_at: now, expires_at: now, ai_output_json: { source: "fallback", fallbackReason: "missing_api_key" } }],
    user_line_connections: [{ user_id: USERS.staff.id, line_display_name: "LINE สมมติ", linked_at: now, revoked_at: null }],
  };
  return installed ? { ...base, integration_settings: [], ai_prompt_versions: [], integration_credentials: [], integration_audit_log: [], ai_request_logs: [], integration_jobs: [] } : base;
}

function matches(row, params) {
  for (const [key, raw] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(key)) continue;
    const [op, ...rest] = raw.split(".");
    const want = rest.join(".");
    const have = row[key];
    if (op === "eq" && String(have) !== want) return false;
    if (op === "gte" && !(String(have) >= want)) return false;
    if (op === "neq" && String(have) === want) return false;
    if (op === "is" && want === "null" && have != null) return false;
    if (op === "in" && !want.slice(1, -1).split(",").map((x) => x.replace(/^"|"$/g, "")).includes(String(have))) return false;
  }
  return true;
}

// lenientReads: unknown tables read as empty (used to render public pages for timing).
export function startFakeBackend({ port = 0, installed = true, lenientReads = false } = {}) {
  const db = tables(installed);
  let sequence = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const cors = { "Access-Control-Allow-Origin": req.headers.origin ?? "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Allow-Credentials": "true" };
    const send = (status, body, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...cors, ...headers }); res.end(body === undefined ? "" : JSON.stringify(body)); };
    if (req.method === "OPTIONS") return send(204);
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : undefined;

    if (url.pathname.startsWith("/auth/v1/")) {
      const bearer = (req.headers.authorization ?? "").replace(/^Bearer /i, "");
      let claims = null;
      try { claims = JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()); } catch { /* not a session */ }
      const user = Object.values(USERS).find((u) => u.id === claims?.sub);
      if (url.pathname === "/auth/v1/user") return user ? send(200, userObject(user)) : send(401, { message: "invalid token" });
      return send(404, { message: "not simulated" });
    }

    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) {
      if (rpc[1] !== "activate_ai_prompt_version") return send(404, { code: "PGRST202", message: "no function" });
      for (const row of db.ai_prompt_versions) if (row.status === "active") row.status = "archived";
      const target = db.ai_prompt_versions.find((r) => r.id === body.p_id);
      if (!target) return send(400, { code: "P0001", message: "prompt_version_not_found" });
      target.status = "active";
      return send(204);
    }
    const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];
    if (!table) return send(404, { message: "not simulated" });
    if (!db[table] && lenientReads && req.method === "GET") db[table] = [];
    if (!db[table]) return send(404, { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` });

    const rows = db[table].filter((r) => matches(r, url.searchParams));
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    const columns = url.searchParams.get("select");
    const project = (row) => (!columns || columns === "*" ? row : Object.fromEntries(columns.split(",").map((c) => [c, row[c] ?? null])));
    const reply = (full, status = 200) => {
      const list = full.map(project);
      const headers = { "Content-Range": `0-${Math.max(0, list.length - 1)}/${list.length}`, "Access-Control-Expose-Headers": "Content-Range" };
      if (req.method === "HEAD") return send(status, undefined, headers);
      if (single) return list.length === 1 ? send(status, list[0], headers) : send(406, { code: "PGRST116", details: `The result contains ${list.length} rows`, message: "JSON object requested, multiple (or no) rows returned" });
      return send(status, list, headers);
    };
    if (req.method === "GET" || req.method === "HEAD") {
      const [column, direction] = (url.searchParams.get("order") ?? "").split(".");
      const sorted = column ? [...rows].sort((a, b) => (a[column] > b[column] ? 1 : -1) * (direction === "desc" ? -1 : 1)) : rows;
      return reply(sorted.slice(0, Number(url.searchParams.get("limit") ?? sorted.length)));
    }
    if (req.method === "POST") {
      const merge = (req.headers.prefer ?? "").includes("merge-duplicates");
      const added = (Array.isArray(body) ? body : [body]).map((item) => {
        const existing = merge && db[table].find((r) => r.key === item.key);
        if (existing) return Object.assign(existing, item);
        const row = { id: table === "integration_audit_log" ? ++sequence : randomUUID(), created_at: new Date().toISOString(), status: table === "ai_prompt_versions" ? "draft" : "standby", ...item };
        db[table].push(row);
        return row;
      });
      return (req.headers.prefer ?? "").includes("return=representation") ? reply(added, 201) : send(201);
    }
    if (req.method === "PATCH") { rows.forEach((r) => Object.assign(r, body)); return (req.headers.prefer ?? "").includes("return=representation") ? reply(rows) : send(204); }
    if (req.method === "DELETE") { db[table] = db[table].filter((r) => !rows.includes(r)); return send(204); }
    return send(405, { message: "method" });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, db, url: `http://127.0.0.1:${server.address().port}` })));
}
