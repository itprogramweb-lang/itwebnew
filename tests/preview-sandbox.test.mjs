// The preview sandbox must not reach host services, secrets or home directories.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { sandboxArgs } from "../scripts/dev/preview.mjs";

const available = spawnSync("bwrap", ["--unshare-all", "--ro-bind", "/", "/", "true"]).status === 0;

test("sandboxed code sees no host network, home directory or secrets", { skip: !available && "bubblewrap not usable here" }, async () => {
  const base = mkdtempSync(join(tmpdir(), "itweb-sandbox-test-"));
  for (const d of ["work/node_modules", "relay", "modules"]) mkdirSync(join(base, d), { recursive: true });
  const host = net.createServer((c) => c.end("host")).listen(0, "127.0.0.1");
  await new Promise((r) => host.once("listening", r));
  const probe = `
    const net = require("node:net"), fs = require("node:fs");
    const seen = (p) => { try { fs.readdirSync(p); return true; } catch { return false; } };
    const done = (hostReached) => console.log(JSON.stringify({ hostReached,
      paths: [${JSON.stringify(homedir())}, "/etc/itweb-candidate", "/etc/itweb-deploy", "/run/itweb-infra", "/var/lib", "/srv"].filter(seen),
      env: Object.keys(process.env).filter((k) => /KEY|TOKEN|SECRET|PASSWORD/i.test(k)) }));
    net.connect(${host.address().port}, "127.0.0.1").on("connect", () => done(true)).on("error", () => done(false));`;
  try {
    const args = sandboxArgs({ work: join(base, "work"), relay: join(base, "relay"), modules: join(base, "modules"), node: process.execPath });
    process.env.SYNTHETIC_PARENT_SECRET = "must-not-leak";
    const result = await new Promise((resolve, reject) => {
      import("node:child_process").then(({ execFile }) => execFile("bwrap", [...args, process.execPath, "-e", probe], (e, out) => (e ? reject(e) : resolve(JSON.parse(out)))));
    });
    assert.deepEqual(result, { hostReached: false, paths: [], env: [] });
  } finally {
    delete process.env.SYNTHETIC_PARENT_SECRET;
    host.close();
    rmSync(base, { recursive: true, force: true });
  }
});
