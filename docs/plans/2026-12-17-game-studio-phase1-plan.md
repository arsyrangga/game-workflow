# Personal BYOK AI Game Studio — Rencana Implementasi Fase 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplikasi web lokal satu pengguna yang menjalankan pipeline 5 tahap (ide → GDD → aset → kode → PR) dengan checkpoint persetujuan.

**Architecture:** Monorepo TypeScript. Backend Fastify + SQLite (`better-sqlite3`) menjalankan state machine pipeline; LLM lewat satu klien OpenAI-compatible (default 9Router), aset lewat provider masing-masing; workspace game berupa direktori Git lokal; frontend React + Vite memanggil API backend.

**Tech Stack:** Node 22, TypeScript, npm workspaces, Fastify, better-sqlite3, zod, vitest, React, Vite, sharp (WebP), simple-git, Octokit (REST).

**Spec:** `docs/specs/2026-12-17-personal-byok-ai-game-studio-design.md`

## Global Constraints

- Satu pengguna; tanpa multi-tenant dan tanpa autentikasi pengguna ganda.
- Kunci API dan PAT hanya di `.env`; tidak pernah ke frontend, log, atau repo. API hanya mengembalikan status `configured: boolean`.
- 9Router hanya gateway LLM: base URL default `http://localhost:20128/v1`, endpoint `POST /chat/completions`, `GET /models`, header `Authorization: Bearer <key>`.
- Aset lewat API masing-masing: Seedream 5.5 via OpenRouter (model `bytedance-seed/seedream-5-5`), Tripo via API Tripo, Sculta via CLI.
- Sculta: `sculta eval --strict --out <file>.glb <script>.sculta`; cadangan `npx -y sculta-3d eval --strict --out ...`.
- Harga berasal dari tabel yang dapat diedit di SQLite (bukan konstanta tertanam); angka awal dari spesifikasi: Seedream ~$0,02/gambar.
- Auto-fix kode maksimal 3 percobaan; retry quality gate maksimal 3.
- Tidak ada pemanggilan berbiaya tanpa checkpoint `approved`.
- Tidak ada push/PR kecuali aksi eksplisit pengguna "Buka PR".
- PR tujuan: `arsyrangga/game-workflow`; branch `feat/initial-prototype`.
- Aset 2D di-commit sebagai WebP; metadata di `assets.manifest.json`.
- Semua teks UI berbahasa Indonesia.

## Review Focus

1. Respons LLM bukan JSON valid / tidak sesuai skema GDD: stage gagal dengan pesan jelas, dapat diulang, tanpa menyimpan data setengah jadi.
2. Aset provider kedaluwarsa/gagal di tengah batch paralel: aset lain tetap tersimpan, aset gagal dapat di-regenerate satuan, biaya tidak dihitung dua kali.
3. Kunci API kosong atau 9Router tidak berjalan: pesan error yang menunjuk pengaturan, bukan stack trace; kunci tidak bocor di pesan.
4. Nama aset atau path berbahaya dari keluaran LLM (`../`, nama kosong, duplikat): ditolak atau dinormalisasi sebelum menyentuh disk.
5. Kode game dari LLM mencoba mengakses di luar sandbox, atau mengeluarkan error berulang: iframe terisolasi, berhenti setelah 3 percobaan dan menampilkan error terakhir.

---

