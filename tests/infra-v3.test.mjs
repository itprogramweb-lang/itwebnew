// Infrastructure Center V3: overview rules, Universal Domain Management helpers and domain-independent URLs.
import test from "node:test";
import assert from "node:assert/strict";
import { summarize, orderWidgets, groupStatus, moveId, rank } from "../src/frontend/infrastructure/overviewModel.ts";
import { draftProblems, previewImpact, toOrigin, samePolicy, withinSuffixes } from "../src/lib/infra/domainPolicy.ts";
import { browserSupabaseUrl, relativizeMedia, relativizeMediaUrl, supabaseStorageKey, siteOriginForHost } from "../src/lib/siteConfig.ts";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const c = (key, status) => ({ key, label: key, status, detail: "", source: "t", observedAt: null, ageSeconds: null });

test("summary is never 'all normal' with unchecked, stale or missing data", () => {
  const fresh = "2026-12-15T11:59:00Z";
  assert.equal(summarize([c("a", "healthy"), c("b", "healthy")], fresh, NOW).state, "ok");
  assert.equal(summarize([c("a", "healthy"), c("b", "stale")], fresh, NOW).state, "incomplete");
  assert.equal(summarize([c("a", "healthy"), c("b", "unknown")], fresh, NOW).state, "incomplete");
  assert.equal(summarize([c("a", "healthy")], "2026-12-15T11:50:00Z", NOW).state, "incomplete"); // telemetry older than 5 min
  assert.equal(summarize([c("a", "healthy")], null, NOW).state, "incomplete");
  assert.equal(summarize([], fresh, NOW).state, "incomplete");
  assert.equal(summarize([c("a", "degraded"), c("b", "stale")], fresh, NOW).state, "attention");
  assert.equal(summarize([c("a", "offline"), c("b", "degraded")], fresh, NOW).state, "failing");
  assert.equal(summarize([c("a", "awaiting_authorization")], fresh, NOW).state, "ok"); // waiting for the owner is not a fault
});

test("group status is the worst member and an empty group is unknown", () => {
  assert.equal(groupStatus([c("a", "healthy"), c("b", "degraded")]), "degraded");
  assert.equal(groupStatus([c("a", "stale"), c("b", "offline")]), "offline");
  assert.equal(groupStatus([]), "unknown");
  assert.ok(rank("offline") < rank("degraded") && rank("degraded") < rank("stale") && rank("stale") < rank("healthy"));
});

test("cards with problems move ahead of the saved order, which is otherwise kept", () => {
  const st = { g_a: "healthy", g_b: "offline", g_c: "degraded", g_d: "stale" };
  const out = orderWidgets(["topology", "g_a", "g_b", "g_c", "g_d", "activity"], (id) => st[id] ?? null);
  assert.deepEqual(out.map((x) => x.id), ["g_b", "g_c", "topology", "g_a", "g_d", "activity"]);
  assert.deepEqual(out.filter((x) => x.promoted).map((x) => x.id), ["g_b", "g_c"]);
  assert.deepEqual(moveId(["a", "b", "c", "d"], "d", "b"), ["a", "d", "b", "c"]);
  assert.deepEqual(moveId(["a", "b"], "x", "a"), ["a", "b"]);
});

test("domain drafts stay inside the approved suffixes and cannot switch IP off with an IP canonical", () => {
  const sfx = ["rmutt.ac.th"];
  assert.equal(toOrigin("SIT.rmutt.ac.th"), "https://sit.rmutt.ac.th");
  assert.equal(toOrigin("http://sit.rmutt.ac.th"), null);
  assert.equal(toOrigin("https://sit.rmutt.ac.th/path"), null);
  assert.equal(toOrigin("https://sit.rmutt.ac.th:8443"), null);
  assert.equal(toOrigin("https://u:p@sit.rmutt.ac.th"), null);
  assert.ok(withinSuffixes("https://www.it.rmutt.ac.th", sfx, []));
  assert.ok(!withinSuffixes("https://rmutt.ac.th.evil.test", sfx, []));
  assert.ok(!withinSuffixes("https://203.0.113.9", sfx, ["192.0.2.98"]));
  assert.deepEqual(draftProblems({ canonical: "https://sit.rmutt.ac.th", additional: ["https://192.0.2.98"], directIpAccess: true }, sfx, ["192.0.2.98"]), []);
  assert.equal(draftProblems({ canonical: "https://192.0.2.98", additional: [], directIpAccess: false }, sfx, ["192.0.2.98"]).length, 1);
  assert.equal(draftProblems({ canonical: "https://x.example.com", additional: [], directIpAccess: true }, sfx, []).length, 1);
  assert.ok(samePolicy({ canonical: "a", additional: ["b"], directIpAccess: true }, { canonical: "a", additional: ["b"], directIpAccess: true }));
});

