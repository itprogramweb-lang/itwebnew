// Browser acceptance for the two workspaces against the synthetic backend (Firefox + geckodriver).
// node tests/e2e/browser.mjs <screenshot-dir>   (after the same build as admin-api.mjs)
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import net from "node:net";
import { join } from "node:path";
import { startFakeBackend, token, USERS, userObject } from "./fake-backend.mjs";

const SHOTS = process.argv[2];
if (!SHOTS) throw new Error("usage: browser.mjs <screenshot-dir>");
mkdirSync(SHOTS, { recursive: true });
const APP = "http://127.0.0.1:18998";
const WD = "http://127.0.0.1:18997";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = {};

const backend = await startFakeBackend({ port: 18999 });
// Synthetic infrastructure broker: only the overview read, with one failing component.
let overviewEnabled = false; // only for the diagnostics pages; elsewhere the broker is "unavailable"
const socketPath = join(tmpdir(), `itweb-e2e-broker-${process.pid}.sock`);
const broker = net.createServer((conn) => conn.once("data", (line) => {
  const { op } = JSON.parse(line);
  const component = (key, status, detail = "") => ({ key, label: key, status, detail, ageSeconds: 5 });
  conn.end(JSON.stringify(op === "overview" && overviewEnabled
    ? { ok: true, data: { components: ["website", "certificate", "postgres", "supabase", "replication", "secondary", "storage_sync", "offhost_backup", "deployment"].map((k) => component(k, "healthy")).concat(component("backup", "stale", "สังเคราะห์")), latest: { app_ms: 120, cpu: 12, mem: 30, disk: 40 }, } }
    : { ok: false, error: "broker_unavailable", message: "ไม่มีในตัวจำลอง", status: 503 }));
})).listen(socketPath);
const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", "18998"], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: backend.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service", NEXT_PUBLIC_SITE_URL: "https://synthetic.invalid", ITWEB_INFRA_BROKER_SOCKET: socketPath },
  stdio: "ignore",
});
// Snap Firefox can only use a profile directory under its own common folder.
const home = join(homedir(), "snap/firefox/common", `itweb-e2e-${process.pid}`);
mkdirSync(home, { recursive: true, mode: 0o700 });
const driver = spawn("/snap/bin/geckodriver", ["--host", "127.0.0.1", "--port", "18997"], { env: { PATH: "/usr/bin:/bin:/snap/bin", HOME: homedir(), TMPDIR: home, MOZ_HEADLESS: "1" }, stdio: "ignore" });

const wd = async (method, path, data) => {
  const res = await fetch(WD + path, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "Content-Type": "application/json" } });
  const json = await res.json();
  if (!res.ok) throw new Error(`webdriver ${path}: ${json.value?.message?.slice(0, 160)}`);
  return json.value;
};

