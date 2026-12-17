import type { AssetSpec, Gdd } from "@studio/shared";

export type ProviderId = "seedream" | "sculta" | "tripo" | "procedural";
export type Selection = Record<string, { include: boolean; override?: "sculta" }>;
export interface CostLine { assetId: string; provider: ProviderId; usd: number }
export interface CostEstimate { lines: CostLine[]; totalUsd: number }

export class CostError extends Error {
  constructor(public code: "unknown_price" | "invalid_override" | "cost_not_approved", message: string) {
    super(`${code}: ${message}`);
    this.name = "CostError";
  }
}

export function routeAsset(spec: AssetSpec, override?: "sculta"): ProviderId {
  const is3d = spec.kind === "model_geo" || spec.kind === "model_organic";
  if (override === "sculta") {
    if (!is3d) throw new CostError("invalid_override", `aset ${spec.id} bukan model 3D; tidak dapat dialihkan ke Sculta.`);
    return "sculta";
  }
  switch (spec.kind) {
    case "model_geo": return "sculta";
    case "model_organic": return "tripo";
    case "audio_proc": return "procedural";
    default: return "seedream";
  }
}

export function estimateCost(gdd: Gdd, selection: Selection, prices: Record<string, number>): CostEstimate {
  const lines: CostLine[] = [];
  for (const spec of gdd.assets) {
    const sel = selection[spec.id];
    if (sel && !sel.include) continue;
    const provider = routeAsset(spec, sel?.override);
    let usd = 0;
    if (provider !== "procedural") {
      const price = prices[provider];
      if (price === undefined) throw new CostError("unknown_price", `harga untuk provider "${provider}" belum diisi di Pengaturan.`);
      usd = price;
    }
    lines.push({ assetId: spec.id, provider, usd });
  }
  return { lines, totalUsd: lines.reduce((t, l) => t + l.usd, 0) };
}
