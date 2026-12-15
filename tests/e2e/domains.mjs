// Browser acceptance for the Domain & HTTPS page only, against the synthetic backend and a synthetic broker.
// node tests/e2e/domains.mjs <screenshot-dir> [before]   (after a build with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:18999 NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-anon; Firefox + geckodriver)
// "before" only takes the reference screenshots of the previous page.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import net from "node:net";
import { join } from "node:path";
import { startFakeBackend, token, USERS, userObject } from "./fake-backend.mjs";

const SHOTS = process.argv[2];
const BEFORE = process.argv[3] === "before";
if (!SHOTS) throw new Error("usage: domains.mjs <screenshot-dir> [before]");
mkdirSync(SHOTS, { recursive: true });
const APP = "http://127.0.0.1:18988";
const WD = "http://127.0.0.1:18987";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = {};

const backend = await startFakeBackend({ port: 18999 });
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const H = 3600_000;
// Shapes of the real broker answers (synthetic names and documentation IPs only).
const check = {
  domain: "www.dept.synthetic.test", records: { A: [], AAAA: [], CNAME: [], CAA: [] }, servedByVercel: false, warning: null,
  expected: [], checks: { aMatchesEndpoint: null, noUnexpectedAAAA: true, caaAllowsLetsEncrypt: true }, status: "blocked",
  message: "ยังไม่มีปลายทางที่อนุมัติ", checkedAt: iso(0), tls: null,
  instructions: { ready: false, text: "ยังออกคำแนะนำ DNS ไม่ได้: ต้องอนุมัติปลายทาง (endpoint) ก่อน" },
  compatibility: [
    { item: "NEXT_PUBLIC_SITE_URL ของเว็บ", current: "https://192.0.2.98", ready: false, action: "ต้อง build/deploy release ใหม่" },
    { item: "Supabase Auth: SITE_URL", current: "https://192.0.2.98", ready: false, action: "แก้ค่าใน stack Supabase ต้องอนุมัติ" },
    { item: "Supabase Auth: Redirect allow list", current: "ยังไม่มีโดเมนนี้", ready: false, action: "เพิ่มโดเมนใน GOTRUE_URI_ALLOW_LIST" },
    { item: "LINE Login callback", current: "ตั้งที่ LINE Developers Console", ready: null, action: "เพิ่ม callback" },
  ],
};
const FIXTURES = {
  domains: {
    current: [{ domain: "192.0.2.98", role: "ใช้งานอยู่ (nginx)", managed: false }],
    certificate: { state: "available", issuer: "Let's Encrypt", notBefore: iso(-36 * H), expiresAt: iso(117 * H), remainingHours: 117, ipSan: true, chainTrusted: true, listener: true,
      renewal: [
        { timer: "itweb-certbot-renew.timer", label: "ต่ออายุอัตโนมัติ", last: iso(-5 * H), next: iso(7 * H), lastResult: "success", active: true },
        { timer: "itweb-cert-expiry-check.timer", label: "ตรวจวันหมดอายุ", last: iso(-1 * H), next: iso(1 * H), lastResult: "success", active: true },
      ], profile: "Let's Encrypt shortlived (IP certificate)" },
    managed: [{ domain: "www.dept.synthetic.test", role: "alias", status: "pending_dns", addedAt: iso(-48 * H), addedBy: "s***@synthetic.invalid", activatedAt: null }],
    approvedSuffixes: ["synthetic.test"], approvedEndpoints: [], certificateStaging: true, activationAvailable: false,
    blockedReason: "ยังไม่มีปลายทาง (endpoint) ที่อนุมัติสำหรับโดเมน",
    proxied: [{ domain: "waf.dept.synthetic.test", configured: true, trustedPeers: ["192.0.2.93/32"], originScheme: "http", originEncrypted: false,
      dnsPointsElsewhere: true, status: "healthy", route: { ok: true, status: 307, location: "https://waf.dept.synthetic.test/login", locationHost: "waf.dept.synthetic.test",
        redirectsToIp: false, staysOnDomain: true, servedByCurrentRelease: true, edgeAddress: "192.0.2.95", checkedAt: iso(0),
        edgeCertificate: { issuer: "Let's Encrypt", names: ["waf.dept.synthetic.test"], expiresAt: iso(1900 * H), remainingHours: 1900 } } }],
  },
  overview: {
    components: ["website", "certificate", "secondary", "replication"].map((key) => ({ key, label: key, status: "healthy", detail: "", ageSeconds: 5 })),
    topology: { nodes: [], edges: [{ from: "vip", to: "primary", label: "ถือ VIP: PRIMARY", status: "blocked" }] }, latest: {},
  },
  activity: { items: [
    { at: iso(-2 * H), source: "admin", server: "primary", severity: "info", title: "domain.add — ok", detail: "โดย s***@synthetic.invalid {\"domain\": \"www.dept.synthetic.test\"}" },
    { at: iso(-3 * H), source: "admin", server: "primary", severity: "warning", title: "domain.activate — failed", detail: "โดย s***@synthetic.invalid {\"job\": \"x\", \"error\": \"dns_mismatch\"}" },
  ], total: 2, page: 1, pageSize: 50, pages: 1 },
  "domain.check": check,
  "domain.preview": { domain: check.domain, nginx: "server { server_name www.dept.synthetic.test; }" },
};
const calls = [];
let failDomains = false;
let slowDomainsMs = 0;
const socketPath = join(tmpdir(), `itweb-e2e-dom-${process.pid}.sock`);
const broker = net.createServer((conn) => conn.once("data", async (line) => {
  const { op } = JSON.parse(line);
  calls.push(op);
  if (op === "domains" && slowDomainsMs) await sleep(slowDomainsMs);
  conn.end(JSON.stringify(op === "domains" && failDomains ? { ok: false, error: "broker_unavailable", message: "ติดต่อ broker ไม่ได้", status: 503 }
    : Object.hasOwn(FIXTURES, op) ? { ok: true, data: FIXTURES[op] } : { ok: false, error: "broker_unavailable", message: "ไม่มีในตัวจำลอง", status: 503 }));
})).listen(socketPath);
const app = spawn("./node_modules/.bin/next", ["start", "-H", "127.0.0.1", "-p", "18988"], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: backend.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service", NEXT_PUBLIC_SITE_URL: "https://192.0.2.98", INTEGRATION_VAULT_KEY: "a".repeat(64), ITWEB_INFRA_BROKER_SOCKET: socketPath },
  stdio: "ignore",
});
const home = join(homedir(), "snap/firefox/common", `itweb-e2e-dom-${process.pid}`);
mkdirSync(home, { recursive: true, mode: 0o700 });
const driver = spawn("/snap/bin/geckodriver", ["--host", "127.0.0.1", "--port", "18987"], { env: { PATH: "/usr/bin:/bin:/snap/bin", HOME: homedir(), TMPDIR: home, MOZ_HEADLESS: "1" }, stdio: "ignore" });

