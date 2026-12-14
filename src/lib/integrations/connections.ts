import "server-only";

// Web-managed connection settings. Stored in integration_settings ("conn.<id>"), secrets sealed with the existing
// vault key. Resolution order per connection: a saved web configuration wins (enabled or not); only when none was ever
// saved does the server environment apply, so a disabled or reset connection can never fall back to an old env value.
import { createSupabaseAdminClient } from "@/lib/supabaseAdmin";
import { CONNECTIONS, missingFields, type ConnectionId } from "./connectionsPolicy";
import { isMissingSchema, vaultKey } from "./store";
import { open, seal, type Sealed } from "./vault";

export type StoredConnection = {
  enabled: boolean;
  plain: Record<string, string>;
  secrets: Record<string, Sealed & { last4: string; set_at: string }>;
  updated_at: string;
  last_test?: { ok: boolean; status: string; at: string } | null;
  applied?: { at: string; status: string } | null;
};
export type Resolved = { source: "web" | "env" | "none"; enabled: boolean; values: Record<string, string> };

const CACHE_MS = 15_000;
const cache = new Map<ConnectionId, { at: number; value: Resolved }>();
export const forget = (id?: ConnectionId) => (id ? cache.delete(id) : cache.clear());

export const sealContext = (id: ConnectionId, field: string) => `conn:${id}:${field}`;
export const settingKey = (id: ConnectionId, previous = false) => `conn.${id}${previous ? ".previous" : ""}`;

export async function loadStored(id: ConnectionId, previous = false): Promise<{ state: "ok" | "not_installed" | "error"; value: StoredConnection | null }> {
  try {
    const { data, error } = await createSupabaseAdminClient().from("integration_settings").select("value").eq("key", settingKey(id, previous)).maybeSingle();
    if (error) return { state: isMissingSchema(error) ? "not_installed" : "error", value: null };
    return { state: "ok", value: (data?.value as StoredConnection | undefined) ?? null };
  } catch {
    return { state: "error", value: null };
  }
}

function fromEnv(id: ConnectionId): Resolved {
  const values: Record<string, string> = {};
  for (const [field, name] of Object.entries(CONNECTIONS[id].env)) {
    const v = process.env[name]?.trim();
    if (v) values[field] = v;
  }
  return Object.keys(values).length ? { source: "env", enabled: true, values } : { source: "none", enabled: false, values };
}

export function unseal(id: ConnectionId, stored: StoredConnection): Record<string, string> | null {
  const key = vaultKey();
  if (!key) return null;
  const out: Record<string, string> = { ...stored.plain };
  try {
    for (const [field, s] of Object.entries(stored.secrets ?? {})) out[field] = open(key, s, sealContext(id, field));
  } catch {
    return null;
  }
  return out;
}

/** Values for runtime use. Never sent to a browser. */
export async function resolveConnection(id: ConnectionId): Promise<Resolved> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const stored = await loadStored(id);
  let value: Resolved;
  if (stored.state === "ok" && stored.value) {
    const values = stored.value.enabled ? unseal(id, stored.value) : null;
    if (stored.value.enabled && !values) console.warn("[integrations] connection could not be unsealed", { id });
    value = { source: "web", enabled: !!(stored.value.enabled && values), values: stored.value.enabled && values ? values : {} };
  } else if (stored.state === "error") {
    value = { source: "none", enabled: false, values: {} }; // fail closed: do not guess between web and env
  } else {
    value = fromEnv(id);
  }
  cache.set(id, { at: Date.now(), value });
  return value;
}

/** Shortcut: one value of an enabled connection, or null. */
export async function connectionValue(id: ConnectionId, field: string): Promise<string | null> {
  const r = await resolveConnection(id);
  return r.enabled ? r.values[field] ?? null : null;
}

export function publicView(id: ConnectionId, stored: StoredConnection | null, env: Resolved) {
  const spec = CONNECTIONS[id];
  const secretKeys = Object.keys(stored?.secrets ?? {});
  return {
    id, title: spec.title, note: spec.note,
    fields: spec.fields.map((f) => ({
      ...f,
      value: f.secret ? null : stored?.plain?.[f.key] ?? "",
      set: f.secret ? secretKeys.includes(f.key) : !!stored?.plain?.[f.key],
      last4: f.secret ? stored?.secrets?.[f.key]?.last4 ?? null : null,
      setAt: f.secret ? stored?.secrets?.[f.key]?.set_at ?? null : null,
    })),
    exists: !!stored, enabled: !!stored?.enabled, updatedAt: stored?.updated_at ?? null,
    missing: stored ? missingFields(id, stored.plain ?? {}, secretKeys) : spec.fields.filter((f) => f.required).map((f) => f.label),
    lastTest: stored?.last_test ?? null, applied: stored?.applied ?? null,
    envFallback: !stored && env.source === "env",
  };
}

export function sealSecrets(id: ConnectionId, secrets: Record<string, string>) {
  const key = vaultKey();
  if (!key) throw new Error("vault_not_configured");
  const at = new Date().toISOString();
  return Object.fromEntries(Object.entries(secrets).map(([field, v]) => [field, { ...seal(key, v, sealContext(id, field)), last4: v.slice(-4), set_at: at }]));
}
