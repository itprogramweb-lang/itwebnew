"use client";
import { Database, FolderTree, Layers, Workflow } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtBytes, fmtDateTime } from "../client";
import { useInfra, useInfraCtx } from "../context";
import { Card, ErrorBox, KV, LoadingCards, Meter, Notice, PageHeader, Seg, StatusPill, TimeChart, Updated } from "../ui";

type Db = {
  database: { available: boolean; reason?: string; version: string; sizePretty: string; sizeBytes: number; maxConnections: number;
    connections: { state: string; count: number }[]; databases: { name: string; bytes: number }[];
    slots: { name: string; active: boolean; walStatus: string; safeWalBytes: number | null; retainedBytes: number }[];
    replicas: { application: string; state: string; sync: string; replayLagSeconds: number; lagBytes: number }[];
    wal: { files: number; bytes: number; maxSlotWalKeepSize: string }; buckets: { id: string; public: boolean; objects: number; bytes: number }[]; observedAt: string };
  replication: { state: string; replayLagSeconds: number; replayLagBytes: number; slotActive: boolean; slotWalStatus: string } | null;
  standby: { inRecovery: boolean; walReceiver: string; receiveLsn: string; replayLsn: string; secondsSinceLastReplayedTransaction: number; storageObjectsRows: number; timeline: number } | null;
  standbyContainer: { state: string; health: string; restartCount: number } | null;
  haGeneratedAt: string;
  storageConsistency: { result: string; at: string; primaryFiles: number; secondaryFiles: number; missingOrMismatch: number; db: Record<string, number> | null };
  pooler: { status: string; detail: string }; studio: { status: string; detail: string };
};
type Hist = { points: ({ t: number } & Record<string, number | boolean | undefined>)[]; intervalSeconds: number };

