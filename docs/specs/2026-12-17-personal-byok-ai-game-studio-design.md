# Personal BYOK AI Game Studio — Dokumen Desain Fase 1 (MVP)

Tanggal: 2026-12-17
Status: **DRAF; empat pertanyaan terbuka sudah dijawab pengguna (lihat bagian 8)**
Cakupan: Fase 1 saja. Fase 2 hanya dicatat sebagai arah.

Catatan sumber: seluruh isi di bawah berasal dari pesan pengguna (spesifikasi produk) dan jawaban klarifikasinya. Fakta tentang 9Router berasal dari README publik 9Router (sumber eksternal). Hal yang diputuskan oleh Claude ditandai **[Keputusan Claude]**.

## 1. Maksud dan alasan

Aplikasi web internal, satu pengguna, yang mengotomatisasi pembuatan game: dari ide singkat, GDD terstruktur, aset 2D/3D, kode game yang dapat dimainkan di sandbox browser, hingga Pull Request ke GitHub. Tujuannya menghemat waktu solo developer dan menekan biaya API lewat checkpoint persetujuan sebelum tiap tahap yang berbiaya.

## 2. Tujuan, bukan-tujuan, anti-tujuan

**Tujuan Fase 1**
- Pipeline 5 tahap dengan checkpoint persetujuan untuk satu target engine (HTML5 + Phaser atau Three.js).
- Pre-Flight Cost Guard sebelum eksekusi Asset Manifest.
- Seedream 5.5 (2D), Sculta (3D geometris, gratis) dan satu provider 3D generatif (Tripo atau Meshy).
- Live Sandbox, auto-fix maksimal 3 kali, Pre-PR Quality Gate, dan Auto-PR Bootstrap Mode.

**Bukan-tujuan Fase 1** (dari roadmap pengguna, ditunda ke Fase 2)
- Provider 3D kedua, 2D-to-3D Bridge, Auto-Normalizer 3D, External Asset Sync (R2/LFS).
- Context-Aware Feature Mode, PR Review → Auto-Fix Loop, Cross-Project Asset Vault, Genre Template Presets.
- Multi-tenant, autentikasi multi-pengguna.

**Anti-tujuan**
- Biaya API terpakai tanpa persetujuan eksplisit pengguna.
- Kunci API atau token tercetak di log, tersimpan di repo, atau terkirim ke frontend.
- Push atau pembuatan repo GitHub tanpa aksi pengguna yang jelas.

## 3. Batasan

- Berjalan lokal (Opsi A di spesifikasi): backend Node.js, SQLite, Git CLI di direktori workspace lokal. GitHub REST API hanya untuk membuat/memperbarui PR.
- **9Router hanya gateway LLM** (jawaban pengguna). Aset dipanggil langsung lewat API masing-masing: Seedream 5.5 lewat OpenRouter, Tripo/Meshy lewat API mereka, Sculta lewat CLI. README 9Router tidak menyebut pembuatan gambar, sehingga ini konsisten.
- Fakta 9Router (README): endpoint kompatibel OpenAI `http://localhost:20128/v1`, `POST /v1/chat/completions`, `GET /v1/models`, Bearer API key dari dashboard, nama model berawalan provider atau nama "combo" fallback, lisensi MIT.
- **Belum terverifikasi:** keberadaan, lisensi, dan antarmuka CLI "Sculta" dan "Sculta-Pipe". Sculta ditaruh di balik antarmuka provider; spike verifikasi dilakukan sebelum integrasi.
- **Belum terverifikasi:** syarat layanan provider bila akun langganan/OAuth dirutekan lewat 9Router. Tanggung jawab pengguna; aplikasi hanya melihat endpoint OpenAI-compatible.
- Harga (misal Seedream ~$0,02/gambar) berasal dari spesifikasi pengguna dan dapat berubah; Cost Guard memakai tabel harga yang dapat diedit, bukan angka tertanam.

## 4. Pendekatan yang dipertimbangkan

| Pendekatan | Keuntungan | Kerugian |
|---|---|---|
| A. Lokal: Node/TS + SQLite + Git CLI (dipilih) | Build check sebelum push, Sculta jalan native, workspace bisa dibuka di IDE, kunci tetap lokal | Perlu Node dan Git terpasang di mesin |
| B. Cloud stateless via GitHub Git Data API | Ringan, dari mana saja | Validasi build bergantung GitHub Actions setelah PR; Sculta CLI tidak bisa native |
| C. Backend Rust | Selaras dengan Sculta, binary kecil | Iterasi lebih lambat; ekosistem Vite/GitHub/LLM lebih tipis |

Pilihan: **A**, sesuai rekomendasi spesifikasi pengguna dan tidak ditentang oleh pengguna.

## 5. Keputusan arsitektur

Keputusan pengguna: Opsi A, SQLite, 9Router sebagai gateway LLM, aset lewat API masing-masing, GitHub fine-grained PAT.

