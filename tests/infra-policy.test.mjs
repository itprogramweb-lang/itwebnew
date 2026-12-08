// Unit tests for the Infrastructure Command Center API policy (run: node --test tests/).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_OPS, FRESH_MFA_OPS, READ_OPS, decodeJwtClaims, hasAal2, isActionOp, isAllowedOrigin, isFreshTotp, isPlausibleDomain, isReadOp, parseArgs,
} from "../src/lib/infra/policy.ts";

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => `${b64u({ alg: "HS256" })}.${b64u(claims)}.sig`;
const NOW = 1_800_000_000;

test("read and action ops are disjoint allowlists", () => {
  for (const op of READ_OPS) assert.equal(isActionOp(op), false, op);
  for (const op of ACTION_OPS) assert.equal(isReadOp(op), false, op);
  for (const op of ["exec", "sql", "shell", "file.read", "failover", "vip.move", "restore.apply", "../overview", "overview ", ""]) {
    assert.equal(isReadOp(op) || isActionOp(op), false, op);
  }
});

test("every mutating action except ack/telemetry needs fresh MFA", () => {
  for (const op of ACTION_OPS) {
    const expected = !["incident.ack", "telemetry.refresh"].includes(op);
    assert.equal(FRESH_MFA_OPS.has(op), expected, op);
  }
});

test("decodeJwtClaims handles malformed tokens", () => {
  assert.equal(decodeJwtClaims("abc"), null);
  assert.equal(decodeJwtClaims("a.b"), null);
  assert.equal(decodeJwtClaims("a.!!!.c"), null);
  assert.equal(decodeJwtClaims(`x.${Buffer.from("[1,2]").toString("base64url")}.y`), null);
  assert.equal(decodeJwtClaims(`x.${"A".repeat(9000)}.y`), null);
  assert.deepEqual(decodeJwtClaims(jwt({ sub: "u", aal: "aal2" })), { sub: "u", aal: "aal2" });
});

test("aal and TOTP freshness", () => {
  assert.equal(hasAal2(null), false);
  assert.equal(hasAal2({ aal: "aal1" }), false);
  assert.equal(hasAal2({ aal: "aal2" }), true);
  const fresh = { aal: "aal2", amr: [{ method: "password", timestamp: NOW - 10 }, { method: "totp", timestamp: NOW - 60 }] };
  assert.equal(isFreshTotp(fresh, NOW), true);
  assert.equal(isFreshTotp({ ...fresh, aal: "aal1" }, NOW), false, "aal1 never fresh");
  assert.equal(isFreshTotp({ aal: "aal2", amr: [{ method: "totp", timestamp: NOW - 901 }] }, NOW), false, "older than 15 min");
  assert.equal(isFreshTotp({ aal: "aal2", amr: [{ method: "totp", timestamp: NOW + 3600 }] }, NOW), false, "future timestamp");
  assert.equal(isFreshTotp({ aal: "aal2", amr: [{ method: "password", timestamp: NOW }] }, NOW), false, "password only");
  assert.equal(isFreshTotp({ aal: "aal2", amr: [{ method: "totp", timestamp: "now" }] }, NOW), false, "non-numeric");
  assert.equal(isFreshTotp({ aal: "aal2", amr: "totp" }, NOW), false);
});

test("parseArgs accepts only small flat objects", () => {
  assert.deepEqual(parseArgs(undefined), {});
  assert.deepEqual(parseArgs(""), {});
  assert.deepEqual(parseArgs('{"range":"24h","page":2,"x":true}'), { range: "24h", page: 2, x: true });
  assert.deepEqual(parseArgs({ thresholds: { cpu_pct: 80 } }), { thresholds: { cpu_pct: 80 } });
  assert.equal(parseArgs("not json"), null);
  assert.equal(parseArgs("[1]"), null);
  assert.equal(parseArgs('{"a":{"b":1}}'), null, "nested object");
  assert.equal(parseArgs('{"a":[1]}'), null, "array value");
  assert.equal(parseArgs('{"__proto__":{"x":1}}'), null, "prototype key");
  assert.equal(parseArgs('{"1a":1}'), null, "bad key");
  assert.equal(parseArgs({ thresholds: { cpu_pct: "90" } }), null, "string threshold");
  assert.equal(parseArgs({ thresholds: { "Bad-Key": 1 } }), null);
  assert.equal(parseArgs({ q: "x".repeat(256) }), null, "long string");
  assert.equal(parseArgs("{" + '"a":1,'.repeat(400) + '"b":1}'), null, "too long");
});

test("origin check for state-changing requests", () => {
  assert.equal(isAllowedOrigin(null, "example.org", []), false);
  assert.equal(isAllowedOrigin("null", "example.org", []), false);
  assert.equal(isAllowedOrigin("https://example.org", "example.org", []), true);
  assert.equal(isAllowedOrigin("https://evil.example", "example.org", []), false);
  assert.equal(isAllowedOrigin("https://example.org.evil.example", "example.org", []), false);
  assert.equal(isAllowedOrigin("https://203.0.113.5", "example.org", ["https://203.0.113.5"]), true);
  assert.equal(isAllowedOrigin("javascript:alert(1)", "example.org", []), false);
});

test("domain syntax pre-check", () => {
  for (const d of ["it.rmutt.ac.th", "www.it.rmutt.ac.th", "xn--12c1fe0br.rmutt.ac.th"]) assert.equal(isPlausibleDomain(d), true, d);
  for (const d of ["", "a.b", "203.158.101.98", "evil..rmutt.ac.th", "-x.rmutt.ac.th", "a b.rmutt.ac.th", "x.rmutt.ac.th/../", "x;rm -rf /.ac.th", "ไทย.rmutt.ac.th"]) {
    assert.equal(isPlausibleDomain(d), false, d);
  }
});

test("relative time never shows near-future for fresh data", async () => {
  const { fmtRelative } = await import("../src/frontend/infrastructure/format.ts");
  const now = 1_800_000_000_000;
  assert.equal(fmtRelative(now + 2000, now), "เมื่อสักครู่");
  assert.equal(fmtRelative(now - 2000, now), "เมื่อสักครู่");
  assert.equal(fmtRelative(now - 60_000, now), "1 นาทีที่แล้ว");
  assert.equal(fmtRelative(now + 3_600_000, now), "อีก 1 ชั่วโมง");
  assert.equal(fmtRelative(null, now), "—");
});
