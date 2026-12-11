// Screenshot existing pages from two builds (same synthetic data) so they can be compared pixel by pixel.
// node tests/e2e/visual.mjs <baseline-dir> <head-dir> <out-dir>
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { startFakeBackend, token, USERS, userObject } from "./fake-backend.mjs";

const [BASE, HEAD, OUT] = process.argv.slice(2);
if (!OUT) throw new Error("usage: visual.mjs <baseline-dir> <head-dir> <out-dir>");
const APP = "http://127.0.0.1:18998", WD = "http://127.0.0.1:18997";
const PAGES = [["home", "/"], ["news", "/news"], ["about", "/about"], ["contact", "/contact"], ["login", "/login"], ["dashboard", "/dashboard"], ["dashboard-news", "/dashboard/news"], ["dashboard-settings", "/dashboard/settings"], ["dashboard-theme", "/dashboard/theme"]];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backend = await startFakeBackend({ port: 18999, lenientReads: true });
const home = join(homedir(), "snap/firefox/common", `itweb-visual-${process.pid}`);
mkdirSync(home, { recursive: true, mode: 0o700 });
const driver = spawn("/snap/bin/geckodriver", ["--host", "127.0.0.1", "--port", "18997"], { env: { PATH: "/usr/bin:/bin:/snap/bin", HOME: homedir(), TMPDIR: home, MOZ_HEADLESS: "1" }, stdio: "ignore" });
const wd = async (method, path, data) => {
  const res = await fetch(WD + path, { method, body: data === undefined ? undefined : JSON.stringify(data), headers: { "Content-Type": "application/json" } });
  const json = await res.json();
  if (!res.ok) throw new Error(`webdriver ${path}: ${json.value?.message?.slice(0, 160)}`);
  return json.value;
};
try {
  for (let i = 0; ; i++) { try { await wd("GET", "/status"); break; } catch (e) { if (i > 60) throw e; await sleep(500); } }
  for (const [label, dir] of [["baseline", BASE], ["head", HEAD]]) {
    mkdirSync(join(OUT, label), { recursive: true });
    const app = spawn(process.execPath, [`${dir}/node_modules/next/dist/bin/next`, "start", "-H", "127.0.0.1", "-p", "18998"], {
      cwd: dir, stdio: "ignore",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_SUPABASE_URL: backend.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service", NEXT_PUBLIC_SITE_URL: "https://synthetic.invalid" },
    });
    for (let i = 0; i < 80; i++) { try { await fetch(APP + "/login"); break; } catch { await sleep(250); } }
    const session = (await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"], prefs: { "ui.prefersReducedMotion": 1 } } } } })).sessionId;
    const S = `/session/${session}`;
    await wd("POST", S + "/window/rect", { width: 1440, height: 950 });
    await wd("POST", S + "/url", { url: APP + "/api/e2e-blank" });
    const value = "base64-" + Buffer.from(JSON.stringify({ access_token: token("super"), refresh_token: "synthetic", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: "bearer", user: userObject(USERS.super) })).toString("base64url");
    for (const [name, path] of PAGES) {
      if (name === "dashboard") await wd("POST", S + "/cookie", { cookie: { name: "sb-127-auth-token", value, path: "/" } });
      await wd("POST", S + "/url", { url: APP + path });
      await sleep(5000);
      // Freeze carousels, transitions and the caret so only real differences remain.
      await wd("POST", S + "/execute/sync", { script: "const s=document.createElement('style');s.textContent='*{transition:none!important;animation:none!important;caret-color:transparent!important}';document.head.append(s);window.scrollTo(0,0)", args: [] });
      await sleep(500);
      writeFileSync(join(OUT, label, `${name}.png`), Buffer.from(await wd("GET", S + "/screenshot"), "base64"));
    }
    await wd("DELETE", S);
    app.kill("SIGTERM");
    await new Promise((r) => app.once("exit", r));
  }
} finally {
  driver.kill();
  backend.server.close();
  rmSync(home, { recursive: true, force: true });
}
console.log(PAGES.map(([n]) => n).join(" "));
