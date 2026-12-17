import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db.js";
import { loadConfig } from "../src/config.js";
import { createProject, advance, setStageResult, approve, getProject, STAGES } from "../src/pipeline/machine.js";
import { initWorkspace } from "../src/workspace.js";
import { recordCost } from "../src/pipeline/support.js";
import { buildPrBody } from "../src/github/body.js";
import { openBootstrapPr, type GitClient, type GithubClient } from "../src/github/pr.js";
import { createGit } from "../src/github/git.js";
import { createGithubClient, GithubError } from "../src/github/client.js";
import type { StoredAsset } from "../src/assets/store.js";

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pr-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const asset = (id: string, provider: string, bytes: number, meta: Record<string, unknown> = {}): StoredAsset => ({ id: `p:${id}`, projectId: "p", specId: id, kind: "sprite", provider, file: `${id}.webp`, mime: "image/webp", bytes, meta });

function project(gateOk: boolean | undefined) {
  const db = openDb(":memory:");
  const config = loadConfig({ DATA_DIR: path.join(tmp, "d"), WORKSPACE_DIR: path.join(tmp, "w") });
  const p = createProject(db, { name: "Kucing", idea: "platformer kucing", engine: "phaser" });
  for (const s of STAGES.slice(1, 6)) { advance(db, p.id); setStageResult(db, p.id, s, "awaiting_approval", s === "gdd" ? { coreLoop: "Lompat dan kumpulkan ikan", controls: "", scenes: [], assets: [] } : {}); approve(db, p.id, s); }
  if (gateOk !== undefined) setStageResult(db, p.id, "pr", "pending", { gateOk });
  const ws = initWorkspace(config, p);
  fs.writeFileSync(path.join(ws, "src/main.ts"), "// game");
  return { db, config, p, ws };
}

describe("buildPrBody", () => {
  it("memuat ringkasan, tabel aset (nama, provider, ukuran, poligon), dan Cost Receipt yang cocok dengan ledger", () => {
    const body = buildPrBody({
      summary: "Lompat dan kumpulkan ikan", filesChanged: ["src/main.ts"],
      assets: [asset("hero", "seedream", 2048), asset("orc", "tripo", 1_500_000, { polygons: 1234 })],
      costLines: [{ provider: "seedream", usd: 0.02 }, { provider: "tripo", usd: 0.3 }],
    });
    for (const s of ["Lompat dan kumpulkan ikan", "src/main.ts", "hero.webp", "orc.webp", "seedream", "tripo", "1234", "2.0 KB", "$0.32"]) expect(body).toContain(s);
    expect(body).toMatch(/Cost Receipt/);
  });
});

describe("openBootstrapPr", () => {
  const fakes = () => {
    const calls: string[] = [];
    const git: GitClient = { prepareBranch: async (b, base) => { calls.push(`prepare ${b} ${base}`); }, commitAll: async (m) => { calls.push(`commit ${m}`); return true; }, push: async (b) => { calls.push(`push ${b}`); } };
    const github: GithubClient = { createPull: async (a) => { calls.push(`pr ${a.head}->${a.base}`); return { url: "https://github.com/o/r/pull/1", number: 1 }; } };
    return { calls, git, github };
  };
  it("gate gagal/belum dijalankan: tidak ada push dan tidak ada PR", async () => {
    for (const gate of [false, undefined]) {
      const { db, p } = project(gate); const f = fakes();
      await expect(openBootstrapPr(db, p.id, f, { owner: "o", name: "r" })).rejects.toMatchObject({ code: "stage_locked" });
      expect(f.calls).toEqual([]);
    }
  });
  it("sukses: branch feat/initial-prototype dari main, commit, push, PR; tahap pr approved dengan url", async () => {
    const { db, p } = project(true); const f = fakes();
    recordCost(db, p.id, null, "seedream", 0.02);
    const r = await openBootstrapPr(db, p.id, f, { owner: "o", name: "r" });
    expect(r.url).toBe("https://github.com/o/r/pull/1");
    const branch = `feat/initial-prototype-${p.id.slice(0, 8)}`;
    expect(f.calls[0]).toBe(`prepare ${branch} main`);
    expect(f.calls.slice(1)).toEqual([expect.stringMatching(/^commit /), `push ${branch}`, `pr ${branch}->main`]);
    const st = getProject(db, p.id)!.stages.find((s) => s.stage === "pr")!;
    expect([st.status, (st.data as any).url]).toEqual(["approved", "https://github.com/o/r/pull/1"]);
  });
});

describe("createGit (git nyata dengan remote bare lokal)", () => {
  it("branch dibuat di atas main remote (LICENSE tetap ada), file proyek ikut commit, push berhasil", async () => {
    const remote = path.join(tmp, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
    const seed = path.join(tmp, "seed");
    fs.mkdirSync(seed);
    sh(seed, "init", "-q", "-b", "main"); sh(seed, "config", "user.email", "t@t"); sh(seed, "config", "user.name", "t");
    fs.writeFileSync(path.join(seed, "LICENSE"), "MIT"); sh(seed, "add", "."); sh(seed, "commit", "-q", "-m", "init"); sh(seed, "push", "-q", remote, "main");

    const { ws } = project(true);
    const git = createGit(ws, { remoteUrl: remote, userName: "Studio", userEmail: "studio@example.invalid" });
    await git.prepareBranch("feat/initial-prototype", "main");
    expect(await git.commitAll("prototipe awal")).toBe(true);
    await git.push("feat/initial-prototype");
    expect(await git.commitAll("tidak ada perubahan")).toBe(false);

    const files = execFileSync("git", ["--git-dir", remote, "ls-tree", "-r", "--name-only", "feat/initial-prototype"], { encoding: "utf8" });
    expect(files).toContain("LICENSE");
    expect(files).toContain("src/main.ts");
    expect(files).not.toContain("node_modules");
    const parent = execFileSync("git", ["--git-dir", remote, "rev-parse", "feat/initial-prototype~1"], { encoding: "utf8" }).trim();
    expect(parent).toBe(execFileSync("git", ["--git-dir", remote, "rev-parse", "main"], { encoding: "utf8" }).trim());
  });
});

describe("createGithubClient", () => {
  let server: http.Server;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));
  const start = async (h: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void) => {
    server = http.createServer((req, res) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => h(req, d, res)); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  it("membuat PR lewat REST dengan Bearer token", async () => {
    let seen: any = {};
    const api = await start((req, body, res) => { seen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) }; res.statusCode = 201; res.end(JSON.stringify({ html_url: "https://github.com/o/r/pull/7", number: 7 })); });
    const r = await createGithubClient({ token: "tok-123", apiBase: api }).createPull({ owner: "o", repo: "r", title: "T", head: "h", base: "main", body: "B" });
    expect(r).toEqual({ url: "https://github.com/o/r/pull/7", number: 7 });
    expect(seen.url).toBe("/repos/o/r/pulls");
    expect(seen.auth).toBe("Bearer tok-123");
    expect(seen.body).toMatchObject({ title: "T", head: "h", base: "main", body: "B" });
  });
  it("401: GithubError tanpa token di pesan", async () => {
    const api = await start((_q, _b, res) => { res.statusCode = 401; res.end(JSON.stringify({ message: "Bad credentials" })); });
    const err = await createGithubClient({ token: "tok-RAHASIA", apiBase: api }).createPull({ owner: "o", repo: "r", title: "T", head: "h", base: "main", body: "B" }).catch((e) => e);
    expect(err).toBeInstanceOf(GithubError);
    expect(err.message).not.toContain("tok-RAHASIA");
  });
});
