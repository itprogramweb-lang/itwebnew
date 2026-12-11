"use client";
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import s from "../infra.module.css";
import { Card, Empty, KV, Notice, StatusPill } from "../ui";
import { verifyTotp } from "../client";
import { useInfraCtx } from "../context";

type Prefs = { categories: string[]; minSeverity: string; servers: string[]; recovery: boolean; criticalOverride: boolean; quietStart: number | null; quietEnd: number | null; digestHour: number | null };
type Recipient = { userId: string; label: string; telegramName: string; status: string; prefs: Prefs; linkedAt: number };
type Status = {
  configured: boolean; botName: string | null; lastPollAt: number | null; lastError: string | null; eligibilityKnown: boolean;
  categories: Record<string, string>; me: Recipient | null; pending: { claimed: boolean; telegramName: string | null; expiresAt: number } | null;
};
type Delivery = { userId: string; severity: string; state: string; createdAt: number; sentAt: number | null; error: string | null; summary: string };

type Result<T> = { ok: true; data: T } | { ok: false; error: string; message: string };

async function call<T>(op: string, args?: Record<string, unknown>): Promise<Result<T>> {
  const { data } = await createBrowserSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "unauthorized", message: "session หมดอายุ กรุณาเข้าสู่ระบบใหม่" };
  try {
    const res = await fetch(`/api/admin/notifications/${op}`, {
      method: args ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, ...(args ? { "Content-Type": "application/json" } : {}) },
      body: args ? JSON.stringify({ args, confirmed: true }) : undefined,
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; message?: string };
    return res.ok ? { ok: true, data: body.data as T } : { ok: false, error: body.error ?? "error", message: body.message ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "network", message: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ" };
  }
}

const SEVERITY: Record<string, string> = { low: "ทุกระดับ", medium: "ปานกลางขึ้นไป", high: "สูงขึ้นไป", critical: "เฉพาะวิกฤต" };
const DELIVERY: Record<string, string> = { queued: "รอส่ง", sent: "ส่งแล้ว", dead: "ส่งไม่สำเร็จ", dropped: "ยกเลิก (ไม่มีสิทธิ์/ปิดรับ)" };
const when = (t: number | null) => (t ? new Date(t * 1000).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "—");

