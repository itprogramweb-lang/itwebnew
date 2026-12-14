// Connection settings for LINE Login, LINE Messaging, Brevo and SMTP. Pure validation (unit-tested with node --test).
// Secrets are write-only: the browser sends a new value or nothing; a stored secret is never returned.

export type ConnectionId = "line_login" | "line_messaging" | "brevo" | "smtp";
export type FieldSpec = { key: string; label: string; secret?: boolean; required?: boolean; kind: "text" | "number" | "select" | "email" | "url"; options?: string[]; hint?: string };
export type ConnectionSpec = { id: ConnectionId; title: string; env: Record<string, string>; fields: FieldSpec[]; note: string };

export const CONNECTIONS: Record<ConnectionId, ConnectionSpec> = {
  line_login: {
    id: "line_login", title: "LINE Login (ผูกบัญชี LINE กับผู้ใช้เดิม)",
    env: { channel_id: "LINE_LOGIN_CHANNEL_ID", channel_secret: "LINE_LOGIN_CHANNEL_SECRET", callback_url: "LINE_LOGIN_CALLBACK_URL" },
    fields: [
      { key: "channel_id", label: "Channel ID", kind: "text", required: true, hint: "ตัวเลขจาก LINE Developers → LINE Login channel" },
      { key: "channel_secret", label: "Channel Secret", kind: "text", secret: true, required: true },
      { key: "callback_url", label: "Callback URL", kind: "url", hint: "เว้นว่าง = ใช้ URL ของเว็บปัจจุบัน" },
    ],
    note: "ใช้ผูกบัญชี LINE กับบัญชีเว็บที่มีอยู่แล้วเท่านั้น ไม่สร้างบัญชีใหม่และไม่แทนการเข้าสู่ระบบด้วยอีเมล",
  },
  line_messaging: {
    id: "line_messaging", title: "LINE Messaging API (บอทสร้างข่าว)",
    env: { channel_secret: "LINE_MESSAGING_CHANNEL_SECRET", channel_access_token: "LINE_MESSAGING_CHANNEL_ACCESS_TOKEN" },
    fields: [
      { key: "channel_secret", label: "Channel Secret", kind: "text", secret: true, required: true, hint: "ใช้ตรวจลายเซ็น webhook" },
      { key: "channel_access_token", label: "Channel Access Token (long-lived)", kind: "text", secret: true, required: true },
    ],
    note: "ทดสอบการเชื่อมต่ออ่านข้อมูลบอทเท่านั้น ไม่ส่งข้อความถึงผู้ใช้",
  },
  brevo: {
    id: "brevo", title: "Brevo (อีเมลแจ้งเตือนจากเว็บ)",
    env: { api_key: "BREVO_API_KEY", sender_email: "BREVO_SENDER_EMAIL", sender_name: "BREVO_SENDER_NAME" },
    fields: [
      { key: "api_key", label: "API Key", kind: "text", secret: true, required: true },
      { key: "sender_email", label: "อีเมลผู้ส่ง", kind: "email", required: true, hint: "ต้องยืนยัน sender ใน Brevo แล้ว" },
      { key: "sender_name", label: "ชื่อผู้ส่ง", kind: "text" },
    ],
    note: "แยกจาก SMTP: ใช้ส่งอีเมลแจ้งเตือนของเว็บ (เช่น ข้อร้องเรียน) ผ่าน Brevo API การทดสอบตรวจบัญชีและ sender โดยไม่ส่งอีเมล",
  },
  smtp: {
    id: "smtp", title: "SMTP (อีเมลรีเซ็ตรหัสผ่านของ Supabase Auth)",
    env: {},
    fields: [
      { key: "host", label: "SMTP Host", kind: "text", required: true },
      { key: "port", label: "Port", kind: "number", required: true, hint: "465 (SSL/TLS) หรือ 587 (STARTTLS)" },
      { key: "encryption", label: "การเข้ารหัส", kind: "select", options: ["starttls", "ssl"], required: true },
      { key: "username", label: "Username", kind: "text", required: true },
      { key: "password", label: "Password", kind: "text", secret: true, required: true },
      { key: "sender_email", label: "อีเมลผู้ส่ง", kind: "email", required: true },
      { key: "sender_name", label: "ชื่อผู้ส่ง", kind: "text" },
    ],
    note: "การบันทึกที่นี่ยังไม่เปลี่ยนการตั้งค่า Supabase Auth: ต้องนำไปใช้กับ container auth ในช่วงบำรุงรักษาที่เจ้าของอนุมัติ (ดูสถานะ Apply ด้านล่าง)",
  },
};

export const CONNECTION_IDS = Object.keys(CONNECTIONS) as ConnectionId[];
export const isConnectionId = (v: unknown): v is ConnectionId => typeof v === "string" && Object.hasOwn(CONNECTIONS, v);

