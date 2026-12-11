"use client";
import { Fingerprint, KeySquare, Lock, ScrollText, ShieldCheck, UserCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime } from "../client";
import { useInfra } from "../context";
import GuardPanel from "./GuardPanel";
import { Card, Empty, ErrorBox, KV, LoadingCards, Notice, PageHeader, StatusPill, Updated } from "../ui";

type Sec = {
  fail2ban: { available: boolean; currentlyBanned: number | null; totalFailed: number | null; totalBanned: number | null };
  listeners: { publicPorts: (number | string)[]; loopbackCount: number };
  mfa: { role: string; users: number; totpVerified: number }[] | null;
  authEvents7d: { action: string; count: number }[] | null;
  authRecent: { at: string; action: string; actor: string }[] | null;
  failedLogins24h: number;
  updates: { pending: number; security: number } | null;
  unattendedUpgrades: boolean;
  controls: Record<string, string> | null;
  certificate: { state: string; remainingHours: number; chainTrusted: boolean } | null;
  policy: Record<string, string>;
  credentials: { name: string; status: string; detail: string }[];
  githubGates: Record<string, boolean> | null;
  brokerAudit: { at: string; op: string; outcome: string; actor: { email?: string }; detail?: string }[];
};

const ROLE_TH: Record<string, string> = { super_admin: "Super Admin", admin: "ผู้ดูแล", editor: "บรรณาธิการ", staff: "บุคลากร", teacher: "อาจารย์", student: "นักศึกษา", user: "ผู้ใช้" };
const PORT_TH: Record<string, string> = { "22": "SSH", "80": "HTTP (redirect)", "443": "HTTPS", "3389": "RDP (ระบบเดิมของเครื่อง)" };
const POLICY_TH: Record<string, string> = { infrastructureAccess: "สิทธิ์ศูนย์ควบคุม", deploymentAuthorization: "การอนุมัติ deploy", managementEndpoints: "เครื่องมือจัดการ", broker: "ช่องทางสั่งงาน" };
const CTRL_TH: Record<string, string> = { firewallPolicy: "Firewall", sshBruteForceProtection: "กัน brute force SSH", candidateDockerNetworkGuard: "ป้องกันเครือข่าย Docker ชนกัน", approvedDockerPool: "Docker IP pool ที่อนุมัติ", effectiveFirewallRules: "กฎ firewall จริง" };

