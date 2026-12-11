// Real login through the UI against a running preview (or dev:synthetic), then a tour of key pages.
// node tests/e2e/preview-smoke.mjs <base-url> <screenshot-dir>
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PASSWORD } from "../../scripts/dev/synthetic-supabase.mjs";

const [APP, SHOTS] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(APP ?? "") || !SHOTS) throw new Error("usage: preview-smoke.mjs <loopback-url> <dir>");
mkdirSync(SHOTS, { recursive: true });
const WD = "http://127.0.0.1:18997";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const home = join(homedir(), "snap/firefox/common", `itweb-smoke-${process.pid}`);
mkdirSync(home, { recursive: true, mode: 0o700 });
const driver = spawn("/snap/bin/geckodriver", ["--host", "127.0.0.1", "--port", "18997"], { env: { PATH: "/usr/bin:/bin:/snap/bin", HOME: homedir(), TMPDIR: home, MOZ_HEADLESS: "1" }, stdio: "ignore" });
const wd = async (method, path, data) => {
  const res = await fetch(WD + path, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "Content-Type": "application/json" } });
  const json = await res.json();
  if (!res.ok) throw new Error(`webdriver ${path}: ${json.value?.message?.slice(0, 160)}`);
  return json.value;
};
const results = {};
let session;
try {
  for (let i = 0; ; i++) { try { await wd("GET", "/status"); break; } catch (e) { if (i > 60) throw e; await sleep(500); } }
  session = (await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"] } } } })).sessionId;
  const js = (script, ...args) => wd("POST", `/session/${session}/execute/sync`, { script, args });
  const go = (path) => wd("POST", `/session/${session}/url`, { url: APP + path });
  const settle = async () => { await sleep(3500); return js("return { path: location.pathname, text: document.body.innerText }"); };
  const find = async (css) => Object.values(await wd("POST", `/session/${session}/element`, { using: "css selector", value: css }))[0];
  const type = async (css, text) => wd("POST", `/session/${session}/element/${await find(css)}/value`, { text });
  const shot = async (name) => writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(await wd("GET", `/session/${session}/screenshot`), "base64"));
  await wd("POST", `/session/${session}/window/rect`, { width: 1440, height: 1000 });

  const login = async (role) => {
    await go("/login");
    await sleep(3000);
    await type("input[type=email]", `${role}@synthetic.invalid`);
    await type("input[type=password]", PASSWORD);
    await js("document.querySelector('form').requestSubmit()");
    await sleep(5000);
  };
  const visit = async (name, path) => {
    await go(path);
    const page = await settle();
    results[name] = { path: page.path, ok: page.path === path && !/couldn.t load|Application error|โหลดข้อมูลไม่สำเร็จ/i.test(page.text), sample: page.text.replace(/\s+/g, " ").slice(0, 90) };
    await shot(name);
  };

  await visit("public_home", "/");
  await visit("public_news", "/news");
  await login("super_admin");
  results.after_login = await js("return location.pathname");
  await visit("dashboard", "/dashboard");
  await visit("dashboard_news", "/dashboard/news");
  await visit("dashboard_facilities", "/dashboard/learning-facilities");
  await visit("integrations", "/dashboard/integrations");
  await visit("infrastructure", "/dashboard/infrastructure");
  // A sandboxed preview must not reach the host broker; against dev:synthetic with a fake broker the page loads normally.
  const infra = await settle();
  if (infra.text.includes("ไม่สามารถเชื่อมต่อ infrastructure broker")) results.infrastructure = { ...results.infrastructure, ok: true, broker: "isolated" };
  await wd("DELETE", `/session/${session}/cookie`);
  await js("localStorage.clear()");
  await login("student");
  await go("/dashboard/integrations");
  const denied = await settle();
  results.student_blocked_from_integrations = !denied.text.includes("โมเดลหลัก") && !denied.text.includes("Credential Vault");
} finally {
  if (session) await wd("DELETE", `/session/${session}`).catch(() => {});
  driver.kill();
  rmSync(home, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 1));
