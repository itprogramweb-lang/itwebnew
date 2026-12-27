"use client";
// Domain & HTTPS. Every value comes from the broker ("domains", "domain.check", "overview", "activity") or the
// existing server read "connections" of Integration Studio; nothing here is sample data. A documented plan is shown
// as a plan. Secrets are never requested: the connections read returns none.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CalendarClock, Check as CheckIcon, CheckCircle2, CircleAlert, CircleHelp, Copy, ExternalLink, Globe, History, Link2, Lock, Plus,
  RefreshCw, Search, Settings2, ShieldCheck, Trash2, XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime, infraGet } from "../client";
import { useInfra, useInfraCtx } from "../context";
import { CopyButton, Empty, ErrorBox, KV, LoadingCards, Notice, PageHeader, StatusPill, Tabs, Updated } from "../ui";
import DomainPolicyPanel from "./DomainPolicy";
import { api } from "@/frontend/integrations/data";
import DomainWizard, { type Check } from "./DomainWizard";
import {
  certLife, connectionText, domainRows, historyRows, httpsState, isIPv4, KIND_TH, remainingText, renewalSummary, servedBy,
  proxyRouteState, serviceGroups, siteHost, TIMER_RESULT_TH, type Certificate, type ConnItem, type DomainRow, type Managed, type Proxied,
  type ProxyView, type Tone,
} from "@/lib/infra/domainView";

type Domains = {
  current: { domain: string; role: string }[];
  certificate: Certificate;
  managed: Managed[];
  approvedSuffixes: string[];
  approvedEndpoints: { ipv4: string; label?: string }[];
  certificateStaging: boolean;
  activationAvailable: boolean;
  blockedReason: string | null;
  proxied?: Proxied[];
};
type Overview = { components: { key: string; status: string; detail?: string }[]; topology?: { edges: { from: string; to: string; label: string }[] } };
type Connections = { items: ConnItem[]; urls: { lineCallback: string | null; lineWebhook: string | null; site: string | null }; smtpAuth: { unavailable?: boolean; configured?: boolean } | null };
type Tab = "domains" | "policy" | "services" | "https" | "history";
const TABS: { id: Tab; label: string; icon: typeof Globe }[] = [
  { id: "domains", label: "โดเมน", icon: Globe }, { id: "policy", label: "หลายโดเมนและการเข้าผ่าน IP", icon: Settings2 }, { id: "services", label: "เชื่อมต่อบริการ", icon: Link2 },
  { id: "https", label: "HTTPS", icon: Lock }, { id: "history", label: "ประวัติ", icon: History },
];
const STUDIO = "/dashboard/integrations/connections";
const TONE_ICON: Record<string, typeof CheckIcon> = { healthy: CheckCircle2, degraded: CircleAlert, offline: XCircle, blocked: CircleAlert, awaiting_authorization: CircleAlert };
const TONE_COLOR: Record<string, string> = { healthy: "var(--ic-ok)", degraded: "var(--ic-warn)", offline: "var(--ic-bad)", blocked: "var(--ic-block)", awaiting_authorization: "var(--ic-info)" };

/** The existing Integration Studio read, once on open and on refresh; the last good answer stays on screen. */
function useConnections(refreshKey: number) {
  const [state, setState] = useState<{ data?: Connections; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void api<Connections>("GET", "connections").then((r) => {
      if (cancelled) return;
      setState((p) => (r.ok ? { data: r.data, loading: false } : { data: p.data, error: r.message, loading: false }));
    });
    return () => { cancelled = true; };
  }, [tick, refreshKey]);
  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) };
}

function ToneIcon({ tone, className = "w-4 h-4" }: { tone: Tone | string; className?: string }) {
  const Icon = TONE_ICON[tone] ?? CircleHelp;
  return <Icon className={cn(className, "shrink-0")} style={{ color: TONE_COLOR[tone] ?? "var(--ic-stale)" }} aria-hidden />;
}

function CopyText({ value, label, primary }: { value: string; label: string; primary?: boolean }) {
  const ctx = useInfraCtx();
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={cn(s.btn, s.btnSm, primary && s.btnPrimary)} onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      } catch {
        ctx.toast("คัดลอกไม่สำเร็จ — เบราว์เซอร์ไม่อนุญาตให้ใช้คลิปบอร์ด ลองเลือกข้อความแล้วคัดลอกเอง", "bad");
      }
    }}>
      {done ? <CheckIcon className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{done ? "คัดลอกแล้ว" : label}
    </button>
  );
}

function SummaryCard({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub: ReactNode; tone: Tone | string; icon: ReactNode }) {
  return (
    <div className={s.card} data-testid="summary-card">
      <div className={cn("flex items-center gap-2 text-xs", s.muted)}>{icon}{label}</div>
      <div className="mt-2 flex items-center gap-2 text-base font-semibold min-w-0"><ToneIcon tone={tone} /><span className="truncate">{value}</span></div>
      <div className={cn("text-xs mt-1 leading-relaxed", s.muted)}>{sub}</div>
    </div>
  );
}

