"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, CircleDashed, KeyRound, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "./infra.module.css";
import { STATUS_TH, fmtDateTime, infraGet, infraPost, readMfaState, verifyTotp } from "./client";
import type { ActionDef } from "./context";

type Job = { id: string; type: string; state: string; steps: { name: string; state: string; at: string; detail: string }[]; result: unknown; error: string | null; startedAt?: string | null; finishedAt?: string | null };
type Phase = "checking" | "confirm" | "running" | "done" | "error";

export default function ActionDialog({ action, onClose, onToast }: { action: ActionDef; onClose: () => void; onToast: (m: string, t?: "ok" | "bad" | "info") => void }) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [needMfa, setNeedMfa] = useState(false);
  const [hasFactor, setHasFactor] = useState(true);
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!action.fresh) { if (!cancelled) setPhase("confirm"); return; }
      const m = await readMfaState().catch(() => null);
      if (cancelled) return;
      setHasFactor(!!m?.hasFactor);
      setNeedMfa(!m?.freshUntil || m.freshUntil < Date.now() + 30_000);
      setPhase("confirm");
    })();
    return () => { cancelled = true; };
  }, [action]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && phase !== "running") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, onClose]);

  useEffect(() => {
    if (!job || !["queued", "running"].includes(job.state)) return;
    const iv = window.setInterval(async () => {
      const r = await infraGet<Job>("jobs", { id: job.id });
      if (!r.ok) return;
      setJob(r.data);
      if (!["queued", "running"].includes(r.data.state)) {
        setPhase(r.data.state === "succeeded" ? "done" : "error");
        if (r.data.state !== "succeeded") setError(r.data.error ?? "งานไม่สำเร็จ");
        onToast(r.data.state === "succeeded" ? `${action.title}: สำเร็จ` : `${action.title}: ${r.data.error ?? "ไม่สำเร็จ"}`, r.data.state === "succeeded" ? "ok" : "bad");
        action.onDone?.(r.data.result);
      }
    }, 2000);
    return () => window.clearInterval(iv);
  }, [job, action, onToast]);

  const canSubmit = phase === "confirm" && !busy && (!action.confirmWord || word.trim() === action.confirmWord) &&
    (!needMfa || /^\d{6}$/.test(code)) && (!action.fresh || hasFactor);

  async function submit() {
    setBusy(true);
    setError(null);
    if (needMfa) {
      const v = await verifyTotp(code);
      if (!v.ok) { setError(v.message ?? "ยืนยัน MFA ไม่สำเร็จ"); setBusy(false); return; }
      setNeedMfa(false);
    }
    const r = await infraPost<{ job?: string; state?: string } & Record<string, unknown>>(action.op, action.args ?? {});
    setBusy(false);
    if (!r.ok) {
      if (r.error === "mfa_stale" || r.error === "mfa_required") setNeedMfa(true);
      setError(r.message);
      return;
    }
    if (r.data && typeof r.data.job === "string") {
      setPhase("running");
      setJob({ id: r.data.job, type: action.op, state: r.data.state ?? "queued", steps: [], result: null, error: null });
    } else {
      setResult(r.data);
      setPhase("done");
      onToast(`${action.title}: สำเร็จ`, "ok");
      action.onDone?.(r.data);
    }
  }

  return (
    <>
      <div className={s.overlay} onClick={() => phase !== "running" && onClose()} aria-hidden />
      <div className={s.dialog} role="dialog" aria-modal="true" aria-labelledby="ic-action-title">
        <div className="p-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl grid place-items-center shrink-0" style={{ background: action.danger ? "var(--ic-bad-soft)" : "var(--ic-accent-soft)", color: action.danger ? "var(--ic-bad)" : "var(--ic-accent-2)" }}>
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 id="ic-action-title" className="font-semibold">{action.title}</h3>
              <p className={cn("text-sm mt-1 leading-relaxed", s.text2)}>{action.description}</p>
            </div>
          </div>
          {action.impact && action.impact.length > 0 && (
            <ul className={cn("mt-4 text-sm space-y-1.5 rounded-xl p-3", s.surface2)}>
              {action.impact.map((x, i) => <li key={i} className="flex gap-2"><span className={s.accentText}>•</span><span className={s.text2}>{x}</span></li>)}
            </ul>
          )}

          {phase === "checking" && <div className={cn("mt-4 text-sm flex items-center gap-2", s.muted)}><Loader2 className="w-4 h-4 animate-spin" />กำลังตรวจสถานะ MFA...</div>}

          {phase === "confirm" && (
            <div className="mt-4 space-y-3">
              {action.fresh && !hasFactor && (
                <div className="text-sm rounded-xl p-3" style={{ background: "var(--ic-warn-soft)" }}>
                  บัญชีนี้ยังไม่ได้ตั้งค่า MFA (TOTP) — ตั้งค่าได้ที่ <a className="underline font-semibold" href="/dashboard/account">บัญชีของฉัน</a>
                </div>
              )}
              {needMfa && hasFactor && (
                <label className="block">
                  <span className="text-xs font-semibold flex items-center gap-1.5 mb-1.5"><KeyRound className="w-3.5 h-3.5" />ยืนยัน MFA: รหัส 6 หลักจากแอป Authenticator</span>
                  <input className={cn(s.input, "tracking-[0.4em] text-center font-semibold")} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                    value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="รหัส TOTP" autoFocus />
                  <span className={cn("text-[11px] mt-1 block", s.muted)}>คำสั่งนี้ต้องยืนยัน MFA ใหม่ภายใน 15 นาทีล่าสุด</span>
                </label>
              )}
              {action.confirmWord && (
                <label className="block">
                  <span className="text-xs font-semibold mb-1.5 block">พิมพ์ <code className={s.mono}>{action.confirmWord}</code> เพื่อยืนยัน</span>
                  <input className={s.input} value={word} onChange={(e) => setWord(e.target.value)} aria-label="คำยืนยัน" autoComplete="off" />
                </label>
              )}
            </div>
          )}

          {(phase === "running" || (phase !== "confirm" && job)) && job && (
            <div className="mt-4">
              <div className="text-xs font-semibold mb-2 flex items-center gap-2">
                {job.state === "running" || job.state === "queued" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                สถานะงาน: {STATUS_TH[job.state] ?? job.state}
              </div>
              <ol className="space-y-2">
                {job.steps.length === 0 && <li className={cn("text-xs", s.muted)}>รอ broker เริ่มงาน...</li>}
                {job.steps.map((st, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    {st.state === "success" ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--ic-ok)" }} />
                      : st.state === "failed" ? <XCircle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: "var(--ic-bad)" }} />
                        : st.state === "running" ? <Loader2 className="w-4 h-4 mt-0.5 shrink-0 animate-spin" style={{ color: "var(--ic-accent)" }} />
                          : <CircleDashed className={cn("w-4 h-4 mt-0.5 shrink-0", s.muted)} />}
                    <div className="min-w-0">
                      <div>{st.name}</div>
                      {st.detail && <div className={cn("text-xs break-words", s.muted)}>{st.detail}</div>}
                      <div className={cn("text-[11px]", s.muted)}>{fmtDateTime(st.at)}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {phase === "done" && !job && result !== null && (
            <div className="mt-4 text-sm rounded-xl p-3" style={{ background: "var(--ic-ok-soft)" }}>ดำเนินการสำเร็จ</div>
          )}
          {error && <div className="mt-4 text-sm rounded-xl p-3" role="alert" style={{ background: "var(--ic-bad-soft)", color: "var(--ic-bad)" }}>{error}</div>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t" style={{ borderColor: "var(--ic-border)" }}>
          {phase === "confirm" ? (
            <>
              <button type="button" className={s.btn} onClick={onClose}>ยกเลิก</button>
              <button type="button" className={cn(s.btn, action.danger ? s.btnDanger : s.btnPrimary)} disabled={!canSubmit} onClick={submit}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}ยืนยันดำเนินการ
              </button>
            </>
          ) : (
            <button type="button" className={s.btn} disabled={phase === "running" && !!job && ["queued", "running"].includes(job.state) && false} onClick={onClose}>
              {phase === "running" ? "ปิด (งานยังทำต่อเบื้องหลัง)" : "ปิด"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
