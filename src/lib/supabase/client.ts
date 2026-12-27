"use client";
import { createBrowserClient } from "@supabase/ssr";
import { browserSupabaseUrl, supabaseStorageKey } from "@/lib/siteConfig";

let _client: ReturnType<typeof createBrowserClient> | null = null;

function getEnv() {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!configured || !key) throw new Error("Missing Supabase env vars.");
  // Same-origin gateway (opt-in, see browserSupabaseUrl): a visitor on any served domain talks to that domain.
  const here = typeof window === "undefined" ? null : { origin: window.location.origin, protocol: window.location.protocol };
  const url = browserSupabaseUrl(configured, process.env.NEXT_PUBLIC_SITE_URL, here, process.env.NEXT_PUBLIC_SAME_ORIGIN_GATEWAY === "1");
  return { url, key, configured };
}

function options(url: string, configured: string) {
  // The cookie name stays the one derived from the configured URL, so sessions survive a change of origin.
  return { cookieOptions: { secure: new URL(url).protocol === "https:", name: supabaseStorageKey(configured) } };
}

export function createBrowserSupabaseClient() {
  const { url, key, configured } = getEnv();
  return createBrowserClient(url, key, options(url, configured));
}

export function getBrowserSupabaseClient() {
  if (!_client) {
    const { url, key, configured } = getEnv();
    _client = createBrowserClient(url, key, options(url, configured));
  }
  return _client;
}

// backward compat export
export const supabaseBrowserClient = new Proxy(
  {} as ReturnType<typeof createBrowserClient>,
  {
    get(_target, prop) {
      return getBrowserSupabaseClient()[
        prop as keyof ReturnType<typeof createBrowserClient>
      ];
    },
  }
);
