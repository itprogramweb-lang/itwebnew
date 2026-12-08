"use client";
import { useState } from "react";
import { CheckCircle2, CircleDashed, GitBranch, GitCommitHorizontal, History, Loader2, PlayCircle, RotateCcw, ShieldCheck, Undo2, XCircle, Ban } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime, shortSha } from "../client";
import { useInfra, useInfraCtx } from "../context";
import { Card, Copyable, Drawer, Empty, ErrorBox, KV, LoadingCards, Notice, PageHeader, StatusPill, Updated } from "../ui";

type Stage = { key: string; label: string; state: string; detail: string };
type Release = { path: string; name: string; buildId: string | null; commit: string | null; active: boolean; createdAt: string };
type Journal = { at: string; event: string; result?: string; actor?: string } & Record<string, unknown>;
type StageEv = { file: string; commit: string; runId: number; event: string; at: string; stageSeconds: number; buildSeconds: number; routes: Record<string, number> | null; browser: Record<string, unknown> | null; backendAcceptance: Record<string, unknown> | null; productionBuild: { release_id: string; build_id: string; activated: boolean } };
type Deploy = {
  repository: string; branch: string; resultTh: string; enabled: boolean;
  status: { candidate_head?: string; checkedAt?: string; deployed_commit?: string | null; deployed_release?: string | null; result?: string };
  timer: { last: string | null; next: string | null; lastResult: string } | null;
  activeWorkingDirectory: string; releases: Release[]; journal: Journal[];
  history: { state: string; commit: string; releaseId: string; buildId: string; previous: string | null; failure: string | null; rollback: unknown; actor: string | null }[];
  reports: { file: string; state: string; commit: string; releaseId: string; runId: number; seconds: number; at: string; attestation: Record<string, unknown> }[];
  stageEvidence: StageEv[]; gates: Record<string, boolean> | null; stages: Stage[];
  github: { checkedAt?: string; candidateHead?: string; latestRun?: Record<string, unknown> };
  rollback: { active: string | null; targets: { path: string; build_id?: string | null; commit_sha?: string | null; kind?: string; at?: string | null }[]; error?: string };
};

const GATE_TH: Record<string, string> = {
  candidate_contains_reconciled_source: "candidate มี source ที่ reconcile แล้ว", candidate_ci_success: "CI ของ candidate ผ่าน",
  candidate_branch_protected: "branch candidate มีการป้องกัน", release_environment_with_reviewer: "environment candidate-release มีผู้อนุมัติ",
  artifact_verified: "ตรวจ artifact ผ่าน", artifact_attested: "มี Sigstore attestation", owner_enable_flag: "เจ้าของเปิด auto-deploy",
};

function StageIcon({ state }: { state: string }) {
  if (state === "success") return <CheckCircle2 className="w-5 h-5" style={{ color: "var(--ic-ok)" }} />;
  if (state === "failed") return <XCircle className="w-5 h-5" style={{ color: "var(--ic-bad)" }} />;
  if (state === "blocked") return <Ban className="w-5 h-5" style={{ color: "var(--ic-block)" }} />;
  if (state === "running") return <Loader2 className="w-5 h-5 animate-spin" style={{ color: "var(--ic-accent)" }} />;
  return <CircleDashed className={cn("w-5 h-5", s.muted)} />;
}

