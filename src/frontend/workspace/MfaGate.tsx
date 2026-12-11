"use client";
import { useState } from "react";
import Link from "next/link";
import { KeyRound, Loader2, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { verifyTotp, type MfaState } from "@/frontend/infrastructure/client";

export default function MfaGate({ title, mfa, onVerified }: { title: string; mfa: MfaState; onVerified: () => void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn(s.card, "max-w-lg mx-auto mt-6 text-center")}>
      <div className="w-12 h-12 mx-auto rounded-2xl grid place-items-center mb-3" style={{ background: "var(--ic-accent-soft)", color: "var(--ic-accent-2)" }}><ShieldAlert className="w-6 h-6" /></div>
      <h2 className="font-bold">ต้องยืนยัน MFA ก่อนเข้าใช้</h2>
      <p className={cn("text-sm mt-1 leading-relaxed", s.muted)}>{title}เปิดให้เฉพาะ Super Admin ที่ยืนยันตัวตนด้วย TOTP (MFA ระดับ aal2) ในเซสชันนี้</p>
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
