"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { useInfra } from "../context";
import { Card, ErrorBox, LoadingCards, Seg, TimeChart, Updated } from "../ui";

type Range = "1h" | "24h" | "7d" | "30d";
type Point = { t: number } & Record<string, number | boolean | null | undefined>;
type Hist = { points: Point[]; intervalSeconds: number; collectingSince: string | null };
type Proc = { name: string; cpu: number; rss: number; count: number };
type Capacity = { perDay: number; days: number; limit: number; basedOnDays: number } | null;
type Perf = { processes: { byCpu: Proc[]; byMemory: Proc[] }; containers: { name: string; cpu: string; memory: string }[]; capacity: { disk: Capacity; inode: Capacity }; note: string };

const mb = (n: number) => `${Math.round(n / 1048576)} MB`;
const pct = (v: number) => `${v}%`;
// Short labels: the chart's axis gutter is narrow; the unit is in the card title.
const bytes = (v: number) => (v >= 1048576 ? `${(v / 1048576).toFixed(1)}M` : `${Math.round(v / 1024)}K`);
const CHARTS: { title: string; yMax?: number; format: (v: number) => string; series: [string, string, string][] }[] = [
  { title: "CPU / RAM / Swap (%)", yMax: 100, format: pct, series: [["cpu", "CPU", "var(--ic-accent)"], ["mem", "RAM", "#3b82f6"], ["swap", "Swap", "#a855f7"]] },
  { title: "ดิสก์และ inode (%)", yMax: 100, format: pct, series: [["disk", "ดิสก์", "var(--ic-accent)"], ["inode", "inode", "#3b82f6"]] },
  { title: "Disk I/O (ไบต์/วินาที)", format: bytes, series: [["dr", "อ่าน", "var(--ic-accent)"], ["dw", "เขียน", "#3b82f6"]] },
  { title: "เครือข่าย (ไบต์/วินาที)", format: bytes, series: [["rx", "รับ", "var(--ic-accent)"], ["tx", "ส่ง", "#3b82f6"]] },
  { title: "ข้อผิดพลาดของเครือข่าย (ครั้ง/ตัวอย่าง)", format: (v) => String(Math.round(v * 10) / 10), series: [["neterr", "error + drop", "#ef4444"]] },
  { title: "เวลาตอบสนองของเว็บ (ms)", format: (v) => String(Math.round(v)), series: [["app_ms", "ms", "var(--ic-accent)"]] },
];

export default function Performance() {
  const [range, setRange] = useState<Range>("24h");
  const hist = useInfra<Hist>("history", { range }, { interval: 60 });
  const perf = useInfra<Perf>("performance", undefined, { interval: 90 });
  if (!hist.data) return hist.error ? <ErrorBox message={hist.error} onRetry={hist.refresh} /> : <LoadingCards />;
  const points = hist.data.points;
  const capacity = (label: string, c: Capacity | undefined) => c
    ? `${label}: โตวันละ ${c.perDay}% ถึงเกณฑ์ ${c.limit}% ใน ~${c.days} วัน (จากข้อมูล ${c.basedOnDays} วัน)`
    : `${label}: ยังประมาณไม่ได้ (ข้อมูลไม่ถึง 3 วัน หรือไม่โตอย่างมีนัย)`;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Seg<Range> label="ช่วงเวลา" value={range} onChange={setRange} options={[{ value: "1h", label: "1 ชม." }, { value: "24h", label: "24 ชม." }, { value: "7d", label: "7 วัน" }, { value: "30d", label: "30 วัน" }]} />
        <span className={cn("text-xs", s.muted)}>เก็บตั้งแต่ <Updated at={hist.data.collectingSince} label="" /></span>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {CHARTS.map((c) => {
          const has = points.some((p) => c.series.some(([key]) => typeof p[key] === "number"));
          return (
            <Card key={c.title} title={c.title}>
              {has ? <TimeChart points={points as never} yMax={c.yMax} intervalSeconds={hist.data!.intervalSeconds} series={c.series.map(([key, label, color]) => ({ key, label, color, format: c.format }))} />
                : <p className={cn("text-sm", s.muted)}>ยังไม่มีข้อมูลชุดนี้</p>}
            </Card>
          );
        })}
      </div>
      <Card title="แนวโน้มความจุ">
        <ul className="text-sm space-y-1"><li>{capacity("ดิสก์", perf.data?.capacity.disk)}</li><li>{capacity("inode", perf.data?.capacity.inode)}</li></ul>
      </Card>
      {perf.error && !perf.data ? <p className={cn("text-sm", s.muted)}>อ่านโปรเซสไม่ได้: {perf.error}</p> : perf.data && (
        <div className="grid gap-4 xl:grid-cols-3">
          {([["ใช้ CPU มากสุด", perf.data.processes.byCpu], ["ใช้ RAM มากสุด", perf.data.processes.byMemory]] as const).map(([title, rows]) => (
            <Card key={title} title={title}>
              <table className={s.table}><thead><tr><th>โปรแกรม</th><th>CPU %</th><th>RAM</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.name}><td className={s.mono}>{r.name}{r.count > 1 ? ` ×${r.count}` : ""}</td><td>{r.cpu}</td><td>{mb(r.rss)}</td></tr>)}</tbody></table>
            </Card>
          ))}
          <Card title="Container">
            <table className={s.table}><thead><tr><th>ชื่อ</th><th>CPU</th><th>RAM</th></tr></thead>
              <tbody>{perf.data.containers.map((c) => <tr key={c.name}><td className={cn(s.mono, "break-all")}>{c.name}</td><td>{c.cpu}</td><td>{c.memory}</td></tr>)}</tbody></table>
          </Card>
          <p className={cn("text-xs xl:col-span-3", s.muted)}>{perf.data.note}</p>
        </div>
      )}
    </div>
  );
}
