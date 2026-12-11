import { NextResponse } from "next/server";
import { mfaEnrollmentPolicy } from "@/lib/mfaPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public and harmless: the UI needs to know whether to show the enrollment wall. Enforcement is server side. */
export function GET() {
  return NextResponse.json({ policy: mfaEnrollmentPolicy() }, { headers: { "Cache-Control": "no-store" } });
}
