"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { Card, Notice, StatusPill } from "@/frontend/infrastructure/ui";
import type { JobSettings } from "@/lib/integrations/jobsPolicy";
import { api, useRead, useStudio, when } from "./data";
import { Field, Loaded, NotInstalled, Table } from "./parts";

type Kind = { id: JobSettings["scheduled"][number]; label: string; destructive: boolean };
type Jobs = {
  available: boolean; settings: JobSettings; schedulerConfigured: boolean; kinds: Kind[];
  items: { id: string; kind: string; status: string; attempts: number; max_attempts: number; run_after: string; result: unknown; last_error: string | null; created_at: string }[];
};
const STATUS = { queued: ["unknown", "รอคิว"], running: ["degraded", "กำลังทำ"], done: ["healthy", "สำเร็จ"], dead: ["offline", "ล้มเหลวถาวร"], cancelled: ["unknown", "ยกเลิก"] } as const;

export function JobQueue() {
  const read = useRead<Jobs>("jobs");
  const { confirm } = useStudio();
  return (
    <Loaded read={read}>{(d) => {
      if (!d.available) return <NotInstalled what="คิวงานระบบ (round52) " />;
      const label = (k: string) => d.kinds.find((x) => x.id === k)?.label ?? k;
      return (
        <>
          <Card title="คิวงานระบบ" action={<button type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "job.run", fresh: true, title: "รันงานที่ถึงกำหนด", description: "รันงานที่รออยู่ครั้งละไม่เกิน 5 งาน" })}>รันงานที่รออยู่</button>}>
            <div className="flex flex-wrap gap-2 mb-3">
              {d.kinds.map((k) => <button key={k.id} type="button" className={cn(s.btn, s.btnSm, k.destructive && s.btnDanger)} onClick={() => confirm({ op: "job.enqueue", args: { kind: k.id }, fresh: true, danger: k.destructive, title: `เพิ่มงาน: ${k.label}`, description: k.destructive ? `ลบสถิติที่เก่ากว่า ${d.settings.logRetentionDays} วันอย่างถาวร กู้คืนได้จาก backup เท่านั้น` : "งานจะรอในคิวจนกดรันหรือถึงรอบของตัวตั้งเวลา" })}>{k.label}</button>)}
            </div>
            <Table head={["งาน", "สถานะ", "ครั้งที่", "ผล / สาเหตุ", "เมื่อ", ""]} empty="ยังไม่มีงาน"
              rows={d.items.map((j) => {
                const st = STATUS[j.status as keyof typeof STATUS] ?? STATUS.queued;
                return [label(j.kind), <StatusPill key="s" status={st[0]} label={st[1]} />, `${j.attempts}/${j.max_attempts}`, j.last_error ?? (j.result ? JSON.stringify(j.result) : "—"), when(j.created_at),
                  <div key="a" className="flex justify-end gap-1">
                    {(j.status === "dead" || j.status === "cancelled") && <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "job.update", args: { id: j.id, op: "retry" }, fresh: true, title: "ลองงานนี้ใหม่", description: label(j.kind) })}>ลองใหม่</button>}
                    {j.status === "queued" && <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "job.update", args: { id: j.id, op: "cancel" }, fresh: true, title: "ยกเลิกงาน", description: label(j.kind) })}>ยกเลิก</button>}
                  </div>];
              })} />
          </Card>
          <JobSettingsForm key={JSON.stringify(d.settings)} settings={d.settings} kinds={d.kinds} scheduler={d.schedulerConfigured} />
        </>
      );
    }}</Loaded>
  );
}

