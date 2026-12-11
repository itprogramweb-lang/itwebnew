// `npm run dev:synthetic`: the app in development mode with a throwaway database. For your own code;
// use preview.mjs for code you have not reviewed.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startSynthetic, PASSWORD, ROLES } from "./synthetic-supabase.mjs";
import { appEnv } from "./app-env.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const port = Number(process.env.PORT || 3100);
const backend = await startSynthetic({ port: Number(process.env.SYNTHETIC_PORT || 3101) });
const env = appEnv(root, { supabaseUrl: backend.url, anonKey: backend.anonKey, serviceKey: backend.serviceKey, siteUrl: `http://localhost:${port}` });

console.log(`\nเว็บ:    http://localhost:${port}/login\nบัญชี:   ${ROLES.map((r) => `${r}@synthetic.invalid`).join(", ")}\nรหัสผ่าน: ${PASSWORD}\nข้อมูลทั้งหมดเป็นข้อมูลสังเคราะห์ และหายเมื่อปิด\n`);
const app = spawn(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "dev", "-H", "127.0.0.1", "-p", String(port)], { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));
app.on("exit", async (code) => { await backend.close(); process.exit(code ?? 0); });
