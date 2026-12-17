import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { openDb } from "../src/db.js";
import { saveSettings } from "../src/settings.js";
import { loadConfig } from "../src/config.js";
import { createLlmClient, LlmError } from "../src/llm/client.js";

type Handler = (body: any, headers: http.IncomingHttpHeaders) => { status?: number; json?: unknown; raw?: string };
let server: http.Server | undefined;

async function startServer(handler: Handler): Promise<string> {
  server = http.createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const out = handler(data ? JSON.parse(data) : {}, req.headers);
      res.statusCode = out.status ?? 200;
      res.setHeader("content-type", "application/json");
      res.end(out.raw ?? JSON.stringify(out.json));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1`;
}
afterEach(async () => { if (server) await new Promise((r) => server!.close(r)); server = undefined; });

const reply = (text: string) => ({ json: { choices: [{ message: { content: text } }], usage: { prompt_tokens: 5, completion_tokens: 7 } } });

function client(baseUrl: string, key = "KUNCI-RAHASIA") {
  const db = openDb(":memory:");
  saveSettings(db, { models: { architect: "cc/arsitek", bulk: "ds/bulk" } });
  return createLlmClient(loadConfig({ LLM_BASE_URL: baseUrl, LLM_API_KEY: key }), db);
}

describe("klien LLM", () => {
  it("mengirim Bearer key dan model sesuai peran, mengembalikan teks dan usage", async () => {
    let seen: { auth?: string; model?: string } = {};
    const base = await startServer((body, h) => { seen = { auth: h.authorization, model: body.model }; return reply("halo"); });
    const out = await client(base).chat("bulk", [{ role: "user", content: "hai" }]);
    expect(seen).toEqual({ auth: "Bearer KUNCI-RAHASIA", model: "ds/bulk" });
    expect(out).toEqual({ text: "halo", usage: { promptTokens: 5, completionTokens: 7 } });
  });
  it("server mati -> unreachable dan pesan tidak memuat kunci", async () => {
    const err = await client("http://127.0.0.1:1/v1").chat("architect", []).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.kind).toBe("unreachable");
    expect(err.message).not.toContain("KUNCI-RAHASIA");
  });
  it("401 -> unauthorized", async () => {
    const base = await startServer(() => ({ status: 401, json: { error: "no" } }));
    const err = await client(base).chat("architect", []).catch((e) => e);
    expect(err.kind).toBe("unauthorized");
  });
  it("model peran belum diisi -> not_configured dengan petunjuk pengaturan", async () => {
    const c = createLlmClient(loadConfig({ LLM_API_KEY: "x" }), openDb(":memory:"));
    const err = await c.chat("architect", []).catch((e) => e);
    expect(err.kind).toBe("not_configured");
    expect(err.message).toMatch(/Pengaturan/);
  });
  it("chatJson memperbaiki sekali bila JSON salah, lalu berhasil", async () => {
    let n = 0;
    const base = await startServer(() => reply(++n === 1 ? "bukan json" : '```json\n{"a": 1}\n```'));
    const out = await client(base).chatJson("architect", [{ role: "user", content: "x" }], z.object({ a: z.number() }));
    expect(out).toEqual({ a: 1 });
    expect(n).toBe(2);
  });
  it("chatJson gagal dua kali -> bad_response", async () => {
    const base = await startServer(() => reply('{"a":"salah"}'));
    const err = await client(base).chatJson("architect", [], z.object({ a: z.number() })).catch((e) => e);
    expect(err.kind).toBe("bad_response");
  });
});
