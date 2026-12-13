"use client";
import { useState } from "react";
import { Globe, Lock, Plus, Search, ShieldCheck, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime, infraGet } from "../client";
import { useInfra, useInfraCtx } from "../context";
import DomainWizard from "./DomainWizard";
import { Card, CopyButton, Copyable, Empty, ErrorBox, KV, LoadingCards, Notice, PageHeader, StatusPill, Updated } from "../ui";

type Timer = { timer: string; label: string; last: string | null; next: string | null; lastResult: string; active: boolean };
type Domains = {
  current: { domain: string; role: string }[];
  certificate: { state: string; issuer: string; notBefore: string; expiresAt: string; remainingHours: number; ipSan: boolean; chainTrusted: boolean; listener: boolean; renewal: Timer[]; profile: string };
  managed: { domain: string; role: string; status: string; addedAt: string; addedBy: string; activatedAt: string | null; tls?: { ok: boolean; expiresAt?: string; remainingHours?: number; error?: string } }[];
  approvedSuffixes: string[];
  approvedEndpoints: { ipv4: string; label?: string }[];
  certificateStaging: boolean;
  activationAvailable: boolean;
  blockedReason: string | null;
};
type Check = {
  domain: string; records: Record<"A" | "AAAA" | "CNAME" | "CAA", string[]>; servedByVercel: boolean; warning: string | null;
  expected: { type: string; value: string }[]; checks: Record<string, boolean | null>; status: string; message: string; checkedAt: string;
  tls: { ok: boolean; issuer?: string; expiresAt?: string; remainingHours?: number; error?: string } | null;
  instructions: { ready: boolean; text: string; records?: { type: string; name: string; value: string; ttl: number }[] };
  compatibility: { item: string; current: string | null; ready: boolean | null; action: string }[];
};

const CHECK_TH: Record<string, string> = { aMatchesEndpoint: "A record ชี้ไปปลายทางที่อนุมัติ", noUnexpectedAAAA: "ไม่มี AAAA ที่ไม่คาดหมาย", caaAllowsLetsEncrypt: "CAA อนุญาต Let's Encrypt" };

function DomainHistory() {
  const h = useInfra<{ items: { at: string; title: string; detail: string }[] }>("activity", { source: "admin", q: "domain.", since: "7d", page: 1 });
  return (
    <Card title="ประวัติการจัดการโดเมน (7 วันล่าสุด)">
      {!h.data ? <p className={cn("text-sm", s.muted)}>{h.error ?? "กำลังอ่าน..."}</p> : h.data.items.length === 0 ? <p className={cn("text-sm", s.muted)}>ไม่มีรายการในช่วงนี้</p> : (
        <ul className="text-sm space-y-1">{h.data.items.slice(0, 20).map((i, n) => <li key={n} className="flex flex-wrap justify-between gap-2"><span className="break-all">{i.title} · {i.detail}</span><span className={s.muted}>{fmtDateTime(i.at)}</span></li>)}</ul>
      )}
      <p className={cn("text-xs mt-2", s.muted)}>รายการเก่ากว่านี้อยู่ใน audit log ของ broker บนเครื่อง</p>
    </Card>
  );
}

