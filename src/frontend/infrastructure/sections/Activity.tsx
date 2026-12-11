"use client";
import { useEffect, useState } from "react";
import { Activity, ChevronLeft, ChevronRight, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime } from "../client";
import { useInfra } from "../context";
import { Card, Drawer, Empty, ErrorBox, KV, PageHeader, SearchInput, StatusPill, Updated } from "../ui";

type Item = { at: string; source: string; server: string; severity: string; title: string; detail: string };
type Data = { items: Item[]; total: number; page: number; pageSize: number; pages: number };

const SRC_TH: Record<string, string> = { all: "ทุกแหล่ง", deploy: "Deploy", admin: "ศูนย์ควบคุม", incident: "เหตุการณ์", system: "ระบบ", backup: "Backup", sync: "Sync/HA", https: "HTTPS" };

function useDebounced<T>(v: T, ms: number): T {
  const [x, setX] = useState(v);
  useEffect(() => { const t = window.setTimeout(() => setX(v), ms); return () => window.clearTimeout(t); }, [v, ms]);
  return x;
}

export default function ActivitySection() {
  const [source, setSource] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [server, setServer] = useState("all");
  const [since, setSince] = useState("24h");
  const [qRaw, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Item | null>(null);
  const q = useDebounced(qRaw.slice(0, 80), 350);
  const d = useInfra<Data>("activity", { source, severity, server, since, q, page }, { interval: 60 });
  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };
  const exportCsv = () => {
    if (!d.data) return;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [["เวลา", "แหล่ง", "เครื่อง", "ระดับ", "หัวข้อ", "รายละเอียด"], ...d.data.items.map((i) => [i.at, i.source, i.server, i.severity, i.title, i.detail])];
    const blob = new Blob(["﻿" + rows.map((r) => r.map((c) => esc(String(c))).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `activity-${since}-p${page}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-4">
      <PageHeader title="บันทึกการทำงาน" subtitle="รวมเหตุการณ์จาก deploy, ศูนย์ควบคุม, การแจ้งเตือน, backup, sync และบริการหลัก (ซ่อนข้อมูลลับแล้ว)" actions={<Updated at={d.at} />} />
      <Card title="ตัวกรอง" icon={<Activity className="w-4 h-4" />} accent>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2"><SearchInput value={qRaw} onChange={set(setQ)} placeholder="ค้นหาข้อความ (สูงสุด 80 ตัวอักษร)" /></div>
          <select className={s.input} value={source} onChange={(e) => set(setSource)(e.target.value)} aria-label="แหล่งข้อมูล">
            {Object.entries(SRC_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className={s.input} value={severity} onChange={(e) => set(setSeverity)(e.target.value)} aria-label="ระดับ">
            <option value="all">ทุกระดับ</option><option value="info">ข้อมูล</option><option value="warning">คำเตือน</option><option value="error">ข้อผิดพลาด</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <select className={s.input} value={server} onChange={(e) => set(setServer)(e.target.value)} aria-label="เครื่อง">
              <option value="all">ทุกเครื่อง</option><option value="primary">PRIMARY</option><option value="secondary">SECONDARY</option>
            </select>
            <select className={s.input} value={since} onChange={(e) => set(setSince)(e.target.value)} aria-label="ช่วงเวลา">
              <option value="1h">1 ชม.</option><option value="6h">6 ชม.</option><option value="24h">24 ชม.</option><option value="7d">7 วัน</option>
            </select>
          </div>
        </div>
      </Card>
      <Card title={d.data ? `ผลลัพธ์ ${d.data.total.toLocaleString("th-TH")} รายการ` : "ผลลัพธ์"}
        action={<button type="button" className={cn(s.btn, s.btnSm)} onClick={exportCsv} disabled={!d.data?.items.length}><Download className="w-3.5 h-3.5" />CSV หน้านี้</button>}>
        {d.error && !d.data ? <ErrorBox message={d.error} onRetry={d.refresh} /> : !d.data ? <div className={cn(s.skeleton, "h-64")} /> : d.data.items.length === 0 ? (
          <Empty title="ไม่พบเหตุการณ์ตามเงื่อนไข" />
        ) : (
          <>
            <div className="overflow-x-auto -mx-1">
              <table className={s.table}>
                <thead><tr><th>เวลา</th><th>แหล่ง</th><th>ระดับ</th><th>หัวข้อ</th><th>รายละเอียด</th></tr></thead>
                <tbody>
                  {d.data.items.map((i, k) => (
                    <tr key={k} className={s.rowClickable} onClick={() => setSel(i)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setSel(i); }}>
                      <td className="whitespace-nowrap">{fmtDateTime(i.at)}</td>
                      <td>{SRC_TH[i.source] ?? i.source}</td>
                      <td><StatusPill status={i.severity === "error" ? "offline" : i.severity === "warning" ? "degraded" : "healthy"} label={i.severity} /></td>
                      <td className="max-w-[220px] truncate" title={i.title}>{i.title}</td>
                      <td className={cn("max-w-[420px] truncate text-xs", s.muted)}>{i.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between mt-3 text-sm">
              <span className={s.muted}>หน้า {d.data.page} / {d.data.pages}</span>
              <div className="flex gap-2">
                <button type="button" className={cn(s.btn, s.btnSm)} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="w-3.5 h-3.5" />ก่อนหน้า</button>
                <button type="button" className={cn(s.btn, s.btnSm)} disabled={page >= d.data.pages || page >= 50} onClick={() => setPage((p) => p + 1)}>ถัดไป<ChevronRight className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          </>
        )}
      </Card>
      <Drawer open={!!sel} title={sel?.title ?? ""} onClose={() => setSel(null)}>
        {sel && (
          <div className="space-y-4">
            <KV rows={[["เวลา", fmtDateTime(sel.at)], ["แหล่ง", SRC_TH[sel.source] ?? sel.source], ["เครื่อง", sel.server], ["ระดับ", sel.severity]]} />
            <pre className={cn(s.logBox, "p-3 whitespace-pre-wrap break-words text-xs")}>{sel.detail || "—"}</pre>
          </div>
        )}
      </Drawer>
    </div>
  );
}
