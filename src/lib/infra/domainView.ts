// View model of the Domain & HTTPS page. Pure (no React, no fetch): unit-tested with node --test.
// Everything shown as a fact comes from a broker or server read; the documented plan is kept apart and
// labelled as a plan, so a planned domain never looks active.

import type { WizardStep, StepState } from "./domainWizard";

export type Timer = { timer: string; label: string; last: string | null; next: string | null; lastResult: string; active: boolean };
export type Certificate = {
  state?: string; issuer?: string; notBefore?: string; expiresAt?: string; remainingHours?: number;
  ipSan?: boolean; chainTrusted?: boolean; listener?: boolean; renewal?: Timer[]; profile?: string;
};
export type Managed = { domain: string; role: string; status: string; addedAt?: string; addedBy?: string; activatedAt: string | null; tls?: { ok: boolean; expiresAt?: string; remainingHours?: number; error?: string } };
export type Tone = "healthy" | "degraded" | "offline" | "unknown" | "not_configured" | "blocked" | "awaiting_authorization";

// ---------------------------------------------------------------- current website
export function siteHost(site: string | null | undefined): string | null {
  try { return site ? new URL(site).hostname.toLowerCase() : null; } catch { return null; }
}
export const isIPv4 = (h: string | null | undefined) => !!h && /^(\d{1,3})(\.\d{1,3}){3}$/.test(h) && h.split(".").every((n) => Number(n) <= 255);

/** Which server holds the public address, from the broker's own topology edge; null when the broker did not say. */
export function servedBy(edges: { from: string; label: string }[] | undefined): "PRIMARY" | "SECONDARY" | "other" | null {
  const label = edges?.find((e) => e.from === "vip")?.label ?? "";
  if (/ถือ VIP:\s*PRIMARY/.test(label)) return "PRIMARY";
  if (/SECONDARY/.test(label)) return "SECONDARY";
  if (/ไม่ใช่ PRIMARY/.test(label)) return "other";
  return null;
}

export function httpsState(cert: Certificate | undefined): { tone: Tone; label: string; detail: string } {
  if (!cert || cert.state !== "available") return { tone: "unknown", label: "ไม่มีข้อมูล", detail: "ระบบยังอ่านใบรับรองไม่ได้ — ตรวจหน้า HTTPS อีกครั้งหลังรีเฟรช" };
  if (!cert.chainTrusted) return { tone: "offline", label: "ใบรับรองไม่ผ่านการตรวจ", detail: "เบราว์เซอร์อาจเตือนว่าไม่ปลอดภัย — กด “ตรวจ/ต่ออายุทันที” หรือแจ้งผู้ดูแลระบบ" };
  if (!cert.listener) return { tone: "offline", label: "HTTPS ไม่รับการเชื่อมต่อ", detail: "พอร์ต 443 ไม่ทำงาน — ตรวจเว็บเซิร์ฟเวอร์ในหน้าเซิร์ฟเวอร์" };
  if ((cert.remainingHours ?? 0) < 36) return { tone: "degraded", label: "ใกล้หมดอายุ", detail: "ใบรับรองเหลือน้อยกว่า 36 ชั่วโมง — ตรวจการต่ออายุอัตโนมัติ" };
  return { tone: "healthy", label: "ปลอดภัย", detail: "ใบรับรองถูกต้องและเชื่อถือได้" };
}

export function remainingText(hours: number | undefined | null) {
  if (hours === undefined || hours === null || !Number.isFinite(hours)) return "—";
  const h = Math.max(0, Math.floor(hours));
  const d = Math.floor(h / 24);
  return d > 0 ? `${d} วัน ${h % 24} ชม.` : `${h} ชม.`;
}