export default function Deploy() {
  const ctx = useInfraCtx();
  const d = useInfra<Deploy>("deployment");
  const [ev, setEv] = useState<StageEv | null>(null);
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={4} />;
  const x = d.data;
  const active = x.releases.find((r) => r.active);
  const waiting = String(x.status.result ?? "").startsWith("waiting_for_release_authorization");
  return (
    <div className="space-y-4">
      <PageHeader title="การเผยแพร่เว็บไซต์" subtitle="GitHub → CI → อนุมัติ → attestation → staging → production อัตโนมัติ (ไม่มีการคัดลอกไฟล์ด้วยมือ)"
        actions={<>
          <Updated at={d.at} />
          <button type="button" className={cn(s.btn, s.btnPrimary)} onClick={() => ctx.runAction({
            op: "deploy.check", fresh: true, title: "ตรวจ release ที่อนุมัติแล้วทันที",
            description: "สั่ง deploy controller ทำงานหนึ่งรอบ (ปกติทำทุก 5 นาทีอยู่แล้ว) — deploy เฉพาะ commit ที่ผ่าน CI, ได้รับอนุมัติใน GitHub และมี attestation ถูกต้อง",
            impact: ["ถ้ามี release ใหม่ที่ผ่านทุกด่าน เว็บจะสลับ release (สะดุดประมาณ 10–30 วินาที) และ rollback อัตโนมัติถ้าตรวจสุขภาพไม่ผ่าน", "ปุ่มนี้อนุมัติ release แทนเจ้าของไม่ได้"],
            onDone: () => d.refresh(),
          })}><PlayCircle className="w-4 h-4" />ตรวจ release ตอนนี้</button>
        </>} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="สถานะปัจจุบัน" icon={<GitBranch className="w-4 h-4" />} accent className="lg:col-span-2">
          <div className="flex flex-wrap items-center gap-2 mb-4">
            <StatusPill status={waiting ? "awaiting_authorization" : String(x.status.result).startsWith("rejected") ? "offline" : "healthy"} label={x.resultTh} live={!waiting} />
            <StatusPill status={x.enabled ? "healthy" : "blocked"} label={x.enabled ? "auto-deploy เปิดอยู่" : "auto-deploy ปิด (kill switch)"} />
          </div>
          <KV rows={[
            ["Repository", <Copyable key="r" value={x.repository} mono={false} />],
            ["Branch", <span key="b" className={s.mono}>{x.branch}</span>],
            ["Commit ล่าสุดของ candidate", <Copyable key="c" value={x.status.candidate_head} display={shortSha(x.status.candidate_head)} />],
            ["Commit ที่ deploy ล่าสุด", x.status.deployed_commit ? <Copyable key="d" value={x.status.deployed_commit} display={shortSha(x.status.deployed_commit)} /> : "ยังไม่มีการ deploy อัตโนมัติ (release ปัจจุบันติดตั้งก่อนเปิดระบบ)"],
            ["Release ที่ใช้งานอยู่", active ? <span key="a"><span className={s.mono}>{active.name.slice(0, 40)}</span> · build <span className={s.mono}>{active.buildId}</span></span> : x.activeWorkingDirectory],
            ["ตรวจล่าสุด", <Updated key="t" at={x.status.checkedAt} label="" />],
            ["Controller", x.timer ? `ทุก 5 นาที · ล่าสุด ${fmtDateTime(x.timer.last)} (${x.timer.lastResult})` : "—"],
          ]} />
          {waiting && (
            <div className="mt-4">
              <Notice tone="block" title="รอการอนุมัติจากเจ้าของ">
                release ของ commit {shortSha(x.status.candidate_head)} ผ่าน CI แล้ว แต่ต้องให้เจ้าของกด “Review deployments → Approve” ใน GitHub Actions (environment candidate-release) — ระบบไม่อนุมัติแทนเจ้าของ
              </Notice>
            </div>
          )}
        </Card>
        <Card title="ด่านความปลอดภัย (activation gates)" icon={<ShieldCheck className="w-4 h-4" />}>
          {x.gates ? (
            <ul className="space-y-2">
              {Object.entries(x.gates).map(([k, v]) => (
                <li key={k} className="flex items-center gap-2 text-sm">
                  {v ? <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: "var(--ic-ok)" }} /> : <Ban className="w-4 h-4 shrink-0" style={{ color: "var(--ic-block)" }} />}
                  <span className={v ? "" : "font-semibold"}>{GATE_TH[k] ?? k}</span>
                </li>
              ))}
            </ul>
          ) : <Empty title="ยังไม่มีข้อมูล gate" />}
          <p className={cn("text-[11px] mt-3", s.muted)}>ข้อมูลจาก GitHub App (อ่านอย่างเดียว) · ตรวจ <Updated at={x.github.checkedAt} label="" /></p>
        </Card>
      </div>

      <Card title="ขั้นตอนการเผยแพร่ล่าสุด">
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {x.stages.map((st, i) => (
            <li key={st.key} className={cn("rounded-xl p-3 flex items-start gap-2.5", s.surface2)}>
              <StageIcon state={st.state} />
              <div className="min-w-0">
                <div className={cn("text-[11px]", s.muted)}>ขั้นที่ {i + 1}</div>
                <div className="text-sm font-semibold">{st.label}</div>
                {st.detail && <div className={cn("text-xs truncate", s.muted)} title={st.detail}>{st.detail}</div>}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={`Release บนเครื่อง (${x.releases.length})`} icon={<GitCommitHorizontal className="w-4 h-4" />}>
          <div className="overflow-x-auto -mx-1">
            <table className={s.table}>
              <thead><tr><th>Release</th><th>Commit</th><th>Build</th><th>สร้างเมื่อ</th><th>สถานะ</th></tr></thead>
              <tbody>
                {x.releases.map((r) => (
                  <tr key={r.path}>
                    <td className={s.mono} title={r.path}>{r.name.length > 24 ? r.name.slice(0, 22) + "…" : r.name}</td>
                    <td>{r.commit ? <Copyable value={r.commit} display={shortSha(r.commit)} /> : <span className={s.muted}>—</span>}</td>
                    <td className={s.mono}>{(r.buildId ?? "—").slice(0, 14)}</td>
                    <td className="whitespace-nowrap"><Updated at={r.createdAt} label="" /></td>
                    <td>{r.active ? <StatusPill status="healthy" label="ใช้งานอยู่" live /> : <StatusPill status="unknown" label="สร้างแล้ว ยังไม่เปิดใช้" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="ย้อนกลับ (rollback)" icon={<Undo2 className="w-4 h-4" />}>
          {x.rollback.targets.length === 0 ? (
            <Empty title="ยังไม่มี release ก่อนหน้าที่ย้อนกลับได้อย่างปลอดภัย">
              rollback ทำได้เฉพาะ release ที่เคย deploy สำเร็จผ่าน controller และผ่านการตรวจแล้วเท่านั้น — เมื่อมีการ deploy อัตโนมัติครั้งแรก release ปัจจุบันจะกลายเป็นเป้าหมาย rollback
            </Empty>
          ) : (
            <ul className="space-y-2">
              {x.rollback.targets.map((t) => (
                <li key={t.path} className={cn("rounded-xl p-3 flex items-center justify-between gap-3", s.surface2)}>
                  <div className="min-w-0 text-sm">
                    <div className={cn("truncate", s.mono)} title={t.path}>{t.path.split("/").slice(-2).join("/")}</div>
                    <div className={cn("text-xs", s.muted)}>{t.kind === "deployed_release" ? "release ที่เคย deploy สำเร็จ" : "release ที่ให้บริการก่อน deploy"} · build {t.build_id ?? "—"} · commit {shortSha(t.commit_sha)}{t.at ? " · " + fmtDateTime(t.at) : ""}</div>
                  </div>
                  <button type="button" className={cn(s.btn, s.btnSm, s.btnDanger)} onClick={() => ctx.runAction({
                    op: "deploy.rollback", args: { to: t.path }, fresh: true, danger: true, confirmWord: "ROLLBACK", title: "ย้อนกลับไป release ก่อนหน้า",
                    description: "สลับเว็บไปใช้ release ที่ตรวจแล้ว ผ่าน deploy controller (มี lock, nginx -t และตรวจสุขภาพ; ถ้าไม่ผ่านจะกลับไป release เดิมอัตโนมัติ)",
                    impact: ["เว็บสะดุดประมาณ 10–30 วินาที", "ไม่แตะฐานข้อมูล", "controller จะไม่ deploy ทับจนกว่าจะมี commit ใหม่ที่อนุมัติ"],
                    onDone: () => d.refresh(),
                  })}><RotateCcw className="w-3.5 h-3.5" />Rollback</button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="หลักฐาน staging ล่าสุด">
          {x.stageEvidence.length === 0 ? <Empty title="ยังไม่มีผลทดสอบ staging" /> : (
            <ul className="space-y-2">
              {x.stageEvidence.map((e) => (
                <li key={e.file}>
                  <button type="button" className={cn(s.card, s.cardInteractive, "!p-3 w-full text-left !shadow-none")} onClick={() => setEv(e)}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">commit {shortSha(e.commit)} · run {e.runId}</span>
                      <StatusPill status={e.routes && Object.values(e.routes).every((c) => c === 200) ? "healthy" : "degraded"} label={e.productionBuild?.activated ? "เปิดใช้แล้ว" : "build แล้ว ยังไม่เปิดใช้"} />
                    </div>
                    <div className={cn("text-xs mt-1", s.muted)}>{fmtDateTime(e.at)} · staging {Math.round(e.stageSeconds)} วิ · build {Math.round(e.buildSeconds)} วิ · event {e.event}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="บันทึกของ deploy controller" icon={<History className="w-4 h-4" />}>
          {x.journal.length === 0 ? <Empty title="ยังไม่มีเหตุการณ์" /> : (
            <ul className="space-y-1.5 max-h-80 overflow-y-auto">
              {x.journal.slice(0, 30).map((j, i) => (
                <li key={i} className="text-sm flex items-start gap-2">
                  <StatusPill status={/reject|fail/.test(j.event) ? "offline" : /rollback/.test(j.event) ? "degraded" : "healthy"} label={j.event} />
                  <span className={cn("text-xs flex-1 min-w-0 break-words", s.muted)}>{String(j.result ?? "")}</span>
                  <Updated at={j.at} label="" />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Drawer open={!!ev} title={ev ? `Staging: ${shortSha(ev.commit)}` : ""} onClose={() => setEv(null)}>
        {ev && (
          <div className="space-y-4">
            <KV rows={[["Commit", <Copyable key="c" value={ev.commit} />], ["Workflow run", ev.runId], ["Event", ev.event], ["เวลา", fmtDateTime(ev.at)],
              ["Release ที่ build", <Copyable key="r" value={ev.productionBuild?.release_id} display={(ev.productionBuild?.release_id ?? "").slice(0, 20) + "…"} />],
              ["Build ID", ev.productionBuild?.build_id], ["เปิดใช้แล้ว", ev.productionBuild?.activated ? "ใช่" : "ยัง (รออนุมัติ)"]]} />
            <div><div className="text-sm font-semibold mb-1">ผลทดสอบหน้าเว็บ</div>
              <KV rows={Object.entries(ev.routes ?? {}).map(([k, v]) => [<span key={k} className={s.mono}>{k}</span>, <StatusPill key={k + "v"} status={v === 200 ? "healthy" : "offline"} label={`HTTP ${v}`} />])} /></div>
            <div><div className="text-sm font-semibold mb-1">ผลทดสอบระบบหลังบ้าน (บัญชีทดสอบ)</div>
              <KV rows={Object.entries(ev.backendAcceptance ?? {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, <StatusPill key={k} status={v === "PASS" ? "healthy" : "degraded"} label={String(v)} />])} /></div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