function JobSettingsForm({ settings, kinds, scheduler }: { settings: JobSettings; kinds: Kind[]; scheduler: boolean }) {
  const { confirm } = useStudio();
  const [f, setF] = useState({ scheduled: settings.scheduled, days: String(settings.logRetentionDays), attempts: String(settings.maxAttempts) });
  const next: JobSettings = { scheduled: f.scheduled, logRetentionDays: Number(f.days), maxAttempts: Number(f.attempts) };
  const changes = diff(settings, next);
  return (
    <Card title="การตั้งเวลาและการเก็บข้อมูล">
      {!scheduler && <Notice tone="warn">ยังไม่ได้ตั้ง INTEGRATION_JOBS_TOKEN และ timer บนเซิร์ฟเวอร์ งานจะรันเมื่อกดปุ่มเท่านั้น</Notice>}
      <form className="space-y-3 mt-2" onSubmit={(e) => { e.preventDefault(); confirm({ op: "settings.save", args: { key: "jobs", value: next }, fresh: true, title: "บันทึกการตั้งค่างาน", description: changes.join(" · ") }); }}>
        <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="sr-only">งานที่รันวันละครั้ง</legend>
          {kinds.map((k) => <label key={k.id} className="flex items-center gap-2"><input type="checkbox" checked={f.scheduled.includes(k.id)} onChange={(e) => setF((c) => ({ ...c, scheduled: e.target.checked ? [...c.scheduled, k.id] : c.scheduled.filter((x) => x !== k.id) }))} />{k.label} (วันละครั้ง)</label>)}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="เก็บสถิติการเรียก AI (วัน)"><input className={s.input} type="number" min={30} max={3650} value={f.days} onChange={(e) => setF((c) => ({ ...c, days: e.target.value }))} /></Field>
          <Field label="จำนวนครั้งที่ลองต่องาน"><input className={s.input} type="number" min={1} max={10} value={f.attempts} onChange={(e) => setF((c) => ({ ...c, attempts: e.target.value }))} /></Field>
        </div>
        <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={!changes.length}>ดูตัวอย่างและบันทึก</button>
      </form>
    </Card>
  );
}

const show = (v: unknown) => (v === undefined ? "—" : JSON.stringify(v));
/** "field: old → new" for every changed field. */
export function diff(before: object | null, after: object) {
  const a = (before ?? {}) as Record<string, unknown>, b = after as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => show(a[k]) !== show(b[k])).map((k) => `${k}: ${show(a[k])} → ${show(b[k])}`);
}

type Config = {
  available: boolean; current: Record<"ai" | "line" | "jobs", object>;
  history: { id: number; actor_email: string; target: "ai" | "line" | "jobs"; detail: { value?: object; previous?: object | null }; created_at: string }[];
};
const AREA = { ai: "นโยบาย AI", line: "LINE สร้างข่าว", jobs: "คิวงาน" } as const;

export function ConfigHistory() {
  const read = useRead<Config>("config");
  const { confirm, toast } = useStudio();
  return (
    <Loaded read={read}>{(d) => d.available ? (
      <Card title="ประวัติค่าตั้งและการย้อนกลับ">
        <Table head={["เวลา", "ผู้แก้", "ส่วน", "สิ่งที่เปลี่ยน", ""]} empty="ยังไม่มีการแก้ค่าตั้ง"
          rows={d.history.filter((h) => h.detail.value).map((h) => [when(h.created_at), h.actor_email, AREA[h.target] ?? h.target,
            <span key="c" className="text-xs break-all">{diff(h.detail.previous ?? null, h.detail.value!).join(" · ") || "ไม่เปลี่ยน"}</span>,
            h.detail.previous ? <button key="r" type="button" className={cn(s.btn, s.btnSm)} onClick={() => {
              const changes = diff(d.current[h.target], h.detail.previous!);
              if (!changes.length) return toast("ค่าปัจจุบันตรงกับค่านั้นแล้ว");
              confirm({ op: "settings.save", args: { key: h.target, value: h.detail.previous }, fresh: true, danger: true, title: `ย้อนค่า ${AREA[h.target]}`, description: `จะเปลี่ยน ${changes.join(" · ")}` });
            }}>ย้อนไปก่อนหน้านี้</button> : "—"])} />
      </Card>
    ) : <NotInstalled what="ประวัติค่าตั้ง" />}</Loaded>
  );
}
