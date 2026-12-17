import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { openDb } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { LlmClient } from "../src/llm/client.js";
import type { AssetProvider } from "../src/assets/providers/types.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wf-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const gddObj = {
  coreLoop: "lompat", controls: "spasi", scenes: [{ id: "s", name: "S", description: "" }],
  assets: [{ id: "hero", kind: "sprite", name: "Hero", description: "kucing" }, { id: "peti", kind: "model_geo", name: "Peti", description: "peti" }],
};
const llm: LlmClient = {
  chat: async () => { throw new Error("x"); },
  chatJson: async (_r, m, schema) => schema.parse(m[0]!.content.includes("game designer") ? gddObj : { files: [{ path: "src/main.ts", content: "// game" }] }),
};

async function harness() {
  const png = path.join(tmp, "src.png");
  fs.writeFileSync(png, await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer());
  const mk = (id: string, mime: string): AssetProvider => ({ id, generate: async (s, ctx) => { fs.mkdirSync(ctx.workDir, { recursive: true }); const f = path.join(ctx.workDir, s.id + ".bin"); fs.copyFileSync(png, f); return { file: f, mime, meta: {} }; } });
  const providers = { seedream: mk("seedream", "image/png"), sculta: mk("sculta", "model/gltf-binary"), tripo: mk("tripo", "model/gltf-binary") };
  // sculta/tripo menghasilkan "glb" -> berkas apa adanya
  const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
  const app = buildApp(config, openDb(":memory:"), { llm, providers });
  const post = async (url: string, payload?: unknown) => app.inject({ method: "POST", url, payload: payload as any });
  const { id } = (await post("/api/projects", { name: "Kucing", idea: "kucing", engine: "phaser" })).json();
  return { app, post, id, config };
}

describe("alur HTTP pipeline", () => {
  it("GDD -> style bible -> batch (dengan checkpoint biaya) -> daftar/berkas aset -> regenerate -> kode", async () => {
    const { app, post, id } = await harness();
    expect((await post(`/api/projects/${id}/gdd/generate`)).statusCode).toBe(200);
    expect((await post(`/api/projects/${id}/stages/gdd/approve`)).statusCode).toBe(200);

    expect((await post(`/api/projects/${id}/style-bible`, { n: 1 })).statusCode).toBe(200);
    expect((await post(`/api/projects/${id}/style-bible`, { n: 9 })).statusCode).toBe(400);
    expect((await post(`/api/projects/${id}/stages/style_bible/approve`)).statusCode).toBe(200);

    const tooLow = await post(`/api/projects/${id}/assets/run`, { selection: {}, approvedUsd: 0.001 });
    expect(tooLow.statusCode).toBe(422);
    expect(tooLow.json().error).toBe("cost_not_approved");
    const run = await post(`/api/projects/${id}/assets/run`, { selection: {}, approvedUsd: 1 });
    expect(run.statusCode).toBe(200);
    expect(run.json().ok.sort()).toEqual(["hero", "peti"]);

    const list = (await app.inject({ method: "GET", url: `/api/projects/${id}/assets` })).json();
    expect(list.map((a: any) => a.specId)).toEqual(expect.arrayContaining(["hero", "peti", "style-bible-1"]));
    const file = await app.inject({ method: "GET", url: `/api/projects/${id}/assets/hero/file` });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/webp");
    expect((await app.inject({ method: "GET", url: `/api/projects/${id}/assets/nope/file` })).statusCode).toBe(404);

    expect((await post(`/api/projects/${id}/assets/hero/regenerate`)).statusCode).toBe(200);
    expect((await post(`/api/projects/${id}/stages/assets/approve`)).statusCode).toBe(200);

    const code = await post(`/api/projects/${id}/code/generate`);
    expect(code.statusCode).toBe(200);
    expect(code.json().filesChanged).toEqual(["src/main.ts"]);

    const cost = (await app.inject({ method: "GET", url: `/api/projects/${id}/cost` })).json();
    expect(cost.totalUsd).toBeGreaterThan(0);
  });

  it("batch sebelum style bible disetujui -> 409", async () => {
    const { post, id } = await harness();
    await post(`/api/projects/${id}/gdd/generate`);
    await post(`/api/projects/${id}/stages/gdd/approve`);
    const r = await post(`/api/projects/${id}/assets/run`, { selection: {}, approvedUsd: 1 });
    expect(r.statusCode).toBe(409);
  });
});