export default function Domains() {
  const ctx = useInfraCtx();
  const d = useInfra<Domains>("domains", undefined, { interval: 120 });
  const ov = useInfra<Overview>("overview", undefined, { interval: 120 });
  const conn = useConnections(ctx.refreshKey);
  const [tab, setTab] = useState<Tab>("domains");
  const [name, setName] = useState("");
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErr, setCheckErr] = useState<string | null>(null);
  const [wizard, setWizard] = useState<string | null>(null);
  const [mark, setMark] = useState<{ at?: number; err?: string } | null>(null);

  // The refresh button stays disabled until the domains read answers (or 15 s pass), so it cannot stack requests.
  const refreshing = mark !== null && mark.at === d.at && mark.err === d.error;
  useEffect(() => {
    if (mark === null) return;
    const t = window.setTimeout(() => setMark(null), 15_000);
    return () => window.clearTimeout(t);
  }, [mark]);

  const runCheck = useCallback(async (domain: string) => {
    const n = domain.trim().toLowerCase();
    if (!n) return;
    setChecking(true); setCheckErr(null);
    const r = await infraGet<Check>("domain.check", { domain: n });
    setChecking(false);
    if (r.ok) setCheck(r.data);
    else { setCheck(null); setCheckErr(`${r.message} — ตรวจชื่อโดเมนแล้วลองอีกครั้ง`); }
  }, []);

  const site = conn.data?.urls.site ?? null;
  const rows = useMemo(() => (d.data ? domainRows({
    site, nginx: d.data.current, managed: d.data.managed, cert: d.data.certificate, endpoints: d.data.approvedEndpoints,
    websiteStatus: ov.data?.components.find((c) => c.key === "website")?.status ?? null, proxied: d.data.proxied,
  }) : []), [d.data, ov.data, site]);

  if (d.error && !d.data) return <ErrorBox message={`${d.error} — ข้อมูลโดเมนมาจากบริการจัดการเซิร์ฟเวอร์ (broker) ลองใหม่อีกครั้ง หากยังไม่ได้ให้ตรวจหน้า “เซิร์ฟเวอร์และบริการ”`} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={4} />;
  const x = d.data;
  const cert = x.certificate;
  const https = httpsState(cert);
  const renewal = renewalSummary(cert);
  const website = ov.data?.components.find((c) => c.key === "website");
  const holder = servedBy(ov.data?.topology?.edges);
  const host = siteHost(site);
  const shownHost = host ?? x.current[0]?.domain ?? null;
  const verified = !!host && x.current.some((c) => c.domain.toLowerCase() === host);
  const onlineTone: Tone = !website ? "unknown" : website.status === "healthy" ? "healthy" : "offline";
  const onlineLabel = !website ? "ไม่มีข้อมูลสถานะ" : website.status === "healthy" ? "ออนไลน์" : "ไม่พร้อมใช้งาน";
  const url = host ? site! : shownHost ? `https://${shownHost}` : null;
  const viaProxy = (x.proxied ?? []).filter((p) => p.configured && p.domain !== host);
  const viaProxyOk = viaProxy.filter((p) => proxyRouteState(p).tone === "healthy").map((p) => p.domain);

  const openWizard = (domain: string) => { setWizard(domain); setTab("domains"); };
  const refreshAll = () => { setMark({ at: d.at, err: d.error }); d.refresh(); ov.refresh(); conn.reload(); };

  return (
    <div className="space-y-5">
      <PageHeader title="โดเมนและ HTTPS" subtitle="จัดการที่อยู่เว็บไซต์ การเชื่อมต่อบริการ และใบรับรองความปลอดภัย"
        actions={<>
          <Updated at={d.at} />
          <button type="button" className={cn(s.btn, s.btnSm)} onClick={refreshAll} disabled={refreshing}>
            <RefreshCw className={cn("w-3.5 h-3.5", refreshing && "animate-spin")} />รีเฟรชข้อมูล
          </button>
        </>} />
      {d.error && <Notice tone="warn" title="อัปเดตข้อมูลล่าสุดไม่สำเร็จ">{d.error} — กำลังแสดงข้อมูลชุดก่อนหน้า กด “รีเฟรชข้อมูล” เพื่อลองใหม่</Notice>}

      {/* Current website: the most prominent block. */}
      <section className={cn(s.card, s.cardAccent)} aria-labelledby="current-site">
        <div className="flex flex-col lg:flex-row lg:items-center gap-4">
          <div className={cn("w-12 h-12 rounded-2xl grid place-items-center shrink-0", s.surface3)}><Globe className="w-6 h-6" style={{ color: "var(--ic-accent)" }} aria-hidden /></div>
          <div className="flex-1 min-w-0">
            <div id="current-site" className={cn("text-xs font-medium", s.muted)}>ที่อยู่เว็บไซต์ปัจจุบัน</div>
            <div className="text-xl sm:text-2xl font-bold break-all mt-0.5" data-testid="current-url">
              {url ?? (conn.loading ? <span className={s.muted}>กำลังอ่าน…</span> : <span className={s.muted}>ยังไม่ได้ตั้งค่า</span>)}
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <StatusPill status={onlineTone} label={onlineLabel} live />
              <span className={cn(s.pill, s.surface3)}>Production Website</span>
              {holder && <span className={cn(s.pill, s.surface3)}>ให้บริการโดย {holder === "other" ? "เครื่องอื่น (ไม่ใช่ PRIMARY)" : holder}</span>}
              <StatusPill status={https.tone} label={`HTTPS: ${https.label}`} />
            </div>
            <p className={cn("text-xs mt-2", s.muted)}>
              {verified ? "ยืนยันแล้ว: ตรงกับ URL ที่เว็บไซต์ตั้งค่าไว้ และเว็บเซิร์ฟเวอร์ให้บริการชื่อนี้อยู่"
                : host ? "URL ที่ตั้งค่าไว้ยังไม่อยู่ในรายชื่อที่เว็บเซิร์ฟเวอร์ให้บริการ — ตรวจแท็บโดเมน"
                : conn.error ? `อ่าน URL ที่ตั้งค่าไม่ได้ (${conn.error}) — แสดงชื่อที่เว็บเซิร์ฟเวอร์ให้บริการแทน` : "กำลังอ่านการตั้งค่าเว็บไซต์"}
            </p>
            {viaProxy.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mt-2 text-xs" data-testid="proxy-access">
                <span className={s.muted}>เข้าใช้งานผ่าน WAF ได้ที่</span>
                {viaProxy.map((p) => {
                  const st = proxyRouteState(p);
                  return <span key={p.domain} className="inline-flex items-center gap-1.5"><span className={cn("font-semibold", s.mono)}>{p.domain}</span><StatusPill status={st.tone} label={st.label} /></span>;
                })}
              </div>
            )}
          </div>
          {url && <div className="flex flex-wrap gap-2 shrink-0">
            <CopyText value={url} label="คัดลอก URL" />
            <a className={cn(s.btn, s.btnSm, s.btnPrimary)} href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" />เปิดเว็บไซต์</a>
          </div>}
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard label="เว็บไซต์ที่ใช้งานอยู่" icon={<Globe className="w-3.5 h-3.5" />} tone={onlineTone} value={shownHost ?? "—"}
          sub={<>{onlineLabel}{website?.status && website.status !== "healthy" && website.detail ? ` · ${website.detail}` : ""}</>} />
        <SummaryCard label="สถานะความปลอดภัย HTTPS" icon={<Lock className="w-3.5 h-3.5" />} tone={https.tone} value={https.label} sub={https.detail} />
        <SummaryCard label="ใบรับรองหมดอายุใน" icon={<CalendarClock className="w-3.5 h-3.5" />} tone={cert.state === "available" ? https.tone === "degraded" ? "degraded" : "healthy" : "unknown"}
          value={cert.state === "available" ? remainingText(cert.remainingHours) : "ไม่มีข้อมูล"} sub={cert.expiresAt ? `หมดอายุ ${fmtDateTime(cert.expiresAt)}` : "ระบบยังไม่รายงานวันหมดอายุ"} />
        <SummaryCard label="การตรวจและต่ออายุอัตโนมัติ" icon={<ShieldCheck className="w-3.5 h-3.5" />} tone={renewal.tone} value={renewal.label}
          sub={renewal.renew ? <>ตรวจล่าสุด {fmtDateTime(renewal.renew.last)} · รอบถัดไป {fmtDateTime(renewal.renew.next)}<br />ใบปัจจุบันออกเมื่อ {fmtDateTime(renewal.issuedAt)}</> : "ไม่พบตัวตั้งเวลาต่ออายุ"} />
      </div>

      <div>
        <div className="w-fit max-w-full">
          <Tabs label="ส่วนของหน้าโดเมนและ HTTPS" value={tab} onChange={setTab}
            items={TABS.map((t) => ({ id: t.id, label: <><t.icon className="w-3.5 h-3.5" aria-hidden />{t.label}</> }))} />
        </div>
        <div className="mt-4" role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label} key={tab}>
          {tab === "domains" && <DomainsTab x={x} rows={rows} name={name} setName={setName} check={check} checking={checking} checkErr={checkErr}
            runCheck={runCheck} wizard={wizard} openWizard={openWizard} closeWizard={() => setWizard(null)} ha={ov.data?.components ?? null}
            currentHost={shownHost} refresh={d.refresh} />}
          {tab === "policy" && <DomainPolicyPanel suffixes={x.approvedSuffixes} servedNames={[...x.current.map((c) => c.domain), ...(x.proxied ?? []).map((p) => p.domain)]} />}
          {tab === "services" && <ServicesTab conn={conn} check={check} endpoints={x.approvedEndpoints} viaProxy={viaProxyOk} />}
          {tab === "https" && <HttpsTab cert={cert} host={shownHost} />}
          {tab === "history" && <HistoryTab />}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ domains tab
