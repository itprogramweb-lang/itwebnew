import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedManagementSource } from "@/lib/managementAccess";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import { hasRecentTotpVerification } from "@/lib/mfaAssurance";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const servicePermission = {
  studio: "infrastructure.studio.access",
  security: "infrastructure.security.view",
  cockpit: "infrastructure.cockpit.access",
} as const;
type Service = keyof typeof servicePermission;

function denied(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

function safeEqual(a: string, b: string) {
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

async function recordDecision(input: {
  actor: string | null;
  service: Service;
  result: "allow" | "deny";
  reason: "authorized" | "invalid_session" | "missing_permission" | "network_denied" | "permission_backend_unavailable" | "audit_unavailable" | "authentication_level_required";
  source: string | null;
  correlationId: string | null;
}) {
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("infrastructure_access_audit").insert({
    actor_user_id: input.actor,
    service: input.service,
    result: input.result,
    reason: input.reason,
    source_ip: input.source,
    correlation_id: input.correlationId?.slice(0, 100) ?? null,
  });
  return !error;
}

export async function GET(request: NextRequest) {
  const key = request.headers.get("x-itweb-management-gateway-key") ?? "";
  const expectedKey = process.env.ITWEB_MANAGEMENT_GATEWAY_KEY ?? "";
  if (!key || !expectedKey || !safeEqual(key, expectedKey)) return denied(404);

  const service = request.headers.get("x-itweb-management-service") as Service | null;
  if (!service || !(service in servicePermission)) return denied(404);
  const source = request.headers.get("x-itweb-management-source") ?? "";
  const allowed = isAuthorizedManagementSource(
    source,
    process.env.ITWEB_MANAGEMENT_ALLOWED_CIDRS ?? "",
    process.env.ITWEB_MANAGEMENT_ALLOW_LOOPBACK_TUNNEL === "true"
  );
  const correlationId = request.headers.get("x-request-id");
  if (!allowed) {
    try { await recordDecision({ actor: null, service, result: "deny", reason: "network_denied", source: null, correlationId }); } catch { /* Denial remains fail-closed. */ }
    return denied(403);
  }

  let actorId: string | null = null;
  try {
    const supabase = await createServerSupabaseClient();
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      await recordDecision({ actor: null, service, result: "deny", reason: "invalid_session", source, correlationId });
      return denied(401);
    }
    actorId = authData.user.id;
    const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError) {
      await recordDecision({ actor: actorId, service, result: "deny", reason: "permission_backend_unavailable", source, correlationId });
      return denied(503);
    }
    if (!hasRecentTotpVerification(assurance)) {
      await recordDecision({ actor: actorId, service, result: "deny", reason: "authentication_level_required", source, correlationId });
      return denied(403);
    }
    const admin = createSupabaseAdminClient();
    const [{ data: profile, error: profileError }, { data: grant, error: grantError }] = await Promise.all([
      admin.from("profiles").select("id,is_active,status").eq("id", actorId).maybeSingle(),
      admin.from("infrastructure_permission_grants").select("id").eq("user_id", actorId).eq("permission", servicePermission[service]).maybeSingle(),
    ]);
    if (profileError || grantError) {
      await recordDecision({ actor: actorId, service, result: "deny", reason: "permission_backend_unavailable", source, correlationId });
      return denied(503);
    }
    if (!profile || profile.is_active !== true || (profile.status ?? "active") !== "active") {
      await recordDecision({ actor: actorId, service, result: "deny", reason: "invalid_session", source, correlationId });
      return denied(401);
    }
    if (!grant) {
      await recordDecision({ actor: actorId, service, result: "deny", reason: "missing_permission", source, correlationId });
      return denied(403);
    }
    const audited = await recordDecision({ actor: actorId, service, result: "allow", reason: "authorized", source, correlationId });
    if (!audited) return denied(503);
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch {
    try { await recordDecision({ actor: actorId, service, result: "deny", reason: "permission_backend_unavailable", source, correlationId }); } catch { /* Do not expose diagnostics. */ }
    return denied(503);
  }
}