describe("sandbox playtest", () => {
  it("menyajikan dist dengan CORS dan skrip bridge disisipkan; path traversal ditolak", async () => {
    const { app, id, config } = await harness();
    const dist = path.join(config.workspaceDir, id, "dist");
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<html><head></head><body>game</body></html>");
    fs.writeFileSync(path.join(dist, "assets", "x.js"), "1");
    fs.writeFileSync(path.join(config.workspaceDir, id, "rahasia.txt"), "RAHASIA");

    const index = await app.inject({ method: "GET", url: `/play/${id}/` });
    expect(index.statusCode).toBe(200);
    expect(index.headers["access-control-allow-origin"]).toBe("*");
    expect(index.body).toContain('<script src="/play-bridge.js"></script>');
    const js = await app.inject({ method: "GET", url: `/play/${id}/assets/x.js` });
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-type"]).toContain("javascript");
    for (const bad of [`/play/${id}/..%2Frahasia.txt`, `/play/${id}/%2e%2e/rahasia.txt`, `/play/${id}/assets/..%2F..%2Frahasia.txt`]) {
      const r = await app.inject({ method: "GET", url: bad });
      expect(r.statusCode).toBeGreaterThanOrEqual(400);
      expect(r.body).not.toContain("RAHASIA");
    }
    const bridge = await app.inject({ method: "GET", url: "/play-bridge.js" });
    expect(bridge.body).toContain("postMessage");
  });

  it("autofix-step menolak percobaan ke-4 dengan 409", async () => {
    const { post, id, config } = await harness();
    await post(`/api/projects/${id}/gdd/generate`); await post(`/api/projects/${id}/stages/gdd/approve`);
    await post(`/api/projects/${id}/style-bible`, { n: 1 }); await post(`/api/projects/${id}/stages/style_bible/approve`);
    await post(`/api/projects/${id}/assets/run`, { selection: {}, approvedUsd: 1 }); await post(`/api/projects/${id}/stages/assets/approve`);
    await post(`/api/projects/${id}/code/generate`); await post(`/api/projects/${id}/stages/code/approve`);
    const err = { errors: [{ message: "boom", stack: "at x", source: "console" }] };
    for (let i = 1; i <= 3; i++) expect((await post(`/api/projects/${id}/playtest/autofix-step`, err)).json().attempt).toBe(i);
    const fourth = await post(`/api/projects/${id}/playtest/autofix-step`, err);
    expect(fourth.statusCode).toBe(409);
    expect(fourth.json().error).toBe("autofix_exhausted");
    expect((await post(`/api/projects/${id}/playtest/autofix-step`, { errors: [] })).statusCode).toBe(400);
    void config;
  });
});

describe("playtest ready", () => {
  it("menandai playtest siap disetujui hanya setelah kode disetujui; lalu dapat disetujui", async () => {
    const { app, post, id } = await harness();
    const early = await post(`/api/projects/${id}/playtest/ready`);
    expect(early.statusCode).toBe(409);
    await post(`/api/projects/${id}/gdd/generate`); await post(`/api/projects/${id}/stages/gdd/approve`);
    await post(`/api/projects/${id}/style-bible`, { n: 1 }); await post(`/api/projects/${id}/stages/style_bible/approve`);
    await post(`/api/projects/${id}/assets/run`, { selection: {}, approvedUsd: 1 }); await post(`/api/projects/${id}/stages/assets/approve`);
    await post(`/api/projects/${id}/code/generate`); await post(`/api/projects/${id}/stages/code/approve`);
    expect((await post(`/api/projects/${id}/playtest/ready`)).statusCode).toBe(200);
    expect((await post(`/api/projects/${id}/stages/playtest/approve`)).statusCode).toBe(200);
    const p = (await app.inject({ method: "GET", url: `/api/projects/${id}` })).json();
    expect(p.stages.find((s: any) => s.stage === "playtest").status).toBe("approved");
  });
});
