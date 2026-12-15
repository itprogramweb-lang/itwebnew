import type { LucideIcon } from "lucide-react";
import { Blocks, ServerCog } from "lucide-react";

/** `activeFor` marks a link to an anchor of another page (it is highlighted only when that page is active and the hash matches). */
export type NavItem = { id: string; label: string; href: string; icon: LucideIcon; keywords: string; hint?: string; activeFor?: string };
/** `key` is stable across label edits, so remembered open/closed state survives wording changes. */
export type NavGroup = { title: string; key?: string; icon?: LucideIcon; items: NavItem[] };
export type WorkspaceId = "infrastructure" | "integrations";

export const WORKSPACES: Record<WorkspaceId, { label: string; short: string; href: string; icon: LucideIcon }> = {
  infrastructure: { label: "ศูนย์ควบคุมเซิร์ฟเวอร์", short: "เซิร์ฟเวอร์", href: "/dashboard/infrastructure", icon: ServerCog },
  integrations: { label: "ศูนย์จัดการ AI และระบบเชื่อมต่อ", short: "AI และการเชื่อมต่อ", href: "/dashboard/integrations", icon: Blocks },
};

export function isWorkspacePath(pathname: string) {
  return Object.values(WORKSPACES).some((w) => pathname === w.href || pathname.startsWith(w.href + "/"));
}
