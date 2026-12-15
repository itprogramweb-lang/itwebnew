import { fetchSupabaseInternally } from "@/lib/supabase/internal-fetch";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { canonicalSiteUrl, siteOriginForHost } from "@/lib/siteConfig";
import { TOO_MANY_MESSAGE, allow, allowRequest } from "@/lib/publicGuard";

const GENERIC_RESET_MESSAGE =
  "หากอีเมลนี้มีบัญชีอยู่ในระบบ ระบบจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปให้ทางอีเมล";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getSupabaseAnonEnv() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("missing_supabase_anon_env");
  }
  return { supabaseUrl, supabaseAnonKey };
}

export async function POST(request: NextRequest) {
  if (!allowRequest("forgot-password", request.headers, 10, 10 * 60_000)) {
    return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  }

  let body: { email?: unknown };

  try {
    body = (await request.json()) as { email?: unknown };
  } catch {
    return NextResponse.json({ error: "ไม่สามารถอ่านข้อมูลที่ส่งมาได้" }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  if (!emailPattern.test(email)) {
    return NextResponse.json({ error: "รูปแบบอีเมลไม่ถูกต้อง" }, { status: 400 });
  }

  // one address cannot be mail-bombed from many places; the answer stays identical so accounts are not revealed
  if (!allow(`reset:${email}`, 3, 15 * 60_000)) {
    return NextResponse.json({ message: GENERIC_RESET_MESSAGE });
  }

  try {
    const { supabaseUrl, supabaseAnonKey } = getSupabaseAnonEnv();
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { fetch: fetchSupabaseInternally },
      auth: {
        autoRefreshToken: false,
        flowType: "implicit",
        persistSession: false,
      },
    });

    await supabase.auth.resetPasswordForEmail(email, {
      // The configured origin the visitor is on (never a raw Host header), so the reset finishes on the same domain.
      redirectTo: new URL("/reset-password", siteOriginForHost(request.headers.get("host")) ?? canonicalSiteUrl()).toString(),
    });
  } catch (error) {
    console.warn("Password reset request could not be completed", {
      reason: error instanceof Error ? error.message : "unknown_error",
    });
  }

  return NextResponse.json({ message: GENERIC_RESET_MESSAGE });
}
