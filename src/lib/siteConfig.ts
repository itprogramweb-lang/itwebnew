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

/** The cookie/storage key Supabase derives from the configured URL. Pinned explicitly so that using the gateway
 * through another origin (below) keeps the same session cookie and nobody is signed out. */
export function supabaseStorageKey(configured: string): string {
  return `sb-${new URL(configured).hostname.split(".")[0]}-auth-token`;
}

/**
 * The Supabase URL a browser should call. When the configured gateway is the website's own origin (the gateway is
 * served by the same web server under /auth/v1, /rest/v1, /storage/v1), the browser uses the origin it is on, so a
 * visitor on a domain never needs the raw IP. Otherwise the configured URL is used unchanged.
 *
 * Off unless `encryptedToOrigin` is true (NEXT_PUBLIC_SAME_ORIGIN_GATEWAY=1): sign-in sends passwords and TOTP codes
 * to this URL, and a reverse proxy in front of a domain may forward to this server over plain HTTP. Turn it on only
 * when every served domain is encrypted all the way to this server.
 */
export function browserSupabaseUrl(configured: string, site: string | undefined, here: { origin: string; protocol: string } | null, encryptedToOrigin = false): string {
  if (!encryptedToOrigin) return configured;
  try {
    const gateway = new URL(configured);
    const siteUrl = site ? new URL(site) : null;
    if (!here || !siteUrl || here.protocol !== "https:" || gateway.origin !== siteUrl.origin || gateway.protocol !== "https:") return configured;
    const pathname = gateway.pathname.replace(/\/+$/, "");
    return here.origin + pathname;
  } catch {
    return configured;
  }
}

const STORAGE_PUBLIC = "/storage/v1/object/public/";

/**
 * Public Storage links saved as absolute URLs on the gateway origin become root-relative, so the same content works
 * on every domain the site is served from (and with direct IP access switched off). Only exact
 * "<configured gateway origin>/storage/v1/object/public/" prefixes change; any other URL is left as it is.
 */
export function relativizeMediaUrl(value: string, env: Env = process.env): string {
  const prefixes = mediaPrefixes(env);
  if (!prefixes.length || !value.includes(STORAGE_PUBLIC)) return value;
  let out = value;
  for (const p of prefixes) out = out.split(p).join(STORAGE_PUBLIC);
  return out;
}

function mediaPrefixes(env: Env): string[] {
  const site = configuredSiteOrigin(env);
  const gw = parse(env.NEXT_PUBLIC_SUPABASE_URL);
  // Only when the gateway is served by the website itself: otherwise a relative link would point at the wrong server.
  if (!gw || !site || gw.origin !== site) return [];
  const origins = new Set([gw.origin, ...trustedOrigins(env)]);
  return [...origins].map((o) => o + STORAGE_PUBLIC);
}

/** Applies relativizeMediaUrl to every string inside plain JSON data (rows, nested objects, HTML bodies). */
export function relativizeMedia<T>(data: T, env: Env = process.env): T {
  if (!mediaPrefixes(env).length) return data;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return relativizeMediaUrl(v, env);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(data) as T;
}