export default function Notifications() {
  const { toast, refreshKey } = useInfraCtx();
  const [status, setStatus] = useState<Status | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [error, setError] = useState<{ error: string; message: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await call<Status>("status");
    if (!r.ok) { setError(r); return; }
    setError(null); setStatus(r.data);
    const [rec, del] = await Promise.all([call<{ items: Recipient[] }>("recipients"), call<{ items: Delivery[] }>("deliveries")]);
    if (rec.ok) setRecipients(rec.data.items);
    if (del.ok) setDeliveries(del.data.items);
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const iv = window.setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => { window.clearTimeout(first); window.clearInterval(iv); };
  }, [load, refreshKey]);

  const act = async (op: string, args: Record<string, unknown>, done: string) => {
    const r = await call(op, args);
    toast(r.ok ? done : r.message, r.ok ? "ok" : "bad");
    await load();
    return r.ok;
  };

  /** Recipient administration needs a recent TOTP; ask only when the server says so. */
  const admin = async (op: string, args: Record<string, unknown>, question: string) => {
    if (!window.confirm(question)) return;
    let r = await call(op, args);
    if (!r.ok && r.error === "mfa_stale") {
      const code = window.prompt("ยืนยันรหัส TOTP 6 หลัก");
      if (!code) return;
      const v = await verifyTotp(code.trim());
      if (!v.ok) { toast(v.message ?? "ยืนยันไม่สำเร็จ", "bad"); return; }
      r = await call(op, args);
    }
    toast(r.ok ? "ดำเนินการแล้ว" : r.message, r.ok ? "ok" : "bad");
    await load();
  };

  if (!status) {
    if (error?.error === "not_installed") {
      return <Notice tone="block" title="ยังไม่ได้ติดตั้งบริการแจ้งเตือน">เจ้าของระบบต้องอนุมัติข้อมูลที่ส่งออกไป Telegram สร้างบอตของมหาวิทยาลัย แล้วติดตั้งบริการ <code>itweb-notify</code> บนเซิร์ฟเวอร์ ระหว่างนี้เหตุการณ์ยังดูได้ที่หน้า “การแจ้งเตือนและเหตุการณ์”</Notice>;
    }
    return <Card title="Telegram"><p className={cn("text-sm", s.muted)} role="status">{error?.message ?? "กำลังโหลด..."}</p></Card>;
  }
  const me = status.me;
  return (
    <div className="space-y-4">
      {error && <Notice tone="warn" title="ข้อมูลอาจไม่เป็นปัจจุบัน">{error.message}</Notice>}
      {!status.eligibilityKnown && <Notice tone="warn" title="ยืนยันสิทธิ์ผู้รับไม่ได้">ระบบจะพักการส่งทุกข้อความจนกว่าจะตรวจรายชื่อผู้มีสิทธิ์ได้อีกครั้ง</Notice>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="บอตของมหาวิทยาลัย" icon={<Send className="w-4 h-4" />}>
          <KV rows={[["สถานะ", <StatusPill key="s" status={!status.configured ? "not_configured" : status.lastError ? "degraded" : status.botName ? "healthy" : "unknown"} label={!status.configured ? "ยังไม่ตั้งค่า token" : status.lastError ?? (status.botName ? "พร้อมใช้งาน" : "ตรวจชื่อบอตไม่ได้")} />], ["ชื่อบอต", status.botName ? `@${status.botName}` : "—"], ["ติดต่อ Telegram ล่าสุด", when(status.lastPollAt)]]} />
        </Card>
        <Card title="บัญชีของฉัน">
          {me ? (
            <>
              <KV rows={[["Telegram", me.telegramName], ["สถานะ", <StatusPill key="s" status={me.status === "active" ? "healthy" : "offline"} label={me.status === "active" ? "รับการแจ้งเตือน" : me.status === "blocked" ? "บอตถูกบล็อก" : "ถูกระงับ"} />], ["เชื่อมเมื่อ", when(me.linkedAt)]]} />
              <div className="flex gap-2 mt-3">
                <button type="button" className={s.btn} onClick={() => void act("test", {}, "เข้าคิวข้อความทดสอบแล้ว ดูผลที่ประวัติการส่ง")}>ส่งข้อความทดสอบ</button>
                <button type="button" className={cn(s.btn, s.btnDanger)} onClick={() => { if (window.confirm("ยกเลิกการเชื่อมต่อ Telegram ของคุณ?")) void act("unlink", {}, "ยกเลิกการเชื่อมต่อแล้ว"); }}>ยกเลิกการเชื่อมต่อ</button>
              </div>
            </>
          ) : status.pending?.claimed ? (
            <>
              <p className="text-sm">บัญชี Telegram ชื่อ <b>{status.pending.telegramName}</b> ขอเชื่อมกับบัญชีของคุณ ยืนยันเฉพาะเมื่อเป็นของคุณเอง</p>
              <button type="button" className={cn(s.btn, s.btnPrimary, "mt-3")} onClick={() => void act("link.confirm", {}, "เชื่อมต่อแล้ว").then((ok) => ok && setLink(null))}>ยืนยัน</button>
            </>
          ) : (
            <>
              <p className={cn("text-sm", s.muted)}>กดสร้างลิงก์ เปิดใน Telegram กด Start แล้วกลับมายืนยันหน้านี้ (ลิงก์ใช้ได้ครั้งเดียว 10 นาที)</p>
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" className={cn(s.btn, s.btnPrimary)} disabled={!status.configured} onClick={async () => { const r = await call<{ url: string }>("link.start", {}); if (r.ok) setLink(r.data.url); else toast(r.message, "bad"); }}>สร้างลิงก์เชื่อมต่อ</button>
                {link && <a className={s.btn} href={link} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4" />เปิด Telegram</a>}
              </div>
            </>
          )}
        </Card>
      </div>
      {me && <PrefsForm key={JSON.stringify(me.prefs)} initial={me.prefs} categories={status.categories} onSave={(prefs) => void act("prefs.set", { prefs }, "บันทึกแล้ว")} />}
      <Card title="ผู้รับทั้งหมด">
        {!recipients.length ? <Empty title="ยังไม่มีผู้เชื่อมต่อ" /> : (
          <div className="overflow-x-auto"><table className={s.table}><thead><tr><th>บัญชี</th><th>Telegram</th><th>รับระดับ</th><th>สถานะ</th><th /></tr></thead><tbody>
            {recipients.map((r) => (
              <tr key={r.userId}><td>{r.label}</td><td>{r.telegramName}</td><td>{SEVERITY[r.prefs.minSeverity]}</td><td><StatusPill status={r.status === "active" ? "healthy" : "offline"} label={r.status === "active" ? "ใช้งาน" : r.status === "blocked" ? "บอตถูกบล็อก" : "ระงับ"} /></td>
                <td><div className="flex gap-1 justify-end">
                  <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => void admin("recipient.status", { userId: r.userId, status: r.status === "active" ? "suspended" : "active" }, `${r.status === "active" ? "ระงับ" : "เปิด"}การส่งให้ ${r.label}?`)}>{r.status === "active" ? "ระงับ" : "เปิด"}</button>
                  <button type="button" className={cn(s.btn, s.btnSm, s.btnDanger)} onClick={() => void admin("recipient.remove", { userId: r.userId }, `ลบการเชื่อมต่อของ ${r.label}?`)}>ลบ</button>
                </div></td></tr>
            ))}
          </tbody></table></div>
        )}
      </Card>
      <Card title="ประวัติการส่ง (100 รายการล่าสุด)">
        {!deliveries.length ? <Empty title="ยังไม่มีการส่ง" /> : (
          <div className="overflow-x-auto"><table className={s.table}><thead><tr><th>เวลา</th><th>ผู้รับ</th><th>เรื่อง</th><th>ผล</th></tr></thead><tbody>
            {deliveries.map((d, i) => (
              <tr key={i}><td>{when(d.createdAt)}</td><td>{recipients.find((r) => r.userId === d.userId)?.label ?? "ผู้รับที่ถูกลบ"}</td><td>{d.summary || "—"}</td><td>{DELIVERY[d.state] ?? d.state}{d.error ? ` (${d.error})` : ""}</td></tr>
            ))}
          </tbody></table></div>
        )}
      </Card>
    </div>
  );
}

