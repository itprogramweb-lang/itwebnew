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

export type MfaState = { aal: string | null; hasFactor: boolean; factorId: string | null; freshUntil: number | null; policy?: "optional" | "required" };

export async function readMfaState(): Promise<MfaState> {
  const supabase = createBrowserSupabaseClient();
  const [{ data: aal }, { data: factors }, policy] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
    fetch("/api/auth/mfa-policy", { cache: "no-store" }).then((r) => r.json() as Promise<{ policy?: string }>).then((j) => (j.policy === "required" ? "required" as const : "optional" as const)).catch(() => "optional" as const),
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
    policy,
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

export * from "./format";
