// Browser acceptance for the two workspaces against the synthetic backend (Firefox + geckodriver).
// Exits 1 when a check fails or the run stops early. Optional third argument: one part only (desktop | small | access).
// node tests/e2e/browser.mjs <screenshot-dir>   (after the same build as admin-api.mjs)
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import net from "node:net";
import { join } from "node:path";
import { finish } from "./verdict.mjs";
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
// Synthetic broker answers, keyed by operation, in the shapes the real broker returns.
const nowS = Math.floor(Date.now() / 1000);
const component = (key, status = "healthy", detail = "") => ({ key, label: key, status, detail, ageSeconds: 5 });
const overview = { components: ["website", "certificate", "postgres", "supabase", "replication", "secondary", "storage_sync", "offhost_backup", "deployment"].map((k) => component(k)).concat(component("backup", "stale", "สังเคราะห์")), latest: { app_ms: 120, cpu: 12, mem: 30, disk: 40 }, topology: { nodes: [], edges: [] } };
const points = Array.from({ length: 60 }, (_, i) => ({ t: nowS - (59 - i) * 60, cpu: 10 + (i % 7), mem: 40, swap: 0, disk: 31, inode: 8, dr: 2000 * i, dw: 9000, rx: 50000, tx: 20000, neterr: 0, app_ms: 100 + i, app_ok: true }));
const check = { domain: "www.dept.synthetic.test", records: { A: ["192.0.2.10"], AAAA: [], CNAME: [], CAA: [] }, servedByVercel: false, warning: null, expected: [{ type: "A", value: "192.0.2.10" }], checks: { aMatchesEndpoint: true, noUnexpectedAAAA: true, caaAllowsLetsEncrypt: true }, status: "healthy", message: "DNS ถูกต้อง", checkedAt: new Date().toISOString(), tls: { ok: false, error: "synthetic" }, instructions: { ready: true, text: "คำขอ DNS สังเคราะห์" }, compatibility: [{ item: "LINE Login callback", current: "ภายนอก", ready: null, action: "เพิ่ม callback" }] };

