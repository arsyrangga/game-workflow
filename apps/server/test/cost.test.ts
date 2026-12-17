import { describe, it, expect } from "vitest";
import type { Gdd } from "@studio/shared";
import { routeAsset, estimateCost, CostError } from "../src/cost/estimate.js";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { createProject, setStageResult, approve, advance } from "../src/pipeline/machine.js";

const spec = (id: string, kind: any) => ({ id, kind, name: id, description: "" });
const gdd = (assets: any[]): Gdd => ({ coreLoop: "a", controls: "b", scenes: [{ id: "s", name: "s", description: "" }], assets });
const prices = { seedream: 0.02, sculta: 0, tripo: 0.3 };

describe("routeAsset", () => {
  it("2D -> seedream, geometris -> sculta, organik -> tripo, audio -> procedural", () => {
    expect(routeAsset(spec("a", "sprite"))).toBe("seedream");
    expect(routeAsset(spec("a", "tileset"))).toBe("seedream");
    expect(routeAsset(spec("a", "model_geo"))).toBe("sculta");
    expect(routeAsset(spec("a", "model_organic"))).toBe("tripo");
    expect(routeAsset(spec("a", "audio_proc"))).toBe("procedural");
  });
  it("override sculta hanya untuk model 3D", () => {
    expect(routeAsset(spec("a", "model_organic"), "sculta")).toBe("sculta");
    expect(() => routeAsset(spec("a", "sprite"), "sculta")).toThrow(CostError);
  });
});

describe("estimateCost", () => {
  it("3 sprite x 0.02 = 0.06", () => {
    const g = gdd([spec("a", "sprite"), spec("b", "sprite"), spec("c", "ui")]);
    expect(estimateCost(g, {}, prices).totalUsd).toBeCloseTo(0.06, 10);
  });
  it("aset include:false tidak dihitung", () => {
    const g = gdd([spec("a", "sprite"), spec("b", "sprite")]);
    const e = estimateCost(g, { b: { include: false } }, prices);
    expect(e.lines.map((l) => l.assetId)).toEqual(["a"]);
    expect(e.totalUsd).toBeCloseTo(0.02, 10);
  });
  it("override sculta pada model organik -> biaya 0", () => {
    const e = estimateCost(gdd([spec("m", "model_organic")]), { m: { include: true, override: "sculta" } }, prices);
    expect(e.totalUsd).toBe(0);
    expect(e.lines[0]!.provider).toBe("sculta");
  });
  it("harga provider hilang -> unknown_price, tidak diam-diam 0", () => {
    expect(() => estimateCost(gdd([spec("m", "model_organic")]), {}, { seedream: 0.02 })).toThrow(/unknown_price/);
  });
});

describe("rute estimasi biaya", () => {
  it("POST /api/projects/:id/cost/estimate memakai GDD tersimpan dan harga pengaturan; tripo belum diisi -> 422", async () => {
    const db = openDb(":memory:");
    const app = buildApp(loadConfig({}), db);
    const p = createProject(db, { name: "x", idea: "y", engine: "three" });
    advance(db, p.id);
    setStageResult(db, p.id, "gdd", "awaiting_approval", gdd([spec("a", "sprite"), spec("m", "model_organic")]));
    approve(db, p.id, "gdd");
    const r = await app.inject({ method: "POST", url: `/api/projects/${p.id}/cost/estimate`, payload: { selection: {} } });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toBe("unknown_price");
    await app.inject({ method: "PUT", url: "/api/settings", payload: { prices: { tripo: 0.3 } } });
    const ok = await app.inject({ method: "POST", url: `/api/projects/${p.id}/cost/estimate`, payload: { selection: {} } });
    expect(ok.json().totalUsd).toBeCloseTo(0.32, 10);
  });
});
