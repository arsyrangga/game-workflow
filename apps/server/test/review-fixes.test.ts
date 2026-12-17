import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import type { Gdd } from "@studio/shared";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/app.js";
import { saveSettings } from "../src/settings.js";
import { createProject, advance, setStageResult, approve, getProject, recoverStuckStages, STAGES } from "../src/pipeline/machine.js";
import { initWorkspace } from "../src/workspace.js";
import { runBuild } from "../src/gate/build.js";
import { safeWorkspacePath } from "../src/assets/paths.js";
import { normalizeGdd } from "../src/pipeline/gdd.js";
import { extractJson } from "../src/llm/json.js";
import { createLlmClient } from "../src/llm/client.js";
import { autofixStep } from "../src/pipeline/autofix.js";
import { createGit } from "../src/github/git.js";
import { openBootstrapPr, type GitClient, type GithubClient } from "../src/github/pr.js";
import { generateStyleBible } from "../src/pipeline/styleBible.js";
import { runBatch, regenerateAsset } from "../src/pipeline/batch.js";
import { ProviderError, type AssetProvider } from "../src/assets/providers/types.js";
import type { LlmClient } from "../src/llm/client.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rf-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const DIST = `require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','x');`;
function fixture(pkg: object) {
  const ws = fs.mkdtempSync(path.join(tmp, "fx-"));
  fs.mkdirSync(path.join(ws, "node_modules"));
  fs.writeFileSync(path.join(ws, "package.json"), JSON.stringify(pkg));
  return ws;
}

describe("gate: isolasi dan keandalan", () => {
  it("build tidak mewarisi rahasia dari environment server", async () => {
    process.env.STUDIO_SECRET_TEST = "top-secret";
    try {
      const ws = fixture({ scripts: { typecheck: "node -e \"0\"", build: `node -e "${DIST}console.log('SEEN='+(process.env.STUDIO_SECRET_TEST||'none'))"` } });
      const r = await runBuild(ws);
      expect(r.ok).toBe(true);
      expect(r.output).toContain("SEEN=none");
    } finally { delete process.env.STUDIO_SECRET_TEST; }
  });
  it("gate tidak lolos bila skrip build/typecheck hilang atau dist/index.html tidak dihasilkan", async () => {
    const noScripts = await runBuild(fixture({ scripts: {} }));
    expect(noScripts.ok).toBe(false);
    expect(noScripts.output).toMatch(/skrip build/i);
    const noDist = await runBuild(fixture({ scripts: { typecheck: "node -e \"0\"", build: "node -e \"0\"" } }));
    expect(noDist.ok).toBe(false);
    expect(noDist.output).toMatch(/dist\/index\.html/);
  });
});

describe("safeWorkspacePath: berkas yang dikelola sistem/berbahaya", () => {
  it.each([".github/workflows/x.yml", ".gitmodules", ".gitattributes", ".gitignore", "assets.manifest.json", "public/assets/hero.webp"])("menolak %s", (p) => {
    expect(() => safeWorkspacePath("/tmp/w", p)).toThrow(/invalid_workspace_path/);
  });
  it("tetap mengizinkan kode dan aset non-terkelola", () => {
    expect(() => safeWorkspacePath("/tmp/w", "src/Game.ts")).not.toThrow();
    expect(() => safeWorkspacePath("/tmp/w", "public/favicon.svg")).not.toThrow();
  });
});

describe("PR: branch unik per proyek dan retry", () => {
  it("openBootstrapPr memakai feat/initial-prototype-<8 huruf id proyek>", async () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    for (const s of STAGES.slice(1, 6)) { advance(db, p.id); setStageResult(db, p.id, s, "awaiting_approval", {}); approve(db, p.id, s); }
    setStageResult(db, p.id, "pr", "pending", { gateOk: true });
    const seen: string[] = [];
    const git: GitClient = { prepareBranch: async (b) => { seen.push(b); }, commitAll: async () => true, push: async (b) => { seen.push(b); } };
    const github: GithubClient = { createPull: async (a) => { seen.push(a.head); return { url: "u", number: 1 }; } };
    await openBootstrapPr(db, p.id, { git, github }, { owner: "o", name: "r" });
    expect(new Set(seen)).toEqual(new Set([`feat/initial-prototype-${p.id.slice(0, 8)}`]));
  });
  it("push ulang dengan riwayat berbeda (retry setelah PR gagal) berhasil", async () => {
    const remote = path.join(tmp, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
    const seed = path.join(tmp, "seed"); fs.mkdirSync(seed);
    const sh = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    sh(seed, "init", "-q", "-b", "main"); sh(seed, "config", "user.email", "t@t"); sh(seed, "config", "user.name", "t");
    fs.writeFileSync(path.join(seed, "LICENSE"), "MIT"); sh(seed, "add", "."); sh(seed, "commit", "-q", "-m", "i"); sh(seed, "push", "-q", remote, "main");
    const ws = path.join(tmp, "ws"); fs.mkdirSync(ws); sh(ws, "init", "-q");
    fs.writeFileSync(path.join(ws, "a.txt"), "1");
    const git = createGit(ws, { remoteUrl: remote });
    await git.prepareBranch("feat/x-1", "main"); await git.commitAll("satu"); await git.push("feat/x-1");
    fs.writeFileSync(path.join(ws, "a.txt"), "2");
    await git.prepareBranch("feat/x-1", "main"); await git.commitAll("dua"); await expect(git.push("feat/x-1")).resolves.toBeUndefined();
    expect(execFileSync("git", ["--git-dir", remote, "show", "feat/x-1:a.txt"], { encoding: "utf8" })).toBe("2");
  });
});

