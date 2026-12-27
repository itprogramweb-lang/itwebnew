"use client";
import { useMemo, useState, type ReactNode } from "react";
import {
  Activity, AlertOctagon, ArrowDown, ArrowUp, BellRing, BookOpen, Bell, CheckCircle2, ChevronRight, Clock3, Cpu, Eye, EyeOff, GitBranch, Globe, GripVertical,
  HardDrive, HardDriveDownload, HelpCircle, LayoutGrid, MemoryStick, Network, RotateCcw, Server, ShieldAlert, SlidersHorizontal, Timer, Database, Rocket,
} from "lucide-react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { STATUS_TH, fmtDateTime, fmtPct, fmtRate, statusKey } from "../client";
import { ROLE_BADGE, SERVER_NAME, flowsFromB, roleText, serverState, type ServerRoles } from "@/lib/infra/serverRoles";
import { DEFAULT_WIDGETS, useInfra, useInfraCtx, type Prefs, type SectionId } from "../context";
import { GROUPS, groupStatus, moveId, orderWidgets, rank, summarize, type Comp } from "../overviewModel";
import {
  AnimatedNumber, Card, Drawer, Empty, ErrorBox, Meter, Seg, Skeleton, Sparkline, StatusPill, Term, TimeChart, Updated,
} from "../ui";

type Node = { id: string; label: string; sub: string; status: string; page: string };
type Edge = { from: string; to: string; label: string; status: string };
type Overview = {
  components: Comp[];
  topology: { nodes: Node[]; edges: Edge[] };
  latest: Record<string, number | boolean | undefined> & { t?: number };
  telemetryAt: string;
  servers?: ServerRoles;
};
type Hist = { points: ({ t: number } & Record<string, number | boolean | undefined>)[]; collectingSince: string | null; intervalSeconds: number; lastSampleAt: string | null };
type Act = { items: { at: string; source: string; severity: string; title: string; detail: string }[] };
type Proxied = { domain: string; configured: boolean; originEncrypted: boolean | null; status: string; route?: { ok?: boolean } };
type Domains = { current: { domain: string }[]; proxied?: Proxied[]; certificate?: { remainingHours?: number; expiresAt?: string } };
type Incidents = { items: { id: string; title: string; status: string; severity: string; openedAt: string; server?: string }[] };

const COMP_PAGE: Record<string, SectionId> = {
  website: "servers", primary: "servers", secondary: "ha", postgres: "database", supabase: "database", replication: "database",
  storage_sync: "database", backup: "backup", offhost_backup: "backup", deployment: "deploy", certificate: "domains", incidents: "incidents",
};
const GROUP_ICON: Record<string, typeof Server> = { g_hosts: Server, g_data: Database, g_backup: HardDriveDownload, g_deploy: Rocket, g_domains: Globe, g_alerts: BellRing };
const WIDGET_TH: Record<string, string> = {
  topology: "แผนผังโครงสร้างระบบ", resources: "ทรัพยากรเครื่องหลัก", quick: "ทางลัด", activity: "กิจกรรมล่าสุด",
  ...Object.fromEntries(GROUPS.map((g) => [g.id, g.title])),
};
const WIDE = new Set(["topology", "resources", "activity", "quick"]);
const RANGES: { value: Prefs["range"]; label: string }[] = [
  { value: "1h", label: "1 ชม." }, { value: "6h", label: "6 ชม." }, { value: "24h", label: "24 ชม." }, { value: "7d", label: "7 วัน" }, { value: "30d", label: "30 วัน" },
];
const VIEWS: { value: Prefs["view"]; label: string }[] = [{ value: "compact", label: "กระชับ" }, { value: "standard", label: "มาตรฐาน" }, { value: "detailed", label: "ละเอียด" }];

