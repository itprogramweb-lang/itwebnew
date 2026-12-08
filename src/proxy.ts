import { fetchSupabaseInternally } from "@/lib/supabase/internal-fetch";
import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const TRUSTED_SITE_URL_ENV_KEYS = [
  "NEXT_PUBLIC_SITE_URL",
  "SITE_URL",
  "APP_URL",
] as const;

function getTrustedSiteOrigin() {
  for (const key of TRUSTED_SITE_URL_ENV_KEYS) {
    const raw = process.env[key]?.trim();

    if (!raw) continue;

    try {
      const url = new URL(raw);
      const hostname = url.hostname.toLowerCase();

      if (url.protocol !== "https:" || url.username || url.password) continue;
      if (
        hostname === "localhost" ||
        hostname === "127.0.0.1" ||
        hostname === "::1" ||
        hostname.endsWith(".local") ||
        hostname.endsWith(".vercel.app")
      ) continue;

      return url.origin.replace(/\/+$/, "");
    } catch {}
  }
}

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: fetchSupabaseInternally },
      cookieOptions: { secure: process.env.NODE_ENV === "production" },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isOperationsRequest =
    request.nextUrl.pathname === "/ops-status" ||
    request.nextUrl.pathname.startsWith("/ops-status/");

  if (isOperationsRequest) {
    const trustedSiteOrigin = getTrustedSiteOrigin();
    if (!trustedSiteOrigin) {
      return new NextResponse("บริการยืนยันตัวตนยังไม่พร้อมใช้งาน", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (!user) {
      if (request.nextUrl.pathname.startsWith("/ops-status/api/")) {
        return NextResponse.json(
          { error: "Unauthorized" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        );
      }
      const destination = `${request.nextUrl.pathname}${request.nextUrl.search}`;
      const loginUrl = new URL("/login", trustedSiteOrigin);
      loginUrl.searchParams.set("next", destination);
      const redirect = NextResponse.redirect(loginUrl);
      redirect.headers.set("Cache-Control", "private, no-store");
      redirect.headers.set("Vary", "Cookie");
      return redirect;
    }

    // Match the website's own account-validity check without granting or
    // consulting any dashboard permission. Every active authenticated role
    // can view the read-only status interface.
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id,is_active,status")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      return new NextResponse("ตรวจสอบสถานะบัญชีไม่สำเร็จ", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const isActive = profile && (
      typeof profile.is_active === "boolean"
        ? profile.is_active
        : profile.status
          ? profile.status === "active"
          : true
    );

    if (!isActive) {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      const denied = new NextResponse("บัญชีนี้ไม่สามารถเข้าถึงระบบได้", {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
      supabaseResponse.cookies.getAll().forEach((cookie) => denied.cookies.set(cookie));
      return denied;
    }

    supabaseResponse.headers.set("Cache-Control", "private, no-store");
    supabaseResponse.headers.set("Vary", "Cookie");
  }

  if (!user && request.nextUrl.pathname.startsWith("/dashboard")) {
    const trustedSiteOrigin = getTrustedSiteOrigin();

    if (!trustedSiteOrigin) {
      throw new Error("Missing valid site URL for dashboard redirect");
    }

    return NextResponse.redirect(new URL("/login", trustedSiteOrigin));
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/dashboard", "/dashboard/:path*", "/ops-status", "/ops-status/:path*"],
};