describe("pemulihan tahap dan timeout LLM", () => {
  it("recoverStuckStages mengubah running -> failed saja", () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    advance(db, p.id);
    expect(recoverStuckStages(db)).toBe(1);
    const st = getProject(db, p.id)!.stages;
    expect(st.find((s) => s.stage === "gdd")!.status).toBe("failed");
    expect(st.find((s) => s.stage === "concept")!.status).toBe("approved");
    expect(() => advance(db, p.id)).not.toThrow();
  });
  it("fetch LLM yang menggantung berakhir sebagai unreachable (timeout)", async () => {
    const server = http.createServer(() => { /* tidak pernah menjawab */ });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const db = openDb(":memory:"); saveSettings(db, { models: { architect: "m", bulk: "m" } });
      const cfg = loadConfig({ LLM_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, LLM_TIMEOUT_MS: "50" });
      const err = await createLlmClient(cfg, db).chat("architect", []).catch((e) => e);
      expect(err.kind).toBe("unreachable");
      expect(err.message).toMatch(/batas waktu/);
    } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
  });
});

describe("autofix: batas tercapai", () => {
  it("percobaan ke-4 menandai playtest failed dengan data error terakhir", async () => {
    const db = openDb(":memory:");
    const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    for (const s of STAGES.slice(1, 5)) { advance(db, p.id); setStageResult(db, p.id, s, "awaiting_approval", {}); approve(db, p.id, s); }
    initWorkspace(config, p);
    const llm: LlmClient = { chat: async () => { throw new Error("x"); }, chatJson: async (_r, _m, schema) => schema.parse({ files: [{ path: "src/main.ts", content: "//" }] }) };
    const errs = [{ message: "boom", source: "console" as const }];
    for (let i = 0; i < 3; i++) await autofixStep(db, p.id, errs, { llm, config });
    await expect(autofixStep(db, p.id, errs, { llm, config })).rejects.toThrow(/autofix_exhausted/);
    const st = getProject(db, p.id)!.stages.find((s) => s.stage === "playtest")!;
    expect(st.status).toBe("failed");
    expect(JSON.stringify(st.data)).toContain("boom");
  });
});

