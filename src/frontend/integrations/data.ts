"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export type ApiResult<T> = { ok: true; data: T; at?: string } | { ok: false; error: string; message: string };

export async function api<T>(method: "GET" | "POST", op: string, args: Record<string, unknown> = {}): Promise<ApiResult<T>> {
  const { data } = await createBrowserSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "unauthorized", message: "session หมดอายุ กรุณาเข้าสู่ระบบใหม่" };
  const url = new URL(`/api/admin/integrations/${encodeURIComponent(op)}`, window.location.origin);
  if (method === "GET" && Object.keys(args).length) url.searchParams.set("args", JSON.stringify(args));
  try {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
      body: method === "POST" ? JSON.stringify({ args, confirmed: true }) : undefined,
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { data?: T; at?: string; error?: string; message?: string };
    if (!res.ok) return { ok: false, error: body.error ?? `http_${res.status}`, message: body.message ?? `เกิดข้อผิดพลาด (HTTP ${res.status})` };
    return { ok: true, data: body.data as T, at: body.at };
  } catch {
    return { ok: false, error: "network", message: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" };
  }
}

export type Confirm = {
  op: string;
  args?: Record<string, unknown>;
  title: string;
  description: string;
  fresh?: boolean;
  danger?: boolean;
  onDone?: (data: unknown) => void;
};

export type StudioCtx = { refreshKey: number; confirm: (c: Confirm) => void; toast: (msg: string, ok?: boolean) => void };
export const StudioContext = createContext<StudioCtx | null>(null);
export function useStudio() {
  const c = useContext(StudioContext);
  if (!c) throw new Error("StudioContext missing");
  return c;
}

/** Loads one read operation; keeps the last good data (and says when it was read) if a refresh fails. */
export function useRead<T>(op: string, args: Record<string, unknown> = {}) {
  const { refreshKey } = useStudio();
  const [state, setState] = useState<{ data?: T; error?: string; at?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(args);
  useEffect(() => {
    let cancelled = false;
    void api<T>("GET", op, JSON.parse(key) as Record<string, unknown>).then((r) => {
      if (cancelled) return;
      setState((cur) => (r.ok ? { data: r.data, at: r.at, loading: false } : { data: cur.data, at: cur.at, error: r.message, loading: false }));
    });
    return () => { cancelled = true; };
  }, [op, key, tick, refreshKey]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

export const when = (iso: unknown) => (typeof iso === "string" && iso ? new Date(iso).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "—");
