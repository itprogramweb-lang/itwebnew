// Development stand-in for Supabase: Auth, a PostgREST subset and Storage on an embedded
// PostgreSQL built from this repository's migrations, so Row Level Security is the real thing.
// Loopback only, synthetic data only, nothing persisted. Not a Supabase replacement:
// no embedded relations, no realtime, passwords are fixed and every login is already MFA-verified.
import http from "node:http";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, unlinkSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { applyAll, openEmbedded } from "../db/migrate.mjs";

export const PASSWORD = "synthetic-password";
export const ROLES = ["super_admin", "website_admin", "teacher", "staff", "student"];
const MAX_BODY = 10 * 1024 * 1024;
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

class Fail extends Error {
  constructor(status, body) { super(body.message); this.status = status; this.body = body; }
}
const bad = (message, code = "PGRST100", status = 400) => new Fail(status, { code, message });

const b64u = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (claims, secret) => {
  const head = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u(claims)}`;
  return `${head}.${createHmac("sha256", secret).update(head).digest("base64url")}`;
};
const verify = (jwt, secret) => {
  const [h, p, s] = String(jwt ?? "").split(".");
  if (!s) return null;
  const expected = createHmac("sha256", secret).update(`${h}.${p}`).digest();
  const given = Buffer.from(s, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  return claims.exp && claims.exp < Date.now() / 1000 ? null : claims;
};

// ---------- PostgREST subset ----------
const ident = (name, columns) => {
  if (!IDENT.test(name) || (columns && !columns.has(name))) throw bad(`column ${name} does not exist`, "42703");
  return `"${name}"`;
};
const unquote = (v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v);
const splitList = (text) => (text.match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map(unquote);
const COMPARE = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike" };

function condition(column, expression, columns, params) {
  const dot = expression.indexOf(".");
  let op = expression.slice(0, dot), value = expression.slice(dot + 1);
  if (op === "not") return `not (${condition(column, value, columns, params)})`;
  const col = `t.${ident(column, columns)}`;
  const bind = (v) => `$${params.push(v)}`;
  if (op in COMPARE) return `${col} ${COMPARE[op]} ${bind(op.endsWith("like") ? value.replaceAll("*", "%") : value)}`;
  if (op === "is" && ["null", "true", "false"].includes(value)) return `${col} is ${value}`;
  if (op === "in") {
    const items = splitList(value.slice(1, -1));
    return items.length ? `${col} in (${items.map(bind).join(",")})` : "false";
  }
  if (op === "cs") {
    if (value.startsWith("{") && !value.includes(":")) return `${col} @> ${bind(value)}`;
    return `${col}::jsonb @> ${bind(value)}::jsonb`;
  }
  throw bad(`filter ${op} is not simulated`);
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function where(search, columns, params) {
  const parts = [];
  for (const [key, value] of search) {
    if (RESERVED.has(key)) continue;
    if (key === "or" || key === "and") {
      const items = value.slice(1, -1).match(/(?:\([^)]*\)|\{[^}]*\}|"[^"]*"|[^,])+/g) ?? [];
      parts.push(`(${items.map((item) => {
        const dot = item.indexOf(".");
        return condition(item.slice(0, dot), item.slice(dot + 1), columns, params);
      }).join(key === "or" ? " or " : " and ")})`);
    } else parts.push(condition(key, value, columns, params));
  }
  return parts.length ? ` where ${parts.join(" and ")}` : "";
}

function selection(search, columns) {
  const raw = (search.get("select") ?? "*").replace(/\s/g, "");
  if (raw.includes("(")) throw bad("embedded relations are not simulated");
  return raw.split(",").map((c) => (c === "*" ? "t.*" : `t.${ident(c, columns)}`)).join(",");
}

function ordering(search, columns) {
  const raw = search.get("order");
  if (!raw) return "";
  return ` order by ${raw.split(",").map((item) => {
    const [c, ...flags] = item.split(".");
    return `t.${ident(c, columns)}${flags.includes("desc") ? " desc" : " asc"}${flags.includes("nullsfirst") ? " nulls first" : flags.includes("nullslast") ? " nulls last" : ""}`;
  }).join(", ")}`;
}

const count = (n) => {
  if (n === null) return null;
  if (!/^\d{1,6}$/.test(n)) throw bad("limit/offset must be a number");
  return Number(n);
};

async function rest(db, claims, req, url, body) {
  const prefer = req.headers.prefer ?? "";
  const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_][a-z0-9_]*)$/);
  const table = url.pathname.match(/^\/rest\/v1\/([a-z_][a-z0-9_]*)$/)?.[1];
  if (!rpc && !table) throw bad("not simulated", "PGRST100", 404);

  return db.transaction(async (tx) => {
    let columns, primaryKey;
    if (table) {
      const info = await tx.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table]);
      if (!info.rows.length) throw bad(`Could not find the table 'public.${table}' in the schema cache`, "PGRST205", 404);
      columns = new Set(info.rows.map((r) => r.column_name));
      const pk = await tx.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = ('public.' || quote_ident($1))::regclass and i.indisprimary`, [table]);
      primaryKey = pk.rows.map((r) => r.attname);
    }
    // From here on, run as the caller so that grants and RLS apply.
    const role = ["anon", "authenticated", "service_role"].includes(claims.role) ? claims.role : "anon";
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await tx.exec(`set local role ${role}`);

    if (rpc) {
      const params = [];
      const args = Object.entries(body ?? {}).map(([k, v]) => `${ident(k)} => $${params.push(v)}`);
      const out = await tx.query(`select to_json(public.${ident(rpc[1])}(${args.join(", ")})) as r`, params);
      return { status: 200, data: out.rows[0]?.r ?? null };
    }

    const target = `public.${ident(table)} as t`;
    const params = [];
    let rows, total = null, status = 200;
    const wrap = async (inner) => (await tx.query(`with q as (${inner}) select coalesce(json_agg(q), '[]'::json) as rows from q`, params)).rows[0].rows;

    if (req.method === "GET" || req.method === "HEAD") {
      const filter = where(url.searchParams, columns, params);
      if (prefer.includes("count=")) total = (await tx.query(`select count(*)::int as n from ${target}${filter}`, params)).rows[0].n;
      const limit = count(url.searchParams.get("limit")), offset = count(url.searchParams.get("offset"));
      rows = await wrap(`select ${selection(url.searchParams, columns)} from ${target}${filter}${ordering(url.searchParams, columns)}${limit === null ? "" : ` limit ${limit}`}${offset ? ` offset ${offset}` : ""}`);
    } else {
      const returning = prefer.includes("return=representation") ? ` returning ${selection(url.searchParams, columns)}` : "";
      let statement;
      if (req.method === "POST") {
        const items = Array.isArray(body) ? body : [body];
        const keys = [...new Set(items.flatMap((i) => Object.keys(i)))];
        const list = keys.map((k) => ident(k, columns)).join(", ");
        params.push(JSON.stringify(items));
        statement = `insert into ${target} (${list}) select ${list} from json_populate_recordset(null::public.${ident(table)}, $1::json)`;
        if (prefer.includes("resolution=")) {
          const conflict = (url.searchParams.get("on_conflict") ?? primaryKey.join(",")).split(",").map((c) => ident(c, columns));
          const updates = keys.filter((k) => !conflict.includes(`"${k}"`)).map((k) => `"${k}" = excluded."${k}"`);
          statement += ` on conflict (${conflict.join(", ")}) ${prefer.includes("ignore-duplicates") || !updates.length ? "do nothing" : `do update set ${updates.join(", ")}`}`;
        }
        status = 201;
      } else if (req.method === "PATCH") {
        const keys = Object.keys(body ?? {});
        if (!keys.length) return { status: 204 };
        params.push(JSON.stringify(body));
        const set = keys.map((k) => `${ident(k, columns)} = r."${k}"`).join(", ");
        statement = `update ${target} set ${set} from json_populate_record(null::public.${ident(table)}, $1::json) as r${where(url.searchParams, columns, params)}`;
      } else if (req.method === "DELETE") {
        const filter = where(url.searchParams, columns, params);
        if (!filter) throw bad("delete requires a filter", "21000");
        statement = `delete from ${target}${filter}`;
      } else throw bad("method", "PGRST105", 405);

      if (!returning) { await tx.query(statement, params); return { status: status === 201 ? 201 : 204 }; }
      rows = await wrap(statement + returning);
    }

    const headers = { "Content-Range": `${rows.length ? `0-${rows.length - 1}` : "*"}/${total ?? "*"}` };
    if (single) {
      if (rows.length !== 1) throw new Fail(406, { code: "PGRST116", details: `The result contains ${rows.length} rows`, message: "JSON object requested, multiple (or no) rows returned" });
      return { status, data: rows[0], headers };
    }
    return { status, data: rows, headers };
  });
}

