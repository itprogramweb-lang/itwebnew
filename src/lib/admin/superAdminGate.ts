import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedSession } from "@/lib/serverAuth";
import { decodeJwtClaims, hasAal2, isAllowedOrigin, isFreshTotp } from "@/lib/infra/policy";
import { trustedOrigins } from "@/lib/siteConfig";
import { mfaEnrollmentPolicy, mustVerifyToLook } from "@/lib/mfaPolicy";

const NO_STORE = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const RATE = new Map<string, number[]>();

export function adminJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function rateLimited(key: string, limit: number) {
  const now = Date.now();
  const hits = (RATE.get(key) ?? []).filter((t) => now - t < 60_000);
  hits.push(now);
  RATE.set(key, hits);
  if (RATE.size > 5000) RATE.clear();
  return hits.length > limit;
}

export type AdminActor = { id: string; email: string; role: "super_admin"; aal: "aal1" | "aal2" };

type Gate =
  | { error: NextResponse; actor?: undefined; fresh?: undefined }
  | { error?: undefined; actor: AdminActor; fresh: boolean };

/**
 * Login → active Super Admin → token subject matches → MFA.
 * MFA enrollment is optional by default: an account without a TOTP factor may read (aal1). An enrolled account must
 * always present aal2, `MFA_ENROLLMENT_POLICY=required` demands aal2 from everyone, and every state-changing
 * request (`write`) needs aal2 whatever the policy.
 */
export async function authorizeSuperAdmin(request: NextRequest, write = false): Promise<Gate> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) {
    return { error: adminJson({ error: "unauthorized", message: "กรุณาเข้าสู่ระบบ" }, 401) };
  }
  let session;
  try {
    session = await getAuthenticatedSession(request);
  } catch {
    return { error: adminJson({ error: "auth_unavailable", message: "ตรวจสอบสิทธิ์ไม่สำเร็จ" }, 503) };
  }
  const profile = session?.profile;
  if (!session || !profile) return { error: adminJson({ error: "unauthorized", message: "กรุณาเข้าสู่ระบบ" }, 401) };
  if (profile.role !== "super_admin") {
    return { error: adminJson({ error: "forbidden", message: "เฉพาะ Super Admin เท่านั้น" }, 403) };
  }
  // The token was validated by the auth server inside getAuthenticatedProfile; read its signed claims.
  const claims = decodeJwtClaims(header.slice(7).trim());
  if (!claims || claims.sub !== profile.id) {
    return { error: adminJson({ error: "unauthorized", message: "session ไม่ถูกต้อง" }, 401) };
  }
  const strong = hasAal2(claims);
  if (!strong && (write || mustVerifyToLook(mfaEnrollmentPolicy(), session.mfaEnrolled))) {
    return {
      error: adminJson({
        error: "mfa_required",
        message: mustVerifyToLook(mfaEnrollmentPolicy(), session.mfaEnrolled) ? "ต้องยืนยัน MFA (TOTP) ก่อนใช้งาน" : "การสั่งงานต้องเปิดใช้ MFA ก่อน (ตั้งค่าที่หน้าบัญชีของฉัน)",
      }, 403),
    };
  }
  return {
    actor: { id: profile.id, email: profile.email ?? "", role: "super_admin", aal: strong ? "aal2" : "aal1" },
    fresh: isFreshTotp(claims, Math.floor(Date.now() / 1000)),
  };
}

export type ActionBody = { args: unknown; confirmed: boolean };

/** Origin + JSON + size + explicit confirmation checks shared by state-changing admin requests. */
export async function readActionBody(request: NextRequest, maxLength: number): Promise<{ error: NextResponse } | { error?: undefined; body: ActionBody }> {
  if (!isAllowedOrigin(request.headers.get("origin"), request.headers.get("host"), trustedOrigins())) {
    return { error: adminJson({ error: "bad_origin", message: "คำขอมาจากแหล่งที่ไม่อนุญาต" }, 403) };
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return { error: adminJson({ error: "bad_content_type", message: "ต้องส่งข้อมูลแบบ JSON" }, 415) };
  }
  try {
    const text = await request.text();
    if (text.length > maxLength) return { error: adminJson({ error: "too_large", message: "ข้อมูลใหญ่เกินไป" }, 413) };
    const parsed = JSON.parse(text || "{}") as { args?: unknown; confirmed?: unknown } | null;
    return { body: { args: parsed?.args ?? {}, confirmed: parsed?.confirmed === true } };
  } catch {
    return { error: adminJson({ error: "bad_json", message: "ข้อมูลไม่ถูกต้อง" }, 400) };
  }
}
