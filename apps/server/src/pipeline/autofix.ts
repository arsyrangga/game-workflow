import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../config.js";
import type { Db } from "../db.js";
import type { LlmClient } from "../llm/client.js";
import { initWorkspace } from "../workspace.js";
import { FilesOutputSchema, writeFiles } from "./code.js";
import { beginStage, getProject, setStageResult, PipelineError } from "./machine.js";

export const MAX_AUTOFIX_ATTEMPTS = 3;

export interface RuntimeError { message: string; stack?: string; source: "console" | "load_asset" | "shader" }
interface PlaytestData { attempts: number; lastErrors: RuntimeError[]; fixed?: boolean }

export class AutofixError extends Error {
  code = "autofix_exhausted" as const;
  constructor() {
    super(`autofix_exhausted: batas ${MAX_AUTOFIX_ATTEMPTS} percobaan perbaikan otomatis sudah tercapai.`);
  }
}

function readData(db: Db, projectId: string): { status: string; data: PlaytestData } {
  const st = getProject(db, projectId)!.stages.find((s) => s.stage === "playtest")!;
  return { status: st.status, data: (st.data as PlaytestData | null) ?? { attempts: 0, lastErrors: [] } };
}

function ensureRunning(db: Db, projectId: string): void {
  if (!getProject(db, projectId)) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  if (readData(db, projectId).status !== "running") beginStage(db, projectId, "playtest");
}

const SYSTEM = `Anda memperbaiki bug runtime pada game web TypeScript (Vite). Anda menerima error runtime beserta stack trace dan sebagian kode.
Perbaiki penyebabnya dengan perubahan sekecil mungkin. Keluarkan JSON {"files":[{"path":"src/...","content":"berkas lengkap"}]}. Hanya JSON.`;

/** Satu percobaan perbaikan. Hitungan percobaan disimpan sehingga batas 3 berlaku lintas permintaan HTTP. */
export async function autofixStep(db: Db, projectId: string, errors: RuntimeError[], deps: { llm: LlmClient; config: AppConfig }): Promise<{ attempt: number; filesChanged: string[] }> {
  ensureRunning(db, projectId);
  const { data } = readData(db, projectId);
  if (data.attempts >= MAX_AUTOFIX_ATTEMPTS) {
    setStageResult(db, projectId, "playtest", "failed", { attempts: data.attempts, lastErrors: errors, fixed: false });
    throw new AutofixError();
  }
  const attempt = data.attempts + 1;
  setStageResult(db, projectId, "playtest", "running", { attempts: attempt, lastErrors: errors });
  const project = getProject(db, projectId)!;
  const ws = initWorkspace(deps.config, project);
  const srcDir = path.join(ws, "src");
  const code = fs.existsSync(srcDir)
    ? fs.readdirSync(srcDir, { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|js|json)$/.test(f)).map((f) => `// ${path.join("src", f)}\n${fs.readFileSync(path.join(srcDir, f), "utf8")}`).join("\n\n")
    : "";
  const report = errors.map((e) => `[${e.source}] ${e.message}${e.stack ? `\n${e.stack}` : ""}`).join("\n---\n");
  const out = await deps.llm.chatJson("architect", [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Percobaan ${attempt}/${MAX_AUTOFIX_ATTEMPTS}. Error runtime:\n${report}\n\nKode saat ini:\n${code}` },
  ], FilesOutputSchema);
  return { attempt, filesChanged: writeFiles(ws, out.files) };
}

/** Loop otomatis: perbaiki, jalankan ulang (recheck), ulangi hingga bersih atau 3 percobaan. */
export async function autofix(db: Db, projectId: string, errors: RuntimeError[], deps: { llm: LlmClient; config: AppConfig; recheck: () => Promise<RuntimeError[]> }): Promise<{ fixed: boolean; attempts: number }> {
  let current = errors;
  let attempts = 0;
  try {
    while (attempts < MAX_AUTOFIX_ATTEMPTS) {
      attempts = (await autofixStep(db, projectId, current, deps)).attempt;
      current = await deps.recheck();
      if (current.length === 0) {
        setStageResult(db, projectId, "playtest", "awaiting_approval", { attempts, lastErrors: [], fixed: true });
        return { fixed: true, attempts };
      }
    }
  } catch (e) {
    setStageResult(db, projectId, "playtest", "failed", { attempts, lastErrors: current, fixed: false });
    throw e;
  }
  setStageResult(db, projectId, "playtest", "failed", { attempts, lastErrors: current, fixed: false });
  return { fixed: false, attempts };
}

/** Pengguna menyatakan game berjalan normal: tahap playtest siap disetujui. */
export function markPlaytestReady(db: Db, projectId: string): void {
  if (!getProject(db, projectId)) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  const { status, data } = readData(db, projectId);
  if (status === "awaiting_approval") return;
  ensureRunning(db, projectId);
  setStageResult(db, projectId, "playtest", "awaiting_approval", { ...data, lastErrors: [], fixed: true });
}
