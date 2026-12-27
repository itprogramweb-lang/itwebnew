"use client";
import { useState } from "react";
import { Bell, BellOff, CheckCheck, History, Mail, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { STATUS_TH, fmtDateTime } from "../client";
import { useInfra, useInfraCtx, type SectionId } from "../context";
import { Card, Empty, ErrorBox, KV, LoadingCards, Notice, PageHeader, SearchInput, Seg, StatusPill, Updated } from "../ui";

type Incident = { id: string; key: string; severity: string; server: string; title: string; detail: string; status: string; openedAt: string; resolvedAt: string | null; ackBy: string | null; ackAt: string | null };
type Data = {
  items: Incident[];
  systemdFailures: { unit: string; occurredAt: string; category: string }[];
  rules: Record<string, number>;
  external: { line: string; email: string; note: string };
};

const RULE_TH: Record<string, [string, string]> = {
  cpu_pct: ["CPU สูงต่อเนื่อง", "%"], mem_pct: ["RAM สูงต่อเนื่อง", "%"], disk_pct: ["ดิสก์ใกล้เต็ม", "%"], backup_max_age_h: ["backup เก่าเกิน", "ชม."],
  repl_lag_s: ["replication lag เกิน", "วินาที"], cert_min_h: ["ใบรับรองเหลือน้อยกว่า", "ชม."],
};

type Level = "critical" | "warning" | "info";
const level = (sev: string): Level => (sev === "critical" || sev === "high" ? "critical" : sev === "warning" || sev === "medium" ? "warning" : "info");
const LEVEL_ORDER: Record<Level, number> = { critical: 0, warning: 1, info: 2 };
/** The page that shows the system an incident rule watches. */
const KEY_PAGE = (key: string): SectionId | null =>
  /repl|secondary|standby/.test(key) ? "ha" : /backup/.test(key) ? "backup" : /cert|tls|domain/.test(key) ? "domains" : /deploy|release/.test(key) ? "deploy"
    : /disk|cpu|mem|load/.test(key) ? "performance" : /web|site|app|http/.test(key) ? "servers" : /db|postgres|supabase|storage/.test(key) ? "database" : null;

export default function Incidents() {
  const ctx = useInfraCtx();
  const d = useInfra<Data>("incidents");
  const [filter, setFilter] = useState<"open" | "resolved" | "all">("open");
  const [sev, setSev] = useState<"all" | Level>("all");
  const [q, setQ] = useState("");
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={4} />;
  const x = d.data;
  const term = q.trim().toLowerCase();
  const items = x.items
    .filter((i) => filter === "all" || (filter === "resolved" ? i.status === "resolved" : i.status !== "resolved"))
    .filter((i) => sev === "all" || level(i.severity) === sev)
    .filter((i) => !term || `${i.title} ${i.detail} ${i.server} ${i.key}`.toLowerCase().includes(term))
    .sort((a, b) => Number(a.status === "resolved") - Number(b.status === "resolved") || LEVEL_ORDER[level(a.severity)] - LEVEL_ORDER[level(b.severity)] || Date.parse(b.openedAt) - Date.parse(a.openedAt));
  const openCount = x.items.filter((i) => i.status !== "resolved").length;
  const count = (l: Level) => x.items.filter((i) => i.status !== "resolved" && level(i.severity) === l).length;
  return (
    <div className="space-y-4">
      <PageHeader title="การแจ้งเตือนและเหตุการณ์" subtitle="ระบบประเมินกฎทุก 1 นาที — เปิดเหตุการณ์เมื่อผิดปกติ 2 รอบติดกัน และปิดเองเมื่อกลับเป็นปกติ"
        actions={<Updated at={d.at} />} />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {([["critical", "Critical", "offline"], ["warning", "Warning", "degraded"], ["info", "Info", "awaiting_authorization"]] as [Level, string, string][]).map(([l, label, st]) => (
          <button key={l} type="button" className={s.kpi} data-status={count(l) ? st : "healthy"} aria-pressed={sev === l} onClick={() => setSev(sev === l ? "all" : l)}>
            <span className={cn("text-[11px] font-medium flex items-center gap-1", s.muted)}><span className={s.kpiDot} aria-hidden />{label} · เปิดอยู่</span>
            <span className={cn(s.kpiValue, "mt-1 block")}>{count(l)}</span>
          </button>
        ))}
        <div className={s.kpi} data-status="healthy">
          <span className={cn("text-[11px] font-medium flex items-center gap-1", s.muted)}><span className={s.kpiDot} aria-hidden />คลี่คลายแล้ว</span>
          <span className={cn(s.kpiValue, "mt-1 block")}>{x.items.filter((i) => i.status === "resolved").length}</span>
        </div>
      </div>
      <Card title="เหตุการณ์" icon={<Bell className="w-4 h-4" />} accent
        action={<div className="flex flex-wrap items-center gap-2 justify-end">
          <Seg label="สถานะเหตุการณ์" value={filter} onChange={setFilter} options={[{ value: "open", label: `เปิดอยู่ (${openCount})` }, { value: "resolved", label: "แก้ไขแล้ว" }, { value: "all", label: "ทั้งหมด" }]} />
          <Seg label="ระดับ" value={sev} onChange={setSev} options={[{ value: "all", label: "ทุกระดับ" }, { value: "critical", label: "Critical" }, { value: "warning", label: "Warning" }, { value: "info", label: "Info" }]} />
        </div>}>
        <div className="mb-3 max-w-sm"><SearchInput value={q} onChange={setQ} placeholder="ค้นหาเหตุการณ์ ระบบ หรือรายละเอียด" /></div>
        {items.length === 0 ? (
          <Empty title={filter === "open" ? "ไม่มีเหตุการณ์ที่เปิดอยู่" : "ยังไม่มีเหตุการณ์ที่บันทึก"}>ทุกกฎด้านล่างอยู่ในเกณฑ์ปกติ ณ การประเมินล่าสุด</Empty>
        ) : (
          <ol className={s.timeline}>
            {items.map((i) => (
              <li key={i.id} className={cn(s.timelineItem, "flex-wrap justify-between")} data-status={i.status === "resolved" ? "healthy" : level(i.severity) === "critical" ? "offline" : level(i.severity) === "warning" ? "degraded" : "awaiting_authorization"}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={i.severity === "critical" || i.severity === "high" ? "offline" : "degraded"} label={i.severity} />
                    <StatusPill status={i.status === "resolved" ? "healthy" : i.status === "acknowledged" ? "awaiting_authorization" : "degraded"} label={STATUS_TH[i.status] ?? i.status} />
                    <span className="text-sm font-semibold">{i.title}</span>
                  </div>
                  <div className={cn("text-xs mt-1", s.text2)}>{i.detail}</div>
                  <div className={cn("text-[11px] mt-1", s.muted)}>
                    {i.server} · เปิด {fmtDateTime(i.openedAt)}{i.ackAt && ` · รับทราบโดย ${i.ackBy} ${fmtDateTime(i.ackAt)}`}{i.resolvedAt && ` · คลี่คลาย ${fmtDateTime(i.resolvedAt)}`}
                    {KEY_PAGE(i.key) && <> · <button type="button" className={cn("font-semibold underline-offset-2 hover:underline", s.accentText)} onClick={() => ctx.navigate(KEY_PAGE(i.key)!)}>ดูระบบที่เกี่ยวข้อง</button></>}
                  </div>
                </div>
                {i.status === "open" && (
                  <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({
                    op: "incident.ack", args: { id: i.id }, title: "รับทราบเหตุการณ์", description: `บันทึกว่าคุณรับทราบ “${i.title}” แล้ว (เหตุการณ์จะปิดเองเมื่อระบบกลับเป็นปกติ)`, onDone: () => d.refresh(),
                  })}><CheckCheck className="w-3.5 h-3.5" />รับทราบ</button>
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="กฎการแจ้งเตือนที่ใช้งาน">
          <KV rows={[
            ...Object.entries(x.rules).map(([k, v]) => [RULE_TH[k]?.[0] ?? k, `${v} ${RULE_TH[k]?.[1] ?? ""}`] as [string, string]),
            ["เว็บไซต์ตอบไม่ได้", "HTTP ไม่สำเร็จ 2 รอบติดกัน"], ["งาน backup/deploy ล้มเหลว", "ทันทีที่พบ"], ["เครื่องสำรอง/replication ผิดปกติ", "ตามรายงาน ha-monitor"],
          ]} />
          <button type="button" className={cn(s.btn, s.btnSm, "mt-3")} onClick={() => ctx.navigate("settings")}>ปรับเกณฑ์</button>
        </Card>
        <Card title="ช่องทางแจ้งเตือนภายนอก" icon={<BellOff className="w-4 h-4" />}>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center justify-between"><span className="flex items-center gap-2"><MessageCircle className="w-4 h-4" />LINE</span><StatusPill status={x.external.line} /></li>
            <li className="flex items-center justify-between"><span className="flex items-center gap-2"><Mail className="w-4 h-4" />อีเมล</span><StatusPill status={x.external.email} /></li>
          </ul>
          <div className="mt-3"><Notice tone="info">{x.external.note}</Notice></div>
        </Card>
        <Card title="บริการ systemd ที่เคยล้มเหลว" icon={<History className="w-4 h-4" />}>
          {x.systemdFailures.length === 0 ? <Empty title="ไม่มีประวัติ" /> : (
            <ul className="space-y-1.5 text-sm max-h-72 overflow-y-auto">
              {x.systemdFailures.slice(0, 20).map((f, i) => (
                <li key={i} className="flex items-start justify-between gap-2"><span className={cn("truncate", s.mono)} title={f.unit}>{f.unit}</span><span className={cn("text-xs whitespace-nowrap", s.muted)}>{fmtDateTime(f.occurredAt)}</span></li>
              ))}
            </ul>
          )}
          <p className={cn("text-[11px] mt-2", s.muted)}>จาก telemetry (ประวัติก่อนเปิดศูนย์ควบคุม)</p>
        </Card>
      </div>
    </div>
  );
}
