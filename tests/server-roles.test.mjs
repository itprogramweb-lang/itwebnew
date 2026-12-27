// Which server is active comes from the databases; a server that cannot be reached is "unknown", never a default.
import test from "node:test";
import assert from "node:assert/strict";
import { flowsFromB, readingAt, roleText, serverState, writerSummary, yesNo } from "../src/lib/infra/serverRoles.ts";

const up = (role, holdsVip = false) => ({ role, reachable: true, holdsVip });
const roles = (activeWriter, a, b) => ({ activeWriter, a, b });

test("the active server follows the reported role, not its name", () => {
  const switched = roles("SECONDARY", up("standby"), up("active", true));
  assert.deepEqual(writerSummary(switched), { status: "healthy", label: "Server B" });
  assert.match(roleText(serverState(switched, "b")), /Active/);
  assert.match(roleText(serverState(switched, "a")), /Standby/);
  assert.equal(flowsFromB(switched), true);
  assert.equal(writerSummary(roles("PRIMARY", up("active", true), up("standby"))).label, "Server A");
});

test("two writers is an alarm; no answer is unknown, never healthy", () => {
  assert.equal(writerSummary(roles("CONFLICT", up("active"), up("active"))).status, "offline");
  for (const none of [undefined, null, roles("UNKNOWN", up("unknown"), up("unknown"))]) assert.equal(writerSummary(none).status, "unknown");
  assert.match(roleText(serverState(undefined, "b")), /ติดต่อไม่ได้/);
  assert.deepEqual([yesNo(true), yesNo(false), yesNo(null), yesNo(undefined)], ["ใช่", "ไม่", "ไม่ทราบ", "ไม่ทราบ"]);
});

test("a missing age gives no time instead of a RangeError (HA page, 2026-12-27)", () => {
  assert.equal(readingAt("2026-12-27T07:14:52+00:00", undefined), null);
  assert.equal(readingAt("2026-12-27T07:14:52+00:00", null), null);
  assert.equal(readingAt(undefined, 5), null);
  assert.equal(readingAt("2026-12-27T07:14:52+00:00", 52), "2026-12-27T07:14:00.000Z");
});
