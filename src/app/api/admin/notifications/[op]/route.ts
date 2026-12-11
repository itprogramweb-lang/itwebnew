import { type NextRequest } from "next/server";
import { adminJson, authorizeSuperAdmin, rateLimited, readActionBody } from "@/lib/admin/superAdminGate";
import { callBroker, NOTIFY_SOCKET } from "@/lib/infra/broker";
import { parseArgs } from "@/lib/infra/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READS = new Set(["status", "recipients", "deliveries"]);
const ACTIONS = new Set(["link.start", "link.confirm", "unlink", "prefs.set", "test", "recipient.status", "recipient.remove"]);
const FRESH = new Set(["recipient.status", "recipient.remove"]);

/** The notifier is a separate unprivileged service; it re-checks role, MFA and confirmation itself. */
async function forward(op: string, args: Record<string, unknown>, actor: Parameters<typeof callBroker>[2]) {
  const res = await callBroker(op, args, actor, 15_000, NOTIFY_SOCKET);
  if (!res.ok) {
    const offline = res.error === "broker_unavailable";
    return adminJson({
      error: offline ? "not_installed" : res.error,
      message: offline ? "ยังไม่ได้ติดตั้งหรือบริการแจ้งเตือนไม่ทำงานบนเซิร์ฟเวอร์นี้" : res.message,
    }, res.status ?? 502);
  }
  return adminJson({ data: res.data, at: res.at });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  if (!READS.has(op)) return adminJson({ error: "not_found", message: "ไม่รองรับคำขอนี้" }, 404);
  const gate = await authorizeSuperAdmin(request);
  if (gate.error) return gate.error;
  if (rateLimited(`nr:${gate.actor.id}`, 120)) return adminJson({ error: "rate_limited", message: "เรียกข้อมูลถี่เกินไป" }, 429);
  return forward(op, {}, { ...gate.actor, mfaFresh: gate.fresh, confirmed: false });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ op: string }> }) {
  const { op } = await params;
  if (!ACTIONS.has(op)) return adminJson({ error: "not_found", message: "ไม่รองรับคำสั่งนี้" }, 404);
  const gate = await authorizeSuperAdmin(request, true);
  if (gate.error) return gate.error;
  if (rateLimited(`na:${gate.actor.id}`, 20)) return adminJson({ error: "rate_limited", message: "สั่งงานถี่เกินไป" }, 429);
  const read = await readActionBody(request, 4096);
  if (read.error) return read.error;
  // `prefs` is the only nested object; everything else must stay flat.
  const raw = (read.body.args ?? {}) as Record<string, unknown>;
  const args = op === "prefs.set"
    ? (raw.prefs && typeof raw.prefs === "object" && !Array.isArray(raw.prefs) ? { prefs: raw.prefs } : null)
    : parseArgs(raw);
  if (!args) return adminJson({ error: "bad_args", message: "พารามิเตอร์ไม่ถูกต้อง" }, 400);
  if (!read.body.confirmed) return adminJson({ error: "confirmation_required", message: "ต้องยืนยันการทำรายการ" }, 400);
  if (FRESH.has(op) && !gate.fresh) return adminJson({ error: "mfa_stale", message: "คำสั่งนี้ต้องยืนยัน TOTP ใหม่ภายใน 15 นาที" }, 403);
  return forward(op, args, { ...gate.actor, mfaFresh: gate.fresh, confirmed: true });
}
