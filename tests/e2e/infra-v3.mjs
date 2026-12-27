// Browser acceptance for Infrastructure Center V3 and the admin Light/Dark theme (Firefox + geckodriver, synthetic data).
// node tests/e2e/infra-v3.mjs <screenshot-dir> [--quick] [--part=nav|pages|responsive|roles]; exits 1 when a check fails.
// Build first with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:18999 NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-anon.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import net from "node:net";
import { join } from "node:path";
import { finish } from "./verdict.mjs";
import { startFakeBackend, token, USERS, userObject } from "./fake-backend.mjs";
import { fixtures, opsFixtures, withServerRoles } from "./infra-fixtures.mjs";

const SHOTS = process.argv[2];
const QUICK = process.argv.includes("--quick");
// --part=NAME runs one independent part, so that parts can run side by side (each in its own network namespace).
const PARTS = ["nav", "pages", "responsive", "roles"];
const PART = process.argv.find((a) => a.startsWith("--part="))?.slice(7);
if (PART && !PARTS.includes(PART)) throw new Error("unknown part: " + PART);
const runs = (part) => !PART || PART === part;
// --before <app-dir>: reference screenshots of an earlier build (no V3 checks).
const BEFORE_DIR = process.argv.includes("--before") ? process.argv[process.argv.indexOf("--before") + 1] : null;
if (!SHOTS) throw new Error("usage: infra-v3.mjs <screenshot-dir> [--quick]");
mkdirSync(SHOTS, { recursive: true });
const APP = "http://127.0.0.1:18978";
const WD = "http://127.0.0.1:18977";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = {};
const consoleErrors = [];

const backend = await startFakeBackend({ port: 18999, lenientReads: true });
let variant = "normal";
const calls = [];
const socketPath = join(tmpdir(), `itweb-e2e-v3-${process.pid}.sock`);
const broker = net.createServer((conn) => conn.once("data", (line) => {
  const { op, args } = JSON.parse(line);
  calls.push(op);
  const F = withServerRoles({ ...opsFixtures(), ...fixtures({ variant }) }, variant);
  if (op === "domain.policy.save") {
    conn.end(JSON.stringify({ ok: true, data: { version: 1, desired: { ...F["domain.policy"].desired, ...args } } })); return;
  }
  conn.end(JSON.stringify(Object.hasOwn(F, op) ? { ok: true, data: F[op], at: new Date().toISOString() } : { ok: false, error: "broker_unavailable", message: "ไม่มีในตัวจำลอง", status: 503 }));
})).listen(socketPath);
const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", "18978"], {
  cwd: BEFORE_DIR ?? process.cwd(),
  env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: backend.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service", NEXT_PUBLIC_SITE_URL: "https://synthetic.invalid", ITWEB_INFRA_BROKER_SOCKET: socketPath },
  stdio: "ignore",
});
const home = join(homedir(), "snap/firefox/common", `itweb-e2e-v3-${process.pid}`);
mkdirSync(home, { recursive: true, mode: 0o700 });
const driver = spawn("/snap/bin/geckodriver", ["--host", "127.0.0.1", "--port", "18977"], { env: { PATH: "/usr/bin:/bin:/snap/bin", HOME: homedir(), TMPDIR: home, MOZ_HEADLESS: "1" }, stdio: "ignore" });
const wd = async (method, path, data) => {
  const res = await fetch(WD + path, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "Content-Type": "application/json" } });
  const json = await res.json();
  if (!res.ok) throw new Error(`webdriver ${path}: ${json.value?.message?.slice(0, 200)}`);
  return json.value;
};

