"use client";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCircle2, Info, Keyboard, Loader2, RefreshCw, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "./infra.module.css";
import { readMfaState, type MfaState } from "./client";
import MfaGate, { mfaBlocks } from "@/frontend/workspace/MfaGate";
import { DEFAULT_WIDGETS, InfraContext, useInfra, type ActionDef, type InfraCtx, type Prefs, type SectionId } from "./context";
import { SECTIONS, navGroups, sectionPath } from "./sections";
import WorkspaceShell, { type PaletteItem } from "@/frontend/workspace/WorkspaceShell";
import type { NavGroup } from "@/frontend/workspace/nav";
import ActionDialog from "./ActionDialog";
import { StatusPill, Updated } from "./ui";
import Overview from "./sections/Overview";
import Servers from "./sections/Servers";
import Domains from "./sections/Domains";
import Deploy from "./sections/Deploy";
import DatabaseSection from "./sections/Database";
import Backup from "./sections/Backup";
import Ha from "./sections/Ha";
import Security from "./sections/Security";
import Incidents from "./sections/Incidents";
import Automation from "./sections/Automation";
import ActivitySection from "./sections/Activity";
import Docs from "./sections/Docs";
import SettingsSection from "./sections/Settings";
import Notifications from "./sections/Notifications";
import Diagnostics from "./sections/Diagnostics";
import Developer from "./sections/Developer";
import Performance from "./sections/Performance";
import Maintenance from "./sections/Maintenance";

const PREFS_KEY = "itweb-infra-prefs-v1";

function loadPrefs(): Prefs {
  const base: Prefs = { theme: "system", density: "comfortable", range: "24h", refreshSeconds: 30, widgets: DEFAULT_WIDGETS.map((id) => ({ id, visible: true })), view: "standard" };
  if (typeof window === "undefined") return base;
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs>;
    const widgets = Array.isArray(raw.widgets)
      ? [...raw.widgets.filter((w) => DEFAULT_WIDGETS.includes(w?.id)), ...DEFAULT_WIDGETS.filter((id) => !raw.widgets!.some((w) => w?.id === id)).map((id) => ({ id, visible: true }))]
      : base.widgets;
    return {
      theme: raw.theme === "dark" || raw.theme === "light" || raw.theme === "system" ? raw.theme : base.theme,
      density: raw.density === "compact" ? "compact" : "comfortable",
      range: (["1h", "6h", "24h", "48h", "7d", "30d"] as const).includes(raw.range as Prefs["range"]) ? (raw.range as Prefs["range"]) : base.range,
      refreshSeconds: typeof raw.refreshSeconds === "number" && raw.refreshSeconds >= 10 && raw.refreshSeconds <= 300 ? raw.refreshSeconds : base.refreshSeconds,
      widgets,
      view: raw.view === "compact" || raw.view === "detailed" ? raw.view : "standard",
    };
  } catch {
    return base;
  }
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

