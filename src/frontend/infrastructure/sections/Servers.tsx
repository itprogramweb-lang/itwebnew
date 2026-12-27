"use client";
import { useMemo, useState } from "react";
import { Boxes, Cog, FileText, Server, ServerCog } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtBytes, fmtDateTime, fmtDuration, fmtPct } from "../client";
import { useInfra, useInfraCtx } from "../context";
import { SERVER_NAME, serverState, yesNo, type ServerRoles } from "@/lib/infra/serverRoles";
import {
  Card, CopyButton, Copyable, Drawer, Empty, ErrorBox, KV, LoadingCards, Meter, Notice, PageHeader, SearchInput, Seg, StatusPill, TimeChart, Updated,
} from "../ui";

type Disk = { mount: string; fs: string; totalBytes: number; freeBytes: number; usedPercent: number };
type Svc = { id: string; unit: string; label: string; category: string; status: string; activeState: string; subState: string; result: string; restarts: number | null; since: string | null; memoryBytes: number | null; oneshot: boolean };
type Ctr = { name: string; image: string; state: string; health: string | null; restartCount: number | null; startedAt: string; finishedAt: string | null; exitCode: number | null; project: string; role: string; failingStreak: number | null; lastHealthFailure: string | null; stats: { cpu: string; mem: string; memPct: string } | null };
type Servers = {
  primary: { hostname: string; os: string; kernel: string; arch: string; cpuModel: string; cpuCores: number; memTotalBytes: number; memAvailableBytes: number; swapTotalBytes: number; swapFreeBytes: number; uptimeSeconds: number; bootTime: string; load: number[]; disks: Disk[]; addresses: { interface: string; cidr: string }[]; role: string; observedAt: string };
  secondary: { hostname: string; role: string; observedAt: string; ageSeconds: number; state: string; memTotalBytes: number | null; memAvailableBytes: number | null; disk: { freeBytes: number; usedPercent: number } | null; keepalived: string; nginx: string; vipHeldHere: boolean | null; standbyContainer: { state: string; health: string; restartCount: number } | null; database: { inRecovery: boolean; walReceiver: string; timeline: number; secondsSinceLastReplayedTransaction: number } | null; problems: string[]; notCollected: string[]; notCollectedReason: string };
  servers?: ServerRoles;
  services: Svc[];
  containers: { available: boolean; items: Ctr[]; observedAt?: string };
};
type Hist = { points: ({ t: number } & Record<string, number | boolean | undefined>)[]; intervalSeconds: number };
type Logs = { unit: string; label: string; items: { at: string; priority: number; ident: string; message: string }[]; bounded: number };

type Tab = "primary" | "secondary" | "docker" | "services" | "logs";

export default function Servers() {
  const d = useInfra<Servers>("servers");
  const [tab, setTab] = useState<Tab>("primary");
  const [logUnit, setLogUnit] = useState("website");
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={6} />;
  return (
    <div>
      <PageHeader title="เซิร์ฟเวอร์และบริการ" subtitle="ข้อมูลเครื่องจริง, Docker container, บริการ systemd และ log ที่ผ่านการซ่อนข้อมูลลับ"
        actions={<><Updated at={d.at} /><Seg label="มุมมอง" value={tab} onChange={setTab} options={[
          { value: "primary", label: SERVER_NAME.a }, { value: "secondary", label: SERVER_NAME.b }, { value: "docker", label: "Docker" },
          { value: "services", label: "บริการ" }, { value: "logs", label: "Log" }]} /></>} />
      {tab === "primary" && <Primary p={d.data.primary} />}
      {tab === "secondary" && <Secondary x={d.data.secondary} reachable={serverState(d.data.servers, "b").reachable} />}
      {tab === "docker" && <Docker c={d.data.containers} />}
      {tab === "services" && <Services list={d.data.services} onLogs={(id) => { setLogUnit(id); setTab("logs"); }} />}
      {tab === "logs" && <LogViewer services={d.data.services} unit={logUnit} setUnit={setLogUnit} />}
    </div>
  );
}