const INFRA = ["", "/diagnostics", "/servers", "/performance", "/database", "/backup", "/ha", "/deploy", "/domains", "/developer", "/incidents", "/notifications", "/security", "/maintenance", "/automation", "/activity", "/docs", "/settings"];
const ADMIN = ["", "/news", "/staff", "/programs", "/courses", "/hero-slides", "/learning-facilities", "/student-works", "/teacher-works", "/complaints", "/users", "/pages", "/navigation", "/theme", "/settings", "/account"];
// Text darker/lighter than its background by less than this ratio is reported (large-text AA is 3:1).
const CONTRAST_SCAN = `
const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const bgOf = (el) => { let layers = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none') return null; const c = parse(s.backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; } } let out = { r: 255, g: 255, b: 255 }; if (document.documentElement.getAttribute('data-admin-theme') === 'dark' || document.querySelector('[data-theme=dark]')) out = { r: 10, g: 13, b: 20 }; for (const l of layers.reverse()) out = { r: l.r * l.a + out.r * (1 - l.a), g: l.g * l.a + out.g * (1 - l.a), b: l.b * l.a + out.b * (1 - l.a) }; return out; };
const bad = [];
for (const el of document.querySelectorAll('body *')) {
  if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
  const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight * 3) continue;
  const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.opacity === '0') continue;
  const fg = parse(s.color); const bg = bgOf(el); if (!fg || !bg) continue;
  const L1 = lum(fg), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  if (ratio < 3) bad.push(el.tagName.toLowerCase() + ': ' + el.textContent.trim().slice(0, 30) + ' (' + ratio.toFixed(2) + ')');
}
return bad.slice(0, 12).concat(bad.length > 12 ? ['…' + bad.length] : []);`;

