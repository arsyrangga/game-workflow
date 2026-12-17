import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface BuildResult { ok: boolean; output: string }

function sh(cmd: string, args: string[], cwd: string, timeoutMs = 300_000): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, CI: "1" } });
    let out = "";
    const timer = setTimeout(() => { out += "\n[timeout]"; p.kill("SIGKILL"); }, timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => { clearTimeout(timer); resolve({ code: 127, output: out + String(e) }); });
    p.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, output: out }); });
  });
}

const tail = (s: string) => (s.length > 8000 ? s.slice(-8000) : s);

/** npm install bila perlu, lalu `npm run typecheck` (tsc --noEmit) dan `npm run build` (vite build). */
export async function runBuild(ws: string): Promise<BuildResult> {
  let log = "";
  if (!fs.existsSync(path.join(ws, "node_modules"))) {
    const i = await sh("npm", ["install", "--no-audit", "--no-fund"], ws);
    log += i.output;
    if (i.code !== 0) return { ok: false, output: tail(`npm install gagal\n${log}`) };
  }
  for (const script of ["typecheck", "build"]) {
    const r = await sh("npm", ["run", script, "--if-present"], ws);
    log += r.output;
    if (r.code !== 0) return { ok: false, output: tail(`npm run ${script} gagal (exit ${r.code})\n${log}`) };
  }
  return { ok: true, output: tail(log) };
}
