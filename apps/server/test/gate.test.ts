import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { createProject, advance, setStageResult, approve, getProject, STAGES } from "../src/pipeline/machine.js";
import { initWorkspace } from "../src/workspace.js";
import { runBuild } from "../src/gate/build.js";
import { checkAssetIntegrity } from "../src/gate/assetIntegrity.js";
import { runGate } from "../src/gate/index.js";
import type { LlmClient } from "../src/llm/client.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gate-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function fixture(scripts: Record<string, string>, files: Record<string, string> = {}) {
  const ws = fs.mkdtempSync(path.join(tmp, "fx-"));
  fs.mkdirSync(path.join(ws, "node_modules"), { recursive: true });
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "package.json"), JSON.stringify({ name: "fx", scripts }));
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(ws, f)), { recursive: true }); fs.writeFileSync(path.join(ws, f), c); }
  return ws;
}

describe("runBuild", () => {
  it("lolos bila typecheck dan build exit 0", async () => {
    const ws = fixture({ typecheck: "node -e \"process.exit(0)\"", build: "node -e \"require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','x');console.log('dibangun')\"" });
    const r = await runBuild(ws);
    expect(r.ok).toBe(true);
    expect(r.output).toContain("dibangun");
  });
  it("gagal: ok false dan keluaran error disertakan; build tidak dijalankan bila typecheck gagal", async () => {
    const ws = fixture({ typecheck: "node -e \"console.error('TS2304: Cannot find name x'); process.exit(2)\"", build: "node -e \"console.log('JANGAN-JALAN')\"" });
    const r = await runBuild(ws);
    expect(r.ok).toBe(false);
    expect(r.output).toContain("TS2304");
    expect(r.output).not.toContain("JANGAN-JALAN");
  });
});

describe("checkAssetIntegrity", () => {
  it("melaporkan referensi aset di kode yang berkasnya tidak ada di public/", () => {
    const ws = fixture({}, {
      "src/main.ts": 'this.load.image("hero", "assets/hero.webp"); this.load.image("bg", `assets/bg.png`); load("/assets/models/orc.glb")',
      "index.html": '<img src="assets/logo.png">',
      "public/assets/hero.webp": "x",
      "public/assets/models/orc.glb": "x",
    });
    const r = checkAssetIntegrity(ws);
    expect(r.missing.map((m) => m.path).sort()).toEqual(["assets/bg.png", "assets/logo.png"]);
    expect(r.missing.find((m) => m.path === "assets/bg.png")!.file).toBe("src/main.ts");
  });
  it("manifest yang menunjuk berkas hilang juga dilaporkan; tidak ada referensi -> bersih", () => {
    const ws = fixture({}, { "src/main.ts": "console.log(1)", "assets.manifest.json": JSON.stringify({ assets: [{ id: "a", file: "assets/a.webp", path: "public/assets/a.webp" }] }) });
    expect(checkAssetIntegrity(ws).missing).toEqual([{ file: "assets.manifest.json", path: "assets/a.webp" }]);
    expect(checkAssetIntegrity(fixture({}, { "src/main.ts": "x" })).missing).toEqual([]);
  });
});

describe("runGate", () => {
  function project() {
    const db = openDb(":memory:");
    const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    for (const s of STAGES.slice(1, 6)) { advance(db, p.id); setStageResult(db, p.id, s, "awaiting_approval", {}); approve(db, p.id, s); }
    const ws = initWorkspace(config, p);
    fs.mkdirSync(path.join(ws, "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(ws, "package.json"), JSON.stringify({ scripts: { typecheck: "node check.cjs", build: "node -e \"require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','x')\"" } }));
    return { db, config, p, ws };
  }
  const fixer = (ws: string): LlmClient => ({
    chat: async () => { throw new Error("x"); },
    chatJson: async (_r, _m, schema) => { return schema.parse({ files: [{ path: "check.cjs", content: "process.exit(0)" }] }); },
  });

  it("build gagal lalu diperbaiki LLM pada retry ke-1 -> ok, retries 1", async () => {
    const { db, config, p, ws } = project();
    fs.writeFileSync(path.join(ws, "check.cjs"), "console.error('TS9999'); process.exit(1)");
    const r = await runGate(db, p.id, { llm: fixer(ws), config });
    expect(r).toEqual({ ok: true, retries: 1 });
  });
  it("tidak pernah lolos: berhenti setelah 3 retry dan ok false", async () => {
    const { db, config, p, ws } = project();
    fs.writeFileSync(path.join(ws, "check.cjs"), "process.exit(1)");
    const llm: LlmClient = { chat: async () => { throw new Error("x"); }, chatJson: async (_r, _m, schema) => schema.parse({ files: [{ path: "src/noop.ts", content: "//" }] }) };
    const r = await runGate(db, p.id, { llm, config });
    expect(r).toEqual({ ok: false, retries: 3 });
    expect(getProject(db, p.id)!.stages.find((s) => s.stage === "pr")!.status).not.toBe("approved");
  });
  it("sudah bersih sejak awal -> ok, retries 0, hasil tercatat sebagai gateOk di data tahap pr", async () => {
    const { db, config, p, ws } = project();
    fs.writeFileSync(path.join(ws, "check.cjs"), "process.exit(0)");
    const r = await runGate(db, p.id, { llm: fixer(ws), config });
    expect(r).toEqual({ ok: true, retries: 0 });
    expect((getProject(db, p.id)!.stages.find((s) => s.stage === "pr")!.data as any).gateOk).toBe(true);
  });
});
