// Compare two production builds of the app on this machine against the synthetic backend.
// node tests/e2e/perf.mjs <baseline-dir> <head-dir>   (both already built with the same public values)
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { startFakeBackend } from "./fake-backend.mjs";

const [BASE, HEAD] = process.argv.slice(2);
if (!BASE || !HEAD) throw new Error("usage: perf.mjs <baseline-dir> <head-dir>");
const PORT = 18998, APP = `http://127.0.0.1:${PORT}`, PAGES = ["/", "/news", "/login"], ROUNDS = 40;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(p * list.length))];
const rss = (pid) => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024);

async function measure(dir) {
  const app = spawn(process.execPath, [`${dir}/node_modules/next/dist/bin/next`, "start", "-H", "127.0.0.1", "-p", String(PORT)], {
    cwd: dir, stdio: "ignore",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:18999", NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service", NEXT_PUBLIC_SITE_URL: "https://synthetic.invalid" },
  });
  const out = {};
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(APP + "/login"); break; } catch { await sleep(250); } }
    for (const page of PAGES) {
      for (let i = 0; i < 5; i++) await (await fetch(APP + page)).text(); // warm up
      const times = [];
      let html = "";
      for (let i = 0; i < ROUNDS; i++) {
        const t = performance.now();
        const res = await fetch(APP + page);
        html = await res.text();
        times.push(performance.now() - t);
        if (res.status !== 200) throw new Error(`${page}: HTTP ${res.status}`);
      }
      const scripts = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]))];
      let bytes = 0;
      for (const s of scripts) bytes += (await (await fetch(APP + s)).arrayBuffer()).byteLength;
      out[page] = { medianMs: +q(times, 0.5).toFixed(1), p95Ms: +q(times, 0.95).toFixed(1), htmlKB: +(html.length / 1024).toFixed(1), assetsKB: +(bytes / 1024).toFixed(1), assets: scripts.length };
    }
    out.serverRssMB = rss(app.pid);
  } finally {
    app.kill("SIGTERM");
    await new Promise((r) => app.once("exit", r));
  }
  return out;
}

const backend = await startFakeBackend({ port: 18999, lenientReads: true });
// Alternate twice so that warm caches or background load do not favour either side.
const runs = [];
for (const [label, dir] of [["baseline", BASE], ["head", HEAD], ["head", HEAD], ["baseline", BASE]]) runs.push({ label, ...(await measure(dir)) });
backend.server.close();
console.log(JSON.stringify(runs));
for (const page of PAGES) {
  const pick = (label, key) => runs.filter((r) => r.label === label).map((r) => r[page][key]);
  console.log(page, ["medianMs", "p95Ms", "assetsKB"].map((k) => `${k} ${pick("baseline", k).join("/")} -> ${pick("head", k).join("/")}`).join(" | "));
}
console.log("server RSS MB", runs.map((r) => `${r.label}:${r.serverRssMB}`).join(" "));
