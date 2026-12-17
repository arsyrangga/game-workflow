import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createProject } from "../src/pipeline/machine.js";

function setup(env: Record<string, string> = {}) {
  const db = openDb(":memory:");
  const app = buildApp(loadConfig(env), db);
  const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
  return { app, p };
}

describe("rute gate dan PR", () => {
  it("POST /gate sebelum playtest disetujui -> 409 stage_locked", async () => {
    const { app, p } = setup();
    const r = await app.inject({ method: "POST", url: `/api/projects/${p.id}/gate` });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("stage_locked");
  });
  it("POST /pr tanpa GITHUB_TOKEN -> 409 github_unconfigured", async () => {
    const { app, p } = setup();
    const r = await app.inject({ method: "POST", url: `/api/projects/${p.id}/pr`, payload: { owner: "o", name: "r" } });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("github_unconfigured");
  });
  it("POST /pr: owner/nama repo tidak valid -> 400; gate belum lolos -> 409 dan token tidak muncul di respons", async () => {
    const { app, p } = setup({ GITHUB_TOKEN: "ghp_RAHASIA" });
    const bad = await app.inject({ method: "POST", url: `/api/projects/${p.id}/pr`, payload: { owner: "../x", name: "r" } });
    expect(bad.statusCode).toBe(400);
    const locked = await app.inject({ method: "POST", url: `/api/projects/${p.id}/pr`, payload: { owner: "o", name: "r" } });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error).toBe("stage_locked");
    expect(locked.body).not.toContain("ghp_RAHASIA");
  });
});
