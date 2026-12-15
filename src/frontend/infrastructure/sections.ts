import {
  Activity, BookOpen, Bell, Blocks, Bot, Boxes, CalendarClock, Cable, Code2, Stethoscope, Gauge, Wrench, Database, FolderTree, GitBranch, Globe,
  HardDriveDownload, LayoutDashboard, Send, Server, Settings2, ShieldCheck, Network, Cpu, Archive, Rocket, BellRing, Sparkles, LifeBuoy, Layers,
} from "lucide-react";
import type { NavGroup } from "@/frontend/workspace/nav";
import type { SectionId } from "./context";

export const SECTIONS: { id: SectionId; label: string; slug: string; icon: typeof Server; desc: string; keywords: string }[] = [
  { id: "overview", label: "ภาพรวมระบบ", slug: "", icon: LayoutDashboard, desc: "สุขภาพรวม แผนผัง และทรัพยากร", keywords: "overview dashboard health topology" },
  { id: "servers", label: "เซิร์ฟเวอร์และบริการ", slug: "servers", icon: Server, desc: "PRIMARY / SECONDARY, Docker, systemd, log", keywords: "server cpu ram docker service log" },
  { id: "domains", label: "โดเมนและ HTTPS", slug: "domains", icon: Globe, desc: "โดเมน DNS และใบรับรอง", keywords: "domain dns https ssl tls certificate" },
  { id: "deploy", label: "Deploy", slug: "deploy", icon: GitBranch, desc: "GitHub, CI/CD, release และ rollback", keywords: "deploy github release rollback ci cd commit" },
  { id: "database", label: "ฐานข้อมูล", slug: "database", icon: Database, desc: "PostgreSQL, replication, storage", keywords: "database postgres supabase storage bucket wal" },
  { id: "backup", label: "สำรองและกู้คืนข้อมูล", slug: "backup", icon: HardDriveDownload, desc: "backup เข้ารหัส สำเนานอกเครื่อง การกู้คืน", keywords: "backup restore gpg recovery key" },
  { id: "ha", label: "ระบบ HA และเครื่องสำรอง", slug: "ha", icon: Network, desc: "standby, VIP, keepalived, ความพร้อม failover", keywords: "ha failover vip keepalived standby secondary" },
  { id: "security", label: "ความปลอดภัยระบบ", slug: "security", icon: ShieldCheck, desc: "MFA, การเข้าถึง, เหตุการณ์ด้านความปลอดภัย", keywords: "security mfa audit firewall fail2ban" },
  { id: "incidents", label: "การแจ้งเตือนและเหตุการณ์", slug: "incidents", icon: Bell, desc: "เหตุการณ์ที่เปิดอยู่และประวัติ", keywords: "incident alert notification" },
  { id: "notifications", label: "การแจ้งเตือน Telegram", slug: "notifications", icon: Send, desc: "เชื่อมบัญชี ตั้งค่าที่ต้องการรับ และประวัติการส่ง", keywords: "telegram notification bot quiet digest" },
  { id: "diagnostics", label: "ตรวจสุขภาพระบบ", slug: "diagnostics", icon: Stethoscope, desc: "ตรวจอาการจากข้อมูลจริง พร้อมคำแนะนำที่ปลอดภัย", keywords: "diagnose troubleshoot maintenance readiness" },
  { id: "performance", label: "ประสิทธิภาพและทรัพยากร", slug: "performance", icon: Gauge, desc: "กราฟย้อนหลัง โปรเซส และแนวโน้มพื้นที่", keywords: "performance cpu ram disk io network capacity" },
  { id: "maintenance", label: "ศูนย์บำรุงรักษา", slug: "maintenance", icon: Wrench, desc: "ความพร้อมหลังรีบูต รายการตรวจ และช่วงบำรุงรักษา", keywords: "maintenance window reboot readiness checklist" },
  { id: "developer", label: "ศูนย์นักพัฒนา", slug: "developer", icon: Code2, desc: "ขั้นตอนพัฒนา เผยแพร่ และลิงก์เครื่องมือ", keywords: "developer github pr ci migration" },
  { id: "automation", label: "งานอัตโนมัติ", slug: "automation", icon: CalendarClock, desc: "ตารางงาน systemd ที่ได้รับอนุญาต", keywords: "timer schedule cron automation" },
  { id: "activity", label: "บันทึกการทำงาน", slug: "activity", icon: Activity, desc: "เหตุการณ์จากทุกระบบ ค้นหาและกรองได้", keywords: "log activity audit history" },
  { id: "docs", label: "คู่มือผู้ดูแล", slug: "docs", icon: BookOpen, desc: "วิธีใช้งานและขั้นตอนปฏิบัติ", keywords: "docs manual guide runbook" },
  { id: "settings", label: "ตั้งค่าโครงสร้างพื้นฐาน", slug: "settings", icon: Settings2, desc: "การแสดงผล เกณฑ์แจ้งเตือน", keywords: "settings preference threshold theme" },
];

