// Turns the controller's journal and reports into one row per deployment attempt. Pure (unit-tested).
// Rows are correlated by order and commit, never by "latest of each kind", so an older attempt can not be shown as current.

export type JournalEvent = { at: string; event: string; result?: string; commit?: string; run_id?: string | number; release_id?: string; head_message?: string; failureExcerpt?: string };
export type DeployReport = { commit?: string; runId?: number | string; releaseId?: string; seconds?: number };
export type ReleaseHistory = { state?: string; commit?: string };

export type DeployResult = "success" | "failed" | "rolled_back" | "running" | "unknown";
export type HistoryRow = {
  key: string; commit: string | null; runId: string | null; releaseId: string | null; pr: number | null;
  startedAt: string | null; finishedAt: string | null; seconds: number | null;
  result: DeployResult; reason: string | null; stage: string | null; rollback: string | null;
};

const STAGES: [RegExp, string][] = [
  [/attestation/, "Attestation"], [/artifact|provenance|digest|source_identity|release_manifest/, "ตรวจ artifact"],
  [/dependency/, "ติดตั้ง dependency"], [/lint/, "ESLint"], [/typescript/, "TypeScript"], [/next_build|stage_build/, "Next.js build"],
  [/health|not_ready|gateway|app_not|start/, "ตรวจสุขภาพ"], [/^stage_/, "ทดสอบใน staging"], [/activat|switch|production_/, "สลับ release"],
  [/secondary|replica/, "Sync SECONDARY"],
];
export const failedStage = (reason: string | null) => (reason ? STAGES.find(([rx]) => rx.test(reason))?.[1] ?? null : null);

export const prNumber = (message: string | null | undefined): number | null => {
  const m = /pull request #(\d+)/i.exec(message ?? "");
  return m ? Number(m[1]) : null;
};

const secondsBetween = (a: string | null, b: string | null) => {
  const n = a && b ? (Date.parse(b) - Date.parse(a)) / 1000 : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** `journal` in any order; the result is newest first. `running` says whether the controller unit is active now. */
export function buildHistory(journal: JournalEvent[], reports: DeployReport[], running: boolean): HistoryRow[] {
  const events = [...journal].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const rows: HistoryRow[] = [];
  let open: HistoryRow | null = null;
  const blank = (e: JournalEvent): HistoryRow => ({
    key: `${e.at}-${e.event}`, commit: e.commit ?? null, runId: e.run_id != null ? String(e.run_id) : null, releaseId: e.release_id ?? null,
    pr: prNumber(e.head_message), startedAt: null, finishedAt: null, seconds: null, result: "unknown", reason: null, stage: null, rollback: null,
  });
  for (const e of events) {
    if (e.event === "deploy_start") {
      open = { ...blank(e), startedAt: e.at };
      rows.push(open);
      continue;
    }
    if (!/^deploy_(complete|rejected|rolled_back|failed)$|^rollback_(complete|reverted|rejected)$/.test(e.event)) continue;
    const manual = e.event.startsWith("rollback_");
    let row: HistoryRow | null = !manual && open && (!e.commit || !open.commit || e.commit === open.commit) ? open : null;
    if (!row) {
      row = blank(e);
      rows.push(row);
    } else open = null;
    row.finishedAt = e.at;
    row.releaseId = e.release_id ?? row.releaseId;
    row.seconds = secondsBetween(row.startedAt, e.at);
    if (e.event === "deploy_complete") row.result = "success";
    else if (e.event === "deploy_rolled_back") { row.result = "rolled_back"; row.rollback = "ย้อนกลับอัตโนมัติ"; }
    else if (e.event === "rollback_complete") { row.result = "rolled_back"; row.rollback = "เจ้าของสั่งย้อนกลับ"; }
    else {
      row.result = "failed";
      row.reason = e.result ?? null;
      row.stage = failedStage(row.reason);
    }
  }
  if (open) open.result = running ? "running" : "unknown";
  for (const row of rows) {
    if (row.result !== "success") continue;
    const report = reports.find((r) => r.commit === row.commit && (!row.runId || r.runId == null || String(r.runId) === row.runId));
    if (report) {
      row.releaseId = row.releaseId ?? report.releaseId ?? null;
      row.seconds = report.seconds != null ? Math.round(report.seconds) : row.seconds;
    }
  }
  return rows.reverse();
}

/** The last release that was really live before the current one. `history` is newest first, as the broker returns it. */
export function previousProduction(history: ReleaseHistory[], current: string | null): string | null {
  return history.find((h) => h.state === "complete" && h.commit && h.commit !== current)?.commit ?? null;
}
