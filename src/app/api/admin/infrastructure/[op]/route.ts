import { type NextRequest } from "next/server";
import { adminJson as json, authorizeSuperAdmin, rateLimited, readActionBody } from "@/lib/admin/superAdminGate";
import { callBroker } from "@/lib/infra/broker";
import { FRESH_MFA_OPS, isActionOp, isReadOp, parseArgs } from "@/lib/infra/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  if (!isReadOp(op)) return json({ error: "not_found", message: "ไม่รองรับคำขอนี้" }, 404);
  const gate = await authorizeSuperAdmin(request);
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
  const gate = await authorizeSuperAdmin(request, true);
  if (gate.error) return gate.error;
  if (rateLimited(`a:${gate.actor.id}`, 20)) return json({ error: "rate_limited", message: "สั่งงานถี่เกินไป" }, 429);
  const read = await readActionBody(request, 4096);
  if (read.error) return read.error;
  const { args: rawArgs, confirmed } = read.body;
  const args = parseArgs(rawArgs ?? {});
  if (!args) return json({ error: "bad_args", message: "พารามิเตอร์ไม่ถูกต้อง" }, 400);
  if (!confirmed) return json({ error: "confirmation_required", message: "ต้องยืนยันการทำรายการ" }, 400);
  if (FRESH_MFA_OPS.has(op) && !gate.fresh) {
    return json({ error: "mfa_stale", message: "คำสั่งนี้ต้องยืนยัน TOTP ใหม่ภายใน 15 นาที" }, 403);
  }
  const res = await callBroker(op, args, { ...gate.actor, mfaFresh: gate.fresh, confirmed: true });
  if (!res.ok) return json({ error: res.error, message: res.message }, res.status ?? 502);
  return json({ data: res.data, at: res.at });
}