export default function DatabaseSection() {
  const ctx = useInfraCtx();
  const d = useInfra<Db>("database");
  const h = useInfra<Hist>("history", { range: ctx.prefs.range }, { interval: 60 });
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={6} />;
  const x = d.data;
  const db = x.database;
  const totalConn = db.available ? db.connections.reduce((a, c) => a + c.count, 0) : 0;
  const slot = db.available ? db.slots[0] : undefined;
  return (
    <div className="space-y-4">
      <PageHeader title="ฐานข้อมูลและพื้นที่จัดเก็บ" subtitle="PostgreSQL (Supabase) บนเครื่องหลัก, standby บนเครื่องสำรอง และไฟล์ใน Storage — อ่านอย่างเดียว"
        actions={<Updated at={db.observedAt} />} />
      {!db.available && <Notice tone="warn">{db.reason}</Notice>}
      {db.available && (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {[
            ["PostgreSQL", db.version, "เวอร์ชัน"],
            ["ขนาดฐานข้อมูลรวม", db.sizePretty, `${db.databases.length} ฐานข้อมูล`],
            ["การเชื่อมต่อ", `${totalConn} / ${db.maxConnections}`, db.connections.map((c) => `${c.state} ${c.count}`).join(" · ")],
            ["WAL", fmtBytes(db.wal.bytes), `${db.wal.files} ไฟล์ · slot เก็บได้สูงสุด ${db.wal.maxSlotWalKeepSize}`],
          ].map(([a, b, c]) => (
            <div key={a} className={s.card}>
              <div className={cn("text-xs", s.muted)}>{a}</div>
              <div className={cn(s.metricSmall, "mt-1")}>{b}</div>
              <div className={cn("text-[11px] mt-1 truncate", s.muted)} title={c}>{c}</div>
              {a === "การเชื่อมต่อ" && <div className="mt-2"><Meter value={(100 * totalConn) / db.maxConnections} warn={70} bad={85} /></div>}
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card id="replication" title="Streaming replication" icon={<Workflow className="w-4 h-4" />} accent
          action={<Seg label="ช่วงเวลา" value={ctx.prefs.range} onChange={(v) => ctx.setPrefs({ range: v })} options={[{ value: "1h", label: "1 ชม." }, { value: "24h", label: "24 ชม." }, { value: "7d", label: "7 วัน" }]} />}>
          <div className="flex items-center gap-2 mb-3">
            <StatusPill status={x.replication?.state === "streaming" ? "healthy" : "degraded"} label={x.replication?.state ?? "ไม่ทราบ"} live />
            <span className={cn("text-xs", s.muted)}>replay lag {x.replication?.replayLagSeconds ?? "—"} วิ · {fmtBytes(x.replication?.replayLagBytes ?? null)}</span>
          </div>
          <TimeChart points={h.data?.points ?? []} height={150} intervalSeconds={h.data?.intervalSeconds} series={[
            { key: "lag_s", label: "Replay lag", color: "var(--ic-chart-1)", format: (n) => `${n.toFixed(1)}s` },
          ]} />
          <div className="mt-3">
            <KV rows={[
              ["Replica", db.available && db.replicas.length ? db.replicas.map((r) => `${r.application} (${r.state}, ${r.sync})`).join(", ") : "ไม่พบ replica ที่เชื่อมต่อ"],
              ["Replication slot", slot ? `${slot.name} · ${slot.active ? "active" : "inactive"} · ${slot.walStatus} · ค้าง ${fmtBytes(slot.retainedBytes)}` : "—"],
              ["Standby", x.standby ? `${x.standby.inRecovery ? "อ่านอย่างเดียว (in recovery)" : "เขียนได้ (ไม่อยู่ใน recovery)"} · WAL receiver ${x.standby.walReceiver} · timeline ${x.standby.timeline}` : "ไม่ทราบ (ไม่มีรายงานจากเครื่องสำรอง)"],
              ["LSN รับ / replay", x.standby ? <span key="l" className={s.mono}>{x.standby.receiveLsn ?? "—"} / {x.standby.replayLsn ?? "—"}</span> : "—"],
              ["Container standby", x.standbyContainer ? `${x.standbyContainer.state} / ${x.standbyContainer.health}` : "—"],
              ["ข้อมูลจาก ha-monitor", <Updated key="h" at={x.haGeneratedAt} label="" />],
            ]} />
          </div>
        </Card>
        <Card id="storage" title="Storage (ไฟล์ของเว็บไซต์)" icon={<FolderTree className="w-4 h-4" />}>
          {db.available && (
            <table className={s.table}>
              <thead><tr><th>Bucket</th><th>สาธารณะ</th><th>จำนวนไฟล์</th><th>ขนาด</th></tr></thead>
              <tbody>{db.buckets.map((b) => <tr key={b.id}><td className={s.mono}>{b.id}</td><td>{b.public ? "ใช่" : "ไม่"}</td><td>{b.objects.toLocaleString("th-TH")}</td><td>{fmtBytes(b.bytes)}</td></tr>)}</tbody>
            </table>
          )}
          <div className="mt-4 text-sm font-semibold flex items-center gap-2">ความสอดคล้องกับเครื่องสำรอง <StatusPill status={x.storageConsistency.result === "success" && !x.storageConsistency.missingOrMismatch ? "healthy" : "degraded"} /></div>
          <div className="mt-2">
            <KV rows={[
              ["ไฟล์บนเครื่องหลัก / สำรอง", `${x.storageConsistency.primaryFiles ?? "—"} / ${x.storageConsistency.secondaryFiles ?? "—"}`],
              ["ไม่ตรง/ขาดหาย", x.storageConsistency.missingOrMismatch ?? "—"],
              ["แถวใน storage.objects", x.storageConsistency.db?.db_rows ?? "—"],
              ["แถวที่ไม่มีไฟล์ (หลัก / สำรอง)", x.storageConsistency.db ? `${x.storageConsistency.db.rows_missing_file_primary ?? "—"} / ${x.storageConsistency.db.rows_missing_file_secondary ?? "—"}` : "—"],
              ["ตรวจล่าสุด", fmtDateTime(x.storageConsistency.at)],
            ]} />
          </div>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="ขนาดแต่ละฐานข้อมูล" icon={<Database className="w-4 h-4" />}>
          {db.available && <ul className="space-y-2">{db.databases.map((x2) => (
            <li key={x2.name}><div className="flex justify-between text-sm"><span className={s.mono}>{x2.name}</span><span>{fmtBytes(x2.bytes)}</span></div>
              <div className="mt-1"><Meter value={(100 * x2.bytes) / db.sizeBytes} warn={101} bad={101} /></div></li>))}</ul>}
        </Card>
        <Card title="Connection pooler" icon={<Layers className="w-4 h-4" />}>
          <StatusPill status="not_configured" />
          <p className={cn("text-sm mt-2", s.text2)}>{x.pooler.detail}</p>
        </Card>
        <Card id="supabase" title="Supabase Studio">
          <StatusPill status="healthy" label="เฉพาะ loopback" />
          <p className={cn("text-sm mt-2", s.text2)}>{x.studio.detail}</p>
          <p className={cn("text-[11px] mt-2", s.muted)}>ศูนย์ควบคุมนี้ไม่มีการรัน SQL อิสระ — ข้อมูลบนหน้านี้มาจาก query อ่านอย่างเดียวที่กำหนดไว้ล่วงหน้าใน broker</p>
        </Card>
      </div>
    </div>
  );
}
