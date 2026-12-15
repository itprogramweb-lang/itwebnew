"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { infraGet, type ApiResult } from "./client";

export type SectionId =
  | "overview" | "servers" | "domains" | "deploy" | "database" | "backup" | "ha"
  | "security" | "incidents" | "notifications" | "diagnostics" | "developer" | "performance" | "maintenance" | "automation" | "activity" | "docs" | "settings";

export type ActionDef = {
  op: string;
  args?: Record<string, unknown>;
  title: string;
  description: string;
  impact?: string[];
  danger?: boolean;
  fresh?: boolean;
  confirmWord?: string;
  onDone?: (data: unknown) => void;
};

export type Prefs = {
  theme: "light" | "dark" | "system";
  density: "comfortable" | "compact";
  range: "1h" | "6h" | "24h" | "48h" | "7d" | "30d";
  refreshSeconds: number;
  widgets: { id: string; visible: boolean }[];
  /** Overview layout: how much each card shows. */
  view: "compact" | "standard" | "detailed";
};

/** Overview cards, in their default order. Group cards (g_*) are the status groups; the rest span the full width. */
export const DEFAULT_WIDGETS = ["topology", "g_hosts", "g_data", "g_backup", "g_deploy", "g_domains", "g_alerts", "resources", "activity", "quick"];

export type InfraCtx = {
  refreshKey: number;
  refreshSeconds: number;
  now: number;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  navigate: (s: SectionId, hash?: string) => void;
  runAction: (a: ActionDef) => void;
  toast: (msg: string, tone?: "ok" | "bad" | "info") => void;
  refresh: () => void;
};

export const InfraContext = createContext<InfraCtx | null>(null);

export function useInfraCtx(): InfraCtx {
  const c = useContext(InfraContext);
  if (!c) throw new Error("InfraContext missing");
  return c;
}

export type Loaded<T> = {
  data?: T;
  error?: string;
  status?: number;
  loading: boolean;
  at?: number;
  refresh: () => void;
};

/** Polls a read operation; pauses while the tab is hidden; keeps the last good data on error. */
export function useInfra<T>(op: string, args?: Record<string, unknown>, opts?: { interval?: number | null; enabled?: boolean }): Loaded<T> {
  const ctx = useInfraCtx();
  const [state, setState] = useState<Omit<Loaded<T>, "refresh">>({ loading: true });
  const [tick, setTick] = useState(0);
  const argsKey = JSON.stringify(args ?? {});
  const interval = opts?.interval === undefined ? ctx.refreshSeconds : opts.interval;
  const enabled = opts?.enabled !== false;
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let inflight = false; // a slow read is never overlapped by the next poll, so an older answer cannot replace a newer one
    const load = async () => {
      if (inflight) return;
      inflight = true;
      let r: ApiResult<T>;
      try {
        r = await infraGet<T>(op, JSON.parse(argsKey) as Record<string, unknown>);
      } finally {
        inflight = false;
      }
      if (cancelled) return;
      setState((s) => (r.ok
        ? { data: r.data, loading: false, at: Date.now(), status: r.status }
        : { data: s.data, error: r.message, status: r.status, loading: false, at: s.at }));
    };
    void load();
    const iv = interval ? window.setInterval(() => { if (!document.hidden) void load(); }, interval * 1000) : undefined;
    const onVis = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      if (iv) window.clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [op, argsKey, interval, enabled, tick, ctx.refreshKey]);
  return { ...state, refresh: () => setTick((t) => t + 1) };
}
