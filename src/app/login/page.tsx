"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  GraduationCap,
  LogIn,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import Button from "@/components/ui/Button";
import { FormInput } from "@/components/ui/Form";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { siteData } from "@/data/site";
import { hasRecentTotpVerification } from "@/lib/mfaAssurance";

function getSafeLoginDestination(search: string): string {
  const candidate = new URLSearchParams(search).get("next");
  if (!candidate || !candidate.startsWith("/") || candidate.startsWith("//")) {
    return "/dashboard";
  }

  try {
    const target = new URL(candidate, window.location.origin);
    if (target.origin !== window.location.origin) return "/dashboard";
    if (target.pathname !== "/ops-status" && !target.pathname.startsWith("/ops-status/")) {
      return "/dashboard";
    }
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/dashboard";
  }
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [mfaChallenge, setMfaChallenge] = useState<{ factorId: string; challengeId: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  const continueLogin = useCallback(async (supabase: ReturnType<typeof createBrowserSupabaseClient>) => {
    const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError) throw new Error("ตรวจสอบการยืนยันตัวตนเพิ่มเติมไม่สำเร็จ");
    if (hasRecentTotpVerification(assurance) || assurance.nextLevel !== "aal2") {
      router.replace(getSafeLoginDestination(window.location.search));
      return;
    }
    const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp?.find((item) => item.status === "verified");
    if (factorsError || !factor) throw new Error("บัญชีนี้ต้องยืนยัน MFA แต่ไม่พบ TOTP ที่ยืนยันแล้ว");
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: factor.id });
    if (challengeError || !challenge) throw new Error("เริ่มการยืนยัน MFA ไม่สำเร็จ");
    setMfaChallenge({ factorId: factor.id, challengeId: challenge.id });
    setMfaCode("");
  }, [router]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setResetSuccess(params.get("reset") === "success");

    const supabase = createBrowserSupabaseClient();
    void (async () => {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (data.session) await continueLogin(supabase);
      } catch {
        setError("ตรวจสอบ session หรือ MFA ไม่สำเร็จ กรุณาเข้าสู่ระบบใหม่");
      } finally {
        setCheckingSession(false);
      }
    })();
  }, [continueLogin]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const supabase = createBrowserSupabaseClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      setLoading(false);
      setError("อีเมลหรือรหัสผ่านไม่ถูกต้อง");
      return;
    }
    try {
      await continueLogin(supabase);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ยืนยัน MFA ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallenge) return;
    setLoading(true);
    setError(null);
    const supabase = createBrowserSupabaseClient();
    const { error: verifyError } = await supabase.auth.mfa.verify({
      factorId: mfaChallenge.factorId,
      challengeId: mfaChallenge.challengeId,
      code: mfaCode.trim(),
    });
    if (verifyError) {
      setError("รหัส MFA ไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่");
      setLoading(false);
      return;
    }
    router.replace(getSafeLoginDestination(window.location.search));
    setLoading(false);
  };

  if (checkingSession) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50">
        <div className="text-sm text-slate-500">กำลังตรวจสอบสถานะเข้าสู่ระบบ...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50">
      {/* Left side - Brand */}
      <div className="lg:w-1/2 relative bg-brand-gradient text-white p-8 lg:p-14 overflow-hidden flex flex-col">
        <div className="absolute inset-0 bg-brand-mesh opacity-30" />
        <div className="absolute -top-20 -right-20 w-80 h-80 rounded-full bg-white/10 blur-3xl" />
        <div className="absolute -bottom-20 -left-20 w-80 h-80 rounded-full bg-amber-300/30 blur-3xl" />

        <Link href="/" className="relative inline-flex items-center gap-2.5 w-fit">
          <div className="w-11 h-11 rounded-2xl bg-white/15 backdrop-blur grid place-items-center">
            <GraduationCap className="w-6 h-6" strokeWidth={2.5} />
          </div>
          <div>
            <div className="font-semibold leading-tight">{siteData.shortName}</div>
            <div className="text-xs opacity-90">{siteData.universityName}</div>
          </div>
        </Link>

        <div className="relative my-auto py-12">
          <h1 className="max-w-md text-3xl font-semibold leading-tight lg:text-5xl">
            ยินดีต้อนรับสู่ระบบหลังบ้าน
          </h1>
          <p className="mt-4 text-white/90 max-w-md leading-relaxed">
            จัดการเนื้อหาเว็บไซต์ ผลงาน ข่าวสาร และข้อร้องเรียน
            ในที่เดียว ออกแบบมาให้ง่ายและรวดเร็ว
          </p>

          <div className="mt-8 inline-flex items-center gap-2 bg-white/15 backdrop-blur px-4 py-2 rounded-full text-sm">
            <ShieldCheck className="w-4 h-4" />
            ระบบจัดการสำหรับผู้ดูแลเว็บไซต์
          </div>
        </div>
        <div className="relative text-sm opacity-80">
          © {new Date().getFullYear()} {siteData.universityName}
        </div>
      </div>

      {/* Right side - Form */}
      <div className="lg:w-1/2 flex items-center justify-center p-8 lg:p-14">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-8 text-center">
            <Link href="/" className="inline-flex items-center gap-2">
              <div className="w-10 h-10 rounded-2xl bg-brand-gradient grid place-items-center text-white">
                <GraduationCap className="w-5 h-5" strokeWidth={2.5} />
              </div>
              <span className="font-semibold text-slate-900">{siteData.shortName}</span>
            </Link>
          </div>

          <h2 className="text-2xl font-semibold text-slate-900">เข้าสู่ระบบ</h2>
          <p className="text-sm text-slate-500 mt-1">
            สำหรับผู้ดูแลเว็บไซต์ กรุณาใช้อีเมลและรหัสผ่านที่ได้รับอนุญาต
          </p>

          {resetSuccess && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
              <span>ตั้งรหัสผ่านใหม่สำเร็จ กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่</span>
            </div>
          )}

          <form onSubmit={mfaChallenge ? handleMfaSubmit : handleSubmit} className="mt-6 space-y-4">
            {mfaChallenge ? (
              <>
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                  บัญชีนี้เปิดใช้ MFA แล้ว กรุณากรอกรหัสจากแอป Authenticator เพื่อดำเนินการต่อ
                </div>
                <label className="block text-sm font-medium text-slate-700">รหัส MFA 6 หลัก
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                    className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2 text-slate-900"
                  />
                </label>
              </>
            ) : (
              <>
                <div>
                  <FormInput
                    label="อีเมล"
                    type="email"
                    placeholder="you@rmutt.ac.th"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <FormInput
                    label="รหัสผ่าน"
                    type="password"
                    placeholder="รหัสผ่าน"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <div className="mt-2 text-right">
                    <Link href="/forgot-password" className="text-sm text-brand-600 hover:text-brand-700 transition">
                      ลืมรหัสผ่าน?
                    </Link>
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-xl p-3 text-sm text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <Button type="submit" size="lg" fullWidth disabled={loading}>
              <LogIn className="w-4 h-4" />
              {loading ? "กำลังตรวจสอบ..." : mfaChallenge ? "ยืนยัน MFA" : "เข้าสู่ระบบ"}
            </Button>
          </form>

          <div className="mt-6 text-center">
            <Link
              href="/"
              className="text-sm text-slate-500 hover:text-brand-600 transition"
            >
              ← กลับสู่หน้าหลัก
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
