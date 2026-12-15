import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { fetchSupabaseInternally } from "./internal-fetch";
import { relativizeMediaUrl } from "@/lib/siteConfig";

/**
 * For public page reads: Storage links in the returned rows (including links inside HTML bodies) become
 * root-relative, so pages work on every served domain. Writes and admin reads keep the stored values.
 */
async function fetchWithRelativeMedia(input: RequestInfo | URL, init?: RequestInit) {
  const res = await fetchSupabaseInternally(input, init);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET" || !res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return res;
  const text = await res.text();
  const body = relativizeMediaUrl(text);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

export async function createServerSupabaseClient(opts?: { publicMedia?: boolean }) {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: opts?.publicMedia ? fetchWithRelativeMedia : fetchSupabaseInternally },
      cookieOptions: { secure: process.env.NODE_ENV === "production" },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server Component — cookie set not always possible
          }
        },
      },
    }
  );
}