export default function Overview() {
  const ctx = useInfraCtx();
  const ov = useInfra<Overview>("overview");
  const inc = useInfra<Incidents>("incidents", undefined, { interval: 60 });
  const dom = useInfra<Domains>("domains", undefined, { interval: 300 });
  const [custom, setCustom] = useState(false);
  const comps = useMemo(() => ov.data?.components ?? [], [ov.data]);
  const byKey = useMemo(() => Object.fromEntries(comps.map((c) => [c.key, c])), [comps]);

  if (ov.error && !ov.data) return <ErrorBox message={ov.error} onRetry={ov.refresh} />;
  if (!ov.data) return <OverviewSkeleton />;

  const view = ctx.prefs.view;
  const visible = ctx.prefs.widgets.filter((w) => w.visible).map((w) => w.id);
  const statusOf = (id: string) => {
    const g = GROUPS.find((x) => x.id === id);
    return g ? groupStatus(g.keys.map((k) => byKey[k]).filter(Boolean)) : null;
  };
  const ordered = orderWidgets(visible, statusOf);
  const reorder = (from: string, to: string) => {
    const ids = ctx.prefs.widgets.map((w) => w.id);
    const next = moveId(ids, from, to);
    ctx.setPrefs({ widgets: next.map((id) => ctx.prefs.widgets.find((w) => w.id === id)!) });
  };

  return (
    <div className="space-y-4">
      <HealthSummary data={ov.data} at={ov.at} error={ov.error} incidents={inc.data} />
      <CriticalAlerts comps={comps} incidents={inc.data} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Seg label="รูปแบบการแสดงผล" value={view} options={VIEWS} onChange={(v) => ctx.setPrefs({ view: v })} />
        <div className="flex items-center gap-2">
          <span className={cn("hidden md:inline text-xs", s.muted)}>ลากที่ <GripVertical className="inline w-3.5 h-3.5 -mt-0.5" aria-hidden /> เพื่อจัดลำดับ</span>
          <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => setCustom(true)}><SlidersHorizontal className="w-3.5 h-3.5" />ปรับแต่งหน้าจอ</button>
        </div>
      </div>
      <SortableGrid ids={ordered.map((o) => o.id)} onMove={reorder}>
        {ordered.map(({ id, promoted }) => {
          const wide = WIDE.has(id);
          const group = GROUPS.find((g) => g.id === id);
          let body: ReactNode = null;
          if (group) body = <GroupCard group={group} comps={group.keys.map((k) => byKey[k]).filter(Boolean)} view={view} promoted={promoted} extra={id === "g_domains" ? <DomainExtra d={dom.data} /> : null} />;
          else if (id === "topology") body = <Topology data={ov.data!} domains={dom.data} view={view} />;
          else if (id === "resources") body = <Resources latest={ov.data!.latest} view={view} />;
          else if (id === "quick") body = <Quick />;
          else if (id === "activity") body = <Recent view={view} />;
          return body ? <SortableItem key={id} id={id} wide={wide} label={WIDGET_TH[id] ?? id}>{body}</SortableItem> : null;
        })}
      </SortableGrid>
      {visible.length === 0 && <Empty title="ซ่อนทุกการ์ดอยู่">กด “ปรับแต่งหน้าจอ” เพื่อแสดงการ์ดอีกครั้ง — การแจ้งเตือนสำคัญด้านบนยังแสดงเสมอ</Empty>}
      <Drawer open={custom} title="ปรับแต่งหน้าภาพรวม" onClose={() => setCustom(false)}><Customize /></Drawer>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-label="กำลังโหลดภาพรวม">
      <div className={cn(s.card, s.summary)}><Skeleton className="h-5 w-64" /><div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6 mt-4">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div></div>
      <div className={s.card}><Skeleton className="h-56 w-full" /></div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className={s.card}><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-56 mt-3" /><Skeleton className="h-3 w-32 mt-2" /></div>)}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ 6.1 System health summary */

function HealthSummary({ data, at, error, incidents }: { data: Overview; at?: number; error?: string; incidents?: Incidents }) {
  const { now, navigate } = useInfraCtx();
  const sum = summarize(data.components, data.telemetryAt, now);
  const web = data.components.find((c) => c.key === "website");
  const sec = data.components.find((c) => c.key === "secondary");
  const rep = data.components.find((c) => c.key === "replication");
  const openInc = (incidents?.items ?? []).filter((i) => i.status !== "resolved");
  const head = {
    ok: { tone: "ok", icon: CheckCircle2, title: "ทุกระบบที่ตรวจได้ทำงานปกติ", sub: `ผ่าน ${sum.healthy}/${sum.total} รายการ` },
    attention: { tone: "warn", icon: ShieldAlert, title: `มี ${sum.attention.length} รายการต้องตรวจสอบ`, sub: sum.attention.map((c) => c.label).slice(0, 3).join(" · ") },
    failing: { tone: "bad", icon: AlertOctagon, title: `ขัดข้อง ${sum.failing.length} รายการ`, sub: sum.failing.map((c) => c.label).slice(0, 3).join(" · ") },
    incomplete: { tone: "stale", icon: HelpCircle, title: "ยังสรุปว่าปกติไม่ได้", sub: sum.telemetryStale ? "ข้อมูล telemetry เก่ากว่า 5 นาที" : `ยังไม่ได้ตรวจ/ข้อมูลเก่า ${sum.unchecked.length} รายการ` },
  }[sum.state];
  const Icon = head.icon;
  const webOk = web?.status === "healthy";
  const httpCode = typeof data.latest.app_status === "number" ? data.latest.app_status : null;
  const haStatus = sec && rep ? groupStatus([sec, rep]) : "unknown";
  const tiles: { k: string; label: string; value: ReactNode; sub?: ReactNode; status: string; page: SectionId; term?: string }[] = [
    { k: "web", label: "เว็บไซต์", value: web ? (webOk ? "ออนไลน์" : STATUS_TH[web.status] ?? web.status) : "—", sub: web?.source ? "ตรวจจากเครื่องหลัก" : undefined, status: web?.status ?? "unknown", page: "servers" },
    { k: "http", label: "HTTP Status", value: httpCode ?? "—", sub: httpCode && httpCode < 400 ? "ตอบสนองปกติ" : "ยังไม่มีผล", status: httpCode ? (httpCode < 400 ? "healthy" : "offline") : "unknown", page: "servers", term: "รหัสตอบกลับของเว็บไซต์ (2xx/3xx = ปกติ)" },
    { k: "ms", label: "เวลาตอบสนอง", value: typeof data.latest.app_ms === "number" ? <AnimatedNumber value={data.latest.app_ms as number} format={(n) => `${Math.round(n)} ms`} /> : "—", sub: "จากการตรวจล่าสุด", status: typeof data.latest.app_ms === "number" ? ((data.latest.app_ms as number) > 1500 ? "degraded" : "healthy") : "unknown", page: "performance" },
    { k: "inc", label: "เหตุการณ์ผิดปกติ", value: incidents ? openInc.length : "—", sub: incidents ? (openInc.length ? "ยังเปิดอยู่" : "ไม่มีที่เปิดอยู่") : "กำลังโหลด", status: incidents ? (openInc.some((i) => ["critical", "high"].includes(i.severity)) ? "offline" : openInc.length ? "degraded" : "healthy") : "unknown", page: "incidents" },
    { k: "ha", label: "สถานะ HA", value: haStatus === "healthy" ? "Standby พร้อม" : STATUS_TH[haStatus] ?? haStatus, sub: rep?.detail?.split("·")[1]?.trim() ?? "replication", status: haStatus, page: "ha", term: "เครื่องสำรองรับข้อมูลแบบ streaming — ไม่ได้หมายถึง failover อัตโนมัติ" },
    { k: "at", label: "ตรวจล่าสุด", value: <Updated at={data.telemetryAt} label="" />, sub: at ? <>หน้าจอ <Updated at={at} label="" /></> : undefined, status: sum.telemetryStale ? "stale" : error ? "degraded" : "healthy", page: "diagnostics" },
  ];
  return (
    <section className={cn(s.card, s.summary)} data-tone={head.tone} aria-label="สรุปสุขภาพระบบ">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className={s.summaryIcon}><Icon className="w-5 h-5" /></span>
          <div className="min-w-0">
            <h2 className="text-base font-bold leading-tight">{head.title}</h2>
            <p className={cn("text-xs mt-0.5 truncate", s.muted)}>{head.sub || "—"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {error ? <StatusPill status="stale" label="รีเฟรชล่าสุดไม่สำเร็จ — แสดงข้อมูลเดิม" /> : <StatusPill status={sum.telemetryStale ? "stale" : "healthy"} label={sum.telemetryStale ? "ข้อมูลล้าสมัย" : "ข้อมูลสด"} live={!sum.telemetryStale} />}
        </div>
      </div>
      <div className="grid gap-2.5 grid-cols-2 md:grid-cols-3 xl:grid-cols-6 mt-4">
        {tiles.map((t) => (
          <button key={t.k} type="button" className={s.kpi} data-status={statusKey(t.status)} onClick={() => navigate(t.page)} aria-label={`${t.label}: ไปหน้ารายละเอียด`}>
            <span className={cn("text-[11px] font-medium flex items-center gap-1", s.muted)}>
              <span className={s.kpiDot} aria-hidden />{t.term ? <Term tip={t.term}>{t.label}</Term> : t.label}
            </span>
            <span className={cn(s.kpiValue, "mt-1 block truncate")}>{t.value}</span>
            {t.sub && <span className={cn("text-[11px] block truncate mt-0.5", s.muted)}>{t.sub}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Always shown, even when the matching card is hidden: failing components and open critical incidents. */
function CriticalAlerts({ comps, incidents }: { comps: Comp[]; incidents?: Incidents }) {
  const { navigate } = useInfraCtx();
  const bad = comps.filter((c) => rank(c.status) === 0);
  const crit = (incidents?.items ?? []).filter((i) => i.status !== "resolved" && ["critical", "high"].includes(i.severity));
  if (!bad.length && !crit.length) return null;
  return (
    <section className={s.alertBar} role="alert" aria-label="การแจ้งเตือนสำคัญ">
      <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-bold">ต้องดำเนินการทันที</div>
        <ul className="mt-1 space-y-0.5 text-xs">
          {bad.map((c) => <li key={c.key}><button type="button" className="underline-offset-2 hover:underline text-left" onClick={() => navigate(COMP_PAGE[c.key] ?? "overview")}>{c.label}: {c.detail || STATUS_TH[c.status]}</button></li>)}
          {crit.map((i) => <li key={i.id}><button type="button" className="underline-offset-2 hover:underline text-left" onClick={() => navigate("incidents")}>{i.title}</button> · <Updated at={i.openedAt} label="เปิดเมื่อ" /></li>)}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ 6.3/6.4 sortable cards */

function SortableGrid({ ids, onMove, children }: { ids: string[]; onMove: (from: string, to: string) => void; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onEnd = (e: DragEndEvent) => { if (e.over && e.active.id !== e.over.id) onMove(String(e.active.id), String(e.over.id)); };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onEnd}
      accessibility={{ screenReaderInstructions: { draggable: "กด Space เพื่อหยิบการ์ด ใช้ลูกศรเพื่อย้าย แล้วกด Space อีกครั้งเพื่อวาง หรือ Esc เพื่อยกเลิก" } }}>
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 items-start">{children}</div>
      </SortableContext>
    </DndContext>
  );
}

function SortableItem({ id, wide, label, children }: { id: string; wide: boolean; label: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div ref={setNodeRef} className={cn(wide && "md:col-span-2 xl:col-span-3", s.sortable, isDragging && s.dragging)}
      style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button type="button" ref={setActivatorNodeRef} className={s.grip} aria-label={`ย้ายการ์ด ${label}`} {...attributes} {...listeners}>
        <GripVertical className="w-3.5 h-3.5" />
      </button>
      {children}
    </div>
  );
}

function GroupCard({ group, comps, view, promoted, extra }: { group: (typeof GROUPS)[number]; comps: Comp[]; view: Prefs["view"]; promoted: boolean; extra?: ReactNode }) {
  const { navigate } = useInfraCtx();
  const st = groupStatus(comps);
  const Icon = GROUP_ICON[group.id] ?? Server;
  const sorted = [...comps].sort((a, b) => rank(a.status) - rank(b.status));
  const worst = sorted[0];
  return (
    <section className={cn(s.card, s.groupCard)} data-status={statusKey(st)} aria-label={group.title}>
      <button type="button" className={s.groupHead} onClick={() => navigate(group.page as SectionId)} aria-label={`${group.title}: ${STATUS_TH[st] ?? st} — ไปหน้ารายละเอียด`}>
        <span className={s.groupIcon}><Icon className="w-4 h-4" /></span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-sm font-semibold truncate">{group.title}</span>
          {view !== "detailed" && <span className={cn("block text-xs truncate mt-0.5", s.muted)}>{worst ? (rank(worst.status) < 3 ? `${worst.label}: ${worst.detail || STATUS_TH[worst.status]}` : worst.detail || "ปกติ") : "ไม่มีข้อมูล"}</span>}
        </span>
        <StatusPill status={st} live={st === "healthy"} />
        <ChevronRight className={cn("w-4 h-4 shrink-0", s.muted, s.groupChev)} aria-hidden />
      </button>
      {promoted && <div className={cn("text-[11px] mt-2 font-semibold", s.warnText)}>ย้ายขึ้นก่อนเพราะมีรายการที่ต้องตรวจสอบ</div>}
      {view !== "compact" && (
        <ul className="mt-3 space-y-1.5">
          {sorted.map((c) => (
            <li key={c.key}>
              <button type="button" className={s.compRow} onClick={() => navigate(COMP_PAGE[c.key] ?? (group.page as SectionId))}>
                <span className={s.compDot} data-status={statusKey(c.status)} aria-hidden />
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-[13px] font-medium truncate">{c.label}</span>
                  {view === "detailed" && <span className={cn("block text-xs mt-0.5 break-words", s.text2)}>{c.detail || "—"}</span>}
                  {view === "detailed" && <span className={cn("block text-[11px] mt-0.5", s.muted)}>{c.source}</span>}
                </span>
                <span className="flex flex-col items-end gap-0.5 shrink-0">
                  <span className={cn("text-[11px] font-semibold", s.statusText)} data-status={statusKey(c.status)}>{STATUS_TH[c.status] ?? c.status}</span>
                  {c.observedAt && <Updated at={c.observedAt} label="" />}
                </span>
              </button>
            </li>
          ))}
          {comps.length === 0 && <li className={cn("text-xs", s.muted)}>ยังไม่มีข้อมูลจากระบบตรวจ</li>}
        </ul>
      )}
      {view !== "compact" && extra}
    </section>
  );
}

function DomainExtra({ d }: { d?: Domains }) {
  if (!d) return null;
  const waf = (d.proxied ?? []).filter((p) => p.configured);
  return (
    <div className={cn("mt-3 pt-3 text-xs space-y-1", s.divider)}>
      <div className="flex justify-between gap-2"><span className={s.muted}>ชื่อที่ให้บริการ</span><span className="font-medium truncate">{d.current.map((c) => c.domain).join(", ") || "—"}</span></div>
      {waf.map((p) => (
        <div key={p.domain} className="flex justify-between gap-2">
          <span className={s.muted}>ผ่าน WAF</span>
          <span className="flex items-center gap-1.5 min-w-0"><span className="truncate">{p.domain}</span>{p.originEncrypted === false && <StatusPill status="degraded" label="WAF→Origin ไม่เข้ารหัส" />}</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ 6.2 topology */

type TNode = { id: string; label: string; sub: string; status: string; page: SectionId; x: number; y: number; role?: string };
type TEdge = { from: string; to: string; label: string; status: string; flowing?: boolean; bend?: number };
const TONE: Record<string, string> = { healthy: "var(--ic-ok)", degraded: "var(--ic-warn)", offline: "var(--ic-bad)", blocked: "var(--ic-block)", awaiting_authorization: "var(--ic-info)" };

/** Builds the request path and the replication path from real broker data only; anything without evidence is "unknown". */
function buildTopology(data: Overview, domains?: Domains) {
  const node = (id: string) => data.topology.nodes.find((n) => n.id === id);
  const edge = (from: string, to: string, contains?: string) => data.topology.edges.find((e) => e.from === from && e.to === to && (!contains || e.label.includes(contains)));
  const c = (k: string) => data.components.find((x) => x.key === k);
  const waf = (domains?.proxied ?? []).filter((p) => p.configured);
  const wafStatus = waf.length ? groupStatus(waf.map((p) => ({ key: p.domain, label: p.domain, status: p.status, detail: "", source: "", observedAt: null, ageSeconds: null }))) : "not_configured";
  const encrypted = waf.length ? waf.every((p) => p.originEncrypted) : null;
  const rep = c("replication");
  const connected = !!rep && /streaming/.test(rep.detail);
  const streaming = connected && rep.status === "healthy";
  const vip = node("vip");
  const a = serverState(data.servers, "a");
  const b = serverState(data.servers, "b");
  // Traffic, releases and backups belong to the active server; copies go to the other one.
  const [active, other] = flowsFromB(data.servers) ? ["secondary", "primary"] : ["primary", "secondary"];
  const names = domains?.current.map((x) => x.domain) ?? [];
  const nodes: TNode[] = [
    { id: "users", label: "ผู้ใช้ / โดเมน", sub: names.length ? `${names.length} ชื่อที่ให้บริการ` : "เว็บไซต์สาธารณะ", status: c("website")?.status ?? "unknown", page: "domains", x: 110, y: 170 },
    { id: "waf", label: "WAF มหาวิทยาลัย", sub: waf.length ? waf.map((p) => p.domain).join(", ") : "ยังไม่มีโดเมนผ่าน WAF", status: wafStatus, page: "domains", x: 380, y: 75 },
    { id: "edge", label: "Production VIP", sub: vip ? (vip.status === "blocked" ? "Nginx · VIP ยังไม่ผ่านการยอมรับ failover" : vip.sub) : "Nginx (TLS)", status: node("nginx")?.status ?? "unknown", page: "domains", x: 380, y: 265 },
    { id: "primary", label: SERVER_NAME.a, sub: roleText(a), status: c("primary")?.status ?? "unknown", page: "servers", x: active === "primary" ? 680 : 1010, y: 170, role: ROLE_BADGE[a.role] },
    { id: "secondary", label: SERVER_NAME.b, sub: roleText(b), status: c("secondary")?.status ?? "unknown", page: "ha", x: active === "primary" ? 1010 : 680, y: 170, role: ROLE_BADGE[b.role] },
    { id: "backup", label: "Backup เข้ารหัส", sub: c("backup")?.detail?.split("·")[0]?.trim() || "GPG · รายวัน", status: c("backup")?.status ?? "unknown", page: "backup", x: 1010, y: 315 },
    { id: "release", label: "Release (CI/CD)", sub: "อนุมัติ + attestation", status: c("deployment")?.status ?? "unknown", page: "deploy", x: 680, y: 315 },
  ];
  const edges: TEdge[] = [
    { from: "users", to: "waf", label: "HTTPS", status: waf.length ? wafStatus : "not_configured" },
    { from: "waf", to: "edge", label: encrypted === false ? "HTTP (ไม่เข้ารหัส)" : encrypted ? "HTTPS" : "—", status: encrypted === false ? "degraded" : waf.length ? wafStatus : "not_configured" },
    { from: "users", to: "edge", label: "HTTPS ตรง (IP)", status: edge("public", "nginx")?.status ?? "unknown" },
    { from: "edge", to: active, label: "reverse proxy", status: edge("nginx", "primary")?.status ?? "unknown" },
    { from: active, to: other, label: connected ? `DB streaming · ${rep?.detail.match(/lag [^·]+/)?.[0] ?? ""}` : rep ? "DB ไม่ได้เชื่อมต่อ" : "DB streaming", status: rep?.status ?? "unknown", flowing: streaming, bend: -40 },
    { from: active, to: other, label: "Storage sync", status: c("storage_sync")?.status ?? "unknown", bend: 40 },
    { from: active, to: "backup", label: "backup รายวัน", status: c("backup")?.status ?? "unknown" },
    { from: "backup", to: other, label: "สำเนา + ตรวจ SHA", status: c("offhost_backup")?.status ?? "unknown" },
    { from: "release", to: active, label: "release ที่อนุมัติ", status: edge("ci", "primary")?.status ?? c("deployment")?.status ?? "unknown" },
  ];
  return { nodes, edges, encrypted, vip };
}

function Topology({ data, domains, view }: { data: Overview; domains?: Domains; view: Prefs["view"] }) {
  const { navigate } = useInfraCtx();
  const [sel, setSel] = useState<string | null>(null);
  const { nodes, edges, encrypted, vip } = buildTopology(data, domains);
  const at = (id: string) => nodes.find((n) => n.id === id)!;
  const node = nodes.find((n) => n.id === sel);
  const W = 200, H = 62;
  return (
    <Card title="แผนผังโครงสร้างระบบ" icon={<Network className="w-4 h-4" />} accent
      action={<span className={cn("text-xs hidden sm:inline", s.muted)}>คลิกกล่องเพื่อดูความสัมพันธ์ · ดับเบิลคลิกเพื่อเปิดหน้า</span>}>
      <div className="overflow-x-auto -mx-1 px-1">
        <svg viewBox="0 30 1120 330" className={cn("w-full min-w-[720px]", view === "compact" ? "max-h-[240px]" : "max-h-[360px]")} role="group" aria-label="แผนผังระบบ">
          <defs>
            <marker id="ic-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--ic-border-strong)" /></marker>
          </defs>
          {edges.map((e, i) => {
            const a = at(e.from), b = at(e.to);
            const dx = b.x - a.x, dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len, uy = dy / len;
            // Start and end on the box border, not its centre.
            const tA = Math.min(W / 2 / Math.max(Math.abs(ux), 1e-6), H / 2 / Math.max(Math.abs(uy), 1e-6));
            const sx = a.x + ux * tA, sy = a.y + uy * tA, ex = b.x - ux * tA, ey = b.y - uy * tA;
            const bend = e.bend ?? 0;
            const mx = (sx + ex) / 2 - uy * bend, my = (sy + ey) / 2 + ux * bend;
            const d = `M${sx},${sy} Q${mx},${my} ${ex},${ey}`;
            const color = TONE[statusKey(e.status)] ?? "var(--ic-stale)";
            const lx = (sx + 2 * mx + ex) / 4, ly = (sy + 2 * my + ey) / 4;
            const touches = !sel || sel === e.from || sel === e.to;
            return (
              <g key={i} opacity={touches ? 1 : 0.3} className={s.topoEdgeG}>
                <path d={d} className={s.topoEdge} stroke={color} strokeDasharray={statusKey(e.status) === "healthy" ? undefined : "4 5"} markerEnd="url(#ic-arrow)" />
                {e.flowing && <path d={d} className={cn(s.topoEdge, s.flow)} stroke={color} strokeWidth={3} opacity={0.9} />}
                {view !== "compact" && e.label !== "—" && (
                  <g transform={`translate(${lx},${ly})`}>
                    <rect x={-(e.label.length * 3.1 + 8)} y={-9} width={e.label.length * 6.2 + 16} height={18} rx={9} className={s.topoChip} />
                    <text className={s.topoEdgeLabel} textAnchor="middle" y={3.5}>{e.label}</text>
                  </g>
                )}
              </g>
            );
          })}
          {nodes.map((n) => {
            const color = TONE[statusKey(n.status)] ?? "var(--ic-stale)";
            return (
              <g key={n.id} className={cn(s.topoNode, sel === n.id && s.topoNodeSelected)} tabIndex={0} role="button"
                aria-label={`${n.label}: ${STATUS_TH[n.status] ?? n.status}. Enter เพื่อเลือก, Shift+Enter เพื่อเปิดหน้า`}
                onClick={() => setSel((cur) => (cur === n.id ? null : n.id))} onDoubleClick={() => navigate(n.page)}
                onKeyDown={(e) => { if (e.key === "Enter" && e.shiftKey) navigate(n.page); else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel(n.id); } }}>
                <rect x={n.x - W / 2} y={n.y - H / 2} width={W} height={H} rx={14} />
                <rect x={n.x - W / 2} y={n.y - H / 2 + 10} width={3.5} height={H - 20} rx={2} fill={color} />
                <circle cx={n.x + W / 2 - 16} cy={n.y - H / 2 + 16} r={4.5} fill={color} className={statusKey(n.status) === "healthy" ? s.topoPulse : undefined} />
                <text className={s.topoLabel} x={n.x - W / 2 + 16} y={n.y - 5}>{n.label}</text>
                {n.role && <text className={s.topoRole} x={n.x - W / 2 + 16 + n.label.length * 9 + 6} y={n.y - 5}>{n.role}</text>}
                <text className={s.topoSub} x={n.x - W / 2 + 16} y={n.y + 15}>{n.sub.length > 32 ? n.sub.slice(0, 31) + "…" : n.sub}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {node && view !== "compact" && (
        <div className={cn("mt-3 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3", s.surface2)}>
          <div className="min-w-0">
            <div className="flex items-center gap-2"><span className="font-semibold">{node.label}</span><StatusPill status={node.status} /></div>
            <div className={cn("text-xs mt-1", s.muted)}>{node.sub}</div>
            <ul className={cn("text-xs mt-2 space-y-0.5", s.text2)}>
              {edges.filter((e) => e.from === node.id || e.to === node.id).map((e, i) => (
                <li key={i}>{e.from === node.id ? "→" : "←"} {at(e.from === node.id ? e.to : e.from).label}: {e.label} ({STATUS_TH[e.status] ?? e.status})</li>
              ))}
            </ul>
          </div>
          <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => navigate(node.page)}>ดูรายละเอียด<ChevronRight className="w-3.5 h-3.5" /></button>
        </div>
      )}
      <div className={cn("text-[11px] mt-2 flex flex-wrap gap-x-4 gap-y-1", s.muted)}>
        <span>เส้นทึบ = ปกติ · เส้นประ = ต้องตรวจสอบ/ยังไม่ได้ตั้งค่า · เส้นเคลื่อนไหว = กำลัง streaming จริง</span>
        {encrypted === false && <span style={{ color: "var(--ic-warn)" }}>ช่วง WAF → Origin ยังเป็น HTTP (ไม่เข้ารหัส)</span>}
        <span>{vip?.status === "blocked" ? "VIP ยังไม่ผ่านการยอมรับ failover — ไม่ใช่ Failover Ready" : "Failover อัตโนมัติ: ดูหน้า HA"}</span>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ resources / activity / quick */

function Resources({ latest, view }: { latest: Overview["latest"]; view: Prefs["view"] }) {
  const ctx = useInfraCtx();
  const h = useInfra<Hist>("history", { range: ctx.prefs.range }, { interval: 60, enabled: view !== "compact" });
  const pts = h.data?.points ?? [];
  const tail = pts.slice(-30);
  const cards: { k: string; label: string; icon: typeof Cpu; v: number | undefined; fmt: (n: number) => string; meter?: boolean }[] = [
    { k: "cpu", label: "CPU", icon: Cpu, v: latest.cpu as number | undefined, fmt: (n) => fmtPct(n), meter: true },
    { k: "mem", label: "RAM", icon: MemoryStick, v: latest.mem as number | undefined, fmt: (n) => fmtPct(n), meter: true },
    { k: "disk", label: "Disk (/)", icon: HardDrive, v: latest.disk as number | undefined, fmt: (n) => fmtPct(n), meter: true },
    { k: "load1", label: "Load (1 นาที)", icon: Activity, v: latest.load1 as number | undefined, fmt: (n) => n.toFixed(2) },
    { k: "rx", label: "รับข้อมูล", icon: ArrowDown, v: latest.rx as number | undefined, fmt: fmtRate },
    { k: "tx", label: "ส่งข้อมูล", icon: ArrowUp, v: latest.tx as number | undefined, fmt: fmtRate },
    { k: "app_ms", label: "เวลาตอบสนองเว็บ", icon: Timer, v: latest.app_ms as number | undefined, fmt: (n) => `${Math.round(n)} ms` },
  ];
  return (
    <Card title={`ทรัพยากร ${SERVER_NAME.a}`} icon={<Server className="w-4 h-4" />} accent
      action={view !== "compact" ? <Seg label="ช่วงเวลา" value={ctx.prefs.range} options={RANGES} onChange={(v) => ctx.setPrefs({ range: v })} /> : undefined}>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.k} className={cn("rounded-xl p-3", s.surface2)}>
              <div className={cn("text-xs flex items-center gap-1.5", s.muted)}><Icon className="w-3.5 h-3.5" />{c.label}</div>
              <div className={cn(s.metricSmall, "mt-1")}><AnimatedNumber value={c.v ?? null} format={c.fmt} /></div>
              {c.meter ? <div className="mt-2"><Meter value={c.v} /></div> : view !== "compact" ? <Sparkline values={tail.map((p) => p[c.k] as number | undefined)} /> : null}
            </div>
          );
        })}
      </div>
      {view === "detailed" && (
        <div className="grid gap-4 lg:grid-cols-2 mt-4">
          <div>
            <div className={cn("text-xs mb-1", s.muted)}>CPU / RAM / Disk (%)</div>
            <TimeChart points={pts} yMax={100} intervalSeconds={h.data?.intervalSeconds ?? 60} series={[
              { key: "cpu", label: "CPU", color: "var(--ic-chart-1)", format: (n) => `${n.toFixed(0)}%` },
              { key: "mem", label: "RAM", color: "var(--ic-chart-2)", format: (n) => `${n.toFixed(0)}%` },
              { key: "disk", label: "Disk", color: "var(--ic-chart-3)", format: (n) => `${n.toFixed(0)}%` },
            ]} />
          </div>
          <div>
            <div className={cn("text-xs mb-1", s.muted)}>เครือข่าย (รับ / ส่ง)</div>
            <TimeChart points={pts} intervalSeconds={h.data?.intervalSeconds ?? 60} series={[
              { key: "rx", label: "รับ", color: "var(--ic-chart-2)", format: (n) => fmtRate(n) },
              { key: "tx", label: "ส่ง", color: "var(--ic-chart-4)", format: (n) => fmtRate(n) },
            ]} />
          </div>
        </div>
      )}
      <div className={cn("text-[11px] mt-3 flex flex-wrap gap-x-4 gap-y-1", s.muted)}>
        <span>ตัวอย่างจริงทุก 1 นาที (48 ชม.) และค่าเฉลี่ย 15 นาที (30 วัน){view !== "detailed" ? " · กราฟเต็มอยู่ในมุมมอง “ละเอียด” และหน้าประสิทธิภาพ" : ""}</span>
        {view !== "compact" && <span>เริ่มเก็บ: {fmtDateTime(h.data?.collectingSince)}</span>}
        {latest.t && <span>ตัวอย่างล่าสุด: {fmtDateTime(latest.t as number)}</span>}
      </div>
    </Card>
  );
}

function Quick() {
  const { navigate } = useInfraCtx();
  const items: { id: SectionId; label: string; icon: typeof Server }[] = [
    { id: "servers", label: "รายละเอียดเซิร์ฟเวอร์", icon: Server }, { id: "deploy", label: "ประวัติการเผยแพร่", icon: GitBranch },
    { id: "backup", label: "สถานะ backup", icon: HardDriveDownload }, { id: "domains", label: "โดเมนและ HTTPS", icon: Globe },
    { id: "incidents", label: "เหตุการณ์ที่เปิดอยู่", icon: Bell }, { id: "docs", label: "คู่มือผู้ดูแล", icon: BookOpen },
  ];
  return (
    <Card title="ทางลัด" icon={<LayoutGrid className="w-4 h-4" />}>
      <div className="grid gap-2 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        {items.map((i) => {
          const Icon = i.icon;
          return (
            <button key={i.id} type="button" onClick={() => navigate(i.id)} className={cn(s.card, s.cardInteractive, "!p-3 flex items-center gap-2.5 !shadow-none")}>
              <span className={s.iconChip}><Icon className="w-4 h-4" /></span>
              <span className="text-sm font-medium">{i.label}</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function Recent({ view }: { view: Prefs["view"] }) {
  const { navigate } = useInfraCtx();
  const a = useInfra<Act>("activity", { since: "24h", page: 1 }, { interval: 60 });
  const items = (a.data?.items ?? []).slice(0, view === "compact" ? 4 : view === "detailed" ? 12 : 8);
  return (
    <Card title="กิจกรรมล่าสุด (24 ชม.)" icon={<Clock3 className="w-4 h-4" />}
      action={<button type="button" className={cn(s.btn, s.btnSm)} onClick={() => navigate("activity")}>ดูทั้งหมด</button>}>
      {a.error && !a.data ? <ErrorBox message={a.error} onRetry={a.refresh} /> : !a.data ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8 w-full" />)}</div> : items.length === 0 ? (
        <Empty title="ไม่มีเหตุการณ์ใน 24 ชั่วโมงที่ผ่านมา" />
      ) : (
        <ol className={s.timeline}>
          {items.map((e, i) => (
            <li key={i} className={s.timelineItem} data-status={e.severity === "error" ? "offline" : e.severity === "warning" ? "degraded" : "healthy"}>
              <div className="min-w-0 flex-1">
                <div className="text-sm truncate"><span className={cn("text-[11px] font-semibold mr-1.5", s.muted)}>{e.source}</span>{e.title}</div>
                {e.detail && view !== "compact" && <div className={cn("text-xs truncate", s.muted)}>{e.detail}</div>}
              </div>
              <Updated at={e.at} label="" />
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function Customize() {
  const ctx = useInfraCtx();
  const w = ctx.prefs.widgets;
  const move = (i: number, d: number) => {
    const n = [...w];
    const j = i + d;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j], n[i]];
    ctx.setPrefs({ widgets: n });
  };
  return (
    <div className="space-y-5">
      <div>
        <div className="text-sm font-semibold mb-2">รูปแบบการแสดงผล</div>
        <Seg label="รูปแบบการแสดงผล" value={ctx.prefs.view} options={VIEWS} onChange={(v) => ctx.setPrefs({ view: v })} />
      </div>
      <div>
        <div className="text-sm font-semibold mb-2">การ์ดบนหน้าภาพรวม</div>
        <ul className="space-y-2">
          {w.map((x, i) => (
            <li key={x.id} className={cn("flex items-center gap-2 rounded-xl px-3 py-2", s.surface2)}>
              <span className={cn("flex-1 text-sm", !x.visible && s.muted)}>{WIDGET_TH[x.id] ?? x.id}</span>
              <button type="button" className={cn(s.btn, s.btnSm, s.iconBtn)} aria-label={`เลื่อนขึ้น: ${WIDGET_TH[x.id]}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-3.5 h-3.5" /></button>
              <button type="button" className={cn(s.btn, s.btnSm, s.iconBtn)} aria-label={`เลื่อนลง: ${WIDGET_TH[x.id]}`} disabled={i === w.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-3.5 h-3.5" /></button>
              <button type="button" className={cn(s.btn, s.btnSm, "w-[4.6rem]")} aria-pressed={x.visible} onClick={() => ctx.setPrefs({ widgets: w.map((y) => (y.id === x.id ? { ...y, visible: !y.visible } : y)) })}>
                {x.visible ? <><Eye className="w-3.5 h-3.5" />แสดง</> : <><EyeOff className="w-3.5 h-3.5" />ซ่อน</>}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="text-sm font-semibold mb-2">ความหนาแน่นการแสดงผล</div>
        <Seg label="ความหนาแน่น" value={ctx.prefs.density} onChange={(v) => ctx.setPrefs({ density: v })}
          options={[{ value: "comfortable", label: "สบายตา" }, { value: "compact", label: "กระชับ" }]} />
      </div>
      <button type="button" className={s.btn} onClick={() => { ctx.setPrefs({ widgets: DEFAULT_WIDGETS.map((id) => ({ id, visible: true })), density: "comfortable", view: "standard" }); ctx.toast("คืนค่าหน้าภาพรวมเริ่มต้นแล้ว", "ok"); }}>
        <RotateCcw className="w-4 h-4" />คืนค่าเริ่มต้น
      </button>
      <p className={cn("text-xs leading-relaxed", s.muted)}>เก็บในเบราว์เซอร์นี้เท่านั้น (ไม่เกี่ยวกับสิทธิ์หรือความปลอดภัย) · การ์ดที่มีปัญหาจะถูกย้ายขึ้นก่อนเสมอ · การแจ้งเตือนสำคัญแสดงด้านบนแม้ซ่อนหมวดนั้นไว้</p>
    </div>
  );
}
