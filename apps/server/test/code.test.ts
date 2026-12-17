import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { Gdd } from "@studio/shared";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { createProject, advance, setStageResult, approve, getProject } from "../src/pipeline/machine.js";
import { initWorkspace, workspacePath } from "../src/workspace.js";
import { generateCode, applyPatch } from "../src/pipeline/code.js";
import { safeWorkspacePath } from "../src/assets/paths.js";
import { saveAsset } from "../src/assets/store.js";
import type { LlmClient, ChatMessage } from "../src/llm/client.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "code-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const gdd: Gdd = { coreLoop: "lompat", controls: "spasi", scenes: [{ id: "s", name: "s", description: "" }], assets: [{ id: "hero", kind: "sprite", name: "Hero", description: "kucing" }] };

async function ready(engine: "phaser" | "three") {
  const db = openDb(":memory:");
  const config = loadConfig({ DATA_DIR: path.join(tmp, "data"), WORKSPACE_DIR: path.join(tmp, "ws") });
  const p = createProject(db, { name: "x", idea: "y", engine });
  advance(db, p.id); setStageResult(db, p.id, "gdd", "awaiting_approval", gdd); approve(db, p.id, "gdd");
  for (const s of ["style_bible", "assets"] as const) { advance(db, p.id); setStageResult(db, p.id, s, "awaiting_approval", {}); approve(db, p.id, s); }
  const ws = initWorkspace(config, p);
  const src = path.join(tmp, "hero.png");
  fs.writeFileSync(src, await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 1, g: 1, b: 1, alpha: 1 } } }).png().toBuffer());
  await saveAsset(db, path.join(ws, "public", "assets"), p.id, gdd.assets[0]!, { file: src, mime: "image/png", meta: { prompt: "kucing oranye", seed: 7 } }, "seedream");
  return { db, config, p, ws };
}
const llmWith = (files: { path: string; content: string }[], seen?: { messages?: ChatMessage[] }): LlmClient => ({
  chat: async () => { throw new Error("x"); },
  chatJson: async (_r, m, schema) => { if (seen) seen.messages = m; return schema.parse({ files }); },
});

describe("initWorkspace", () => {
  it.each(["phaser", "three"] as const)("menyalin template %s, git init, folder assets", async (engine) => {
    const { ws } = await ready(engine);
    const pkg = JSON.parse(fs.readFileSync(path.join(ws, "package.json"), "utf8"));
    expect(pkg.scripts.build).toBeDefined();
    expect(pkg.dependencies[engine === "phaser" ? "phaser" : "three"]).toBeDefined();
    expect(fs.existsSync(path.join(ws, ".git"))).toBe(true);
    expect(fs.existsSync(path.join(ws, "public", "assets"))).toBe(true);
  });
});

describe("safeWorkspacePath", () => {
  it("menjaga huruf besar/kecil nama berkas kode, menolak keluar dari workspace dan folder terlarang", () => {
    const root = "/tmp/w";
    expect(safeWorkspacePath(root, "src/Player.ts")).toBe(path.join(root, "src", "Player.ts"));
    for (const bad of ["../x", "/etc/x", "src/../../x", ".git/config", "node_modules/x/index.js", "", "C:\\x"]) expect(() => safeWorkspacePath(root, bad)).toThrow(/invalid_workspace_path/);
  });
});

describe("generateCode", () => {
  it("menulis berkas, prompt memuat path aset valid, manifest berisi prompt/seed, tahap awaiting_approval", async () => {
    const { db, config, p, ws } = await ready("phaser");
    const seen: { messages?: ChatMessage[] } = {};
    const r = await generateCode(db, p.id, { llm: llmWith([{ path: "src/main.ts", content: "console.log('hi')" }, { path: "src/Player.ts", content: "export {}" }], seen), config });
    expect(r.filesChanged.sort()).toEqual(["src/Player.ts", "src/main.ts"]);
    expect(fs.readFileSync(path.join(ws, "src/main.ts"), "utf8")).toBe("console.log('hi')");
    expect(JSON.stringify(seen.messages)).toContain("assets/hero.webp");
    const manifest = JSON.parse(fs.readFileSync(path.join(ws, "assets.manifest.json"), "utf8"));
    expect(manifest.assets[0]).toMatchObject({ id: "hero", file: "assets/hero.webp", path: "public/assets/hero.webp", provider: "seedream", prompt: "kucing oranye", seed: 7 });
    expect(getProject(db, p.id)!.stages.find((s) => s.stage === "code")!.status).toBe("awaiting_approval");
  });
  it("path berbahaya: seluruh keluaran ditolak, tidak ada berkas tertulis, tahap failed", async () => {
    const { db, config, p, ws } = await ready("phaser");
    const before = fs.readFileSync(path.join(ws, "src/main.ts"), "utf8");
    await expect(generateCode(db, p.id, { llm: llmWith([{ path: "src/ok.ts", content: "1" }, { path: "../../etc/x", content: "2" }]), config })).rejects.toThrow(/invalid_workspace_path/);
    expect(fs.existsSync(path.join(ws, "src/ok.ts"))).toBe(false);
    expect(fs.readFileSync(path.join(ws, "src/main.ts"), "utf8")).toBe(before);
    expect(getProject(db, p.id)!.stages.find((s) => s.stage === "code")!.status).toBe("failed");
  });
  it("menolak bila tahap aset belum disetujui", async () => {
    const db = openDb(":memory:");
    const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    await expect(generateCode(db, p.id, { llm: llmWith([]), config })).rejects.toMatchObject({ code: "stage_locked" });
  });
});

describe("applyPatch", () => {
  it("menerapkan diff unified pada berkas yang ada", async () => {
    const { ws } = await ready("phaser");
    fs.writeFileSync(path.join(ws, "src/a.ts"), "let a = 1;\nlet b = 2;\n");
    const patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n let a = 1;\n-let b = 2;\n+let b = 3;\n";
    await applyPatch(ws, patch);
    expect(fs.readFileSync(path.join(ws, "src/a.ts"), "utf8")).toBe("let a = 1;\nlet b = 3;\n");
  });
  it("menolak diff yang menyentuh path di luar workspace", async () => {
    const { ws } = await ready("phaser");
    const patch = "--- a/../x.txt\n+++ b/../x.txt\n@@ -0,0 +1 @@\n+x\n";
    await expect(applyPatch(ws, patch)).rejects.toThrow();
    expect(fs.existsSync(path.join(path.dirname(ws), "x.txt"))).toBe(false);
  });
});
