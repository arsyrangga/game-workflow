import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { createProject, advance, setStageResult, approve, getProject, STAGES } from "../src/pipeline/machine.js";
import { initWorkspace } from "../src/workspace.js";
import { autofix, autofixStep, MAX_AUTOFIX_ATTEMPTS, type RuntimeError } from "../src/pipeline/autofix.js";
import type { LlmClient, ChatMessage } from "../src/llm/client.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fix-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function ready() {
  const db = openDb(":memory:");
  const config = loadConfig({ DATA_DIR: path.join(tmp, "data"), WORKSPACE_DIR: path.join(tmp, "ws") });
  const p = createProject(db, { name: "x", idea: "y", engine: "phaser" });
  for (const s of STAGES.slice(1, 5)) { advance(db, p.id); setStageResult(db, p.id, s, "awaiting_approval", s === "gdd" ? { coreLoop: "a", controls: "b", scenes: [], assets: [] } : {}); approve(db, p.id, s); }
  const ws = initWorkspace(config, p);
  return { db, config, p, ws };
}
const err = (m: string): RuntimeError => ({ message: m, stack: `TypeError: ${m}\n    at update (src/main.ts:10:5)`, source: "console" });
const fixLlm = (files: { path: string; content: string }[], seen: ChatMessage[][] = []): LlmClient => ({
  chat: async () => { throw new Error("x"); },
  chatJson: async (_r, m, schema) => { seen.push(m); return schema.parse({ files }); },
});
const playtest = (db: any, id: string) => getProject(db, id)!.stages.find((s) => s.stage === "playtest")!;

describe("autofix", () => {
  it("batas percobaan adalah 3", () => expect(MAX_AUTOFIX_ATTEMPTS).toBe(3));

  it("berhasil pada percobaan ke-2: stack trace dikirim ke LLM, perbaikan ditulis", async () => {
    const { db, config, p, ws } = ready();
    const seen: ChatMessage[][] = [];
    let rechecks = 0;
    const r = await autofix(db, p.id, [err("x is undefined")], { llm: fixLlm([{ path: "src/main.ts", content: "// fixed" }], seen), config, recheck: async () => (++rechecks === 1 ? [err("masih error")] : []) });
    expect(r).toEqual({ fixed: true, attempts: 2 });
    expect(JSON.stringify(seen[0])).toContain("at update (src/main.ts:10:5)");
    expect(fs.readFileSync(path.join(ws, "src/main.ts"), "utf8")).toBe("// fixed");
    expect(playtest(db, p.id).status).toBe("awaiting_approval");
  });
  it("tidak pernah berhasil: berhenti di 3, tahap failed, error terakhir tersimpan", async () => {
    const { db, config, p } = ready();
    const llm = fixLlm([{ path: "src/main.ts", content: "//" }]);
    const r = await autofix(db, p.id, [err("awal")], { llm, config, recheck: async () => [err("error terakhir")] });
    expect(r).toEqual({ fixed: false, attempts: 3 });
    expect(playtest(db, p.id).status).toBe("failed");
    expect(JSON.stringify(playtest(db, p.id).data)).toContain("error terakhir");
  });
  it("autofixStep menyimpan hitungan percobaan; percobaan ke-4 ditolak (autofix_exhausted)", async () => {
    const { db, config, p } = ready();
    const llm = fixLlm([{ path: "src/main.ts", content: "//" }]);
    for (let i = 1; i <= 3; i++) expect((await autofixStep(db, p.id, [err("e")], { llm, config })).attempt).toBe(i);
    await expect(autofixStep(db, p.id, [err("e")], { llm, config })).rejects.toThrow(/autofix_exhausted/);
  });
  it("perbaikan dengan path berbahaya ditolak, tidak menulis apa pun di luar workspace", async () => {
    const { db, config, p, ws } = ready();
    await expect(autofixStep(db, p.id, [err("e")], { llm: fixLlm([{ path: "../../evil.ts", content: "x" }]), config })).rejects.toThrow(/invalid_workspace_path/);
    expect(fs.existsSync(path.join(path.dirname(ws), "evil.ts"))).toBe(false);
  });
});
