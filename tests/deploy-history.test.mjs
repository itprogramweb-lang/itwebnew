// Deployment history correlation (run: node --test tests/*.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHistory, previousProduction, failedStage, prNumber } from "../src/lib/infra/deployHistory.ts";

const c = (x) => x.repeat(40);
const at = (m) => `2026-01-01T00:${String(m).padStart(2, "0")}:00+07:00`;
const journal = [
  { at: at(30), event: "deploy_complete", commit: c("b"), release_id: "app-b" },
  { at: at(20), event: "deploy_start", commit: c("b"), run_id: "2", head_message: "Merge pull request #9 from x/y" },
  { at: at(12), event: "deploy_rejected", result: "stage_next_build_failed" },
  { at: at(10), event: "deploy_start", commit: c("a"), run_id: "1" },
  { at: at(15), event: "github_checked" },
];

test("a rejection without a commit belongs to the attempt that was open, newest first", () => {
  const rows = buildHistory(journal, [{ commit: c("b"), runId: 2, seconds: 499.7 }], false);
  assert.deepEqual(rows.map((r) => [r.commit, r.result]), [[c("b"), "success"], [c("a"), "failed"]]);
  assert.equal(rows[0].seconds, 500);
  assert.equal(rows[0].pr, 9);
  assert.equal(rows[1].stage, "Next.js build");
  assert.equal(rows[1].seconds, 120);
});

test("an unfinished attempt is running only while the controller runs", () => {
  const open = [{ at: at(1), event: "deploy_start", commit: c("a"), run_id: "1" }];
  assert.equal(buildHistory(open, [], true)[0].result, "running");
  assert.equal(buildHistory(open, [], false)[0].result, "unknown");
});

test("a manual rollback is its own row", () => {
  const rows = buildHistory([...journal, { at: at(40), event: "rollback_complete" }], [], false);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].result, "rolled_back");
});

test("previous production is the newest completed release, not the oldest or a rolled back one", () => {
  const history = [{ state: "complete", commit: c("d") }, { state: "complete", commit: c("c") }, { state: "complete", commit: c("b") }, { state: "rolled_back", commit: c("a") }];
  assert.equal(previousProduction(history, c("d")), c("c"));
  assert.equal(previousProduction([], c("d")), null);
});

test("unknown reasons stay unknown", () => {
  assert.equal(failedStage("something_new"), null);
  assert.equal(prNumber("no number here"), null);
});
