import { describe, it, expect } from "vitest";
import { openDb } from "../src/db.js";
import { getSettings, saveSettings } from "../src/settings.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

describe("settings", () => {
  it("default: peran model kosong, harga seedream 0.02, sculta 0, tripo belum diisi", () => {
    const s = getSettings(openDb(":memory:"));
    expect(s.models).toEqual({ architect: "", bulk: "" });
    expect(s.prices.seedream).toBe(0.02);
    expect(s.prices.sculta).toBe(0);
    expect(s.prices.tripo).toBeUndefined();
    expect(s.concurrency).toBe(3);
  });
  it("saveSettings menggabungkan patch dan bertahan", () => {
    const db = openDb(":memory:");
    saveSettings(db, { models: { architect: "cc/claude-sonnet", bulk: "ds/deepseek" } });
    saveSettings(db, { prices: { tripo: 0.3 } });
    const s = getSettings(db);
    expect(s.models.architect).toBe("cc/claude-sonnet");
    expect(s.prices.tripo).toBe(0.3);
    expect(s.prices.seedream).toBe(0.02);
  });
  it("PUT /api/settings menolak concurrency tidak valid", async () => {
    const app = buildApp(loadConfig({}), openDb(":memory:"));
    const res = await app.inject({ method: "PUT", url: "/api/settings", payload: { concurrency: 0 } });
    expect(res.statusCode).toBe(400);
  });
  it("GET /api/settings/secrets hanya status, tidak pernah nilai kunci", async () => {
    const config = loadConfig({ LLM_API_KEY: "RAHASIA-LLM-123", GITHUB_TOKEN: "ghp_RAHASIA" });
    const app = buildApp(config, openDb(":memory:"));
    const res = await app.inject({ method: "GET", url: "/api/settings/secrets" });
    expect(res.json()).toEqual({ llm: true, openrouter: false, tripo: false, github: true });
    expect(res.body).not.toContain("RAHASIA");
  });
});
