"use client";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { diagnose, type Finding, type Guard, type Overview } from "@/lib/infra/diagnostics";
import s from "../infra.module.css";
import { useInfra } from "../context";
import { sectionPath } from "../sections";
import type { SectionId } from "../context";
import { Card, ErrorBox, LoadingCards, Notice, StatusPill, Updated } from "../ui";

const VERDICT: Record<Finding["verdict"], [string, string]> = { problem: ["degraded", "พบสัญญาณผิดปกติ"], unknown: ["unknown", "ข้อมูลไม่พอ"], ok: ["healthy", "ไม่พบสัญญาณ"] };

export default function Diagnostics() {
  const { data, error, at, refresh } = useInfra<Overview>("overview", undefined, { interval: null });
  const guard = useInfra<Guard>("guard", undefined, { interval: null });
  if (!data) return error ? <ErrorBox message={`วินิจฉัยไม่ได้: ${error}`} onRetry={refresh} /> : <LoadingCards />;
  const findings = diagnose(data, guard.data);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn("text-sm", s.muted)}>ตรวจด้วยกฎจากข้อมูลจริงล่าสุด ไม่ใช้ AI และไม่เปลี่ยนแปลงระบบ · <Updated at={at} label="ตรวจเมื่อ" /></p>
        <button type="button" className={s.btn} onClick={refresh}><RefreshCw className="w-4 h-4" />วินิจฉัยใหม่</button>
      </div>
      {error && <Notice tone="warn" title="ข้อมูลอาจไม่เป็นปัจจุบัน">{error}</Notice>}
      {findings.map((f) => (
        <Card key={f.id} title={f.title} action={<StatusPill status={VERDICT[f.verdict][0]} label={VERDICT[f.verdict][1]} />}>
          <ul className={cn("text-xs space-y-0.5", s.muted)}>{f.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
          {f.verdict !== "ok" && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 text-sm">
              <div><div className="font-semibold text-xs mb-1">สาเหตุที่เป็นไปได้ (ยังไม่ใช่ข้อสรุป)</div><ul className={cn("list-disc ml-4", s.text2)}>{f.causes.map((c) => <li key={c}>{c}</li>)}</ul></div>
              <div><div className="font-semibold text-xs mb-1">ขั้นตอนที่แนะนำ</div><ul className={cn("list-disc ml-4", s.text2)}>{f.actions.map((c) => <li key={c}>{c}</li>)}</ul></div>
              <div className={cn("text-xs sm:col-span-2", s.muted)}>ข้อควรระวัง: {f.safety} · <Link className={cn("font-semibold underline", s.accentText)} href={sectionPath(f.section as SectionId)}>เปิดหน้าที่เกี่ยวข้อง</Link></div>
            </div>
          )}
        </Card>
      ))}
      <p className={cn("text-xs", s.muted)}>ข้อมูลชุดนี้ตรวจ DNS, Nginx, เครือข่าย และการส่งแจ้งเตือนไม่ได้ ให้ใช้หน้าโดเมน บันทึกการทำงาน และหน้า Telegram ตามลำดับ</p>
    </div>
  );
}
