"use client";
// Connection settings (LINE Login, LINE Messaging, Brevo, SMTP). Secrets are write-only: the server never returns them.
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { Card, Copyable, Notice, StatusPill } from "@/frontend/infrastructure/ui";
import { connectionState, STATE_TH, type ConnectionId, type FieldSpec } from "@/lib/integrations/connectionsPolicy";
import { useRead, useStudio, when } from "./data";
import { Field, Loaded, Table } from "./parts";

type View = {
  id: ConnectionId; title: string; note: string; exists: boolean; enabled: boolean; updatedAt: string | null; missing: string[];
  lastTest: { ok: boolean; status: string; at: string } | null; applied: { at: string; status: string } | null; envFallback: boolean; hasPrevious: boolean;
  fields: (FieldSpec & { value: string | null; set: boolean; last4: string | null; setAt: string | null })[];
};
type Data = {
  schema: "ok" | "not_installed" | "error"; vaultConfigured: boolean; items: View[];
  history: { id: number; actor_email: string | null; action: string; target: string | null; detail: Record<string, unknown> | null; created_at: string }[];
  urls: { lineCallback: string | null; lineWebhook: string | null; site: string | null }; allowedHosts: string[];
  smtpAuth: SmtpAuth;
};
type SmtpAuth = {
  unavailable?: boolean; message?: string; configured?: boolean; maintenanceActive?: boolean; authHealthy?: boolean; previousAvailable?: boolean;
  current?: { host?: string; port?: string; sender_email?: string; sender_name?: string; user_set?: boolean } | null;
  last?: { at: string; status: string; host?: string } | null;
  job?: { type: string; state: string; error?: string | null; steps?: { name: string; state: string }[]; createdAt: string } | null;
};
const APPLY_TH: Record<string, string> = { applied: "นำไปใช้สำเร็จ", rolled_back: "ไม่สำเร็จ — คืนค่าเดิมแล้ว", rollback_failed: "ไม่สำเร็จ และคืนค่าไม่สำเร็จ (ต้องตรวจทันที)", restored_previous: "คืนค่าก่อนหน้าแล้ว" };
type Test = { ok: boolean; status: string; detail: string; checks: { name: string; ok: boolean | null; note?: string }[] };

const TONE: Record<string, string> = { not_configured: "unknown", incomplete: "degraded", disabled: "unknown", configured_untested: "degraded", test_failed: "offline", verified: "healthy" };

