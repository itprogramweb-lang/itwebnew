// Domain & HTTPS page view model (run: node --test tests/*.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { certLife, connectionText, domainRows, groupSteps, historyRows, httpsState, onOrigin, proxyRouteState, publicUrl, renewalSummary, servedBy, serviceGroups, WIZARD_GROUPS } from "../src/lib/infra/domainView.ts";
import { wizardSteps } from "../src/lib/infra/domainWizard.ts";

const H = 3600_000;
const now = Date.parse("2026-12-15T00:00:00Z");
const cert = { state: "available", issuer: "Let's Encrypt", notBefore: new Date(now - 36 * H).toISOString(), expiresAt: new Date(now + 108 * H).toISOString(), remainingHours: 108, ipSan: true, chainTrusted: true, listener: true,
  renewal: [{ timer: "itweb-certbot-renew.timer", label: "r", last: "2026-12-14T12:00:00Z", next: "2026-12-15T12:00:00Z", lastResult: "success", active: true },
    { timer: "itweb-cert-expiry-check.timer", label: "e", last: null, next: null, lastResult: "", active: true }] };

test("wizard groups keep all 16 steps exactly once, in the original order", () => {
  const ids = WIZARD_GROUPS.flatMap((g) => g.steps);
  const steps = wizardSteps({ domain: "", approvedSuffixes: ["dept.example"], approvedEndpoints: [], certificateStaging: false, confirmed: {} });
  assert.equal(WIZARD_GROUPS.length, 5);
  assert.deepEqual(ids, steps.map((s) => s.id));
  assert.equal(new Set(ids).size, 16);
  assert.deepEqual(groupSteps(steps).missing, []);
});

test("a group is done only when every step in it is proven by the system", () => {
  const steps = wizardSteps({ domain: "a.dept.example", approvedSuffixes: ["dept.example"], approvedEndpoints: [], certificateStaging: false, confirmed: { approval: true } });
  const g = groupSteps(steps).groups;
  assert.equal(g[0].state, "action");           // register still to do
  assert.equal(g[1].state, "blocked");          // no approved endpoint
  assert.equal(g[3].state, "blocked");          // activation blocked even with the local approval tick
  assert.notEqual(g[3].state, "done");
});

test("planned domains are labelled as plan and never active; detected ones win over the plan", () => {
  const rows = domainRows({ site: "https://192.0.2.98", nginx: [{ domain: "192.0.2.98" }], managed: [], cert, endpoints: [], websiteStatus: "healthy" });
  const ip = rows.find((r) => r.name === "192.0.2.98");
  assert.equal(ip.kind, "active");
  assert.equal(ip.status.label, "ออนไลน์");
  const sit = rows.find((r) => r.name === "sit.rmutt.ac.th");
  assert.equal(sit.source, "plan");
  assert.notEqual(sit.status.tone, "healthy");
  assert.equal(sit.url, null);
  const registered = domainRows({ site: "https://192.0.2.98", nginx: [], managed: [{ domain: "sit.rmutt.ac.th", role: "primary", status: "pending_dns", activatedAt: null }], cert, endpoints: [], websiteStatus: null });
  const r = registered.filter((x) => x.name === "sit.rmutt.ac.th");
  assert.equal(r.length, 1);
  assert.equal(r[0].source, "detected");
  assert.equal(r[0].kind, "pending");
});

test("the active address follows the configured site URL, not a fixed IP", () => {
  const rows = domainRows({ site: "https://sit.rmutt.ac.th", nginx: [{ domain: "192.0.2.98" }, { domain: "sit.rmutt.ac.th" }], managed: [], cert, endpoints: [], websiteStatus: "healthy" });
  assert.equal(rows[0].name, "sit.rmutt.ac.th");
  assert.equal(rows[0].kind, "active");
  assert.equal(rows.find((r) => r.name === "192.0.2.98").kind, "serving");
});

