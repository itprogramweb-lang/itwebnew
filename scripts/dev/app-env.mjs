// Environment for running the app against the synthetic backend. Every variable the app knows about
// is defined here (empty if unused) so values from a developer's .env files can never leak in.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

export function appEnv(root, { supabaseUrl, anonKey, serviceKey, siteUrl }) {
  const names = [...readFileSync(`${root}/.env.example`, "utf8").matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
  return {
    ...Object.fromEntries(names.map((n) => [n, ""])),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    NEXT_PUBLIC_SITE_URL: siteUrl, SITE_URL: siteUrl, APP_URL: siteUrl,
    INTEGRATION_VAULT_KEY: randomBytes(32).toString("base64"),
    ITWEB_INFRA_BROKER_SOCKET: "/nonexistent/broker.sock",
    ITWEB_NOTIFY_SOCKET: "/nonexistent/notify.sock",
  };
}
