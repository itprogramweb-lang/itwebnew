"use client";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { Empty, ErrorBox, Notice, Skeleton } from "@/frontend/infrastructure/ui";
import { when } from "./data";

/** Standard loading / error / stale wrapper around a read result. */
export function Loaded<T>({ read, children }: { read: { data?: T; error?: string; at?: string; loading: boolean; reload: () => void }; children: (data: T) => ReactNode }) {
  if (!read.data) {
    if (read.error) return <ErrorBox message={read.error} onRetry={read.reload} />;
    return <div className="space-y-3" aria-busy="true"><Skeleton className="h-24" /><Skeleton className="h-40" /></div>;
  }
  return (
    <div className="space-y-4">
      {read.error && <Notice tone="warn" title="ข้อมูลอาจไม่เป็นปัจจุบัน">รีเฟรชไม่สำเร็จ: {read.error} · ข้อมูลที่เห็นอ่านเมื่อ {when(read.at)}</Notice>}
      {children(read.data)}
      <div className={cn("text-xs", s.muted)}>ข้อมูล ณ {when(read.at)}</div>
    </div>
  );
}

export function NotInstalled({ what }: { what: string }) {
  return (
    <Notice tone="block" title="ยังไม่ได้ติดตั้งตารางข้อมูล">
      {what}ต้องใช้ migration <code>supabase/round50_integration_studio.sql</code> ซึ่งเจ้าของระบบต้องอนุมัติและรันหลังตรวจสำรองข้อมูลแล้ว ระหว่างนี้ระบบ LINE ทำงานตามค่าบนเซิร์ฟเวอร์เหมือนเดิม
    </Notice>
  );
}

export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <Empty title={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className={s.table}>
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold mb-1">{label}</span>
      {children}
      {hint && <span className={cn("block text-xs mt-1", s.muted)}>{hint}</span>}
    </label>
  );
}