/** Share of the certificate's lifetime still left, from its own dates; null when the dates are missing. */
export function certLife(cert: Certificate | undefined, now: number): { pct: number; tone: Tone } | null {
  const start = Date.parse(cert?.notBefore ?? "");
  const end = Date.parse(cert?.expiresAt ?? "");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const pct = Math.max(0, Math.min(100, ((end - now) / (end - start)) * 100));
  const hoursLeft = (end - now) / 3600_000;
  return { pct, tone: hoursLeft < 36 ? "offline" : pct < 35 ? "degraded" : "healthy" };
}

/** The renewal timer and the expiry check, kept separate from issuing: a successful check does not mean a new certificate. */
export function renewalSummary(cert: Certificate | undefined) {
  const timers = cert?.renewal ?? [];
  const renew = timers.find((t) => t.timer.includes("renew")) ?? null;
  const expiry = timers.find((t) => t.timer.includes("expiry")) ?? null;
  const ok = (t: Timer | null) => !!t && t.active && t.lastResult === "success";
  const tone: Tone = !renew ? "unknown" : !renew.active ? "offline" : renew.lastResult === "success" ? "healthy" : renew.last ? "degraded" : "unknown";
  const label = !renew ? "ไม่มีข้อมูล" : !renew.active ? "ปิดอยู่" : renew.lastResult === "success" ? "ทำงานปกติ" : renew.last ? "รอบล่าสุดไม่สำเร็จ" : "ยังไม่เคยทำงาน";
  return { renew, expiry, renewOk: ok(renew), expiryOk: ok(expiry), tone, label, issuedAt: cert?.notBefore ?? null };
}

export const TIMER_RESULT_TH: Record<string, string> = { success: "สำเร็จ", failed: "ไม่สำเร็จ", "exit-code": "ไม่สำเร็จ (exit code)", timeout: "หมดเวลา" };

// ---------------------------------------------------------------- domains list
export type DomainKind = "active" | "serving" | "primary" | "alias" | "pending" | "redirect" | "external" | "proxy";
export const KIND_TH: Record<DomainKind, string> = {
  active: "ที่อยู่เว็บไซต์ที่ใช้งานอยู่", serving: "ให้บริการอยู่", primary: "โดเมนหลัก", alias: "โดเมนสำรอง", proxy: "ผ่าน WAF / Reverse Proxy",
  pending: "รอเชื่อมต่อ DNS", redirect: "โดเมน Redirect", external: "โดเมนภายนอก",
};
export type PlanItem = { domain: string; kind: DomainKind; intent: string };
/** The owner's documented plan (not detected). Shown only as "แผน" until the broker reports otherwise. */
export const DOMAIN_PLAN: PlanItem[] = [
  { domain: "sit.rmutt.ac.th", kind: "primary", intent: "วางแผนเป็นโดเมนหลักของเว็บไซต์" },
  { domain: "it.rmutt.ac.th", kind: "external", intent: "เว็บไซต์เดิมให้บริการบน Vercel · วางแผน Redirect ไปโดเมนหลักใหม่ในอนาคต" },
];

/** A domain whose DNS points at an upstream reverse proxy (the university WAF) that forwards to this site. */
export type ProxyRoute = {
  ok: boolean; status?: number; location?: string | null; locationHost?: string | null; redirectsToIp?: boolean; staysOnDomain?: boolean;
  servedByCurrentRelease?: boolean | null; edgeAddress?: string | null; error?: string; detail?: string; checkedAt?: string;
  edgeCertificate?: { issuer: string | null; names: string[]; expiresAt: string; remainingHours: number };
};
export type ProxyView = {
  configured: boolean; trustedPeers: string[]; originScheme: "http" | "https" | null; originEncrypted: boolean | null;
  dnsPointsElsewhere: boolean; route: ProxyRoute; status: string;
};
export type Proxied = ProxyView & { domain: string };

