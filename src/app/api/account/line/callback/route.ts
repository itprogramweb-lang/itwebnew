import { NextRequest, NextResponse } from "next/server";
import { upsertLineConnection } from "@/lib/line/connection";
import { lineReturnUrl, safeDashboardPath } from "@/lib/line/returnUrl";
import {
  consumeLineOAuthState,
  exchangeLineCodeForToken,
  fetchLineProfile,
  getLineLoginEnv,
} from "@/lib/line/oauth";

export async function GET(request: NextRequest) {
  // Return to the configured origin the visitor used (IP or a domain through the WAF), not always the canonical one.
  const host = request.headers.get("host");
  const buildRedirect = (path: string, status: "connected" | "error") => lineReturnUrl(path, status, host);
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");

  if (!(await getLineLoginEnv()) || !code || !state) {
    return NextResponse.redirect(buildRedirect("/dashboard", "error"));
  }

  const stateRow = await consumeLineOAuthState(state);
  if (!stateRow) {
    return NextResponse.redirect(buildRedirect("/dashboard", "error"));
  }

  const redirectPath = safeDashboardPath(stateRow.redirect_path);

  try {
    const token = await exchangeLineCodeForToken(code);
    const lineProfile = await fetchLineProfile(token.accessToken);
    await upsertLineConnection(stateRow.user_id, lineProfile);

    return NextResponse.redirect(buildRedirect(redirectPath, "connected"));
  } catch (error) {
    console.warn("LINE callback failed", {
      userId: stateRow.user_id,
      reason: error instanceof Error ? error.message : "unknown_error",
    });
    return NextResponse.redirect(buildRedirect(redirectPath, "error"));
  }
}