const HOST_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const EMAIL_RE = /^[^\s@<>"']{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,}$/i;
const SECRET_RE = /^[\x21-\x7e]{8,512}$/; // printable ASCII, no spaces or control characters

export type Validated = { ok: true; plain: Record<string, string>; secrets: Record<string, string> } | { ok: false; message: string };

/** `input` holds only the fields being changed; a secret left empty means "keep the stored one". */
export function validateConnection(id: ConnectionId, input: unknown, stored: { plain: Record<string, string>; secretKeys: string[] }, allowedHosts: string[]): Validated {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "รูปแบบข้อมูลไม่ถูกต้อง" };
  const raw = input as Record<string, unknown>;
  const spec = CONNECTIONS[id];
  const known = new Set(spec.fields.map((f) => f.key));
  for (const k of Object.keys(raw)) if (!known.has(k)) return { ok: false, message: `ไม่รู้จักช่อง ${k.slice(0, 40)}` };
  const plain: Record<string, string> = { ...stored.plain };
  const secrets: Record<string, string> = {};
  for (const f of spec.fields) {
    const v = raw[f.key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") return { ok: false, message: `${f.label}: ต้องเป็นข้อความ` };
    const t = v.trim();
    if (f.secret) {
      if (!t) continue; // keep
      if (!SECRET_RE.test(t)) return { ok: false, message: `${f.label}: รูปแบบไม่ถูกต้อง` };
      secrets[f.key] = t;
      continue;
    }
    if (!t) { delete plain[f.key]; continue; }
    if (t.length > 300) return { ok: false, message: `${f.label}: ยาวเกินไป` };
    if (f.kind === "email" && !EMAIL_RE.test(t)) return { ok: false, message: `${f.label}: อีเมลไม่ถูกต้อง` };
    if (f.kind === "number" && !/^\d{1,5}$/.test(t)) return { ok: false, message: `${f.label}: ต้องเป็นตัวเลข` };
    if (f.kind === "select" && !f.options?.includes(t)) return { ok: false, message: `${f.label}: ตัวเลือกไม่ถูกต้อง` };
    if (f.kind === "url") {
      let u: URL;
      try { u = new URL(t); } catch { return { ok: false, message: `${f.label}: URL ไม่ถูกต้อง` }; }
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return { ok: false, message: `${f.label}: ต้องเป็น https และไม่มี query` };
      if (!allowedHosts.includes(u.hostname.toLowerCase())) return { ok: false, message: `${f.label}: โดเมนนี้ไม่อยู่ในรายการที่อนุญาต (${allowedHosts.join(", ")})` };
    }
    plain[f.key] = t;
  }
  if (id === "line_login" && plain.channel_id && !/^\d{6,20}$/.test(plain.channel_id)) return { ok: false, message: "Channel ID ต้องเป็นตัวเลข" };
  if (id === "smtp") {
    if (plain.host && !HOST_RE.test(plain.host)) return { ok: false, message: "SMTP Host ไม่ถูกต้อง" };
    if (plain.port && !(+plain.port >= 1 && +plain.port <= 65535)) return { ok: false, message: "Port ไม่ถูกต้อง" };
    if (plain.port === "25") return { ok: false, message: "ไม่รองรับพอร์ต 25 (ไม่เข้ารหัส) ให้ใช้ 465 หรือ 587" };
  }
  return { ok: true, plain, secrets };
}

/** Which required fields are still missing once stored and new values are combined. */
export function missingFields(id: ConnectionId, plain: Record<string, string>, secretKeys: string[]): string[] {
  return CONNECTIONS[id].fields.filter((f) => f.required && !(f.secret ? secretKeys.includes(f.key) : plain[f.key])).map((f) => f.label);
}

export type ConnectionState = "not_configured" | "incomplete" | "disabled" | "configured_untested" | "test_failed" | "verified";
export const STATE_TH: Record<ConnectionState, string> = {
  not_configured: "ยังไม่ได้เชื่อมต่อ — พร้อมตั้งค่าใหม่", incomplete: "กรอกยังไม่ครบ", disabled: "ปิดใช้งาน",
  configured_untested: "ตั้งค่าแล้ว — ยังไม่ได้ทดสอบ", test_failed: "ทดสอบไม่ผ่าน", verified: "ทดสอบผ่าน (เชื่อมต่อจริงแล้ว)",
};

export function connectionState(c: { exists: boolean; enabled: boolean; missing: string[]; lastTest?: { ok: boolean } | null }): ConnectionState {
  if (!c.exists) return "not_configured";
  if (c.missing.length) return "incomplete";
  if (!c.enabled) return "disabled";
  if (!c.lastTest) return "configured_untested";
  return c.lastTest.ok ? "verified" : "test_failed";
}