export default function Domains() {
  const ctx = useInfraCtx();
  const d = useInfra<Domains>("domains", undefined, { interval: 120 });
  const [name, setName] = useState("");
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={4} />;
  const x = d.data;
  const cert = x.certificate;

  async function runCheck(domain: string) {
    setChecking(true); setErr(null);
    const r = await infraGet<Check>("domain.check", { domain: domain.trim().toLowerCase() });
    setChecking(false);
    if (r.ok) setCheck(r.data); else { setErr(r.message); setCheck(null); }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="โดเมนและ HTTPS" subtitle="ตรวจ DNS จริง, สถานะใบรับรอง, และจัดการโดเมนอย่างปลอดภัย" actions={<Updated at={d.at} />} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="ใบรับรอง HTTPS ปัจจุบัน" icon={<Lock className="w-4 h-4" />} accent>
          <div className="flex items-center gap-2 mb-3">
            <StatusPill status={cert.state === "available" && cert.chainTrusted ? (cert.remainingHours < 36 ? "degraded" : "healthy") : "offline"} live />
            <span className="text-sm">เหลือ <b>{Math.floor(cert.remainingHours / 24)} วัน {cert.remainingHours % 24} ชม.</b></span>
          </div>
          <KV rows={[
            ["ผู้ออก", cert.issuer], ["ชนิด", cert.profile], ["เริ่มใช้", fmtDateTime(cert.notBefore)], ["หมดอายุ", fmtDateTime(cert.expiresAt)],
            ["IP SAN", cert.ipSan ? "มี" : "ไม่มี"], ["Chain เชื่อถือได้", cert.chainTrusted ? "ใช่" : "ไม่"], ["Listener :443", cert.listener ? "ทำงาน" : "ไม่ทำงาน"],
            ...cert.renewal.map((t) => [t.label, <span key={t.timer}>ล่าสุด <Updated at={t.last} label="" /> · {t.lastResult === "success" ? "สำเร็จ" : t.lastResult}</span>] as [string, React.ReactNode]),
          ]} />
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({
              op: "cert.renew", fresh: true, title: "ตรวจ/ต่ออายุใบรับรองทันที",
              description: "สั่งงาน itweb-certbot-renew ที่มีอยู่แล้ว: certbot จะต่ออายุเฉพาะเมื่อใกล้หมดอายุ แล้ว reload nginx หลัง nginx -t ผ่าน",
              impact: ["ไม่หยุดให้บริการ (nginx reload)", "จำกัด 1 ครั้งต่อ 10 นาที"],
            })}><ShieldCheck className="w-3.5 h-3.5" />ตรวจ/ต่ออายุทันที</button>
          </div>
          <p className={cn("text-[11px] mt-3", s.muted)}>ใบรับรองอายุสั้น (~6 วัน) ต่ออายุอัตโนมัติวันละ 2 ครั้ง · ระบบแจ้งเตือนเมื่อเหลือน้อยกว่าเกณฑ์</p>
        </Card>
        <Card title="โดเมนที่ให้บริการอยู่" icon={<Globe className="w-4 h-4" />} className="xl:col-span-2">
          <table className={s.table}>
            <thead><tr><th>ชื่อ</th><th>บทบาท</th><th>HTTPS</th></tr></thead>
            <tbody>
              {x.current.map((c) => <tr key={c.domain}><td><Copyable value={c.domain} /></td><td>{c.role}</td><td><StatusPill status={cert.chainTrusted ? "healthy" : "degraded"} label={cert.chainTrusted ? "ใบรับรองถูกต้อง" : "ตรวจสอบ"} /></td></tr>)}
            </tbody>
          </table>
          <div className="mt-4 space-y-2">
            <Notice tone="warn" title="it.rmutt.ac.th ยังให้บริการโดย Vercel">
              โดเมนหลักของภาควิชาชี้ไป Vercel (เว็บ production เดิม) — ศูนย์ควบคุมนี้ไม่แก้ DNS ของมหาวิทยาลัย และจะไม่ย้ายโดเมนนี้โดยไม่ได้รับอนุมัติ
            </Notice>
            {!x.activationAvailable && <Notice tone="block" title="การเปิดใช้โดเมนใหม่ยังติดเงื่อนไข">{x.blockedReason}</Notice>}
          </div>
        </Card>
      </div>

      <Card title="ตรวจ DNS ของโดเมน" icon={<Search className="w-4 h-4" />}>
        <form className="flex flex-col sm:flex-row gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void runCheck(name); }}>
          <input className={s.input} value={name} onChange={(e) => setName(e.target.value)} placeholder={`เช่น www.it.${x.approvedSuffixes[0] ?? "rmutt.ac.th"}`} aria-label="ชื่อโดเมน" maxLength={253} />
          <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={checking || !name.trim()}>{checking ? "กำลังตรวจ..." : "ตรวจ DNS"}</button>
          <button type="button" className={s.btn} disabled={!name.trim()} onClick={() => ctx.runAction({
            op: "domain.add", args: { domain: name.trim().toLowerCase(), role: "alias" }, fresh: true, title: `เพิ่มโดเมน ${name.trim().toLowerCase()} ในรายการ`,
            description: "บันทึกโดเมนไว้ในรายการรอ DNS เท่านั้น ยังไม่เปลี่ยน nginx หรือออกใบรับรองใด ๆ",
            impact: ["อนุญาตเฉพาะโดเมนภายใต้ " + x.approvedSuffixes.join(", "), "การเปิดใช้จริงต้องมีปลายทางที่อนุมัติ และ DNS ถูกต้อง"],
            onDone: () => d.refresh(),
          })}><Plus className="w-4 h-4" />เพิ่มในรายการ</button>
        </form>
        <p className={cn("text-[11px] mt-2", s.muted)}>อนุญาตเฉพาะ {x.approvedSuffixes.join(", ")} · ใช้ punycode สำหรับชื่อภาษาไทย · ตรวจได้ 10 ครั้ง/นาที · ตรวจจาก resolver ของเครื่องหลัก</p>
        {err && <div className="mt-3"><ErrorBox message={err} /></div>}
        {check && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <div className="flex items-center gap-2"><span className={cn("font-semibold", s.mono)}>{check.domain}</span><StatusPill status={check.status} /><Updated at={check.checkedAt} label="ตรวจ" /></div>
              {check.warning && <Notice tone="warn">{check.warning}</Notice>}
              <div className={cn("text-sm", s.text2)}>{check.message}</div>
              <table className={s.table}>
                <thead><tr><th>ชนิด</th><th>ค่าปัจจุบัน</th></tr></thead>
                <tbody>
                  {(["A", "AAAA", "CNAME", "CAA"] as const).map((t) => (
                    <tr key={t}><td className={s.mono}>{t}</td><td>{check.records[t].length ? check.records[t].map((v) => <div key={v}><Copyable value={v} /></div>) : <span className={s.muted}>ไม่มี</span>}</td></tr>
                  ))}
                </tbody>
              </table>
              <ul className="text-sm space-y-1">
                {Object.entries(check.checks).map(([k, v]) => (
                  <li key={k} className="flex items-center gap-2"><StatusPill status={v === null ? "blocked" : v ? "healthy" : "degraded"} label={v === null ? "ยังตรวจไม่ได้" : v ? "ผ่าน" : "ไม่ผ่าน"} />{CHECK_TH[k] ?? k}</li>
                ))}
              </ul>
              {check.tls && <KV rows={[["TLS", check.tls.ok ? `ถูกต้อง · ${check.tls.issuer} · เหลือ ${check.tls.remainingHours} ชม.` : check.tls.error]]} />}
            </div>
            <div className="space-y-3">
              <div className="text-sm font-semibold">คำแนะนำสำหรับผู้ดูแล DNS</div>
              {check.instructions.ready ? (
                <div className="relative">
                  <pre className={cn(s.logBox, "p-3 whitespace-pre-wrap text-xs")}>{check.instructions.text}</pre>
                  <div className="absolute top-2 right-2"><CopyButton value={check.instructions.text} label="คำแนะนำ DNS" /></div>
                </div>
              ) : <Notice tone="block">{check.instructions.text}</Notice>}
              <div className="text-sm font-semibold pt-2">ความพร้อมของแอปเมื่อใช้โดเมนนี้</div>
              <ul className="space-y-2">
                {check.compatibility.map((c) => (
                  <li key={c.item} className={cn("rounded-xl p-3 text-sm", s.surface2)}>
                    <div className="flex items-center justify-between gap-2"><span className="font-medium">{c.item}</span>
                      <StatusPill status={c.ready === null ? "unknown" : c.ready ? "healthy" : "degraded"} label={c.ready === null ? "ตรวจเองภายนอก" : c.ready ? "พร้อม" : "ต้องแก้"} /></div>
                    <div className={cn("text-xs mt-1", s.muted)}>ปัจจุบัน: {c.current ?? "—"}</div>
                    {!c.ready && <div className={cn("text-xs mt-0.5", s.text2)}>{c.action}</div>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Card>

      <DomainWizard
        domain={check?.domain ?? name.trim().toLowerCase()}
        managed={x.managed.find((m) => m.domain === (check?.domain ?? name.trim().toLowerCase()))}
        approvedSuffixes={x.approvedSuffixes}
        approvedEndpoints={x.approvedEndpoints}
        certificateStaging={x.certificateStaging}
        check={check}
        currentHost={x.current[0]?.domain}
      />

      <DomainHistory />

      <Card title={`โดเมนที่รอเปิดใช้ (${x.managed.length})`} icon={<Globe className="w-4 h-4" />}>
        {x.managed.length === 0 ? <Empty title="ยังไม่มีโดเมนในรายการ">ตรวจ DNS แล้วกด “เพิ่มในรายการ” — การเปิดใช้จริงต้องผ่าน DNS + ปลายทางที่อนุมัติ + ใบรับรอง (ทดสอบด้วย staging CA ก่อน)</Empty> : (
          <table className={s.table}>
            <thead><tr><th>โดเมน</th><th>บทบาท</th><th>สถานะ</th><th>ใบรับรอง</th><th>เพิ่มเมื่อ</th><th /></tr></thead>
            <tbody>
              {x.managed.map((m) => (
                <tr key={m.domain}>
                  <td className={s.mono}>{m.domain}</td><td>{m.role === "primary" ? "หลัก" : "alias"}</td>
                  <td><StatusPill status={m.status === "active" ? "healthy" : m.status === "pending_dns" ? "awaiting_authorization" : "degraded"} label={m.status === "pending_dns" ? "รอ DNS" : m.status} /></td>
                  <td>{!m.tls ? "—" : m.tls.ok && m.tls.remainingHours !== undefined ? `เหลือ ${Math.floor(m.tls.remainingHours / 24)} วัน` : <StatusPill status="offline" label="ตรวจไม่ผ่าน" />}</td>
                  <td><Updated at={m.addedAt} label="" /></td>
                  <td className="whitespace-nowrap text-right">
                    <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => { setName(m.domain); void runCheck(m.domain); }}>ตรวจ</button>{" "}
                    <button type="button" className={cn(s.btn, s.btnSm)} disabled={!x.activationAvailable} title={x.activationAvailable ? "" : x.blockedReason ?? ""}
                      onClick={() => ctx.runAction({
                        op: "domain.activate", args: { domain: m.domain }, fresh: true, danger: true, confirmWord: m.domain, title: `เปิดใช้โดเมน ${m.domain}`,
                        description: "ตรวจ DNS → ออกใบรับรอง → สร้าง nginx server block → nginx -t → reload → ตรวจ HTTPS; ถ้าขั้นใดล้มเหลวจะถอนกลับอัตโนมัติ",
                        impact: [x.certificateStaging ? "ใช้ Let's Encrypt staging (ใบรับรองทดสอบ) ตามการตั้งค่าปัจจุบัน" : "ออกใบรับรองจริง", "ไม่กระทบโดเมนที่ใช้งานอยู่"],
                        onDone: () => d.refresh(),
                      })}>เปิดใช้</button>{" "}
                    <button type="button" className={cn(s.btn, s.btnSm, s.btnGhost)} aria-label={`ลบ ${m.domain}`} disabled={m.status === "active"}
                      onClick={() => ctx.runAction({ op: "domain.remove", args: { domain: m.domain }, fresh: true, title: `ลบ ${m.domain} ออกจากรายการ`, description: "ลบเฉพาะรายการที่ยังไม่เปิดใช้งาน", onDone: () => d.refresh() })}>
                      <Trash2 className="w-3.5 h-3.5" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
