import { canonicalSiteUrl, siteOriginForHost } from "../siteConfig.ts";

type Env = Record<string, string | undefined>;

/** Only dashboard paths on this site; anything else (another host, protocol-relative) becomes /dashboard. */
export function safeDashboardPath(value: string | null): string {
  if (!value || !value.startsWith("/dashboard") || value.startsWith("//")) return "/dashboard";
  return value;
}

/**
 * Where the LINE callback sends the visitor: the configured origin they arrived on (so a visit through the
 * university WAF stays on that domain), never a raw Host header; unknown hosts get the canonical site.
 */
export function lineReturnUrl(path: string | null, status: "connected" | "error", host: string | null, env?: Env): URL {
  const url = new URL(safeDashboardPath(path), siteOriginForHost(host, env) ?? canonicalSiteUrl(env));
  url.searchParams.set("line", status);
  return url;
}
