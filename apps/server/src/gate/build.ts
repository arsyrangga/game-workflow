import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface BuildResult { ok: boolean; output: string }

/** Environment minimal: kode hasil LLM (skrip npm, vite.config) tidak boleh melihat kunci API/token milik server. */
function safeEnv(): NodeJS.ProcessEnv {
  const keep = ["PATH", "HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP", "LANG", "SystemRoot", "APPDATA", "LOCALAPPDATA"];
  const env: NodeJS.ProcessEnv = { CI: "1" };
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

function sh(cmd: string, args: string[], cwd: string, timeoutMs = 300_000): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: safeEnv() });
    let out = "";
    const timer = setTimeout(() => { out += "\n[timeout]"; p.kill("SIGKILL"); }, timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => { clearTimeout(timer); resolve({ code: 127, output: out + String(e) }); });
    p.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? 1, output: out }); });
  });
}

const tail = (s: string) => (s.length > 8000 ? s.slice(-8000) : s);

/**
 * npm install bila perlu, lalu `npm run typecheck` dan `npm run build`. Kedua skrip wajib ada dan
 * build wajib menghasilkan dist/index.html; gate tidak boleh lolos hanya karena skrip dihapus.
 */
export async function runBuild(ws: string): Promise<BuildResult> {
  let scripts: Record<string, string> = {};
  try { scripts = JSON.parse(fs.readFileSync(path.join(ws, "package.json"), "utf8")).scripts ?? {}; } catch { /* ditangani di bawah */ }
  for (const name of ["typecheck", "build"]) {
    if (!scripts[name]) return { ok: false, output: `package.json tidak memiliki skrip ${name}; skrip build dan typecheck wajib ada.` };
  }
  let log = "";
  if (!fs.existsSync(path.join(ws, "node_modules"))) {
    const i = await sh("npm", ["install", "--no-audit", "--no-fund"], ws);
    log += i.output;
    if (i.code !== 0) return { ok: false, output: tail(`npm install gagal\n${log}`) };
  }
  fs.rmSync(path.join(ws, "dist"), { recursive: true, force: true });
  for (const script of ["typecheck", "build"]) {
    const r = await sh("npm", ["run", script], ws);
    log += r.output;
    if (r.code !== 0) return { ok: false, output: tail(`npm run ${script} gagal (exit ${r.code})\n${log}`) };
  }
  if (!fs.existsSync(path.join(ws, "dist", "index.html"))) {
    return { ok: false, output: tail(`Build selesai tetapi dist/index.html tidak dihasilkan.\n${log}`) };
  }
  return { ok: true, output: tail(log) };
}
