// The whole LINE news flow through the real webhook: form -> draft -> confirm -> published article.
// Synthetic backend; no LINE access token is set, so nothing is sent to LINE, and AI is off.
// Build first (see admin-api.mjs), then: node tests/e2e/line-flow.mjs
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { startSynthetic } from "../../scripts/dev/synthetic-supabase.mjs";
import { appEnv } from "../../scripts/dev/app-env.mjs";

const APP = "http://127.0.0.1:18998", SECRET = "synthetic-line-channel-secret";
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); }
};

const backend = await startSynthetic({ port: 18999, anonAlias: "synthetic-anon" });
const env = appEnv(process.cwd(), { supabaseUrl: backend.url, anonKey: backend.anonKey, serviceKey: backend.serviceKey, siteUrl: "https://synthetic.invalid" });
const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", "18998"], {
  env: { ...env, PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", LINE_MESSAGING_CHANNEL_SECRET: SECRET, AI_NEWS_ENABLED: "false" },
  stdio: "ignore",
});
const sql = async (text, params) => (await backend.db.query(text, params)).rows;
const form = (title, status = "เผยแพร่") => ["สร้างข่าว", `หัวข้อ: ${title}`, "หมวดหมู่: ประกาศ", "รายละเอียด: ข้อความสมมติสำหรับทดสอบ", `สถานะ: ${status}`].join("\n");
const send = async (text, { user = "U-linked", id = randomUUID(), secret = SECRET } = {}) => {
  const body = JSON.stringify({ events: [{ type: "message", replyToken: "synthetic", webhookEventId: id, timestamp: Date.now(), source: { type: "user", userId: user }, message: { type: "text", id: `m-${id}`, text } }] });
  const res = await fetch(`${APP}/api/line/webhook`, { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", secret).update(body).digest("base64") } });
  return res.status;
};
const news = () => sql("select title, status from news where title like 'ทดสอบ%' order by title");

try {
  for (let i = 0; ; i++) {
    try { await fetch(APP + "/login"); break; } catch { if (i > 80) throw new Error("app did not start"); await new Promise((r) => setTimeout(r, 500)); }
  }
  await sql("insert into user_line_connections (user_id, line_user_id, line_display_name) values ('00000000-0000-4000-8000-000000000001', 'U-linked', 'synthetic'), ('00000000-0000-4000-8000-000000000005', 'U-student', 'synthetic student')");

  await check("a form creates one draft and publishes nothing", async () => {
    assert.equal(await send(form("ทดสอบ ก")), 200);
    assert.deepEqual((await sql("select parsed_title, status from line_news_drafts")).map((r) => `${r.parsed_title}:${r.status}`), ["ทดสอบ ก:previewed"]);
    assert.equal((await news()).length, 0);
  });
  await check("confirm publishes exactly once, even when repeated or redelivered", async () => {
    const id = randomUUID();
    await send("ยืนยันเผยแพร่", { id });
    await send("ยืนยันเผยแพร่", { id });
    await send("ยืนยันเผยแพร่");
    assert.deepEqual((await news()).map((n) => `${n.title}:${n.status}`), ["ทดสอบ ก:published"]);
    assert.equal((await sql("select status from line_news_drafts"))[0].status, "published");
    const page = await fetch(`${APP}/news`);
    const html = await page.text();
    assert.ok(html.includes("ทดสอบ ก"), "article missing from the public news page");
  });
  await check("cancel stops a draft from being published", async () => {
    await send(form("ทดสอบ ข"));
    await send("ยกเลิกข่าว");
    await send("ยืนยันเผยแพร่");
    assert.equal((await news()).length, 1);
  });
  await check("unlinked account, student and forged signature create nothing", async () => {
    const drafts = async () => (await sql("select count(*)::int as n from line_news_drafts"))[0].n;
    const before = await drafts();
    await send(form("ทดสอบ ค"), { user: "U-nobody" });
    await send(form("ทดสอบ ง"), { user: "U-student" });
    assert.equal(await send(form("ทดสอบ จ"), { secret: "wrong-secret" }), 401);
    assert.equal(await drafts(), before);
  });
  await check("switching LINE news off in the studio setting stops new drafts", async () => {
    await sql("insert into integration_settings (key, value) values ('line', '{\"newsEnabled\": false}')");
    await send(form("ทดสอบ ฉ"));
    assert.equal((await sql("select count(*)::int as n from line_news_drafts where parsed_title = 'ทดสอบ ฉ'"))[0].n, 0);
  });
} finally {
  app.kill("SIGTERM");
  await new Promise((r) => app.once("exit", r));
  await backend.close();
}
for (const [ok, name] of results) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
console.log(`${results.filter(([ok]) => ok).length}/${results.length} passed`);
process.exit(results.every(([ok]) => ok) ? 0 : 1);