### Task 1: Scaffold monorepo dan konfigurasi

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.env.example`, `.gitignore`, `apps/server/package.json`, `apps/server/src/config.ts`, `apps/server/src/index.ts`, `apps/server/src/app.ts`, `packages/shared/package.json`, `packages/shared/src/index.ts`
- Test: `apps/server/test/health.test.ts`, `apps/server/test/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: NodeJS.ProcessEnv): AppConfig` dengan `AppConfig = { port: number; llmBaseUrl: string; llmApiKey?: string; openrouterApiKey?: string; tripoApiKey?: string; githubToken?: string; dataDir: string; workspaceDir: string }`; `buildApp(config: AppConfig): FastifyInstance`.

- [ ] **Step 1: Tes gagal** — `config.test.ts`: `loadConfig({})` mengembalikan `llmBaseUrl === "http://localhost:20128/v1"`, `port === 8787`; `health.test.ts`: `GET /api/health` → 200 `{ ok: true }`.
- [ ] **Step 2: Jalankan** `npx vitest run` — Expected: FAIL (modul belum ada).
- [ ] **Step 3: Implementasikan** `loadConfig` (baca `LLM_BASE_URL`, `LLM_API_KEY`, `OPENROUTER_API_KEY`, `TRIPO_API_KEY`, `GITHUB_TOKEN`, `DATA_DIR`, `WORKSPACE_DIR`, `PORT`) dan `buildApp`.
- [ ] **Step 4: Jalankan** `npx vitest run` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "scaffold monorepo dan konfigurasi"`.

### Task 2: SQLite dan pengaturan

**Files:**
- Create: `apps/server/src/db.ts`, `apps/server/src/settings.ts`, `apps/server/src/routes/settings.ts`, `apps/server/migrations/001_init.sql`
- Test: `apps/server/test/settings.test.ts`

**Interfaces:**
- Consumes: `AppConfig` (Task 1).
- Produces: `openDb(path: string): Database`; `getSettings(db): Settings`; `saveSettings(db, patch: Partial<Settings>): Settings` dengan `Settings = { models: { architect: string; bulk: string }; prices: Record<string, number>; concurrency: number }`; `GET/PUT /api/settings`; `GET /api/settings/secrets` → `{ llm: boolean; openrouter: boolean; tripo: boolean; github: boolean }`. Tabel: `projects`, `stages`, `assets`, `settings`, `cost_ledger`.

- [ ] **Step 1: Tes gagal** — default `models.architect` kosong; `saveSettings` lalu `getSettings` mengembalikan nilai baru; `GET /api/settings/secrets` tidak pernah memuat nilai kunci (assert tidak ada string kunci di body).
- [ ] **Step 2–4:** jalankan (FAIL), implementasikan migrasi berurutan, jalankan (PASS).
- [ ] **Step 5: Commit** `"sqlite dan pengaturan"`.

### Task 3: Klien LLM (OpenAI-compatible)

**Files:**
- Create: `apps/server/src/llm/client.ts`, `apps/server/src/llm/json.ts`
- Test: `apps/server/test/llm.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `Settings`.
- Produces: `type LlmRole = "architect" | "bulk"`; `chat(role: LlmRole, messages: ChatMessage[], opts?: { json?: boolean }): Promise<{ text: string; usage: { promptTokens: number; completionTokens: number } }>`; `chatJson<T>(role, messages, schema: ZodType<T>): Promise<T>` (satu retry dengan pesan perbaikan bila skema gagal); `LlmError` dengan `kind: "unreachable" | "unauthorized" | "bad_response"`.

- [ ] **Step 1: Tes gagal** — dengan server HTTP tiruan: kirim `Authorization: Bearer`, model sesuai peran; server mati → `LlmError.kind === "unreachable"` dan pesan tidak memuat kunci; JSON invalid dua kali → `bad_response`.
- [ ] **Step 2–4:** FAIL → implementasikan dengan `fetch` → PASS.
- [ ] **Step 5: Commit** `"klien llm"`.

### Task 4: State machine pipeline dan checkpoint

**Files:**
- Create: `apps/server/src/pipeline/machine.ts`, `apps/server/src/routes/projects.ts`
- Test: `apps/server/test/pipeline.test.ts`

**Interfaces:**
- Produces: `type StageName = "concept" | "gdd" | "style_bible" | "assets" | "code" | "playtest" | "pr"`; `type StageStatus = "pending" | "running" | "awaiting_approval" | "approved" | "rejected" | "failed"`; `createProject(db, { name: string; idea: string; engine: "phaser" | "three" }): Project`; `advance(db, projectId): StageName` (menolak lompat tahap bila tahap sebelumnya belum `approved`); `approve(db, projectId, stage)`, `reject(db, projectId, stage, note?: string)`; rute `POST /api/projects`, `GET /api/projects/:id`, `POST /api/projects/:id/stages/:stage/approve|reject`.

- [ ] **Step 1: Tes gagal** — `advance` sebelum GDD `approved` melempar error `stage_locked`; `reject` mengembalikan tahap ke `pending`.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"state machine pipeline"`.

