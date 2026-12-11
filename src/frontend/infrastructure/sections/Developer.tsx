"use client";
import { ExternalLink } from "lucide-react";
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