/** Plain-language state of the live route through the proxy. */
export function proxyRouteState(v: ProxyView | null | undefined): { tone: Tone; label: string; detail: string } {
  if (!v) return { tone: "unknown", label: "ไม่มีข้อมูล", detail: "" };
  const r = v.route;
  if (!v.configured) return { tone: "not_configured", label: "ยังไม่ได้ตั้งค่าที่เครื่องนี้", detail: "เครื่องนี้ยังไม่รับคำขอที่ส่งต่อจาก WAF ของโดเมนนี้" };
  if (r.error) return { tone: "offline", label: r.error === "tls_verify_failed" ? "ใบรับรองของ WAF ตรวจไม่ผ่าน" : "เข้าเว็บไซต์ผ่านโดเมนนี้ไม่ได้", detail: r.detail ?? "" };
  if (r.redirectsToIp) return { tone: "degraded", label: "ยังถูกเปลี่ยนไปเลข IP", detail: `เมื่อเข้าผ่านโดเมนนี้ ระบบพาไปที่ ${r.locationHost ?? "ที่อยู่ IP"} แทน` };
  if (r.servedByCurrentRelease === false) return { tone: "degraded", label: "ไม่ได้มาจากเว็บไซต์นี้", detail: "หน้าที่ได้รับไม่ตรงกับเวอร์ชันที่ใช้งานอยู่บนเครื่องนี้" };
  if (r.ok) return { tone: "healthy", label: "ใช้งานได้ ชื่อโดเมนคงเดิม", detail: "ผู้ใช้เห็นชื่อโดเมนนี้ตลอด ไม่ถูกเปลี่ยนไปเลข IP" };
  return { tone: "degraded", label: "เส้นทางยังไม่ผ่าน", detail: r.status ? `ตอบกลับรหัส ${r.status}` : "" };
}

/** The same URL on another public origin (for showing what to register for a proxied domain). */
export function onOrigin(url: string | null, domain: string): string | null {
  const u = publicUrl(url);
  if (!u || !/^[a-z0-9.-]+$/.test(domain)) return null;
  const x = new URL(u);
  return `https://${domain}${x.pathname === "/" ? "" : x.pathname}`;
}

export type DomainRow = {
  name: string; kind: DomainKind; source: "detected" | "plan"; isIp: boolean;
  status: { tone: Tone; label: string }; https: { tone: Tone; label: string };
  target: string | null; note: string | null; url: string | null; managed: Managed | null;
};

const MANAGED_TH: Record<string, string> = { pending_dns: "รอเชื่อมต่อ DNS", active: "เปิดใช้งานแล้ว", failed: "เปิดใช้ไม่สำเร็จ", activating: "กำลังเปิดใช้" };

