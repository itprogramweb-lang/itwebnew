"use client";
// Live Deployment Monitor. Everything shown comes from the broker's `deployment` / `deploy.logs` read ops (controller
// state, systemd timers, journal, replica sync). Nothing here is simulated and nothing can approve or force a release.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ban, CheckCircle2, ChevronDown, CircleDashed, CircleHelp, Copy, Download, ExternalLink, Loader2, Maximize2, Minimize2, Pause, Play, RotateCcw, SkipForward, Timer, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { previousProduction, type ReleaseHistory } from "@/lib/infra/deployHistory";
import s from "../infra.module.css";
import { fmtDateTime, shortSha } from "../client";
import { useInfra } from "../context";
import { Card, Copyable, Empty, KV, Notice, SearchInput, StatusPill, Updated } from "../ui";

export type PipelineStage = { key: string; label: string; state: string; detail: string; startedAt: string | null; finishedAt: string | null };
export type Diagnosis = {
  step: string | null; category: string; labelTh: string; detail: { category: string; labelTh: string } | null; reason: string;
  excerpt: string | null; nextSteps: string[]; at?: string; commit?: string; productionStillOn?: string | null; rollback?: string;
  evidence?: Record<string, boolean>; backoff?: { retryAfter?: string; attempts?: number };
};
export type TimerRow = { timer: string; label: string; enabled: boolean; active: boolean; next: string | null; last: string | null; lastResult: string | null; running: boolean };
export type MonitorData = {
  now: string; running: boolean; enabled: boolean; stages: PipelineStage[]; diagnosis: Diagnosis | null; timers: TimerRow[];
  current: { startedAt: string | null; finishedAt: string | null; seconds: number | null } | null;
  pullRequest: number | null; commitMessage: string | null; repository: string;
  workflow: { runId?: number; number?: number; event?: string; approvals?: { state: string; user: string }[] };
  comparison: { candidate: string | null; production: string | null; previousProduction: string | null; state: string; primaryBuildId: string | null;
    secondary: { status: string | null; buildIdMatches: boolean | null; at: string | null }; compareUrl: string | null; releaseMismatch: boolean };
  lastSuccess: { at?: string; commit?: string } | null; lastFailure: { at?: string; result?: string; commit?: string } | null;
  status: { result?: string; checkedAt?: string; deployed_release?: string | null };
  history?: ReleaseHistory[];
};

export const STATE_TH: Record<string, string> = {
  success: "ผ่าน", failed: "ล้มเหลว", running: "กำลังทำงาน", pending: "รอ", blocked: "ถูกบล็อก", skipped: "ข้าม", unknown: "ไม่ทราบ", rolled_back: "ย้อนกลับแล้ว",
};
const COMPARISON_TH: Record<string, string> = {
  up_to_date: "production ตรงกับ candidate", awaiting_approval: "รอเจ้าของอนุมัติ", deployment_failed: "deploy ไม่สำเร็จ (production ยังเป็นเวอร์ชันเดิม)",
  deploy_running: "กำลัง deploy", new_release_available: "มี release ใหม่",
};

export function StageIcon({ state }: { state: string }) {
  const p = { className: "w-5 h-5 shrink-0", "aria-hidden": true } as const;
  if (state === "success") return <CheckCircle2 {...p} style={{ color: "var(--ic-ok)" }} />;
  if (state === "failed") return <XCircle {...p} style={{ color: "var(--ic-bad)" }} />;
  if (state === "blocked") return <Ban {...p} style={{ color: "var(--ic-block)" }} />;
  if (state === "running") return <Loader2 className="w-5 h-5 shrink-0 animate-spin" aria-hidden style={{ color: "var(--ic-accent)" }} />;
  if (state === "skipped") return <SkipForward {...p} className={cn(p.className, s.muted)} />;
  if (state === "rolled_back") return <RotateCcw {...p} style={{ color: "var(--ic-warn)" }} />;
  if (state === "unknown") return <CircleHelp {...p} className={cn(p.className, s.muted)} />;
  return <CircleDashed {...p} className={cn(p.className, s.muted)} />;
}