### Task 5: Concept → GDD dan Asset Manifest

**Files:**
- Create: `packages/shared/src/gdd.ts`, `apps/server/src/pipeline/gdd.ts`, `apps/server/src/assets/paths.ts`
- Test: `apps/server/test/gdd.test.ts`, `apps/server/test/paths.test.ts`

**Interfaces:**
- Produces: zod `GddSchema` (`coreLoop`, `controls`, `scenes[]`, `assets: AssetSpec[]`); `AssetSpec = { id: string; kind: "sprite" | "ui" | "tileset" | "background" | "model_geo" | "model_organic" | "audio_proc"; name: string; description: string; width?: number; height?: number }`; `generateGdd(db, projectId): Promise<Gdd>` (peran `architect`, menyimpan hasil, status `awaiting_approval`); `safeAssetPath(root: string, name: string): string` (melempar `invalid_asset_name` untuk `..`, absolut, kosong; menormalkan ke slug).

- [ ] **Step 1: Tes gagal** — LLM tiruan mengembalikan GDD valid → tersimpan dan status `awaiting_approval`; JSON salah → tidak ada baris tersimpan; `safeAssetPath(root, "../x")` melempar; dua aset bernama sama mendapat id unik (`id` dengan sufiks).
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"gdd dan asset manifest"`.

### Task 6: Pre-Flight Cost Guard

**Files:**
- Create: `apps/server/src/cost/estimate.ts`, `apps/server/src/routes/cost.ts`
- Test: `apps/server/test/cost.test.ts`

**Interfaces:**
- Consumes: `Gdd`, `Settings.prices`.
- Produces: `routeAsset(spec: AssetSpec, override?: "sculta"): "seedream" | "sculta" | "tripo"` (`sprite|ui|tileset|background`→seedream; `model_geo`→sculta; `model_organic`→tripo; override hanya valid untuk model 3D); `estimateCost(gdd: Gdd, selection: Record<string, { include: boolean; override?: "sculta" }>, prices: Record<string, number>): { lines: { assetId: string; provider: string; usd: number }[]; totalUsd: number }`; harga provider tak dikenal → `unknown_price` (tidak diam-diam 0).

- [ ] **Step 1: Tes gagal** — 3 sprite × harga 0,02 = 0,06; aset `include:false` tidak dihitung; override `sculta` pada model organik → biaya 0; harga hilang → melempar `unknown_price`.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"cost guard"`.

### Task 7: Provider aset dan penyimpanan

**Files:**
- Create: `apps/server/src/assets/providers/seedream.ts`, `.../sculta.ts`, `.../tripo.ts`, `apps/server/src/assets/store.ts`
- Test: `apps/server/test/providers.test.ts`, `apps/server/test/store.test.ts`

**Interfaces:**
- Produces: `interface AssetProvider { id: string; generate(spec: AssetSpec, ctx: { styleAnchors: string[]; workDir: string; signal?: AbortSignal }): Promise<{ file: string; mime: string; meta: Record<string, unknown> }> }`; `saveAsset(db, projectId, spec, result): StoredAsset` (menulis ke `workspace/<project>/assets/`, 2D → WebP via sharp mempertahankan alfa, mencatat prompt/seed/provider di tabel `assets`); Seedream mengirim 1–3 style anchor sebagai gambar referensi; Tripo: submit task lalu polling `task_id` sampai selesai atau batas waktu, unduh `.glb` segera (URL kedaluwarsa); Sculta: LLM peran `bulk` menulis skrip `.sculta`, dijalankan lewat CLI, gagal → error dengan stderr.