test("HTTPS is reported safe only with a trusted chain and a listener", () => {
  assert.equal(httpsState(cert).tone, "healthy");
  assert.equal(httpsState({ ...cert, chainTrusted: false }).tone, "offline");
  assert.equal(httpsState({ ...cert, listener: false }).tone, "offline");
  assert.equal(httpsState({ ...cert, remainingHours: 20 }).tone, "degraded");
  assert.equal(httpsState(undefined).tone, "unknown");
});

test("certificate life comes from its own dates", () => {
  assert.equal(Math.round(certLife(cert, now).pct), 75);
  assert.equal(certLife({ ...cert, notBefore: undefined }, now), null);
  assert.equal(certLife(cert, now + 200 * H).pct, 0);
});

test("a successful renewal check is kept apart from issuing", () => {
  const r = renewalSummary(cert);
  assert.equal(r.tone, "healthy");
  assert.equal(r.issuedAt, cert.notBefore);
  assert.equal(renewalSummary({ ...cert, renewal: [] }).tone, "unknown");
  assert.equal(renewalSummary({ ...cert, renewal: [{ ...cert.renewal[0], lastResult: "failed" }] }).tone, "degraded");
});

test("VIP holder is read from the broker topology, else unknown", () => {
  assert.equal(servedBy([{ from: "vip", label: "ถือ VIP: PRIMARY" }]), "PRIMARY");
  assert.equal(servedBy([{ from: "vip", label: "ถือ VIP: ไม่ใช่ PRIMARY" }]), "other");
  assert.equal(servedBy([]), null);
});

test("service data: real URLs only, unset services say so, private URLs are hidden", () => {
  const groups = serviceGroups({ site: "https://192.0.2.98/", lineCallback: "https://192.0.2.98/api/account/line/callback", lineWebhook: "https://192.0.2.98/api/line/webhook",
    items: [{ id: "line_login", exists: false, enabled: false, missing: [], lastTest: null }], smtpAuth: { configured: false }, supabaseUrl: "http://127.0.0.1:18569", dns: null, dnsNote: "x" });
  const g = Object.fromEntries(groups.map((x) => [x.id, x]));
  assert.equal(g.line_login.state.label, "ยังไม่ได้ตั้งค่า");
  assert.equal(g.line_login.rows[0].value, "https://192.0.2.98/api/account/line/callback");
  assert.equal(g.website.rows[2].value, "192.0.2.98");
  assert.equal(g.supabase.rows[1].value, "https://192.0.2.98/reset-password");
  assert.equal(g.supabase.rows[2].value, null);
  assert.equal(g.gemini.rows[0].value, null);
  const text = connectionText(groups);
  assert.match(text, /Callback URL: https:\/\/192\.0\.2\.98\/api\/account\/line\/callback/);
  assert.doesNotMatch(text, /127\.0\.0\.1|undefined|null/);
  for (const bad of ["http://x.example", "https://10.0.0.1", "https://u:p@x.example", "https://x.example/?token=1", "https://localhost"]) assert.equal(publicUrl(bad), null, bad);
});

test("a saved LINE callback overrides the default; secret fields are never read", () => {
  const groups = serviceGroups({ site: "https://a.example", lineCallback: "https://a.example/api/account/line/callback", lineWebhook: null,
    items: [{ id: "line_login", exists: true, enabled: true, missing: [], lastTest: { ok: true }, fields: [{ key: "callback_url", value: "https://b.example/api/account/line/callback" }, { key: "channel_secret", value: "SHOULD-NOT-APPEAR", secret: true }] }],
    smtpAuth: null, supabaseUrl: null, dns: [{ type: "A", name: "w.a.example", value: "192.0.2.10", ttl: 300 }], dnsNote: "" });
  assert.equal(groups.find((x) => x.id === "line_login").rows[0].value, "https://b.example/api/account/line/callback");
  const text = connectionText(groups);
  assert.doesNotMatch(text, /SHOULD-NOT-APPEAR/);
  assert.match(text, /Record Type: A\nHost \/ Name: w\.a\.example\nValue \/ Target: 192\.0\.2\.10\nTTL: 300/);
});

