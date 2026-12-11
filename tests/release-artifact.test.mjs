// The controller builds from the attested release artifact (src, public, scripts and a few root files), not from a
// full checkout. CI builds from the checkout, so a source file that reaches outside the artifact passes CI and then
// fails staging (PR #11: src/app/api/admin/developer/status/route.ts imported ../../supabase/migrations.json).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_DIRECTORIES = ["src", "public", "scripts"];
const ROOT_FILES = new Set(readFileSync(join(root, "scripts/create_release_artifact.py"), "utf8")
  .match(/ROOT_FILES = \{([^}]*)\}/s)[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1)));

const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const inArtifact = (abs) => {
  const rel = relative(root, abs).split("\\").join("/");
  return ROOT_FILES.has(rel) || ROOT_DIRECTORIES.some((d) => rel === d || rel.startsWith(d + "/"));
};

test("every relative import and file read in src stays inside the release artifact", () => {
  const offenders = [];
  for (const file of walk(join(root, "src")).filter((f) => /\.(tsx?|jsx?|mjs|cjs|json)$/.test(f))) {
    if (file.endsWith(".json")) continue;
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from|import|require\()\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = resolve(dirname(file), m[1]);
      if (!inArtifact(target)) offenders.push(`${relative(root, file)} -> ${m[1]}`);
    }
    for (const m of text.matchAll(/(?:readFileSync|readFile|existsSync|join|resolve)\([^)]*process\.cwd\(\)[^)]*["']([a-z_-]+)\//g)) {
      if (!ROOT_DIRECTORIES.includes(m[1])) offenders.push(`${relative(root, file)} reads ${m[1]}/ at runtime`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the Developer Center manifest copy inside src matches supabase/migrations.json", () => {
  assert.equal(readFileSync(join(root, "src/lib/developer/migrations.json"), "utf8"), readFileSync(join(root, "supabase/migrations.json"), "utf8"));
});

test("a real release artifact type-checks on its own (what the controller's staging builds)", { timeout: 300_000 }, () => {
  const out = mkdtempSync(join(tmpdir(), "itweb-artifact-"));
  try {
    const sha = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); // artifacts are cut from a commit
    execFileSync("mkdir", ["-p", join(out, "tar")]);
    writeFileSync(join(out, "BUILD_ID"), "itweb-0123456789abcdef0123456789abcdef\n"); // CI runs tests before any build exists
    execFileSync("python3", ["-I", join(root, "scripts/create_release_artifact.py"), "--revision", sha, "--repository", "o/r", "--ref", "refs/heads/candidate",
      "--run-id", "1", "--build-id-file", join(out, "BUILD_ID"), "--output", join(out, "tar")], { cwd: root, stdio: "pipe" });
    const extracted = join(out, "src");
    execFileSync("mkdir", ["-p", extracted]);
    execFileSync("tar", ["-xf", join(out, "tar/release.tar"), "-C", extracted]);
    assert.ok(!existsSync(join(extracted, "supabase")), "supabase/ must not be part of the artifact");
    execFileSync("ln", ["-s", join(root, "node_modules"), join(extracted, "node_modules")]);
    execFileSync(join(root, "node_modules/.bin/tsc"), ["--noEmit", "-p", extracted], { stdio: "pipe", timeout: 240_000 });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