export function domainRows(input: {
  site: string | null; nginx: { domain: string }[]; managed: Managed[]; cert: Certificate | undefined;
  endpoints: { ipv4: string }[]; websiteStatus: string | null; plan?: PlanItem[]; proxied?: Proxied[];
}): DomainRow[] {
  const rows: DomainRow[] = [];
  const seen = new Set<string>();
  for (const px of input.proxied ?? []) {
    const name = px.domain.toLowerCase();
    if (seen.has(name) || !px.configured) continue;
    seen.add(name);
    const st = proxyRouteState(px);
    const edge = px.route.edgeCertificate;
    rows.push({ name, kind: "proxy", source: "detected", isIp: false, status: { tone: st.tone, label: st.label },
      https: edge ? { tone: edge.remainingHours > 24 * 14 ? "healthy" : "degraded", label: `ใบรับรองของ WAF · เหลือ ${remainingText(edge.remainingHours)}` }
        : { tone: "unknown", label: "ยังอ่านใบรับรองของ WAF ไม่ได้" },
      target: "WAF ของมหาวิทยาลัย",
      note: `DNS ชี้ไปที่ WAF แล้ว WAF ส่งต่อมาที่เครื่องนี้${px.originEncrypted === false ? " · ช่วง WAF → เครื่องนี้ใช้ HTTP (ไม่เข้ารหัส)" : ""}`,
      url: `https://${name}`, managed: null });
  }
  const host = siteHost(input.site);
  const https = httpsState(input.cert);
  const endpoint = input.endpoints[0]?.ipv4 ?? null;
  const online = input.websiteStatus === "healthy" ? { tone: "healthy" as Tone, label: "ออนไลน์" }
    : input.websiteStatus ? { tone: "offline" as Tone, label: "ไม่พร้อมใช้งาน" } : { tone: "unknown" as Tone, label: "ไม่มีข้อมูล" };
  const ipHttps = (name: string) => (isIPv4(name) ? { tone: https.tone, label: https.label } : { tone: "unknown" as Tone, label: "ตรวจด้วย “ตรวจ DNS”" });
  for (const n of [...input.nginx].sort((a, b) => Number(b.domain === host) - Number(a.domain === host))) {
    const name = n.domain.toLowerCase();
    if (seen.has(name)) continue;
    seen.add(name);
    rows.push({ name, kind: name === host ? "active" : "serving", source: "detected", isIp: isIPv4(name), status: online, https: ipHttps(name),
      target: isIPv4(name) ? null : endpoint, note: name === host ? "ตรงกับ URL ที่เว็บไซต์ตั้งค่าไว้ และเว็บเซิร์ฟเวอร์ให้บริการอยู่" : "เว็บเซิร์ฟเวอร์รับชื่อนี้อยู่",
      url: `https://${name}`, managed: null });
  }
  for (const m of input.managed) {
    const name = m.domain.toLowerCase();
    if (seen.has(name)) continue;
    seen.add(name);
    const active = m.status === "active";
    const kind: DomainKind = !active ? "pending" : m.role === "primary" ? "primary" : "alias";
    rows.push({
      name, kind, source: "detected", isIp: false,
      status: { tone: active ? "healthy" : m.status === "pending_dns" ? "awaiting_authorization" : "degraded", label: MANAGED_TH[m.status] ?? m.status },
      https: !m.tls ? { tone: "not_configured", label: active ? "ยังไม่ได้ตรวจ" : "ยังไม่มีใบรับรอง" }
        : m.tls.ok ? { tone: "healthy", label: `ถูกต้อง · เหลือ ${remainingText(m.tls.remainingHours)}` } : { tone: "offline", label: "ตรวจไม่ผ่าน" },
      target: endpoint, note: m.role === "primary" ? "ลงทะเบียนเป็นโดเมนหลัก" : "ลงทะเบียนเป็นโดเมนเพิ่มเติม", url: active ? `https://${name}` : null, managed: m,
    });
  }
  for (const p of input.plan ?? DOMAIN_PLAN) {
    if (seen.has(p.domain)) continue;
    seen.add(p.domain);
    rows.push({ name: p.domain, kind: p.kind, source: "plan", isIp: false, status: { tone: "not_configured", label: "แผน — ยังไม่ได้ยืนยันจากระบบ" },
      https: { tone: "unknown", label: "ตรวจด้วย “ตรวจ DNS”" }, target: null, note: p.intent, url: p.kind === "external" ? `https://${p.domain}` : null, managed: null });
  }
  return rows;
}

// ---------------------------------------------------------------- wizard groups (UX only: the 16 steps are unchanged)
export const WIZARD_GROUPS: { id: string; title: string; hint: string; steps: string[] }[] = [
  { id: "identify", title: "ระบุโดเมน", hint: "ลงทะเบียนและตรวจว่าโดเมนอยู่ในขอบเขตที่อนุมัติ", steps: ["register", "validate"] },
  { id: "dns", title: "เชื่อมต่อ DNS", hint: "ส่งข้อมูล DNS ให้ผู้ดูแลเครือข่ายแล้วตรวจว่าชี้ถูกต้อง", steps: ["records", "dns"] },
  { id: "prepare", title: "เตรียมความพร้อม", hint: "ตรวจปลายทาง HTTPS บริการที่ได้รับผลกระทบ และทดสอบก่อนเปิดใช้", steps: ["ha", "https", "integrations", "preview", "test", "callbacks"] },
  { id: "activate", title: "อนุมัติและเปิดใช้งาน", hint: "งานภายนอก การอนุมัติ และเงื่อนไขการเปิดใช้จริง", steps: ["external", "approval", "activate"] },
  { id: "after", title: "ตรวจสอบและจัดการโดเมนเดิม", hint: "ตรวจสุขภาพหลังเปิดใช้ จัดการโดเมนเดิม และแผนย้อนกลับ", steps: ["health", "redirect", "rollback"] },
];

