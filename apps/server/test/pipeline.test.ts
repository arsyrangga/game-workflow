import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createProject, getProject, advance, approve, reject, setStageResult, requireApproved, PipelineError, STAGES } from "../src/pipeline/machine.js";

const mk = () => { const db = openDb(":memory:"); return { db, p: createProject(db, { name: "Game A", idea: "platformer kucing", engine: "phaser" }) }; };
const status = (db: any, id: string, stage: string) => getProject(db, id)!.stages.find((s) => s.stage === stage)!.status;
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as PipelineError).code; } return undefined; };

describe("state machine pipeline", () => {
  it("proyek baru: tujuh tahap berurutan, concept sudah approved, sisanya pending", () => {
    const { db, p } = mk();
    expect(getProject(db, p.id)!.stages.map((s) => s.stage)).toEqual([...STAGES]);
    expect(status(db, p.id, "concept")).toBe("approved");
    expect(status(db, p.id, "gdd")).toBe("pending");
  });
  it("advance menjalankan tahap berikutnya; tidak boleh lompat sebelum tahap sebelumnya approved", () => {
    const { db, p } = mk();
    expect(advance(db, p.id)).toBe("gdd");
    expect(status(db, p.id, "gdd")).toBe("running");
    expect(code(() => advance(db, p.id))).toBe("stage_locked");
    setStageResult(db, p.id, "gdd", "awaiting_approval", { ok: 1 });
    expect(code(() => advance(db, p.id))).toBe("stage_locked");
    approve(db, p.id, "gdd");
    expect(advance(db, p.id)).toBe("style_bible");
  });
  it("reject mengembalikan tahap ke pending beserta catatan", () => {
    const { db, p } = mk();
    advance(db, p.id);
    setStageResult(db, p.id, "gdd", "awaiting_approval", {});
    reject(db, p.id, "gdd", "kurang jelas");
    expect(status(db, p.id, "gdd")).toBe("pending");
    expect(getProject(db, p.id)!.stages.find((s) => s.stage === "gdd")!.note).toBe("kurang jelas");
  });
  it("approve hanya sah untuk tahap awaiting_approval", () => {
    const { db, p } = mk();
    expect(code(() => approve(db, p.id, "gdd"))).toBe("invalid_transition");
  });
  it("tahap gagal dapat dijalankan ulang", () => {
    const { db, p } = mk();
    advance(db, p.id);
    setStageResult(db, p.id, "gdd", "failed", { error: "x" });
    expect(advance(db, p.id)).toBe("gdd");
  });
  it("requireApproved melempar stage_locked bila belum approved", () => {
    const { db, p } = mk();
    expect(code(() => requireApproved(db, p.id, "assets"))).toBe("stage_locked");
    expect(() => requireApproved(db, p.id, "concept")).not.toThrow();
  });
  it("API: buat proyek, ambil, tolak engine tidak valid, approve tahap salah -> 409", async () => {
    const app = buildApp(loadConfig({}), openDb(":memory:"));
    const bad = await app.inject({ method: "POST", url: "/api/projects", payload: { name: "x", idea: "y", engine: "unity" } });
    expect(bad.statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/api/projects", payload: { name: "x", idea: "y", engine: "three" } });
    expect(created.statusCode).toBe(200);
    const id = created.json().id;
    expect((await app.inject({ method: "GET", url: `/api/projects/${id}` })).json().stages).toHaveLength(7);
    const wrong = await app.inject({ method: "POST", url: `/api/projects/${id}/stages/gdd/approve` });
    expect(wrong.statusCode).toBe(409);
    expect((await app.inject({ method: "GET", url: "/api/projects/tidak-ada" })).statusCode).toBe(404);
  });
});
