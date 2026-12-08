"use client";
import { useState } from "react";
import { CalendarClock, Loader2, PlayCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime, fmtDuration } from "../client";
import { useInfra, useInfraCtx, type ActionDef } from "../context";
import { Card, ErrorBox, LoadingCards, Notice, PageHeader, SearchInput, StatusPill, Updated } from "../ui";

type Timer = { timer: string; service: string; label: string; category: string; description: string; enabled: boolean; active: boolean; next: string | null; last: string | null; lastResult: string; exitStatus: string; running: boolean; durationSeconds: number | null };
type Data = { items: Timer[]; editable: boolean; note: string };

const CAT_TH: Record<string, string> = { backup: "Backup", ha: "HA", monitoring: "มอนิเตอร์", deploy: "Deploy", https: "HTTPS", legacy: "ระบบเดิม", management: "จัดการระบบ" };

/** Only timers whose work is exposed as a safe, allowlisted broker job get a "run now" button. */
const RUNNABLE: Record<string, Omit<ActionDef, "onDone">> = {
  "itweb-ops-telemetry.timer": { op: "telemetry.refresh", title: "เก็บ telemetry ทันที", description: "สั่งเก็บสถานะระบบรอบใหม่ (ไม่กี่วินาที)" },
  "itweb-deploy-controller.timer": { op: "deploy.check", fresh: true, title: "ตรวจ release ที่อนุมัติแล้วทันที", description: "deploy controller ทำงานหนึ่งรอบ — deploy เฉพาะ release ที่ผ่านทุกด่านเท่านั้น" },
  "itweb-certbot-renew.timer": { op: "cert.renew", fresh: true, title: "ตรวจ/ต่ออายุใบรับรองทันที", description: "certbot ต่ออายุเมื่อใกล้หมดอายุเท่านั้น แล้ว reload nginx" },
  "itweb-candidate-backup.timer": { op: "backup.run", fresh: true, confirmWord: "BACKUP", title: "สำรองข้อมูลทันที", description: "สำรองข้อมูลเข้ารหัส (พักการแก้ไขข้อมูลประมาณ 1–2 นาที, จำกัด 1 ครั้ง/6 ชม.)" },
};

export default function Automation() {
  const ctx = useInfraCtx();
  const d = useInfra<Data>("timers");
  const [q, setQ] = useState("");
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={6} />;
  const items = d.data.items.filter((t) => (t.label + t.timer + t.description).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-4">
      <PageHeader title="งานอัตโนมัติ" subtitle="ตารางงาน systemd ที่ดูแลระบบนี้ (เฉพาะที่อยู่ในรายการอนุญาต)" actions={<Updated at={d.at} />} />
      <Card title={`ตารางงาน (${d.data.items.length})`} icon={<CalendarClock className="w-4 h-4" />} accent>
        <div className="mb-3 max-w-sm"><SearchInput value={q} onChange={setQ} placeholder="ค้นหางาน" /></div>
        <div className="overflow-x-auto -mx-1">
          <table className={s.table}>
            <thead><tr><th>งาน</th><th>หมวด</th><th>สถานะ</th><th>ล่าสุด</th><th>ผลล่าสุด</th><th>รอบถัดไป</th><th /></tr></thead>
            <tbody>
              {items.map((t) => {
                const act = RUNNABLE[t.timer];
                return (
                  <tr key={t.timer}>
                    <td><div className="font-medium">{t.label}</div><div className={cn("text-xs", s.muted, s.mono)}>{t.timer}</div></td>
                    <td>{CAT_TH[t.category] ?? t.category}</td>
                    <td>{t.running ? <StatusPill status="running" label="กำลังทำงาน" /> : <StatusPill status={t.enabled && t.active ? "healthy" : "blocked"} label={t.enabled && t.active ? "เปิดใช้" : "ปิดอยู่"} />}</td>
                    <td className="whitespace-nowrap">{t.last ? <Updated at={t.last} label="" /> : "—"}{t.durationSeconds ? <div className={cn("text-[11px]", s.muted)}>ใช้เวลา {fmtDuration(t.durationSeconds)}</div> : null}</td>
                    <td><StatusPill status={t.lastResult === "success" ? "healthy" : t.lastResult ? "offline" : "unknown"} label={t.lastResult === "success" ? "สำเร็จ" : t.lastResult || "—"} /></td>
                    <td className="whitespace-nowrap">{t.next ? fmtDateTime(t.next) : <span className={s.muted}>ตามรอบ</span>}</td>
                    <td className="text-right">
                      {act ? (
                        <button type="button" className={cn(s.btn, s.btnSm)} disabled={t.running} onClick={() => ctx.runAction({ ...act, onDone: () => d.refresh() })}>
                          {t.running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlayCircle className="w-3.5 h-3.5" />}รันทันที
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Notice tone="info">{d.data.note} · ปุ่ม “รันทันที” มีเฉพาะงานที่ปลอดภัยและผ่าน broker ที่ตรวจสิทธิ์ ล็อก และบันทึก audit แล้วเท่านั้น</Notice>
    </div>
  );
}