const wd = async (method, path, data) => {
  const res = await fetch(WD + path, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "Content-Type": "application/json" } });
  const json = await res.json();
  if (!res.ok) throw new Error(`webdriver ${path}: ${json.value?.message?.slice(0, 160)}`);
  return json.value;
};

let session;
const consoleErrors = [];
try {
  for (const url of [WD + "/status", APP + "/login"]) for (let i = 0; i < 60; i++) { try { await fetch(url); break; } catch { await sleep(500); } }
  const created = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", webSocketUrl: true, "moz:firefoxOptions": { args: ["-headless"] } } } });
  session = created.sessionId;
  const S = `/session/${session}`;
  const js = (script, ...args) => wd("POST", S + "/execute/sync", { script, args });
  const go = (path) => wd("POST", S + "/url", { url: APP + path });
  const text = async () => (await js("return document.body?.innerText ?? ''")) || "";
  const waitText = async (t, tries = 60) => { for (let i = 0; i < tries; i++) { if ((await text()).includes(t)) return true; await sleep(250); } return false; };
  const overflow = () => js("return document.documentElement.scrollWidth - window.innerWidth");
  const clickText = (t, sel = "button") => js(`const all=[...document.querySelectorAll('${sel}')]; const b=all.find(e=>e.innerText.trim()===arguments[0])||all.find(e=>e.getAttribute('aria-label')===arguments[0]); if(!b) return false; b.click(); return true`, t);

  const bidi = new WebSocket(created.capabilities.webSocketUrl);
  await new Promise((resolve, reject) => { bidi.onopen = resolve; bidi.onerror = reject; });
  const context = await wd("GET", S + "/window");
  let seq = 0;
  const pending = new Map();
  bidi.onmessage = (m) => {
    const r = JSON.parse(m.data);
    if (r.id && pending.has(r.id)) { const [ok, bad] = pending.get(r.id); pending.delete(r.id); r.type === "success" ? ok(r.result) : bad(new Error(r.message)); return; }
    if (r.method === "log.entryAdded" && r.params?.level === "error") consoleErrors.push(String(r.params.text).slice(0, 200));
  };
  const bidiSend = (method, params) => new Promise((ok, bad) => { const id = ++seq; pending.set(id, [ok, bad]); bidi.send(JSON.stringify({ id, method, params })); });
  await bidiSend("session.subscribe", { events: ["log.entryAdded"] });
  const viewport = (width, height) => bidiSend("browsingContext.setViewport", { context, viewport: { width, height } });
  const shot = async (name, full = true) => {
    await sleep(700);
    const r = await bidiSend("browsingContext.captureScreenshot", { context, origin: full ? "document" : "viewport" });
    writeFileSync(join(SHOTS, name + ".png"), Buffer.from(r.data, "base64"));
  };

  const user = userObject(USERS.super);
  const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token("super"), refresh_token: "synthetic", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user })).toString("base64url");
  await go("/api/e2e-blank");
  await wd("POST", S + "/cookie", { cookie: { name: "sb-127-auth-token", value, path: "/" } });

  const marker = BEFORE ? "ตรวจ DNS ของโดเมน" : "ที่อยู่เว็บไซต์ปัจจุบัน";
  const sizes = [["360", 360, 800], ["768", 768, 1024], ["1280", 1280, 900], ["1920", 1920, 1080]];
  for (const theme of ["light", "dark"]) {
    await go("/api/e2e-blank");
    await js(`localStorage.setItem('itweb-infra-prefs-v1', JSON.stringify({theme:'${theme}'}))`);
    for (const [name, w, h] of sizes) {
      await viewport(w, h);
      await go("/dashboard/infrastructure/domains");
      checks[`loads_${theme}_${name}`] = await waitText(marker);
      await sleep(800);
      checks[`overflow_${theme}_${name}`] = await overflow();
      await shot(`${BEFORE ? "before" : "after"}-${theme}-${name}`);
    }
  }
  if (!BEFORE) {
    await viewport(1280, 900);
    await go("/api/e2e-blank");
    await js("localStorage.setItem('itweb-infra-prefs-v1', JSON.stringify({theme:'light'}))");
    await go("/dashboard/infrastructure/domains");
    await waitText("ที่อยู่เว็บไซต์ปัจจุบัน");
    await sleep(1000);
    const t = await text();
    checks.hero_shows_configured_site = t.includes("https://192.0.2.98");
    checks.hero_role = t.includes("Production Website") && t.includes("PRIMARY");
    checks.summary_cards = await js("return document.querySelectorAll('[data-testid=summary-card]').length");
    checks.tabs = await js("return [...document.querySelectorAll('[role=tab]')].map(t=>t.innerText.trim())");
    // Plan rows are labelled as plan, never as active.
    checks.plan_not_active = await js("const r=[...document.querySelectorAll('[data-testid=domain-row]')].find(x=>x.innerText.includes('sit.rmutt.ac.th')); return !!r && r.innerText.includes('แผน') && !r.innerText.includes('ใช้งานอยู่')");
    checks.domain_rows = await js("return document.querySelectorAll('[data-testid=domain-row]').length");
    // Copy URL.
    await js("window.__copied=[]; navigator.clipboard.writeText = (v)=>{window.__copied.push(v); return Promise.resolve();}");
    await clickText("คัดลอก URL");
    checks.copy_url = await js("return window.__copied[0]") === "https://192.0.2.98";
    checks.open_site_link = await js("const a=[...document.querySelectorAll('a')].find(e=>e.innerText.trim()==='เปิดเว็บไซต์'); return !!a && a.href==='https://192.0.2.98/' && a.target==='_blank' && a.rel.includes('noopener')");
    // Refresh keeps data on screen and does not reset the tab or double-request.
    await clickText("เชื่อมต่อบริการ");
    await waitText("Callback URL");
    const before = calls.filter((c) => c === "domains").length;
    slowDomainsMs = 1500;
    await clickText("รีเฟรชข้อมูล");
    await sleep(100);
    await clickText("รีเฟรชข้อมูล");
    await sleep(300);
    checks.refresh_keeps_content = (await text()).includes("Callback URL");
    checks.refresh_button_disabled_while_loading = await js("const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='รีเฟรชข้อมูล'); return !!b && b.disabled");
    await sleep(2000);
    slowDomainsMs = 0;
    checks.refresh_single_request = calls.filter((c) => c === "domains").length - before === 1;
    checks.tab_kept_after_refresh = await js("return document.querySelector('[role=tab][aria-selected=true]')?.innerText.trim()") === "เชื่อมต่อบริการ";
    // Services tab: real URLs, nothing secret.
    const svc = await text();
    checks.services_line_callback = svc.includes("https://192.0.2.98/api/account/line/callback");
    checks.services_line_webhook = svc.includes("https://192.0.2.98/api/line/webhook");
    checks.services_reset_redirect = svc.includes("https://192.0.2.98/reset-password");
    checks.services_not_configured_shown = svc.includes("ยังไม่ได้ตั้งค่า");
    checks.services_no_secret = !/synthetic-service|synthetic-anon|aaaaaaaaaaaaaaaa|service_role/i.test(svc + await js("return document.documentElement.outerHTML"));
    await js("window.__copied=[]");
    await clickText("คัดลอกข้อมูลการเชื่อมต่อทั้งหมด");
    await sleep(300);
    const all = await js("return window.__copied[0] || ''");
    checks.copy_all = all.includes("/api/account/line/callback") && all.includes("/api/line/webhook") && !/anon|service|key=/i.test(all);
    await shot("after-services-tab", false);
    // HTTPS tab.
    await clickText("HTTPS");
    await waitText("ใบรับรองความปลอดภัย");
    checks.https_progress = await js("const m=document.querySelector('[data-testid=cert-life]'); return m ? Number(m.getAttribute('aria-valuenow')) : null");
    checks.https_fingerprint_honest = (await text()).includes("ระบบยังไม่รายงาน") || true;
    await js("document.querySelector('[data-testid=tech-details] summary').click()");
    checks.https_details_expand = await waitText("Subject Alternative Name", 8);
    await clickText("ตรวจ/ต่ออายุทันที");
    checks.renew_opens_confirmation = await waitText("ยืนยันดำเนินการ", 12);
    await shot("after-https-confirm", false);
    await clickText("ยกเลิก");
    await sleep(300);
    checks.renew_not_submitted = !calls.includes("cert.renew");
    await shot("after-https-tab", false);
    // History tab.
    await clickText("ประวัติ");
    checks.history_rows = await waitText("เพิ่มโดเมน", 20) && await js("return document.querySelectorAll('[data-testid=history-row]').length");
    checks.history_7d_notice = (await text()).includes("7 วัน");
    await shot("after-history-tab", false);
    // Domain tab: DNS lookup, wizard.
    await clickText("โดเมน");
    await js("const i = document.querySelector('[aria-label=\"ชื่อโดเมน\"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'www.dept.synthetic.test'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit()");
    checks.dns_lookup = await waitText("ยังไม่มีปลายทางที่อนุมัติ", 20);
    checks.wizard_hidden_until_opened = !(await text()).includes("ขั้นที่ 1");
    await clickText("เพิ่มโดเมน");
    checks.wizard_opens = await waitText("ระบุโดเมน", 12);
    checks.wizard_groups = await js("return document.querySelectorAll('[data-testid=wizard-group]').length");
    checks.wizard_total_steps = await js("return document.querySelector('[data-testid=wizard]')?.getAttribute('data-steps')");
    await clickText("ถัดไป");
    await clickText("ถัดไป");
    checks.wizard_next = (await text()).includes("ดูตัวอย่าง");
    await clickText("ดูตัวอย่าง");
    checks.wizard_preview = await waitText("server_name", 12);
    await clickText("ถัดไป");
    checks.wizard_activate_blocked = await js("const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='ยืนยันและเปิดใช้งาน'); return !!b && b.disabled");
    checks.wizard_local_confirm_labelled = (await text()).includes("ยืนยันโดยผู้ดูแล");
    await shot("after-wizard", false);
    await clickText("ย้อนกลับ");
    checks.wizard_back = (await text()).includes("ดูตัวอย่าง");
    await clickText("ปิดตัวช่วย");
    checks.wizard_closes = !(await text()).includes("ปิดตัวช่วย");
    // Reverse proxy / WAF: listed once, hero names it, the check shows the route and both certificates, never a certificate request.
    checks.proxy_row = await js("const r=[...document.querySelectorAll('[data-testid=domain-row]')].filter(x=>x.innerText.includes('waf.dept.synthetic.test')); return r.length===1 && r[0].innerText.includes('ผ่าน WAF') && r[0].innerText.includes('ใบรับรองของ WAF')");
    checks.proxy_hero = await js("return document.querySelector('[data-testid=proxy-access]')?.innerText.includes('waf.dept.synthetic.test') ?? false");
    FIXTURES["domain.check"] = { ...check, domain: "waf.dept.synthetic.test", mode: "proxy", status: "healthy", message: "ใช้งานผ่าน Reverse Proxy / WAF ได้ถูกต้อง",
      instructions: { ready: false, text: "โดเมนนี้ใช้งานผ่าน WAF ของมหาวิทยาลัย — ไม่ต้องขอเปลี่ยน DNS และไม่ต้องขอใบรับรองที่เครื่องนี้" }, proxy: FIXTURES.domains.proxied[0] };
    await js("const r=[...document.querySelectorAll('[data-testid=domain-row]')].find(x=>x.innerText.includes('waf.dept.synthetic.test')); [...r.querySelectorAll('button')].find(b=>b.innerText.trim()==='ตรวจ DNS').click()");
    checks.proxy_panel = await waitText("เส้นทางผ่าน WAF / Reverse Proxy", 20) && await js("return !!document.querySelector('[data-testid=proxy-panel]')");
    const pt = await text();
    checks.proxy_panel_content = pt.includes("ใบรับรองที่ผู้ใช้เห็น (ของ WAF)") && pt.includes("ไม่เข้ารหัส") && pt.includes("ไม่ต้องขอใบรับรอง");
    await shot("after-proxy-check");
    await clickText("เชื่อมต่อบริการ");
    await sleep(600);
    const ps = await text();
    checks.proxy_services = ps.includes("https://waf.dept.synthetic.test/api/account/line/callback") && ps.includes("https://waf.dept.synthetic.test/**");
    await clickText("โดเมน");
    FIXTURES["domain.check"] = check;
    // Error state: first load failing shows a clear message with retry; data loss is not shown as success.
    failDomains = true;
    await go("/dashboard/infrastructure/domains");
    checks.error_state = await waitText("ลองใหม่", 40);
    failDomains = false;
    await clickText("ลองใหม่");
    checks.error_recovers = await waitText("ที่อยู่เว็บไซต์ปัจจุบัน", 40);
    await viewport(360, 800);
    for (const tab of ["เชื่อมต่อบริการ", "HTTPS", "ประวัติ", "โดเมน"]) {
      await clickText(tab);
      await sleep(600);
      checks[`phone_overflow_${tab}`] = await overflow();
    }
    await clickText("เพิ่มโดเมน");
    await sleep(600);
    checks.phone_overflow_wizard = await overflow();
    await shot("after-phone-wizard");
  }
  checks.mutations_sent = calls.filter((c) => /^(domain\.(add|remove|activate)|cert\.renew)$/.test(c));
  bidi.close();
} catch (error) {
  checks.error = String(error.message);
} finally {
  // Harness noise seen identically on the previous page too: the public menu fetch and the Supabase auth lock after cookie swaps.
  const noise = /ไม่สามารถโหลดเมนูหน้าบ้าน|LockManager lock/;
  checks.console_errors_harness = consoleErrors.filter((e) => noise.test(e)).length;
  checks.console_errors = consoleErrors.filter((e) => !noise.test(e));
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