- [ ] **Step 1: Tes gagal** — HTTP tiruan untuk Seedream (respons base64) menghasilkan WebP ber-alfa; Tripo polling: status `running` dua kali lalu `success`; timeout → error `provider_timeout`; Sculta dengan binary tiruan yang gagal → error memuat stderr.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"provider aset"`.

### Task 8: Style Bible dan batch generation

**Files:**
- Create: `apps/server/src/pipeline/styleBible.ts`, `apps/server/src/pipeline/batch.ts`
- Test: `apps/server/test/batch.test.ts`

**Interfaces:**
- Consumes: `AssetProvider`, `estimateCost`, `saveAsset`.
- Produces: `generateStyleBible(db, projectId, n: 1|2|3): Promise<StoredAsset[]>`; `runBatch(db, projectId, selection, deps: { providers: Record<string, AssetProvider> }): Promise<{ ok: string[]; failed: { assetId: string; error: string }[] }>` — batas konkurensi dari `Settings.concurrency`, menolak jalan bila tahap `assets` belum `approved`, mencatat biaya ke `cost_ledger` hanya untuk aset sukses; `regenerateAsset(db, projectId, assetId, deps)`.

- [ ] **Step 1: Tes gagal** — 5 aset, 1 gagal → `ok.length === 4`, ledger memuat 4 baris; belum approved → `stage_locked`; konkurensi tidak melebihi batas (hitung puncak pemanggilan serentak).
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"style bible dan batch"`.

### Task 9: Template starter dan code generation

**Files:**
- Create: `packages/templates/phaser/**`, `packages/templates/three/**`, `apps/server/src/pipeline/code.ts`, `apps/server/src/workspace.ts`
- Test: `apps/server/test/code.test.ts`

**Interfaces:**
- Produces: `initWorkspace(config, project): string` (menyalin template ke `workspace/<project>`, `git init`); `generateCode(db, projectId): Promise<{ filesChanged: string[] }>` (peran `architect`; prompt memuat daftar path aset valid; keluaran berupa daftar `{ path, content }` yang divalidasi lewat `safeAssetPath` agar tidak keluar workspace); `applyPatch(workspace, patch: string): void` untuk Prompt-to-Edit (diff).

- [ ] **Step 1: Tes gagal** — keluaran LLM berisi path `../../etc/x` → ditolak, tak ada berkas tertulis; template Phaser dan Three memuat `package.json` dengan skrip `build`.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"template dan code generation"`.

### Task 10: Sandbox playtest dan auto-fix

**Files:**
- Create: `apps/server/src/pipeline/autofix.ts`, `apps/web/src/sandbox/Playtest.tsx`, `apps/web/src/sandbox/consoleBridge.ts`
- Test: `apps/server/test/autofix.test.ts`

**Interfaces:**
- Produces: `autofix(db, projectId, errors: RuntimeError[], deps): Promise<{ fixed: boolean; attempts: number }>` — maksimal 3 percobaan, tiap percobaan mengirim stack trace ke LLM dan menerapkan perbaikan; `RuntimeError = { message: string; stack?: string; source: "console" | "load_asset" | "shader" }`; frontend: iframe `sandbox="allow-scripts"` (tanpa `allow-same-origin`), melaporkan error lewat `postMessage` dengan pengecekan `event.source`.

- [ ] **Step 1: Tes gagal** — LLM tiruan memperbaiki pada percobaan ke-2 → `{ fixed: true, attempts: 2 }`; tak pernah berhasil → `{ fixed: false, attempts: 3 }`, error terakhir tersimpan.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"sandbox dan autofix"`.

### Task 11: Pre-PR Quality Gate

**Files:**
- Create: `apps/server/src/gate/build.ts`, `apps/server/src/gate/assetIntegrity.ts`
- Test: `apps/server/test/gate.test.ts`

**Interfaces:**
- Produces: `runBuild(workspace): Promise<{ ok: boolean; output: string }>` (`npx tsc --noEmit` lalu `npx vite build`); `checkAssetIntegrity(workspace): { missing: { file: string; path: string }[] }` (memindai referensi `assets/...` di kode terhadap berkas nyata dan `assets.manifest.json`); `runGate(db, projectId, deps): Promise<{ ok: boolean; retries: number }>` — gagal → kirim error ke LLM, maksimal 3 retry.