function Primary({ p }: { p: Servers["primary"] }) {
  const ctx = useInfraCtx();
  const h = useInfra<Hist>("history", { range: ctx.prefs.range }, { interval: 60 });
  const memUsed = p.memTotalBytes - p.memAvailableBytes;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card title="ข้อมูลเครื่อง" icon={<Server className="w-4 h-4" />} accent className="xl:col-span-1">
        <KV rows={[
          ["Hostname", <Copyable key="h" value={p.hostname} />],
          ["บทบาท", p.role],
          ["IP address", <div key="ip" className="space-y-0.5">{p.addresses.map((a) => <div key={a.cidr}><Copyable value={a.cidr.split("/")[0]} /> <span className={cn("text-xs", s.muted)}>{a.interface}</span></div>)}</div>],
          ["ระบบปฏิบัติการ", p.os],
          ["Kernel", <span key="k" className={s.mono}>{p.kernel} ({p.arch})</span>],
          ["CPU", `${p.cpuModel} · ${p.cpuCores} cores`],
          ["RAM", `${fmtBytes(memUsed)} / ${fmtBytes(p.memTotalBytes)}`],
          ["Swap", p.swapTotalBytes ? `${fmtBytes(p.swapTotalBytes - p.swapFreeBytes)} / ${fmtBytes(p.swapTotalBytes)}` : "ไม่มี swap"],
          ["Uptime", fmtDuration(p.uptimeSeconds)],
          ["Boot time", fmtDateTime(p.bootTime)],
          ["Load average", p.load.join(" · ")],
        ]} />
      </Card>
      <div className="xl:col-span-2 space-y-4">
        <Card title="พื้นที่ดิสก์" icon={<ServerCog className="w-4 h-4" />}>
          <div className="space-y-3">
            {p.disks.map((dk) => (
              <div key={dk.mount}>
                <div className="flex justify-between text-sm"><span className={s.mono}>{dk.mount} <span className={s.muted}>({dk.fs})</span></span><span>{fmtPct(dk.usedPercent)} · ว่าง {fmtBytes(dk.freeBytes)} / {fmtBytes(dk.totalBytes)}</span></div>
                <div className="mt-1.5"><Meter value={dk.usedPercent} warn={75} bad={85} /></div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="CPU และหน่วยความจำย้อนหลัง" action={<Seg label="ช่วงเวลา" value={ctx.prefs.range} onChange={(v) => ctx.setPrefs({ range: v })}
          options={[{ value: "1h", label: "1 ชม." }, { value: "24h", label: "24 ชม." }, { value: "7d", label: "7 วัน" }, { value: "30d", label: "30 วัน" }]} />}>
          <TimeChart points={h.data?.points ?? []} yMax={100} intervalSeconds={h.data?.intervalSeconds} series={[
            { key: "cpu", label: "CPU", color: "var(--ic-chart-1)", format: (n) => `${n.toFixed(0)}%` },
            { key: "mem", label: "RAM", color: "var(--ic-chart-2)", format: (n) => `${n.toFixed(0)}%` },
            { key: "swap", label: "Swap", color: "var(--ic-chart-4)", format: (n) => `${n.toFixed(0)}%` },
          ]} />
          <TimeChart points={h.data?.points ?? []} height={140} intervalSeconds={h.data?.intervalSeconds} series={[
            { key: "load1", label: "Load (1 นาที)", color: "var(--ic-chart-3)", format: (n) => n.toFixed(2) },
          ]} />
        </Card>
      </div>
    </div>
  );
}

function Secondary({ x, reachable }: { x: Servers["secondary"]; reachable: boolean }) {
  const ctx = useInfraCtx();
  const h = useInfra<Hist>("history", { range: ctx.prefs.range }, { interval: 60 });
  const mem = x.memTotalBytes && x.memAvailableBytes !== null ? 100 * (1 - (x.memAvailableBytes ?? 0) / x.memTotalBytes) : null;
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card title={SERVER_NAME.b} icon={<Server className="w-4 h-4" />} accent>
        <KV rows={[
          ["Hostname", <Copyable key="h" value={x.hostname} />],
          ["บทบาท", x.role],
          ["สถานะ", <StatusPill key="s" status={!reachable ? "offline" : x.state === "healthy" ? "healthy" : "degraded"} label={reachable ? undefined : "ติดต่อไม่ได้"} live={reachable} />],
          ["ข้อมูลล่าสุด", <Updated key="u" at={x.observedAt} label="" />],
          ["Standby DB", x.database ? `${x.database.inRecovery ? "in recovery (อ่านอย่างเดียว)" : "เขียนได้ (ไม่อยู่ใน recovery)"} · WAL ${x.database.walReceiver} · timeline ${x.database.timeline}` : "ไม่ทราบ"],
          ["Container standby", x.standbyContainer ? `${x.standbyContainer.state} / ${x.standbyContainer.health} · restart ${x.standbyContainer.restartCount}` : "—"],
          ["RAM", mem !== null ? `${fmtPct(mem)} (ว่าง ${fmtBytes(x.memAvailableBytes)})` : "—"],
          ["Disk", x.disk ? `${fmtPct(x.disk.usedPercent)} · ว่าง ${fmtBytes(x.disk.freeBytes)}` : "—"],
          ["Keepalived / Nginx", `${x.keepalived ?? "ไม่ทราบ"} / ${x.nginx ?? "ไม่ทราบ"}`],
          ["ถือ VIP อยู่", yesNo(x.vipHeldHere)],
          ["ปัญหาที่พบ", !reachable ? "ติดต่อเครื่องไม่ได้" : x.problems?.length ? x.problems.join(", ") : "ไม่มี"],
        ]} />
      </Card>
      <div className="xl:col-span-2 space-y-4">
        <Notice tone="info" title="ข้อมูลที่ไม่ได้เก็บจากเครื่องสำรอง">
          {x.notCollected.join(", ")} — {x.notCollectedReason}
        </Notice>
        <Card title="RAM / Disk ของ Server B และ replication lag (ย้อนหลังจริง)">
          <TimeChart points={h.data?.points ?? []} yMax={100} intervalSeconds={h.data?.intervalSeconds} series={[
            { key: "s_mem", label: "RAM", color: "var(--ic-chart-2)", format: (n) => `${n.toFixed(0)}%` },
            { key: "s_disk", label: "Disk", color: "var(--ic-chart-3)", format: (n) => `${n.toFixed(0)}%` },
          ]} />
          <TimeChart points={h.data?.points ?? []} height={130} intervalSeconds={h.data?.intervalSeconds} series={[
            { key: "lag_s", label: "Replication lag", color: "var(--ic-chart-1)", format: (n) => `${n.toFixed(1)}s` },
          ]} />
        </Card>
      </div>
    </div>
  );
}

function Docker({ c }: { c: Servers["containers"] }) {
  const [q, setQ] = useState("");
  const [role, setRole] = useState("all");
  const [sel, setSel] = useState<Ctr | null>(null);
  const roles = useMemo(() => ["all", ...Array.from(new Set(c.items.map((x) => x.role)))], [c.items]);
  const rows = c.items.filter((x) => (role === "all" || x.role === role) && (x.name + x.image).toLowerCase().includes(q.toLowerCase()));
  if (!c.available) return <Empty title="อ่านข้อมูล Docker ไม่ได้">broker เรียก docker ไม่สำเร็จ</Empty>;
  return (
    <Card title={`Docker containers (${c.items.length})`} icon={<Boxes className="w-4 h-4" />} action={<Updated at={c.observedAt} />}>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1"><SearchInput value={q} onChange={setQ} placeholder="ค้นหาชื่อ container หรือ image" /></div>
        <select className={cn(s.input, "sm:w-56")} value={role} onChange={(e) => setRole(e.target.value)} aria-label="กรองตามบทบาท">
          {roles.map((r) => <option key={r} value={r}>{r === "all" ? "ทุกบทบาท" : r}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto -mx-1">
        <table className={s.table}>
          <thead><tr><th>ชื่อ</th><th>บทบาท</th><th>สถานะ</th><th>Health</th><th>Restart</th><th>CPU / RAM</th><th>เริ่มเมื่อ</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.name} className={s.rowClickable} onClick={() => setSel(x)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setSel(x); }}>
                <td><span className={s.mono}>{x.name}</span></td>
                <td>{x.role}</td>
                <td><StatusPill status={x.state === "running" ? "healthy" : x.state === "exited" ? (x.role.startsWith("staging") ? "unknown" : "offline") : "degraded"} label={x.state} /></td>
                <td>{x.health ? <StatusPill status={x.health === "healthy" ? "healthy" : "degraded"} label={x.health} /> : <span className={s.muted}>—</span>}</td>
                <td>{x.restartCount ?? "—"}</td>
                <td className="whitespace-nowrap">{x.stats ? `${x.stats.cpu} · ${x.stats.mem.split(" / ")[0]}` : "—"}</td>
                <td className="whitespace-nowrap"><Updated at={x.startedAt} label="" /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty title="ไม่พบ container ที่ตรงเงื่อนไข" />}
      </div>
      <p className={cn("text-[11px] mt-2", s.muted)}>staging (แยกขาด) หยุดทำงานเมื่อไม่ได้ใช้ ถือว่าปกติ · ข้อมูล environment ของ container ไม่ถูกส่งมาที่เว็บ</p>
      <Drawer open={!!sel} title={sel?.name ?? ""} onClose={() => setSel(null)}>
        {sel && <KV rows={[
          ["Image", <Copyable key="i" value={sel.image} />], ["Project", sel.project || "—"], ["บทบาท", sel.role], ["สถานะ", sel.state],
          ["Health", sel.health ?? "ไม่มี healthcheck"], ["Failing streak", sel.failingStreak ?? "—"], ["Health ล้มเหลวล่าสุด", fmtDateTime(sel.lastHealthFailure)],
          ["Restart count", sel.restartCount ?? "—"], ["เริ่มเมื่อ", fmtDateTime(sel.startedAt)], ["หยุดเมื่อ", fmtDateTime(sel.finishedAt)],
          ["Exit code ล่าสุด", sel.exitCode ?? "—"], ["CPU", sel.stats?.cpu ?? "—"], ["RAM", sel.stats ? `${sel.stats.mem} (${sel.stats.memPct})` : "—"],
        ]} />}
      </Drawer>
    </Card>
  );
}

