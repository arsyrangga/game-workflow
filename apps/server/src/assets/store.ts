import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { AssetSpec } from "@studio/shared";
import type { Db } from "../db.js";
import { safeAssetPath } from "./paths.js";
import type { GenerateResult } from "./providers/types.js";

export interface StoredAsset { id: string; projectId: string; specId: string; kind: string; provider: string; file: string; mime: string; bytes: number; meta: Record<string, unknown> }

const is3d = (k: string) => k === "model_geo" || k === "model_organic";

/** Menyimpan hasil provider ke assetsRoot; 2D -> WebP (alfa utuh, resize ke target), 3D -> .glb apa adanya. */
export async function saveAsset(db: Db, assetsRoot: string, projectId: string, spec: AssetSpec, result: GenerateResult, provider: string): Promise<StoredAsset> {
  const target = safeAssetPath(assetsRoot, `${spec.id}${is3d(spec.kind) ? ".glb" : ".webp"}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (is3d(spec.kind)) {
    fs.copyFileSync(result.file, target);
  } else {
    let img = sharp(result.file);
    if (spec.width || spec.height) img = img.resize({ width: spec.width, height: spec.height, fit: "inside", withoutEnlargement: true });
    await img.webp({ quality: 90, alphaQuality: 100 }).toFile(target);
  }
  const bytes = fs.statSync(target).size;
  const file = path.relative(assetsRoot, target).split(path.sep).join("/");
  const mime = is3d(spec.kind) ? "model/gltf-binary" : "image/webp";
  const id = `${projectId}:${spec.id}`;
  db.prepare(`INSERT INTO assets (id, project_id, spec_id, kind, provider, file, mime, bytes, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, spec_id) DO UPDATE SET kind = excluded.kind, provider = excluded.provider, file = excluded.file, mime = excluded.mime, bytes = excluded.bytes, meta = excluded.meta, created_at = datetime('now')`)
    .run(id, projectId, spec.id, spec.kind, provider, file, mime, bytes, JSON.stringify(result.meta));
  return { id, projectId, specId: spec.id, kind: spec.kind, provider, file, mime, bytes, meta: result.meta };
}

export function listAssets(db: Db, projectId: string): StoredAsset[] {
  return (db.prepare("SELECT id, project_id, spec_id, kind, provider, file, mime, bytes, meta FROM assets WHERE project_id = ? ORDER BY rowid").all(projectId) as any[]).map((r) => ({
    id: r.id, projectId: r.project_id, specId: r.spec_id, kind: r.kind, provider: r.provider, file: r.file, mime: r.mime, bytes: r.bytes, meta: JSON.parse(r.meta),
  }));
}
