import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { openDb } from "../src/db.js";
import { createProject } from "../src/pipeline/machine.js";
import { saveAsset, listAssets } from "../src/assets/store.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "store-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("saveAsset", () => {
  it("2D diubah ke WebP berukuran target dengan transparansi utuh, tercatat di DB; regenerate menimpa baris yang sama", async () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
    const src = path.join(tmp, "in.png");
    fs.writeFileSync(src, await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 0.3 } } }).png().toBuffer());
    const root = path.join(tmp, "assets");
    const stored = await saveAsset(db, root, p.id, { id: "hero", kind: "sprite", name: "Hero", description: "d", width: 32, height: 32 }, { file: src, mime: "image/png", meta: { prompt: "p" } }, "seedream");
    expect(stored.file).toBe("hero.webp");
    const meta = await sharp(path.join(root, "hero.webp")).metadata();
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(["webp", 32, 32, true]);
    await saveAsset(db, root, p.id, { id: "hero", kind: "sprite", name: "Hero", description: "d" }, { file: src, mime: "image/png", meta: {} }, "seedream");
    expect(listAssets(db, p.id)).toHaveLength(1);
  });
  it("model 3D disalin apa adanya sebagai .glb; id berbahaya ditolak sebelum menyentuh disk", async () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "x", idea: "y", engine: "three" });
    const src = path.join(tmp, "m.glb"); fs.writeFileSync(src, "GLB");
    const root = path.join(tmp, "assets");
    const s = await saveAsset(db, root, p.id, { id: "peti", kind: "model_geo", name: "Peti", description: "d" }, { file: src, mime: "model/gltf-binary", meta: {} }, "sculta");
    expect(s.file).toBe("peti.glb");
    expect(fs.readFileSync(path.join(root, "peti.glb"), "utf8")).toBe("GLB");
    await expect(saveAsset(db, root, p.id, { id: "../../x", kind: "model_geo", name: "x", description: "d" }, { file: src, mime: "model/gltf-binary", meta: {} }, "sculta")).rejects.toThrow(/invalid_asset_name/);
  });
});