// ---------- Storage ----------
function objectPath(root, parts) {
  const full = resolve(root, ...parts.map((p) => decodeURIComponent(p)));
  if (!full.startsWith(root + sep)) throw bad("invalid path", "InvalidKey");
  return full;
}

async function storage(root, claims, req, url, raw) {
  const publicGet = url.pathname.match(/^\/storage\/v1\/object\/public\/(.+)$/);
  if (publicGet && (req.method === "GET" || req.method === "HEAD")) {
    try {
      const file = objectPath(root, publicGet[1].split("/"));
      return { status: 200, raw: readFileSync(file), type: readFileSync(`${file}.type`, "utf8") };
    } catch (error) {
      if (error instanceof Fail) throw error;
      throw new Fail(404, { message: "Object not found" });
    }
  }
  if (!["authenticated", "service_role"].includes(claims.role)) throw new Fail(403, { message: "not allowed" });
  const list = url.pathname.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
  if (list && req.method === "POST") {
    const dir = objectPath(root, [list[1], ...String(JSON.parse(raw.toString() || "{}").prefix ?? "").split("/").filter(Boolean)]);
    let names = [];
    try { names = readdirSync(dir).filter((n) => !n.endsWith(".type")); } catch { /* empty */ }
    return { status: 200, data: names.map((name) => ({ name, metadata: { size: statSync(join(dir, name)).size } })) };
  }
  const object = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)(?:\/(.+))?$/);
  if (!object) throw new Fail(404, { message: "not simulated" });
  const [, bucket, key] = object;
  if (req.method === "DELETE") {
    const keys = key ? [key] : (JSON.parse(raw.toString() || "{}").prefixes ?? []);
    for (const k of keys) {
      const file = objectPath(root, [bucket, ...String(k).split("/")]);
      for (const path of [file, `${file}.type`]) { try { unlinkSync(path); } catch { /* already gone */ } }
    }
    return { status: 200, data: keys.map((name) => ({ name })) };
  }
  if (key && (req.method === "POST" || req.method === "PUT")) {
    let content = raw, type = req.headers["content-type"] ?? "application/octet-stream";
    if (type.startsWith("multipart/form-data")) {
      const form = await new Response(raw, { headers: { "content-type": type } }).formData();
      const part = [...form.values()].find((v) => typeof v !== "string");
      if (!part) throw bad("no file", "InvalidRequest");
      content = Buffer.from(await part.arrayBuffer());
      type = part.type || "application/octet-stream";
    }
    const file = objectPath(root, [bucket, ...key.split("/")]);
    mkdirSync(dirname(file), { recursive: true });
    try { writeFileSync(file, content, { flag: req.method === "PUT" || req.headers["x-upsert"] === "true" ? "w" : "wx" }); }
    catch { throw new Fail(409, { statusCode: "409", error: "Duplicate", message: "The resource already exists" }); }
    writeFileSync(`${file}.type`, type);
    return { status: 200, data: { Key: `${bucket}/${key}`, Id: randomUUID() } };
  }
  throw new Fail(404, { message: "not simulated" });
}

