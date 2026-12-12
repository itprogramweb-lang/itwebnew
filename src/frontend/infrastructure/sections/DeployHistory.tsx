"use client";
// Deployment history: one row per attempt, newest first, from the controller's own journal.
import { useState } from "react";
import { History } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime, shortSha } from "../client";
import { buildHistory, type DeployReport, type DeployResult, type JournalEvent } from "@/lib/infra/deployHistory";
import { Card, Copyable, Empty, SearchInput, StatusPill } from "../ui";
import { fmtDuration } from "./DeployMonitor";

const RESULT: Record<DeployResult, [string, string]> = {
  success: ["สำเร็จ", "healthy"], failed: ["ล้มเหลว", "offline"], rolled_back: ["ย้อนกลับ", "degraded"],
  running: ["กำลังทำงาน", "degraded"], unknown: ["ไม่ทราบ", "unknown"],
};

export default function DeployHistory({ rows, repo, current, live, secondary }: {
  rows: { journal: JournalEvent[]; reports: DeployReport[]; running: boolean }; repo: string;
  current: { commit: string | null; pr: number | null }; live: string | null; secondary: string | null;
}) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState("");
  const [limit, setLimit] = useState(8);
  const all = buildHistory(rows.journal, rows.reports, rows.running);
  const liveRow = all.find((r) => r.result === "success" && r.commit === live);
  const needle = q.trim().toLowerCase();
  const found = all
    .map((r) => ({ ...r, pr: r.pr ?? (r.commit === current.commit ? current.pr : null) }))
    .filter((r) => (!result || r.result === result) &&
      (!needle || [r.commit, r.releaseId, r.runId, r.reason, r.stage, r.pr ? `#${r.pr}` : ""].some((v) => v?.toLowerCase().includes(needle))));
  return (
    <Card title="ประวัติการเผยแพร่" icon={<History className="w-4 h-4" />}>
      <div className="flex flex-wrap gap-2 mb-3">
        <div className="flex-1 min-w-[10rem]"><SearchInput value={q} onChange={setQ} placeholder="ค้นหา commit, release, #PR, สาเหตุ" /></div>
        <select aria-label="ผลการ deploy" className={s.input} value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="">ทุกผล</option>{Object.entries(RESULT).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      {found.length === 0 ? <Empty title={all.length ? "ไม่มีรายการตรงตามเงื่อนไข" : "ยังไม่มีประวัติการ deploy"} /> : (
        <ul className="space-y-2" data-testid="deploy-history">
          {found.slice(0, limit).map((r) => (
            <li key={r.key} className={cn("rounded-xl p-3", s.surface2)} data-result={r.result}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <StatusPill status={RESULT[r.result][1]} label={RESULT[r.result][0]} />
                {r.commit ? <Copyable value={r.commit} display={shortSha(r.commit)} /> : <span className={s.muted}>ไม่ทราบ commit</span>}
                {r.pr && <a className="underline" target="_blank" rel="noopener noreferrer" href={`https://github.com/${repo}/pull/${r.pr}`}>#{r.pr}</a>}
                {r.key === liveRow?.key ? <span className="text-xs font-semibold">ใช้งานอยู่</span> : null}
                <span className={cn("text-xs ml-auto", s.muted)}>{fmtDateTime(r.startedAt ?? r.finishedAt ?? "")}</span>
              </div>
              <details className={cn("text-xs mt-1", s.muted)}>
                <summary className="cursor-pointer">{r.stage ? `ล้มที่ ${r.stage} · ` : ""}ใช้เวลา {fmtDuration(r.seconds)}</summary>
                <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 break-all">
                  <dt>เริ่ม</dt><dd>{r.startedAt ? fmtDateTime(r.startedAt) : "—"}</dd>
                  <dt>จบ</dt><dd>{r.finishedAt ? fmtDateTime(r.finishedAt) : "—"}</dd>
                  <dt>Release</dt><dd className={s.mono}>{r.releaseId ?? "—"}</dd>
                  <dt>Workflow</dt><dd>{r.runId ? <a className="underline" target="_blank" rel="noopener noreferrer" href={`https://github.com/${repo}/actions/runs/${r.runId}`}>{r.runId}</a> : "—"}</dd>
                  <dt>สาเหตุ</dt><dd>{r.reason ?? "—"}</dd>
                  <dt>Rollback</dt><dd>{r.rollback ?? "ไม่มี"}</dd>
                  <dt>SECONDARY</dt><dd>{r.key === liveRow?.key ? (secondary === "ok" ? "ตรงกับ PRIMARY" : secondary ?? "ไม่ทราบ") : "ไม่ได้บันทึกรายครั้ง"}</dd>
                </dl>
              </details>
            </li>
          ))}
        </ul>
      )}
      {found.length > limit && <button type="button" className={cn(s.btn, s.btnSm, "mt-3")} onClick={() => setLimit(limit + 20)}>แสดงเพิ่ม ({found.length - limit})</button>}
    </Card>
  );
}
