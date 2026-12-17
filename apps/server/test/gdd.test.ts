import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { createProject, getProject, approve, PipelineError } from "../src/pipeline/machine.js";
import { generateGdd, normalizeGdd } from "../src/pipeline/gdd.js";
import type { LlmClient } from "../src/llm/client.js";
import { LlmError } from "../src/llm/client.js";

const validGdd = {
  coreLoop: "Lompat, kumpulkan ikan, hindari anjing.",
  controls: "Panah + spasi",
  scenes: [{ id: "level1", name: "Level 1", description: "Atap kota" }],
  assets: [
    { id: "cat", kind: "sprite", name: "Kucing", description: "kucing oranye", width: 64, height: 64 },
    { id: "cat", kind: "sprite", name: "Kucing", description: "kucing hitam" },
    { id: "crate", kind: "model_geo", name: "Peti", description: "peti kayu" },
  ],
};
const llmReturning = (obj: unknown): LlmClient => ({
  chat: async () => { throw new Error("tidak dipakai"); },
  chatJson: async (_r, _m, schema) => schema.parse(obj),
});
const failingLlm: LlmClient = { chat: async () => { throw new Error("x"); }, chatJson: async () => { throw new LlmError("bad_response", "JSON tidak valid"); } };
const stage = (db: any, id: string) => getProject(db, id)!.stages.find((s) => s.stage === "gdd")!;

describe("generateGdd", () => {
  it("menyimpan GDD valid, status awaiting_approval, id aset unik", async () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A", idea: "kucing melompat", engine: "phaser" });
    const gdd = await generateGdd(db, p.id, { llm: llmReturning(validGdd) });
    expect(stage(db, p.id).status).toBe("awaiting_approval");
    expect(new Set(gdd.assets.map((a) => a.id)).size).toBe(3);
    expect(gdd.assets.map((a) => a.id)).toEqual(["cat", "cat-2", "crate"]);
    expect((stage(db, p.id).data as any).coreLoop).toContain("Lompat");
  });
  it("LLM gagal -> tahap failed, tidak ada data tersimpan, dapat diulang", async () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A", idea: "x", engine: "phaser" });
    await expect(generateGdd(db, p.id, { llm: failingLlm })).rejects.toThrow(/JSON tidak valid/);
    expect(stage(db, p.id).status).toBe("failed");
    expect(stage(db, p.id).data).toBeNull();
    await expect(generateGdd(db, p.id, { llm: llmReturning(validGdd) })).resolves.toBeDefined();
  });
  it("tidak dapat dibuat ulang saat menunggu persetujuan", async () => {
    const db = openDb(":memory:");
    const p = createProject(db, { name: "A", idea: "x", engine: "three" });
    await generateGdd(db, p.id, { llm: llmReturning(validGdd) });
    await expect(generateGdd(db, p.id, { llm: llmReturning(validGdd) })).rejects.toBeInstanceOf(PipelineError);
    approve(db, p.id, "gdd");
  });
  it("normalizeGdd mengganti nama aset berbahaya menjadi id slug aman", () => {
    const g = normalizeGdd({ ...validGdd, assets: [{ id: "../../x", kind: "ui", name: "../../Ikon", description: "d" }] } as any);
    expect(g.assets[0]!.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });
});

import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

describe("rute GDD", () => {
  it("generate lalu sunting lalu approve; sunting GDD tidak valid -> 400; generate gagal -> 502", async () => {
    const db = openDb(":memory:");
    const app = buildApp(loadConfig({}), db, { llm: llmReturning(validGdd) });
    const { id } = (await app.inject({ method: "POST", url: "/api/projects", payload: { name: "x", idea: "y", engine: "phaser" } })).json();
    expect((await app.inject({ method: "POST", url: `/api/projects/${id}/gdd/generate` })).statusCode).toBe(200);
    const bad = await app.inject({ method: "PUT", url: `/api/projects/${id}/gdd`, payload: { coreLoop: "" } });
    expect(bad.statusCode).toBe(400);
    const edited = await app.inject({ method: "PUT", url: `/api/projects/${id}/gdd`, payload: { ...validGdd, coreLoop: "Baru" } });
    expect(edited.json().coreLoop).toBe("Baru");
    expect((await app.inject({ method: "POST", url: `/api/projects/${id}/stages/gdd/approve` })).statusCode).toBe(200);

    const app2 = buildApp(loadConfig({}), openDb(":memory:"), { llm: failingLlm });
    const r = (await app2.inject({ method: "POST", url: "/api/projects", payload: { name: "x", idea: "y", engine: "phaser" } })).json();
    const fail = await app2.inject({ method: "POST", url: `/api/projects/${r.id}/gdd/generate` });
    expect(fail.statusCode).toBe(502);
    expect(fail.json().error).toBe("bad_response");
  });
});
