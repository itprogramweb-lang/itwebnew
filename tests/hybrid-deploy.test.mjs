// Hybrid deploy view model (run: node --test tests/*.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalTarget, phaseOf, ciState, filterRecords, reasonList, OWNER_ACCOUNT_NOTICE } from "../src/lib/infra/hybridDeploy.ts";

const repo = "itprogramweb-lang/itwebnew";
const run = (o = {}) => ({ id: 77, number: 9, url: `https://github.com/${repo}/actions/runs/77`, status: "waiting", conclusion: null,
  jobs: { verify: { status: "completed", conclusion: "success" }, attest_candidate_release: { status: "waiting", conclusion: null } }, ...o });

test("waiting manual release links straight to its own run, not GitHub home or the Actions list", () => {
  const t = approvalTarget({ result: "waiting_for_release_authorization: approve", latest_run: run() }, repo);
  assert.equal(t.url, `https://github.com/${repo}/actions/runs/77`);
  assert.equal(t.kind, "run");
});

test("auto run refused by the trusted classifier points to the manual dispatch page", () => {
  const t = approvalTarget({ result: "waiting_for_release_authorization: manual approval required by the trusted classifier (run ...)",
    latest_run: run({ status: "completed", conclusion: "success", jobs: { verify: { conclusion: "success" }, attest_candidate_auto: { conclusion: "success" } } }) }, repo);
  assert.equal(t.kind, "dispatch");
  assert.match(t.url, /actions\/workflows\/deploy-candidate\.yml$/);
});

test("no approval target when nothing waits", () => {
  assert.equal(approvalTarget({ result: "up_to_date" }, repo), null);
  assert.equal(approvalTarget({ result: "rejected: stage_next_build_failed" }, repo), null);
});

test("phases never invent success", () => {
  assert.equal(phaseOf({ result: "up_to_date" }, false), "successful");
  assert.equal(phaseOf({ result: "waiting_for_release_authorization: x", latest_run: run() }, false), "waiting_approval");
  assert.equal(phaseOf({ result: "waiting_for_release_authorization: x", latest_run: run({ conclusion: "failure" }) }, false), "blocked");
  assert.equal(phaseOf({ result: "waiting_for_release_authorization: x", unauthorized_approvals: ["x"], latest_run: run() }, false), "rejected");
  assert.equal(phaseOf({ result: "rejected: classification_blocked" }, false), "blocked");
  assert.equal(phaseOf({ result: "rejected: post_activation_health" }, false), "rolled_back");
  assert.equal(phaseOf({ result: "rejected: artifact_digest_mismatch" }, false), "failed");
  assert.equal(phaseOf({ result: "anything" }, true), "deploying");
  assert.equal(phaseOf({}, false), "unknown");
});

test("ci state from the verify job", () => {
  assert.equal(ciState(run()), "success");
  assert.equal(ciState(run({ jobs: { verify: { conclusion: "failure" } } })), "failed");
  assert.equal(ciState(null), "unknown");
});

test("owner notice is the exact text the owner asked for", () => {
  assert.equal(OWNER_ACCOUNT_NOTICE, "รายการนี้จำเป็นต้องอนุมัติผ่าน GitHub กรุณาเข้าสู่ระบบด้วยบัญชี GitHub เจ้าของของสาขาที่ใช้อีเมล IT ไม่ใช่บัญชีส่วนตัว เนื่องจากบัญชีอื่นอาจไม่มีสิทธิ์อนุมัติ");
});

test("record search and filters", () => {
  const rows = [{ deployment_id: "1", commit: "a".repeat(40), mode: "auto", result: "success", pr: 21 },
    { deployment_id: "2", commit: "b".repeat(40), mode: "manual", result: "failed", failure: "stage_next_build_failed", approval: { status: "approved", approver: "itprogramweb-lang" } }];
  assert.equal(filterRecords(rows, "#21", "", "").length, 1);
  assert.equal(filterRecords(rows, "", "manual", "").length, 1);
  assert.equal(filterRecords(rows, "itprogramweb", "", "failed")[0].deployment_id, "2");
  assert.deepEqual(reasonList({ reasons: [{ path: "src/lib/a.ts", reason: "API", rule: "api_server" }, { path: "*", reason: "history_not_linear" }] }),
    ["API — src/lib/a.ts", "history_not_linear"]);
});
