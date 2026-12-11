import {
  Activity, BookOpen, Bell, CalendarClock, Code2, Stethoscope, Gauge, Wrench, Database, GitBranch, Globe, HardDriveDownload, LayoutDashboard,
  Send, Server, Settings2, ShieldCheck, Network,
} from "lucide-react";
import type { SectionId } from "./context";

export const SECTIONS: { id: SectionId; label: string; slug: string; icon: typeof Server; desc: string; keywords: string }[] = [
  { id: "overview", label: "ภาพรวมระบบ", slug: "", icon: LayoutDashboard, desc: "สุขภาพรวม แผนผัง และทรัพยากร", keywords: "overview dashboard health topology" },
  { id: "servers", label: "เซิร์ฟเวอร์และบริการ", slug: "servers", icon: Server, desc: "PRIMARY / SECONDARY, Docker, systemd, log", keywords: "server cpu ram docker service log" },
  { id: "domains", label: "โดเมนและ HTTPS", slug: "domains", icon: Globe, desc: "โดเมน DNS และใบรับรอง", keywords: "domain dns https ssl tls certificate" },
  { id: "deploy", label: "การเผยแพร่เว็บไซต์", slug: "deploy", icon: GitBranch, desc: "GitHub, CI/CD, release และ rollback", keywords: "deploy github release rollback ci cd commit" },
  { id: "database", label: "ฐานข้อมูลและพื้นที่จัดเก็บ", slug: "database", icon: Database, desc: "PostgreSQL, replication, storage", keywords: "database postgres supabase storage bucket wal" },
  { id: "backup", label: "สำรองและกู้คืนข้อมูล", slug: "backup", icon: HardDriveDownload, desc: "backup เข้ารหัส สำเนานอกเครื่อง การกู้คืน", keywords: "backup restore gpg recovery key" },
  { id: "ha", label: "ระบบ HA และเครื่องสำรอง", slug: "ha", icon: Network, desc: "standby, VIP, keepalived, ความพร้อม failover", keywords: "ha failover vip keepalived standby secondary" },
  { id: "security", label: "ความปลอดภัยระบบ", slug: "security", icon: ShieldCheck, desc: "MFA, การเข้าถึง, เหตุการณ์ด้านความปลอดภัย", keywords: "security mfa audit firewall fail2ban" },
  { id: "incidents", label: "การแจ้งเตือนและเหตุการณ์", slug: "incidents", icon: Bell, desc: "เหตุการณ์ที่เปิดอยู่และประวัติ", keywords: "incident alert notification" },
  { id: "notifications", label: "การแจ้งเตือน Telegram", slug: "notifications", icon: Send, desc: "เชื่อมบัญชี ตั้งค่าที่ต้องการรับ และประวัติการส่ง", keywords: "telegram notification bot quiet digest" },
  { id: "diagnostics", label: "ศูนย์วินิจฉัยและความพร้อม", slug: "diagnostics", icon: Stethoscope, desc: "ตรวจอาการจากข้อมูลจริง พร้อมคำแนะนำที่ปลอดภัย", keywords: "diagnose troubleshoot maintenance readiness" },
  { id: "performance", label: "ประสิทธิภาพและความจุ", slug: "performance", icon: Gauge, desc: "กราฟย้อนหลัง โปรเซส และแนวโน้มพื้นที่", keywords: "performance cpu ram disk io network capacity" },
  { id: "maintenance", label: "ศูนย์บำรุงรักษา", slug: "maintenance", icon: Wrench, desc: "ความพร้อมหลังรีบูต รายการตรวจ และช่วงบำรุงรักษา", keywords: "maintenance window reboot readiness checklist" },
  { id: "developer", label: "ศูนย์นักพัฒนา", slug: "developer", icon: Code2, desc: "ขั้นตอนพัฒนา เผยแพร่ และลิงก์เครื่องมือ", keywords: "developer github pr ci migration" },
  { id: "automation", label: "งานอัตโนมัติ", slug: "automation", icon: CalendarClock, desc: "ตารางงาน systemd ที่ได้รับอนุญาต", keywords: "timer schedule cron automation" },
  { id: "activity", label: "บันทึกการทำงาน", slug: "activity", icon: Activity, desc: "เหตุการณ์จากทุกระบบ ค้นหาและกรองได้", keywords: "log activity audit history" },
  { id: "docs", label: "คู่มือผู้ดูแล", slug: "docs", icon: BookOpen, desc: "วิธีใช้งานและขั้นตอนปฏิบัติ", keywords: "docs manual guide runbook" },
  { id: "settings", label: "ตั้งค่าโครงสร้างพื้นฐาน", slug: "settings", icon: Settings2, desc: "การแสดงผล เกณฑ์แจ้งเตือน", keywords: "settings preference threshold theme" },
];

export const NAV_GROUPS: { title: string; ids: SectionId[] }[] = [
  { title: "ภาพรวม", ids: ["overview", "diagnostics", "incidents", "notifications"] },
  { title: "ระบบ", ids: ["servers", "performance", "database", "backup", "ha"] },
  { title: "เผยแพร่และเครือข่าย", ids: ["deploy", "domains", "developer"] },
  { title: "ความปลอดภัยและการดูแล", ids: ["security", "maintenance", "automation", "activity"] },
  { title: "อื่น ๆ", ids: ["docs", "settings"] },
];

export const BASE_PATH = "/dashboard/infrastructure";

export function sectionPath(id: SectionId): string {
  const sec = SECTIONS.find((x) => x.id === id);
  return sec && sec.slug ? `${BASE_PATH}/${sec.slug}` : BASE_PATH;
}

export function sectionFromSlug(slug: string | undefined): SectionId | null {
  const sec = SECTIONS.find((x) => x.slug === (slug ?? ""));
  return sec ? sec.id : null;
}