export default function InfraCenter({ section }: { section: SectionId }) {
  const router = useRouter();
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [now, setNow] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [action, setAction] = useState<ActionDef | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "bad" | "info"; id: number } | null>(null);
  const [help, setHelp] = useState(false);
  const [mfa, setMfa] = useState<MfaState | null>(null);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const iv = window.setInterval(tick, 5000);
    return () => { window.clearTimeout(first); window.clearInterval(iv); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    readMfaState().then((m) => { if (!cancelled) setMfa(m); }).catch(() => { if (!cancelled) setMfa({ aal: null, hasFactor: false, factorId: null, freshUntil: null }); });
    return () => { cancelled = true; };
  }, []);

  const setPrefs = useCallback((p: Partial<Prefs>) => {
    setPrefsState((cur) => {
      const next = { ...cur, ...p };
      try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, []);
  const showToast = useCallback((msg: string, tone: "ok" | "bad" | "info" = "info") => {
    const id = Date.now();
    setToast({ msg, tone, id });
    window.setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 5000);
  }, []);
  const navigate = useCallback((id: SectionId, hash?: string) => { router.push(sectionPath(id) + (hash ? `#${hash}` : "")); }, [router]);
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "r") refresh();
      else if (e.key === "?") setHelp(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refresh]);

  const ctx: InfraCtx = useMemo(() => ({
    refreshKey, refreshSeconds: prefs.refreshSeconds, now, prefs, setPrefs, navigate, runAction: setAction, toast: showToast, refresh,
  }), [refreshKey, prefs, now, setPrefs, navigate, showToast, refresh]);

  const body = mfa === null ? (
    <div className={cn("flex items-center justify-center gap-2 py-24 text-sm", s.muted)}><Loader2 className="w-4 h-4 animate-spin" />กำลังตรวจสอบสิทธิ์และ MFA...</div>
  ) : mfaBlocks(mfa) ? (
    <MfaGate title="ศูนย์ควบคุมเซิร์ฟเวอร์" mfa={mfa} onVerified={() => readMfaState().then(setMfa)} />
  ) : (
    <SectionBody section={section} />
  );

  const groups: NavGroup[] = useMemo(() => navGroups(), []);
  const commands: PaletteItem[] = [
    { key: "a-refresh", label: "รีเฟรชข้อมูลทั้งหมด", hint: "R", kw: "refresh reload", run: refresh },
    { key: "a-help", label: "แสดงปุ่มลัด", hint: "?", kw: "help shortcut", run: () => setHelp(true) },
    { key: "a-tel", label: "เก็บ telemetry ใหม่ทันที", hint: "งาน", kw: "telemetry refresh collect", run: () => setAction({ op: "telemetry.refresh", title: "เก็บ telemetry ใหม่", description: "สั่ง itweb-ops-telemetry ให้เก็บสถานะระบบรอบใหม่ทันที (ใช้เวลาไม่กี่วินาที)" }) },
    { key: "a-deploy", label: "ตรวจ release ที่อนุมัติแล้ว", hint: "MFA", kw: "deploy release check github", run: () => setAction({ op: "deploy.check", fresh: true, title: "ตรวจ release ที่อนุมัติแล้ว", description: "สั่ง deploy controller ทำงานหนึ่งรอบ: จะ deploy เฉพาะ commit ล่าสุดของ candidate ที่ผ่าน CI, ได้รับอนุมัติ และมี attestation ถูกต้องเท่านั้น", impact: ["ถ้ามี release ใหม่ที่อนุมัติแล้ว เว็บจะสลับ release (หยุดตอบสนองราว 10–30 วินาที)", "ถ้าไม่มี จะไม่มีการเปลี่ยนแปลง"] }) },
  ];

  return (
    <InfraContext.Provider value={ctx}>
      <WorkspaceShell workspace="infrastructure" groups={groups} activeId={section} theme={prefs.theme} onTheme={(t) => setPrefs({ theme: t })} density={prefs.density} commands={commands}
        actions={<>
          {mfa && !mfaBlocks(mfa) && <HeaderStatus />}
          <button type="button" className={cn(s.btn, s.iconBtn)} onClick={refresh} aria-label="รีเฟรชข้อมูล" title="รีเฟรช (R)"><RefreshCw className="w-4 h-4" /></button>
          {mfa && !mfaBlocks(mfa) && <NotificationBell />}
        </>}>
        <div className="px-4 lg:px-8 py-6">
          {!OWN_HEADER.has(section) && section !== "overview" && <PageIntro section={section} />}
          {body}
        </div>
        {help && <ShortcutHelp onClose={() => setHelp(false)} />}
        {action && <ActionDialog action={action} onClose={() => { setAction(null); refresh(); }} onToast={showToast} />}
        {toast && (
          <div key={toast.id} className={cn(s.toast, "flex items-start gap-2.5 overflow-hidden")} role={toast.tone === "bad" ? "alert" : "status"} data-status={toast.tone === "ok" ? "healthy" : toast.tone === "bad" ? "offline" : "awaiting_authorization"}>
            {toast.tone === "ok" ? <CheckCircle2 className={cn("w-4 h-4", s.toastIcon, s.statusText)} /> : toast.tone === "bad" ? <XCircle className={cn("w-4 h-4", s.toastIcon, s.statusText)} /> : <Info className={cn("w-4 h-4", s.toastIcon, s.statusText)} />}
            <span className="flex-1 min-w-0">{toast.msg}</span>
            <button type="button" className={cn(s.btnGhost, "rounded p-0.5", s.muted)} aria-label="ปิดข้อความ" onClick={() => setToast(null)}><X className="w-3.5 h-3.5" /></button>
            <span className={s.toastBar} style={{ background: "var(--st)" }} aria-hidden />
          </div>
        )}
      </WorkspaceShell>
    </InfraContext.Provider>
  );
}

/** Sections that render their own PageHeader; the rest get a consistent title block here. */
const OWN_HEADER = new Set<SectionId>(["activity", "automation", "backup", "database", "deploy", "docs", "domains", "ha", "incidents", "security", "servers", "settings", "diagnostics"]);

function PageIntro({ section }: { section: SectionId }) {
  const sec = SECTIONS.find((x) => x.id === section);
  if (!sec) return null;
  const Icon = sec.icon;
  return (
    <div className="flex items-center gap-3 mb-5">
      <span className={s.iconChip}><Icon className="w-4 h-4" /></span>
      <div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{sec.label}</h2><p className={cn("text-sm", s.muted)}>{sec.desc}</p></div>
    </div>
  );
}

