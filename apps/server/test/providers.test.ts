import { describe, it, expect, afterEach, beforeEach } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { AddressInfo } from "node:net";
import type { AssetSpec } from "@studio/shared";
import { loadConfig } from "../src/config.js";
import { createSeedream } from "../src/assets/providers/seedream.js";
import { createTripo } from "../src/assets/providers/tripo.js";
import { createSculta } from "../src/assets/providers/sculta.js";
import { ProviderError } from "../src/assets/providers/types.js";
import type { LlmClient } from "../src/llm/client.js";

let server: http.Server | undefined;
let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prov-")); });
afterEach(async () => { if (server) await new Promise((r) => server!.close(r)); server = undefined; fs.rmSync(tmp, { recursive: true, force: true }); });

async function serve(h: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void): Promise<string> {
  server = http.createServer((req, res) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => h(req, d, res)); });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}
const json = (res: http.ServerResponse, o: unknown, status = 200) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
const spec = (kind: any, id = "item"): AssetSpec => ({ id, kind, name: id, description: "sebuah benda" });

describe("Seedream (OpenRouter /images)", () => {
  it("mengirim model, prompt, style anchor sebagai input_references; menyimpan PNG dari b64_json", async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    const anchor = path.join(tmp, "anchor.webp");
    fs.writeFileSync(anchor, await sharp(png).webp().toBuffer());
    let seen: any; let auth: string | undefined;
    const base = await serve((req, body, res) => { seen = JSON.parse(body); auth = req.headers.authorization; json(res, { data: [{ b64_json: png.toString("base64"), media_type: "image/png" }], usage: { cost: 0.02 } }); });
    const p = createSeedream(loadConfig({ OPENROUTER_API_KEY: "or-key", OPENROUTER_BASE_URL: base }));
    const out = await p.generate(spec("sprite"), { styleAnchors: [anchor], workDir: tmp });
    expect(auth).toBe("Bearer or-key");
    expect(seen.model).toBe("bytedance-seed/seedream-5-5");
    expect(seen.prompt).toContain("sebuah benda");
    expect(seen.input_references[0].image_url.url).toMatch(/^data:image\/webp;base64,/);
    expect(out.mime).toBe("image/png");
    expect((await sharp(out.file).metadata()).hasAlpha).toBe(true);
    expect(out.meta.costUsd).toBe(0.02);
  });
  it("tanpa kunci -> provider_unconfigured; 401 -> provider_unauthorized", async () => {
    const e1 = await createSeedream(loadConfig({})).generate(spec("sprite"), { styleAnchors: [], workDir: tmp }).catch((e) => e);
    expect(e1).toMatchObject({ code: "provider_unconfigured" });
    const base = await serve((_r, _b, res) => json(res, { error: "x" }, 401));
    const e2 = await createSeedream(loadConfig({ OPENROUTER_API_KEY: "k", OPENROUTER_BASE_URL: base })).generate(spec("sprite"), { styleAnchors: [], workDir: tmp }).catch((e) => e);
    expect(e2).toBeInstanceOf(ProviderError);
    expect(e2.code).toBe("provider_unauthorized");
  });
});

describe("Tripo (v3 text-to-model + polling)", () => {
  it("submit, polling running x2 lalu success, mengunduh .glb dari output.model_url", async () => {
    let polls = 0; let created: any;
    const base = await serve((req, body, res) => {
      if (req.url === "/generation/text-to-model") { created = JSON.parse(body); return json(res, { code: 0, data: { task_id: "t1" } }); }
      if (req.url === "/tasks/t1") { polls++; return json(res, { code: 0, data: { status: polls < 3 ? "running" : "success", output: { model_url: `${baseUrl()}/files/m.glb` } } }); }
      if (req.url === "/files/m.glb") { res.setHeader("content-type", "model/gltf-binary"); return res.end(Buffer.from("glTF-bytes")); }
      res.statusCode = 404; res.end();
    });
    const baseUrl = () => base;
    const p = createTripo(loadConfig({ TRIPO_API_KEY: "tk", TRIPO_BASE_URL: base, TRIPO_POLL_MS: "1" }));
    const out = await p.generate(spec("model_organic", "orc"), { styleAnchors: [], workDir: tmp });
    expect(created.model).toBe("v3.1-20260211");
    expect(created.prompt).toContain("sebuah benda");
    expect(polls).toBe(3);
    expect(out.mime).toBe("model/gltf-binary");
    expect(fs.readFileSync(out.file, "utf8")).toBe("glTF-bytes");
  });
  it("task failed -> provider_failed; tidak selesai sebelum batas -> provider_timeout", async () => {
    const base = await serve((req, _b, res) => {
      if (req.url === "/generation/text-to-model") return json(res, { code: 0, data: { task_id: "t2" } });
      return json(res, { code: 0, data: { status: (global as any).__st, output: {} } });
    });
    (global as any).__st = "failed";
    const cfg = { TRIPO_API_KEY: "k", TRIPO_BASE_URL: base, TRIPO_POLL_MS: "1", TRIPO_TIMEOUT_MS: "30" };
    const e1 = await createTripo(loadConfig(cfg)).generate(spec("model_organic"), { styleAnchors: [], workDir: tmp }).catch((e) => e);
    expect(e1.code).toBe("provider_failed");
    (global as any).__st = "running";
    const e2 = await createTripo(loadConfig(cfg)).generate(spec("model_organic"), { styleAnchors: [], workDir: tmp }).catch((e) => e);
    expect(e2.code).toBe("provider_timeout");
  });
});

describe("Sculta (CLI)", () => {
  const llm: LlmClient = { chat: async () => ({ text: "box(1, 1, 1)", usage: { promptTokens: 1, completionTokens: 1 } }), chatJson: async () => { throw new Error("x"); } };
  const fake = (body: string) => { const f = path.join(tmp, "fake-sculta.sh"); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };

  it("LLM menulis skrip, CLI dipanggil dengan eval --strict --out, hasil .glb", async () => {
    const bin = fake('if [ "$1" = "spec" ]; then echo "SPEC"; exit 0; fi\nOUT=""; while [ $# -gt 0 ]; do [ "$1" = "--out" ] && OUT="$2"; shift; done\necho GLB > "$OUT"');
    const out = await createSculta(loadConfig({ SCULTA_CMD: bin }), { llm }).generate(spec("model_geo", "peti"), { styleAnchors: [], workDir: tmp });
    expect(out.mime).toBe("model/gltf-binary");
    expect(fs.readFileSync(out.file, "utf8").trim()).toBe("GLB");
    expect(out.meta.script).toBe("box(1, 1, 1)");
  });
  it("CLI gagal -> provider_failed memuat stderr", async () => {
    const bin = fake('if [ "$1" = "spec" ]; then exit 0; fi\necho "sintaks salah di baris 1" >&2; exit 2');
    const err = await createSculta(loadConfig({ SCULTA_CMD: bin }), { llm }).generate(spec("model_geo"), { styleAnchors: [], workDir: tmp }).catch((e) => e);
    expect(err.code).toBe("provider_failed");
    expect(err.message).toContain("sintaks salah di baris 1");
  });
});