test("history rows come from broker audit titles; nothing is invented", () => {
  const rows = historyRows([
    { at: "2026-12-14T01:00:00Z", title: "domain.add — ok", detail: "โดย s***@x.invalid {\"domain\": \"w.dept.example\"}" },
    { at: "2026-12-14T02:00:00Z", title: "domain.activate — failed", detail: "โดย - {\"job\": \"1\", \"error\": \"dns\"}" },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].activity, "เปิดใช้โดเมน");
  assert.equal(rows[0].actor, null);
  assert.equal(rows[0].outcome.label, "ไม่สำเร็จ");
  assert.equal(rows[0].detail, "ข้อผิดพลาด: dns");
  assert.equal(rows[1].domain, "w.dept.example");
  assert.equal(rows[1].actor, "s***@x.invalid");
  assert.deepEqual(historyRows([]), []);
});

// ---------------------------------------------------------------- reverse proxy / WAF (synthetic names from documentation ranges)
const route = { ok: true, status: 307, location: "https://www.dept.example/login", locationHost: "www.dept.example", redirectsToIp: false, staysOnDomain: true,
  servedByCurrentRelease: true, edgeAddress: "192.0.2.95", edgeCertificate: { issuer: "Let's Encrypt", names: ["www.dept.example"], expiresAt: "2027-03-05T00:00:00Z", remainingHours: 1900 } };
const proxied = { domain: "www.dept.example", configured: true, trustedPeers: ["192.0.2.93/32"], originScheme: "http", originEncrypted: false, dnsPointsElsewhere: true, route, status: "healthy" };

test("a domain reached through the WAF is listed once as proxy, with the WAF certificate and the unencrypted hop named", () => {
  const rows = domainRows({ site: "https://203.0.113.10", nginx: [{ domain: "203.0.113.10" }, { domain: "www.dept.example" }], managed: [], cert,
    endpoints: [{ ipv4: "203.0.113.10" }], websiteStatus: "healthy", plan: [{ domain: "www.dept.example", kind: "primary", intent: "แผน" }], proxied: [proxied] });
  const r = rows.filter((x) => x.name === "www.dept.example");
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, "proxy");
  assert.equal(r[0].status.tone, "healthy");
  assert.match(r[0].https.label, /WAF/);
  assert.match(r[0].note, /ไม่เข้ารหัส/);
  assert.equal(rows.find((x) => x.name === "203.0.113.10").kind, "active");
});

test("the proxy route state says plainly when visitors are still sent to the IP, or the route fails", () => {
  assert.equal(proxyRouteState(proxied).tone, "healthy");
  assert.equal(proxyRouteState({ ...proxied, route: { ...route, ok: false, redirectsToIp: true, locationHost: "203.0.113.10" } }).label, "ยังถูกเปลี่ยนไปเลข IP");
  assert.equal(proxyRouteState({ ...proxied, route: { ok: false, error: "tls_verify_failed" } }).tone, "offline");
  assert.equal(proxyRouteState({ ...proxied, route: { ...route, servedByCurrentRelease: false } }).tone, "degraded");
  assert.equal(proxyRouteState({ ...proxied, configured: false }).tone, "not_configured");
});

test("services show the extra LINE and Supabase values for a proxied domain next to the current ones", () => {
  const g = serviceGroups({ site: "https://203.0.113.10", lineCallback: "https://203.0.113.10/api/account/line/callback", lineWebhook: "https://203.0.113.10/api/line/webhook",
    items: [], smtpAuth: null, supabaseUrl: null, dns: null, dnsNote: "", viaProxy: ["www.dept.example"] });
  const rows = (id) => g.find((x) => x.id === id).rows;
  assert.equal(rows("line_login")[0].value, "https://203.0.113.10/api/account/line/callback");
  assert.equal(rows("line_login")[1].value, "https://www.dept.example/api/account/line/callback");
  assert.equal(rows("line_messaging")[1].value, "https://www.dept.example/api/line/webhook");
  assert.ok(rows("supabase").some((r) => r.value === "https://www.dept.example/**"));
  assert.ok(!rows("supabase").some((r) => r.value === "*" || r.value?.includes("*.")), "never a wildcard host");
  assert.equal(onOrigin("https://203.0.113.10/x?y=1", "bad domain"), null);
});