// Deployment Monitor fixtures: the shape of the real broker's `deployment` / `deploy.logs` answers for the failed
// PR #11 release (synthetic hashes), so the page is checked against the case that matters.
const sha = (c) => c.repeat(40);
const stageKeys = [["pr", "Pull Request"], ["merge", "Merge เข้า candidate"], ["ci", "GitHub CI"], ["approval", "อนุมัติ release"], ["attestation", "Attestation (Sigstore)"], ["detect", "Controller ตรวจพบ release"], ["download", "ดาวน์โหลด artifact"], ["integrity", "ตรวจความถูกต้อง artifact"], ["stage_prep", "เตรียม staging แยกขาด"], ["deps", "ติดตั้ง dependency"], ["build", "Next.js build"], ["stage_tests", "ทดสอบใน staging"], ["stage_health", "ตรวจสุขภาพใน staging"], ["activate", "สลับ release บน PRIMARY"], ["health", "ตรวจสุขภาพ production"], ["secondary", "Sync ไป SECONDARY"], ["done", "Deploy เสร็จ"]];
const failState = (i) => (i < 10 ? "success" : i === 10 ? "failed" : i === 16 ? "failed" : "skipped");
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const deployFixture = {
  repository: "synthetic/site", branch: "candidate", resultTh: "deploy ไม่สำเร็จ", enabled: true,
  status: { candidate_head: sha("c"), deployed_commit: sha("a"), result: "rejected: stage_next_build_failed", checkedAt: iso(-60_000) },
  timer: null, activeWorkingDirectory: "/synthetic/app", releases: [], journal: [{ at: iso(-3_700_000), event: "deploy_start", commit: sha("a"), run_id: "25" }, { at: iso(-3_600_000), event: "deploy_complete", commit: sha("a"), release_id: "app-synthetic-release" }, { at: iso(-170_000), event: "deploy_start", commit: sha("c"), run_id: "26" }, { at: iso(-2_000), event: "deploy_rejected", result: "stage_next_build_failed" }], history: [], reports: [], stageEvidence: [], gates: null, github: {}, rollback: { active: null, targets: [] },
  now: iso(0), running: false, enabled: true, current: { startedAt: iso(-170_000), finishedAt: iso(-2_000), seconds: 168 },
  stages: stageKeys.map(([key, label], i) => ({ key, label, state: failState(i), detail: key === "pr" ? "#11" : "", startedAt: null, finishedAt: null })),
  diagnosis: { step: "build", category: "next_build_failed", labelTh: "Next.js build ล้มใน staging", detail: { category: "module_not_found", labelTh: "หา module/ไฟล์ไม่เจอ (มักเป็นไฟล์นอก release artifact)" }, reason: "stage_next_build_failed", excerpt: "Failed to compile. ./src/x.ts Module not found: Can't resolve '../../supabase/migrations.json'", nextSteps: ["ดูบรรทัดข้อผิดพลาดด้านล่าง"], at: iso(-2_000), productionStillOn: sha("a"), rollback: "ไม่ต้อง rollback: ยังไม่ได้สลับ release" },
  timers: [{ timer: "itweb-deploy-controller.timer", label: "Deploy อัตโนมัติ", enabled: true, active: true, next: iso(125_000), last: iso(-175_000), lastResult: "success", running: false }, { timer: "itweb-github-watch.timer", label: "ตรวจสถานะ GitHub", enabled: false, active: false, next: null, last: null, lastResult: null, running: false }],
  pullRequest: 11, commitMessage: "Merge pull request #11 from synthetic/branch", workflow: { runId: 26, number: 26, event: "push", approvals: [{ state: "approved", user: "owner-synthetic" }] },
  comparison: { candidate: sha("c"), production: sha("a"), previousProduction: null, state: "deployment_failed", primaryBuildId: "itweb-synthetic", secondary: { status: "ok", buildIdMatches: true, at: iso(-600_000) }, compareUrl: `https://github.com/synthetic/site/compare/${"a".repeat(12)}...${"c".repeat(12)}`, releaseMismatch: false },
  lastSuccess: { at: iso(-3_600_000) }, lastFailure: { at: iso(-2_000), result: "stage_next_build_failed" },
};
// Hybrid deploy: a merged release that the trusted classifier marked manual and that waits for the GitHub approval.
const waitingFixture = {
  ...deployFixture, running: false, diagnosis: null,
  status: { candidate_head: sha("d"), candidate_message: "Merge pull request #21 from synthetic/x", deployed_commit: sha("a"), deployed_release: "app-synthetic-release",
    result: "waiting_for_release_authorization: approve 'Review deployments' -> candidate-release on the latest candidate run", checkedAt: iso(-30_000), hybrid_enabled: true,
    classification: { decision: "manual", final: false, base_commit: sha("a"), policy_version: "hybrid-synthetic", file_count: 2,
      reasons: [{ path: "src/lib/auth.ts", reason: "authentication/authorization/MFA/session", rule: "auth_security" }] },
    latest_run: { id: 4242, number: 99, status: "waiting", conclusion: null, url: "https://github.com/synthetic/site/actions/runs/4242",
      jobs: { verify: { status: "completed", conclusion: "success" }, attest_candidate_release: { status: "waiting", conclusion: null } } } },
  records: [{ deployment_id: "run-25-synthetic", commit: sha("a"), mode: "auto", result: "success", pr: 20, run_id: 25, started_at: iso(-3_700_000), ended_at: iso(-3_600_000),
    seconds: 540, classification: { decision: "auto", policy_version: "hybrid-synthetic", reasons: [] }, approval: { status: "not_required" }, primary: "active_and_healthy", secondary: "synced_after_deploy", rollback: "not_needed" }],
};
const deployLogs = { unit: "controller", count: 3, limit: 500, sanitized: true, observedAt: iso(0), lines: [
  { at: iso(-170_000), severity: "info", phase: "deploy", text: "deploy_start commit c" },
  { at: iso(-5_000), severity: "error", phase: "build", text: "Failed to compile. Module not found token=[ซ่อน]" },
  { at: iso(-2_000), severity: "warn", phase: "other", text: "deploy_rejected stage_next_build_failed" }] };
 const FIXTURES = {
  deployment: deployFixture,
  "deploy.logs": deployLogs,
  overview,
  history: { points, intervalSeconds: 60, collectingSince: new Date(Date.now() - 3600_000).toISOString() },
  performance: { processes: { byCpu: [{ name: "node", cpu: 12.5, rss: 3e8, count: 2 }], byMemory: [{ name: "postgres", cpu: 1, rss: 5e8, count: 9 }] }, containers: [{ name: "synthetic-db-1", cpu: "0.5%", memory: "200MiB / 30GiB" }], capacity: { disk: null, inode: null }, note: "ข้อมูลสังเคราะห์" },
  maintenance: { checklist: [{ key: "a", title: "สำรองข้อมูลได้หลังรีบูต", state: "attention", detail: "ยังไม่ติดตั้ง" }, { key: "b", title: "Configuration drift", state: "unknown", detail: "ยังไม่ได้ติดตั้ง" }], window: null, active: false, history: [] },
  guard: { installed: true, stale: false, generatedAt: nowS, watched: { files: 12, ports: 4, unreadable: [] }, ssh: { failed: 25, accepted: [{ user: "synthetic", from: "192.0.x.x", method: "publickey" }] }, firewall: { blocked: 3 }, healing: { enabled: false, last: null }, findings: [{ id: "ssh:bruteforce:x", category: "ssh", severity: "high", title: "พบการเดารหัส SSH", detail: "สังเคราะห์", firstSeen: nowS }] },
  security: { fail2ban: { available: true, currentlyBanned: 0, totalFailed: 0, totalBanned: 0 }, listeners: { publicPorts: [443], loopbackCount: 3 }, mfa: [{ role: "super_admin", users: 1, totpVerified: 1 }], authEvents7d: [], authRecent: [], failedLogins24h: 0, updates: { pending: 1, security: 0 }, unattendedUpgrades: true, controls: null, certificate: { state: "available", remainingHours: 100, chainTrusted: true }, policy: {}, credentials: [], githubGates: null, brokerAudit: [] },
  activity: { items: [{ at: new Date().toISOString(), source: "admin", server: "primary", severity: "info", title: "domain.add — ok", detail: "โดย super_admin@synthetic.invalid" }], total: 1, page: 1, pageSize: 50, pages: 1 },
  domains: { current: [{ domain: "synthetic.invalid", role: "ใช้งานอยู่" }], certificate: { state: "available", issuer: "Synthetic CA", notBefore: new Date().toISOString(), expiresAt: new Date(Date.now() + 5e8).toISOString(), remainingHours: 130, ipSan: false, chainTrusted: true, listener: true, renewal: [], profile: "synthetic" }, managed: [], approvedSuffixes: ["synthetic.test"], approvedEndpoints: [{ ipv4: "192.0.2.10" }], certificateStaging: true, activationAvailable: true, blockedReason: null },
  "domain.check": check,
  "domain.preview": { domain: check.domain, nginx: "server { server_name www.dept.synthetic.test; }" },
};
const socketPath = join(tmpdir(), `itweb-e2e-broker-${process.pid}.sock`);
const broker = net.createServer((conn) => conn.once("data", (line) => {
  const { op } = JSON.parse(line);
  conn.end(JSON.stringify(overviewEnabled && Object.hasOwn(FIXTURES, op)
    ? { ok: true, data: FIXTURES[op] }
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

const PART = process.argv[3];
if (PART && !["desktop", "small", "access"].includes(PART)) throw new Error("unknown part: " + PART);
const runs = (part) => !PART || PART === part;
let session;
try {
  for (const url of [WD + "/status", APP + "/login"]) for (let i = 0; i < 60; i++) { try { await fetch(url); break; } catch { await sleep(500); } }
  const created = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", webSocketUrl: true, "moz:firefoxOptions": { args: ["-headless"] } } } });
  session = created.sessionId;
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
  const login = async (who, tokenOptions = {}) => {
    const user = userObject(USERS[who]);
    const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token(who, tokenOptions), refresh_token: "synthetic", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user })).toString("base64url");
    // Set the cookie from a script-free response so a running page cannot rewrite the previous session.
    await go("/api/e2e-blank");
    await wd("DELETE", S + "/cookie");
    await wd("POST", S + "/cookie", { cookie: { name: "sb-127-auth-token", value, path: "/" } });
  };

  await size(1440, 950);
  await login("super");
  if (runs("desktop")) {
  await go("/dashboard");
  checks.dashboard_loads = await waitText("ศูนย์จัดการ AI และระบบเชื่อมต่อ");
  const labels = await js("return [...document.querySelectorAll('aside nav a')].map(a => a.innerText.trim())");
  checks.sidebar = labels;
  checks.sidebar_original_order_plus_two = JSON.stringify(labels) === JSON.stringify(["ภาพรวม", "สไลด์หน้าแรก", "ข่าว/ประกาศ", "บุคลากร", "หลักสูตร", "รายวิชา", "อุปกรณ์และห้องปฏิบัติการ", "ผลงานนักศึกษา", "ผลงานอาจารย์", "ข้อร้องเรียน", "ผู้ใช้งาน", "จัดการหน้าเว็บ", "ปรับธีมเว็บไซต์", "ตั้งค่าเว็บไซต์", "ศูนย์ควบคุมเซิร์ฟเวอร์", "ศูนย์จัดการ AI และระบบเชื่อมต่อ"]);
  await shot("legacy-dashboard-sidebar");

  const pages = [["infrastructure", "/dashboard/infrastructure", "ภาพรวมระบบ"], ["integrations", "/dashboard/integrations", "โมเดลหลัก"], ["providers", "/dashboard/integrations/providers", "โมเดลหลัก"], ["prompts", "/dashboard/integrations/prompts", "กติกาการเรียบเรียงข่าว"], ["jobs", "/dashboard/integrations/jobs", "ข่าวสมมติค้างเผยแพร่"], ["credentials", "/dashboard/integrations/credentials", "API key ใน Vault"], ["usage", "/dashboard/integrations/usage", "แยกตามโมเดล"], ["connections", "/dashboard/integrations/connections", "SMTP (อีเมลรีเซ็ตรหัสผ่านของ Supabase Auth)"]];
  for (const [name, path, marker] of pages) {
    await go(path);
    checks[`${name}_loads`] = await waitText(marker);
    checks[`${name}_no_legacy_sidebar`] = await js("return !document.body.innerText.includes('สไลด์หน้าแรก')");
    checks[`${name}_overflow_px`] = await overflow();
    await shot(`desktop-${name}`);
  }
  const axeSource = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
  const audit = async (name) => {
    await js(axeSource);
    const found = await wd("POST", S + "/execute/async", { script: "const done = arguments[0]; axe.run(document, { runOnly: ['wcag2a','wcag2aa'] }).then(r => done(r.violations.filter(v => ['serious','critical'].includes(v.impact)).flatMap(v => v.nodes.map(n => v.id + ' ' + (n.any[0]?.data?.contrastRatio ? n.any[0].data.fgColor + ' on ' + n.any[0].data.bgColor + ' = ' + n.any[0].data.contrastRatio : n.target.join(' '))))))", args: [] });
    if (found.length) checks[`a11y_${name}`] = [...new Set(found)];
    checks.a11y_pages_audited = (checks.a11y_pages_audited ?? 0) + 1;
  };
  overviewEnabled = true;
  for (const [name, path, marker] of [["diagnostics", "/dashboard/infrastructure/diagnostics", "พบสัญญาณผิดปกติ"], ["developer", "/dashboard/infrastructure/developer", "ขั้นตอนทำงานประจำ"], ["performance", "/dashboard/infrastructure/performance", "แนวโน้มความจุ"], ["maintenance", "/dashboard/infrastructure/maintenance", "รายการตรวจความพร้อม"], ["security", "/dashboard/infrastructure/security", "พบการเดารหัส SSH"], ["domains", "/dashboard/infrastructure/domains", "ที่อยู่เว็บไซต์ปัจจุบัน"]]) {
    await go(path);
    checks[`${name}_loads`] = await waitText(marker);
    checks[`${name}_overflow_px`] = await overflow();
    await sleep(800);
    await audit(name);
    await shot(`desktop-${name}`);
  }
  // Deployment Monitor inside the Deployment Center.
  await go("/dashboard/infrastructure/deploy");
  checks.monitor_loads = await waitText("Deployment Monitor");
  // compact by default: log and technical details stay closed; a failed run opens the pipeline by itself
  checks.monitor_default_collapsed = await js("return ['deploy-log','deploy-details','deploy-gates','deploy-releases','deploy-journal'].every(id => document.querySelector(`[data-testid=${id}]`)?.dataset.open === 'false')");
  checks.monitor_failed_opens_pipeline = await js("return document.querySelector('[data-testid=deploy-pipeline]').dataset.open === 'true'");
  checks.monitor_history_rows = await js("return [...document.querySelectorAll('[data-testid=deploy-history] > li')].map(l => l.dataset.result).join()");
  await shot("desktop-deploy-overview");
  await js("document.querySelectorAll('[data-section][data-open=false] > button').forEach(b => b.click())");
  checks.monitor_17_steps = await js("return document.querySelectorAll('[data-testid=deploy-monitor] ol[aria-label] li').length === 17");
  checks.monitor_failed_step_is_build = await js("const li=[...document.querySelectorAll('ol[aria-label] li')]; return li[10].dataset.state==='failed' && li[11].dataset.state==='skipped' && li[0].dataset.state==='success'");
  checks.monitor_diagnosis = await waitText("หา module/ไฟล์ไม่เจอ");
  checks.monitor_countdown_real = await js("return /นาที \\d\\d วินาที/.test(document.body.innerText) && !document.body.innerText.includes('ถึงเวลาแล้ว')");
  checks.monitor_disabled_timer_honest = await js("return document.body.innerText.includes('ปิดอยู่')");
  checks.monitor_compare_link = await js("return !!document.querySelector('a[href*=\"/compare/\"]')");
  checks.monitor_logs_shown = await waitText("deploy_rejected stage_next_build_failed");
  checks.monitor_log_error_marked = await js("return !!document.querySelector('[data-severity=error]')");
  checks.monitor_no_fake_percent = await js("return !/\\b\\d{1,3}\\s?%/.test(document.querySelector('[data-testid=deploy-monitor] ol[aria-label]').innerText)");
  checks.monitor_overflow_px = await overflow();
  await sleep(600);
  await audit("deploy_monitor");
  await shot("desktop-deploy-monitor");
  // Hybrid Auto Deploy: waiting manual approval -> owner notice and a direct link to that run.
  FIXTURES.deployment = waitingFixture;
  await go("/dashboard/infrastructure/deploy");
  checks.hybrid_waiting_shown = await waitText("ต้องอนุมัติ (Manual Approval)");
  checks.hybrid_owner_notice = await js("return document.querySelector('[data-testid=approval-notice]')?.innerText.includes('บัญชี GitHub เจ้าของของสาขาที่ใช้อีเมล IT ไม่ใช่บัญชีส่วนตัว') === true");
  checks.hybrid_direct_run_link = await js("const a=document.querySelector('[data-testid=approval-link]'); return a?.innerText.includes('ไปยังหน้าอนุมัติบน GitHub') && a.href === 'https://github.com/synthetic/site/actions/runs/4242'");
  checks.hybrid_reason = await js("return document.body.innerText.includes('src/lib/auth.ts')");
  checks.hybrid_records = await js("return document.querySelectorAll('[data-testid=deploy-records] > li').length === 1");
  checks.deploy_title = await js("return [...document.querySelectorAll('h2')].some(h => h.innerText.trim() === 'Deploy')");
  checks.deploy_menu_label = await js("const t=[...document.querySelectorAll('a[href=\"/dashboard/infrastructure/deploy\"]')].map(a=>a.innerText.trim()); return t.includes('Deploy') && !document.body.innerText.includes('การเผยแพร่เว็บไซต์')");
  checks.hybrid_overflow_px = await overflow();
  await sleep(600);
  await audit("deploy_hybrid");
  await shot("desktop-deploy-hybrid");
  FIXTURES.deployment = deployFixture;
  await go("/dashboard/infrastructure/domains");
  await waitText("ที่อยู่เว็บไซต์ปัจจุบัน");  // the page, not the sidebar entry that also says "โดเมน"
  // Wizard: type a domain, run the check, open the wizard (5 stages, 16 steps), open the preview.
  await js("const i = document.querySelector('[aria-label=\"ชื่อโดเมน\"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'www.dept.synthetic.test'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit()");
  await waitText("DNS ถูกต้อง");
  await sleep(800);
  const press = (label) => js("[...document.querySelectorAll('button')].find(b => b.innerText.trim() === arguments[0]).click()", label);
  await press("เพิ่มโดเมน");
  await waitText("ระบุโดเมน");
  await press("ถัดไป"); await press("ถัดไป");
  await press("ดูตัวอย่าง");
  checks.wizard_preview = await waitText("server_name");
  checks.wizard_steps = await js("return Number(document.querySelector('[data-testid=wizard]').getAttribute('data-steps'))");
  await press("ถัดไป");
  checks.wizard_activate_blocked_before_approval = await js("return [...document.querySelectorAll('[data-testid=wizard] ul > li')].find(l => l.innerText.includes('เปิดใช้ผ่านกลไก')).innerText.includes('ติดเงื่อนไข')");
  await shot("desktop-domain-wizard");
  for (const [name, path, marker] of [["integrations", "/dashboard/integrations", "โมเดลหลัก"], ["prompts", "/dashboard/integrations/prompts", "กติกาการเรียบเรียงข่าว"], ["credentials", "/dashboard/integrations/credentials", "API key ใน Vault"], ["jobs", "/dashboard/integrations/jobs", "ข่าวสมมติค้างเผยแพร่"], ["overview", "/dashboard/infrastructure", "ภาพรวมระบบ"]]) {
    await go(path);
    await waitText(marker);
    await audit(name);
  }
  overviewEnabled = false;
  await go("/dashboard/integrations/webhooks");
  await waitText("ตรวจลายเซ็น");
  await audit("webhooks");
  await go("/dashboard/integrations/usage");
  await waitText("แยกตามโมเดล");
  await audit("usage");
  await shot("desktop-usage-errors");
  await go("/dashboard/integrations/jobs");
  checks.job_queue_loads = await waitText("การตั้งเวลาและการเก็บข้อมูล");
  await audit("jobs");
  await shot("desktop-jobs");
  await go("/dashboard/integrations/settings");
  checks.config_history_loads = await waitText("ประวัติค่าตั้งและการย้อนกลับ");
  await audit("settings");
  await go("/dashboard/integrations/providers");
  await waitText("ผู้ให้บริการสำรอง");
  await audit("providers");
  await go("/dashboard/integrations/credentials");
  await waitText("API key ใน Vault");
  await audit("credentials");
  await go("/dashboard/integrations");
  await waitText("โมเดลหลัก");
  await js("[...document.querySelectorAll('main button')].find(b => b.innerText.includes('เพิ่มปุ่มลัด')).click()");
  await sleep(300);
  await js("[...document.querySelectorAll('[aria-label=\"ปุ่มลัด\"] label')].find(l => l.innerText.includes('Prompt Studio')).querySelector('input').click()");
  await audit("quick_actions");
  await shot("desktop-quick-actions");
  await go("/dashboard/integrations");
  await waitText("โมเดลหลัก");
  checks.quick_action_persists = await js("return [...document.querySelectorAll('[aria-label=\"ปุ่มลัด\"] button')].some(b => b.innerText.trim() === 'Prompt Studio')");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))");
  await sleep(500);
  checks.command_palette = await js("return !!document.querySelector('[aria-label=\"Command palette\"]')");
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await js("[...document.querySelectorAll('aside button')].find(b => b.getAttribute('aria-label')?.startsWith('ย่อเมนู')).click()");
  await sleep(500);
  checks.sidebar_collapses = await js("return document.querySelector('aside').offsetWidth < 90");
  await js("[...document.querySelectorAll('aside button')].find(b => b.getAttribute('aria-label')?.startsWith('ขยายเมนู')).click()");
  await js("document.querySelector('[role=radio][aria-label=\"ธีมมืด\"]').click()");
  await sleep(300);
  checks.theme_button_switches = await js("return document.querySelector('[data-theme]')?.getAttribute('data-theme') === 'dark'");
  await js("localStorage.setItem('itweb-infra-prefs-v1', JSON.stringify({theme:'dark'}))");
  await go("/dashboard/integrations/providers");
  await waitText("โมเดลหลัก");
  checks.dark_theme = await js("return document.querySelector('[data-theme]')?.getAttribute('data-theme')");
  checks.dark_theme_does_not_touch_body = await js("return getComputedStyle(document.body).backgroundColor");
  await shot("desktop-dark-providers");
  await js("localStorage.setItem('itweb-infra-prefs-v1', JSON.stringify({theme:'light'}))");

  }
  if (runs("small")) {
  overviewEnabled = true; // the monitor fixtures must answer on the small screens too
  for (const [device, width, height] of [["tablet", 820, 1100], ["mobile", 390, 844]]) {
    await size(width, height);
    for (const [name, path, marker] of [["integrations", "/dashboard/integrations", "โมเดลหลัก"], ["jobs", "/dashboard/integrations/jobs", "ข่าวสมมติค้างเผยแพร่"], ["infrastructure", "/dashboard/infrastructure", "ภาพรวมระบบ"], ["deploy_monitor", "/dashboard/infrastructure/deploy", "Deployment Monitor"]]) {
      await go(path);
      checks[`${device}_${name}_loads`] = await waitText(marker);
      checks[`${device}_${name}_overflow_px`] = await overflow();
      await shot(`${device}-${name}`);
    }
  }
  await js("document.querySelector('[aria-label=\"เปิดเมนู\"]').click()");
  await shot("mobile-menu");

  // Firefox will not shrink its window below ~500px, so a phone width needs the BiDi viewport override.
  const bidi = new WebSocket(created.capabilities.webSocketUrl);
  await new Promise((resolve, reject) => { bidi.onopen = resolve; bidi.onerror = reject; });
  const context = await wd("GET", S + "/window");
  let seq = 0;
  const viewport = (value) => new Promise((resolve, reject) => {
    const id = ++seq;
    bidi.onmessage = (m) => { const r = JSON.parse(m.data); if (r.id === id) r.type === "success" ? resolve() : reject(new Error(r.message)); };
    bidi.send(JSON.stringify({ id, method: "browsingContext.setViewport", params: { context, viewport: value } }));
  });
  await viewport({ width: 360, height: 740 });
  checks.phone_width = await js("return window.innerWidth");
  const wide = [];
  for (const path of ["", "/line", "/jobs", "/webhooks", "/providers", "/credentials", "/prompts", "/test", "/usage", "/history", "/settings"].map((p) => `/dashboard/integrations${p}`)
    .concat(["", "/diagnostics", "/servers", "/performance", "/database", "/backup", "/ha", "/deploy", "/domains", "/developer", "/security", "/maintenance", "/automation", "/activity", "/incidents", "/notifications", "/docs", "/settings"].map((p) => `/dashboard/infrastructure${p}`))) {
    await go(path);
    await sleep(2500);
    const px = await overflow();
    if (px > 0) wide.push(`${path}: ${px}px`);
  }
  checks.phone_pages_overflowing = wide;
  await shot("phone-360");
  checks.phone_header_fits = await js("const h = document.querySelector('h1'); return h.scrollWidth <= h.clientWidth && h.scrollHeight <= h.clientHeight + 1");
  await js("document.querySelector('[aria-label=\"เปิดเมนู\"]').click()");
  await sleep(500);
  checks.phone_theme_in_menu = await js("return [...document.querySelectorAll('aside [role=radio]')].filter(b => b.offsetWidth > 0).length === 3");
  await shot("phone-360-menu");
  await viewport(null);
  bidi.close();
  }

  if (runs("access")) {
  overviewEnabled = true;
  await size(1440, 950);
  // MFA is not forced: an account without a TOTP factor is let in (no notice, no read-only restriction); one with a factor must verify.
  await login("fresh", { aal: "aal1" });
  for (const [name, path, marker] of [["nomfa_infrastructure", "/dashboard/infrastructure", "ภาพรวมระบบ"], ["nomfa_integrations", "/dashboard/integrations", "โมเดลหลัก"]]) {
    await go(path);
    checks[name + "_enters"] = await waitText(marker);
    checks[name + "_notice_not_wall"] = await js("const t = document.body.innerText; return !t.includes('ยังไม่ได้เปิดใช้ MFA') && !t.includes('ดูได้อย่างเดียว') && !t.includes('ต้องยืนยัน MFA ก่อนเข้าใช้')");
    checks[name + "_no_redirect_to_setup"] = await js("return location.pathname.startsWith('/dashboard') && !location.pathname.startsWith('/dashboard/account')");
  }
  await shot("no-mfa-notice");
  await login("super", { aal: "aal1" });
  await go("/dashboard/integrations");
  checks.enrolled_unverified_still_blocked = await waitText("ต้องยืนยัน MFA ก่อนเข้าใช้");
  await login("staff");
  await go("/dashboard/integrations");
  checks.non_super_admin_blocked = await waitText("คุณไม่มีสิทธิ์เข้าถึงหน้านี้");
  checks.non_super_admin_page = (await js("return document.body.innerText.slice(0, 120)")).replace(/\n/g, " | ");
  }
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
finish(checks);
