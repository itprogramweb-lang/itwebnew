import "server-only";

// Connection tests that prove credentials without side effects: nothing is sent to users, no email is delivered.
import net from "node:net";
import tls from "node:tls";
import type { ConnectionId } from "./connectionsPolicy";

export type TestResult = { ok: boolean; status: string; detail: string; checks: { name: string; ok: boolean | null; note?: string }[] };

const NETWORK_HINT = "เซิร์ฟเวอร์เว็บออกอินเทอร์เน็ตไม่ได้โดยตรง: ต้องเปิดกลุ่มปลายทางนี้ใน egress proxy ก่อน (งานของเจ้าของ)";

async function getJson(url: string, headers: Record<string, string>, init: RequestInit = {}) {
  try {
    const res = await fetch(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(10_000), cache: "no-store" });
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null, network: false };
  } catch {
    return { status: 0, body: null, network: true };
  }
}

const netFail = (checks: TestResult["checks"]): TestResult => ({ ok: false, status: "network_error", detail: NETWORK_HINT, checks });

async function lineLogin(v: Record<string, string>, callbackUrl: string | null): Promise<TestResult> {
  const checks: TestResult["checks"] = [
    { name: "Channel ID เป็นตัวเลข", ok: /^\d{6,20}$/.test(v.channel_id ?? "") },
    { name: "Callback URL เป็น https", ok: !!callbackUrl && callbackUrl.startsWith("https://"), note: callbackUrl ?? "ไม่มี" },
  ];
  // A token request with a code that cannot exist: LINE answers invalid_grant when the channel id/secret are right and
  // invalid_client when they are wrong. No user, token or session is created.
  const body = new URLSearchParams({ grant_type: "authorization_code", code: "itweb-connection-test", redirect_uri: callbackUrl ?? "https://invalid.invalid/",
    client_id: v.channel_id ?? "", client_secret: v.channel_secret ?? "" });
  const r = await getJson("https://api.line.me/oauth2/v2.1/token", { "content-type": "application/x-www-form-urlencoded" }, { method: "POST", body });
  if (r.network) return netFail(checks);
  const err = String(r.body?.error ?? "");
  const ok = err === "invalid_grant";
  checks.push({ name: "LINE ยอมรับ Channel ID/Secret", ok, note: err || `HTTP ${r.status}` });
  return { ok: ok && checks.every((c) => c.ok !== false), status: ok ? "credentials_ok" : err === "invalid_client" ? "invalid_credentials" : `http_${r.status}`,
    detail: ok ? "LINE ยืนยันว่า Channel ID และ Secret ถูกต้อง (ยังต้องลงทะเบียน Callback URL ใน LINE Developers)" : "LINE ไม่ยอมรับ Channel ID/Secret", checks };
}

async function lineMessaging(v: Record<string, string>): Promise<TestResult> {
  const checks: TestResult["checks"] = [{ name: "Channel Secret รูปแบบ 32 ตัวอักษรฐาน 16", ok: /^[0-9a-f]{32}$/i.test(v.channel_secret ?? "") }];
  const auth = { Authorization: `Bearer ${v.channel_access_token ?? ""}` };
  const info = await getJson("https://api.line.me/v2/bot/info", auth);
  if (info.network) return netFail(checks);
  checks.push({ name: "Access token ใช้ได้ (อ่านข้อมูลบอท)", ok: info.status === 200, note: info.status === 200 ? String(info.body?.displayName ?? "") : `HTTP ${info.status}` });
  const hook = info.status === 200 ? await getJson("https://api.line.me/v2/bot/channel/webhook/endpoint", auth) : null;
  if (hook && !hook.network) checks.push({ name: "Webhook ที่ลงทะเบียนใน LINE", ok: hook.body?.active === true, note: String(hook.body?.endpoint ?? "ไม่ได้ตั้ง") });
  const ok = checks.every((c) => c.ok !== false);
  return { ok, status: info.status === 200 ? (ok ? "ok" : "partial") : info.status === 401 ? "invalid_token" : `http_${info.status}`,
    detail: ok ? "เชื่อมต่อ LINE Messaging API ได้ (ไม่ได้ส่งข้อความใด ๆ)" : "ยังมีรายการที่ไม่ผ่าน ดูรายละเอียด", checks };
}

async function brevo(v: Record<string, string>): Promise<TestResult> {
  const h = { "api-key": v.api_key ?? "", accept: "application/json" };
  const acct = await getJson("https://api.brevo.com/v3/account", h);
  if (acct.network) return netFail([]);
  const checks: TestResult["checks"] = [{ name: "API key ใช้ได้", ok: acct.status === 200, note: `HTTP ${acct.status}` }];
  if (acct.status === 200) {
    const senders = await getJson("https://api.brevo.com/v3/senders", h);
    const list = (senders.body?.senders as { email?: string; active?: boolean }[] | undefined) ?? [];
    const match = list.find((x) => x.email?.toLowerCase() === (v.sender_email ?? "").toLowerCase());
    checks.push({ name: "อีเมลผู้ส่งยืนยันแล้วใน Brevo", ok: senders.network ? null : !!match?.active, note: match ? (match.active ? "active" : "ยังไม่ active") : "ไม่พบใน Brevo" });
  }
  const ok = checks.every((c) => c.ok === true);
  return { ok, status: acct.status === 200 ? (ok ? "ok" : "sender_not_verified") : acct.status === 401 ? "invalid_key" : `http_${acct.status}`,
    detail: ok ? "เชื่อมต่อ Brevo ได้และผู้ส่งยืนยันแล้ว (ไม่ได้ส่งอีเมล)" : "ยังมีรายการที่ไม่ผ่าน ดูรายละเอียด", checks };
}