/** Seconds until an ISO time, from a local clock that ticks every second. Null when there is no real time to count to. */
export function secondsUntil(iso: string | null, nowMs: number): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.round((t - nowMs) / 1000) : null;
}
export function fmtCountdown(sec: number | null): string {
  if (sec === null) return "—";
  if (sec <= 0) return "ถึงเวลาแล้ว (รอรอบถัดไปเริ่มทำงาน)";
  const m = Math.floor(sec / 60), r = sec % 60;
  return m >= 60 ? `${Math.floor(m / 60)} ชม. ${m % 60} นาที` : m ? `${m} นาที ${String(r).padStart(2, "0")} วินาที` : `${r} วินาที`;
}
export function fmtDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return "—";
  const m = Math.floor(sec / 60);
  return m ? `${m} นาที ${Math.round(sec % 60)} วินาที` : `${Math.round(sec)} วินาที`;
}

function useNow(ms = 1000) {
  const [n, setN] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) setN(Date.now()); }, ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return n;
}

export function CommitLink({ sha, repo }: { sha?: string | null; repo: string }) {
  if (!sha) return <span className={s.muted}>—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Copyable value={sha} display={shortSha(sha)} />
      <a href={`https://github.com/${repo}/commit/${sha}`} target="_blank" rel="noopener noreferrer" aria-label={`เปิด commit ${shortSha(sha)} บน GitHub`} className={s.muted}><ExternalLink className="w-3.5 h-3.5" /></a>
    </span>
  );
}