function PrefsForm({ initial, categories, onSave }: { initial: Prefs; categories: Record<string, string>; onSave: (p: Prefs) => void }) {
  const [p, setP] = useState(initial);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const hour = (label: string, key: "quietStart" | "quietEnd" | "digestHour") => (
    <label className="text-xs font-semibold">{label}
      <select className={cn(s.select, "mt-1")} value={p[key] ?? ""} onChange={(e) => setP({ ...p, [key]: e.target.value === "" ? null : Number(e.target.value) })}>
        <option value="">ปิด</option>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
      </select>
    </label>
  );
  const check = (label: string, checked: boolean, onChange: () => void) => <label key={label} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={onChange} />{label}</label>;
  return (
    <Card title="เรื่องที่ฉันต้องการรับ">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-4">{Object.entries(categories).map(([k, v]) => check(v, p.categories.includes(k), () => setP({ ...p, categories: toggle(p.categories, k) })))}</div>
        <div className="flex flex-wrap gap-4">
          {check("เครื่อง PRIMARY", p.servers.includes("primary"), () => setP({ ...p, servers: toggle(p.servers, "primary") }))}
          {check("เครื่อง SECONDARY", p.servers.includes("secondary"), () => setP({ ...p, servers: toggle(p.servers, "secondary") }))}
          {check("แจ้งเมื่อกลับสู่ปกติ", p.recovery, () => setP({ ...p, recovery: !p.recovery }))}
          {check("เรื่องวิกฤตส่งทันทีแม้อยู่ในช่วงเงียบ", p.criticalOverride, () => setP({ ...p, criticalOverride: !p.criticalOverride }))}
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-xs font-semibold">ระดับขั้นต่ำ
            <select className={cn(s.select, "mt-1")} value={p.minSeverity} onChange={(e) => setP({ ...p, minSeverity: e.target.value })}>{Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          {hour("ช่วงเงียบเริ่ม", "quietStart")}{hour("ช่วงเงียบสิ้นสุด", "quietEnd")}{hour("สรุปรายวัน (ระดับต่ำ/กลาง)", "digestHour")}
        </div>
        <button type="button" className={cn(s.btn, s.btnPrimary)} onClick={() => onSave(p)}>บันทึก</button>
      </div>
    </Card>
  );
}
