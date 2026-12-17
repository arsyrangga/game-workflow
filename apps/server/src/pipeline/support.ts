import path from "node:path";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { AssetProvider } from "../assets/providers/types.js";
import { listAssets } from "../assets/store.js";

export interface ProviderDeps { providers: Record<string, AssetProvider>; config: AppConfig }

export const assetsRoot = (config: AppConfig, projectId: string) => path.join(config.workspaceDir, projectId, "public", "assets");
export const tmpDir = (config: AppConfig, projectId: string) => path.join(config.dataDir, "tmp", projectId);

export function recordCost(db: Db, projectId: string, assetId: string | null, provider: string, usd: number, note?: string): void {
  db.prepare("INSERT INTO cost_ledger (project_id, asset_id, provider, usd, note) VALUES (?, ?, ?, ?, ?)").run(projectId, assetId, provider, usd, note ?? null);
}

export function styleAnchorFiles(db: Db, config: AppConfig, projectId: string): string[] {
  return listAssets(db, projectId).filter((a) => a.specId.startsWith("style-bible-")).map((a) => path.join(assetsRoot(config, projectId), a.file));
}
