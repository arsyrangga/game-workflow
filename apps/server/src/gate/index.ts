import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { LlmClient } from "../llm/client.js";
import { initWorkspace } from "../workspace.js";
import { FilesOutputSchema, writeFiles } from "../pipeline/code.js";
import { getProject, requireApproved, setStageResult, PipelineError } from "../pipeline/machine.js";
import { runBuild } from "./build.js";
import { checkAssetIntegrity } from "./assetIntegrity.js";

export const MAX_GATE_RETRIES = 3;

const SYSTEM = `Anda memperbaiki kegagalan build game web TypeScript (Vite) atau referensi aset yang rusak.
Keluarkan JSON {"files":[{"path":"...","content":"berkas lengkap"}]} berisi hanya berkas yang perlu diubah. Hanya gunakan path aset yang benar-benar ada. Hanya JSON.`;

/** Gerbang Pre-PR: build + integritas aset, dengan auto-retry ke LLM maksimal 3 kali. Hasil disimpan di data tahap pr. */
export async function runGate(db: Db, projectId: string, deps: { llm: LlmClient; config: AppConfig }): Promise<{ ok: boolean; retries: number }> {
  const project = getProject(db, projectId);
  if (!project) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  requireApproved(db, projectId, "playtest");
  const ws = initWorkspace(deps.config, project);
  let retries = 0;
  for (;;) {
    const build = await runBuild(ws);
    const { missing } = checkAssetIntegrity(ws);
    if (build.ok && missing.length === 0) {
      setStageResult(db, projectId, "pr", "pending", { gateOk: true, retries });
      return { ok: true, retries };
    }
    if (retries >= MAX_GATE_RETRIES) {
      setStageResult(db, projectId, "pr", "pending", { gateOk: false, retries, buildOutput: build.output, missing });
      return { ok: false, retries };
    }
    retries++;
    const problems = [
      build.ok ? "" : `Build gagal:\n${build.output}`,
      missing.length ? `Aset hilang:\n${missing.map((m) => `- ${m.file} merujuk assets/${m.path.replace(/^assets\//, "")}`).join("\n")}` : "",
    ].filter(Boolean).join("\n\n");
    const out = await deps.llm.chatJson("architect", [{ role: "system", content: SYSTEM }, { role: "user", content: problems }], FilesOutputSchema);
    writeFiles(ws, out.files);
  }
}
