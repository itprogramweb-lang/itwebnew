// Preview a git revision with synthetic data, contained so that unreviewed code is safe to run:
//   node scripts/dev/preview.mjs <revision> [--hours 2]
//   node scripts/dev/preview.mjs status | stop
// bubblewrap: no network, no home directory, no /etc or /run secrets, only an exported copy of the revision.
// systemd (user): memory, CPU and run-time limits. One preview at a time; loopback only.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const APP_PORT = 3200, API_PORT = 3201;
const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();

export function sandboxArgs({ work, relay, modules, node }) {
  const ro = (path) => (existsSync(path) ? ["--ro-bind", path, path] : []);
  return [
    "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
    ...ro("/usr"), ...ro("/bin"), ...ro("/lib"), ...ro("/lib64"), "--ro-bind", dirname(dirname(node)), dirname(dirname(node)),
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
    "--bind", work, "/work", "--ro-bind", modules, "/work/node_modules", "--bind", relay, "/relay",
    "--setenv", "PATH", `${dirname(node)}:/usr/bin:/bin`, "--setenv", "HOME", "/tmp",
    "--setenv", "PREVIEW_APP_PORT", String(APP_PORT), "--setenv", "PREVIEW_API_PORT", String(API_PORT),
    "--chdir", "/work",
  ];
}

const lockPath = () => join(tmpdir(), `itweb-preview-${process.getuid()}.lock`);
const statePath = () => join(tmpdir(), `itweb-preview-${process.getuid()}.json`);

/** The running preview, if its process is still alive. Stale files are ignored. */
export function previewStatus(file = statePath()) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    process.kill(state.pid, 0);
    return state;
  } catch {
    return null;
  }
}

async function main() {
  const [revision, ...rest] = process.argv.slice(2);
  if (revision === "status" || revision === "stop") {
    const state = previewStatus();
    if (!state) return void console.log("no preview is running");
    if (revision === "stop") {
      process.kill(state.pid, "SIGTERM");
      return void console.log("stopping the preview");
    }
    const health = await fetch(`http://127.0.0.1:${APP_PORT}/login`, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? "healthy" : `http ${r.status}`), () => "starting or unreachable");
    return void console.log(`${state.sha.slice(0, 12)} ${health}, expires ${new Date(state.expiresAt).toLocaleString()}\nlog: ${state.log}`);
  }
  const hours = rest[0] === "--hours" ? Number(rest[1]) : 2;
  if (!revision || revision.startsWith("-") || !(hours > 0 && hours <= 8)) {
    console.error("usage: node scripts/dev/preview.mjs <revision> [--hours 0..8]");
    process.exit(2);
  }
  const sha = git("rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`);
  if (git("show", `${sha}:package-lock.json`) !== readFileSync(join(root, "package-lock.json"), "utf8").trim()) {
    console.error("That revision locks different dependencies. Check it out in its own worktree, run npm ci, and run preview from there.");
    process.exit(1);
  }
  const lock = lockPath();
  try { writeFileSync(lock, String(process.pid), { flag: "wx" }); }
  catch {
    const owner = Number(readFileSync(lock, "utf8"));
    try { process.kill(owner, 0); console.error(`A preview is already running (pid ${owner}).`); process.exit(1); } catch { writeFileSync(lock, String(process.pid)); }
  }

  const base = mkdtempSync(join(tmpdir(), "itweb-preview-"));
  const work = join(base, "work"), relay = join(base, "relay");
  mkdirSync(join(work, "node_modules"), { recursive: true });
  mkdirSync(relay);
  const tar = join(base, "src.tar");
  execFileSync("git", ["-C", root, "archive", "--format=tar", "-o", tar, sha]);
  execFileSync("tar", ["-xf", tar, "-C", work]);
  // The sandbox runner comes from this checkout, never from the revision being previewed.
  mkdirSync(join(work, ".preview"));
  for (const file of ["preview-inside.mjs", "synthetic-supabase.mjs", "app-env.mjs"]) {
    writeFileSync(join(work, ".preview", file), readFileSync(join(root, "scripts/dev", file), "utf8").replace('"../db/migrate.mjs"', '"./migrate.mjs"'));
  }
  writeFileSync(join(work, ".preview", "migrate.mjs"), readFileSync(join(root, "scripts/db/migrate.mjs"), "utf8")
    .replace('join(dirname(fileURLToPath(import.meta.url)), "..", "..")', '"/work"'));
  for (const file of ["scripts/db/supabase_stub.sql", "scripts/db/checks.sql", "supabase/migrations.json"]) {
    if (!existsSync(join(work, file))) {
      mkdirSync(dirname(join(work, file)), { recursive: true });
      writeFileSync(join(work, file), readFileSync(join(root, file)));
    }
  }

  const node = process.execPath;
  const log = join(base, "preview.log");
  const output = openSync(log, "a");
  const unit = `itweb-preview-${process.pid}`;
  const child = spawn("systemd-run", [
    "--user", "--scope", "--quiet", "--collect", `--unit=${unit}`,
    "-p", "MemoryMax=4G", "-p", "CPUQuota=100%", "-p", "TasksMax=256", "-p", `RuntimeMaxSec=${Math.round(hours * 3600)}`,
    "bwrap", ...sandboxArgs({ work, relay, modules: join(root, "node_modules"), node }), node, "/work/.preview/preview-inside.mjs",
  ], { stdio: ["ignore", output, output] });

  const bridges = [["app", APP_PORT], ["api", API_PORT]].map(([name, port]) => net.createServer((client) => {
    const upstream = net.connect(join(relay, `${name}.sock`));
    client.pipe(upstream).pipe(client);
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  }).listen(port, "127.0.0.1"));

  const cleanup = () => {
    for (const server of bridges) server.close();
    rmSync(base, { recursive: true, force: true });
    rmSync(lock, { force: true });
    rmSync(statePath(), { force: true });
  };
  writeFileSync(statePath(), JSON.stringify({ pid: process.pid, sha, log, expiresAt: Date.now() + hours * 3600_000 }), { mode: 0o600 });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => { try { execFileSync("systemctl", ["--user", "stop", `${unit}.scope`]); } catch { child.kill(); } });
  }
  child.on("exit", (code) => {
    if (code) console.error(readFileSync(log, "utf8").split("\n").slice(-25).join("\n"));
    cleanup();
    console.log("preview ended and was removed");
    process.exit(code ?? 0);
  });

  const timer = setInterval(async () => {
    if (!existsSync(join(relay, "app.sock"))) return;
    try {
      const res = await fetch(`http://127.0.0.1:${APP_PORT}/login`);
      if (!res.ok) return;
      clearInterval(timer);
      console.log(`preview ${sha.slice(0, 12)} ready: http://127.0.0.1:${APP_PORT}/login (expires in ${hours} h)\nlog: ${log}`);
    } catch { /* still starting */ }
  }, 2000);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