test("change preview separates automatic, release and external work", () => {
  const cur = { canonical: "https://192.0.2.98", additional: ["https://sit.rmutt.ac.th"], directIpAccess: true };
  const ipOnly = previewImpact(cur, { ...cur, directIpAccess: false });
  assert.equal(ipOnly.automatic.length, 1);
  assert.deepEqual([ipOnly.release.length, ipOnly.external.length], [0, 0]);
  const move = previewImpact(cur, { canonical: "https://sit.rmutt.ac.th", additional: ["https://192.0.2.98"], directIpAccess: true });
  assert.ok(move.canonicalChanged && move.release.length === 1);
  assert.equal(move.urls.lineCallback, "https://sit.rmutt.ac.th/api/account/line/callback");
  assert.ok(move.external.some((x) => x.includes("LINE Developers Console")));
});

test("the browser uses the gateway on the origin it is on, only when the gateway is the site's own origin", () => {
  const ip = "https://192.0.2.98";
  assert.equal(browserSupabaseUrl(ip, ip, { origin: "https://sit.rmutt.ac.th", protocol: "https:" }, true), "https://sit.rmutt.ac.th");
  assert.equal(browserSupabaseUrl(ip, ip, { origin: ip, protocol: "https:" }, true), ip);
  assert.equal(browserSupabaseUrl("https://abc.supabase.co", ip, { origin: "https://sit.rmutt.ac.th", protocol: "https:" }, true), "https://abc.supabase.co");
  assert.equal(browserSupabaseUrl("http://127.0.0.1:18999", "http://127.0.0.1:3000", { origin: "http://127.0.0.1:3000", protocol: "http:" }, true), "http://127.0.0.1:18999");
  assert.equal(browserSupabaseUrl(ip, ip, null, true), ip);
  assert.equal(browserSupabaseUrl(ip, ip, { origin: "http://sit.rmutt.ac.th", protocol: "http:" }, true), ip);
  // The session cookie keeps the name derived from the configured URL, whatever origin is used.
  assert.equal(supabaseStorageKey(ip), "sb-192-auth-token");
});

test("passwords keep going to the configured HTTPS gateway unless the domain is declared encrypted to the origin", () => {
  const ip = "https://192.0.2.98", here = { origin: "https://sit.rmutt.ac.th", protocol: "https:" };
  assert.equal(browserSupabaseUrl(ip, ip, here), ip);
  assert.equal(browserSupabaseUrl(ip, ip, here, false), ip);
});

test("stored media links become root-relative only for the site's own gateway", () => {
  const env = { NEXT_PUBLIC_SITE_URL: "https://192.0.2.98", NEXT_PUBLIC_SUPABASE_URL: "https://192.0.2.98", ADDITIONAL_SITE_ORIGINS: "https://sit.rmutt.ac.th" };
  const abs = "https://192.0.2.98/storage/v1/object/public/site-media/news/a.jpg";
  assert.equal(relativizeMediaUrl(abs, env), "/storage/v1/object/public/site-media/news/a.jpg");
  assert.equal(relativizeMediaUrl("https://sit.rmutt.ac.th/storage/v1/object/public/x.png", env), "/storage/v1/object/public/x.png");
  assert.equal(relativizeMediaUrl("https://evil.test/storage/v1/object/public/x.png", env), "https://evil.test/storage/v1/object/public/x.png");
  assert.equal(relativizeMediaUrl("https://192.0.2.98/storage/v1/object/sign/x.png", env), "https://192.0.2.98/storage/v1/object/sign/x.png");
  const html = `<p><img src="${abs}"></p>`;
  assert.deepEqual(relativizeMedia({ rows: [{ image_url: abs, body: html, n: 1, ok: true, none: null }] }, env),
    { rows: [{ image_url: "/storage/v1/object/public/site-media/news/a.jpg", body: '<p><img src="/storage/v1/object/public/site-media/news/a.jpg"></p>', n: 1, ok: true, none: null }] });
  // A separate (hosted) gateway is never rewritten: a relative link would point at the wrong server.
  assert.equal(relativizeMediaUrl("https://abc.supabase.co/storage/v1/object/public/x.png", { ...env, NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }), "https://abc.supabase.co/storage/v1/object/public/x.png");
});

test("a visitor's host only selects among configured origins", () => {
  const env = { NEXT_PUBLIC_SITE_URL: "https://192.0.2.98", ADDITIONAL_SITE_ORIGINS: "https://sit.rmutt.ac.th" };
  assert.equal(siteOriginForHost("sit.rmutt.ac.th", env), "https://sit.rmutt.ac.th");
  assert.equal(siteOriginForHost("evil.test", env), "https://192.0.2.98");
});

test("domain policy operations are allowlisted and every change needs a fresh MFA", async () => {
  const { isReadOp, isActionOp, FRESH_MFA_OPS } = await import("../src/lib/infra/policy.ts");
  assert.ok(isReadOp("domain.policy") && !isActionOp("domain.policy"));
  for (const op of ["domain.policy.save", "domain.policy.apply", "domain.policy.rollback", "domain.policy.attest"]) {
    assert.ok(isActionOp(op) && !isReadOp(op), op);
    assert.ok(FRESH_MFA_OPS.has(op), op);
  }
  // no free-form operation sneaks in through the new names
  for (const op of ["domain.policy.exec", "domain.policy.write", "nginx.reload", "domain.policy.save "]) assert.ok(!isActionOp(op) && !isReadOp(op), op);
});
