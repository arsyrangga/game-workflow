import type { AssetSpec } from "@studio/shared";
import type { Db } from "../db.js";
import { getSettings } from "../settings.js";
import { CostError } from "../cost/estimate.js";
import { saveAsset, type StoredAsset } from "../assets/store.js";
import { beginStage, getProject, setStageResult, PipelineError } from "./machine.js";
import { assetsRoot, recordCost, tmpDir, type ProviderDeps } from "./support.js";

/** Menghasilkan 1-3 gambar referensi gaya (jangkar estetika) dengan Seedream. */
export async function generateStyleBible(db: Db, projectId: string, n: 1 | 2 | 3, deps: ProviderDeps): Promise<StoredAsset[]> {
  const project = getProject(db, projectId);
  if (!project) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  const price = getSettings(db).prices.seedream;
  if (price === undefined) throw new CostError("unknown_price", 'harga untuk provider "seedream" belum diisi di Pengaturan.');
  const gdd = project.stages.find((s) => s.stage === "gdd")?.data as { coreLoop?: string } | null;
  beginStage(db, projectId, "style_bible");
  const stored: StoredAsset[] = [];
  try {
    for (let i = 1; i <= n; i++) {
      const spec: AssetSpec = {
        id: `style-bible-${i}`, kind: "background", name: `Style Bible ${i}`,
        description: `Art direction reference image for a video game: ${project.idea}. ${gdd?.coreLoop ?? ""} Show a consistent color palette, shape language, lighting and rendering style.`,
      };
      const result = await deps.providers.seedream!.generate(spec, { styleAnchors: [], workDir: tmpDir(deps.config, projectId) });
      const s = await saveAsset(db, assetsRoot(deps.config, projectId), projectId, spec, result, "seedream");
      recordCost(db, projectId, s.id, "seedream", price, "style bible");
      stored.push(s);
    }
    setStageResult(db, projectId, "style_bible", "awaiting_approval", { assetIds: stored.map((s) => s.specId) });
    return stored;
  } catch (e) {
    setStageResult(db, projectId, "style_bible", "failed");
    throw e;
  }
}
