import type { Db } from "../db.js";
import { listAssets } from "../assets/store.js";
import { beginStage, getProject, setStageResult, PipelineError } from "../pipeline/machine.js";
import { buildPrBody } from "./body.js";
import type { PullArgs } from "./client.js";

export interface GitClient {
  prepareBranch(branch: string, base: string): Promise<void>;
  commitAll(message: string): Promise<boolean>;
  push(branch: string): Promise<void>;
}
export interface GithubClient { createPull(a: PullArgs): Promise<{ url: string; number: number }> }

export const BOOTSTRAP_BRANCH = "feat/initial-prototype";

/** Hanya dipanggil dari aksi eksplisit pengguna. Menolak bila quality gate belum lolos. */
export async function openBootstrapPr(
  db: Db,
  projectId: string,
  deps: { git: GitClient; github: GithubClient },
  repo: { owner: string; name: string; base?: string },
): Promise<{ url: string }> {
  const project = getProject(db, projectId);
  if (!project) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  const prStage = project.stages.find((s) => s.stage === "pr")!;
  if ((prStage.data as { gateOk?: boolean } | null)?.gateOk !== true) {
    throw new PipelineError("stage_locked", "Quality gate belum lolos; PR tidak dibuat.");
  }
  const base = repo.base ?? "main";
  const branch = `${BOOTSTRAP_BRANCH}-${projectId.slice(0, 8)}`;
  beginStage(db, projectId, "pr");
  try {
    const gdd = project.stages.find((s) => s.stage === "gdd")?.data as { coreLoop?: string } | null;
    const code = project.stages.find((s) => s.stage === "code")?.data as { filesChanged?: string[] } | null;
    const costLines = db.prepare("SELECT provider, usd FROM cost_ledger WHERE project_id = ? ORDER BY id").all(projectId) as { provider: string; usd: number }[];
    const body = buildPrBody({
      summary: `Prototipe awal "${project.name}" (${project.engine === "phaser" ? "Phaser 2D" : "Three.js 3D"}). Core loop: ${gdd?.coreLoop ?? "-"}`,
      filesChanged: code?.filesChanged ?? [],
      assets: listAssets(db, projectId).filter((a) => !a.specId.startsWith("style-bible-")),
      costLines,
    });
    await deps.git.prepareBranch(branch, base);
    await deps.git.commitAll(`Prototipe awal: ${project.name}`);
    await deps.git.push(branch);
    const pr = await deps.github.createPull({ owner: repo.owner, repo: repo.name, title: `Prototipe awal: ${project.name}`, head: branch, base, body });
    setStageResult(db, projectId, "pr", "approved", { gateOk: true, url: pr.url, number: pr.number });
    return { url: pr.url };
  } catch (e) {
    setStageResult(db, projectId, "pr", "failed", { gateOk: true, error: (e as Error).message });
    throw e;
  }
}
