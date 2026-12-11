// Runs inside the sandbox started by preview.mjs: no network except its own loopback.
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { startSynthetic } from "./synthetic-supabase.mjs";
import { appEnv } from "./app-env.mjs";

const APP = Number(process.env.PREVIEW_APP_PORT), API = Number(process.env.PREVIEW_API_PORT);
const backend = await startSynthetic({ port: API });
const env = { ...process.env, ...appEnv("/work", { supabaseUrl: `http://127.0.0.1:${API}`, anonKey: backend.anonKey, serviceKey: backend.serviceKey, siteUrl: `http://127.0.0.1:${APP}` }) };
const next = "/work/node_modules/next/dist/bin/next";

console.log("preview: building");
if (spawnSync(process.execPath, [next, "build", "--webpack"], { cwd: "/work", env, stdio: "inherit" }).status !== 0) process.exit(1);
const app = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(APP)], { cwd: "/work", env, stdio: "inherit" });
app.on("exit", (code) => process.exit(code ?? 1));

// The only way in: unix sockets in the shared directory, bridged to loopback ports by preview.mjs.
for (const [name, port] of [["app", APP], ["api", API]]) {
  net.createServer((client) => {
    const upstream = net.connect(port, "127.0.0.1");
    client.pipe(upstream).pipe(client);
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  }).listen(`/relay/${name}.sock`);
}
