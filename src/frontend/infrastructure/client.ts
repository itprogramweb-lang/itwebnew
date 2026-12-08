"use client";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export type ApiResult<T> = { ok: true; data: T; at?: string; status: number } | { ok: false; error: string; message: string; status: number };

async function token(): Promise<string | null> {
  const supabase = createBrowserSupabaseClient();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

async function call<T>(method: "GET" | "POST", op: string, args: Record<string, unknown>): Promise<ApiResult<T>> {
  const t = await token();
  if (!t) return { ok: false, error: "unauthorized", message: "session หมดอายุ กรุณาเข้าสู่ระบบใหม่", status: 401 };
  const url = new URL(`/api/admin/infrastructure/${encodeURIComponent(op)}`, window.location.origin);
  if (method === "GET" && Object.keys(args).length) url.searchParams.set("args", JSON.stringify(args));
  try {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${t}`, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
      body: method === "POST" ? JSON.stringify({ args, confirmed: true }) : undefined,
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { data?: T; at?: string; error?: string; message?: string };
    if (!res.ok) return { ok: false, error: body.error ?? "http_" + res.status, message: body.message ?? `เกิดข้อผิดพลาด (HTTP ${res.status})`, status: res.status };
    return { ok: true, data: body.data as T, at: body.at, status: res.status };
  } catch {
    return { ok: false, error: "network", message: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ", status: 0 };
  }
}

export const infraGet = <T,>(op: string, args: Record<string, unknown> = {}) => call<T>("GET", op, args);
export const infraPost = <T,>(op: string, args: Record<string, unknown> = {}) => call<T>("POST", op, args);

export type MfaState = { aal: string | null; hasFactor: boolean; factorId: string | null; freshUntil: number | null };

export async function readMfaState(): Promise<MfaState> {
  const supabase = createBrowserSupabaseClient();
  const [{ data: aal }, { data: factors }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  const factor = factors?.totp?.find((f) => f.status === "verified") ?? null;
  const totp: number[] = [];
  for (const m of aal?.currentAuthenticationMethods ?? []) {
    if (typeof m === "object" && m && m.method === "totp" && typeof m.timestamp === "number") totp.push(m.timestamp);
  }
  const latest = totp.length ? Math.max(...totp) : null;
  return {
    aal: aal?.currentLevel ?? null,
    hasFactor: !!factor,
    factorId: factor?.id ?? null,
    freshUntil: aal?.currentLevel === "aal2" && latest ? (latest + 15 * 60) * 1000 : null,
  };
}

export async function verifyTotp(code: string): Promise<{ ok: boolean; message?: string }> {
  if (!/^\d{6}$/.test(code)) return { ok: false, message: "รหัส TOTP ต้องเป็นตัวเลข 6 หลัก" };
  const supabase = createBrowserSupabaseClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp?.find((f) => f.status === "verified");
  if (!factor) return { ok: false, message: "บัญชีนี้ยังไม่ได้ตั้งค่า MFA (TOTP)" };
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) return { ok: false, message: "รหัสไม่ถูกต้องหรือหมดอายุ ลองใหม่อีกครั้ง" };
  return { ok: true };
}

// ---------------------------------------------------------------- formatting (Asia/Bangkok, Thai)
const TZ = "Asia/Bangkok";
const dtf = new Intl.DateTimeFormat("th-TH", { timeZone: TZ, day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" });
const tf = new Intl.DateTimeFormat("th-TH", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const df = new Intl.DateTimeFormat("th-TH", { timeZone: TZ, day: "numeric", month: "short" });

export function toMs(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
export function fmtDateTime(v: string | number | null | undefined): string {
  const t = toMs(v);
  return t === null ? "—" : dtf.format(t) + " น.";
}
export function fmtTime(v: number): string { return tf.format(toMs(v) ?? 0); }
export function fmtDay(v: number): string { return df.format(toMs(v) ?? 0); }
export function fmtRelative(v: string | number | null | undefined, now: number): string {
  const t = toMs(v);
  if (t === null || !now) return "—";
  const s = Math.round((now - t) / 1000);
  const fut = s < 0;
  const a = Math.abs(s);
  const txt = a < 45 ? `${a} วินาที` : a < 3600 ? `${Math.round(a / 60)} นาที` : a < 86400 ? `${Math.round(a / 3600)} ชั่วโมง` : `${Math.round(a / 86400)} วัน`;
  return fut ? `อีก ${txt}` : `${txt}ที่แล้ว`;
}
export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}
export function fmtRate(n: number | null | undefined): string { return n === null || n === undefined ? "—" : fmtBytes(n) + "/s"; }
export function fmtPct(n: number | null | undefined, d = 1): string { return n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n.toFixed(d)}%`; }
export function fmtDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  if (sec < 60) return `${Math.round(sec)} วินาที`;
  if (sec < 3600) return `${Math.floor(sec / 60)} นาที ${Math.round(sec % 60)} วินาที`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} ชม. ${Math.floor((sec % 3600) / 60)} นาที`;
  return `${Math.floor(sec / 86400)} วัน ${Math.floor((sec % 86400) / 3600)} ชม.`;
}
export function shortSha(s: string | null | undefined, n = 7) { return s ? s.slice(0, n) : "—"; }

export const STATUS_TH: Record<string, string> = {
  healthy: "ปกติ", degraded: "ต้องตรวจสอบ", offline: "ไม่ทำงาน", stale: "ข้อมูลเก่า", unknown: "ไม่ทราบ",
  not_configured: "ยังไม่ตั้งค่า", blocked: "ติดเงื่อนไข", awaiting_authorization: "รออนุมัติ",
  success: "สำเร็จ", failed: "ล้มเหลว", running: "กำลังทำ", pending: "รอ", skipped: "ข้าม",
  succeeded: "สำเร็จ", queued: "อยู่ในคิว", rejected: "ถูกปฏิเสธ",
  open: "เปิดอยู่", acknowledged: "รับทราบแล้ว", resolved: "คลี่คลายแล้ว",
  critical: "วิกฤต", high: "สูง", medium: "กลาง", low: "ต่ำ",
};
export function statusKey(s: string | null | undefined): string {
  const m: Record<string, string> = { success: "healthy", succeeded: "healthy", resolved: "healthy", failed: "offline", rejected: "offline",
    running: "awaiting_authorization", queued: "unknown", pending: "unknown", skipped: "unknown", open: "offline", acknowledged: "degraded",
    critical: "offline", high: "offline", medium: "degraded", low: "unknown" };
  const v = s ?? "unknown";
  return m[v] ?? (STATUS_TH[v] ? v : "unknown");
}
