import { type NextRequest } from "next/server";
import { adminJson, authorizeSuperAdmin, rateLimited } from "@/lib/admin/superAdminGate";
import { environmentStatus } from "@/lib/developer/environment";
import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import manifest from "../../../../../../supabase/migrations.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type State = "applied" | "missing" | "unknown";

/** Read-only: asks for zero rows of the table (or column) a migration creates. */
async function probe(target: string | undefined): Promise<State> {
  if (!target) return "unknown";
  const [table, column] = target.split(".");
  const { error } = await createSupabaseAdminClient().from(table).select(column ?? "*").limit(0);
  if (!error) return "applied";
  return ["PGRST205", "PGRST204", "42P01", "42703"].includes(error.code ?? "") ? "missing" : "unknown";
}

export async function GET(request: NextRequest) {
  const gate = await authorizeSuperAdmin(request);
  if (gate.error) return gate.error;
  if (rateLimited(`dev:${gate.actor.id}`, 30)) return adminJson({ error: "rate_limited", message: "เรียกข้อมูลถี่เกินไป" }, 429);
  const probes: Record<string, string> = manifest.probes;
  const migrations = await Promise.all(manifest.migrations.map(async (file) => ({ file, state: await probe(probes[file]) })));
  return adminJson({ data: { migrations, environment: environmentStatus() }, at: new Date().toISOString() });
}
