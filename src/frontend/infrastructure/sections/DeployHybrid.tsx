"use client";
// Hybrid Auto Deploy panel + permanent deployment records. Read-only: the controller on PRIMARY decides; GitHub approves.
import { useState } from "react";
import { ExternalLink, ListChecks, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  OWNER_ACCOUNT_NOTICE, DECISION_TH, PHASE_TH, RECORD_RESULT_TH, approvalTarget, ciState, filterRecords, phaseOf, reasonList,
  type ControllerStatus, type DeployRecord,
} from "@/lib/infra/hybridDeploy";
import s from "../infra.module.css";
import { fmtDateTime, shortSha } from "../client";
import { Card, Copyable, Empty, KV, Notice, SearchInput, StatusPill, Updated } from "../ui";
import { Section, fmtDuration } from "./DeployMonitor";

const CI_TH: Record<string, [string, string]> = { success: ["ผ่าน", "healthy"], failed: ["ไม่ผ่าน", "offline"], running: ["กำลังทำงาน", "degraded"], unknown: ["ไม่ทราบ", "unknown"] };

export function HybridStatus({ st, repo, running, previous, secondary, stale }: {
  st: ControllerStatus; repo: string; running: boolean; previous: string | null; secondary: string | null; stale: boolean;
}) {
  const phase = phaseOf(st, running);
  const cls = st.classification;
  const dec = DECISION_TH[cls?.decision ?? "unknown"] ?? DECISION_TH.unknown;
  const target = approvalTarget(st, repo);
  const run = st.latest_run ?? null;
  const ci = CI_TH[ciState(run)];
  const mode = st.release_run?.path ?? (cls?.decision === "auto" ? "auto" : cls?.decision ? "manual" : null);
  const upToDate = st.result === "up_to_date";
  const pr = /pull request #(\d+)/i.exec(st.candidate_message ?? "")?.[1];
  const attention = !!target || phase === "blocked" || phase === "rejected" || phase === "failed";
  return (
    <>
    {target && (
      // Always visible (never inside a collapsed section): the owner must see it without looking for it.
      <div className={cn(s.card, "space-y-3")} data-testid="approval-notice">
        <Notice tone="warn" title="ต้องอนุมัติผ่าน GitHub">{OWNER_ACCOUNT_NOTICE}</Notice>
        <div className="flex flex-wrap items-center gap-3">
          <a className={cn(s.btn, s.btnPrimary)} href={target.url} target="_blank" rel="noopener noreferrer" data-testid="approval-link">
            <ExternalLink className="w-4 h-4" />ไปยังหน้าอนุมัติบน GitHub
          </a>
          <span className={cn("text-xs", s.muted)}>{target.th}</span>
        </div>
        <KV rows={[["PR", pr ? `#${pr}` : "—"], ["Commit", shortSha(st.candidate_head ?? null)], ["Workflow run", run ? `#${run.number ?? run.id}` : "—"],
          ["Environment", "candidate-release"], ["เหตุผลที่ต้องอนุมัติ", reasonList(cls).slice(0, 3).join(" · ") || dec[0]], ["CI", ci[0]], ["สถานะล่าสุด", run?.status ?? "—"]]} />
      </div>
    )}
    <Section title="Hybrid Auto Deploy" note={stale ? "ข้อมูลไม่สด (Stale)" : PHASE_TH[phase][0]} testid="deploy-hybrid" defaultOpen={attention}>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="สถานะการ Deploy" icon={<ListChecks className="w-4 h-4" />}>
          <KV rows={[
            ["Production commit", <Copyable key="p" value={st.deployed_commit ?? null} display={shortSha(st.deployed_commit ?? null)} />],
            ["Release ปัจจุบัน", <Copyable key="r" value={st.deployed_release ?? null} display={(st.deployed_release ?? "").slice(0, 22) + (st.deployed_release ? "…" : "")} />],
            ["Candidate commit", <span key="c" className="inline-flex flex-wrap items-center gap-2"><Copyable value={st.candidate_head ?? null} display={shortSha(st.candidate_head ?? null)} />{pr && <a className="underline text-xs" target="_blank" rel="noopener noreferrer" href={`https://github.com/${repo}/pull/${pr}`}>PR #{pr}</a>}</span>],
            ["Deployment ก่อนหน้า", previous ? <Copyable key="pv" value={previous} display={shortSha(previous)} /> : "—"],
            ["สถานะ", <StatusPill key="ph" status={PHASE_TH[phase][1]} label={upToDate ? "ใช้งานอยู่ ตรงกับ candidate" : PHASE_TH[phase][0]} live={phase === "deploying"} />],
            ["Deployment mode", upToDate ? "—" : mode === "auto" ? "Auto Deploy" : mode === "manual" ? "Manual Approval" : "ไม่ทราบ"],
            ["Risk classification", upToDate ? "ไม่มีรายการรอ" : <StatusPill key="d" status={dec[1]} label={dec[0] + (cls && cls.final === false ? " · เบื้องต้น" : "")} />],
            ["CI", run ? <StatusPill key="ci" status={ci[1]} label={ci[0]} /> : "—"],
            ["Workflow run", run ? <a key="w" className="underline" target="_blank" rel="noopener noreferrer" href={run.url}>#{run.number ?? run.id}</a> : "—"],
            ["PRIMARY", st.deployed_commit ? "ให้บริการ " + shortSha(st.deployed_commit) : "ไม่ทราบ"],
            ["SECONDARY", secondary === "success" || secondary === "ok" ? "ซิงก์ release ตรงกับ PRIMARY" : secondary ?? "ไม่ทราบ"],
            ["Policy", cls?.policy_version ?? "—"],
            ["อัปเดตล่าสุด", <Updated key="u" at={st.checkedAt} label="" />],
          ]} />
          {st.hybrid_enabled === false && <p className={cn("text-xs mt-3", s.muted)}>Hybrid auto deploy ปิดอยู่ (ไม่มี flag บน PRIMARY): ทุก release ต้องอนุมัติ</p>}
        </Card>
        <Card title="เหตุผลการจำแนกความเสี่ยง" icon={<ShieldAlert className="w-4 h-4" />}>
          {st.unauthorized_approvals?.length ? (
            <Notice tone="bad" title="การอนุมัติไม่ถูกนับ">บัญชี {st.unauthorized_approvals.join(", ")} ไม่อยู่ในรายชื่อผู้อนุมัติที่ controller เชื่อถือ</Notice>
          ) : null}
          {upToDate || !cls ? <Empty title="ไม่มี release ที่รอการจำแนก" /> : (
            <div className="space-y-2 text-sm">
              <div><StatusPill status={dec[1]} label={dec[0]} /> <span className={cn("text-xs", s.muted)}>{cls.file_count ?? 0} ไฟล์ · เทียบกับ {shortSha(cls.base_commit ?? null)}</span></div>
              {cls.error && <p className={s.muted}>จำแนกไม่ได้: {cls.error} (ถือว่าต้องอนุมัติ)</p>}
              <ul className="list-disc pl-5 space-y-0.5 break-words">
                {reasonList(cls).map((r) => <li key={r}>{r}</li>)}
                {reasonList(cls).length === 0 && cls.decision !== "unknown" && <li>ทุกไฟล์อยู่ในกลุ่มความเสี่ยงต่ำ</li>}
              </ul>
              {cls.final === false && <p className={cn("text-xs", s.muted)}>ผลเบื้องต้นจากรายการไฟล์ — controller จะจำแนกซ้ำจาก artifact ที่ตรวจแล้วก่อน deploy ทุกครั้ง</p>}
            </div>
          )}
        </Card>
      </div>
    </Section>
    </>
  );
}

export function DeployRecords({ rows, repo }: { rows: DeployRecord[]; repo: string }) {
  const [q, setQ] = useState(""); const [mode, setMode] = useState(""); const [result, setResult] = useState(""); const [limit, setLimit] = useState(10);
  const found = filterRecords(rows, q, mode, result);
  return (
    <Card title={`บันทึกการ Deploy ถาวร (${rows.length})`} icon={<ListChecks className="w-4 h-4" />}>
      <div className="flex flex-wrap gap-2 mb-3">
        <div className="flex-1 min-w-[10rem]"><SearchInput value={q} onChange={setQ} placeholder="ค้นหา commit, #PR, run, ผู้อนุมัติ" /></div>
        <select aria-label="โหมด" className={s.input} value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="">ทุกโหมด</option><option value="auto">Auto</option><option value="manual">Manual</option>
        </select>
        <select aria-label="ผล" className={s.input} value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="">ทุกผล</option>{Object.entries(RECORD_RESULT_TH).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {found.length === 0 ? <Empty title={rows.length ? "ไม่มีรายการตรงเงื่อนไข" : "ยังไม่มีบันทึกแบบใหม่ (เริ่มบันทึกตั้งแต่ติดตั้ง hybrid controller)"} /> : (
        <ul className="space-y-2" data-testid="deploy-records">
          {found.slice(0, limit).map((r) => {
            const res = RECORD_RESULT_TH[r.result] ?? [r.result, "unknown"];
            return (
              <li key={r.deployment_id} className={cn("rounded-xl p-3", s.surface2)}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <StatusPill status={res[1]} label={res[0]} />
                  <span className="text-xs font-semibold">{r.mode === "auto" ? "Auto" : "Manual"}</span>
                  <Copyable value={r.commit} display={shortSha(r.commit)} />
                  {r.pr ? <a className="underline" target="_blank" rel="noopener noreferrer" href={`https://github.com/${repo}/pull/${r.pr}`}>#{r.pr}</a> : null}
                  <span className={cn("text-xs ml-auto", s.muted)}>{r.started_at ? fmtDateTime(r.started_at) : "—"}</span>
                </div>
                <details className={cn("text-xs mt-1", s.muted)}>
                  <summary className="cursor-pointer">ใช้เวลา {fmtDuration(r.seconds ?? null)}{r.failure ? ` · สาเหตุ ${r.failure}` : ""}</summary>
                  <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 break-all">
                    <dt>Deployment ID</dt><dd className={s.mono}>{r.deployment_id}</dd>
                    <dt>Branch</dt><dd>{r.branch ?? "candidate"}</dd>
                    <dt>ผู้ส่ง (commit)</dt><dd>{r.actor ?? "—"}</dd>
                    <dt>Workflow run</dt><dd>{r.run_url ? <a className="underline" target="_blank" rel="noopener noreferrer" href={r.run_url}>{r.run_id}</a> : r.run_id ?? "—"}</dd>
                    <dt>Risk</dt><dd>{r.classification?.decision ?? "—"} · policy {r.classification?.policy_version ?? "—"}</dd>
                    <dt>เหตุผล</dt><dd>{reasonList(r.classification).join(" · ") || "—"}</dd>
                    <dt>CI / Build / Staging</dt><dd>{r.ci ?? "—"} / {r.build ?? "—"} / {r.staging ?? "—"}</dd>
                    <dt>Artifact</dt><dd>{r.artifact?.verified ? "ตรวจแล้ว" : "—"} {r.artifact?.digest ? <span className={s.mono}>{r.artifact.digest.slice(0, 23)}…</span> : null} · attestation {r.attestation ?? "—"}</dd>
                    <dt>การอนุมัติ</dt><dd>{r.approval?.status === "approved" ? `อนุมัติโดย ${r.approval.approver ?? "?"}${r.approval.at ? " · " + fmtDateTime(r.approval.at) : ""}` : r.approval?.status === "not_required" ? "ไม่ต้องอนุมัติ (Auto)" : "—"}</dd>
                    <dt>เริ่ม / จบ</dt><dd>{r.started_at ? fmtDateTime(r.started_at) : "—"} / {r.ended_at ? fmtDateTime(r.ended_at) : "—"}</dd>
                    <dt>Release</dt><dd className={s.mono}>{r.release_id ?? "—"}</dd>
                    <dt>PRIMARY / SECONDARY</dt><dd>{r.primary ?? "—"} / {r.secondary ?? "—"}</dd>
                    <dt>Rollback</dt><dd>{r.rollback ?? "—"}</dd>
                  </dl>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {found.length > limit && <button type="button" className={cn(s.btn, s.btnSm, "mt-3")} onClick={() => setLimit(limit + 20)}>แสดงเพิ่ม ({found.length - limit})</button>}
    </Card>
  );
}
