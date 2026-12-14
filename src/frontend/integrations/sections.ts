import { Bot, Cable, FlaskConical, Gauge, History, KeyRound, LayoutDashboard, ListChecks, MessageCircle, Settings2, ScrollText, Webhook } from "lucide-react";
import type { NavGroup } from "@/frontend/workspace/nav";

export const BASE = "/dashboard/integrations";

const item = (id: string, label: string, icon: typeof Bot, keywords: string) => ({ id, label, icon, keywords, href: id === "overview" ? BASE : `${BASE}/${id}` });

export const GROUPS: NavGroup[] = [
  { title: "ภาพรวม", items: [item("overview", "ภาพรวมระบบ", LayoutDashboard, "overview status"), item("connections", "ตั้งค่าการเชื่อมต่อ", Cable, "line login messaging brevo smtp email credential reset")] },
  { title: "LINE", items: [item("line", "LINE สร้างข่าว", MessageCircle, "line oa news account"), item("jobs", "คิวงาน", ListChecks, "job queue draft retry"), item("webhooks", "Webhooks", Webhook, "webhook signature event")] },
  { title: "AI", items: [item("providers", "ผู้ให้บริการและโมเดล", Bot, "gemini model fallback budget free only quota"), item("credentials", "API Keys และ Vault", KeyRound, "api key credential rotate secret"), item("prompts", "Prompt Studio", ScrollText, "prompt template version"), item("test", "ศูนย์ทดสอบ", FlaskConical, "test sandbox")] },
  { title: "ติดตาม", items: [item("usage", "การใช้งานและค่าใช้จ่าย", Gauge, "usage token cost"), item("history", "ประวัติการทำงาน", History, "audit history log"), item("settings", "ตั้งค่า", Settings2, "settings enable disable")] },
];

export const SECTION_IDS = GROUPS.flatMap((g) => g.items.map((i) => i.id));
