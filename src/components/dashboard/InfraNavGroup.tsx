"use client";
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ServerCog } from "lucide-react";
import { cn } from "@/lib/utils";
import { SECTIONS, sectionPath } from "@/frontend/infrastructure/sections";

/** Collapsible Super Admin-only group for the Infrastructure Command Center. Rendered after the existing menu. */
export default function InfraNavGroup({ pathname, onNavigate }: { pathname: string; onNavigate: () => void }) {
  const inside = pathname.startsWith("/dashboard/infrastructure");
  const [open, setOpen] = useState(inside);
  const expanded = open || inside;
  return (
    <div className="mt-4 pt-3 border-t border-slate-100">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={expanded}
        aria-controls="infra-nav-group"
        className={cn(
          "w-full flex items-center gap-3 px-3 h-10 rounded-xl text-sm transition",
          inside ? "text-orange-700 font-semibold bg-orange-50" : "text-slate-700 hover:bg-slate-100"
        )}
      >
        <ServerCog className="w-4 h-4" />
        <span className="flex-1 text-left">ศูนย์ควบคุมโครงสร้างพื้นฐาน</span>
        <ChevronDown className={cn("w-4 h-4 transition-transform", expanded && "rotate-180")} />
      </button>
      {expanded && (
        <ul id="infra-nav-group" className="mt-1 ml-3 pl-3 border-l border-slate-100 space-y-0.5">
          {SECTIONS.map((x) => {
            const href = sectionPath(x.id);
            const active = x.slug ? pathname.startsWith(href) : pathname === href;
            const Icon = x.icon;
            return (
              <li key={x.id}>
                <Link
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2.5 px-3 h-9 rounded-lg text-[13px] transition",
                    active ? "bg-site-gradient text-white font-medium shadow-site-primary" : "text-slate-600 hover:bg-slate-100"
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {x.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
