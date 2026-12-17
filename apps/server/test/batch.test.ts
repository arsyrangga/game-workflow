import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { Gdd } from "@studio/shared";
import { openDb, type Db } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { saveSettings } from "../src/settings.js";
import { createProject, advance, setStageResult, approve, getProject } from "../src/pipeline/machine.js";
import { generateStyleBible } from "../src/pipeline/styleBible.js";
import { runBatch, regenerateAsset } from "../src/pipeline/batch.js";
import { listAssets } from "../src/assets/store.js";
import { ProviderError, type AssetProvider } from "../src/assets/providers/types.js";

let tmp: string; let png: string;
beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "batch-"));
  png = path.join(tmp, "src.png");
  fs.writeFileSync(png, await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer());
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const spec = (id: string, kind: any) => ({ id, kind, name: id, description: "d" });
const gdd: Gdd = { coreLoop: "a", controls: "b", scenes: [{ id: "s", name: "s", description: "" }], assets: [spec("a", "sprite"), spec("b", "sprite"), spec("c", "ui"), spec("peti", "model_geo"), spec("orc", "model_organic")] };

function setup(opts: { tripoFails?: boolean; delayMs?: number } = {}) {
  const db = openDb(":memory:");
  saveSettings(db, { prices: { tripo: 0.3 }, concurrency: 2 });
  const config = loadConfig({ DATA_DIR: path.join(tmp, "data"), WORKSPACE_DIR: path.join(tmp, "ws") });
  const p = createProject(db, { name: "x", idea: "kucing", engine: "phaser" });
  advance(db, p.id); setStageResult(db, p.id, "gdd", "awaiting_approval", gdd); approve(db, p.id, "gdd");
  const calls: { id: string; anchors: number }[] = []; let running = 0; let peak = 0;
  const mk = (id: string, mime: string, fail = false): AssetProvider => ({
    id,
    async generate(s, ctx) {
      calls.push({ id: s.id, anchors: ctx.styleAnchors.length });
      running++; peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, opts.delayMs ?? 5));
      running--;
      if (fail) throw new ProviderError("provider_failed", "tripo down");
      const file = path.join(ctx.workDir, s.id + (mime === "image/png" ? ".png" : ".glb"));
      fs.mkdirSync(ctx.workDir, { recursive: true });
      fs.copyFileSync(mime === "image/png" ? png : png, file);
      return { file, mime, meta: { prompt: s.description } };
    },
  });
  const providers = { seedream: mk("seedream", "image/png"), tripo: mk("tripo", "model/gltf-binary", !!opts.tripoFails), sculta: mk("sculta", "model/gltf-binary") };
  return { db, config, p, providers, calls, peak: () => peak };
}
const ledger = (db: Db, id: string) => db.prepare("SELECT provider, usd FROM cost_ledger WHERE project_id = ?").all(id) as { provider: string; usd: number }[];

describe("Style Bible", () => {
  it("membuat n gambar, menyimpan sebagai aset, mencatat biaya, menunggu persetujuan", async () => {
    const { db, config, p, providers } = setup();
    const out = await generateStyleBible(db, p.id, 2, { providers, config });
    expect(out).toHaveLength(2);
    expect(getProject(db, p.id)!.stages.find((s) => s.stage === "style_bible")!.status).toBe("awaiting_approval");
    expect(ledger(db, p.id)).toEqual([{ provider: "seedream", usd: 0.02 }, { provider: "seedream", usd: 0.02 }]);
  });
});

describe("runBatch", () => {
  async function ready(s: ReturnType<typeof setup>) { await generateStyleBible(s.db, s.p.id, 2, s); approve(s.db, s.p.id, "style_bible"); s.calls.length = 0; }

  it("satu aset gagal: lainnya tersimpan, biaya hanya untuk yang sukses, style anchor ikut terkirim", async () => {
    const s = setup({ tripoFails: true }); await ready(s);
    const before = ledger(s.db, s.p.id).length;
    const r = await runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 });
    expect(r.ok.sort()).toEqual(["a", "b", "c", "peti"]);
    expect(r.failed).toEqual([{ assetId: "orc", error: expect.stringContaining("tripo down") }]);
    expect(listAssets(s.db, s.p.id).filter((a) => !a.specId.startsWith("style-bible"))).toHaveLength(4);
    const rows = ledger(s.db, s.p.id).slice(before);
    expect(rows).toHaveLength(4);
    expect(rows.reduce((t, x) => t + x.usd, 0)).toBeCloseTo(0.06, 10);
    expect(s.calls.find((c) => c.id === "a")!.anchors).toBe(2);
  });
  it("menolak jalan bila Style Bible belum disetujui", async () => {
    const s = setup();
    await expect(runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 })).rejects.toMatchObject({ code: "stage_locked" });
    expect(s.calls).toHaveLength(0);
  });
  it("menolak bila biaya yang disetujui kurang dari estimasi; tidak ada pemanggilan provider", async () => {
    const s = setup(); await ready(s);
    await expect(runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 0.1 })).rejects.toThrow(/cost_not_approved/);
    expect(s.calls).toHaveLength(0);
  });
  it("konkurensi tidak melebihi pengaturan (2)", async () => {
    const s = setup({ delayMs: 20 }); await ready(s);
    await runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 });
    expect(s.peak()).toBeLessThanOrEqual(2);
    expect(s.peak()).toBeGreaterThan(1);
  });
  it("regenerateAsset menimpa satu aset dan mencatat biaya baru", async () => {
    const s = setup(); await ready(s);
    await runBatch(s.db, s.p.id, {}, { providers: s.providers, config: s.config, approvedUsd: 1 });
    const n = ledger(s.db, s.p.id).length;
    await regenerateAsset(s.db, s.p.id, "a", { providers: s.providers, config: s.config });
    expect(ledger(s.db, s.p.id)).toHaveLength(n + 1);
    expect(listAssets(s.db, s.p.id).filter((a) => a.specId === "a")).toHaveLength(1);
  });
});
