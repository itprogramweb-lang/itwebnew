"use client";
import { useState } from "react";
import { CalendarClock, ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { useInfra, useInfraCtx } from "../context";
import { Card, ErrorBox, LoadingCards, Notice, StatusPill, Updated } from "../ui";

type Window = { start: number; end: number; note: string; by?: string };
type Data = {
  checklist: { key: string; title: string; state: "ok" | "attention" | "unknown"; detail: string }[];
  window: Window | null; active: boolean;
  history: { at: number; by?: string; action: string; window?: Window }[];
};
const STATE = { ok: ["healthy", "พร้อม"], attention: ["degraded", "ต้องดูแล"], unknown: ["unknown", "ตรวจไม่ได้"] } as const;
const when = (t: number) => new Date(t * 1000).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" });

export default function Maintenance() {
  const ctx = useInfraCtx();
  const { data, error, at, refresh } = useInfra<Data>("maintenance", undefined, { interval: 60 });
  const [start, setStart] = useState("");
  const [hours, setHours] = useState(1);
  const [note, setNote] = useState("");
  if (!data) return error ? <ErrorBox message={`อ่านข้อมูลบำรุงรักษาไม่ได้: ${error} (ต้องใช้ broker รุ่น 1.1 ขึ้นไป)`} onRetry={refresh} /> : <LoadingCards />;

  const schedule = (e: React.FormEvent) => {
    e.preventDefault();
    const from = Math.floor(new Date(start).getTime() / 1000);
    if (!Number.isFinite(from)) return;
    ctx.runAction({
      op: "maintenance.window", fresh: true, args: { start: from, end: from + hours * 3600, note: note.trim() },
      title: "กำหนดช่วงบำรุงรักษา", description: `${when(from)} นาน ${hours} ชั่วโมง`,
      impact: ["ระงับการแจ้งเตือนเหตุใหม่และการแก้ไขอัตโนมัติในช่วงนี้", "ไม่หยุดบริการใด ๆ และไม่รีบูตให้"],
      onDone: () => refresh(),
    });
  };

  return (
    <div className="space-y-4">
      {data.active && <Notice tone="warn" title="อยู่ในช่วงบำรุงรักษา">การแจ้งเตือนเหตุใหม่และการแก้ไขอัตโนมัติถูกพักไว้</Notice>}
      <Card title="รายการตรวจความพร้อม" icon={<ListChecks className="w-4 h-4" />} action={<Updated at={at} />}>
        <ul className="space-y-2">
          {data.checklist.map((c) => (
            <li key={c.key} className={cn("rounded-xl p-3 text-sm flex flex-wrap items-center justify-between gap-2", s.surface2)}>
              <div><div className="font-medium">{c.title}</div><div className={cn("text-xs", s.muted)}>{c.detail}</div></div>
              <StatusPill status={STATE[c.state][0]} label={STATE[c.state][1]} />
            </li>
          ))}
        </ul>
      </Card>
      <Card title="ช่วงบำรุงรักษา" icon={<CalendarClock className="w-4 h-4" />}>
        {data.window ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm mb-3">
            <span>{when(data.window.start)} – {when(data.window.end)} · {data.window.note || "ไม่มีหมายเหตุ"}</span>
            <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({ op: "maintenance.window", fresh: true, args: { clear: true }, title: "ยกเลิกช่วงบำรุงรักษา", description: "การแจ้งเตือนจะกลับมาทำงานตามปกติ", onDone: () => refresh() })}>ยกเลิก</button>
          </div>
        ) : <p className={cn("text-sm mb-3", s.muted)}>ยังไม่ได้กำหนด</p>}
        <form className="grid gap-2 sm:grid-cols-[1fr_8rem_1fr_auto]" onSubmit={schedule}>
          <input type="datetime-local" required className={s.input} value={start} onChange={(e) => setStart(e.target.value)} aria-label="เวลาเริ่ม" />
          <select className={s.input} value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label="ระยะเวลา">{[1, 2, 4, 8].map((h) => <option key={h} value={h}>{h} ชั่วโมง</option>)}</select>
          <input className={s.input} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="หมายเหตุ" aria-label="หมายเหตุ" />
          <button type="submit" className={cn(s.btn, s.btnPrimary)}>กำหนด</button>
        </form>
        {data.history.length > 0 && (
          <ul className={cn("mt-3 text-xs space-y-1", s.muted)}>
            {[...data.history].reverse().slice(0, 10).map((h, i) => <li key={`${h.at}-${i}`}>{when(h.at)} · {h.action === "cleared" ? "ยกเลิก" : `กำหนด ${h.window ? when(h.window.start) : ""}`} · {h.by ?? "—"}</li>)}
          </ul>
        )}
      </Card>
    </div>
  );
}