let session;
let QUICK_SKIP = false;
try {
  for (const url of [WD + "/status", APP + "/login"]) for (let i = 0; i < 80; i++) { try { await fetch(url); break; } catch { await sleep(500); } }
  const created = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", webSocketUrl: true, "moz:firefoxOptions": { args: ["-headless"] } } } });
  session = created.sessionId;
  const S = `/session/${session}`;
  const js = (script, ...args) => wd("POST", S + "/execute/sync", { script, args });
  const go = (path) => wd("POST", S + "/url", { url: APP + path });
  const waitFor = async (expr, tries = 50) => { for (let i = 0; i < tries; i++) { if (await js(`try { return !!(${expr}); } catch { return false; }`)) return true; await sleep(300); } return false; };
  const shot = async (name, settle = 900) => { await sleep(settle); writeFileSync(join(SHOTS, name + ".png"), Buffer.from(await wd("GET", S + "/screenshot"), "base64")); };
  const overflow = () => js("return Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth");
  const size = (width, height) => wd("POST", S + "/window/rect", { width, height, x: 0, y: 0 });
  const press = async (...keys) => wd("POST", S + "/actions", { actions: [{ type: "key", id: "kb", actions: keys.flatMap((k) => [{ type: "keyDown", value: k }, { type: "keyUp", value: k }]) }] });

  // BiDi: console errors and small viewports.
  const bidi = new WebSocket(created.capabilities.webSocketUrl);
  await new Promise((resolve, reject) => { bidi.onopen = resolve; bidi.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  bidi.onmessage = (m) => {
    const r = JSON.parse(m.data);
    if (r.method === "log.entryAdded" && r.params.level === "error") consoleErrors.push(`${r.params.source?.context ? "" : ""}${String(r.params.text).slice(0, 200)}`);
    if (r.id && pending.has(r.id)) { pending.get(r.id)(r); pending.delete(r.id); }
  };
  const bidiCall = (method, params) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, (r) => (r.type === "success" ? resolve(r.result) : reject(new Error(r.message)))); bidi.send(JSON.stringify({ id, method, params })); });
  await bidiCall("session.subscribe", { events: ["log.entryAdded"] });
  const context = await wd("GET", S + "/window");
  const viewport = (value) => bidiCall("browsingContext.setViewport", { context, viewport: value });

  const login = async () => {
    const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token("super"), refresh_token: "synthetic", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: userObject(USERS.super) })).toString("base64url");
    await go("/api/e2e-blank");
    await wd("DELETE", S + "/cookie");
    await wd("POST", S + "/cookie", { cookie: { name: "sb-127-auth-token", value, path: "/" } });
  };
  const setTheme = (t) => js(`const k='itweb-infra-prefs-v1'; const v=JSON.parse(localStorage.getItem(k)||'{}'); v.theme=${JSON.stringify(t)}; localStorage.setItem(k, JSON.stringify(v)); return true;`);
  const resetPrefs = () => js("localStorage.removeItem('itweb-infra-prefs-v1'); localStorage.removeItem('itweb-workspace-shell-v1'); return true;");

  await size(1440, 950);
  await login();
  await resetPrefs();
  // ---------------------------------------------------------------- the other server is down, or the roles are switched
  const serverRoleChecks = async () => {
    const pages = ["", "/ha", "/servers", "/performance", "/database", "/backup", "/deploy", "/domains", "/diagnostics", "/incidents"];
    checks.server_roles = {};
    for (const v of ["standby_down", "standby_down_old_broker", "switched"]) for (const theme of QUICK ? ["light"] : ["light", "dark"]) {
      variant = v;
      await setTheme(theme);
      for (const p of pages) {
        await go("/dashboard/infrastructure" + p);
        const loaded = await waitFor("document.querySelector('main h2, main [aria-label=\"สรุปสุขภาพระบบ\"]')", 30);
        await sleep(1200);
        if (p === "/servers") { await js("[...document.querySelectorAll('[role=radio], [role=tab]')].find(b => b.innerText === 'Server B').click()"); await sleep(500); }
        const text = await js("return document.querySelector('main')?.innerText ?? document.body.innerText");
        const problems = [];
        if (!loaded || /Application error|เกิดข้อผิดพลาด|client-side exception/.test(await js("return document.body.innerText"))) problems.push("page did not render");
        if (/\b(undefined|null|NaN|None|Invalid Date)\b/.test(text)) problems.push("raw value: " + text.match(/.{0,30}\b(undefined|null|NaN|None|Invalid Date)\b.{0,20}/)[0]);
        const px = await overflow(); if (px > 0) problems.push(`overflow ${px}px`);
        const low = await js(CONTRAST_SCAN); if (low.length) problems.push("contrast " + low.join("; "));
        if (p === "/ha") {
          if (v.startsWith("standby_down") && !text.includes("ติดต่อ Server B ไม่ได้")) problems.push("outage not announced");
          if (v.startsWith("standby_down") && /เขียนได้ \(ไม่อยู่ใน recovery\)/.test(text)) problems.push("unreachable shown as writable");
          if (v === "switched" && !(/Server B\s*Active/.test(text) && /Server A\s*Standby/.test(text))) problems.push("roles do not follow the databases");
        }
        checks.server_roles[`${v}:${theme}:${p || "/"}`] = problems.length ? problems : "ok";
        if (["", "/ha", "/servers"].includes(p)) await shot(`v6-${v}-${theme}-${(p || "/overview").slice(1)}`, 200);
      }
    }
    variant = "normal";
    await setTheme("light");
  };
  if (process.argv.includes("--roles-only")) { QUICK_SKIP = true; await serverRoleChecks(); checks.console_errors = [...new Set(consoleErrors)].slice(0, 20); }
  if (process.argv.includes("--reduced-only")) { checks.console_errors = []; QUICK_SKIP = true; }
  if (process.argv.includes("--admin-dark-only")) {
    QUICK_SKIP = true;
    await setTheme("dark");
    checks.admin_pages = {};
    for (const p of ADMIN) {
      await go("/dashboard" + p);
      await waitFor("document.querySelector('.admin-shell header') && !document.body.innerText.includes('กำลังโหลด...')", 40);
      await sleep(1600);
      checks.admin_pages["dark:admin" + (p ? "-" + p.slice(1) : "")] = { attr: await js("return document.documentElement.getAttribute('data-admin-theme')"), lowContrast: await js(CONTRAST_SCAN) };
    }
  }
  if (BEFORE_DIR) {
    for (const theme of ["light", "dark"]) {
      await setTheme(theme);
      for (const p of INFRA) {
        await go("/dashboard/infrastructure" + p);
        await waitFor("document.querySelector('main h2, main section, main [role=alert]')", 40);
        await sleep(2200);
        await shot(`before-${theme}-${(p || "/overview").slice(1)}`, 200);
      }
    }
    for (const p of ["", "/news", "/staff", "/users", "/settings"]) {
      await go("/dashboard" + p);
      await sleep(3500);
      await shot(`before-light-admin${p ? "-" + p.slice(1) : ""}`, 200);
    }
    await viewport({ width: 360, height: 800 });
    await go("/dashboard/infrastructure");
    await sleep(3000);
    await shot("before-light-overview-360", 200);
    await viewport(null);
    throw new Error("before-only run finished");
  }

  if (!QUICK_SKIP) {
  // ---------------------------------------------------------------- sidebar and navigation
  if (runs("nav")) {
  await go("/dashboard/infrastructure");
  checks.overview_loads = await waitFor("document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"]')");
  checks.sidebar_groups = await js("return [...document.querySelectorAll('aside nav [aria-expanded]')].map(b => b.innerText.trim())");
  checks.sidebar_items = await js("return [...document.querySelectorAll('aside nav a')].map(a => a.innerText.trim())");
  checks.all_18_sections_in_nav = ["ภาพรวมระบบ", "ตรวจสุขภาพระบบ", "เซิร์ฟเวอร์และบริการ", "ประสิทธิภาพและทรัพยากร", "ฐานข้อมูล", "สำรองและกู้คืนข้อมูล", "ระบบ HA และเครื่องสำรอง", "Deploy", "โดเมนและ HTTPS", "ศูนย์นักพัฒนา",
    "การแจ้งเตือนและเหตุการณ์", "การแจ้งเตือน Telegram", "ความปลอดภัยระบบ", "ศูนย์บำรุงรักษา", "งานอัตโนมัติ", "บันทึกการทำงาน", "คู่มือผู้ดูแล", "ตั้งค่าโครงสร้างพื้นฐาน"].every((l) => checks.sidebar_items.includes(l));
  checks.active_marked = await js("return document.querySelector('aside a[aria-current=page]')?.innerText.trim()");
  checks.back_to_admin_link = await js("return !!document.querySelector('aside a[href=\"/dashboard\"]')");
  await shot("v3-light-overview-standard", 1800);
  // collapse a group, reload, it stays collapsed; the active group cannot be collapsed away
  await js("[...document.querySelectorAll('aside nav [aria-expanded]')].find(b => b.innerText.includes('สำรองข้อมูลและ HA')).click()");
  await sleep(400);
  checks.group_collapsed = await js("return [...document.querySelectorAll('aside nav [aria-expanded]')].find(b => b.innerText.includes('สำรองข้อมูลและ HA')).getAttribute('aria-expanded') === 'false'");
  await go("/dashboard/infrastructure");
  await waitFor("document.querySelector('aside nav')");
  checks.group_collapse_remembered = await js("return [...document.querySelectorAll('aside nav [aria-expanded]')].find(b => b.innerText.includes('สำรองข้อมูลและ HA')).getAttribute('aria-expanded') === 'false'");
  await go("/dashboard/infrastructure/backup");
  await waitFor("document.querySelector('aside a[aria-current=page]')");
  checks.active_group_auto_expanded = await js("return [...document.querySelectorAll('aside nav [aria-expanded]')].find(b => b.innerText.includes('สำรองข้อมูลและ HA')).getAttribute('aria-expanded') === 'true'");
  // keyboard: arrow keys move focus between sidebar entries
  await js("document.querySelector('aside nav a').focus()");
  const before = await js("return document.activeElement.innerText");
  await press(""); // ArrowDown
  checks.sidebar_arrow_keys = (await js("return document.activeElement.innerText")) !== before;
  // icon rail with tooltip
  await js("document.querySelector('aside button[aria-label^=\"ย่อเมนู\"]').click()");
  await sleep(400);
  checks.rail_width_px = await js("return Math.round(document.querySelector('aside').getBoundingClientRect().width)");
  await js("const a = document.querySelector('aside nav a'); a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); a.focus();");
  checks.rail_tooltip = await waitFor("document.querySelector('[role=tooltip]')?.innerText.length > 0", 10);
  await shot("v3-light-sidebar-rail");
  await js("document.querySelector('aside button[aria-label^=\"ขยายเมนู\"]').click()");
  await sleep(300);

  // ---------------------------------------------------------------- overview: views, customise, drag and drop, critical alerts
  await go("/dashboard/infrastructure");
  await waitFor("document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"]')");
  checks.summary_text = await js("return document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"] h2').innerText");
  checks.topology_nodes = await js("return [...document.querySelectorAll('svg[aria-label=\"แผนผังระบบ\"] [role=button]')].map(n => n.getAttribute('aria-label').split(':')[0])");
  checks.topology_marks_waf_http = await js("return document.body.innerText.includes('HTTP (ไม่เข้ารหัส)')");
  checks.topology_no_failover_ready_claim = await js("return !/Failover Ready(?! —)/.test(document.body.innerText.replace('ไม่ใช่ Failover Ready', ''))");
  for (const [mode, label] of [["compact", "กระชับ"], ["detailed", "ละเอียด"], ["standard", "มาตรฐาน"]]) {
    await js(`[...document.querySelectorAll('[role=radiogroup][aria-label="รูปแบบการแสดงผล"] [role=radio]')].find(b => b.innerText === ${JSON.stringify(label)}).click()`);
    await sleep(700);
    if (mode !== "standard") await shot(`v3-light-overview-${mode}`, 1500);
  }
  checks.view_saved = await js("return JSON.parse(localStorage.getItem('itweb-infra-prefs-v1')).view");
  const order0 = await js("return JSON.parse(localStorage.getItem('itweb-infra-prefs-v1')).widgets.map(w => w.id)");
  await js("document.querySelector('button[aria-label^=\"ย้ายการ์ด\"]').focus()");
  await press(" ");
  await sleep(250);
  await press("");
  await sleep(250);
  await press(" ");
  await sleep(600);
  const order1 = await js("return JSON.parse(localStorage.getItem('itweb-infra-prefs-v1')).widgets.map(w => w.id)");
  checks.keyboard_drag_reorders = JSON.stringify(order0) !== JSON.stringify(order1);
  checks.order_after_drag = order1.slice(0, 4);
  // hide the HA/host group, then a failure must still be announced at the top
  await js("[...document.querySelectorAll('button')].find(b => b.innerText.includes('ปรับแต่งหน้าจอ')).click()");
  await sleep(500);
  await shot("v3-light-overview-customize");
  await js("const li = [...document.querySelectorAll('aside[role=dialog] li')].find(l => l.innerText.includes('เครื่องหลักและเครื่องสำรอง')); li.querySelector('button[aria-pressed]').click();");
  await js("document.querySelector('aside[role=dialog] button[aria-label=\"ปิด\"]').click()");
  variant = "failing";
  await js("document.querySelector('button[aria-label=\"รีเฟรชข้อมูล\"]').click()");
  checks.critical_alert_shown_when_group_hidden = await waitFor("document.querySelector('[role=alert][aria-label=\"การแจ้งเตือนสำคัญ\"]')?.innerText.includes('เว็บไซต์')", 30);
  checks.failing_summary = await js("return document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"] h2').innerText");
  await shot("v3-light-overview-failing", 1200);
  variant = "degraded";
  await js("[...document.querySelectorAll('button')].find(b => b.innerText.includes('ปรับแต่งหน้าจอ')).click()");
  await sleep(400);
  await js("[...document.querySelectorAll('aside[role=dialog] button')].find(b => b.innerText.includes('คืนค่าเริ่มต้น')).click()");
  await js("document.querySelector('aside[role=dialog] button[aria-label=\"ปิด\"]').click()");
  await js("document.querySelector('button[aria-label=\"รีเฟรชข้อมูล\"]').click()");
  await waitFor("document.body.innerText.includes('ย้ายขึ้นก่อนเพราะมีรายการที่ต้องตรวจสอบ')", 30);
  checks.problem_card_promoted = await js("const g = document.querySelectorAll('section[aria-label]'); return [...document.querySelectorAll('[class*=groupCard]')][0]?.getAttribute('aria-label')");
  checks.stale_not_shown_as_normal = await js("return !document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"] h2').innerText.includes('ปกติ')");
  await shot("v3-light-overview-degraded", 1200);
  variant = "normal";

  }
  // ---------------------------------------------------------------- every page, light and dark, desktop
  if (runs("pages")) {
  const themes = QUICK ? ["light"] : ["light", "dark"];
  checks.infra_pages = {};
  for (const theme of themes) {
    await setTheme(theme);
    for (const p of INFRA) {
      await go("/dashboard/infrastructure" + p);
      await waitFor("document.querySelector('main h2, main [aria-label=\"สรุปสุขภาพระบบ\"], main [role=alert]')", 40);
      await sleep(1400);
      const name = (p || "/overview").slice(1);
      const r = { overflow: await overflow(), errorBox: await js("return document.body.innerText.includes('โหลดข้อมูลไม่สำเร็จ')"), lowContrast: await js(CONTRAST_SCAN) };
      checks.infra_pages[`${theme}:${name}`] = r;
      await shot(`v3-${theme}-${name}`, 200);
    }
  }
  // Domain policy tab
  await setTheme("light");
  await go("/dashboard/infrastructure/domains");
  await waitFor("[...document.querySelectorAll('[role=tab]')].some(t => t.innerText.includes('หลายโดเมน'))");
  await js("[...document.querySelectorAll('[role=tab]')].find(t => t.innerText.includes('หลายโดเมน')).click()");
  checks.policy_loads = await waitFor("document.querySelector('[data-testid=domain-policy]')", 30);
  checks.policy_external_blocker = await js("return document.body.innerText.includes('External Blocker')");
  checks.policy_apply_disabled = await js("return [...document.querySelectorAll('button')].find(b => b.innerText.includes('Apply สวิตช์ IP')).disabled");
  checks.policy_ip_switch_disabled_while_ip_canonical = await js("return document.querySelector('[role=switch][aria-label=\"การเข้าผ่าน IP โดยตรง\"]').disabled");
  await shot("v3-light-domains-policy", 1200);
  await js("document.querySelector('input[name=canonical]:not(:checked)').click()");
  await sleep(300);
  await js("document.querySelector('[role=switch][aria-label=\"การเข้าผ่าน IP โดยตรง\"]').click()");
  await sleep(400);
  checks.policy_preview_shows_release_and_external = await js("return document.body.innerText.includes('ต้องเผยแพร่ release') && document.body.innerText.includes('LINE Developers Console')");
  checks.policy_save_enabled_for_valid_draft = await js("return ![...document.querySelectorAll('button')].find(b => b.innerText.includes('บันทึกร่าง')).disabled");
  checks.policy_apply_still_disabled = await js("return [...document.querySelectorAll('button')].find(b => b.innerText.includes('Apply สวิตช์ IP')).disabled");
  await js("document.querySelector('input[aria-label=\"เพิ่มโดเมน\"]').value=''");
  await shot("v3-light-domains-policy-draft", 600);
  // Copy feedback
  await js("document.querySelector('[data-testid=domain-policy] button[aria-label^=\"คัดลอก\"]').click()");
  await sleep(200);
  await setTheme("dark");
  await go("/dashboard/infrastructure/domains");
  await waitFor("[...document.querySelectorAll('[role=tab]')].some(t => t.innerText.includes('หลายโดเมน'))");
  await js("[...document.querySelectorAll('[role=tab]')].find(t => t.innerText.includes('หลายโดเมน')).click()");
  await waitFor("document.querySelector('[data-testid=domain-policy]')", 30);
  checks.policy_dark_low_contrast = await js(CONTRAST_SCAN);
  await shot("v3-dark-domains-policy", 1200);

  // ---------------------------------------------------------------- admin back office, light and dark (no redesign)
  checks.admin_pages = {};
  for (const theme of themes) {
    await setTheme(theme);
    for (const p of ADMIN) {
      await go("/dashboard" + p);
      await waitFor("document.querySelector('.admin-shell header') && !document.body.innerText.includes('กำลังโหลด...')", 40);
      await sleep(1600);
      const name = "admin" + (p ? "-" + p.slice(1) : "");
      checks.admin_pages[`${theme}:${name}`] = { attr: await js("return document.documentElement.getAttribute('data-admin-theme')"), overflow: await overflow(), lowContrast: await js(CONTRAST_SCAN) };
      await shot(`v3-${theme}-${name}`, 200);
    }
  }
  // theme control in the existing header; the choice persists across reloads and pages
  await setTheme("light");
  await go("/dashboard/news");
  await waitFor("document.querySelector('.admin-shell header button[aria-label^=\"ธีม\"]')", 40);
  await js("document.querySelector('.admin-shell header button[aria-label^=\"ธีม\"]').click()");
  await sleep(300);
  checks.header_toggle_to_dark = await js("return document.documentElement.getAttribute('data-admin-theme')");
  await go("/dashboard/staff");
  checks.dark_survives_navigation_no_flash = await js("return document.documentElement.getAttribute('data-admin-theme')"); // set by the boot script before React
  await go("/dashboard/infrastructure");
  await waitFor("document.querySelector('[data-theme]')");
  checks.workspace_shares_theme = await js("return document.querySelector('[data-theme]').getAttribute('data-theme')");
  await go("/");
  await sleep(1500);
  checks.public_site_untouched = await js("return document.documentElement.getAttribute('data-admin-theme') === null && !document.querySelector('.admin-shell')");

  }
  // ---------------------------------------------------------------- responsive
  if (runs("responsive")) {
  await setTheme("light");
  checks.responsive = {};
  for (const w of QUICK ? [360, 1440] : [360, 390, 768, 1024, 1280, 1440, 1920]) {
    await viewport({ width: w, height: w < 800 ? 800 : 950 });
    const wide = [];
    for (const p of QUICK ? ["", "/domains"] : INFRA) {
      await go("/dashboard/infrastructure" + p);
      await waitFor("document.querySelector('main h2, main [aria-label=\"สรุปสุขภาพระบบ\"]')", 30);
      await sleep(900);
      const px = await overflow();
      if (px > 0) wide.push(`${p || "/"}: ${px}px`);
    }
    checks.responsive[w] = wide;
    if ([360, 768, 1920].includes(w)) {
      await go("/dashboard/infrastructure");
      await waitFor("document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"]')");
      await shot(`v3-light-overview-${w}`, 1500);
    }
    if (w === 360) {
      await js("document.querySelector('button[aria-label=\"เปิดเมนู\"]').click()");
      await sleep(500);
      checks.mobile_drawer_open = await js("return document.querySelector('aside').getBoundingClientRect().left >= 0");
      await shot("v3-light-mobile-drawer", 300);
      await go("/dashboard/news");
      await sleep(2500);
      checks.admin_news_360_overflow = await overflow();
    }
  }
  await viewport(null);
  }
  if (runs("roles")) await serverRoleChecks();
  checks.console_errors = [...new Set(consoleErrors)].slice(0, 20);
  }
  bidi.close();
  // Reduced motion: a second browser that prefers reduced motion gets no page, pulse or flow animation.
  // geckodriver runs one session at a time, so the first one ends here.
  await wd("DELETE", S); session = null;
  const rm = (await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"], prefs: { "ui.prefersReducedMotion": 1 } } } } })).sessionId;
  const R = `/session/${rm}`;
  const rjs = (script) => wd("POST", R + "/execute/sync", { script, args: [] });
  await wd("POST", R + "/url", { url: APP + "/api/e2e-blank" });
  const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token("super"), refresh_token: "synthetic", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: userObject(USERS.super) })).toString("base64url");
  await wd("POST", R + "/cookie", { cookie: { name: "sb-127-auth-token", value, path: "/" } });
  await wd("POST", R + "/url", { url: APP + "/dashboard/infrastructure" });
  for (let i = 0; i < 40 && !(await rjs("return !!document.querySelector('[aria-label=\"สรุปสุขภาพระบบ\"]')")); i++) await sleep(300);
  checks.reduced_motion = await rjs("const page = document.querySelector('main > div'); const pulse = document.querySelector('[class*=topoPulse]'); return { prefers: matchMedia('(prefers-reduced-motion: reduce)').matches, page: getComputedStyle(page).animationName, pulse: pulse ? getComputedStyle(pulse).animationName : 'n/a' }");
  await wd("DELETE", R);
} catch (error) {
  checks.error = String(error.message);
  checks.page_at_error = (await wd("POST", `/session/${session}/execute/sync`, { script: "return location.pathname + ' :: ' + document.body.innerText.slice(0, 300)", args: [] }).catch(() => "")).replace?.(/\n/g, " | ");
} finally {
  if (session) await wd("DELETE", `/session/${session}`).catch(() => {});
  driver.kill("SIGTERM");
  app.kill("SIGTERM");
  broker.close();
  await backend.close?.();
  rmSync(home, { recursive: true, force: true });
}
checks.broker_ops_called = [...new Set(calls)].sort();
writeFileSync(join(SHOTS, `infra-v3-e2e${PART ? "-" + PART : ""}.json`), JSON.stringify(checks, null, 1));
finish(checks);
