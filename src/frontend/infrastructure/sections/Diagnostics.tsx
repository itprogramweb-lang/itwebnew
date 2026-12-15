"use client";
import Link from "next/link";
import { useState } from "react";
import { AlertOctagon, CheckCircle2, ChevronDown, HelpCircle, RefreshCw, ShieldAlert, Stethoscope } from "lucide-react";
import { cn } from "@/lib/utils";
import { diagnose, type Finding, type Guard, type Overview } from "@/lib/infra/diagnostics";
import s from "../infra.module.css";
import { STATUS_TH } from "../client";
import { useInfra } from "../context";
import { SECTIONS, sectionPath } from "../sections";
import type { SectionId } from "../context";
import { rank } from "../overviewModel";
import { ErrorBox, LoadingCards, Notice, PageHeader, Seg, StatusPill, Updated } from "../ui";

const VERDICT: Record<Finding["verdict"], [string, string]> = { problem: ["degraded", "พบสัญญาณผิดปกติ"], unknown: ["unknown", "ข้อมูลไม่พอ"], ok: ["healthy", "ไม่พบสัญญาณ"] };
const ORDER: Record<Finding["verdict"], number> = { problem: 0, unknown: 1, ok: 2 };
type Filter = "all" | "action" | "ok" | "unknown";

