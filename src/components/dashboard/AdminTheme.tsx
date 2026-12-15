"use client";
import { useEffect } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { THEME_KEY, usePrefersDark, useSharedTheme, type Theme } from "@/frontend/workspace/prefs";

/**
 * Sets the admin theme before the first paint (no flash). It reads the same saved choice as the two
 * infrastructure workspaces, so one switch serves the whole back office. Public pages never read it.
 */
const BOOT = `(function(){try{var t=(JSON.parse(localStorage.getItem(${JSON.stringify(THEME_KEY)})||"{}")||{}).theme;
var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);
document.documentElement.setAttribute("data-admin-theme",d?"dark":"light");}catch(e){}})();`;

export function AdminThemeBoot() {
  return <script dangerouslySetInnerHTML={{ __html: BOOT }} />;
}

/** Keeps <html data-admin-theme> in step with the saved choice and the system setting while inside the dashboard. */
export function useAdminTheme() {
  const [theme, setTheme] = useSharedTheme();
  const prefersDark = usePrefersDark();
  const resolved = theme === "system" ? (prefersDark ? "dark" : "light") : theme;
  useEffect(() => {
    document.documentElement.setAttribute("data-admin-theme", resolved);
    return () => document.documentElement.removeAttribute("data-admin-theme");
  }, [resolved]);
  return [theme, setTheme, resolved] as const;
}

const NEXT: Record<Theme, Theme> = { light: "dark", dark: "system", system: "light" };
const LABEL: Record<Theme, string> = { light: "ธีมสว่าง", dark: "ธีมมืด", system: "ธีมตามระบบ" };

export function AdminThemeButton({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  return (
    <button type="button" onClick={() => onChange(NEXT[theme])} title={`${LABEL[theme]} — คลิกเพื่อเปลี่ยน`} aria-label={`${LABEL[theme]} — คลิกเพื่อเปลี่ยนเป็น${LABEL[NEXT[theme]]}`}
      className="h-9 w-9 shrink-0 grid place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition">
      <Icon className="w-4 h-4" />
    </button>
  );
}
