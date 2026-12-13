import { NextResponse } from "next/server";

/** Keeps database and library error text in the server log; the client only gets the Thai summary. */
export function serverError(message: string, error: unknown, status = 500) {
  const detail = error as { code?: unknown; message?: unknown } | null;
  console.error("[api]", message, { code: detail?.code, message: detail?.message });
  return NextResponse.json({ error: message }, { status });
}
