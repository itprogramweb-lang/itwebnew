// Pure rules for the Infrastructure Overview (no framework imports; unit-tested with node --test).
// A summary is never "all normal" while any component is unchecked, unknown or older than its freshness limit.

export type Comp = { key: string; label: string; status: string; detail: string; source: string; observedAt: string | null; ageSeconds: number | null; count?: number };

export type Rank = 0 | 1 | 2 | 3;
/** 0 = failing, 1 = needs attention, 2 = not checked / stale, 3 = healthy. Lower sorts first. */
export function rank(status: string | null | undefined): Rank {
  switch (status) {
    case "offline": return 0;
    case "degraded": case "blocked": return 1;
    case "healthy": case "awaiting_authorization": return 3;
    default: return 2; // stale, unknown, not_configured, missing
  }
}

export const STALE_AFTER_SECONDS = 300;

export type Summary = {
  state: "ok" | "attention" | "failing" | "incomplete";
  failing: Comp[];
  attention: Comp[];
  unchecked: Comp[];
  healthy: number;
  total: number;
  telemetryStale: boolean;
};

export function summarize(comps: Comp[], telemetryAt: string | null | undefined, now: number): Summary {
  const t = telemetryAt ? Date.parse(telemetryAt) : NaN;
  const telemetryStale = !Number.isFinite(t) || (now > 0 && now - t > STALE_AFTER_SECONDS * 1000);
  const failing = comps.filter((c) => rank(c.status) === 0);
  const attention = comps.filter((c) => rank(c.status) === 1);
  const unchecked = comps.filter((c) => rank(c.status) === 2);
  const healthy = comps.filter((c) => rank(c.status) === 3).length;
  const state = failing.length ? "failing" : attention.length ? "attention" : unchecked.length || telemetryStale || comps.length === 0 ? "incomplete" : "ok";
  return { state, failing, attention, unchecked, healthy, total: comps.length, telemetryStale };
}

/** Group cards of the overview and the components each one summarises. */
export const GROUPS: { id: string; title: string; keys: string[]; page: string }[] = [
  { id: "g_hosts", title: "เครื่องหลักและเครื่องสำรอง", keys: ["website", "primary", "secondary"], page: "servers" },
  { id: "g_data", title: "ฐานข้อมูลและบริการ", keys: ["postgres", "supabase", "replication", "storage_sync"], page: "database" },
  { id: "g_backup", title: "Backup และการกู้คืน", keys: ["backup", "offhost_backup"], page: "backup" },
  { id: "g_deploy", title: "Deploy", keys: ["deployment"], page: "deploy" },
  { id: "g_domains", title: "โดเมนและ HTTPS", keys: ["certificate"], page: "domains" },
  { id: "g_alerts", title: "การแจ้งเตือน", keys: ["incidents"], page: "incidents" },
];

/** Worst status among a group's components; a group with no data is "unknown", never healthy. */
export function groupStatus(comps: Comp[]): string {
  if (!comps.length) return "unknown";
  const worst = comps.reduce((a, c) => (rank(c.status) < rank(a.status) ? c : a));
  return worst.status;
}

/**
 * The operator's order, except that cards with a problem move ahead of healthy ones (stable within each band),
 * so a failure is never below the fold because of a saved layout.
 */
export function orderWidgets(ids: string[], statusOf: (id: string) => string | null): { id: string; promoted: boolean }[] {
  const band = (id: string) => {
    const st = statusOf(id);
    if (st === null) return 3; // not a status card: keep with healthy cards
    return Math.min(rank(st), 3);
  };
  const withIndex = ids.map((id, i) => ({ id, i, b: band(id) }));
  const problems = withIndex.filter((x) => x.b < 2).sort((a, b) => a.b - b.b || a.i - b.i);
  const rest = withIndex.filter((x) => x.b >= 2);
  return [...problems.map((x) => ({ id: x.id, promoted: true })), ...rest.map((x) => ({ id: x.id, promoted: false }))];
}

/** Move one id within a list (drag-and-drop or keyboard), returning a new list. */
export function moveId(list: string[], from: string, to: string): string[] {
  const a = list.indexOf(from), b = list.indexOf(to);
  if (a < 0 || b < 0 || a === b) return list;
  const next = [...list];
  next.splice(a, 1);
  next.splice(b, 0, from);
  return next;
}
