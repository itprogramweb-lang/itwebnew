// Provider adapters and job rules against a stub fetch: no network, no real keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { baseUrl, generateText, isProviderId, listModels, modelKey, PROVIDERS } from "../src/lib/ai/providers.ts";
import { decideAi, DEFAULT_AI_SETTINGS, parseAiSettings } from "../src/lib/integrations/policy.ts";
import { afterFailure, parseJobSettings } from "../src/lib/integrations/jobsPolicy.ts";

const reply = (body, status = 200) => async (url, init) => { reply.last = { url, init }; return new Response(JSON.stringify(body), { status }); };
const req = { model: "m", prompt: "synthetic", key: "k".repeat(24), maxOutputTokens: 3072, timeoutMs: 1000 };

test("endpoints are fixed; the test override only accepts loopback", () => {
  for (const p of Object.values(PROVIDERS)) assert.match(p.base, /^https:\/\//);
  assert.equal(baseUrl("openai", { AI_PROVIDER_TEST_BASE: "https://evil.invalid" }), PROVIDERS.openai.base);
  assert.equal(baseUrl("openai", { AI_PROVIDER_TEST_BASE: "http://127.0.0.1:1234@evil.invalid" }), PROVIDERS.openai.base);
  assert.equal(baseUrl("openai", { AI_PROVIDER_TEST_BASE: "http://127.0.0.1:1234" }), "http://127.0.0.1:1234/openai");
  assert.equal(isProviderId("constructor"), false);
});

test("anthropic request and response", async () => {
  const out = await generateText("anthropic", req, reply({ content: [{ type: "thinking", thinking: "" }, { type: "text", text: " ok " }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 7 } }));
  assert.deepEqual(out, { ok: true, text: "ok", truncated: false, promptTokens: 5, outputTokens: 7 });
  const { url, init } = reply.last;
  assert.ok(url.endsWith("/v1/messages"));
  assert.equal(init.headers["x-api-key"], req.key);
  assert.equal(init.redirect, "error");
  const sent = JSON.parse(init.body);
  assert.equal(sent.max_tokens, 8000);
  assert.ok(!("temperature" in sent) && !("thinking" in sent));
  const refused = await generateText("anthropic", req, reply({ content: [{ type: "text", text: "partial" }], stop_reason: "refusal" }));
  assert.equal(refused.text, "");
});

test("openai-compatible request, truncation and errors", async () => {
  const out = await generateText("openai", req, reply({ choices: [{ message: { content: "x" }, finish_reason: "length" }], usage: { prompt_tokens: 1, completion_tokens: 2 } }));
  assert.deepEqual(out, { ok: true, text: "x", truncated: true, promptTokens: 1, outputTokens: 2 });
  assert.equal(JSON.parse(reply.last.init.body).max_completion_tokens, 3072);
  await generateText("openrouter", req, reply({ choices: [] }));
  assert.equal(JSON.parse(reply.last.init.body).max_tokens, 3072);
  assert.deepEqual(await generateText("openai", req, reply({ error: {} }, 429)), { ok: false, status: 429 });
});

test("model discovery per provider", async () => {
  const g = await listModels("gemini", "k", reply({ models: [{ name: "models/a", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 10 }, { name: "models/embed", supportedGenerationMethods: ["embedContent"] }] }));
  assert.deepEqual(g.models.map((m) => m.name), ["a"]);
  const a = await listModels("anthropic", "k", reply({ data: [{ id: "claude-x", display_name: "X", max_input_tokens: 9, max_tokens: 8 }] }));
  assert.deepEqual(a.models, [{ name: "claude-x", label: "X", inputLimit: 9, outputLimit: 8 }]);
  const r = await listModels("openrouter", "k", reply({ data: [{ id: "vendor/model:free", context_length: 4 }] }));
  assert.equal(r.models[0].name, "vendor/model:free");
  assert.equal((await listModels("openai", "k", reply({}, 401))).ok, false);
});

test("cross-provider routing and Free Only keys are provider specific", () => {
  const s = { ...DEFAULT_AI_SETTINGS, provider: "anthropic", primaryModel: "m", fallbackProvider: "gemini", fallbackModel: "m" };
  const usage = { requestsToday: 0, monthCostUsd: 0 };
  assert.deepEqual(decideAi(s, "d", usage).targets, [{ provider: "anthropic", model: "m" }, { provider: "gemini", model: "m" }]);
  // "m" attested free means free on Gemini only.
  assert.deepEqual(decideAi({ ...s, freeOnly: true, freeEligibleModels: ["m"] }, "d", usage).targets, [{ provider: "gemini", model: "m" }]);
  assert.equal(modelKey("anthropic", "m"), "anthropic:m");
  assert.equal(parseAiSettings({ provider: "openai" }).ok, false);
  assert.equal(parseAiSettings({ provider: "evil", primaryModel: "m" }).ok, false);
  assert.equal(parseAiSettings({ provider: "openrouter", primaryModel: "vendor/model:free" }).ok, true);
  assert.equal(parseAiSettings({ primaryModel: "a/../b" }).ok, false);
});

test("job retry backoff ends in the dead letter state", () => {
  assert.deepEqual(afterFailure(1, 3, 0), { status: "queued", runAfter: 60_000 });
  assert.deepEqual(afterFailure(2, 3, 0), { status: "queued", runAfter: 240_000 });
  assert.equal(afterFailure(3, 3, 0).status, "dead");
  assert.equal(parseJobSettings({ scheduled: ["logs.prune"], logRetentionDays: 90, maxAttempts: 2 }).ok, true);
  assert.equal(parseJobSettings({ scheduled: ["shell"], logRetentionDays: 90, maxAttempts: 2 }).ok, false);
  assert.equal(parseJobSettings({ logRetentionDays: 1, maxAttempts: 2 }).ok, false);
});
