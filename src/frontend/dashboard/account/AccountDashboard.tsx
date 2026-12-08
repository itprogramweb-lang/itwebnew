"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  MessageCircle,
  Power,
  ShieldCheck,
  KeyRound,
} from "lucide-react";
import Button from "@/components/ui/Button";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type LineStatusResponse = {
  line?: {
    connected: boolean;
    displayName: string | null;
    pictureUrl: string | null;
    notifyEnabled: boolean;
    linkedAt: string | null;
    revokedAt: string | null;
  };
  eligibility?: {
    isDepartmentHead: boolean;
  };
  error?: string;
};

type Notice = {
  tone: "success" | "error";
  message: string;
};

const emptyLineStatus: NonNullable<LineStatusResponse["line"]> = {
  connected: false,
  displayName: null,
  pictureUrl: null,
  notifyEnabled: false,
  linkedAt: null,
  revokedAt: null,
};

async function getAuthHeaders() {
  const supabase = createBrowserSupabaseClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("กรุณาเข้าสู่ระบบใหม่");
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

function formatDate(value: string | null) {
  if (!value) return "-";

  try {
    return new Intl.DateTimeFormat("th-TH", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function readCallbackNotice(): Notice | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const line = params.get("line");

  if (line === "connected") {
    return { tone: "success", message: "เชื่อม LINE สำเร็จ" };
  }

  if (line === "error") {
    return {
      tone: "error",
      message: "เชื่อม LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
    };
  }

  return null;
}

export default function AccountDashboard() {
  const [lineStatus, setLineStatus] = useState(emptyLineStatus);
  const [isDepartmentHead, setIsDepartmentHead] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaPending, setMfaPending] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaNotice, setMfaNotice] = useState<string | null>(null);

  const addFriendUrl = process.env.NEXT_PUBLIC_LINE_ADD_FRIEND_URL;

  const eligibilityMessage = useMemo(() => {
    if (isDepartmentHead) {
      return "บัญชีนี้เป็นหัวหน้าสาขาปัจจุบัน หากเชื่อม LINE แล้ว ระบบจะส่งแจ้งเตือนข้อร้องเรียนผ่าน LINE ให้บัญชีนี้";
    }

    return "บัญชีนี้สามารถเชื่อม LINE ได้ แต่จะได้รับแจ้งเตือนข้อร้องเรียนเฉพาะเมื่อเป็นหัวหน้าสาขาปัจจุบันเท่านั้น";
  }, [isDepartmentHead]);

  const loadStatus = async () => {
    setLoading(true);
    setError(null);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/account/line/status", { headers });
      const data = (await res.json().catch(() => ({}))) as LineStatusResponse;

      if (!res.ok) {
        throw new Error(data.error || "ไม่สามารถโหลดสถานะ LINE ได้");
      }

      setLineStatus(data.line ?? emptyLineStatus);
      setIsDepartmentHead(data.eligibility?.isDepartmentHead === true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ไม่สามารถโหลดสถานะ LINE ได้");
      setLineStatus(emptyLineStatus);
      setIsDepartmentHead(false);
    } finally {
      setLoading(false);
    }
  };

  const loadMfaStatus = async () => {
    const supabase = createBrowserSupabaseClient();
    const { data, error: factorError } = await supabase.auth.mfa.listFactors();
    if (factorError) {
      setMfaError("อ่านสถานะ MFA ไม่สำเร็จ");
      return;
    }
    setMfaEnabled((data?.totp ?? []).some((factor) => factor.status === "verified"));
    setMfaPending((data?.all ?? []).some((factor) => factor.factor_type === "totp" && factor.status === "unverified"));
  };

  const startMfaSetup = async () => {
    setMfaBusy(true);
    setMfaError(null);
    setMfaNotice(null);
    const supabase = createBrowserSupabaseClient();
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    if (listError) {
      setMfaError("ตรวจสอบ MFA ปัจจุบันไม่สำเร็จ");
      setMfaBusy(false);
      return;
    }
    if ((factors?.all ?? []).some((factor) => factor.factor_type === "totp" && factor.status === "unverified")) {
      setMfaPending(true);
      setMfaError("พบการตั้งค่า TOTP ที่ยังไม่ยืนยัน กรุณาดำเนินการหรือขอให้ผู้ดูแลช่วยตรวจรายการเดิมก่อนเริ่มใหม่");
      setMfaBusy(false);
      return;
    }
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "IT RMUTT infrastructure access",
    });
    if (enrollError || !data?.totp) {
      setMfaError("เริ่มตั้งค่า TOTP ไม่สำเร็จ");
      setMfaBusy(false);
      return;
    }
    setMfaSetup({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    setMfaCode("");
    setMfaBusy(false);
  };

  const verifyMfaSetup = async () => {
    if (!mfaSetup) return;
    setMfaBusy(true);
    setMfaError(null);
    const supabase = createBrowserSupabaseClient();
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
      factorId: mfaSetup.factorId,
      code: mfaCode.trim(),
    });
    if (verifyError) {
      setMfaError("รหัสยืนยันไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่");
      setMfaBusy(false);
      return;
    }
    const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assuranceError || assurance.currentLevel !== "aal2") {
      setMfaError("MFA ยังไม่ผ่านการยืนยันระดับ aal2");
      setMfaBusy(false);
      return;
    }
    setMfaEnabled(true);
    setMfaPending(false);
    setMfaSetup(null);
    setMfaCode("");
    setMfaNotice("เปิดใช้ MFA แล้ว การเข้าถึงระบบจัดการต้องยืนยัน MFA ใน session ปัจจุบัน");
    setMfaBusy(false);
  };

  useEffect(() => {
    setNotice(readCallbackNotice());
    loadStatus();
    void loadMfaStatus();
  }, []);

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/account/line/connect", {
        method: "POST",
        headers,
        body: JSON.stringify({
          redirect_path: "/dashboard/account",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        authorizationUrl?: string;
        error?: string;
      };

      if (!res.ok || !data.authorizationUrl) {
        throw new Error(data.error || "ไม่สามารถเริ่มเชื่อม LINE ได้");
      }

      window.location.href = data.authorizationUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "ไม่สามารถเริ่มเชื่อม LINE ได้");
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setError(null);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/account/line/disconnect", {
        method: "DELETE",
        headers,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        throw new Error(data.error || "ไม่สามารถยกเลิกการเชื่อม LINE ได้");
      }

      setNotice({
        tone: "success",
        message: "ยกเลิกการเชื่อม LINE แล้ว",
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "ไม่สามารถยกเลิกการเชื่อม LINE ได้");
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl">
      <section className="mb-5 overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <div className="border-b border-slate-100 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-900">การยืนยันตัวตนหลายขั้นตอน (MFA)</h2>
                <p className="mt-1 text-sm leading-6 text-slate-500">บัญชีที่ได้รับสิทธิ์ infrastructure ต้องยืนยัน TOTP ระดับ aal2 ก่อนใช้ gateway หรือจัดการสิทธิ์</p>
              </div>
            </div>
            <span className={cn("inline-flex w-fit items-center rounded-full border px-3 py-1 text-xs font-semibold", mfaEnabled ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-800")}>
              {mfaEnabled ? "เปิดใช้แล้ว" : "ยังไม่เปิดใช้"}
            </span>
          </div>
        </div>
        <div className="space-y-4 p-5 sm:p-6">
          {mfaError && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{mfaError}</div>}
          {mfaNotice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{mfaNotice}</div>}
          {mfaSetup ? (
            <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
              <img src={mfaSetup.qrCode} alt="QR สำหรับตั้งค่า TOTP" className="h-44 w-44 rounded-xl border border-slate-200 bg-white p-2" />
              <div className="space-y-3">
                <p className="text-sm leading-6 text-slate-600">สแกน QR ด้วยแอป Authenticator แล้วกรอกรหัส 6 หลักเพื่อยืนยัน อาจใช้ secret ด้านล่างแทนการสแกนได้ อย่าแชร์ภาพหรือ secret นี้</p>
                <code className="block select-all break-all rounded-xl bg-slate-50 p-3 text-sm text-slate-800">{mfaSetup.secret}</code>
                <label className="block text-sm font-medium text-slate-700">รหัสยืนยัน TOTP
                  <input value={mfaCode} onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2" />
                </label>
                <Button onClick={verifyMfaSetup} disabled={mfaBusy || mfaCode.length !== 6} className="w-full sm:w-auto">{mfaBusy ? "กำลังยืนยัน..." : "ยืนยันและเปิดใช้ MFA"}</Button>
              </div>
            </div>
          ) : mfaEnabled ? (
            <p className="text-sm leading-6 text-slate-600">เมื่อเข้าสู่ระบบ บัญชีนี้จะต้องทำ TOTP challenge ก่อนดำเนินการที่ต้องใช้สิทธิ์ infrastructure การยกเลิก factor ยังไม่เปิดผ่านหน้านี้</p>
          ) : mfaPending ? (
            <p className="text-sm leading-6 text-slate-600">มี TOTP ที่เริ่มตั้งค่าแต่ยังไม่ยืนยัน ระบบจะไม่สร้าง factor ซ้ำอัตโนมัติ กรุณาดำเนินการกับรายการเดิมหรือขอผู้ดูแลตรวจสอบ</p>
          ) : (
            <Button onClick={startMfaSetup} disabled={mfaBusy} className="w-full sm:w-auto">{mfaBusy ? "กำลังเตรียม..." : "ตั้งค่า TOTP"}</Button>
          )}
        </div>
      </section>
      {notice && (
        <div
          className={cn(
            "mb-4 flex items-start gap-2 rounded-2xl border p-3 text-sm",
            notice.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-rose-200 bg-rose-50 text-rose-700"
          )}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      )}

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
        <div className="border-b border-slate-100 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <MessageCircle className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold text-slate-900">
                    การเชื่อมต่อ LINE
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    LINE ใช้สำหรับรับแจ้งเตือนเท่านั้น ไม่ใช่ช่องทางเข้าสู่ระบบ
                  </p>
                </div>
              </div>
            </div>

            <span
              className={cn(
                "inline-flex w-fit items-center rounded-full border px-3 py-1 text-xs font-semibold",
                lineStatus.connected
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              )}
            >
              {loading
                ? "กำลังโหลด"
                : lineStatus.connected
                  ? "เชื่อม LINE แล้ว"
                  : "ยังไม่ได้เชื่อม LINE"}
            </span>
          </div>
        </div>

        <div className="space-y-5 p-5 sm:p-6">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              กำลังโหลดสถานะ LINE...
            </div>
          ) : lineStatus.connected ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-slate-50 p-4">
                <div className="text-xs font-medium text-slate-500">ชื่อ LINE</div>
                <div className="mt-1 truncate text-sm font-semibold text-slate-900">
                  {lineStatus.displayName || "-"}
                </div>
              </div>
              <div className="rounded-2xl bg-slate-50 p-4">
                <div className="text-xs font-medium text-slate-500">วันที่เชื่อม</div>
                <div className="mt-1 truncate text-sm font-semibold text-slate-900">
                  {formatDate(lineStatus.linkedAt)}
                </div>
              </div>
              <div className="rounded-2xl bg-slate-50 p-4 sm:col-span-2">
                <div className="text-xs font-medium text-slate-500">การแจ้งเตือน</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">
                  {lineStatus.notifyEnabled ? "เปิดรับแจ้งเตือน" : "ปิดรับแจ้งเตือน"}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-slate-50 p-4 text-sm leading-6 text-slate-600">
              ยังไม่ได้เชื่อม LINE
            </div>
          )}

          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{eligibilityMessage}</span>
          </div>

          {addFriendUrl && (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <p className="text-sm leading-6 text-slate-600">
                ผู้ใช้บางรายอาจต้องเพิ่ม LINE OA เป็นเพื่อนก่อนจึงจะรับข้อความแจ้งเตือนได้
              </p>
              <a
                href={addFriendUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-brand-600 hover:text-brand-700"
              >
                เพิ่ม LINE OA เป็นเพื่อน
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            {lineStatus.connected ? (
              <Button
                variant="outline"
                onClick={handleDisconnect}
                disabled={disconnecting || loading}
                className="w-full sm:w-auto"
              >
                {disconnecting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Power className="h-4 w-4" />
                )}
                ยกเลิกการเชื่อม LINE
              </Button>
            ) : (
              <Button
                onClick={handleConnect}
                disabled={connecting || loading}
                className="w-full sm:w-auto"
              >
                {connecting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Link2 className="h-4 w-4" />
                )}
                เชื่อม LINE
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
