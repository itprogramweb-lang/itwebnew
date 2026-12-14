// Connection settings validation (run: node --test tests/*.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConnection, missingFields, connectionState, CONNECTIONS } from "../src/lib/integrations/connectionsPolicy.ts";

const hosts = ["203.158.101.98", "sit.rmutt.ac.th"];
const empty = { plain: {}, secretKeys: [] };

test("secrets are write-only: empty keeps the stored value, new value is returned separately", () => {
  const r = validateConnection("brevo", { api_key: "", sender_email: "it@rmutt.ac.th" }, { plain: {}, secretKeys: ["api_key"] }, hosts);
  assert.equal(r.ok, true);
  assert.deepEqual(r.secrets, {});
  assert.equal(r.plain.sender_email, "it@rmutt.ac.th");
  const r2 = validateConnection("brevo", { api_key: "xkeysib-abcdefgh12345678" }, empty, hosts);
  assert.equal(r2.secrets.api_key, "xkeysib-abcdefgh12345678");
  assert.equal(r2.plain.api_key, undefined, "a secret never lands in the plain part");
});

test("unknown fields, bad emails, ports and callback hosts are refused", () => {
  assert.equal(validateConnection("brevo", { evil: "x" }, empty, hosts).ok, false);
  assert.equal(validateConnection("brevo", { sender_email: "not an email" }, empty, hosts).ok, false);
  assert.equal(validateConnection("smtp", { port: "25" }, empty, hosts).ok, false);
  assert.equal(validateConnection("smtp", { host: "bad host" }, empty, hosts).ok, false);
  assert.equal(validateConnection("smtp", { encryption: "none" }, empty, hosts).ok, false);
  assert.equal(validateConnection("line_login", { callback_url: "https://evil.example/cb" }, empty, hosts).ok, false);
  assert.equal(validateConnection("line_login", { callback_url: "http://203.158.101.98/api/account/line/callback" }, empty, hosts).ok, false);
  assert.equal(validateConnection("line_login", { callback_url: "https://203.158.101.98/api/account/line/callback?x=1" }, empty, hosts).ok, false);
  assert.equal(validateConnection("line_login", { callback_url: "https://sit.rmutt.ac.th/api/account/line/callback", channel_id: "1234567890" }, empty, hosts).ok, true);
  assert.equal(validateConnection("line_login", { channel_id: "abc" }, empty, hosts).ok, false);
  assert.equal(validateConnection("line_messaging", { channel_secret: "has space inside" }, empty, hosts).ok, false);
});

test("missing fields and state never claim a connection that is not there", () => {
  assert.deepEqual(missingFields("line_messaging", {}, ["channel_secret"]), ["Channel Access Token (long-lived)"]);
  assert.equal(connectionState({ exists: false, enabled: false, missing: [] }), "not_configured");
  assert.equal(connectionState({ exists: true, enabled: true, missing: ["x"] }), "incomplete");
  assert.equal(connectionState({ exists: true, enabled: false, missing: [] }), "disabled");
  assert.equal(connectionState({ exists: true, enabled: true, missing: [], lastTest: null }), "configured_untested");
  assert.equal(connectionState({ exists: true, enabled: true, missing: [], lastTest: { ok: false } }), "test_failed");
  assert.equal(connectionState({ exists: true, enabled: true, missing: [], lastTest: { ok: true } }), "verified");
});

test("every secret field is marked secret and SMTP has no env fallback", () => {
  for (const c of Object.values(CONNECTIONS)) for (const f of c.fields) if (/secret|token|password|api_key/.test(f.key)) assert.equal(f.secret, true, `${c.id}.${f.key}`);
  assert.deepEqual(CONNECTIONS.smtp.env, {});
});
