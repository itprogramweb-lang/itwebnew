import type { LucideIcon } from "lucide-react";
import { Blocks, ServerCog } from "lucide-react";

export type NavItem = { id: string; label: string; href: string; icon: LucideIcon; keywords: string };
export type NavGroup = { title: string; items: NavItem[] };
export type WorkspaceId = "infrastructure" | "integrations";

export const WORKSPACES: Record<WorkspaceId, { label: string; short: string; href: string; icon: LucideIcon }> = {
  infrastructure: { label: "ศูนย์ควบคุมเซิร์ฟเวอร์", short: "เซิร์ฟเวอร์", href: "/dashboard/infrastructure", icon: ServerCog },
  integrations: { label: "ศูนย์จัดการ AI และระบบเชื่อมต่อ", short: "AI และการเชื่อมต่อ", href: "/dashboard/integrations", icon: Blocks },
};

export function isWorkspacePath(pathname: string) {
  return Object.values(WORKSPACES).some((w) => pathname === w.href || pathname.startsWith(w.href + "/"));
}
