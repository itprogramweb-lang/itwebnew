// The only place that reads the public URL settings. Pure (usable from proxy, routes and tests).
// A domain change is configuration: set NEXT_PUBLIC_SITE_URL (build time) and optionally
// ADDITIONAL_SITE_ORIGINS for extra domains that may serve the same app. The Host header is never trusted here.

type Env = Record<string, string | undefined>;
const KEYS = ["NEXT_PUBLIC_SITE_URL", "SITE_URL", "APP_URL"] as const;
export const FALLBACK_SITE_URL = "https://it.rmutt.ac.th";

const parse = (raw: string | undefined) => {
  try {
    return new URL(raw?.trim() ?? "");
  } catch {
    return null;
  }
};

function publicHttps(url: URL | null) {
  if (!url || url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return !(host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.endsWith(".local") || host.endsWith(".vercel.app"));
}

/** First configured public https origin, or undefined. Used where a wrong guess would be unsafe. */
export function configuredSiteOrigin(env: Env = process.env): string | undefined {
  for (const key of KEYS) {
    const url = parse(env[key]);
    if (publicHttps(url)) return url!.origin;
  }
  return undefined;
}

export function canonicalSiteUrl(env: Env = process.env) {
  return configuredSiteOrigin(env) ?? FALLBACK_SITE_URL;
}

/**
 * The configured public origin matching this Host header, so a visitor stays on the domain they used.
 * The header only selects among configured https origins; it never becomes part of a URL by itself.
 */
export function siteOriginForHost(host: string | null, env: Env = process.env): string | undefined {
  const name = host?.trim().toLowerCase().replace(/:443$/, "");
  return trustedOrigins(env).find((origin) => origin.startsWith("https://") && new URL(origin).host === name)
    ?? configuredSiteOrigin(env);
}

/** Origins accepted for state-changing requests, in addition to same-origin. */
export function trustedOrigins(env: Env = process.env): string[] {
  const extra = (env.ADDITIONAL_SITE_ORIGINS ?? "").split(",").map(parse).filter(publicHttps) as URL[];
  const configured = KEYS.map((key) => parse(env[key])).filter((u): u is URL => !!u && u.origin !== "null");
  return [...new Set([...configured, ...extra].map((u) => u.origin))];
}