const CAT_TH: Record<string, string> = { web: "เว็บ", database: "ฐานข้อมูล", platform: "แพลตฟอร์ม", ha: "HA", backup: "Backup", monitoring: "มอนิเตอร์", deploy: "Deploy", https: "HTTPS", security: "ความปลอดภัย", management: "จัดการระบบ", legacy: "ระบบเดิม" };

function Services({ list, onLogs }: { list: Svc[]; onLogs: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const rows = list.filter((x) => (cat === "all" || x.category === cat) && (x.label + x.unit).toLowerCase().includes(q.toLowerCase()));
  return (
    <Card title={`บริการ systemd ที่เกี่ยวข้อง (${list.length})`} icon={<Cog className="w-4 h-4" />}>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1"><SearchInput value={q} onChange={setQ} placeholder="ค้นหาบริการ" /></div>
        <select className={cn(s.input, "sm:w-48")} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="กรองตามหมวด">
          <option value="all">ทุกหมวด</option>
          {Object.entries(CAT_TH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto -mx-1">
        <table className={s.table}>
          <thead><tr><th>บริการ</th><th>หมวด</th><th>สถานะ</th><th>Restart</th><th>หน่วยความจำ</th><th>ตั้งแต่</th><th /></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id}>
                <td><div className="font-medium">{x.label}</div><div className="flex items-center"><span className={cn(s.mono, s.muted)}>{x.unit}</span><CopyButton value={x.unit} /></div></td>
                <td>{CAT_TH[x.category] ?? x.category}</td>
                <td><StatusPill status={x.status} label={x.oneshot ? "รอรอบถัดไป (สำเร็จ)" : `${x.activeState}/${x.subState}`} /></td>
                <td>{x.restarts ?? "—"}</td>
                <td>{fmtBytes(x.memoryBytes)}</td>
                <td className="whitespace-nowrap"><Updated at={x.since} label="" /></td>
                <td><button type="button" className={cn(s.btn, s.btnSm)} onClick={() => onLogs(x.id)}><FileText className="w-3.5 h-3.5" />Log</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={cn("text-[11px] mt-2", s.muted)}>หน้านี้ดูสถานะได้อย่างเดียว — การ restart/stop บริการทำผ่านผู้ดูแลระบบหรือ Cockpit (SSH tunnel) ตามขั้นตอนที่ได้รับอนุมัติ</p>
    </Card>
  );
}

function LogViewer({ services, unit, setUnit }: { services: Svc[]; unit: string; setUnit: (u: string) => void }) {
  const [lines, setLines] = useState(200);
  const [since, setSince] = useState<"15m" | "1h" | "6h" | "24h" | "7d">("6h");
  const [prio, setPrio] = useState<"all" | "warning" | "error">("all");
  const [q, setQ] = useState("");
  const l = useInfra<Logs>("logs", { unit, lines, since, priority: prio }, { interval: null });
  const items = (l.data?.items ?? []).filter((x) => !q || x.message.toLowerCase().includes(q.toLowerCase()));
  const text = items.map((x) => `${x.at} ${x.ident}: ${x.message}`).join("\n");
  return (
    <Card title="Log ที่ผ่านการซ่อนข้อมูลลับ" icon={<FileText className="w-4 h-4" />} action={<div className="flex items-center gap-1"><Updated at={l.at} /><CopyButton value={text} label="log ทั้งหมด" /></div>}>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 mb-3">
        <select className={cn(s.input, "lg:col-span-2")} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="บริการ">
          {services.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
        <select className={s.input} value={since} onChange={(e) => setSince(e.target.value as typeof since)} aria-label="ช่วงเวลา">
          <option value="15m">15 นาที</option><option value="1h">1 ชั่วโมง</option><option value="6h">6 ชั่วโมง</option><option value="24h">24 ชั่วโมง</option><option value="7d">7 วัน</option>
        </select>
        <select className={s.input} value={prio} onChange={(e) => setPrio(e.target.value as typeof prio)} aria-label="ระดับ">
          <option value="all">ทุกระดับ</option><option value="warning">warning ขึ้นไป</option><option value="error">error ขึ้นไป</option>
        </select>
        <select className={s.input} value={lines} onChange={(e) => setLines(Number(e.target.value))} aria-label="จำนวนบรรทัด">
          <option value={100}>100 บรรทัด</option><option value={200}>200 บรรทัด</option><option value={500}>500 บรรทัด</option>
        </select>
      </div>
      <div className="mb-3"><SearchInput value={q} onChange={setQ} placeholder="กรองข้อความใน log ที่โหลดมา" /></div>
      {l.error ? <ErrorBox message={l.error} onRetry={l.refresh} /> : !l.data ? <div className={cn(s.skeleton, "h-64")} /> : items.length === 0 ? (
        <Empty title="ไม่มี log ในช่วงเวลานี้" />
      ) : (
        <pre className={cn(s.logBox, "p-3 max-h-[60vh] overflow-auto whitespace-pre-wrap break-words")} aria-label="log">
          {items.map((x, i) => (
            <div key={i} style={{ color: x.priority <= 3 ? "#fca5a5" : x.priority === 4 ? "#fcd34d" : undefined }}>
              <span style={{ color: "#7c8aa5" }}>{fmtDateTime(x.at)} </span>{x.ident && <span style={{ color: "#93c5fd" }}>{x.ident}: </span>}{x.message}
            </div>
          ))}
        </pre>
      )}
      <p className={cn("text-[11px] mt-2", s.muted)}>แสดงสูงสุด {l.data?.bounded ?? lines} บรรทัดล่าสุด · token, รหัสผ่าน, JWT และอีเมลถูกซ่อนที่ฝั่งเซิร์ฟเวอร์ก่อนส่งมา · ไม่มีการเข้าถึง journalctl แบบอิสระ</p>
    </Card>
  );
}