/** EHLO → (STARTTLS) → AUTH LOGIN → QUIT. Expects 235 on authentication; never issues MAIL FROM. */
export async function smtpProbe(v: Record<string, string>, timeoutMs = 12_000): Promise<TestResult> {
  const port = Number(v.port), implicit = v.encryption === "ssl";
  const checks: TestResult["checks"] = [];
  return new Promise<TestResult>((resolve) => {
    let sock: net.Socket | tls.TLSSocket;
    let buf = "", step = "greet", done = false;
    const finish = (r: TestResult) => { if (done) return; done = true; clearTimeout(timer); try { sock.write("QUIT\r\n"); } catch { /* closed */ } sock.destroy(); resolve(r); };
    const fail = (status: string, detail: string) => finish({ ok: false, status, detail, checks });
    let timer: ReturnType<typeof setTimeout>;
    timer = setTimeout(() => fail(step === "greet" ? "network_error" : "timeout", step === "greet" ? NETWORK_HINT : `หมดเวลาที่ขั้น ${step}`), timeoutMs);
    const send = (line: string) => sock.write(line + "\r\n");
    const onLine = (code: number, last: boolean) => {
      if (!last) return;
      if (step === "greet") { checks.push({ name: "เชื่อมต่อเซิร์ฟเวอร์", ok: code === 220 }); if (code !== 220) return fail("bad_greeting", `ได้ ${code}`); step = "ehlo"; send("EHLO itweb.invalid"); return; }
      if (step === "ehlo") {
        if (code !== 250) return fail("ehlo_failed", `ได้ ${code}`);
        if (!implicit && !(sock instanceof tls.TLSSocket)) { step = "starttls"; send("STARTTLS"); return; }
        step = "auth"; send("AUTH LOGIN"); return;
      }
      if (step === "starttls") {
        checks.push({ name: "STARTTLS", ok: code === 220 });
        if (code !== 220) return fail("starttls_refused", "เซิร์ฟเวอร์ไม่รองรับ STARTTLS");
        const plain = sock as net.Socket;
        plain.removeAllListeners("data");
        sock = tls.connect({ socket: plain, servername: v.host }, () => { checks.push({ name: "ใบรับรอง TLS ถูกต้อง", ok: true }); step = "ehlo"; send("EHLO itweb.invalid"); });
        sock.on("data", onData); sock.on("error", () => fail("tls_error", "TLS ไม่ผ่าน (ใบรับรองหรือโปรโตคอล)"));
        return;
      }
      if (step === "auth") { if (code !== 334) return fail("auth_unsupported", "ไม่รองรับ AUTH LOGIN"); step = "user"; send(Buffer.from(v.username ?? "").toString("base64")); return; }
      if (step === "user") { if (code !== 334) return fail("auth_failed", "ชื่อผู้ใช้ไม่ถูกต้อง"); step = "pass"; send(Buffer.from(v.password ?? "").toString("base64")); return; }
      if (step === "pass") {
        clearTimeout(timer);
        checks.push({ name: "เข้าสู่ระบบ SMTP", ok: code === 235 });
        return code === 235 ? finish({ ok: true, status: "ok", detail: "เข้าสู่ระบบ SMTP ได้ (ไม่ได้ส่งอีเมล)", checks }) : fail("auth_failed", "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
      }
    };
    const onData = (d: Buffer) => {
      buf += d.toString("utf8");
      if (buf.length > 64_000) return fail("protocol_error", "คำตอบยาวผิดปกติ");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1);
        const m = /^(\d{3})([ -])/.exec(line);
        if (m) onLine(Number(m[1]), m[2] === " ");
      }
    };
    try {
      sock = implicit ? tls.connect({ host: v.host, port, servername: v.host }) : net.connect({ host: v.host, port });
    } catch {
      return resolve({ ok: false, status: "network_error", detail: NETWORK_HINT, checks });
    }
    sock.on("data", onData);
    sock.on("error", () => fail(step === "greet" ? "network_error" : "connection_error", step === "greet" ? NETWORK_HINT : "การเชื่อมต่อถูกตัด"));
    sock.on("close", () => { clearTimeout(timer); fail("closed", "เซิร์ฟเวอร์ปิดการเชื่อมต่อ"); });
  });
}

export async function testConnection(id: ConnectionId, v: Record<string, string>, opts: { callbackUrl: string | null }): Promise<TestResult> {
  if (id === "line_login") return lineLogin(v, opts.callbackUrl);
  if (id === "line_messaging") return lineMessaging(v);
  if (id === "brevo") return brevo(v);
  return smtpProbe(v);
}
