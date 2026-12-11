// Build a disposable database from supabase/migrations.json.
//   node scripts/db/migrate.mjs            embedded PostgreSQL (PGlite), nothing to install
//   node scripts/db/migrate.mjs --psql     the server named by PG* variables (CI); refuses non-loopback hosts
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...p) => readFileSync(join(root, ...p), "utf8");

export function inventory() {
  const manifest = JSON.parse(read("supabase", "migrations.json"));
  const listed = [...manifest.migrations, ...manifest.seedOnly];
  const onDisk = readdirSync(join(root, "supabase")).filter((f) => f.endsWith(".sql"));
  const unlisted = onDisk.filter((f) => !listed.includes(f));
  const missing = listed.filter((f) => !onDisk.includes(f));
  if (unlisted.length || missing.length) {
    throw new Error(`migrations.json out of date; unlisted: ${unlisted.join(", ") || "-"}; missing: ${missing.join(", ") || "-"}`);
  }
  return manifest;
}

// Statements that can lose data need an explicit marker so a reviewer sees them.
export function destructive(sql) {
  const code = sql.replace(/--.*$/gm, "");
  const hits = code.match(/\b(drop\s+(table|column|schema)|truncate\s+(table\s+)?[a-z_."]+)\b/gi) ?? [];
  return /--\s*destructive-reviewed:/i.test(sql) ? [] : hits;
}

export async function openEmbedded() {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.waitReady;
  return db;
}

export async function applyAll(exec, { seeds = false } = {}) {
  const manifest = inventory();
  await exec(read("scripts", "db", "supabase_stub.sql"));
  const files = seeds ? [...manifest.migrations, ...manifest.seedOnly] : manifest.migrations;
  for (const file of files) {
    try {
      await exec(read("supabase", file));
    } catch (error) {
      throw new Error(`${file}: ${String(error.stderr || error.message).split("\n").slice(0, 3).join(" ")}`);
    }
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let exec;
  if (process.argv.includes("--psql")) {
    if (!["127.0.0.1", "localhost"].includes(process.env.PGHOST ?? "")) {
      console.error("--psql only runs against a loopback PGHOST (disposable database)");
      process.exit(2);
    }
    exec = async (sql) => execFileSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, stdio: ["pipe", "pipe", "pipe"] });
  } else {
    const db = await openEmbedded();
    exec = (sql) => db.exec(sql);
  }
  try {
    const files = await applyAll(exec, { seeds: true });
    await exec(read("scripts", "db", "checks.sql"));
    console.log(`OK: applied ${files.length} files and security checks passed`);
  } catch (error) {
    console.error(`FAILED: ${error.stderr || error.message}`);
    process.exit(1);
  }
  process.exit(0);
}
