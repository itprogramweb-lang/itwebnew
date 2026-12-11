import { type NextRequest } from "next/server";
import { adminJson, authorizeSuperAdmin, rateLimited, readActionBody } from "@/lib/admin/superAdminGate";
import { parseArgs } from "@/lib/infra/policy";
import { getAction, isReadOp, OpError, runRead } from "@/lib/integrations/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(error: unknown) {
  if (error instanceof OpError) return adminJson({ error: error.code, message: error.message }, error.status);
  console.error("[integrations] request failed", { name: error instanceof Error ? error.name : "unknown" });
  return adminJson({ error: "internal", message: "ดำเนินการไม่สำเร็จ" }, 500);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  if (!isReadOp(op)) return adminJson({ error: "not_found", message: "ไม่รองรับคำขอนี้" }, 404);
  const gate = await authorizeSuperAdmin(request);
  if (gate.error) return gate.error;
  if (rateLimited(`ir:${gate.actor.id}`, 120)) return adminJson({ error: "rate_limited", message: "เรียกข้อมูลถี่เกินไป" }, 429);
  const args = parseArgs(request.nextUrl.searchParams.get("args"));
  if (!args) return adminJson({ error: "bad_args", message: "พารามิเตอร์ไม่ถูกต้อง" }, 400);
  try {
    return adminJson({ data: await runRead(op, args), at: new Date().toISOString() });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  const action = getAction(op);
  if (!action) return adminJson({ error: "not_found", message: "ไม่รองรับคำสั่งนี้" }, 404);
  const gate = await authorizeSuperAdmin(request, true);
  if (gate.error) return gate.error;
  if (rateLimited(`ia:${gate.actor.id}`, 20)) return adminJson({ error: "rate_limited", message: "สั่งงานถี่เกินไป" }, 429);
  const read = await readActionBody(request, 32_768);
  if (read.error) return read.error;
  const { args, confirmed } = read.body;
  if (!args || typeof args !== "object" || Array.isArray(args)) return adminJson({ error: "bad_args", message: "พารามิเตอร์ไม่ถูกต้อง" }, 400);
  if (!confirmed) return adminJson({ error: "confirmation_required", message: "ต้องยืนยันการทำรายการ" }, 400);
  if (action.fresh && !gate.fresh) return adminJson({ error: "mfa_stale", message: "คำสั่งนี้ต้องยืนยัน TOTP ใหม่ภายใน 15 นาที" }, 403);
  try {
    return adminJson({ data: await action.run(args as Record<string, unknown>, gate.actor), at: new Date().toISOString() });
  } catch (error) {
    return failure(error);
  }
}
