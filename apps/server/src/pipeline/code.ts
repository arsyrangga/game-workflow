import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { GddSchema } from "@studio/shared";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { LlmClient } from "../llm/client.js";
import { listAssets } from "../assets/store.js";
import { safeWorkspacePath } from "../assets/paths.js";
import { initWorkspace } from "../workspace.js";
import { beginStage, getProject, setStageResult, PipelineError } from "./machine.js";

const FilesSchema = z.object({ files: z.array(z.object({ path: z.string(), content: z.string() })).min(1) });

export function writeManifest(db: Db, projectId: string, ws: string): void {
  const assets = listAssets(db, projectId).map((a) => ({
    id: a.specId, kind: a.kind, file: `assets/${a.file}`, path: `public/assets/${a.file}`, provider: a.provider, bytes: a.bytes, ...a.meta,
  }));
  fs.writeFileSync(path.join(ws, "assets.manifest.json"), JSON.stringify({ version: 1, assets }, null, 2) + "\n");
}

const SYSTEM = (engine: string) => `Anda adalah game developer senior. Tulis kode game ${engine === "phaser" ? "Phaser 3 (2D)" : "Three.js (3D)"} dalam TypeScript di atas template Vite yang diberikan.
Aturan: gunakan HANYA path aset yang tercantum pada daftar aset (relatif terhadap root proyek, mis. "assets/hero.webp"); jangan merujuk aset yang tidak ada. Tambahkan efek suara dasar dengan Web Audio API prosedural bila perlu. Kode harus lolos \`tsc --noEmit\` dan \`vite build\`.
Keluarkan JSON: {"files":[{"path":"src/main.ts","content":"..."}]} berisi berkas lengkap yang dibuat/diubah. Hanya JSON.`;

/** Validasi semua path dulu; tulis hanya bila seluruhnya aman. Mengembalikan path relatif yang ditulis. */
export function writeFiles(ws: string, files: { path: string; content: string }[]): string[] {
  const targets = files.map((f) => ({ rel: f.path.replace(/\\/g, "/"), abs: safeWorkspacePath(ws, f.path), content: f.content }));
  for (const t of targets) {
    fs.mkdirSync(path.dirname(t.abs), { recursive: true });
    fs.writeFileSync(t.abs, t.content);
  }
  return targets.map((t) => t.rel);
}

export const FilesOutputSchema = FilesSchema;

export async function generateCode(db: Db, projectId: string, deps: { llm: LlmClient; config: AppConfig }): Promise<{ filesChanged: string[] }> {
  const project = getProject(db, projectId);
  if (!project) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  beginStage(db, projectId, "code");
  try {
    const ws = initWorkspace(deps.config, project);
    writeManifest(db, projectId, ws);
    const gdd = GddSchema.parse(project.stages.find((s) => s.stage === "gdd")!.data);
    const assets = listAssets(db, projectId).filter((a) => !a.specId.startsWith("style-bible-"));
    const mainFile = path.join(ws, "src/main.ts");
    const user = [
      `GDD:\n${JSON.stringify(gdd, null, 2)}`,
      `Daftar aset valid:\n${assets.map((a) => `- assets/${a.file} (${a.kind}, id ${a.specId})`).join("\n") || "(tidak ada)"}`,
      `Template src/main.ts saat ini:\n${fs.existsSync(mainFile) ? fs.readFileSync(mainFile, "utf8") : ""}`,
    ].join("\n\n");
    const out = await deps.llm.chatJson("architect", [{ role: "system", content: SYSTEM(project.engine) }, { role: "user", content: user }], FilesSchema);
    const filesChanged = writeFiles(ws, out.files);
    setStageResult(db, projectId, "code", "awaiting_approval", { filesChanged });
    return { filesChanged };
  } catch (e) {
    setStageResult(db, projectId, "code", "failed");
    throw e;
  }
}

/** Prompt-to-Edit: menerapkan diff unified ke workspace (git apply menolak path di luar repositori). */
export function applyPatch(ws: string, patch: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn("git", ["apply", "--whitespace=nowarn", "-"], { cwd: ws });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`git apply gagal: ${err.trim()}`))));
    p.stdin.end(patch);
  });
}
