// Pure policy helpers for the CT Infrastructure Command Center API.
// No framework imports: unit-tested directly with `node --test`.

export const READ_OPS = [
  "overview", "history", "servers", "logs", "timers", "deployment", "deploy.logs", "database", "backups", "ha",
  "security", "incidents", "activity", "docs", "settings", "jobs", "domains", "domain.check", "domain.preview", "domain.policy", "performance", "guard", "maintenance",
] as const;

export const ACTION_OPS = [
  "telemetry.refresh", "incident.ack", "deploy.check", "deploy.rollback", "backup.run", "backup.verify",
  "restore.verify", "cert.renew", "domain.add", "domain.remove", "domain.activate", "settings.set", "recovery.attest",
  "maintenance.window", "domain.policy.save", "domain.policy.apply", "domain.policy.rollback", "domain.policy.attest",
] as const;

/** Actions that need a TOTP verification from the last 15 minutes (re-checked by the broker). */
export const FRESH_MFA_OPS: ReadonlySet<string> = new Set([
  "deploy.check", "deploy.rollback", "backup.run", "backup.verify", "restore.verify", "cert.renew",
  "domain.add", "domain.remove", "domain.activate", "settings.set", "recovery.attest",
  "maintenance.window", "domain.policy.save", "domain.policy.apply", "domain.policy.rollback", "domain.policy.attest",
]);

export type ReadOp = (typeof READ_OPS)[number];
export type ActionOp = (typeof ACTION_OPS)[number];

export const MFA_MAX_AGE_SECONDS = 15 * 60;
export const MAX_ARGS_LENGTH = 2048;

export function isReadOp(op: string): op is ReadOp {
  return (READ_OPS as readonly string[]).includes(op);
}

export function isActionOp(op: string): op is ActionOp {
  return (ACTION_OPS as readonly string[]).includes(op);
}

export type JwtClaims = {
  sub?: string;
  aal?: string;
  exp?: number;
  amr?: { method?: string; timestamp?: number }[];
  session_id?: string;
};

/**
 * Decode (NOT verify) the payload of an access token. Callers must first have the
 * token validated by the auth server (supabase.auth.getUser) — this only reads the
 * signed claims of a token that is already known to be genuine.
 */
export function decodeJwtClaims(token: string): JwtClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[1].length > 8192) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = typeof atob === "function"
      ? decodeURIComponent(Array.from(atob(padded), (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""))
      : "";
    const value = JSON.parse(json) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as JwtClaims) : null;
  } catch {
    return null;
  }
}

export function hasAal2(claims: JwtClaims | null): boolean {
  return claims?.aal === "aal2";
}

export function isFreshTotp(claims: JwtClaims | null, nowSeconds: number, maxAge = MFA_MAX_AGE_SECONDS): boolean {
  if (!hasAal2(claims) || !Array.isArray(claims?.amr)) return false;
  return claims.amr.some((e) =>
    e && e.method === "totp" && typeof e.timestamp === "number" && Number.isFinite(e.timestamp) &&
    e.timestamp >= nowSeconds - maxAge && e.timestamp <= nowSeconds + 60);
}

/** Parse the `args` query/body value: a small flat JSON object only. */
export function parseArgs(raw: unknown): Record<string, unknown> | null {
  let value: unknown = raw;
  if (raw === null || raw === undefined || raw === "") return {};
  if (typeof raw === "string") {
    if (raw.length > MAX_ARGS_LENGTH) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  } else if (JSON.stringify(raw).length > MAX_ARGS_LENGTH) {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key)) return null;
    const ok = v === null || ["string", "number", "boolean"].includes(typeof v) ||
      (key === "thresholds" && v && typeof v === "object" && !Array.isArray(v) &&
        Object.entries(v as Record<string, unknown>).every(([k, n]) => /^[a-z_]{1,32}$/.test(k) && typeof n === "number"));
    if (!ok) return null;
    if (typeof v === "string" && v.length > 255) return null;
  }
  return value as Record<string, unknown>;
}

/** CSRF defence in depth for state-changing requests (the bearer token is already required). */
export function isAllowedOrigin(origin: string | null, host: string | null, trustedOrigins: string[]): boolean {
  if (!origin) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.origin === "null") return false;
  if (trustedOrigins.includes(parsed.origin)) return true;
  return !!host && parsed.host === host;
}

/** Client-side syntax check mirroring the broker (the broker remains authoritative). */
export function isPlausibleDomain(name: string): boolean {
  const n = name.trim().toLowerCase().replace(/\.$/, "");
  if (n.length < 4 || n.length > 253 || !/^[a-z0-9.-]+$/.test(n)) return false;
  const labels = n.split(".");
  return labels.length >= 2 && labels.every((l) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(l)) && !/^\d+$/.test(labels[labels.length - 1]);
}
