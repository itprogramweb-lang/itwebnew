"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { readMfaState, verifyTotp, type MfaState } from "@/frontend/infrastructure/client";
import WorkspaceShell from "@/frontend/workspace/WorkspaceShell";
import MfaGate, { mfaBlocks } from "@/frontend/workspace/MfaGate";
import { useSharedTheme } from "@/frontend/workspace/prefs";
import { api, StudioContext, type Confirm, type StudioCtx } from "./data";
import { GROUPS } from "./sections";
import { HistoryPage, JobsPage, LinePage, OverviewPage, SettingsPage, WebhooksPage } from "./pages-line";
import { ConnectionsPage } from "./pages-connections";
import { CredentialsPage, PromptsPage, ProvidersPage, TestPage, UsagePage } from "./pages-ai";

const PAGES: Record<string, () => React.ReactNode> = {
  overview: () => <OverviewPage />, connections: () => <ConnectionsPage />, line: () => <LinePage />, jobs: () => <JobsPage />, webhooks: () => <WebhooksPage />,
  providers: () => <ProvidersPage />, credentials: () => <CredentialsPage />, prompts: () => <PromptsPage />, test: () => <TestPage />,
  usage: () => <UsagePage />, history: () => <HistoryPage />, settings: () => <SettingsPage />,
};

export default function IntegrationStudio({ section }: { section: string }) {
  const [theme, setTheme] = useSharedTheme();
  const [mfa, setMfa] = useState<MfaState | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pending, setPending] = useState<Confirm | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean; id: number } | null>(null);

  const readMfa = useCallback(() => readMfaState().then(setMfa).catch(() => setMfa({ aal: null, hasFactor: false, factorId: null, freshUntil: null })), []);
  useEffect(() => { void readMfa(); }, [readMfa]);

  const showToast = useCallback((msg: string, ok = true) => {
    const id = Date.now();
    setToast({ msg, ok, id });
    window.setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 6000);
  }, []);
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const ctx: StudioCtx = useMemo(() => ({ refreshKey, confirm: setPending, toast: showToast }), [refreshKey, showToast]);

  return (
    <StudioContext.Provider value={ctx}>
      <WorkspaceShell workspace="integrations" groups={GROUPS} activeId={section} theme={theme} onTheme={setTheme}
        commands={[{ key: "refresh", label: "รีเฟรชข้อมูล", hint: "งาน", kw: "refresh reload", run: refresh }]}
        actions={<button type="button" className={cn(s.btn, s.iconBtn)} onClick={refresh} aria-label="รีเฟรชข้อมูล" title="รีเฟรช"><RefreshCw className="w-4 h-4" /></button>}>
        <div className="px-4 lg:px-8 py-6 max-w-6xl">
          {mfa === null ? (
            <div className={cn("flex items-center justify-center gap-2 py-24 text-sm", s.muted)}><Loader2 className="w-4 h-4 animate-spin" />กำลังตรวจสอบสิทธิ์และ MFA...</div>
          ) : mfaBlocks(mfa) ? (
            <MfaGate title="ศูนย์จัดการ AI และระบบเชื่อมต่อ" mfa={mfa} onVerified={() => void readMfa()} />
          ) : PAGES[section]?.()}
        </div>
        {pending && <ConfirmDialog action={pending} onClose={() => setPending(null)} onDone={(data) => { setPending(null); showToast("ดำเนินการสำเร็จ"); pending.onDone?.(data); refresh(); }} />}
        {toast && <div className={s.toast} role="status" style={{ borderLeft: `3px solid var(${toast.ok ? "--ic-ok" : "--ic-bad"})` }}>{toast.msg}</div>}
      </WorkspaceShell>
    </StudioContext.Provider>
  );
}

function ConfirmDialog({ action, onClose, onDone }: { action: Confirm; onClose: () => void; onDone: (data: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsTotp, setNeedsTotp] = useState(false);
  const [code, setCode] = useState("");

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    if (needsTotp) {
      const v = await verifyTotp(code);
      if (!v.ok) { setBusy(false); setError(v.message ?? "ยืนยันไม่สำเร็จ"); return; }
    }
    const r = await api("POST", action.op, action.args ?? {});
    setBusy(false);
    if (r.ok) return onDone(r.data);
    if (r.error === "mfa_stale") setNeedsTotp(true);
    setError(r.message);
  };

  return (
    <>
      <div className={s.overlay} onClick={onClose} aria-hidden />
      <form className={s.dialog} role="dialog" aria-modal="true" aria-label={action.title} onSubmit={submit}>
        <div className="p-5 space-y-3">
          <h3 className="font-bold">{action.title}</h3>
          <p className={cn("text-sm leading-relaxed", s.text2)}>{action.description}</p>
          {needsTotp && (
            <input autoFocus className={cn(s.input, "tracking-[0.4em] text-center font-semibold")} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="รหัส TOTP 6 หลัก" placeholder="รหัส TOTP" />
          )}
          {error && <div className="text-sm" role="alert" style={{ color: "var(--ic-bad)" }}>{error}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" className={s.btn} onClick={onClose}>ยกเลิก</button>
            <button type="submit" autoFocus={!needsTotp} className={cn(s.btn, action.danger ? s.btnDanger : s.btnPrimary)} disabled={busy || (needsTotp && code.length !== 6)}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : needsTotp ? <KeyRound className="w-4 h-4" /> : null}ยืนยัน
            </button>
          </div>
        </div>
      </form>
    </>
  );
}
