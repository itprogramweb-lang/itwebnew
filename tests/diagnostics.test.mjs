import { test } from "node:test";
import assert from "node:assert/strict";
import { diagnose } from "../src/lib/infra/diagnostics.ts";

const keys = ["website", "certificate", "postgres", "supabase", "replication", "secondary", "storage_sync", "backup", "offhost_backup", "deployment"];
const healthy = () => ({ components: keys.map((key) => ({ key, label: key, status: "healthy", ageSeconds: 10 })), latest: { app_ms: 100, cpu: 10, mem: 20, disk: 30 } });
const of = (o, id) => diagnose(o).find((f) => f.id === id);

test("all healthy is reported as no signal", () => {
  assert.deepEqual([...new Set(diagnose(healthy()).map((f) => f.verdict))], ["ok"]);
});

test("no data is unknown, never healthy", () => {
  assert.deepEqual([...new Set(diagnose({ components: [] }).map((f) => f.verdict))], ["unknown"]);
});

test("problems sort first and carry the evidence", () => {
  const o = healthy();
  Object.assign(o.components[0], { status: "offline", detail: "HTTP 502" });
  o.latest.disk = 99;
  const found = diagnose(o);
  assert.deepEqual(found.slice(0, 2).map((f) => f.id).sort(), ["disk", "website"]);
  assert.match(of(o, "website").evidence[0], /HTTP 502/);
});

test("stale backup is a problem; stale monitoring data is unknown", () => {
  const o = healthy();
  o.components.find((c) => c.key === "backup").status = "stale";
  assert.equal(of(o, "backup").verdict, "problem");
  const s = healthy();
  s.components.find((c) => c.key === "replication").ageSeconds = 100_000;
  assert.equal(of(s, "replication").verdict, "unknown");
});
