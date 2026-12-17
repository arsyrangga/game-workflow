import { randomUUID } from "node:crypto";
import type { Db } from "../db.js";

export const STAGES = ["concept", "gdd", "style_bible", "assets", "code", "playtest", "pr"] as const;
export type StageName = (typeof STAGES)[number];
export type StageStatus = "pending" | "running" | "awaiting_approval" | "approved" | "rejected" | "failed";
export type Engine = "phaser" | "three";

export interface Project { id: string; name: string; idea: string; engine: Engine }
export interface StageRow { stage: StageName; status: StageStatus; data: unknown; note: string | null }
export interface ProjectWithStages extends Project { stages: StageRow[] }

export type PipelineErrorCode = "stage_locked" | "invalid_transition" | "not_found" | "pipeline_complete";
export class PipelineError extends Error {
  constructor(public code: PipelineErrorCode, message: string) {
    super(message);
    this.name = "PipelineError";
  }
}

export function createProject(db: Db, input: { name: string; idea: string; engine: Engine }): Project {
  const id = randomUUID();
  db.transaction(() => {
    db.prepare("INSERT INTO projects (id, name, idea, engine) VALUES (?, ?, ?, ?)").run(id, input.name, input.idea, input.engine);
    const ins = db.prepare("INSERT INTO stages (project_id, stage, status) VALUES (?, ?, ?)");
    for (const s of STAGES) ins.run(id, s, s === "concept" ? "approved" : "pending");
  })();
  return { id, ...input };
}

export function getProject(db: Db, id: string): ProjectWithStages | undefined {
  const p = db.prepare("SELECT id, name, idea, engine FROM projects WHERE id = ?").get(id) as Project | undefined;
  if (!p) return undefined;
  const rows = db.prepare("SELECT stage, status, data, note FROM stages WHERE project_id = ?").all(id) as { stage: StageName; status: StageStatus; data: string | null; note: string | null }[];
  const stages = STAGES.map((name) => {
    const r = rows.find((x) => x.stage === name)!;
    return { stage: name, status: r.status, data: r.data ? JSON.parse(r.data) : null, note: r.note };
  });
  return { ...p, stages };
}

export function listProjects(db: Db): Project[] {
  return db.prepare("SELECT id, name, idea, engine FROM projects ORDER BY created_at DESC, rowid DESC").all() as Project[];
}

function mustGet(db: Db, id: string): ProjectWithStages {
  const p = getProject(db, id);
  if (!p) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  return p;
}

function setStatus(db: Db, id: string, stage: StageName, status: StageStatus, data?: unknown, note?: string | null): void {
  db.prepare("UPDATE stages SET status = ?, data = COALESCE(?, data), note = ?, updated_at = datetime('now') WHERE project_id = ? AND stage = ?")
    .run(status, data === undefined ? null : JSON.stringify(data), note ?? null, id, stage);
}

/** Menandai tahap aktif berikutnya sebagai running. Menolak bila tahap sebelumnya belum approved. */
export function advance(db: Db, projectId: string): StageName {
  const p = mustGet(db, projectId);
  const current = p.stages.find((s) => s.status !== "approved");
  if (!current) throw new PipelineError("pipeline_complete", "Seluruh tahap sudah disetujui.");
  if (current.status === "running") throw new PipelineError("stage_locked", `Tahap ${current.stage} sedang berjalan.`);
  if (current.status === "awaiting_approval") throw new PipelineError("stage_locked", `Tahap ${current.stage} menunggu persetujuan Anda.`);
  setStatus(db, projectId, current.stage, "running", undefined, null);
  return current.stage;
}

export function setStageResult(db: Db, projectId: string, stage: StageName, status: StageStatus, data?: unknown): void {
  mustGet(db, projectId);
  setStatus(db, projectId, stage, status, data, null);
}

export function approve(db: Db, projectId: string, stage: StageName): void {
  const s = mustGet(db, projectId).stages.find((x) => x.stage === stage)!;
  if (s.status !== "awaiting_approval") throw new PipelineError("invalid_transition", `Tahap ${stage} tidak sedang menunggu persetujuan (status: ${s.status}).`);
  setStatus(db, projectId, stage, "approved", undefined, s.note);
}

export function reject(db: Db, projectId: string, stage: StageName, note?: string): void {
  const s = mustGet(db, projectId).stages.find((x) => x.stage === stage)!;
  if (s.status !== "awaiting_approval") throw new PipelineError("invalid_transition", `Tahap ${stage} tidak sedang menunggu persetujuan (status: ${s.status}).`);
  setStatus(db, projectId, stage, "pending", undefined, note ?? null);
}

/** Penjaga untuk operasi berbiaya: melempar stage_locked bila tahap belum approved. */
export function requireApproved(db: Db, projectId: string, stage: StageName): void {
  const s = mustGet(db, projectId).stages.find((x) => x.stage === stage)!;
  if (s.status !== "approved") throw new PipelineError("stage_locked", `Tahap ${stage} belum disetujui.`);
}

/** Memulai tahap tertentu: tahap sebelumnya harus approved dan tahap ini pending/failed. */
export function beginStage(db: Db, projectId: string, stage: StageName): void {
  const p = mustGet(db, projectId);
  const idx = STAGES.indexOf(stage);
  const blocker = p.stages.slice(0, idx).find((s) => s.status !== "approved");
  if (blocker) throw new PipelineError("stage_locked", `Tahap ${blocker.stage} belum disetujui.`);
  const cur = p.stages[idx]!;
  if (cur.status === "running" || cur.status === "awaiting_approval" || cur.status === "approved") {
    throw new PipelineError("stage_locked", `Tahap ${stage} tidak dapat dimulai (status: ${cur.status}).`);
  }
  setStatus(db, projectId, stage, "running", undefined, cur.note);
}

/** Dipanggil saat server start: tahap yang tertinggal `running` (server mati) ditandai failed agar dapat diulang. */
export function recoverStuckStages(db: Db): number {
  return db.prepare("UPDATE stages SET status = 'failed', updated_at = datetime('now') WHERE status = 'running'").run().changes;
}