function SmtpApply({ v, a, disabled }: { v: View; a: SmtpAuth; disabled: boolean }) {
  const { confirm } = useStudio();
  if (a.unavailable) return <Notice tone="warn" title="อ่านสถานะ SMTP ของ Supabase Auth ไม่ได้">{a.message} — การนำไปใช้ต้องใช้ infrastructure broker</Notice>;
  const running = a.job && (a.job.state === "queued" || a.job.state === "running");
  return (
    <div className="space-y-3" data-testid="smtp-apply">
      <Notice tone={a.configured ? "ok" : "warn"} title={a.configured ? "Supabase Auth ใช้ SMTP จริงแล้ว" : "Supabase Auth ยังไม่มี SMTP ที่ใช้งานได้"}>
        อีเมลรีเซ็ตรหัสผ่านส่งโดย Supabase Auth ค่าปัจจุบัน: {a.current?.host ?? "—"}:{a.current?.port ?? "—"} ผู้ส่ง {a.current?.sender_email ?? "—"}
        {a.last ? ` · ล่าสุด ${when(a.last.at)}: ${APPLY_TH[a.last.status] ?? a.last.status}` : ""}
      </Notice>
      {a.job && <p className={cn("text-xs", s.muted)}>งานล่าสุด: {a.job.type === "auth.smtp_apply" ? "นำไปใช้" : "คืนค่า"} — {a.job.state}{a.job.error ? ` (${a.job.error})` : ""}
        {a.job.steps?.length ? ` · ${a.job.steps[a.job.steps.length - 1].name}` : ""}</p>}
      {!a.maintenanceActive && <p className={cn("text-xs", s.muted)}>ต้องเปิดช่วงบำรุงรักษาก่อน: ศูนย์ควบคุมเซิร์ฟเวอร์ → <Link className="underline" href="/dashboard/infrastructure/maintenance">ศูนย์บำรุงรักษา</Link> → ตั้งช่วงเวลา (auth จะหยุดประมาณ 10–30 วินาที)</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={cn(s.btn, s.btnPrimary)} disabled={disabled || !!running || !a.maintenanceActive || !v.enabled || v.missing.length > 0 || !v.lastTest?.ok}
          title={!v.lastTest?.ok ? "ต้องทดสอบการเชื่อมต่อผ่านก่อน" : undefined}
          onClick={() => confirm({ op: "connection.apply", args: { id: "smtp" }, fresh: true, danger: true, title: "นำ SMTP ไปใช้กับ Supabase Auth",
            description: "เซิร์ฟเวอร์จะทดสอบเข้าสู่ระบบ SMTP สำรองค่าเดิม แล้วสร้าง container auth ใหม่ (เฉพาะ auth หยุดประมาณ 10–30 วินาที) ถ้า auth ไม่ healthy จะคืนค่าเดิมเอง" })}>
          {running ? "กำลังทำงาน…" : "นำไปใช้กับ Supabase Auth"}</button>
        {a.previousAvailable && <button type="button" className={cn(s.btn, s.btnDanger)} disabled={disabled || !!running || !a.maintenanceActive}
          onClick={() => confirm({ op: "connection.apply_rollback", args: { id: "smtp" }, fresh: true, danger: true, title: "คืนค่า SMTP ก่อนหน้าของ Supabase Auth",
            description: "คืนไฟล์ตั้งค่าก่อนการนำไปใช้ครั้งล่าสุด แล้วสร้าง container auth ใหม่ (เฉพาะ auth)" })}>คืนค่าก่อนหน้า</button>}
      </div>
    </div>
  );
}

function ConnectionCard({ v, disabled, urls, smtpAuth }: { v: View; disabled: boolean; urls: Data["urls"]; smtpAuth: SmtpAuth }) {
  const { confirm } = useStudio();
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(v.fields.map((f) => [f.key, f.secret ? "" : f.value ?? ""])));
  const [test, setTest] = useState<Test | null>(null);
  const state = connectionState(v);
  const changed = v.fields.filter((f) => (f.secret ? !!form[f.key] : (form[f.key] ?? "") !== (f.value ?? "")));
  const values = Object.fromEntries(changed.map((f) => [f.key, form[f.key] ?? ""]));
  const clearSecrets = () => setForm((cur) => Object.fromEntries(Object.entries(cur).map(([k, val]) => [k, v.fields.find((f) => f.key === k)?.secret ? "" : val])));
  return (
    <Card title={v.title} action={<StatusPill status={TONE[state]} label={STATE_TH[state]} />}>
      <p className={cn("text-sm mb-3", s.text2)}>{v.note}</p>
      {v.id === "line_login" && <div className="mb-3 text-sm"><span className={s.muted}>Callback URL ที่ต้องนำไปใส่ใน LINE Developers: </span><Copyable value={form.callback_url || urls.lineCallback} /></div>}
      {v.id === "line_messaging" && <div className="mb-3 text-sm"><span className={s.muted}>Webhook URL ที่ต้องนำไปใส่ใน LINE Developers: </span><Copyable value={urls.lineWebhook} /></div>}
      {v.envFallback && <div className="mb-3"><Notice tone="info">ตอนนี้ใช้ค่าจากเซิร์ฟเวอร์ (ENV) เมื่อบันทึกที่หน้านี้ ค่าที่บันทึกจะถูกใช้แทน</Notice></div>}
      <div className="grid gap-3 sm:grid-cols-2">
        {v.fields.map((f) => (
          <Field key={f.key} label={f.label + (f.required ? " *" : "")} hint={f.secret ? (f.set ? `ตั้งค่าแล้ว (ลงท้าย ••••${f.last4 ?? ""} เมื่อ ${when(f.setAt)}) — เว้นว่างเพื่อใช้ค่าเดิม` : "ยังไม่ได้ตั้งค่า") : f.hint}>
            {f.kind === "select" ? (
              <select className={cn(s.input, "w-full")} value={form[f.key] ?? ""} disabled={disabled} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                <option value="">— เลือก —</option>{f.options?.map((o) => <option key={o} value={o}>{o === "ssl" ? "SSL/TLS (พอร์ต 465)" : "STARTTLS (พอร์ต 587)"}</option>)}
              </select>
            ) : (
              <input className={cn(s.input, "w-full")} disabled={disabled} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                type={f.secret ? "password" : f.kind === "number" ? "text" : f.kind} inputMode={f.kind === "number" ? "numeric" : undefined}
                autoComplete={f.secret ? "new-password" : "off"} spellCheck={false} placeholder={f.secret && f.set ? "••••••••" : ""} />
            )}
          </Field>
        ))}
      </div>
      {v.missing.length > 0 && v.exists && <p className={cn("text-xs mt-2", s.muted)}>ยังขาด: {v.missing.join(", ")}</p>}
      <div className="flex flex-wrap gap-2 mt-4">
        <button type="button" className={cn(s.btn, s.btnPrimary)} disabled={disabled || changed.length === 0}
          onClick={() => confirm({ op: "connection.save", args: { id: v.id, values }, fresh: true, title: `บันทึก ${v.title}`,
            description: `จะบันทึก ${changed.map((f) => f.label).join(", ")} (ค่าลับถูกเข้ารหัสและจะไม่แสดงอีก)`, onDone: clearSecrets })}>บันทึก</button>
        <button type="button" className={s.btn} disabled={disabled || !v.exists || v.missing.length > 0}
          onClick={() => confirm({ op: "connection.test", args: { id: v.id }, title: `ทดสอบ ${v.title}`, description: "ตรวจกับผู้ให้บริการโดยไม่ส่งข้อความหรืออีเมลถึงใคร", onDone: (d) => setTest(d as Test) })}>ทดสอบการเชื่อมต่อ</button>
        <button type="button" className={cn(s.btn, v.enabled && s.btnDanger)} disabled={disabled || !v.exists || (!v.enabled && v.missing.length > 0)}
          onClick={() => confirm({ op: "connection.enable", args: { id: v.id, enabled: !v.enabled }, fresh: true, danger: v.enabled, title: v.enabled ? `ปิดใช้งาน ${v.title}` : `เปิดใช้งาน ${v.title}`, description: "มีผลภายใน 15 วินาที" })}>
          {v.enabled ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button>
        <button type="button" className={cn(s.btn, s.btnDanger)} disabled={disabled || !v.exists}
          onClick={() => confirm({ op: "connection.reset", args: { id: v.id }, fresh: true, danger: true, title: `ล้างการตั้งค่า ${v.title}`,
            description: "ลบเฉพาะค่าการเชื่อมต่อในระบบนี้ (เก็บสำเนาเข้ารหัสไว้กู้คืนได้ 1 ชุด) ไม่ลบผู้ใช้ การผูกบัญชี LINE หรือประวัติ และไม่ได้เพิกถอน key ที่ผู้ให้บริการ" })}>ล้างการตั้งค่า</button>
        {v.hasPrevious && <button type="button" className={s.btn} disabled={disabled}
          onClick={() => confirm({ op: "connection.restore", args: { id: v.id }, fresh: true, title: `กู้คืนค่าก่อนหน้า ${v.title}`, description: "สลับกลับไปใช้ค่าชุดก่อนหน้า (จะอยู่ในสถานะปิดใช้งานจนกว่าจะทดสอบและเปิดเอง)" })}>กู้คืนค่าก่อนหน้า</button>}
      </div>
      {(test || v.lastTest) && (
        <div className="mt-4 text-sm" aria-live="polite">
          <StatusPill status={(test ?? v.lastTest)!.ok ? "healthy" : "offline"} label={(test ?? v.lastTest)!.ok ? "ทดสอบผ่าน" : `ทดสอบไม่ผ่าน (${(test ?? v.lastTest)!.status})`} />
          <span className={cn("text-xs ml-2", s.muted)}>{test ? test.detail : `ทดสอบล่าสุด ${when(v.lastTest?.at)}`}</span>
          {test && <ul className="mt-2 space-y-0.5">{test.checks.map((c) => <li key={c.name}>{c.ok === true ? "✓" : c.ok === false ? "✗" : "?"} {c.name}{c.note ? ` — ${c.note}` : ""}</li>)}</ul>}
        </div>
      )}
      {v.id === "smtp" && <div className="mt-4"><SmtpApply v={v} a={smtpAuth} disabled={disabled} /></div>}
    </Card>
  );
}

export function ConnectionsPage() {
  const read = useRead<Data>("connections");
  return (
    <Loaded read={read}>{(d) => {
      const disabled = d.schema !== "ok" || !d.vaultConfigured;
      return (
        <>
          {d.schema === "not_installed" && <Notice tone="block" title="ยังไม่ได้ติดตั้ง migration">ต้องใช้ <code>supabase/round55_integration_connections.sql</code> (เจ้าของ apply หลังตรวจ backup) ระหว่างนี้ระบบใช้ค่าจากเซิร์ฟเวอร์ตามเดิม</Notice>}
          {!d.vaultConfigured && <Notice tone="block" title="ยังไม่มีกุญแจ vault">เซิร์ฟเวอร์ยังไม่มี INTEGRATION_VAULT_KEY จึงบันทึกค่าลับไม่ได้</Notice>}
          <Notice tone="info">กรอกค่าในหน้านี้โดยตรง ห้ามส่ง credential ทางแชตหรืออีเมล ค่าที่เป็นความลับจะถูกเข้ารหัสและไม่แสดงกลับมาอีก การล้างค่าไม่ลบบัญชีผู้ใช้หรือการผูกบัญชี LINE</Notice>
          {d.items.map((v) => <ConnectionCard key={`${v.id}-${v.updatedAt ?? "none"}`} v={v} disabled={disabled} urls={d.urls} smtpAuth={d.smtpAuth} />)}
          <Card title="ประวัติการเปลี่ยนแปลงการเชื่อมต่อ">
            <Table head={["เวลา", "ผู้ทำ", "การทำรายการ", "ระบบ", "รายละเอียด"]} empty="ยังไม่มีการเปลี่ยนแปลง"
              rows={d.history.map((h) => [when(h.created_at), h.actor_email ?? "—", h.action, h.target ?? "—", <span key="d" className="text-xs break-all">{h.detail ? JSON.stringify(h.detail) : ""}</span>])} />
          </Card>
        </>
      );
    }}</Loaded>
  );
}
