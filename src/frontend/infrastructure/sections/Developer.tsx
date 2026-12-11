"use client";
import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { useInfra } from "../context";
import { Card, KV, StatusPill, Updated } from "../ui";
import type { Overview } from "@/lib/infra/diagnostics";

const REPO = "https://github.com/itprogramweb-lang/itwebnew";
const STEPS = [
  "พัฒนาบนเครื่องของคุณใน branch feat/… หรือ fix/… กับฐานข้อมูลทดสอบ ไม่ใช่ฐานข้อมูลจริง",
  "ถ้าต้องเปลี่ยนตาราง ให้เพิ่มไฟล์ SQL ใน supabase/ แบบเพิ่มอย่างเดียว (ของเดิมยังต้องทำงานได้)",
  "push แล้วเปิด Pull Request เข้า candidate และรอ CI (verify) ผ่าน",
  "ตรวจและ merge ด้วยตัวเอง",
  "อนุมัติ release (environment candidate-release) บน GitHub",
  "ระบบตรวจ attestation แล้ว deploy, health check, ย้อนกลับเองถ้าไม่ผ่าน และ sync ไปเครื่องสำรอง",
  "migration ฐานข้อมูลไม่รันอัตโนมัติ: สำรองก่อน แล้วรันใน Supabase Studio เมื่อคุณอนุมัติ",
];

type Status = {
  migrations: { file: string; state: "applied" | "missing" | "unknown" }[];
  environment: { name: string; purpose: string; required: boolean; configured: boolean }[];
};
const MIGRATION = { applied: ["healthy", "มีแล้ว"], missing: ["degraded", "ยังไม่มี"], unknown: ["unknown", "ตรวจอัตโนมัติไม่ได้"] } as const;

function ProjectStatus() {
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    (async () => {
      const { data: session } = await createBrowserSupabaseClient().auth.getSession();
      const res = await fetch("/api/admin/developer/status", { headers: { Authorization: `Bearer ${session.session?.access_token ?? ""}` }, cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!live) return;
      if (res.ok) setData(json.data); else setError(json?.message ?? "โหลดไม่ได้");
    })().catch(() => live && setError("โหลดไม่ได้"));
    return () => { live = false; };
  }, []);
  if (!data) return <Card title="ฐานข้อมูลและการตั้งค่า"><p className={cn("text-sm", s.muted)}>{error || "กำลังตรวจ..."}</p></Card>;
  const pending = data.migrations.filter((m) => m.state === "missing");
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title={`Migration ของฐานข้อมูลนี้ (${pending.length ? `ยังไม่มี ${pending.length}` : "ไม่พบรายการค้าง"})`}>
        <ul className="text-sm space-y-1 max-h-80 overflow-y-auto" tabIndex={0} aria-label="รายการ migration">
          {[...data.migrations].sort((a, b) => Number(b.state === "missing") - Number(a.state === "missing")).map((m) => (
            <li key={m.file} className="flex items-center justify-between gap-2"><span className={cn("break-all", s.mono)}>{m.file}</span><StatusPill status={MIGRATION[m.state][0]} label={MIGRATION[m.state][1]} /></li>
          ))}
        </ul>
        <p className={cn("text-xs mt-3", s.muted)}>ตรวจจากการมีตาราง/คอลัมน์เท่านั้น ไม่ได้ตรวจ policy หรือข้อมูล · ก่อนรันรายการที่ยังไม่มี ต้องสำรองและตรวจ backup ก่อน</p>
      </Card>
      <Card title="สถานะการตั้งค่าของเว็บ">
        <ul className="text-sm space-y-2">
          {data.environment.map((e) => (
            <li key={e.name} className="flex flex-wrap items-center justify-between gap-2"><span><code className={cn("break-all", s.mono)}>{e.name}</code><span className={cn("block text-xs", s.muted)}>{e.purpose}</span></span>
              <StatusPill status={e.configured ? "healthy" : e.required ? "offline" : "not_configured"} label={e.configured ? "ตั้งค่าแล้ว" : e.required ? "จำเป็น แต่ยังไม่ตั้ง" : "ไม่ได้ตั้ง"} /></li>
          ))}
        </ul>
        <p className={cn("text-xs mt-3", s.muted)}>แสดงเฉพาะว่ามีค่าหรือไม่ การแก้ค่าทำบนเซิร์ฟเวอร์โดยผู้ดูแล</p>
      </Card>
    </div>
  );
}

export default function Developer() {
  const { data, at } = useInfra<Overview>("overview");
  const deploy = data?.components.find((c) => c.key === "deployment");
  const link = (href: string, label: string) => (
    <a key={href} className={s.btn} href={href} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4" />{label}</a>
  );
  return (
    <div className="space-y-4">
      <Card title="การเผยแพร่ปัจจุบัน">
        <KV rows={[["สถานะ", deploy ? <StatusPill key="s" status={deploy.status} /> : "ไม่มีข้อมูล"], ["รายละเอียด", deploy?.detail ?? "ดูหน้าการเผยแพร่เว็บไซต์"], ["ข้อมูลเมื่อ", <Updated key="u" at={at} />]]} />
      </Card>
      <ProjectStatus />
      <Card title="ลิงก์สำหรับพัฒนา">
        <div className="flex flex-wrap gap-2">{link(REPO, "Repository")}{link(`${REPO}/pulls`, "Pull requests")}{link(`${REPO}/actions`, "CI / Release")}</div>
        <p className={cn("text-xs mt-3", s.muted)}>Supabase Studio และ Cockpit ไม่เปิดสู่อินเทอร์เน็ต ให้เปิดผ่าน SSH tunnel ด้วยตัวเปิดเครื่องมือบนเครื่องผู้ดูแล</p>
      </Card>
      <Card title="ขั้นตอนทำงานประจำ">
        <ol className={cn("list-decimal ml-5 space-y-1.5 text-sm", s.text2)}>{STEPS.map((x) => <li key={x}>{x}</li>)}</ol>
      </Card>
    </div>
  );
}