export default function Security() {
  const d = useInfra<Sec>("security", undefined, { interval: 120 });
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={6} />;
  const x = d.data;
  const sa = x.mfa?.find((m) => m.role === "super_admin");
  return (
    <div className="space-y-4">
      <PageHeader title="ความปลอดภัยระบบ" subtitle="MFA, การเข้าสู่ระบบ, พอร์ตที่เปิด, อัปเดต และบันทึกการสั่งงานผ่านศูนย์ควบคุม" actions={<Updated at={d.at} />} />
      {sa && sa.totpVerified < sa.users && (
        <Notice tone="warn" title="Super Admin บางบัญชียังไม่ได้ตั้งค่า MFA">
          {sa.users - sa.totpVerified} จาก {sa.users} บัญชี Super Admin ยังไม่มี TOTP — บัญชีเหล่านั้นจะเข้าศูนย์ควบคุมนี้ไม่ได้จนกว่าจะตั้งค่าที่ “บัญชีของฉัน”
        </Notice>
      )}
      <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        <div className={s.card}><div className={cn("text-xs", s.muted)}>login ล้มเหลว 24 ชม.</div><div className={cn(s.metricSmall, "mt-1")}>{x.failedLogins24h}</div><div className={cn("text-[11px] mt-1", s.muted)}>จาก log ของ Supabase Auth</div></div>
        <div className={s.card}><div className={cn("text-xs", s.muted)}>Fail2ban (SSH)</div><div className={cn(s.metricSmall, "mt-1")}>แบนอยู่ {x.fail2ban.currentlyBanned ?? "—"}</div><div className={cn("text-[11px] mt-1", s.muted)}>ล้มเหลวรวม {x.fail2ban.totalFailed ?? "—"} · แบนรวม {x.fail2ban.totalBanned ?? "—"}</div></div>
        <div className={s.card}><div className={cn("text-xs", s.muted)}>อัปเดตระบบที่รอติดตั้ง</div><div className={cn(s.metricSmall, "mt-1")}>{x.updates ? `${x.updates.pending} (${x.updates.security} security)` : "—"}</div><div className={cn("text-[11px] mt-1", s.muted)}>unattended-upgrades {x.unattendedUpgrades ? "เปิด" : "ปิด"}</div></div>
        <div className={s.card}><div className={cn("text-xs", s.muted)}>ใบรับรอง HTTPS</div><div className={cn(s.metricSmall, "mt-1")}>{x.certificate ? `${Math.floor(x.certificate.remainingHours / 24)} วัน` : "—"}</div><div className="mt-1"><StatusPill status={x.certificate?.chainTrusted ? "healthy" : "degraded"} label={x.certificate?.chainTrusted ? "ถูกต้อง" : "ตรวจสอบ"} /></div></div>
      </div>
      <GuardPanel />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="MFA ตามบทบาท" icon={<Fingerprint className="w-4 h-4" />} accent>
          {!x.mfa ? <Empty title="อ่านข้อมูลไม่ได้" /> : (
            <table className={s.table}>
              <thead><tr><th>บทบาท</th><th>ผู้ใช้</th><th>มี TOTP</th></tr></thead>
              <tbody>{x.mfa.map((m) => <tr key={m.role}><td>{ROLE_TH[m.role] ?? m.role}</td><td>{m.users}</td>
                <td><StatusPill status={m.totpVerified === m.users ? "healthy" : m.role === "super_admin" || m.role === "admin" ? "degraded" : "unknown"} label={`${m.totpVerified}/${m.users}`} /></td></tr>)}</tbody>
            </table>
          )}
          <p className={cn("text-[11px] mt-2", s.muted)}>นับเฉพาะจำนวน ไม่แสดงรายชื่อผู้ใช้</p>
        </Card>
        <Card title="พอร์ตและการเข้าถึง" icon={<Lock className="w-4 h-4" />}>
          <div className="text-sm font-medium mb-2">พอร์ตที่ฟังบนเครือข่ายภายนอก</div>
          <div className="flex flex-wrap gap-1.5">{x.listeners.publicPorts.map((p) => <span key={String(p)} className={cn(s.pill, s.s_unknown)}>{p} {PORT_TH[String(p)] ?? ""}</span>)}</div>
          <p className={cn("text-xs mt-2", s.muted)}>บริการภายในอีก {x.listeners.loopbackCount} พอร์ตฟังเฉพาะ 127.0.0.1</p>
          {x.controls && <div className="mt-3"><KV rows={Object.entries(x.controls).filter(([k]) => k in CTRL_TH).map(([k, v]) => [CTRL_TH[k], <StatusPill key={k} status={v} label={v} />])} /></div>}
        </Card>
        <Card title="Credential ของระบบ" icon={<KeySquare className="w-4 h-4" />}>
          <ul className="space-y-2">
            {x.credentials.map((c) => (
              <li key={c.name} className={cn("rounded-xl p-3", s.surface2)}>
                <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{c.name}</span><StatusPill status={c.status} /></div>
                <div className={cn("text-xs mt-1", s.muted)}>{c.detail}</div>
              </li>
            ))}
          </ul>
          <p className={cn("text-[11px] mt-2", s.muted)}>ไม่แสดงค่า secret ใด ๆ บนเว็บ</p>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="นโยบายการเข้าถึง" icon={<ShieldCheck className="w-4 h-4" />}>
          <KV rows={Object.entries(x.policy).map(([k, v]) => [POLICY_TH[k] ?? k, v])} />
        </Card>
        <Card title="เหตุการณ์ยืนยันตัวตน 7 วัน" icon={<UserCheck className="w-4 h-4" />}>
          {!x.authEvents7d ? <Empty title="อ่านข้อมูลไม่ได้" /> : (
            <ul className="space-y-1.5">{x.authEvents7d.map((e) => {
              const max = Math.max(...x.authEvents7d!.map((y) => y.count), 1);
              return (
                <li key={e.action} className="text-sm">
                  <div className="flex justify-between"><span className={s.mono}>{e.action}</span><span>{e.count}</span></div>
                  <div className={cn("h-1.5 rounded-full mt-1", s.surface3)}><div className="h-full rounded-full" style={{ width: `${(100 * e.count) / max}%`, background: "var(--ic-chart-1)" }} /></div>
                </li>
              );
            })}</ul>
          )}
        </Card>
      </div>
      <Card title="บันทึกการสั่งงานผ่านศูนย์ควบคุม (audit)" icon={<ScrollText className="w-4 h-4" />}>
        {x.brokerAudit.length === 0 ? <Empty title="ยังไม่มีบันทึก" /> : (
          <div className="overflow-x-auto -mx-1">
            <table className={s.table}>
              <thead><tr><th>เวลา</th><th>คำสั่ง</th><th>ผล</th><th>ผู้สั่ง</th></tr></thead>
              <tbody>{x.brokerAudit.map((a, i) => (
                <tr key={i}><td className="whitespace-nowrap">{fmtDateTime(a.at)}</td><td className={s.mono}>{a.op}</td>
                  <td><StatusPill status={["denied", "rejected", "failed"].includes(a.outcome) ? "degraded" : "healthy"} label={a.outcome} /></td>
                  <td className={s.muted}>{a.actor?.email ?? "—"}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <p className={cn("text-[11px] mt-2", s.muted)}>บันทึกทุกคำสั่งที่ผ่าน broker รวมถึงคำสั่งที่ถูกปฏิเสธ · อีเมลถูกปิดบังบางส่วน</p>
      </Card>
    </div>
  );
}
