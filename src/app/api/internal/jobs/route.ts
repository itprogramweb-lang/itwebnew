import { createHash, timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { runDueJobs } from "@/lib/integrations/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * Called by a local timer. It carries no instructions: it only runs queued jobs of fixed kinds.
 * Disabled (404) unless INTEGRATION_JOBS_TOKEN of at least 32 characters is set on the server.
 */
export async function POST(request: NextRequest) {
  const expected = process.env.INTEGRATION_JOBS_TOKEN?.trim();
  if (!expected || expected.length < 32) return new NextResponse(null, { status: 404 });
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!timingSafeEqual(digest(given), digest(expected))) return new NextResponse(null, { status: 404 });
  try {
    const ran = await runDueJobs({ scheduled: true });
    return NextResponse.json({ ran: ran.map(({ kind, status }) => ({ kind, status })) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "jobs_failed" }, { status: 500 });
  }
}