let session;
try {
  for (const url of [WD + "/status", APP + "/login"]) for (let i = 0; i < 60; i++) { try { await fetch(url); break; } catch { await sleep(500); } }
  session = (await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"] } } } })).sessionId;
  const S = `/session/${session}`;
  const js = (script, ...args) => wd("POST", S + "/execute/sync", { script, args });
  const go = (path) => wd("POST", S + "/url", { url: APP + path });
  const waitText = async (text) => {
    for (let i = 0; i < 60; i++) { if (((await js("return document.body?.innerText ?? ''")) || "").includes(text)) return true; await sleep(500); }
    return false;
  };
  const size = (width, height) => wd("POST", S + "/window/rect", { width, height, x: 0, y: 0 });
  const shot = async (name) => { await sleep(1200); writeFileSync(join(SHOTS, name + ".png"), Buffer.from(await wd("GET", S + "/screenshot"), "base64")); };
  const overflow = () => js("return document.documentElement.scrollWidth - window.innerWidth");
  const login = async (who) => {
    const user = userObject(USERS[who]);
    const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token(who), refresh_token: "synthetic", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user })).toString("base64url");
    // Set the cookie from a script-free response so a running page cannot rewrite the previous session.
    await go("/api/e2e-blank");
    await wd("DELETE", S + "/cookie");
    await wd("POST", S + "/cookie", { cookie: { name: "sb-127-auth-token", value, path: "/" } });
  };

  await size(1440, 950);
  await login("super");
  await go("/dashboard");
  checks.dashboard_loads = await waitText("ศูนย์จัดการ AI และระบบเชื่อมต่อ");
  const labels = await js("return [...document.querySelectorAll('aside nav a')].map(a => a.innerText.trim())");
  checks.sidebar = labels;
  checks.sidebar_original_order_plus_two = JSON.stringify(labels) === JSON.stringify(["ภาพรวม", "สไลด์หน้าแรก", "ข่าว/ประกาศ", "บุคลากร", "หลักสูตร", "รายวิชา", "อุปกรณ์และห้องปฏิบัติการ", "ผลงานนักศึกษา", "ผลงานอาจารย์", "ข้อร้องเรียน", "ผู้ใช้งาน", "จัดการหน้าเว็บ", "ปรับธีมเว็บไซต์", "ตั้งค่าเว็บไซต์", "ศูนย์ควบคุมเซิร์ฟเวอร์", "ศูนย์จัดการ AI และระบบเชื่อมต่อ"]);
  await shot("legacy-dashboard-sidebar");

  const pages = [["infrastructure", "/dashboard/infrastructure", "ภาพรวมระบบ"], ["integrations", "/dashboard/integrations", "โมเดลหลัก"], ["providers", "/dashboard/integrations/providers", "โมเดลหลัก"], ["prompts", "/dashboard/integrations/prompts", "กติกาการเรียบเรียงข่าว"], ["jobs", "/dashboard/integrations/jobs", "ข่าวสมมติค้างเผยแพร่"], ["credentials", "/dashboard/integrations/credentials", "Gemini API key"], ["usage", "/dashboard/integrations/usage", "แยกตามโมเดล"]];
  for (const [name, path, marker] of pages) {
    await go(path);
    checks[`${name}_loads`] = await waitText(marker);
    checks[`${name}_no_legacy_sidebar`] = await js("return !document.body.innerText.includes('สไลด์หน้าแรก')");
    checks[`${name}_overflow_px`] = await overflow();
    await shot(`desktop-${name}`);
  }
  for (const [name, path, marker] of [["diagnostics", "/dashboard/infrastructure/diagnostics", "พบสัญญาณผิดปกติ"], ["developer", "/dashboard/infrastructure/developer", "ขั้นตอนทำงานประจำ"]]) {
    overviewEnabled = true;
    await go(path);
    checks[`${name}_loads`] = await waitText(marker);
    await shot(`desktop-${name}`);
  }
  overviewEnabled = false;
  await go("/dashboard/integrations");
  await waitText("โมเดลหลัก");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))");
  await sleep(500);
  checks.command_palette = await js("return !!document.querySelector('[aria-label=\"Command palette\"]')");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await js("[...document.querySelectorAll('aside button')].find(b => b.innerText.includes('ย่อเมนู')).click()");
  await sleep(500);
  checks.sidebar_collapses = await js("return document.querySelector('aside').offsetWidth < 90");
  await js("[...document.querySelectorAll('aside button')].find(b => b.title === 'ย่อ/ขยายเมนู').click()");
  await js("document.querySelector('[aria-label^=\"ธีมปัจจุบัน\"]').click(); ");
  await js("localStorage.setItem('itweb-infra-prefs-v1', JSON.stringify({theme:'dark'}))");
  await go("/dashboard/integrations/providers");
  await waitText("โมเดลหลัก");
  checks.dark_theme = await js("return document.querySelector('[data-theme]')?.getAttribute('data-theme')");
  checks.dark_theme_does_not_touch_body = await js("return getComputedStyle(document.body).backgroundColor");
  await shot("desktop-dark-providers");
  await js("localStorage.setItem('itweb-infra-prefs-v1', JSON.stringify({theme:'light'}))");

  for (const [device, width, height] of [["tablet", 820, 1100], ["mobile", 390, 844]]) {
    await size(width, height);
    for (const [name, path, marker] of [["integrations", "/dashboard/integrations", "โมเดลหลัก"], ["jobs", "/dashboard/integrations/jobs", "ข่าวสมมติค้างเผยแพร่"], ["infrastructure", "/dashboard/infrastructure", "ภาพรวมระบบ"]]) {
      await go(path);
      checks[`${device}_${name}_loads`] = await waitText(marker);
      checks[`${device}_${name}_overflow_px`] = await overflow();
      await shot(`${device}-${name}`);
    }
  }
  await js("document.querySelector('[aria-label=\"เปิดเมนู\"]').click()");
  await shot("mobile-menu");

  await size(1440, 950);
  await login("staff");
  await go("/dashboard/integrations");
  checks.non_super_admin_blocked = await waitText("คุณไม่มีสิทธิ์เข้าถึงหน้านี้");
  checks.non_super_admin_page = (await js("return document.body.innerText.slice(0, 120)")).replace(/\n/g, " | ");
} catch (error) {
  checks.error = String(error.message);
  checks.page_at_error = (await wd("POST", `/session/${session}/execute/sync`, { script: "return location.pathname + \" :: \" + document.body.innerText.slice(0, 300)", args: [] }).catch(() => "")).replace(/\n/g, " | ");
} finally {
  if (session) await wd("DELETE", `/session/${session}`).catch(() => {});
  driver.kill("SIGTERM");
  app.kill("SIGTERM");
  backend.server.close();
  broker.close();
  await sleep(1500);
  rmSync(home, { recursive: true, force: true });
}
console.log(JSON.stringify(checks, null, 1));
process.exit(0);
