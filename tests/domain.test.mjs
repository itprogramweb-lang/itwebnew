import { test } from "node:test";
import assert from "node:assert/strict";
import { wizardSteps, redirectPreview, validDomain } from "../src/lib/infra/domainWizard.ts";
import { canonicalSiteUrl, configuredSiteOrigin, siteOriginForHost, trustedOrigins, FALLBACK_SITE_URL } from "../src/lib/siteConfig.ts";

test("canonical URL ignores unsafe values", () => {
  for (const bad of ["http://a.example", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://x.vercel.app", "https://u:p@a.example", "nonsense", ""]) {
    assert.equal(configuredSiteOrigin({ NEXT_PUBLIC_SITE_URL: bad }), undefined, bad);
  }
  assert.equal(canonicalSiteUrl({}), FALLBACK_SITE_URL);
  assert.equal(canonicalSiteUrl({ NEXT_PUBLIC_SITE_URL: "http://x", SITE_URL: "https://new.example/path/" }), "https://new.example");
});

test("extra origins must be public https; configured ones are kept", () => {
  assert.deepEqual(trustedOrigins({ SITE_URL: "https://a.example", ADDITIONAL_SITE_ORIGINS: "https://b.example, http://c.example,https://localhost, junk" }), ["https://a.example", "https://b.example"]);
  assert.deepEqual(trustedOrigins({}), []);
});

const base = { domain: "it.dept.example", approvedSuffixes: ["dept.example"], approvedEndpoints: [{ ipv4: "192.0.2.10" }], certificateStaging: false, confirmed: {} };
const check = { status: "healthy", checks: { aMatchesEndpoint: true, noUnexpectedAAAA: true, caaAllowsLetsEncrypt: true }, tls: { ok: true }, instructions: { ready: true }, compatibility: [{ item: "x", ready: false, action: "y" }] };
const ha = ["website", "secondary", "replication", "certificate"].map((key) => ({ key, status: "healthy" }));
const state = (input, id) => wizardSteps(input).find((s) => s.id === id).state;

test("sixteen steps, and nothing is done without evidence", () => {
  const steps = wizardSteps({ ...base, domain: "" });
  assert.equal(steps.length, 16);
  assert.equal(steps.filter((s) => s.state === "done").length, 0);
});

test("domain scope is enforced", () => {
  assert.ok(validDomain("a.dept.example", ["dept.example"]));
  for (const d of ["evildept.example", "dept.example.attacker.test", "-a.dept.example", "a..dept.example", "1.2.3.4"]) assert.ok(!validDomain(d, ["dept.example"]), d);
});

test("activation needs registration, DNS and approval; registration alone is not active", () => {
  const registered = { ...base, managed: { domain: base.domain, role: "alias", status: "pending_dns", activatedAt: null }, check, ha };
  assert.equal(state(registered, "activate"), "blocked");
  assert.equal(state(registered, "health"), "waiting");
  assert.equal(state({ ...registered, confirmed: { approval: true } }, "activate"), "action");
  assert.equal(state({ ...registered, confirmed: { approval: true }, check: { ...check, status: "degraded" } }, "activate"), "blocked");
  assert.equal(state({ ...base, approvedEndpoints: [], check }, "records"), "blocked");
});

test("unhealthy HA blocks readiness; human confirmations are labelled manual", () => {
  assert.equal(state({ ...base, ha: [{ key: "replication", status: "degraded" }] }, "ha"), "blocked");
  assert.equal(state({ ...base, confirmed: { test: true } }, "test"), "manual");
});

test("redirect preview refuses anything that is not a pair of different host names", () => {
  assert.match(redirectPreview("old.example", "new.example"), /return 302 https:\/\/new\.example\$request_uri;/);
  for (const [a, b] of [["old.example", "old.example"], ["a; return 200", "b.example"], ["a.example", "b.example\nserver {"], [undefined, "b.example"]]) {
    assert.equal(redirectPreview(a, b), null);
  }
});

test("a redirect stays on an approved host and never follows an unapproved Host header", () => {
  const env = { NEXT_PUBLIC_SITE_URL: "https://203.0.113.10", ADDITIONAL_SITE_ORIGINS: "https://it.example.ac.th" };
  assert.equal(siteOriginForHost("it.example.ac.th", env), "https://it.example.ac.th");
  assert.equal(siteOriginForHost("IT.example.ac.th:443", env), "https://it.example.ac.th");
  for (const host of ["evil.example", "it.example.ac.th.evil.example", "it.example.ac.th:8443", "", null]) {
    assert.equal(siteOriginForHost(host, env), "https://203.0.113.10", String(host));
  }
  assert.equal(siteOriginForHost("evil.example", {}), undefined);
});
