"use client";
import { useState } from "react";
import {
  Activity, ArrowDown, ArrowUp, Cpu, Eye, EyeOff, GitBranch, Globe, HardDrive, HardDriveDownload, LayoutGrid, MemoryStick,
  Network, Server, SlidersHorizontal, Timer, BookOpen, Bell,
} from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { STATUS_TH, fmtDateTime, fmtPct, fmtRate, statusKey } from "../client";
import { DEFAULT_WIDGETS, useInfra, useInfraCtx, type Prefs, type SectionId } from "../context";
import {
  AnimatedNumber, Card, Drawer, Empty, ErrorBox, LoadingCards, Meter, Seg, Sparkline, StatusPill, TimeChart, Updated,
} from "../ui";

type Comp = { key: string; label: string; status: string; detail: string; source: string; observedAt: string | null; ageSeconds: number | null };
type Node = { id: string; label: string; sub: string; status: string; page: string };
type Edge = { from: string; to: string; label: string; status: string };
type Overview = {
  components: Comp[];
  topology: { nodes: Node[]; edges: Edge[] };
  latest: Record<string, number | boolean | undefined> & { t?: number };
  telemetryAt: string;
};
type Hist = { points: ({ t: number } & Record<string, number | boolean | undefined>)[]; collectingSince: string | null; intervalSeconds: number; lastSampleAt: string | null };
type Act = { items: { at: string; source: string; severity: string; title: string; detail: string }[] };

const COMP_PAGE: Record<string, SectionId> = {
  website: "servers", primary: "servers", secondary: "ha", postgres: "database", supabase: "database", replication: "database",
  storage_sync: "database", backup: "backup", offhost_backup: "backup", deployment: "deploy", certificate: "domains", incidents: "incidents",
};
const WIDGET_TH: Record<string, string> = { health: "สุขภาพระบบ", topology: "แผนผังโครงสร้าง", resources: "ทรัพยากรเครื่องหลัก", quick: "ทางลัด", activity: "กิจกรรมล่าสุด" };
const RANGES: { value: Prefs["range"]; label: string }[] = [
  { value: "1h", label: "1 ชม." }, { value: "6h", label: "6 ชม." }, { value: "24h", label: "24 ชม." }, { value: "7d", label: "7 วัน" }, { value: "30d", label: "30 วัน" },
];

export default function Overview() {
  const ctx = useInfraCtx();
  const ov = useInfra<Overview>("overview");
  const [custom, setCustom] = useState(false);
  if (ov.error && !ov.data) return <ErrorBox message={ov.error} onRetry={ov.refresh} />;
  if (!ov.data) return <LoadingCards n={8} />;
  const widgets = ctx.prefs.widgets.filter((w) => w.visible).map((w) => w.id);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm"><StatusPill status="healthy" label="ข้อมูลสด" live /><Updated at={ov.at} /><span className={cn("text-xs", s.muted)}>· telemetry <Updated at={ov.data.telemetryAt} label="" /></span></div>
        <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => setCustom(true)}><SlidersHorizontal className="w-3.5 h-3.5" />ปรับแต่งหน้าจอ</button>
      </div>
      {widgets.map((w) => {
        if (w === "health") return <HealthGrid key={w} comps={ov.data!.components} />;
        if (w === "topology") return <Topology key={w} topo={ov.data!.topology} />;
        if (w === "resources") return <Resources key={w} latest={ov.data!.latest} />;
        if (w === "quick") return <Quick key={w} />;
        if (w === "activity") return <Recent key={w} />;
        return null;
      })}
      {widgets.length === 0 && <Empty title="ซ่อนทุก widget อยู่">กด “ปรับแต่งหน้าจอ” เพื่อแสดง widget อีกครั้ง</Empty>}
      <Drawer open={custom} title="ปรับแต่งหน้าภาพรวม" onClose={() => setCustom(false)}><Customize /></Drawer>
    </div>
  );
}

