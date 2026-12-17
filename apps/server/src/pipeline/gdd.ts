import { GddSchema, type Gdd } from "@studio/shared";
import type { Db } from "../db.js";
import type { LlmClient } from "../llm/client.js";
import { slugify } from "../assets/paths.js";
import { beginStage, getProject, setStageResult, PipelineError } from "./machine.js";

/** Membuat id aset berupa slug unik; id/nama berbahaya dari LLM tidak pernah dipakai mentah. */
export function normalizeGdd(gdd: Gdd): Gdd {
  const used = new Set<string>();
  const assets = gdd.assets.map((a) => {
    let base = slugify(a.id.split(/[\\/]/).pop() ?? "") || slugify(a.name.split(/[\\/]/).pop() ?? "") || "aset";
    if (base.startsWith("style-bible")) base = `aset-${base}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return { ...a, id };
  });
  return { ...gdd, assets };
}

const SYSTEM = `Anda adalah game designer senior. Ubah ide game menjadi dokumen desain (GDD) berformat JSON dengan kunci:
coreLoop (string), controls (string), scenes (array {id,name,description}), assets (array {id,kind,name,description,width?,height?}).
kind harus salah satu dari: sprite, ui, tileset, background, model_geo (3D geometris/hard-surface), model_organic (3D karakter/organik), audio_proc (efek suara prosedural).
Hanya keluarkan JSON.`;

export async function generateGdd(db: Db, projectId: string, deps: { llm: LlmClient }): Promise<Gdd> {
  const project = getProject(db, projectId);
  if (!project) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  beginStage(db, projectId, "gdd");
  const note = project.stages.find((s) => s.stage === "gdd")?.note;
  try {
    const gdd = normalizeGdd(
      await deps.llm.chatJson("architect", [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Ide game: ${project.idea}\nEngine: ${project.engine === "phaser" ? "Phaser (2D)" : "Three.js (3D)"}${note ? `\nCatatan revisi dari pengguna: ${note}` : ""}` },
      ], GddSchema),
    );
    setStageResult(db, projectId, "gdd", "awaiting_approval", gdd);
    return gdd;
  } catch (e) {
    setStageResult(db, projectId, "gdd", "failed");
    throw e;
  }
}

/** Menyimpan GDD hasil sunting pengguna (hanya saat menunggu persetujuan). */
export function saveEditedGdd(db: Db, projectId: string, input: unknown): Gdd {
  const p = getProject(db, projectId);
  if (!p) throw new PipelineError("not_found", "Proyek tidak ditemukan.");
  const st = p.stages.find((s) => s.stage === "gdd")!;
  if (st.status !== "awaiting_approval") throw new PipelineError("invalid_transition", "GDD hanya dapat disunting saat menunggu persetujuan.");
  const gdd = normalizeGdd(GddSchema.parse(input));
  setStageResult(db, projectId, "gdd", "awaiting_approval", gdd);
  return gdd;
}
