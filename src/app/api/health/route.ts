import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Liveness only: says the web process answers. It reports nothing about the database or configuration. */
export function GET() {
  return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