export function groupSteps(steps: WizardStep[]) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const grouped = WIZARD_GROUPS.map((g) => {
    const list = g.steps.map((id) => byId.get(id)).filter((s): s is WizardStep => !!s);
    const has = (st: StepState) => list.some((s) => s.state === st);
    const state: StepState = list.every((s) => s.state === "done") ? "done" : has("blocked") ? "blocked" : has("action") ? "action"
      : list.every((s) => s.state === "done" || s.state === "manual") ? "manual" : "waiting";
    return { ...g, list, state, proven: list.filter((s) => s.state === "done").length };
  });
  const placed = new Set(WIZARD_GROUPS.flatMap((g) => g.steps));
  const missing = steps.filter((s) => !placed.has(s.id)).map((s) => s.id);
  return { groups: grouped, missing };
}

// ---------------------------------------------------------------- service connection data
export type ConnItem = { id: string; exists: boolean; enabled: boolean; missing: string[]; lastTest: { ok: boolean } | null; fields?: { key: string; value: string | null; secret?: boolean }[] };
export type ServiceRow = { label: string; value: string | null; note?: string };
export type ServiceGroup = { id: string; title: string; state: { tone: Tone; label: string } | null; rows: ServiceRow[]; afterDomainChange?: string; studio?: boolean };

const STATE: Record<string, { tone: Tone; label: string }> = {
  not_configured: { tone: "not_configured", label: "ยังไม่ได้ตั้งค่า" }, incomplete: { tone: "degraded", label: "ตั้งค่าไม่ครบ" },
  disabled: { tone: "not_configured", label: "ปิดใช้งาน" }, configured_untested: { tone: "degraded", label: "ยังไม่ได้ทดสอบ" },
  test_failed: { tone: "offline", label: "ทดสอบไม่ผ่าน" }, verified: { tone: "healthy", label: "ทดสอบผ่าน" },
};
function connState(c: ConnItem | undefined) {
  if (!c || !c.exists) return STATE.not_configured;
  if (c.missing.length) return STATE.incomplete;
  if (!c.enabled) return STATE.disabled;
  if (!c.lastTest) return STATE.configured_untested;
  return c.lastTest.ok ? STATE.verified : STATE.test_failed;
}

/** A public https URL that is safe to show (no credentials, not loopback or a private range). */
export function publicUrl(raw: string | null | undefined): string | null {
  try {
    const u = new URL(raw ?? "");
    if (u.protocol !== "https:" || u.username || u.password || u.search) return null;
    const h = u.hostname;
    if (h === "localhost" || h.endsWith(".local") || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h === "[::1]") return null;
    return u.origin + u.pathname.replace(/\/+$/, "");
  } catch { return null; }
}