function HealthGrid({ comps }: { comps: Comp[] }) {
  const { navigate } = useInfraCtx();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {comps.map((c) => (
        <button key={c.key} type="button" className={cn(s.card, s.cardInteractive, "!p-4")} onClick={() => navigate(COMP_PAGE[c.key] ?? "overview")}
          aria-label={`${c.label}: ${STATUS_TH[c.status] ?? c.status}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold truncate">{c.label}</span>
            <StatusPill status={c.status} live={c.status === "healthy"} />
          </div>
          <div className={cn("text-xs mt-2 line-clamp-2 min-h-[2.2em]", s.text2)}>{c.detail || "—"}</div>
          <div className={cn("text-[11px] mt-2 flex items-center justify-between gap-2", s.muted)}>
            <span className="truncate" title={c.source}>{c.source}</span>
            {c.observedAt && <Updated at={c.observedAt} label="" />}
          </div>
        </button>
      ))}
    </div>
  );
}

const POS: Record<string, [number, number]> = {
  github: [95, 70], ci: [95, 230], public: [345, 70], nginx: [345, 230], primary: [610, 150], vip: [610, 320], secondary: [875, 70], backup: [875, 250],
};
const EDGE_COLOR: Record<string, string> = { healthy: "var(--ic-ok)", degraded: "var(--ic-warn)", offline: "var(--ic-bad)", blocked: "var(--ic-block)", awaiting_authorization: "var(--ic-info)" };

function Topology({ topo }: { topo: Overview["topology"] }) {
  const { navigate } = useInfraCtx();
  const [sel, setSel] = useState<string | null>("primary");
  const node = topo.nodes.find((n) => n.id === sel);
  const W = 170, H = 62;
  const pairCount: Record<string, number> = {};
  return (
    <Card title="แผนผังโครงสร้างพื้นฐาน (สถานะจริง)" icon={<Network className="w-4 h-4" />} accent
      action={<span className={cn("text-xs", s.muted)}>คลิกที่กล่องเพื่อดูรายละเอียด</span>}>
      <div className="overflow-x-auto">
        <svg viewBox="0 0 1000 380" className="w-full min-w-[640px]" role="group" aria-label="แผนผังระบบ">
          {topo.edges.map((e, i) => {
            const a = POS[e.from], b = POS[e.to];
            if (!a || !b) return null;
            const k = [e.from, e.to].sort().join("-");
            const n = (pairCount[k] = (pairCount[k] ?? 0) + 1) - 1;
            const off = n * 26 - (topo.edges.filter((x) => [x.from, x.to].sort().join("-") === k).length - 1) * 13;
            const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 + off;
            const d = `M${a[0]},${a[1] + off / 3} Q${mx},${my} ${b[0]},${b[1] + off / 3}`;
            const color = EDGE_COLOR[e.status] ?? "var(--ic-stale)";
            return (
              <g key={i}>
                <path d={d} className={cn(s.topoEdge, e.status === "healthy" && s.flow)} stroke={color} strokeDasharray={e.status === "blocked" ? "4 6" : e.status === "healthy" ? undefined : "2 4"} opacity={0.85} />
                <text className={s.topoEdgeLabel} x={mx} y={my - 6} textAnchor="middle">{e.label.length > 42 ? e.label.slice(0, 40) + "…" : e.label}</text>
              </g>
            );
          })}
          {topo.nodes.map((n) => {
            const p = POS[n.id];
            if (!p) return null;
            const color = EDGE_COLOR[statusKey(n.status)] ?? "var(--ic-stale)";
            return (
              <g key={n.id} className={cn(s.topoNode, sel === n.id && s.topoNodeSelected)} tabIndex={0} role="button" aria-label={`${n.label} ${STATUS_TH[n.status] ?? ""}`}
                onClick={() => setSel(n.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSel(n.id); }}>
                <rect x={p[0] - W / 2} y={p[1] - H / 2} width={W} height={H} rx={14} strokeDasharray={n.id === "vip" ? "5 5" : undefined} />
                <circle cx={p[0] - W / 2 + 16} cy={p[1] - 8} r={5} fill={color} />
                <text className={s.topoLabel} x={p[0] - W / 2 + 28} y={p[1] - 4}>{n.label}</text>
                <text className={s.topoSub} x={p[0] - W / 2 + 16} y={p[1] + 16}>{n.sub.length > 30 ? n.sub.slice(0, 29) + "…" : n.sub}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {node && (
        <div className={cn("mt-3 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3", s.surface2)}>
          <div className="min-w-0">
            <div className="flex items-center gap-2"><span className="font-semibold">{node.label}</span><StatusPill status={node.status} /></div>
            <div className={cn("text-xs mt-1", s.muted)}>{node.sub}</div>
            <ul className={cn("text-xs mt-2 space-y-0.5", s.text2)}>
              {topo.edges.filter((e) => e.from === node.id || e.to === node.id).map((e, i) => (
                <li key={i}>• {e.from === node.id ? "→" : "←"} {topo.nodes.find((x) => x.id === (e.from === node.id ? e.to : e.from))?.label}: {e.label} ({STATUS_TH[e.status] ?? e.status})</li>
              ))}
            </ul>
          </div>
          <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => navigate(node.page as SectionId)}>ดูรายละเอียด</button>
        </div>
      )}
      <p className={cn("text-[11px] mt-2", s.muted)}>เส้นทึบเคลื่อนไหว = ทำงานปกติ · เส้นประม่วง = ติดเงื่อนไข/ยังไม่ผ่านการยอมรับ · VIP เป็นแผนงาน ยังไม่ใช่ failover อัตโนมัติ</p>
    </Card>
  );
}

function Resources({ latest }: { latest: Overview["latest"] }) {
  const ctx = useInfraCtx();
  const h = useInfra<Hist>("history", { range: ctx.prefs.range }, { interval: 60 });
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
    <Card title="ทรัพยากรเครื่องหลัก (PRIMARY)" icon={<Server className="w-4 h-4" />} accent
      action={<Seg label="ช่วงเวลา" value={ctx.prefs.range} options={RANGES} onChange={(v) => ctx.setPrefs({ range: v })} />}>
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.k} className={cn("rounded-xl p-3", s.surface2)}>
              <div className={cn("text-xs flex items-center gap-1.5", s.muted)}><Icon className="w-3.5 h-3.5" />{c.label}</div>
              <div className={cn(s.metricSmall, "mt-1")}><AnimatedNumber value={c.v ?? null} format={c.fmt} /></div>
              {c.meter ? <div className="mt-2"><Meter value={c.v} /></div> : <Sparkline values={tail.map((p) => p[c.k] as number | undefined)} />}
            </div>
          );
        })}
      </div>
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
      <div className={cn("text-[11px] mt-3 flex flex-wrap gap-x-4 gap-y-1", s.muted)}>
        <span>เก็บตัวอย่างจริงทุก 1 นาที (ย้อนหลัง 48 ชม.) และค่าเฉลี่ยทุก 15 นาที (30 วัน)</span>
        <span>เริ่มเก็บ: {fmtDateTime(h.data?.collectingSince)}</span>
        {h.data?.collectingSince && pts.length < 10 && <span>ข้อมูลยังสะสมไม่มาก — กราฟจะยาวขึ้นตามเวลาจริง</span>}
        {latest.t && <span>ตัวอย่างล่าสุด: {fmtDateTime(latest.t as number)} · uptime ดูที่หน้าเซิร์ฟเวอร์</span>}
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
              <span className="w-8 h-8 rounded-lg grid place-items-center shrink-0" style={{ background: "var(--ic-accent-soft)", color: "var(--ic-accent-2)" }}><Icon className="w-4 h-4" /></span>
              <span className="text-sm font-medium">{i.label}</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function Recent() {
  const { navigate } = useInfraCtx();
  const a = useInfra<Act>("activity", { since: "24h", page: 1 }, { interval: 60 });
  const items = (a.data?.items ?? []).slice(0, 8);
  return (
    <Card title="กิจกรรมล่าสุด (24 ชม.)" icon={<Activity className="w-4 h-4" />}
      action={<button type="button" className={cn(s.btn, s.btnSm)} onClick={() => navigate("activity")}>ดูทั้งหมด</button>}>
      {a.error && !a.data ? <ErrorBox message={a.error} onRetry={a.refresh} /> : !a.data ? <LoadingCards n={2} /> : items.length === 0 ? (
        <Empty title="ไม่มีเหตุการณ์ใน 24 ชั่วโมงที่ผ่านมา" />
      ) : (
        <ul className="divide-y" style={{ borderColor: "var(--ic-border)" }}>
          {items.map((e, i) => (
            <li key={i} className="py-2.5 flex items-start gap-3 border-t first:border-t-0" style={{ borderColor: "var(--ic-border)" }}>
              <StatusPill status={e.severity === "error" ? "offline" : e.severity === "warning" ? "degraded" : "healthy"} label={e.source} />
              <div className="min-w-0 flex-1">
                <div className="text-sm truncate">{e.title}</div>
                {e.detail && <div className={cn("text-xs truncate", s.muted)}>{e.detail}</div>}
              </div>
              <Updated at={e.at} label="" />
            </li>
          ))}
        </ul>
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
        <div className="text-sm font-semibold mb-2">widget บนหน้าภาพรวม</div>
        <ul className="space-y-2">
          {w.map((x, i) => (
            <li key={x.id} className={cn("flex items-center gap-2 rounded-xl px-3 py-2", s.surface2)}>
              <span className="flex-1 text-sm">{WIDGET_TH[x.id] ?? x.id}</span>
              <button type="button" className={cn(s.btn, s.btnSm, s.iconBtn)} aria-label="เลื่อนขึ้น" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-3.5 h-3.5" /></button>
              <button type="button" className={cn(s.btn, s.btnSm, s.iconBtn)} aria-label="เลื่อนลง" disabled={i === w.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-3.5 h-3.5" /></button>
              <button type="button" className={cn(s.btn, s.btnSm)} aria-pressed={x.visible} onClick={() => ctx.setPrefs({ widgets: w.map((y) => (y.id === x.id ? { ...y, visible: !y.visible } : y)) })}>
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
      <button type="button" className={s.btn} onClick={() => ctx.setPrefs({ widgets: DEFAULT_WIDGETS.map((id) => ({ id, visible: true })), density: "comfortable" })}>คืนค่าเริ่มต้น</button>
      <p className={cn("text-xs", s.muted)}>การตั้งค่านี้เก็บในเบราว์เซอร์นี้เท่านั้น ไม่กระทบผู้ใช้อื่นหรือหน้าหลังบ้านเดิม</p>
    </div>
  );
}
