// Which network sources may reach the management gateway authorization check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAuthorizedManagementSource as allowed } from "../src/lib/managementAccess.ts";

test("nothing is allowed until a source is configured", () => {
  assert.equal(allowed("127.0.0.1", "", false), false);
  assert.equal(allowed("192.0.2.10", "", true), false);
});

test("loopback tunnels only when enabled, CIDRs only when they match", () => {
  for (const loopback of ["127.0.0.1", "127.8.8.8", "::1", "::ffff:127.0.0.1"]) assert.equal(allowed(loopback, "", true), true, loopback);
  assert.equal(allowed("192.0.2.10", "192.0.2.0/24 2001:db8::/32", false), true);
  assert.equal(allowed("2001:db8::5", "192.0.2.0/24,2001:db8::/32", false), true);
  assert.equal(allowed("198.51.100.1", "192.0.2.0/24", false), false);
});

test("malformed input is refused", () => {
  for (const source of ["", "localhost", "127.0.0.1, 192.0.2.1", "999.1.1.1"]) assert.equal(allowed(source, "0.0.0.0/0", true), false, source);
  assert.equal(allowed("192.0.2.10", "192.0.2.0/33 junk", false), false);
});