export function serviceGroups(input: {
  site: string | null; lineCallback: string | null; lineWebhook: string | null; items: ConnItem[]; viaProxy?: string[];
  smtpAuth: { unavailable?: boolean; configured?: boolean } | null; supabaseUrl: string | null;
  dns: { type: string; name: string; value: string; ttl: number }[] | null; dnsNote: string;
}): ServiceGroup[] {
  const site = publicUrl(input.site);
  const host = siteHost(site);
  const item = (id: string) => input.items.find((i) => i.id === id);
  const lineLogin = item("line_login");
  const customCallback = lineLogin?.fields?.find((f) => f.key === "callback_url" && !f.secret)?.value ?? null;
  const smtp = input.smtpAuth?.unavailable ? { tone: "unknown" as Tone, label: "อ่านสถานะไม่ได้" }
    : input.smtpAuth?.configured ? { tone: "healthy" as Tone, label: "ใช้ SMTP จริงแล้ว" } : { tone: "not_configured" as Tone, label: "ยังไม่ได้ตั้งค่า" };
  const change = "ต้องแก้ไขเมื่อเปลี่ยนโดเมนหลัก";
  // Domains reached through the WAF: the values a provider needs to use them (shown next to the current ones, never instead of them).
  const via = (input.viaProxy ?? []).filter((dn) => dn !== host);
  const extra = (label: string, url: string | null, note: string): ServiceRow[] =>
    via.map((dn) => ({ label: `${label} สำหรับ ${dn}`, value: onOrigin(url, dn), note }));
  return [
    { id: "website", title: "เว็บไซต์", state: null, rows: [
      { label: "Website URL", value: site },
      { label: "Dashboard URL", value: site ? `${site}/dashboard` : null },
      { label: "Production IP", value: isIPv4(host) ? host : null, note: isIPv4(host) ? "เว็บไซต์ใช้ที่อยู่ IP นี้โดยตรง" : "ระบบไม่ได้รายงาน IP แยก — ดูค่า A record ในส่วน DNS" },
    ] },
    { id: "line_login", title: "LINE Login", state: connState(lineLogin), studio: true, afterDomainChange: change, rows: [
      { label: "Callback URL", value: publicUrl(customCallback) ?? input.lineCallback, note: customCallback ? "ค่าที่บันทึกไว้ใน Integration Studio" : "ค่าเริ่มต้นจาก URL ของเว็บไซต์" },
      ...extra("Callback URL", publicUrl(customCallback) ?? input.lineCallback, "เพิ่มใน LINE Developers Console (เก็บ Callback เดิมไว้ด้วย) ก่อนให้ผู้ใช้เชื่อมบัญชี LINE ผ่านโดเมนนี้"),
    ] },
    { id: "line_messaging", title: "LINE Messaging", state: connState(item("line_messaging")), studio: true, afterDomainChange: change, rows: [
      { label: "Webhook URL", value: input.lineWebhook },
      ...extra("Webhook URL", input.lineWebhook, "ใช้แทนค่าเดิมได้เมื่อย้ายมาใช้โดเมนนี้เป็นหลัก — LINE ตั้ง Webhook ได้ครั้งละ 1 ค่า ค่าเดิมยังใช้งานได้"),
    ] },
    { id: "supabase", title: "Supabase Auth", state: null, afterDomainChange: "ต้องแก้ Site URL และ Redirect URLs เมื่อเปลี่ยนโดเมนหลัก (ต้องอนุมัติ)", rows: [
      { label: "Site URL", value: site, note: "ค่าที่เว็บไซต์ใช้ — ค่าที่ตั้งใน Supabase Auth จริงดูได้จากผล “ตรวจ DNS” ของโดเมน" },
      { label: "Redirect URLs", value: site ? `${site}/reset-password` : null, note: "หน้าตั้งรหัสผ่านใหม่จากอีเมลรีเซ็ตรหัสผ่าน" },
      ...via.map((dn) => ({ label: `Redirect URL ที่ต้องเพิ่มสำหรับ ${dn}`, value: `https://${dn}/**`, note: "เพิ่มเฉพาะโดเมนนี้ (ไม่ใช้ *) เมื่อจะตั้งเป็นโดเมนหลัก — ต้องอนุมัติ" })),
      { label: "Project / API URL", value: publicUrl(input.supabaseUrl), note: publicUrl(input.supabaseUrl) ? "ค่าสาธารณะที่เบราว์เซอร์ใช้อยู่แล้ว" : "ไม่แสดง (ไม่ใช่ URL สาธารณะ)" },
    ] },
    { id: "email", title: "Brevo / SMTP", state: null, studio: true, afterDomainChange: "ลิงก์ในอีเมลจะเปลี่ยนตามโดเมนหลักหลัง deploy release ใหม่", rows: [
      { label: "ที่อยู่เว็บไซต์ในลิงก์อีเมล", value: site },
      { label: "Brevo", value: null, note: connState(item("brevo")).label },
      { label: "SMTP ของ Supabase Auth", value: null, note: smtp.label },
    ] },
    { id: "gemini", title: "Gemini", state: { tone: "healthy", label: "ไม่ต้องตั้งค่า URL" }, rows: [
      { label: "Callback URL", value: null, note: "Gemini ถูกเรียกจากเซิร์ฟเวอร์ไปยัง Google โดยตรง ไม่มี Callback — ไม่ต้องตั้งค่า URL เพิ่มเมื่อเปลี่ยนโดเมน" },
    ] },
    { id: "public_api", title: "Public API", state: { tone: "not_configured", label: "ไม่ได้เปิดใช้งาน" }, rows: [
      { label: "Public API Base URL", value: null, note: "เว็บไซต์ไม่ได้เปิด API สำหรับระบบภายนอก" },
    ] },
    { id: "dns", title: "DNS", state: null, rows: input.dns?.length
      ? input.dns.flatMap((r) => [{ label: "Record Type", value: r.type }, { label: "Host / Name", value: r.name }, { label: "Value / Target", value: r.value }, { label: "TTL", value: String(r.ttl) }])
      : [{ label: "ระเบียน DNS", value: null, note: input.dnsNote }] },
  ];
}