**[Keputusan Claude]** (dapat dikoreksi):
- Bahasa/stack: TypeScript end-to-end; backend Fastify; frontend React + Vite; monorepo npm workspaces (`apps/server`, `apps/web`, `packages/shared`).
- SQLite lewat `better-sqlite3`; migrasi sederhana berurutan.
- Kunci API dan PAT disimpan di `.env`; SQLite menyimpan konfigurasi non-rahasia (peran model, harga, preferensi). Frontend tidak pernah menerima nilai kunci, hanya status "terkonfigurasi/tidak".
- Antarmuka `LLMProvider`: base URL, API key, dan nama model per peran (`architect`, `bulk`) dapat dikonfigurasi. Default base URL 9Router; OpenRouter sebagai alternatif.
- Antarmuka `AssetProvider` per jenis: `seedream`, `sculta`, `tripo` (Meshy di Fase 2). Setiap pemanggilan mengembalikan hasil yang diunduh dan disimpan ke disk lokal (URL Tripo/Meshy dapat kedaluwarsa, OpenRouter dapat berupa base64).
- Tripo dipilih sebagai provider 3D Fase 1 karena spesifikasi menyebutnya lebih dulu; pengguna boleh memilih Meshy.
- Tahap sebagai state machine di SQLite: `concept → gdd → style_bible → assets → code → playtest → pr`, tiap checkpoint berstatus `pending | approved | rejected`.
- Sandbox: iframe dengan atribut `sandbox`, build hasil disajikan dari origin terpisah; konsol ditangkap lewat `postMessage` untuk auto-fix.
- Quality gate: `tsc --noEmit` dan `vite build` di workspace proyek; cek integritas path aset dari kode terhadap `assets.manifest.json` dan berkas di disk; maksimal 2–3 kali retry ke LLM.
- Auto-PR: Git CLI untuk branch `feat/initial-prototype`, commit, dan push; GitHub REST untuk membuka PR (tabel aset, cost receipt). Dijalankan hanya setelah klik pengguna.
- Aset 2D diubah ke WebP; metadata produksi (prompt, seed, referensi) disimpan di `assets.manifest.json` di repo game.

## 6. Pipeline Fase 1 dan checkpoint

1. **Concept → GDD:** LLM peran `architect` menghasilkan JSON (core loop, kontrol, scene, Asset Manifest). *Checkpoint: pengguna menyunting dan menyetujui.*
2. **Style Bible:** 1–3 gambar Seedream sebagai jangkar gaya. *Checkpoint: persetujuan gambar.*
3. **Asset generation:** Cost Guard menampilkan estimasi (jumlah gambar, kredit 3D, token LLM); pengguna mencentang aset dan dapat mengalihkan aset 3D ke Sculta. *Checkpoint: persetujuan biaya.* Eksekusi paralel dengan batas konkurensi; tombol Regenerate per aset.
4. **Code generation:** LLM menulis kode dengan path aset yang valid; hasil jalan di sandbox.
5. **Playtest, auto-fix, PR:** auto-fix maksimal 3 kali, quality gate, lalu PR. *Checkpoint: klik "Buka PR".*

## 7. Ditunda / diserahkan ke pelaksana

- Pemilihan model konkret per peran (nama model/combo 9Router) diisi pengguna di pengaturan.
- Detail UI (tata letak halaman) diputuskan saat implementasi; tidak ada mockup disetujui.
- Pilihan Phaser vs Three.js sebagai starter pertama: **[Keputusan Claude]** mulai dari Phaser (2D) karena jalur Seedream sudah mencukupi; Three.js menyusul begitu jalur 3D siap.

## 8. Jawaban pengguna atas pertanyaan terbuka (2026-12-17)

1. Provider 3D Fase 1: **Tripo**.
2. Starter: **Phaser (2D) dan Three.js (3D) keduanya**. Perubahan dari usulan: kedua template starter masuk Fase 1.
3. Sculta: https://github.com/wrong-nebula/sculta. Diverifikasi dari README (sumber eksternal): Rust, GPL-3.0-or-later, CLI `sculta eval --strict --out part.glb script.sculta`, jalur tanpa instalasi `npx -y sculta-3d eval ...`, keluaran `.glb`/`.obj`/`.stl`, WASM tersedia. Argumen `bevel` dan `shell` belum terdokumentasi di README; prompt LLM harus memakai keluaran `sculta spec` (belum diperiksa).
4. Repositori tujuan PR: **arsyrangga/game-workflow** (publik, lisensi MIT, saat dicek hanya berisi LICENSE di `main`). Catatan: aplikasi studio ini sendiri akan dikerjakan di repositori tersebut; akses push dari sesi ini masih menunggu akun GitHub ditautkan.

**Dampak pada desain:** `packages/templates` berisi dua starter (Phaser dan Three.js); `SculptaProvider` memanggil `sculta` native bila ada, atau `npx -y sculta-3d` sebagai cadangan.