function SectionBody({ section }: { section: SectionId }) {
  switch (section) {
    case "overview": return <Overview />;
    case "servers": return <Servers />;
    case "domains": return <Domains />;
    case "deploy": return <Deploy />;
    case "database": return <DatabaseSection />;
    case "backup": return <Backup />;
    case "ha": return <Ha />;
    case "security": return <Security />;
    case "incidents": return <Incidents />;
    case "automation": return <Automation />;
    case "activity": return <ActivitySection />;
    case "docs": return <Docs />;
    case "diagnostics": return <Diagnostics />;
    case "developer": return <Developer />;
    case "performance": return <Performance />;
    case "maintenance": return <Maintenance />;
    case "notifications": return <Notifications />;
    case "settings": return <SettingsSection />;
  }
}

type OverviewLite = { components: { key: string; status: string }[] };

function HeaderStatus() {
  const { data, at } = useInfra<OverviewLite>("overview");
  if (!data) return null;
  const bad = data.components.filter((c) => !["healthy", "awaiting_authorization"].includes(c.status));
  return (
    <div className="hidden md:flex flex-col items-end mr-1">
      <StatusPill status={bad.length ? "degraded" : "healthy"} label={bad.length ? `ต้องตรวจสอบ ${bad.length} รายการ` : "ทุกระบบปกติ"} live />
      <Updated at={at} />
    </div>
  );
}

type IncidentLite = { items: { id: string; title: string; status: string; severity: string; openedAt: string }[] };

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ctx = useContext(InfraContext);
  const { data } = useInfra<IncidentLite>("incidents", undefined, { interval: 60 });
  const openItems = (data?.items ?? []).filter((i) => i.status !== "resolved");
  return (
    <div className="relative">
      <button type="button" className={cn(s.btn, s.iconBtn, "relative")} aria-label={`การแจ้งเตือน ${openItems.length} รายการ`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Bell className="w-4 h-4" />
        {openItems.length > 0 && <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold text-white grid place-items-center" style={{ background: "var(--ic-bad)" }}>{openItems.length}</span>}
      </button>
      {open && (
        <div className={cn(s.card, "absolute right-0 mt-2 w-80 z-30 !p-0 overflow-hidden")} role="dialog" aria-label="การแจ้งเตือน">
          <div className="px-4 py-3 text-sm font-semibold border-b" style={{ borderColor: "var(--ic-border)" }}>การแจ้งเตือน</div>
          <div className="max-h-80 overflow-y-auto">
            {openItems.length === 0 ? <div className={cn("px-4 py-6 text-sm text-center", s.muted)}>ไม่มีเหตุการณ์ที่เปิดอยู่</div> :
              openItems.slice(0, 8).map((i) => (
                <button key={i.id} type="button" className="w-full text-left px-4 py-2.5 border-b hover:opacity-80" style={{ borderColor: "var(--ic-border)" }}
                  onClick={() => { setOpen(false); ctx?.navigate("incidents"); }}>
                  <div className="flex items-center gap-2"><StatusPill status={i.severity} /><span className="text-sm truncate">{i.title}</span></div>
                  <div className={cn("text-xs mt-0.5", s.muted)}><Updated at={i.openedAt} label="เปิดเมื่อ" /></div>
                </button>
              ))}
          </div>
          <button type="button" className={cn("w-full px-4 py-2.5 text-sm font-semibold", s.accentText)} onClick={() => { setOpen(false); ctx?.navigate("incidents"); }}>ดูทั้งหมด</button>
        </div>
      )}
    </div>
  );
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const rows: [string, string][] = [["Ctrl / ⌘ + K", "เปิด command palette"], ["R", "รีเฟรชข้อมูล"], ["F", "โหมดเต็มจอ"], ["T", "สลับธีม"], ["?", "แสดงปุ่มลัด"], ["Esc", "ปิดหน้าต่าง / ออกจากเต็มจอ"]];
  return (
    <>
      <div className={s.overlay} onClick={onClose} aria-hidden />
      <div className={s.dialog} role="dialog" aria-modal="true" aria-label="ปุ่มลัด">
        <div className="p-5">
          <h3 className="font-semibold mb-3 flex items-center gap-2"><Keyboard className="w-4 h-4" />ปุ่มลัด</h3>
          <dl className="space-y-2 text-sm">
            {rows.map(([k, v]) => <div key={k} className="flex items-center justify-between"><dt className={s.text2}>{v}</dt><dd><span className={s.kbd}>{k}</span></dd></div>)}
          </dl>
          <div className="mt-4 text-right"><button type="button" className={s.btn} onClick={onClose}>ปิด</button></div>
        </div>
      </div>
    </>
  );
}
