import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("memakai default 9Router dan port 8787", () => {
    const c = loadConfig({});
    expect(c.llmBaseUrl).toBe("http://localhost:20128/v1");
    expect(c.port).toBe(8787);
  });
  it("membaca kunci dari env tanpa mengubah nilainya", () => {
    const c = loadConfig({ LLM_API_KEY: "k1", TRIPO_API_KEY: "k2", PORT: "9000" });
    expect(c.llmApiKey).toBe("k1");
    expect(c.tripoApiKey).toBe("k2");
    expect(c.port).toBe(9000);
  });
  it("string kosong dianggap tidak dikonfigurasi", () => {
    expect(loadConfig({ LLM_API_KEY: "" }).llmApiKey).toBeUndefined();
  });
  it("default endpoint penyedia aset dan perintah Sculta", () => {
    const c = loadConfig({});
    expect(c.openrouterBaseUrl).toBe("https://openrouter.ai/api/v1");
    expect(c.tripoBaseUrl).toBe("https://openapi.tripo3d.com/v3");
    expect(c.scultaCmd).toBe("sculta");
    expect(c.tripoModel).toBe("v3.1-20260211");
  });
});