/** Plain text of everything copyable; secrets never reach this function (the API does not return them). */
export function connectionText(groups: ServiceGroup[]): string {
  return groups.map((g) => {
    const lines = g.rows.filter((r) => r.value).map((r) => `${r.label}: ${r.value}`);
    return lines.length ? `[${g.title}]\n${lines.join("\n")}` : "";
  }).filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------- history
export const OP_TH: Record<string, string> = {
  "domain.add": "เพิ่มโดเมน", "domain.remove": "ลบโดเมนออกจากรายการ", "domain.activate": "เปิดใช้โดเมน", "domain.check": "ตรวจ DNS",
  "domain.preview": "ดูตัวอย่างการตั้งค่า", "cert.renew": "ตรวจ/ต่ออายุใบรับรอง",
};
const OUTCOME: Record<string, { tone: Tone; label: string }> = {
  ok: { tone: "healthy", label: "สำเร็จ" }, succeeded: { tone: "healthy", label: "สำเร็จ" }, submitted: { tone: "awaiting_authorization", label: "ส่งงานแล้ว" },
  failed: { tone: "offline", label: "ไม่สำเร็จ" }, rejected: { tone: "offline", label: "ถูกปฏิเสธ" }, denied: { tone: "offline", label: "ไม่มีสิทธิ์" },
};
export type HistoryRow = { at: string; op: string; activity: string; outcome: { tone: Tone; label: string }; domain: string | null; actor: string | null; detail: string };

export function historyRows(items: { at: string; title: string; detail: string }[]): HistoryRow[] {
  return items.map((i) => {
    const [op, outcome = ""] = i.title.split(" — ");
    const m = /^โดย (\S+)\s*(.*)$/s.exec(i.detail ?? "");
    const actor = m && m[1] !== "-" ? m[1] : null;
    const rest = m ? m[2] : i.detail ?? "";
    let domain: string | null = null;
    let detail = rest;
    try {
      const j = JSON.parse(rest) as Record<string, unknown>;
      domain = typeof j.domain === "string" ? j.domain : typeof (j.args as Record<string, unknown>)?.domain === "string" ? String((j.args as Record<string, unknown>).domain) : null;
      const err = typeof j.error === "string" && j.error ? `ข้อผิดพลาด: ${j.error}` : "";
      detail = err;
    } catch { /* not JSON: keep the text */ }
    return { at: i.at, op, activity: OP_TH[op] ?? op, outcome: OUTCOME[outcome.trim()] ?? { tone: "unknown", label: outcome.trim() || "—" }, domain, actor, detail };
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
