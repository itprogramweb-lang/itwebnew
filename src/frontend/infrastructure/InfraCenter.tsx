"use client";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Bell, Command, KeyRound, Keyboard, Loader2, Maximize2, Minimize2, Monitor, Moon, RefreshCw, Search, ShieldAlert, Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";
import s from "./infra.module.css";
import { readMfaState, verifyTotp, type MfaState } from "./client";
import { DEFAULT_WIDGETS, InfraContext, useInfra, type ActionDef, type InfraCtx, type Prefs, type SectionId } from "./context";
import { SECTIONS, sectionPath } from "./sections";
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

const PREFS_KEY = "itweb-infra-prefs-v1";

function loadPrefs(): Prefs {
  const base: Prefs = { theme: "system", density: "comfortable", range: "24h", refreshSeconds: 30, widgets: DEFAULT_WIDGETS.map((id) => ({ id, visible: true })) };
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
    };
  } catch {
    return base;
  }
}

function usePrefersDark() {
  const [dark, setDark] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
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
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [full, setFull] = useState(false);
  const [mfa, setMfa] = useState<MfaState | null>(null);
  const prefersDark = usePrefersDark();
  const theme = prefs.theme === "system" ? (prefersDark ? "dark" : "light") : prefs.theme;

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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); return; }
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "r") refresh();
      else if (e.key === "f") setFull((f) => !f);
      else if (e.key === "t") setPrefs({ theme: theme === "dark" ? "light" : "dark" });
      else if (e.key === "?") setHelp(true);
      else if (e.key === "Escape") { setFull(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refresh, setPrefs, theme]);

  const ctx: InfraCtx = useMemo(() => ({
    refreshKey, refreshSeconds: prefs.refreshSeconds, now, prefs, setPrefs, navigate, runAction: setAction, toast: showToast, refresh,
  }), [refreshKey, prefs, now, setPrefs, navigate, showToast, refresh]);

  const body = mfa === null ? (
    <div className={cn("flex items-center justify-center gap-2 py-24 text-sm", s.muted)}><Loader2 className="w-4 h-4 animate-spin" />กำลังตรวจสอบสิทธิ์และ MFA...</div>
  ) : mfa.aal !== "aal2" ? (
    <MfaGate mfa={mfa} onVerified={() => readMfaState().then(setMfa)} />
  ) : (
    <SectionBody section={section} />
  );

  return (
    <InfraContext.Provider value={ctx}>
      <div className={cn(s.root, "-m-4 lg:-m-8 min-h-[calc(100%+2rem)] lg:min-h-[calc(100%+4rem)]", full && s.fullscreen)} data-theme={theme} data-density={prefs.density}>
        <header className={s.hero}>
          <div className={s.heroGlow} aria-hidden />
          <div className="relative px-4 lg:px-8 pt-5 pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide uppercase" style={{ color: "var(--ic-accent-2)" }}>
                  <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: "var(--ic-accent)" }} />CT Infrastructure Command Center
                </div>
                <h1 className="text-xl lg:text-2xl font-bold tracking-tight mt-1">ศูนย์ควบคุมโครงสร้างพื้นฐาน</h1>
                <p className={cn("text-sm mt-0.5", s.muted)}>{SECTIONS.find((x) => x.id === section)?.desc}</p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {mfa?.aal === "aal2" && <HeaderStatus />}
                <button type="button" className={cn(s.btn, "hidden sm:inline-flex")} onClick={() => setPalette(true)} aria-label="เปิด command palette">
                  <Search className="w-4 h-4" /><span className={s.muted}>ค้นหา / สั่งงาน</span><span className={s.kbd}>Ctrl K</span>
                </button>
                <button type="button" className={cn(s.btn, s.iconBtn)} onClick={refresh} aria-label="รีเฟรชข้อมูล" title="รีเฟรช (R)"><RefreshCw className="w-4 h-4" /></button>
                {mfa?.aal === "aal2" && <NotificationBell />}
                <button type="button" className={cn(s.btn, s.iconBtn)} title="ธีม (T)" aria-label={`ธีมปัจจุบัน ${prefs.theme}`}
                  onClick={() => setPrefs({ theme: prefs.theme === "light" ? "dark" : prefs.theme === "dark" ? "system" : "light" })}>
                  {prefs.theme === "light" ? <Sun className="w-4 h-4" /> : prefs.theme === "dark" ? <Moon className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
                </button>
                <button type="button" className={cn(s.btn, s.iconBtn)} onClick={() => setFull((f) => !f)} aria-label="เต็มจอ" title="เต็มจอ (F)">
                  {full ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <button type="button" className={cn(s.btn, s.iconBtn, "hidden sm:inline-flex")} onClick={() => setHelp(true)} aria-label="ปุ่มลัด" title="ปุ่มลัด (?)"><Keyboard className="w-4 h-4" /></button>
              </div>
            </div>
            <nav className={cn(s.tabBar, "mt-4 -mx-1 px-1")} aria-label="ส่วนของศูนย์ควบคุม">
              {SECTIONS.map((x) => {
                const Icon = x.icon;
                return (
                  <Link key={x.id} href={sectionPath(x.id)} className={cn(s.tab, x.id === section && s.tabActive)} aria-current={x.id === section ? "page" : undefined}>
                    <Icon className="w-3.5 h-3.5" />{x.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        </header>
        <main className="px-4 lg:px-8 py-6">{body}</main>
        {palette && <Palette onClose={() => setPalette(false)} onPick={(fn) => { setPalette(false); fn(); }} ctx={ctx} setFull={setFull} />}
        {help && <ShortcutHelp onClose={() => setHelp(false)} />}
        {action && <ActionDialog action={action} onClose={() => { setAction(null); refresh(); }} onToast={showToast} />}
        {toast && (
          <div className={s.toast} role="status" style={{ borderLeft: `3px solid ${toast.tone === "ok" ? "var(--ic-ok)" : toast.tone === "bad" ? "var(--ic-bad)" : "var(--ic-info)"}` }}>{toast.msg}</div>
        )}
      </div>
    </InfraContext.Provider>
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

function MfaGate({ mfa, onVerified }: { mfa: MfaState; onVerified: () => void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn(s.card, "max-w-lg mx-auto mt-6 text-center")}>
      <div className="w-12 h-12 mx-auto rounded-2xl grid place-items-center mb-3" style={{ background: "var(--ic-accent-soft)", color: "var(--ic-accent-2)" }}><ShieldAlert className="w-6 h-6" /></div>
      <h2 className="font-bold">ต้องยืนยัน MFA ก่อนเข้าใช้</h2>
      <p className={cn("text-sm mt-1 leading-relaxed", s.muted)}>ศูนย์ควบคุมโครงสร้างพื้นฐานเปิดให้เฉพาะ Super Admin ที่ยืนยันตัวตนด้วย TOTP (MFA ระดับ aal2) ในเซสชันนี้</p>
      {mfa.hasFactor ? (
        <form className="mt-4 flex gap-2" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr(null);
          const r = await verifyTotp(code); setBusy(false);
          if (r.ok) onVerified(); else setErr(r.message ?? "ยืนยันไม่สำเร็จ");
        }}>
          <input className={cn(s.input, "tracking-[0.4em] text-center font-semibold")} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="รหัส TOTP 6 หลัก" placeholder="000000" />
          <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={busy || code.length !== 6}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}ยืนยัน</button>
        </form>
      ) : (
        <div className="mt-4 text-sm">
          บัญชีนี้ยังไม่ได้ตั้งค่า MFA — <Link href="/dashboard/account" className={cn("font-semibold underline", s.accentText)}>ตั้งค่า MFA ที่หน้าบัญชีของฉัน</Link>
        </div>
      )}
      {err && <div className="mt-3 text-sm" role="alert" style={{ color: "var(--ic-bad)" }}>{err}</div>}
    </div>
  );
}

function Palette({ onClose, onPick, ctx, setFull }: { onClose: () => void; onPick: (fn: () => void) => void; ctx: InfraCtx; setFull: (fn: (f: boolean) => boolean) => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const items = useMemo(() => {
    const nav = SECTIONS.map((x) => ({ key: "nav-" + x.id, label: x.label, hint: "ไปที่หน้า", kw: x.keywords + " " + x.desc, run: () => ctx.navigate(x.id) }));
    const acts = [
      { key: "a-refresh", label: "รีเฟรชข้อมูลทั้งหมด", hint: "R", kw: "refresh reload", run: () => ctx.refresh() },
      { key: "a-theme", label: "สลับธีมสว่าง/มืด", hint: "T", kw: "theme dark light", run: () => ctx.setPrefs({ theme: ctx.prefs.theme === "dark" ? "light" : "dark" }) },
      { key: "a-full", label: "โหมดเต็มจอ (มอนิเตอร์)", hint: "F", kw: "fullscreen monitor", run: () => setFull((f) => !f) },
      { key: "a-tel", label: "เก็บ telemetry ใหม่ทันที", hint: "งาน", kw: "telemetry refresh collect", run: () => ctx.runAction({ op: "telemetry.refresh", title: "เก็บ telemetry ใหม่", description: "สั่ง itweb-ops-telemetry ให้เก็บสถานะระบบรอบใหม่ทันที (ใช้เวลาไม่กี่วินาที)" }) },
      { key: "a-deploy", label: "ตรวจ release ที่อนุมัติแล้ว", hint: "MFA", kw: "deploy release check github", run: () => ctx.runAction({ op: "deploy.check", fresh: true, title: "ตรวจ release ที่อนุมัติแล้ว", description: "สั่ง deploy controller ทำงานหนึ่งรอบ: จะ deploy เฉพาะ commit ล่าสุดของ candidate ที่ผ่าน CI, ได้รับอนุมัติ และมี attestation ถูกต้องเท่านั้น", impact: ["ถ้ามี release ใหม่ที่อนุมัติแล้ว เว็บจะสลับ release (หยุดตอบสนองราว 10–30 วินาที)", "ถ้าไม่มี จะไม่มีการเปลี่ยนแปลง"] }) },
    ];
    const all = [...nav, ...acts];
    const t = q.trim().toLowerCase();
    return t ? all.filter((i) => (i.label + " " + i.kw).toLowerCase().includes(t)) : all;
  }, [q, ctx, setFull]);
  return (
    <>
      <div className={s.overlay} onClick={onClose} aria-hidden />
      <div className={cn(s.dialog, s.palette)} role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="flex items-center gap-2 px-4 h-12 border-b" style={{ borderColor: "var(--ic-border)" }}>
          <Command className={cn("w-4 h-4", s.muted)} />
          <input autoFocus className="flex-1 bg-transparent outline-none text-sm" placeholder="พิมพ์ชื่อหน้า หรือคำสั่ง..." value={q} aria-label="ค้นหาคำสั่ง"
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === "Enter" && items[idx]) { e.preventDefault(); onPick(items[idx].run); }
              else if (e.key === "Escape") onClose();
            }} />
          <span className={s.kbd}>Esc</span>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2" role="listbox">
          {items.length === 0 && <li className={cn("px-3 py-6 text-sm text-center", s.muted)}>ไม่พบคำสั่ง</li>}
          {items.map((it, i) => (
            <li key={it.key} role="option" aria-selected={i === idx}>
              <button type="button" className={cn("w-full flex items-center justify-between gap-3 px-3 h-10 rounded-lg text-sm text-left", i === idx && s.surface3)}
                onMouseEnter={() => setIdx(i)} onClick={() => onPick(it.run)}>
                <span>{it.label}</span><span className={cn("text-xs", s.muted)}>{it.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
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