/** Navigation only: every section keeps its own route, permission check and URL. Anchors and the
 * AI workspace links are shortcuts into pages that already exist. */
export const NAV_GROUPS: { title: string; key: string; icon: typeof Server; ids: SectionId[]; extra?: { id: string; label: string; href: string; icon: typeof Server; keywords: string; activeFor?: string }[] }[] = [
  { title: "ภาพรวม", key: "overview", icon: LayoutDashboard, ids: ["overview", "diagnostics"] },
  { title: "เซิร์ฟเวอร์และทรัพยากร", key: "servers", icon: Cpu, ids: ["servers", "performance"] },
  { title: "ฐานข้อมูลและพื้นที่จัดเก็บ", key: "data", icon: Layers, ids: ["database"], extra: [
    { id: "x-supabase", label: "Supabase", href: "/dashboard/infrastructure/database#supabase", icon: Boxes, keywords: "supabase studio auth rest kong", activeFor: "database" },
    { id: "x-storage", label: "Storage", href: "/dashboard/infrastructure/database#storage", icon: FolderTree, keywords: "storage bucket file sync", activeFor: "database" },
  ] },
  { title: "สำรองข้อมูลและ HA", key: "resilience", icon: Archive, ids: ["backup", "ha"] },
  { title: "เว็บไซต์และการพัฒนา", key: "web", icon: Rocket, ids: ["deploy", "domains", "developer"] },
  { title: "การแจ้งเตือน", key: "alerts", icon: BellRing, ids: ["incidents", "notifications"] },
  { title: "AI และการเชื่อมต่อ", key: "ai", icon: Sparkles, ids: [], extra: [
    { id: "x-studio", label: "Integration Studio", href: "/dashboard/integrations", icon: Blocks, keywords: "integration studio ai line gemini brevo smtp" },
    { id: "x-connections", label: "LINE · Brevo · SMTP", href: "/dashboard/integrations/connections", icon: Cable, keywords: "line login messaging brevo smtp email" },
    { id: "x-ai", label: "Gemini AI และโมเดล", href: "/dashboard/integrations/providers", icon: Bot, keywords: "gemini ai model provider" },
  ] },
  { title: "ความปลอดภัยและการดูแล", key: "ops", icon: ShieldCheck, ids: ["security", "maintenance", "automation", "activity"] },
  { title: "คู่มือและตั้งค่า", key: "help", icon: LifeBuoy, ids: ["docs", "settings"] },
];

export function navGroups(): NavGroup[] {
  return NAV_GROUPS.map((g) => ({
    title: g.title, key: g.key, icon: g.icon,
    items: [
      ...g.ids.map((id) => {
        const x = SECTIONS.find((sec) => sec.id === id)!;
        return { id: x.id, label: x.label, href: sectionPath(x.id), icon: x.icon, keywords: x.keywords + " " + x.desc };
      }),
      ...(g.extra ?? []),
    ],
  }));
}

export const BASE_PATH = "/dashboard/infrastructure";

export function sectionPath(id: SectionId): string {
  const sec = SECTIONS.find((x) => x.id === id);
  return sec && sec.slug ? `${BASE_PATH}/${sec.slug}` : BASE_PATH;
}

export function sectionFromSlug(slug: string | undefined): SectionId | null {
  const sec = SECTIONS.find((x) => x.slug === (slug ?? ""));
  return sec ? sec.id : null;
}