- [ ] **Step 1: Tes gagal** — fixture workspace dengan referensi `assets/hero.webp` tanpa berkas → `missing` memuat satu entri; fixture build lolos → `ok: true`.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"quality gate"`.

### Task 12: Auto-PR (Bootstrap Mode)

**Files:**
- Create: `apps/server/src/github/pr.ts`, `apps/server/src/github/body.ts`, `apps/server/src/routes/pr.ts`
- Test: `apps/server/test/pr.test.ts`

**Interfaces:**
- Produces: `buildPrBody(input: { summary: string; assets: StoredAsset[]; costUsd: number; costLines: CostLine[] }): string` (tabel aset: nama, provider, ukuran, jumlah poligon bila ada; bagian Cost Receipt); `openBootstrapPr(db, projectId, deps: { git: SimpleGit; octokit: Pick<Octokit, "rest"> }, repo: { owner: string; name: string }): Promise<{ url: string }>` — branch `feat/initial-prototype`, hanya berjalan setelah `runGate` ok dan permintaan eksplisit `POST /api/projects/:id/pr`; token tidak pernah dicetak.

- [ ] **Step 1: Tes gagal** — Octokit/Git tiruan: gate gagal → tidak ada push; sukses → `pulls.create` dipanggil dengan `head: "feat/initial-prototype"`; `buildPrBody` memuat nama tiap aset dan total biaya yang sama dengan `cost_ledger`.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"auto pr bootstrap"`.

### Task 13: Frontend web

**Files:**
- Create: `apps/web/src/main.tsx`, `apps/web/src/api.ts`, `apps/web/src/pages/{Settings,Projects,Pipeline}.tsx`, `apps/web/src/components/{CostGuard,AssetGrid,Viewer3D}.tsx`
- Test: `apps/web/test/pipeline.test.tsx`

**Interfaces:**
- Consumes: seluruh rute API di atas.
- Produces: halaman Pengaturan (status kunci, peran model, tabel harga), daftar proyek, halaman Pipeline dengan tombol Setujui/Tolak per checkpoint, kartu Cost Guard (centang aset, alihkan ke Sculta), grid aset dengan tombol Regenerate, viewer `.glb`, panel Playtest, tombol "Buka PR".

- [ ] **Step 1: Tes gagal** — komponen `CostGuard` menampilkan total berubah saat aset dibatalkan centang; tombol "Buka PR" nonaktif sebelum gate lolos.
- [ ] **Step 2–4:** FAIL → implementasi → PASS.
- [ ] **Step 5: Commit** `"frontend"`.

### Task 14: README dan smoke test ujung-ke-ujung

**Files:**
- Create: `README.md`, `apps/server/test/e2e.smoke.test.ts`

- [ ] **Step 1: Tes** — alur penuh dengan LLM dan provider tiruan: ide → GDD → approve → aset → kode → gate → PR tiruan; semua tahap `approved`, ledger konsisten.
- [ ] **Step 2: Jalankan** `npx vitest run` — Expected: seluruh tes lulus.
- [ ] **Step 3:** Tulis README (menjalankan 9Router, mengisi `.env`, menjalankan server dan web, batasan yang belum terverifikasi).
- [ ] **Step 4: Commit** `"readme dan smoke test"`.

---

## Self-Review

- **Cakupan spesifikasi:** Cost Guard (T6), Style Bible (T8), batch paralel (T8), kode + sandbox + auto-fix (T9–10), quality gate (T11), Auto-PR (T12), Sculta/Tripo/Seedream (T7), dua template (T9), kunci tidak bocor (T2, T3). Fase 2 tidak dimasukkan.
- **Konsistensi tipe:** `AssetSpec`, `AssetProvider`, `StoredAsset`, `Settings`, `LlmRole` dipakai konsisten antar tugas.
- **Catatan:** nama field pasti respons Tripo dan Seedream (OpenRouter) harus diverifikasi terhadap dokumentasi resmi saat Task 7; plan ini tidak mengarangnya.