/** Health check: every component counted as passed, warning, failed or not checked; problems first; evidence on demand. */
export default function Diagnostics() {
  const { data, error, at, refresh } = useInfra<Overview>("overview", undefined, { interval: null });
  const guard = useInfra<Guard>("guard", undefined, { interval: null });
  const [filter, setFilter] = useState<Filter>("all");
  if (!data) return error ? <ErrorBox message={`วินิจฉัยไม่ได้: ${error}`} onRetry={refresh} /> : <LoadingCards />;
  const findings = diagnose(data, guard.data).sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict]);
  const comps = data.components;
  const counts = {
    passed: comps.filter((c) => rank(c.status) === 3).length,
    warning: comps.filter((c) => rank(c.status) === 1).length,
    failed: comps.filter((c) => rank(c.status) === 0).length,
    unchecked: comps.filter((c) => rank(c.status) === 2).length,
  };
  const shown = findings.filter((f) => filter === "all" || (filter === "action" ? f.verdict === "problem" : f.verdict === filter));
  const groups = [...new Set(shown.map((f) => f.section))];
  const tiles: { k: keyof typeof counts; label: string; status: string; icon: typeof CheckCircle2 }[] = [
    { k: "passed", label: "ผ่าน", status: "healthy", icon: CheckCircle2 }, { k: "warning", label: "เตือน", status: "degraded", icon: ShieldAlert },
    { k: "failed", label: "ขัดข้อง", status: "offline", icon: AlertOctagon }, { k: "unchecked", label: "ยังไม่ได้ตรวจ / ข้อมูลเก่า", status: "stale", icon: HelpCircle },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="ตรวจสุขภาพระบบ" icon={<Stethoscope className="w-5 h-5" />} subtitle="ตรวจด้วยกฎจากข้อมูลจริงล่าสุด ไม่ใช้ AI และไม่เปลี่ยนแปลงระบบ"
        actions={<><Updated at={at} label="ตรวจเมื่อ" /><button type="button" className={s.btn} onClick={refresh}><RefreshCw className="w-4 h-4" />ตรวจใหม่</button></>} />
      {error && <Notice tone="warn" title="ข้อมูลอาจไม่เป็นปัจจุบัน">{error}</Notice>}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.k} className={cn(s.kpi, "!p-4")} data-status={t.status}>
            <div className={cn("text-xs flex items-center gap-1.5", s.muted)}><t.icon className={cn("w-4 h-4", s.statusText)} aria-hidden />{t.label}</div>
            <div className={cn(s.metricValue, "mt-1")}>{counts[t.k]}</div>
            <div className={cn("text-[11px] mt-0.5", s.muted)}>จาก {comps.length} ระบบที่ตรวจ</div>
          </div>
        ))}
      </div>
      {counts.failed + counts.warning > 0 && (
        <section className={s.alertBar} style={{ color: counts.failed ? "var(--ic-bad)" : "var(--ic-warn)", background: counts.failed ? "var(--ic-bad-soft)" : "var(--ic-warn-soft)" }} aria-label="ต้องดำเนินการก่อน">
          <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="text-sm"><div className="font-bold">ต้องดำเนินการก่อน</div>
            <ul className={cn("text-xs mt-1 space-y-0.5", s.text2)}>{comps.filter((c) => rank(c.status) < 2).sort((a, b) => rank(a.status) - rank(b.status)).map((c) => <li key={c.key}>{c.label}: {c.detail || STATUS_TH[c.status]}</li>)}</ul>
          </div>
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Seg label="กรองผลตรวจ" value={filter} onChange={setFilter} options={[
          { value: "all", label: `ทั้งหมด (${findings.length})` }, { value: "action", label: `ต้องดำเนินการ (${findings.filter((f) => f.verdict === "problem").length})` },
          { value: "unknown", label: `ข้อมูลไม่พอ (${findings.filter((f) => f.verdict === "unknown").length})` }, { value: "ok", label: `ผ่าน (${findings.filter((f) => f.verdict === "ok").length})` },
        ]} />
        <span className={cn("text-xs", s.muted)}>กดที่หัวข้อเพื่อดูหลักฐานและขั้นตอน</span>
      </div>
      {groups.map((sec) => (
        <section key={sec} aria-label={SECTIONS.find((x) => x.id === sec)?.label ?? sec}>
          <h3 className={cn("text-xs font-bold mb-2 flex items-center gap-2", s.muted)}>{SECTIONS.find((x) => x.id === sec)?.label ?? sec}
            <Link className={cn("font-semibold", s.accentText)} href={sectionPath(sec as SectionId)}>เปิดหน้า →</Link></h3>
          <div className="space-y-2">
            {shown.filter((f) => f.section === sec).map((f) => (
              <details key={f.id} className={cn(s.card, s.disclosure, "!p-0")} open={f.verdict === "problem"} data-status={VERDICT[f.verdict][0]}>
                <summary className={s.disclosureHead}>
                  <span className={s.compDot} aria-hidden />
                  <span className="flex-1 min-w-0 text-sm font-semibold">{f.title}</span>
                  <StatusPill status={VERDICT[f.verdict][0]} label={VERDICT[f.verdict][1]} />
                  <ChevronDown className={cn("w-4 h-4 shrink-0", s.muted, s.disclosureChev)} aria-hidden />
                </summary>
                <div className="px-4 pb-4">
                  <div className="text-xs font-semibold mb-1">หลักฐาน</div>
                  <ul className={cn("text-xs space-y-0.5", s.muted)}>{f.evidence.map((e) => <li key={e} className="break-words">• {e}</li>)}</ul>
                  {f.verdict !== "ok" && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 text-sm">
                      <div><div className="font-semibold text-xs mb-1">สาเหตุที่เป็นไปได้ (ยังไม่ใช่ข้อสรุป)</div><ul className={cn("list-disc ml-4", s.text2)}>{f.causes.map((c) => <li key={c}>{c}</li>)}</ul></div>
                      <div><div className="font-semibold text-xs mb-1">ขั้นตอนที่แนะนำ</div><ul className={cn("list-disc ml-4", s.text2)}>{f.actions.map((c) => <li key={c}>{c}</li>)}</ul></div>
                      <div className={cn("text-xs sm:col-span-2", s.muted)}>ข้อควรระวัง: {f.safety}</div>
                    </div>
                  )}
                </div>
              </details>
            ))}
          </div>
        </section>
      ))}
      {shown.length === 0 && <p className={cn("text-sm text-center py-8", s.muted)}>ไม่มีผลตรวจในตัวกรองนี้</p>}
      <p className={cn("text-xs", s.muted)}>ข้อมูลชุดนี้ตรวจ DNS, Nginx, เครือข่าย และการส่งแจ้งเตือนไม่ได้ ให้ใช้หน้าโดเมน บันทึกการทำงาน และหน้า Telegram ตามลำดับ</p>
    </div>
  );
}
