"use client";
import { ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { useInfra } from "../context";
import { Card, StatusPill, Updated } from "../ui";

type Guard = {
  installed: boolean; stale?: boolean; generatedAt?: number;
  findings?: { id: string; category: string; severity: "critical" | "high" | "medium" | "low"; title: string; detail: string; firstSeen: number }[];
  watched?: { files: number; ports: number | null; unreadable: string[] };
  ssh?: { failed?: number; sources?: number; accepted?: { user: string; from: string; method: string }[] };
  firewall?: { blocked?: number | null };
  healing: { enabled: boolean; last: { at: number; results: { name: string; outcome: string }[] } | null };
};
const SEVERITY = { critical: ["offline", "วิกฤต"], high: ["degraded", "สูง"], medium: ["awaiting_authorization", "กลาง"], low: ["unknown", "ต่ำ"] } as const;
const OUTCOME: Record<string, string> = { recovered: "กู้คืนได้", failed: "ไม่สำเร็จ", escalate: "ต้องให้ผู้ดูแลตรวจ", cooldown: "รอเว้นระยะ" };

export default function GuardPanel() {
  const { data, error } = useInfra<Guard>("guard", undefined, { interval: 120 });
  const body = () => {
    if (!data) return <p className={cn("text-sm", s.muted)}>{error ? `อ่านไม่ได้: ${error}` : "กำลังโหลด..."}</p>;
    if (!data.installed) return <p className={cn("text-sm", s.muted)}>ยังไม่ได้ติดตั้ง itweb-guard จึงยังไม่ทราบสถานะไฟล์สำคัญ พอร์ต และการเดารหัส SSH</p>;
    const findings = data.findings ?? [];
    return (
      <>
        {data.stale && <p className="text-sm mb-2" role="alert">ข้อมูลเก่าเกิน 30 นาที ตัวตรวจอาจหยุดทำงาน</p>}
        <p className={cn("text-xs mb-3", s.muted)}>
          เฝ้า {data.watched?.files} ไฟล์ · พอร์ตที่เปิดรับ {data.watched?.ports ?? "ไม่ทราบ"} · SSH ล้มเหลว {data.ssh?.failed ?? "ไม่ทราบ"} ครั้ง/15 นาที · firewall บล็อก {data.firewall?.blocked ?? "ไม่ทราบ"}
          {data.watched?.unreadable.length ? ` · อ่านไม่ได้: ${data.watched.unreadable.join(", ")}` : ""}
        </p>
        {findings.length === 0 ? <p className="text-sm">ไม่พบการเปลี่ยนแปลงจาก baseline ในรอบล่าสุด</p> : (
          <ul className="space-y-2">
            {findings.map((f) => (
              <li key={f.id} className={cn("rounded-xl p-3 text-sm flex flex-wrap items-start justify-between gap-2", s.surface2)}>
                <div className="min-w-0"><div className="font-medium">{f.title}</div><div className={cn("text-xs break-all", s.muted)}>{f.detail}</div></div>
                <StatusPill status={SEVERITY[f.severity][0]} label={SEVERITY[f.severity][1]} />
              </li>
            ))}
          </ul>
        )}
        {!!data.ssh?.accepted?.length && (
          <div className={cn("text-xs mt-3", s.muted)}>เข้าสู่ระบบ SSH สำเร็จล่าสุด: {data.ssh.accepted.map((a) => `${a.user} (${a.method}, ${a.from})`).join(" · ")}</div>
        )}
        <div className={cn("text-xs mt-3", s.muted)}>
          การแก้ไขอัตโนมัติแบบจำกัด: {data.healing.enabled ? "เปิด" : "ปิด"}
          {data.healing.last?.results.length ? ` · ล่าสุด: ${data.healing.last.results.map((r) => `${r.name} ${OUTCOME[r.outcome] ?? r.outcome}`).join(", ")}` : ""}
        </div>
      </>
    );
  };
  return (
    <Card title="ไฟล์สำคัญ พอร์ต และการเข้าถึง" icon={<ShieldAlert className="w-4 h-4" />} action={data?.generatedAt ? <Updated at={data.generatedAt * 1000} label="ตรวจเมื่อ" /> : undefined}>
      {body()}
    </Card>
  );
}
