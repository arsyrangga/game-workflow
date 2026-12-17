import { GddSchema, type AssetSpec, type Gdd } from "@studio/shared";
import type { Db } from "../db.js";
import { getSettings } from "../settings.js";
import { CostError, estimateCost, routeAsset, type Selection } from "../cost/estimate.js";
import { saveAsset } from "../assets/store.js";
import { beginStage, getProject, requireApproved, setStageResult, PipelineError } from "./machine.js";
import { assetsRoot, recordCost, styleAnchorFiles, tmpDir, type ProviderDeps } from "./support.js";

export interface BatchResult { ok: string[]; failed: { assetId: string; error: string }[] }

function loadGdd(db: Db, projectId: string): Gdd {
  const p = getProject(db, projectId);
  if (!p) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  const parsed = GddSchema.safeParse(p.stages.find((s) => s.stage === "gdd")?.data);
  if (!parsed.success) throw new PipelineError("invalid_transition", "GDD belum tersedia.");
  return parsed.data;
}

async function generateOne(db: Db, projectId: string, spec: AssetSpec, provider: string, usd: number, deps: ProviderDeps): Promise<void> {
  const impl = deps.providers[provider];
  if (!impl) throw new Error(`provider "${provider}" tidak tersedia`);
  const anchors = spec.kind.startsWith("model_") ? [] : styleAnchorFiles(db, deps.config, projectId);
  const result = await impl.generate(spec, { styleAnchors: anchors, workDir: tmpDir(deps.config, projectId) });
  // provider sudah mengembalikan hasil (kredit terpakai): catat biaya sebelum penyimpanan yang dapat gagal
  recordCost(db, projectId, `${projectId}:${spec.id}`, provider, usd);
  await saveAsset(db, assetsRoot(deps.config, projectId), projectId, spec, result, provider);
}

const inFlight = new Set<string>();

/** Eksekusi paralel Asset Manifest. approvedUsd = batas biaya yang disetujui pengguna pada checkpoint. */
export async function runBatch(db: Db, projectId: string, selection: Selection, deps: ProviderDeps & { approvedUsd: number }): Promise<BatchResult> {
  const gdd = loadGdd(db, projectId);
  const settings = getSettings(db);
  const estimate = estimateCost(gdd, selection, settings.prices);
  requireApproved(db, projectId, "style_bible");
  if (estimate.totalUsd > deps.approvedUsd + 1e-9) {
    throw new CostError("cost_not_approved", `estimasi $${estimate.totalUsd.toFixed(2)} melebihi biaya yang disetujui $${deps.approvedUsd.toFixed(2)}.`);
  }
  beginStage(db, projectId, "assets");
  const queue = estimate.lines.filter((l) => l.provider !== "procedural");
  const result: BatchResult = { ok: [], failed: [] };
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const line = queue[next++]!;
      const spec = gdd.assets.find((a) => a.id === line.assetId)!;
      try {
        await generateOne(db, projectId, spec, line.provider, line.usd, deps);
        result.ok.push(spec.id);
      } catch (e) {
        result.failed.push({ assetId: spec.id, error: (e as Error).message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(settings.concurrency, queue.length) }, worker));
  setStageResult(db, projectId, "assets", result.ok.length > 0 || queue.length === 0 ? "awaiting_approval" : "failed", result);
  return result;
}

/** Re-roll satu aset tanpa mengulang proyek. Hanya saat tahap aset menunggu persetujuan atau gagal. */
export async function regenerateAsset(db: Db, projectId: string, specId: string, deps: ProviderDeps): Promise<void> {
  const gdd = loadGdd(db, projectId);
  const stage = getProject(db, projectId)!.stages.find((s) => s.stage === "assets")!;
  if (stage.status !== "awaiting_approval" && stage.status !== "failed") {
    throw new PipelineError("stage_locked", "Aset hanya dapat diregenerasi setelah batch selesai dan sebelum disetujui.");
  }
  const spec = gdd.assets.find((a) => a.id === specId);
  if (!spec) throw new PipelineError("not_found", `Aset ${specId} tidak ada di GDD.`);
  const existing = db.prepare("SELECT provider FROM assets WHERE project_id = ? AND spec_id = ?").get(projectId, specId) as { provider: string } | undefined;
  const provider = existing?.provider ?? routeAsset(spec);
  const price = provider === "procedural" ? 0 : getSettings(db).prices[provider];
  if (price === undefined) throw new CostError("unknown_price", `harga untuk provider "${provider}" belum diisi di Pengaturan.`);
  const key = `${projectId}:${specId}`;
  if (inFlight.has(key)) throw new PipelineError("stage_locked", `Aset ${specId} sedang diregenerasi.`);
  inFlight.add(key);
  try {
    await generateOne(db, projectId, spec, provider, price, deps);
  } finally {
    inFlight.delete(key);
  }
  // baca ulang setelah await agar regenerate paralel pada aset lain tidak saling menimpa
  const fresh = getProject(db, projectId)!.stages.find((s) => s.stage === "assets")!;
  const data = (fresh.data ?? { ok: [], failed: [] }) as BatchResult;
  setStageResult(db, projectId, "assets", "awaiting_approval", {
    ok: [...new Set([...data.ok, specId])],
    failed: data.failed.filter((f) => f.assetId !== specId),
  });
}