/** A closed-by-default block. Children mount only while open, so a closed log viewer does not poll. */
export function Section({ title, note, defaultOpen = false, children, testid }: { title: string; note?: ReactNode; defaultOpen?: boolean; children: ReactNode; testid?: string }) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? defaultOpen;
  return (
    <section className={cn(s.card, "!p-0 overflow-hidden")} data-testid={testid} data-section data-open={open}>
      <button type="button" className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open} onClick={() => setChoice(!open)}>
        <span className="text-sm font-semibold">{title}</span>
        <span className="flex items-center gap-2 min-w-0">
          {note && <span className={cn("text-xs truncate", s.muted)}>{note}</span>}
          <ChevronDown className={cn("w-4 h-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  );
}

const RESULT_TH = (result?: string) => {
  const r = String(result ?? "");
  if (r === "up_to_date" || r === "complete") return "สำเร็จ";
  if (r.startsWith("rejected")) return "ล้มเหลว";
  if (r.startsWith("waiting")) return "รออนุมัติ";
  return r || "ไม่ทราบ";
};

function currentStep(x: MonitorData) {
  const at = x.stages.findIndex((st) => st.state === "running");
  const index = at >= 0 ? at : x.stages.findIndex((st) => st.state === "failed" || st.state === "blocked");
  if (index < 0) return x.comparison.state === "up_to_date" ? "เสร็จครบทุกขั้น" : "ไม่มีขั้นที่กำลังทำงาน";
  const st = x.stages[index];
  return `ขั้นที่ ${index + 1}/${x.stages.length} ${st.label} · ${STATE_TH[st.state] ?? st.state}`;
}

function Overview({ x, stale, health, at }: { x: MonitorData; stale: boolean; health: string | null; at?: number }) {
  const c = x.comparison;
  const tone = c.state === "up_to_date" ? "healthy" : c.state === "deployment_failed" ? "offline" : c.state === "awaiting_approval" ? "awaiting_authorization" : "degraded";
  return (
    <Card title="ภาพรวม" icon={<Timer className="w-4 h-4" />} accent>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <StatusPill status={health ?? "unknown"} label={health === "healthy" ? "เว็บไซต์จริงปกติ" : health ? "เว็บไซต์จริงมีปัญหา" : "ไม่ทราบสุขภาพเว็บไซต์"} />
        <StatusPill status={tone} label={COMPARISON_TH[c.state] ?? c.state} live={x.running} />
        {x.running && <StatusPill status="degraded" label="กำลัง deploy" live />}
        {!x.enabled && <StatusPill status="blocked" label="auto-deploy ปิด (kill switch)" />}
        {stale && <StatusPill status="unknown" label="ข้อมูลเก่า — เชื่อมต่อไม่ได้" />}
      </div>
      {c.state === "awaiting_approval" && (
        <div className="mb-4"><Notice tone="block" title="รอการอนุมัติจากเจ้าของ">release ของ commit {shortSha(c.candidate)} ผ่าน CI แล้ว แต่ต้องให้เจ้าของกด “Review deployments → Approve” ใน GitHub Actions (environment candidate-release) — ระบบไม่อนุมัติแทนเจ้าของ</Notice></div>
      )}
      <KV rows={[
        ["Release บน production", <CommitLink key="p" sha={c.production} repo={x.repository} />],
        ["Candidate ล่าสุด", <CommitLink key="c" sha={c.candidate} repo={x.repository} />],
        ["ขั้นตอนปัจจุบัน", currentStep(x)],
        ["เวลาที่ใช้รอบนี้", x.current ? `${fmtDuration(x.current.seconds)}${x.current.finishedAt ? "" : " (กำลังดำเนินการ)"}` : "—"],
        ["ผลการ deploy ล่าสุด", RESULT_TH(x.status.result)],
        ["PRIMARY", <span key="pr" className={s.mono}>{x.status.deployed_release ? x.status.deployed_release.slice(0, 20) + "…" : c.primaryBuildId ?? "ไม่ทราบ"}</span>],
        ["SECONDARY", c.secondary.status ? `${c.secondary.buildIdMatches === false ? "build ไม่ตรง PRIMARY" : c.secondary.status === "ok" ? "ตรงกับ PRIMARY" : c.secondary.status}${c.secondary.at ? " · " + fmtDateTime(c.secondary.at) : ""}` : "ไม่ทราบ"],
        ["อัปเดตล่าสุด", <Updated key="u" at={at} label="" />],
      ]} />
    </Card>
  );
}

function Details({ x, nowMs }: { x: MonitorData; nowMs: number }) {
  const c = x.comparison;
  const approved = x.workflow.approvals?.find((a) => a.state === "approved");
  // recomputed here: an older broker picked the oldest history entry instead of the newest
  const previous = x.history?.length ? previousProduction(x.history, c.production) : c.previousProduction;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        <KV rows={[
          ["ก่อนหน้า", <CommitLink key="pp" sha={previous} repo={x.repository} />],
          ["Pull Request", x.pullRequest ? <a key="pr" className="underline" target="_blank" rel="noopener noreferrer" href={`https://github.com/${x.repository}/pull/${x.pullRequest}`}>#{x.pullRequest}</a> : "—"],
          ["Workflow run", x.workflow.runId ? <a key="w" className="underline" target="_blank" rel="noopener noreferrer" href={`https://github.com/${x.repository}/actions/runs/${x.workflow.runId}`}>#{x.workflow.number ?? x.workflow.runId}</a> : "—"],
          ["ผู้อนุมัติ", approved ? approved.user : "—"],
          ["Build ID", c.primaryBuildId ?? "—"],
        ]} />
        {c.compareUrl && <p className="mt-3 text-sm"><a className="underline inline-flex items-center gap-1" href={c.compareUrl} target="_blank" rel="noopener noreferrer">ดูความต่างบน GitHub <ExternalLink className="w-3.5 h-3.5" /></a></p>}
        {x.commitMessage && <p className={cn("mt-2 text-xs", s.muted)}>{x.commitMessage}</p>}
      </div>
      <Timers timers={x.timers} nowMs={nowMs} />
    </div>
  );
}

function Pipeline({ stages, running }: { stages: PipelineStage[]; running: boolean }) {
  return (
    <>
      <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="ขั้นตอนการเผยแพร่">
        {stages.map((st, i) => (
          <li key={st.key} className={cn("rounded-xl p-3 flex items-start gap-2.5", s.surface2)} data-state={st.state}>
            <StageIcon state={st.state} />
            <div className="min-w-0">
              <div className={cn("text-[11px]", s.muted)}>ขั้นที่ {i + 1}</div>
              <div className="text-sm font-semibold">{st.label}</div>
              <div className={cn("text-xs", s.muted)}>
                <span className="font-semibold">{STATE_TH[st.state] ?? st.state}</span>
                {st.detail ? ` · ${st.detail}` : ""}
              </div>
              {st.state === "running" && running && (
                <div className={s.indeterminate} role="progressbar" aria-label={`${st.label} กำลังทำงาน (ไม่ทราบเปอร์เซ็นต์)`} />
              )}
            </div>
          </li>
        ))}
      </ol>
      <p className={cn("text-[11px] mt-3", s.muted)}>สถานะมาจากหลักฐานของ controller จริง · ขั้นที่ controller ไม่เผยรายละเอียดระหว่างทำงานจะแสดง “กำลังทำงาน” โดยไม่แสดงเปอร์เซ็นต์ปลอม</p>
    </>
  );
}

function DiagnosisCard({ d }: { d: Diagnosis }) {
  return (
    <Card title="การวินิจฉัยความล้มเหลว">
      <Notice tone={d.category === "approval_required" ? "block" : "bad"} title={d.labelTh}>
        {d.detail ? `${d.detail.labelTh} — ` : ""}ขั้นที่ล้ม: <strong>{d.step ?? "ไม่ทราบ"}</strong> · เหตุผลจาก controller: <span className={s.mono}>{d.reason}</span>
      </Notice>
      <div className="mt-3 space-y-2 text-sm">
        {d.backoff && <p>Controller หยุดลองซ้ำชั่วคราว (ล้มแล้ว {d.backoff.attempts ?? 1} ครั้ง) · ลองใหม่ได้หลัง {fmtDateTime(d.backoff.retryAfter)} — commit ใหม่หรือการอนุมัติใหม่จะถูกทดสอบทันที</p>}
        {d.productionStillOn && <p>Production ยังใช้ commit <span className={s.mono}>{shortSha(d.productionStillOn)}</span> · {d.rollback}</p>}
        <div><div className="font-semibold">แนวทางต่อไป</div><ul className="list-disc ml-5">{d.nextSteps.map((n) => <li key={n}>{n}</li>)}</ul></div>
        {d.excerpt && <details><summary className="cursor-pointer font-semibold">ข้อความผิดพลาด (ปกปิด secret แล้ว)</summary><pre className={cn("mt-2 p-3 rounded-xl whitespace-pre-wrap break-words text-xs", s.surface2, s.mono)}>{d.excerpt}</pre></details>}
        <p className={cn("text-[11px]", s.muted)}>วินิจฉัยจากหลักฐานจริงของ controller เท่านั้น (ไม่ใช้ AI) · ถ้าไม่ตรงกับรูปแบบที่รู้จักจะแสดง “ไม่ทราบ” {d.at ? `· ${fmtDateTime(d.at)}` : ""}</p>
      </div>
    </Card>
  );
}

function Timers({ timers, nowMs }: { timers: TimerRow[]; nowMs: number }) {
  return (
    <div>
      <h3 className="text-sm font-semibold mb-2">ตัวตั้งเวลา (systemd)</h3>
      {timers.length === 0 ? <Empty title="ไม่พบ timer ของ deploy" /> : (
        <ul className="space-y-2">
          {timers.map((t) => (
            <li key={t.timer} className={cn("rounded-xl p-3", s.surface2)}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-sm font-semibold">{t.label}</span>
                <StatusPill status={!t.enabled ? "blocked" : t.lastResult && t.lastResult !== "success" ? "offline" : "healthy"} label={!t.enabled ? "ปิดอยู่" : t.lastResult && t.lastResult !== "success" ? `ล่าสุดล้มเหลว (${t.lastResult})` : "ทำงานปกติ"} />
              </div>
              <div className={cn("text-xs mt-1", s.muted)}>
                รอบถัดไป: <span className="font-semibold tabular-nums">{t.enabled ? fmtCountdown(secondsUntil(t.next, nowMs)) : "—"}</span> · รอบล่าสุด: {t.last ? fmtDateTime(t.last) : "—"}{t.running ? " · กำลังทำงานอยู่" : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type LogLine = { at: string | null; severity: "info" | "warn" | "error"; phase: string; text: string };
type Logs = { lines: LogLine[]; count: number; observedAt: string };
const PHASES = [["", "ทุกขั้น"], ["build", "build"], ["staging", "staging"], ["verify", "ตรวจ/attestation"], ["deploy", "deploy"], ["health", "สุขภาพ"], ["secondary", "SECONDARY"], ["rollback", "rollback"]];
const SOURCES = [["controller", "controller"], ["watcher", "watcher"], ["secondary", "sync SECONDARY"], ["application", "แอป"]];
const PAGE = 100;

function LogViewer({ active }: { active: boolean }) {
  const [unit, setUnit] = useState("controller");
  const [severity, setSeverity] = useState("");
  const [phase, setPhase] = useState("");
  const [q, setQ] = useState("");
  const [paused, setPaused] = useState(false);
  const [full, setFull] = useState(false);
  const [page, setPage] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const args = useMemo(() => ({ unit, lines: 500, sinceMinutes: 720, ...(severity ? { severity } : {}), ...(phase ? { phase } : {}), ...(q ? { q } : {}) }), [unit, severity, phase, q]);
  const logs = useInfra<Logs>("deploy.logs", args, { interval: paused ? null : active ? 5 : 20 });
  const lines = logs.data?.lines ?? [];
  const pages = Math.max(1, Math.ceil(lines.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = lines.slice(Math.max(0, lines.length - (cur + 1) * PAGE), lines.length - cur * PAGE);
  useEffect(() => { if (!paused && cur === 0 && box.current) box.current.scrollTop = box.current.scrollHeight; }, [shown.length, paused, cur, logs.at]);
  const text = shown.map((l) => l.text).join("\n");
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([lines.map((l) => l.text).join("\n") + "\n"], { type: "text/plain" }));
    const a = document.createElement("a"); a.href = url; a.download = `deploy-${unit}-${new Date().toISOString().slice(0, 19)}.log`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <Card title="Log การ deploy (ปกปิด secret แล้ว)" className={full ? "fixed inset-3 z-50 overflow-auto" : ""} action={
      <div className="flex gap-1.5">
        <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => setPaused((p) => !p)} aria-pressed={paused}>{paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}{paused ? "เล่นต่อ" : "หยุดเลื่อน"}</button>
        <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => void navigator.clipboard?.writeText(text)}><Copy className="w-3.5 h-3.5" />คัดลอก</button>
        <button type="button" className={cn(s.btn, s.btnSm)} onClick={exportFile} disabled={!lines.length}><Download className="w-3.5 h-3.5" />ส่งออก</button>
        <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => setFull((f) => !f)} aria-label={full ? "ออกจากเต็มจอ" : "เต็มจอ"}>{full ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}</button>
      </div>}>
      <div className="flex flex-wrap gap-2 mb-3">
        <select aria-label="แหล่ง log" className={s.input} value={unit} onChange={(e) => { setUnit(e.target.value); setPage(0); }}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="ระดับ" className={s.input} value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(0); }}><option value="">ทุกระดับ</option><option value="error">error</option><option value="warn">warn</option><option value="info">info</option></select>
        <select aria-label="ขั้นตอน" className={s.input} value={phase} onChange={(e) => { setPhase(e.target.value); setPage(0); }}>{PHASES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <div className="flex-1 min-w-[10rem]"><SearchInput value={q} onChange={(v) => { setQ(v); setPage(0); }} placeholder="ค้นหาใน log" /></div>
      </div>
      {logs.error && !logs.data ? <Notice tone="bad">{logs.error}</Notice> : lines.length === 0 ? <Empty title="ไม่มี log ตรงตามเงื่อนไข" /> : (
        <div ref={box} className={cn("rounded-xl p-3 overflow-auto text-xs leading-relaxed", s.surface2, s.mono)} style={{ maxHeight: full ? "calc(100vh - 14rem)" : "22rem" }} role="log" aria-live={paused ? "off" : "polite"} tabIndex={0}>
          {shown.map((l, i) => (
            <div key={i} className="whitespace-pre-wrap break-words" data-severity={l.severity} style={{ color: l.severity === "error" ? "var(--ic-bad)" : l.severity === "warn" ? "var(--ic-warn)" : undefined }}>
              <span className="font-semibold">{l.severity === "error" ? "[ERR] " : l.severity === "warn" ? "[WARN] " : ""}</span>{l.text}
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between mt-2 text-xs">
        <span className={s.muted}>{lines.length} บรรทัด · <Updated at={logs.at} label="อัปเดต" /></span>
        <span className="flex items-center gap-2">
          <button type="button" className={cn(s.btn, s.btnSm)} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>เก่ากว่า</button>
          <span>{cur + 1}/{pages}</span>
          <button type="button" className={cn(s.btn, s.btnSm)} disabled={cur === 0} onClick={() => setPage(cur - 1)}>ใหม่กว่า</button>
        </span>
      </div>
    </Card>
  );
}

export default function DeployMonitor({ x, at, refresh }: { x: MonitorData; at?: number; refresh: () => void }) {
  const nowMs = useNow();
  const site = useInfra<{ components?: { key: string; status: string }[] }>("overview", undefined, { interval: 30 });
  const health = site.error ? null : site.data?.components?.find((k) => k.key === "website")?.status ?? null;
  // the poll interval is chosen by the parent; "stale" means no successful read for three polls
  const stale = !!at && nowMs - at > (x.running ? 20_000 : 100_000);
  const waiting = String(x.status.result ?? "").startsWith("waiting_for_release_authorization");
  const troubled = x.running || x.stages.some((st) => st.state === "failed");
  return (
    <div className="space-y-4" data-testid="deploy-monitor">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-base font-semibold">Deployment Monitor <span className={cn("text-xs font-normal", s.muted)}>{x.running ? "กำลัง deploy · อัปเดตทุก 5 วินาที" : waiting ? "รออนุมัติ · อัปเดตทุก 5 วินาที" : "ปกติ · อัปเดตทุก 30 วินาที"}</span></h2>
        <button type="button" className={cn(s.btn, s.btnSm)} onClick={refresh}><RotateCcw className="w-3.5 h-3.5" />อ่านใหม่</button>
      </div>
      {stale && <Notice tone="warn" title="ข้อมูลอาจไม่ล่าสุด">อ่านข้อมูลล่าสุดไม่สำเร็จมาสักพัก — แสดงค่าที่อ่านได้ครั้งสุดท้าย</Notice>}
      <Overview x={x} stale={stale} health={health} at={at} />
      {x.diagnosis && <DiagnosisCard d={x.diagnosis} />}
      <Section title={`ขั้นตอนการเผยแพร่ (${x.stages.length} ขั้น)`} note={currentStep(x)} defaultOpen={troubled} testid="deploy-pipeline">
        <Pipeline stages={x.stages} running={x.running} />
      </Section>
      <Section title="รายละเอียดทางเทคนิค" note="PR · workflow · build · ตัวตั้งเวลา" testid="deploy-details">
        <Details x={x} nowMs={nowMs} />
      </Section>
      <Section title="Log การ deploy" note="ปกปิด secret แล้ว" testid="deploy-log">
        <LogViewer active={x.running} />
      </Section>
    </div>
  );
}