describe("batch: biaya dan konkurensi regenerate", () => {
  const spec = (id: string, kind: any) => ({ id, kind, name: id, description: "d" });
  const gdd: Gdd = { coreLoop: "a", controls: "b", scenes: [{ id: "s", name: "s", description: "" }], assets: [spec("a", "sprite"), spec("b", "sprite")] };
  async function setup(opts: { corruptFor?: string; delayMs?: number } = {}) {
    const db = openDb(":memory:"); saveSettings(db, { concurrency: 2 });
    const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
    const good = path.join(tmp, "good.png");
    fs.writeFileSync(good, await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 1, g: 1, b: 1, alpha: 1 } } }).png().toBuffer());
    const bad = path.join(tmp, "bad.png"); fs.writeFileSync(bad, "bukan gambar");
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    advance(db, p.id); setStageResult(db, p.id, "gdd", "awaiting_approval", gdd); approve(db, p.id, "gdd");
    let calls = 0;
    const seedream: AssetProvider = { id: "seedream", generate: async (s) => { calls++; await new Promise((r) => setTimeout(r, opts.delayMs ?? 1)); return { file: opts.corruptFor === s.id ? bad : good, mime: "image/png", meta: {} }; } };
    const providers = { seedream, sculta: seedream, tripo: seedream };
    await generateStyleBible(db, p.id, 1, { providers, config }); approve(db, p.id, "style_bible");
    return { db, config, p, providers, calls: () => calls };
  }
  const ledger = (db: any, id: string) => db.prepare("SELECT COUNT(*) AS n FROM cost_ledger WHERE project_id = ?").get(id).n as number;

  it("biaya tetap dicatat bila provider sudah mengembalikan hasil tetapi penyimpanan gagal", async () => {
    const s = await setup({ corruptFor: "b" });
    const before = ledger(s.db, s.p.id);
    const r = await runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 });
    expect(r.failed.map((f) => f.assetId)).toEqual(["b"]);
    expect(ledger(s.db, s.p.id) - before).toBe(2);
  });
  it("dua regenerate bersamaan pada aset berbeda tidak saling menimpa status tahap", async () => {
    const s = await setup({ delayMs: 20 });
    await runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 });
    setStageResult(s.db, s.p.id, "assets", "awaiting_approval", { ok: [], failed: [{ assetId: "a", error: "x" }, { assetId: "b", error: "y" }] });
    await Promise.all([regenerateAsset(s.db, s.p.id, "a", s), regenerateAsset(s.db, s.p.id, "b", s)]);
    const data = getProject(s.db, s.p.id)!.stages.find((x) => x.stage === "assets")!.data as any;
    expect(data.failed).toEqual([]);
    expect(data.ok.sort()).toEqual(["a", "b"]);
  });
  it("regenerate ganda pada aset yang sama ditolak (tidak ditagih dua kali)", async () => {
    const s = await setup({ delayMs: 30 });
    await runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 });
    const before = s.calls();
    const results = await Promise.allSettled([regenerateAsset(s.db, s.p.id, "a", s), regenerateAsset(s.db, s.p.id, "a", s)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(s.calls() - before).toBe(1);
    void ProviderError;
  });
});

describe("rute: perlindungan dari permintaan lintas-origin dan Host asing", () => {
  const app = () => buildApp(loadConfig({}), openDb(":memory:"));
  const body = { name: "x", idea: "y", engine: "phaser" };
  it("POST dari konteks cross-site/origin null ditolak 403; same-origin dan klien non-browser diterima; GET tidak dibatasi", async () => {
    const a = app();
    const post = (headers: Record<string, string>) => a.inject({ method: "POST", url: "/api/projects", payload: body, headers });
    expect((await post({ "sec-fetch-site": "cross-site" })).statusCode).toBe(403);
    expect((await post({ origin: "null" })).statusCode).toBe(403);
    expect((await post({ "sec-fetch-site": "same-origin" })).statusCode).toBe(200);
    expect((await post({})).statusCode).toBe(200);
    expect((await a.inject({ method: "GET", url: "/api/projects", headers: { "sec-fetch-site": "cross-site" } })).statusCode).toBe(200);
  });
  it("Host selain localhost/127.0.0.1 ditolak (DNS rebinding)", async () => {
    const a = app();
    expect((await a.inject({ method: "GET", url: "/api/health", headers: { host: "evil.example.com" } })).statusCode).toBe(403);
    expect((await a.inject({ method: "GET", url: "/api/health", headers: { host: "127.0.0.1:8787" } })).statusCode).toBe(200);
    expect((await a.inject({ method: "GET", url: "/api/health", headers: { host: "localhost:5173" } })).statusCode).toBe(200);
  });
  it("/play dengan persen-encoding rusak -> 400, bukan 500", async () => {
    const a = app();
    expect((await a.inject({ method: "GET", url: "/play/abc/%E0%A4%A" })).statusCode).toBeLessThan(500);
  });
});

describe("GDD dan JSON: korektness kecil", () => {
  it("normalizeGdd menjamin id unik walau LLM sudah memberi sufiks, dan mencadangkan prefix style-bible-", () => {
    const mk = (id: string) => ({ id, kind: "sprite" as const, name: id, description: "" });
    const g = normalizeGdd({ coreLoop: "a", controls: "b", scenes: [{ id: "s", name: "s", description: "" }], assets: [mk("coin"), mk("coin"), mk("coin-2"), mk("style-bible-1")] });
    const ids = g.assets.map((a) => a.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids.some((i) => i.startsWith("style-bible-"))).toBe(false);
  });
  it("extractJson memakai JSON mentah apa adanya walau isinya memuat pagar kode", () => {
    const raw = JSON.stringify({ files: [{ path: "README.md", content: "```ts\ncode\n```" }] });
    expect(extractJson(raw)).toEqual(JSON.parse(raw));
  });
});
