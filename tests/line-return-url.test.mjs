// Where the LINE callback returns the visitor (run: node --test tests/*.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineReturnUrl, safeDashboardPath } from "../src/lib/line/returnUrl.ts";

const env = { NEXT_PUBLIC_SITE_URL: "https://203.0.113.10", ADDITIONAL_SITE_ORIGINS: "https://www.dept.example" };

test("the visitor returns to the configured origin they used, never to a raw Host header", () => {
  assert.equal(lineReturnUrl("/dashboard/profile", "connected", "www.dept.example", env).href, "https://www.dept.example/dashboard/profile?line=connected");
  assert.equal(lineReturnUrl("/dashboard", "error", "203.0.113.10", env).href, "https://203.0.113.10/dashboard?line=error");
  assert.equal(lineReturnUrl("/dashboard", "error", "evil.example", env).origin, "https://203.0.113.10");
  assert.equal(lineReturnUrl("/dashboard", "error", null, env).origin, "https://203.0.113.10");
  assert.equal(lineReturnUrl("/dashboard", "error", "www.dept.example.evil.example", env).origin, "https://203.0.113.10");
});

test("only dashboard paths on this site are kept", () => {
  for (const bad of [null, "", "https://evil.example/dashboard", "//evil.example/dashboard", "/login"]) assert.equal(safeDashboardPath(bad), "/dashboard");
  assert.equal(lineReturnUrl("//evil.example", "error", "www.dept.example", env).href, "https://www.dept.example/dashboard?line=error");
});