function DomainsTab(p: {
  x: Domains; rows: DomainRow[]; name: string; setName: (v: string) => void; check: Check | null; checking: boolean; checkErr: string | null;
  runCheck: (d: string) => Promise<void>; wizard: string | null; openWizard: (d: string) => void; closeWizard: () => void;
  ha: { key: string; status: string }[] | null; currentHost: string | null; refresh: () => void;
}) {
  const ctx = useInfraCtx();
  const { x } = p;
  return (
    <div className="space-y-4">
      {p.wizard !== null && (
        <DomainWizard key={p.wizard} initialDomain={p.wizard} onClose={p.closeWizard} check={p.check} checking={p.checking} runCheck={p.runCheck}
          managedList={x.managed} approvedSuffixes={x.approvedSuffixes} approvedEndpoints={x.approvedEndpoints}
          certificateStaging={x.certificateStaging} activationAvailable={x.activationAvailable} blockedReason={x.blockedReason}
          ha={p.ha} currentHost={p.currentHost ?? undefined} refresh={p.refresh} />
      )}

      <section className={s.card}>
        <form className="flex flex-col sm:flex-row gap-2" onSubmit={(e) => { e.preventDefault(); void p.runCheck(p.name); }}>
          <div className="flex-1">
            <input className={s.input} value={p.name} onChange={(e) => p.setName(e.target.value)} placeholder={`ชื่อโดเมน เช่น www.${x.approvedSuffixes[0] ?? "rmutt.ac.th"}`}
              aria-label="ชื่อโดเมน" maxLength={253} autoComplete="off" spellCheck={false} />
          </div>
          <button type="submit" className={s.btn} disabled={p.checking || !p.name.trim()}>
            {p.checking ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}{p.checking ? "กำลังตรวจ…" : "ตรวจ DNS"}
          </button>
          <button type="button" className={cn(s.btn, s.btnPrimary)} onClick={() => p.openWizard(p.name.trim().toLowerCase())}><Plus className="w-4 h-4" />เพิ่มโดเมน</button>
        </form>
        <p className={cn("text-[11px] mt-2", s.muted)}>เพิ่มได้เฉพาะโดเมนภายใต้ {x.approvedSuffixes.join(", ") || "(ยังไม่กำหนด)"} · ชื่อภาษาไทยใช้รูปแบบ punycode · ตรวจได้ 10 ครั้งต่อนาที จาก DNS resolver ของเครื่องหลัก</p>
        {p.checkErr && <div className="mt-3"><Notice tone="bad" title="ตรวจ DNS ไม่สำเร็จ">{p.checkErr}</Notice></div>}
        {p.check && <CheckResult check={p.check} />}
      </section>

      {!x.activationAvailable && x.blockedReason && <Notice tone="block" title="การเปิดใช้โดเมนใหม่ยังติดเงื่อนไข">{x.blockedReason}</Notice>}

      <section className={s.card} aria-label="รายการที่อยู่เว็บไซต์">
        <div className={s.cardHeader}><h3 className={s.cardTitle}><Globe className="w-4 h-4" />ที่อยู่เว็บไซต์ทั้งหมด ({p.rows.length})</h3></div>
        <ul className="divide-y" style={{ borderColor: "var(--ic-border)" }}>
          {p.rows.map((r) => (
            <li key={r.name} data-testid="domain-row" className="py-3 first:pt-0 last:pb-0 grid gap-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_13.5rem] md:items-center" style={{ borderColor: "var(--ic-border)" }}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("font-semibold break-all", s.mono)} style={{ fontSize: "0.9rem" }}>{r.name}</span>
                  <span className={cn(s.pill, r.kind === "active" ? s.s_healthy : s.surface3)}>{KIND_TH[r.kind]}</span>
                  {r.source === "plan" && <span className={cn(s.pill, s.s_unknown)}>แผน</span>}
                </div>
                {r.note && <div className={cn("text-xs mt-1", s.muted)}>{r.note}</div>}
              </div>
              <div className="text-xs space-y-1">
                <div className={s.muted}>การเชื่อมต่อ</div>
                <StatusPill status={r.status.tone} label={r.status.label} />
              </div>
              <div className="text-xs space-y-1 min-w-0">
                <div className={s.muted}>DNS Target · HTTPS</div>
                <div className={cn("truncate", s.mono)}>{r.target ?? (r.isIp ? "ที่อยู่ IP โดยตรง" : "—")}</div>
                <StatusPill status={r.https.tone} label={r.https.label} />
              </div>
              <div className="flex flex-wrap items-center gap-1 md:justify-end">
                <CopyButton value={r.url ?? r.name} label={r.name} />
                {r.url && <a className={cn(s.btn, s.btnSm, s.btnGhost, "!px-1.5")} href={r.url} target="_blank" rel="noopener noreferrer" aria-label={`เปิด ${r.name}`} title="เปิดเว็บไซต์"><ExternalLink className="w-3.5 h-3.5" /></a>}
                {!r.isIp && <button type="button" className={cn(s.btn, s.btnSm)} disabled={p.checking} onClick={() => { p.setName(r.name); void p.runCheck(r.name); }}>ตรวจ DNS</button>}
                {(r.managed || (r.source === "plan" && r.kind === "primary")) && (
                  <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => p.openWizard(r.name)}><Settings2 className="w-3.5 h-3.5" />{r.managed ? "จัดการ" : "เริ่มตั้งค่า"}</button>
                )}
                {r.managed && r.managed.status !== "active" && (
                  <button type="button" className={cn(s.btn, s.btnSm, s.btnGhost)} aria-label={`ลบ ${r.name} ออกจากรายการ`} title="ลบออกจากรายการ"
                    onClick={() => ctx.runAction({ op: "domain.remove", args: { domain: r.name }, fresh: true, title: `ลบ ${r.name} ออกจากรายการ`,
                      description: "ลบเฉพาะรายการที่ยังไม่เปิดใช้งาน ไม่กระทบเว็บไซต์ที่ใช้งานอยู่", onDone: () => p.refresh() })}>
                    <Trash2 className="w-3.5 h-3.5" /></button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className={cn("text-[11px] mt-3", s.muted)}>“ตรวจพบ” มาจากเว็บเซิร์ฟเวอร์และรายการโดเมนที่ลงทะเบียน · “แผน” คือแผนที่ตั้งใจไว้ ยังไม่ถือว่าเปิดใช้จนกว่า DNS, HTTPS และการเปิดใช้งานจริงจะผ่าน</p>
      </section>
    </div>
  );
}

const CHECK_TH: Record<string, string> = { aMatchesEndpoint: "A record ชี้ไปปลายทางที่อนุมัติ", noUnexpectedAAAA: "ไม่มี AAAA ที่ไม่คาดหมาย", caaAllowsLetsEncrypt: "CAA อนุญาต Let's Encrypt" };

function CheckResult({ check }: { check: Check }) {
  return (
    <div className="mt-4 pt-4 border-t grid gap-5 lg:grid-cols-2" style={{ borderColor: "var(--ic-border)" }}>
      <div className="space-y-3 min-w-0">
        <div className="flex flex-wrap items-center gap-2"><span className={cn("font-semibold break-all", s.mono)}>{check.domain}</span><StatusPill status={check.status} />
          {check.mode && check.mode !== "direct" && <span className={cn(s.pill, s.surface3)}>{check.mode === "proxy" ? "โหมด: ผ่าน WAF / Reverse Proxy" : "อาจใช้งานผ่าน WAF"}</span>}
          <Updated at={check.checkedAt} label="ตรวจ" /></div>
        {check.mode === "proxy" && <p className={cn("text-xs", s.muted)}>DNS ของโดเมนนี้ตั้งใจชี้ไปที่ WAF — การตรวจ “A record ชี้ไปปลายทางที่อนุมัติ” ด้านล่างจึงไม่ใช่เงื่อนไขในโหมดนี้</p>}
        {check.warning && <Notice tone="warn">{check.warning}</Notice>}
        <div className={cn("text-sm", s.text2)}>{check.message}</div>
        <table className={s.table}>
          <thead><tr><th>ชนิด</th><th>ค่าที่ตรวจพบ</th></tr></thead>
          <tbody>
            {(["A", "AAAA", "CNAME", "CAA"] as const).map((t) => (
              <tr key={t}><td className={s.mono}>{t}</td><td className="break-all">{check.records[t].length ? check.records[t].map((v) => <div key={v} className={s.mono}>{v}</div>) : <span className={s.muted}>ไม่มี</span>}</td></tr>
            ))}
          </tbody>
        </table>
        <ul className="text-sm space-y-1.5">
          {Object.entries(check.checks).map(([k, v]) => (
            <li key={k} className="flex items-center gap-2"><ToneIcon tone={v === null ? "unknown" : v ? "healthy" : "offline"} />
              <span>{CHECK_TH[k] ?? k}</span><span className={cn("text-xs", s.muted)}>· {v === null ? "ยังตรวจไม่ได้" : v ? "ผ่าน" : "ไม่ผ่าน"}</span></li>
          ))}
        </ul>
        {check.tls && <KV rows={[["HTTPS ของโดเมนนี้", check.tls.ok ? `ถูกต้อง · ${check.tls.issuer ?? ""} · เหลือ ${remainingText(check.tls.remainingHours)}` : `ไม่ผ่าน: ${check.tls.error ?? "ไม่ทราบสาเหตุ"}`]]} />}
      </div>
      <div className="space-y-3 min-w-0">
        {check.proxy && (check.proxy.configured || check.mode === "proxy_candidate") && <ProxyPanel v={check.proxy} domain={check.domain} />}
        <div className="text-sm font-semibold">ข้อมูลสำหรับตั้งค่า DNS</div>
        {check.instructions.ready ? (
          <div className="relative">
            <pre className={cn(s.logBox, "p-3 pr-10 whitespace-pre-wrap text-xs")}>{check.instructions.text}</pre>
            <div className="absolute top-2 right-2"><CopyButton value={check.instructions.text} label="คำขอ DNS" /></div>
          </div>
        ) : <Notice tone="block">{check.instructions.text}</Notice>}
      </div>
    </div>
  );
}

/** Reverse proxy / WAF: the route visitors take, the certificate they see (the WAF's), and the hop to this server. */
function ProxyPanel({ v, domain }: { v: ProxyView; domain: string }) {
  const st = proxyRouteState(v);
  // Sign-in and password changes go from the browser straight to the Supabase URL; they skip the WAF hop only when that URL is elsewhere over HTTPS.
  const authUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const passwordsDirect = process.env.NEXT_PUBLIC_SAME_ORIGIN_GATEWAY !== "1" && authUrl.startsWith("https://") && siteHost(authUrl) !== domain;
  const r = v.route;
  const edge = r.edgeCertificate;
  return (
    <div className="space-y-3" data-testid="proxy-panel">
      <div className="text-sm font-semibold">เส้นทางผ่าน WAF / Reverse Proxy</div>
      <div className="flex flex-wrap items-center gap-2"><StatusPill status={st.tone} label={st.label} /><Updated at={r.checkedAt} label="ตรวจเส้นทาง" /></div>
      {st.detail && <div className={cn("text-sm", s.text2)}>{st.detail}</div>}
      <KV rows={[
        ["ตั้งค่าที่เครื่องนี้", v.configured ? `รับคำขอเฉพาะจาก WAF ที่ยืนยันแล้ว (${v.trustedPeers.length} ที่อยู่)` : "ยังไม่ได้ตั้งค่า"],
        ["ผลเมื่อเข้า /dashboard", r.status ? `${r.status}${r.location ? ` → ${r.location}` : ""}` : r.error ?? "—"],
        ["ใบรับรองที่ผู้ใช้เห็น (ของ WAF)", edge ? `${edge.issuer ?? "ไม่ทราบผู้ออก"} · ${edge.names.join(", ")} · เหลือ ${remainingText(edge.remainingHours)}` : "อ่านไม่ได้"],
        ["ใบรับรองของเครื่องนี้", "ดูแท็บ HTTPS (ใบรับรองของที่อยู่ IP ต่ออายุอัตโนมัติ) — ไม่ต้องขอใบรับรองของโดเมนนี้ซ้ำ"],
        ["ช่วง WAF → เครื่องนี้", v.originScheme === "http" ? "HTTP (ไม่เข้ารหัส ภายในเครือข่ายมหาวิทยาลัย)" : v.originScheme === "https" ? "HTTPS" : "—"],
      ]} />
      {v.originEncrypted === false && (
        <Notice tone="warn" title="ช่วงระหว่าง WAF กับเครื่องนี้ไม่เข้ารหัส">
          ผู้ใช้เชื่อมต่อกับ WAF ด้วย HTTPS แต่ WAF ส่งต่อมาที่เครื่องนี้ด้วย HTTP คุกกี้เข้าสู่ระบบและข้อมูลในหน้าเว็บจึงผ่านช่วงนี้แบบไม่เข้ารหัส
          {passwordsDirect ? ` (รหัสผ่านไม่ผ่านช่วงนี้ เพราะการเข้าสู่ระบบส่งตรงไปที่ ${siteHost(authUrl)} ด้วย HTTPS)` : " รวมถึงรหัสผ่านตอนเข้าสู่ระบบ"} — ขอให้ WAF เชื่อมต่อด้วย HTTPS ได้เมื่อมหาวิทยาลัยพร้อม
        </Notice>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ services tab
function ServicesTab({ conn, check, endpoints, viaProxy }: { conn: ReturnType<typeof useConnections>; check: Check | null; endpoints: { ipv4: string }[]; viaProxy: string[] }) {
  if (!conn.data && conn.loading) return <LoadingCards n={4} />;
  if (!conn.data) return <ErrorBox message={`${conn.error ?? "อ่านข้อมูลการเชื่อมต่อไม่ได้"} — ข้อมูลนี้มาจาก Integration Studio ลองใหม่อีกครั้ง`} onRetry={conn.reload} />;
  const c = conn.data;
  const dns = check?.instructions.ready ? check.instructions.records ?? null : null;
  const groups = serviceGroups({
    site: c.urls.site, lineCallback: c.urls.lineCallback, lineWebhook: c.urls.lineWebhook, items: c.items, smtpAuth: c.smtpAuth, viaProxy,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? null, dns,
    dnsNote: !endpoints.length ? "ยังไม่มีปลายทางที่อนุมัติ ระบบจึงยังสร้างข้อมูล DNS ไม่ได้" : "กรอกโดเมนแล้วกด “ตรวจ DNS” ในแท็บโดเมน เพื่อสร้างข้อมูล DNS ของโดเมนนั้น",
  });
  const supabaseNow = check?.compatibility.filter((x) => x.item.startsWith("Supabase Auth")) ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={cn("text-sm max-w-2xl", s.text2)}>ข้อมูลสำหรับนำไปตั้งค่าบริการอื่น โดยไม่ต้องเข้าเซิร์ฟเวอร์ แสดงเฉพาะค่าที่ไม่ใช่ความลับ</p>
        <div className="flex flex-wrap gap-2">
          <CopyText value={connectionText(groups)} label="คัดลอกข้อมูลการเชื่อมต่อทั้งหมด" primary />
          <Link className={cn(s.btn, s.btnSm)} href={STUDIO}><Settings2 className="w-3.5 h-3.5" />ไปที่ Integration Studio</Link>
        </div>
      </div>
      {conn.error && <Notice tone="warn" title="อัปเดตข้อมูลการเชื่อมต่อไม่สำเร็จ">{conn.error} — กำลังแสดงข้อมูลชุดก่อนหน้า</Notice>}
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <section key={g.id} className={s.card} aria-label={g.title}>
            <div className={s.cardHeader}>
              <h3 className={s.cardTitle}>{g.title}</h3>
              {g.state && <StatusPill status={g.state.tone} label={g.state.label} />}
            </div>
            <dl className="space-y-3">
              {g.rows.map((r, i) => (
                <div key={`${r.label}-${i}`} className="min-w-0">
                  <dt className={cn("text-xs", s.muted)}>{r.label}</dt>
                  <dd className="flex items-center gap-1 min-w-0 mt-0.5">
                    {r.value ? <><span className={cn("break-all", s.mono)}>{r.value}</span><CopyButton value={r.value} label={r.label} /></>
                      : <span className="text-sm">{r.note ?? "ยังไม่ได้ตั้งค่า"}</span>}
                  </dd>
                  {r.value && r.note && <div className={cn("text-[11px] mt-0.5", s.muted)}>{r.note}</div>}
                </div>
              ))}
              {g.id === "supabase" && supabaseNow.map((x) => (
                <div key={x.item} className="min-w-0">
                  <dt className={cn("text-xs", s.muted)}>{x.item.replace("Supabase Auth: ", "")} ที่ตั้งไว้จริง (จากการตรวจ {check?.domain})</dt>
                  <dd className="flex items-center gap-2 mt-0.5"><ToneIcon tone={x.ready ? "healthy" : "degraded"} /><span className={cn("break-all", s.mono)}>{x.current ?? "—"}</span></dd>
                </div>
              ))}
            </dl>
            {g.afterDomainChange && <p className="text-xs mt-3 flex items-start gap-1.5" style={{ color: "var(--ic-warn)" }}><CircleAlert className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />{g.afterDomainChange}</p>}
            {g.studio && <Link className={cn("text-xs underline mt-2 inline-block", s.muted)} href={STUDIO}>ตั้งค่าใน Integration Studio</Link>}
          </section>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ https tab
function HttpsTab({ cert, host }: { cert: Certificate; host: string | null }) {
  const ctx = useInfraCtx();
  const https = httpsState(cert);
  const life = ctx.now ? certLife(cert, ctx.now) : null;
  const r = renewalSummary(cert);
  const lifeColor = life ? TONE_COLOR[life.tone] ?? "var(--ic-ok)" : "var(--ic-stale)";
  return (
    <div className="space-y-4">
      <section className={s.card}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className={cn("w-11 h-11 rounded-2xl grid place-items-center shrink-0", s.surface3)}><Lock className="w-5 h-5" style={{ color: TONE_COLOR[https.tone] ?? "var(--ic-stale)" }} aria-hidden /></div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold">ใบรับรองความปลอดภัย</h3>
              <div className="flex flex-wrap items-center gap-2 mt-1"><StatusPill status={https.tone} label={https.label} /><span className={cn("text-xs", s.muted)}>{https.detail}</span></div>
            </div>
          </div>
          <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({
            op: "cert.renew", fresh: true, title: "ตรวจ/ต่ออายุใบรับรองทันที",
            description: "สั่งงาน itweb-certbot-renew ที่มีอยู่แล้ว: certbot จะต่ออายุเฉพาะเมื่อใกล้หมดอายุ แล้ว reload nginx หลัง nginx -t ผ่าน",
            impact: ["ไม่หยุดให้บริการ (nginx reload)", "จำกัด 1 ครั้งต่อ 10 นาที"],
          })}><ShieldCheck className="w-3.5 h-3.5" />ตรวจ/ต่ออายุทันที</button>
        </div>
        <div className="mt-5">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span>เหลืออายุ <b>{cert.state === "available" ? remainingText(cert.remainingHours) : "—"}</b></span>
            <span className={cn("text-xs", s.muted)}>{life ? `${Math.round(life.pct)}% ของอายุใบรับรอง` : "ไม่มีข้อมูลวันที่"}</span>
          </div>
          <div className={cn("h-2 w-full rounded-full overflow-hidden mt-2", s.surface3)} role="meter" data-testid="cert-life" aria-label="อายุใบรับรองที่เหลือ"
            aria-valuenow={life ? Math.round(life.pct) : 0} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${life?.pct ?? 0}%`, background: lifeColor }} />
          </div>
          <div className={cn("flex justify-between text-[11px] mt-1", s.muted)}><span>เริ่ม {fmtDateTime(cert.notBefore)}</span><span>หมดอายุ {fmtDateTime(cert.expiresAt)}</span></div>
        </div>
        <div className="mt-5 grid gap-x-8 gap-y-2 md:grid-cols-2">
          <KV rows={[
            ["ผู้ออกใบรับรอง", cert.issuer ?? "—"], ["ประเภทใบรับรอง", cert.profile ?? "—"],
            ["ใช้กับ", cert.ipSan ? `ที่อยู่ IP ของเว็บไซต์${isIPv4(host) ? ` (${host})` : ""}` : "ระบบไม่พบ IP ของเว็บไซต์ในใบรับรอง"],
            ["วันเริ่มใช้งาน", fmtDateTime(cert.notBefore)], ["วันหมดอายุ", fmtDateTime(cert.expiresAt)],
          ]} />
          <KV rows={[
            ["เวลาคงเหลือ", cert.state === "available" ? remainingText(cert.remainingHours) : "—"],
            ["การตรวจต่ออายุอัตโนมัติ", r.renew ? <span key="a"><StatusPill status={r.tone} label={r.label} /> <span className={cn("text-xs", s.muted)}>รอบถัดไป {fmtDateTime(r.renew.next)}</span></span> : "ไม่พบตัวตั้งเวลา"],
            ["ผลการตรวจต่ออายุล่าสุด", r.renew?.last ? `${TIMER_RESULT_TH[r.renew.lastResult] ?? r.renew.lastResult} · ${fmtDateTime(r.renew.last)}` : "ยังไม่มีผล"],
            ["ออกใบรับรองปัจจุบันเมื่อ", fmtDateTime(r.issuedAt)],
          ]} />
        </div>
        <p className={cn("text-[11px] mt-4", s.muted)}>“ตรวจต่ออายุสำเร็จ” หมายถึงงานตรวจทำงานครบ ซึ่งจะออกใบใหม่เฉพาะเมื่อใกล้หมดอายุ — ดูวันที่ออกใบปัจจุบันเพื่อรู้ว่าออกใบใหม่ล่าสุดเมื่อใด</p>
      </section>
      <details className={s.card} data-testid="tech-details">
        <summary className="cursor-pointer text-sm font-semibold">รายละเอียดทางเทคนิค</summary>
        <div className="mt-4">
          <KV rows={[
            ["Subject Alternative Name (SAN)", cert.ipSan ? `มี IP address ของเว็บไซต์${isIPv4(host) ? ` (IP:${host})` : ""}` : "ไม่มี IP address ของเว็บไซต์"],
            ["Certificate Chain", cert.chainTrusted ? "เชื่อถือได้ (ตรวจด้วย openssl verify กับ CA ของระบบ)" : "ไม่ผ่านการตรวจ"],
            ["HTTPS Port", cert.listener ? "443 · รับการเชื่อมต่ออยู่" : "443 · ไม่พบการรับการเชื่อมต่อ"],
            ["Certificate Fingerprint", <span key="f" className={s.muted}>ระบบยังไม่รายงานค่านี้</span>],
            ["แจ้งเตือนใบรับรองใกล้หมดอายุ", r.expiry ? `${r.expiry.active ? "เปิดอยู่" : "ปิดอยู่"} · ตรวจล่าสุด ${fmtDateTime(r.expiry.last)} (${TIMER_RESULT_TH[r.expiry.lastResult] ?? r.expiry.lastResult})` : "ไม่พบตัวตั้งเวลาตรวจวันหมดอายุ"],
          ]} />
        </div>
      </details>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ history tab
type Activity = { items: { at: string; title: string; detail: string }[]; total: number };
function HistoryTab() {
  const dom = useInfra<Activity>("activity", { source: "admin", q: "domain.", since: "7d", page: 1 }, { interval: null });
  const crt = useInfra<Activity>("activity", { source: "admin", q: "cert.renew", since: "7d", page: 1 }, { interval: null });
  const rows = useMemo(() => historyRows([...(dom.data?.items ?? []), ...(crt.data?.items ?? [])]), [dom.data, crt.data]);
  const loading = !dom.data && !crt.data && (dom.loading || crt.loading);
  const error = !dom.data && !crt.data ? dom.error ?? crt.error : undefined;
  return (
    <section className={s.card}>
      <div className={s.cardHeader}>
        <h3 className={s.cardTitle}><History className="w-4 h-4" />ประวัติการจัดการโดเมนและใบรับรอง</h3>
        <span className={cn("text-xs", s.muted)}>แสดง 7 วันล่าสุด</span>
      </div>
      {loading ? <LoadingCards n={2} /> : error ? <ErrorBox message={`${error} — ลองใหม่อีกครั้ง`} onRetry={() => { dom.refresh(); crt.refresh(); }} /> : rows.length === 0 ? (
        <Empty title="ยังไม่มีการจัดการโดเมนใน 7 วันที่ผ่านมา">เมื่อมีการเพิ่ม ลบ เปิดใช้โดเมน หรือสั่งตรวจ/ต่ออายุใบรับรอง รายการจะแสดงที่นี่</Empty>
      ) : (
        <ul className="divide-y" style={{ borderColor: "var(--ic-border)" }}>
          {rows.slice(0, 50).map((h, i) => (
            <li key={`${h.at}-${i}`} data-testid="history-row" className="py-3 first:pt-0 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-start" style={{ borderColor: "var(--ic-border)" }}>
              <time className={cn("text-xs", s.muted)} dateTime={h.at}>{fmtDateTime(h.at)}</time>
              <div className="min-w-0 text-sm">
                <div className="font-medium">{h.activity}{h.domain && <span className={cn("ml-1.5 break-all", s.mono)}>{h.domain}</span>}</div>
                <div className={cn("text-xs mt-0.5", s.muted)}>{h.actor ? `โดย ${h.actor}` : "ไม่มีข้อมูลผู้ดำเนินการ"}{h.detail ? ` · ${h.detail}` : ""}</div>
              </div>
              <StatusPill status={h.outcome.tone} label={h.outcome.label} />
            </li>
          ))}
        </ul>
      )}
      <p className={cn("text-[11px] mt-3", s.muted)}>ระบบเก็บประวัติส่วนนี้ให้ดูได้ 7 วันล่าสุด · รายการเก่ากว่านี้อยู่ใน audit log ของ broker บนเครื่อง</p>
    </section>
  );
}
