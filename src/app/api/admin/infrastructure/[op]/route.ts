import { NextResponse, type NextRequest } from "next/server";
import { getAuthenticatedProfile } from "@/lib/serverAuth";
import { callBroker, type BrokerActor } from "@/lib/infra/broker";
import {
  FRESH_MFA_OPS,
  decodeJwtClaims,
  hasAal2,
  isActionOp,
  isAllowedOrigin,
  isFreshTotp,
  isReadOp,
  parseArgs,
} from "@/lib/infra/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const RATE = new Map<string, number[]>();

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function rateLimited(key: string, limit: number) {
  const now = Date.now();
  const hits = (RATE.get(key) ?? []).filter((t) => now - t < 60_000);
  hits.push(now);
  RATE.set(key, hits);
  if (RATE.size > 5000) RATE.clear();
  return hits.length > limit;
}

function trustedOrigins() {
  return ["NEXT_PUBLIC_SITE_URL", "SITE_URL", "APP_URL"]
    .map((k) => process.env[k])
    .filter((v): v is string => !!v)
    .flatMap((v) => {
      try {
        return [new URL(v).origin];
      } catch {
        return [];
      }
    });
}

type Gate =
  | { error: NextResponse; actor?: undefined; fresh?: undefined }
  | { error?: undefined; actor: Omit<BrokerActor, "confirmed" | "mfaFresh">; fresh: boolean };

async function authorize(request: NextRequest): Promise<Gate> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) {
    return { error: json({ error: "unauthorized", message: "กรุณาเข้าสู่ระบบ" }, 401) };
  }
  let profile;
  try {
    profile = await getAuthenticatedProfile(request);
  } catch {
    return { error: json({ error: "auth_unavailable", message: "ตรวจสอบสิทธิ์ไม่สำเร็จ" }, 503) };
  }
  if (!profile) return { error: json({ error: "unauthorized", message: "กรุณาเข้าสู่ระบบ" }, 401) };
  if (profile.role !== "super_admin") {
    return { error: json({ error: "forbidden", message: "เฉพาะ Super Admin เท่านั้น" }, 403) };
  }
  // The token was validated by the auth server inside getAuthenticatedProfile; read its signed claims.
  const claims = decodeJwtClaims(header.slice(7).trim());
  if (!claims || claims.sub !== profile.id) {
    return { error: json({ error: "unauthorized", message: "session ไม่ถูกต้อง" }, 401) };
  }
  if (!hasAal2(claims)) {
    return { error: json({ error: "mfa_required", message: "ต้องยืนยัน MFA (TOTP) ก่อนใช้ศูนย์ควบคุมโครงสร้างพื้นฐาน" }, 403) };
  }
  return {
    actor: { id: profile.id, email: profile.email ?? "", role: "super_admin", aal: "aal2" },
    fresh: isFreshTotp(claims, Math.floor(Date.now() / 1000)),
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  if (!isReadOp(op)) return json({ error: "not_found", message: "ไม่รองรับคำขอนี้" }, 404);
  const gate = await authorize(request);
  if (gate.error) return gate.error;
  if (rateLimited(`r:${gate.actor.id}`, 240)) return json({ error: "rate_limited", message: "เรียกข้อมูลถี่เกินไป" }, 429);
  const args = parseArgs(request.nextUrl.searchParams.get("args"));
  if (!args) return json({ error: "bad_args", message: "พารามิเตอร์ไม่ถูกต้อง" }, 400);
  const res = await callBroker(op, args, { ...gate.actor, mfaFresh: gate.fresh, confirmed: false });
  if (!res.ok) return json({ error: res.error, message: res.message }, res.status ?? 502);
  return json({ data: res.data, at: res.at, mfaFresh: gate.fresh });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  if (!isActionOp(op)) return json({ error: "not_found", message: "ไม่รองรับคำสั่งนี้" }, 404);
  if (!isAllowedOrigin(request.headers.get("origin"), request.headers.get("host"), trustedOrigins())) {
    return json({ error: "bad_origin", message: "คำขอมาจากแหล่งที่ไม่อนุญาต" }, 403);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json({ error: "bad_content_type", message: "ต้องส่งข้อมูลแบบ JSON" }, 415);
  }
  const gate = await authorize(request);
  if (gate.error) return gate.error;
  if (rateLimited(`a:${gate.actor.id}`, 20)) return json({ error: "rate_limited", message: "สั่งงานถี่เกินไป" }, 429);
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 4096) return json({ error: "too_large", message: "ข้อมูลใหญ่เกินไป" }, 413);
    body = JSON.parse(text || "{}");
  } catch {
    return json({ error: "bad_json", message: "ข้อมูลไม่ถูกต้อง" }, 400);
  }
  const { args: rawArgs, confirmed } = (body ?? {}) as { args?: unknown; confirmed?: unknown };
  const args = parseArgs(rawArgs ?? {});
  if (!args) return json({ error: "bad_args", message: "พารามิเตอร์ไม่ถูกต้อง" }, 400);
  if (confirmed !== true) return json({ error: "confirmation_required", message: "ต้องยืนยันการทำรายการ" }, 400);
  if (FRESH_MFA_OPS.has(op) && !gate.fresh) {
    return json({ error: "mfa_stale", message: "คำสั่งนี้ต้องยืนยัน TOTP ใหม่ภายใน 15 นาที" }, 403);
  }
  const res = await callBroker(op, args, { ...gate.actor, mfaFresh: gate.fresh, confirmed: true });
  if (!res.ok) return json({ error: res.error, message: res.message }, res.status ?? 502);
  return json({ data: res.data, at: res.at });
}