// ---------- server ----------
export async function startSynthetic({ port = 0, seeds = true, anonAlias } = {}) {
  const secret = randomBytes(32).toString("hex");
  const db = await openEmbedded();
  await applyAll((s) => db.exec(s), { seeds });
  const users = new Map();
  for (const [i, role] of ROLES.entries()) {
    const user = { id: `00000000-0000-4000-8000-00000000000${i + 1}`, email: `${role}@synthetic.invalid`, role };
    users.set(user.id, user);
    await db.query("insert into auth.users (id, email) values ($1, $2)", [user.id, user.email]);
    await db.query(`insert into profiles (id, email, full_name, role) values ($1, $2, $3, $4)
      on conflict (id) do update set role = excluded.role, full_name = excluded.full_name`, [user.id, user.email, `ผู้ใช้สังเคราะห์ (${role})`, role]);
  }
  const files = mkdtempSync(join(tmpdir(), "itweb-synthetic-storage-"));
  const year = Math.floor(Date.now() / 1000) + 365 * 86400;
  const anonKey = sign({ role: "anon", exp: year }, secret);
  const serviceKey = sign({ role: "service_role", exp: year }, secret);

  const userObject = (u) => ({
    id: u.id, email: u.email, aud: "authenticated", role: "authenticated", app_metadata: { role: u.role }, user_metadata: {},
    created_at: new Date().toISOString(),
    factors: [{ id: u.id, factor_type: "totp", status: "verified", friendly_name: "synthetic" }],
  });
  const session = (u) => {
    const now = Math.floor(Date.now() / 1000);
    const access_token = sign({ sub: u.id, email: u.email, role: "authenticated", aal: "aal2", session_id: randomUUID(),
      amr: [{ method: "password", timestamp: now }, { method: "totp", timestamp: now }], exp: now + 3600 }, secret);
    return { access_token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: sign({ refresh: u.id, exp: now + 86400 }, secret), user: userObject(u) };
  };

  function auth(claims, req, url, body) {
    if (url.pathname === "/auth/v1/token" && req.method === "POST") {
      const grant = url.searchParams.get("grant_type");
      const user = grant === "password" ? [...users.values()].find((u) => u.email === body?.email && body?.password === PASSWORD)
        : grant === "refresh_token" ? users.get(verify(body?.refresh_token, secret)?.refresh) : null;
      if (!user) throw new Fail(400, { error: "invalid_grant", error_description: "Invalid login credentials", msg: "Invalid login credentials" });
      return { status: 200, data: session(user) };
    }
    const user = users.get(claims.sub);
    if (url.pathname === "/auth/v1/user") {
      if (!user) throw new Fail(401, { message: "invalid token" });
      return { status: 200, data: userObject(user) };
    }
    if (url.pathname === "/auth/v1/logout") return { status: 204 };
    if (url.pathname === "/auth/v1/admin/users" && claims.role === "service_role" && req.method === "GET") {
      return { status: 200, data: { users: [...users.values()].map(userObject), aud: "authenticated" } };
    }
    throw new Fail(404, { message: "not simulated" });
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const headers = origin && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
      ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,HEAD", "Access-Control-Allow-Credentials": "true", "Access-Control-Expose-Headers": "Content-Range" } : {};
    const send = ({ status, data, raw, type, headers: extra }) => {
      res.writeHead(status, { ...headers, ...extra, "Content-Type": type ?? "application/json", "X-Content-Type-Options": "nosniff" });
      res.end(raw ?? (data === undefined || req.method === "HEAD" ? "" : JSON.stringify(data)));
    };
    try {
      if (req.method === "OPTIONS") return send({ status: 204 });
      const url = new URL(req.url, "http://127.0.0.1");
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > MAX_BODY) throw new Fail(413, { message: "too large" });
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks);
      const bearer = (req.headers.authorization ?? "").replace(/^Bearer /i, "") || req.headers.apikey;
      // A production build inlines its anon key; tests may name that literal so server rendering is accepted.
      const claims = anonAlias && bearer === anonAlias ? { role: "anon" } : verify(bearer, secret);
      if (url.pathname.startsWith("/storage/v1/object/public/")) return send(await storage(files, {}, req, url, raw));
      if (!claims) throw new Fail(401, { message: "invalid or expired token" });
      if (url.pathname.startsWith("/storage/v1/")) return send(await storage(files, claims, req, url, raw));
      const body = raw.length ? JSON.parse(raw.toString()) : undefined;
      if (url.pathname.startsWith("/auth/v1/")) return send(auth(claims, req, url, body));
      return send(await rest(db, claims, req, url, body));
    } catch (error) {
      if (error instanceof Fail) return send({ status: error.status, data: error.body });
      if (error instanceof SyntaxError) return send({ status: 400, data: { message: "invalid JSON" } });
      const status = error.code === "23505" ? 409 : error.code === "42501" ? 403 : 400;
      return send({ status, data: { code: error.code, message: error.message } });
    }
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`, anonKey, serviceKey, db,
    async close() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      await db.close();
      rmSync(files, { recursive: true, force: true });
    },
  };
}
