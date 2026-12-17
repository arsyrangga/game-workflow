import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { openDb } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { workspacePath } from "../src/workspace.js";
import { openBootstrapPr, type GitClient, type GithubClient } from "../src/github/pr.js";
import type { LlmClient } from "../src/llm/client.js";
import type { AssetProvider } from "../src/assets/providers/types.js";

describe("smoke ujung-ke-ujung (LLM, provider, git, GitHub ditiru)", () => {
  it("ide -> GDD -> style bible -> aset -> kode -> playtest -> gate -> PR; semua tahap approved dan biaya konsisten", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-"));
    try {
      const png = path.join(tmp, "src.png");
      fs.writeFileSync(png, await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 9, g: 9, b: 9, alpha: 1 } } }).png().toBuffer());
      const gdd = {
        coreLoop: "lompat dan kumpulkan ikan", controls: "spasi", scenes: [{ id: "s", name: "S", description: "" }],
        assets: [
          { id: "hero", kind: "sprite", name: "Hero", description: "kucing" },
          { id: "peti", kind: "model_geo", name: "Peti", description: "peti kayu" },
          { id: "orc", kind: "model_organic", name: "Orc", description: "orc" },
        ],
      };
      const llm: LlmClient = {
        chat: async () => { throw new Error("tidak dipakai"); },
        chatJson: async (_r, m, schema) => schema.parse(m[0]!.content.includes("game designer") ? gdd : { files: [{ path: "src/main.ts", content: "console.log('game')\n" }] }),
      };
      const mk = (id: string, mime: string): AssetProvider => ({ id, generate: async (s, ctx) => { fs.mkdirSync(ctx.workDir, { recursive: true }); const f = path.join(ctx.workDir, `${s.id}.bin`); fs.copyFileSync(png, f); return { file: f, mime, meta: { prompt: s.description, polygons: 12 } }; } });
      const providers = { seedream: mk("seedream", "image/png"), sculta: mk("sculta", "model/gltf-binary"), tripo: mk("tripo", "model/gltf-binary") };
      const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
      const db = openDb(":memory:");
      const app = buildApp(config, db, { llm, providers });
      const post = (url: string, payload?: unknown) => app.inject({ method: "POST", url, payload: payload as any });
      const ok = async (url: string, payload?: unknown) => { const r = await post(url, payload); expect(r.statusCode, `${url}: ${r.body}`).toBe(200); return r.json(); };

      await app.inject({ method: "PUT", url: "/api/settings", payload: { prices: { tripo: 0.3 }, models: { architect: "m1", bulk: "m2" } } });
      const { id } = await ok("/api/projects", { name: "Kucing", idea: "platformer kucing", engine: "phaser" });
      const base = `/api/projects/${id}`;

      await ok(`${base}/gdd/generate`); await ok(`${base}/stages/gdd/approve`);
      await ok(`${base}/style-bible`, { n: 2 }); await ok(`${base}/stages/style_bible/approve`);
      const est = await ok(`${base}/cost/estimate`, { selection: {} });
      expect(est.totalUsd).toBeCloseTo(0.32, 10);
      const run = await ok(`${base}/assets/run`, { selection: {}, approvedUsd: est.totalUsd });
      expect(run.failed).toEqual([]);
      await ok(`${base}/stages/assets/approve`);
      await ok(`${base}/code/generate`); await ok(`${base}/stages/code/approve`);

      // ganti skrip build template dengan no-op agar tes tidak memerlukan jaringan/npm install
      const ws = workspacePath(config, id);
      fs.writeFileSync(path.join(ws, "package.json"), JSON.stringify({ scripts: { typecheck: "node -e \"0\"", build: "node -e \"require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','x')\"" } }));
      fs.mkdirSync(path.join(ws, "node_modules"), { recursive: true });
      await ok(`${base}/playtest/ready`); await ok(`${base}/stages/playtest/approve`);
      expect(await ok(`${base}/gate`)).toEqual({ ok: true, retries: 0 });

      let prBody = "";
      const git: GitClient = { prepareBranch: async () => {}, commitAll: async () => true, push: async () => {} };
      const github: GithubClient = { createPull: async (a) => { prBody = a.body; return { url: "https://github.com/o/r/pull/1", number: 1 }; } };
      const pr = await openBootstrapPr(db, id, { git, github }, { owner: "o", name: "r" });
      expect(pr.url).toContain("/pull/1");

      const project = (await app.inject({ method: "GET", url: base })).json();
      expect(project.stages.map((s: any) => s.status)).toEqual(Array(7).fill("approved"));
      const cost = (await app.inject({ method: "GET", url: `${base}/cost` })).json();
      // style bible 2 x 0.02 + hero 0.02 + peti 0 + orc 0.30
      expect(cost.totalUsd).toBeCloseTo(0.36, 10);
      expect(prBody).toContain("$0.36");
      expect(prBody).toContain("hero.webp");
      expect(prBody).toContain("orc.glb");
      expect(prBody).not.toContain("style-bible");
      expect(fs.readFileSync(path.join(ws, "assets.manifest.json"), "utf8")).toContain("\"hero\"");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
