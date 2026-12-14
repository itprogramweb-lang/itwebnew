// Hybrid deploy view model. Pure (unit-tested). Everything comes from the deploy controller's own status file through
// the broker; this file never decides anything, it only names what the controller already decided.

export type RunSummary = {
  id: number; number?: number; event?: string; status?: string | null; conclusion?: string | null; url: string;
  created_at?: string; updated_at?: string; jobs?: Record<string, { status?: string | null; conclusion?: string | null }>;
};
export type Classification = {
  decision: "auto" | "manual" | "blocked" | "auto_pending_content" | "unknown"; final?: boolean; base_commit?: string; head_commit?: string;
  run_id?: number | null; archive_sha256?: string | null; environment?: string; policy_version?: string; policy_sha256?: string;
  file_count?: number; summary?: Record<string, number>; reasons?: { path: string; reason: string | null; rule?: string | null }[];
  files?: { path: string; status: string; decision: string; rule: string | null; reason: string | null }[]; error?: string;
};
export type ControllerStatus = {
  result?: string; checkedAt?: string; candidate_head?: string; candidate_message?: string | null; deployed_commit?: string | null;
  deployed_release?: string | null; hybrid_enabled?: boolean; enabled?: boolean; classification?: Classification;
  latest_run?: RunSummary | null; unauthorized_approvals?: string[];
  release_run?: { run_id?: number; path?: "auto" | "manual"; approved_by?: string; approved_at?: string; run_url?: string; event?: string };
};
export type DeployRecord = {
  deployment_id: string; commit: string; branch?: string; run_id?: number; run_url?: string; event?: string; mode: "auto" | "manual";
  pr?: number | null; head_message?: string | null; actor?: string | null; approval?: { status: string; approver?: string | null; at?: string | null };
  ci?: string; build?: string; staging?: string; attestation?: string; artifact?: { name?: string; digest?: string; verified?: boolean };
  classification?: Classification; started_at?: string; ended_at?: string; seconds?: number; release_id?: string; result: string;
  primary?: string; secondary?: string; rollback?: string; failure?: string; previous_commit?: string;
};

export type Phase = "successful" | "waiting_approval" | "approved" | "deploying" | "blocked" | "rejected" | "failed" | "rolled_back" | "unknown";
export const PHASE_TH: Record<Phase, [string, string]> = {
  successful: ["สำเร็จ (ใช้งานอยู่)", "healthy"], waiting_approval: ["รออนุมัติ", "degraded"], approved: ["อนุมัติแล้ว รอ deploy", "degraded"],
  deploying: ["กำลัง deploy", "degraded"], blocked: ["ถูกบล็อก", "offline"], rejected: ["การอนุมัติถูกปฏิเสธ", "offline"],
  failed: ["ล้มเหลว", "offline"], rolled_back: ["ย้อนกลับแล้ว", "degraded"], unknown: ["ไม่ทราบ", "unknown"],
};
export const DECISION_TH: Record<string, [string, string]> = {
  auto: ["Auto Deploy (ความเสี่ยงต่ำ)", "healthy"], manual: ["ต้องอนุมัติ (Manual Approval)", "degraded"], blocked: ["ห้าม deploy (Blocked)", "offline"],
  auto_pending_content: ["น่าจะ Auto — รอตรวจเนื้อหา artifact", "unknown"], unknown: ["ไม่ทราบ", "unknown"],
};
export const RECORD_RESULT_TH: Record<string, [string, string]> = {
  success: ["สำเร็จ", "healthy"], failed: ["ล้มเหลว", "offline"], rolled_back: ["ย้อนกลับอัตโนมัติ", "degraded"],
  waiting_approval: ["Auto ถูกปฏิเสธ → ต้องอนุมัติ", "degraded"], duplicate: ["ซ้ำ (ไม่ทำอะไร)", "unknown"],
};

export const OWNER_ACCOUNT_NOTICE =
  "รายการนี้จำเป็นต้องอนุมัติผ่าน GitHub กรุณาเข้าสู่ระบบด้วยบัญชี GitHub เจ้าของของสาขาที่ใช้อีเมล IT ไม่ใช่บัญชีส่วนตัว เนื่องจากบัญชีอื่นอาจไม่มีสิทธิ์อนุมัติ";

export function phaseOf(st: ControllerStatus, running: boolean): Phase {
  const r = String(st.result ?? "");
  if (running) return "deploying";
  if (r === "up_to_date" || r === "complete") return "successful";
  if (r.startsWith("rejected: classification_blocked")) return "blocked";
  if (st.latest_run?.conclusion && !["success", null].includes(st.latest_run.conclusion) && r.startsWith("waiting_for_release_authorization")) return "blocked";
  if (st.unauthorized_approvals?.length && r.startsWith("waiting_for_release_authorization")) return "rejected";
  if (r.startsWith("waiting_for_release_authorization")) return "waiting_approval";
  if (r.startsWith("authorized_release_waiting")) return "approved";
  if (/post_activation_health/.test(r)) return "rolled_back";
  if (r.startsWith("rejected")) return "failed";
  return "unknown";
}

/** Where the owner must go. Direct run page when one exists for this commit; otherwise the manual-dispatch page. */
export function approvalTarget(st: ControllerStatus, repo: string): { url: string; kind: "run" | "dispatch"; th: string } | null {
  const r = String(st.result ?? "");
  if (!r.startsWith("waiting_for_release_authorization")) return null;
  const run = st.latest_run;
  const refused = /trusted classifier|switched off/.test(r);
  if (run && !refused && (run.status === "waiting" || run.jobs?.attest_candidate_release?.status === "waiting"))
    return { url: run.url, kind: "run", th: "เปิด workflow run นี้แล้วกด Review deployments → เลือก candidate-release → Approve and deploy" };
  if (refused || (run && run.conclusion === "success" && !run.jobs?.attest_candidate_release))
    return { url: `https://github.com/${repo}/actions/workflows/deploy-candidate.yml`, kind: "dispatch",
      th: "run อัตโนมัติไม่มีขั้นอนุมัติ: กด Run workflow → เลือก branch candidate → Run แล้วเปิด run ใหม่เพื่อ Approve and deploy (candidate-release)" };
  if (run) return { url: run.url, kind: "run", th: "เปิด workflow run ของ commit นี้ (ยังไม่ถึงขั้นอนุมัติหรือ CI ยังไม่ผ่าน)" };
  return null;
}

export function ciState(run: RunSummary | null | undefined): string {
  if (!run) return "unknown";
  const v = run.jobs?.verify;
  if (v?.conclusion === "success") return "success";
  if (v?.conclusion && v.conclusion !== "success") return "failed";
  if (v?.status === "in_progress" || v?.status === "queued") return "running";
  return run.conclusion === "failure" ? "failed" : "unknown";
}

export function reasonList(c: Classification | undefined): string[] {
  const seen = new Set<string>();
  for (const r of c?.reasons ?? []) seen.add(`${r.reason ?? r.rule ?? "?"}${r.path && r.path !== "*" ? ` — ${r.path}` : ""}`);
  return [...seen].slice(0, 12);
}

export function filterRecords(rows: DeployRecord[], q: string, mode: string, result: string): DeployRecord[] {
  const n = q.trim().toLowerCase();
  return rows.filter((r) => (!mode || r.mode === mode) && (!result || r.result === result) &&
    (!n || [r.commit, r.release_id, String(r.run_id ?? ""), r.failure, r.pr ? `#${r.pr}` : "", r.approval?.approver, r.classification?.decision]
      .some((v) => v?.toLowerCase().includes(n))));
}
