# Personal BYOK AI Game Studio

Aplikasi web lokal (satu pengguna) yang mengubah ide game menjadi GDD, aset 2D/3D, kode game yang dapat dimainkan di sandbox browser, lalu Pull Request ke GitHub. Setiap tahap memiliki checkpoint persetujuan agar biaya API tidak terpakai tanpa konfirmasi.

Dokumen desain: [`docs/specs`](docs/specs/2026-12-17-personal-byok-ai-game-studio-design.md) · Rencana implementasi: [`docs/plans`](docs/plans/2026-12-17-game-studio-phase1-plan.md)

## Prasyarat

- Node.js 22+ dan Git.
- [9Router](https://github.com/decolua/9router) sebagai gateway LLM lokal (`npm install -g 9router && 9router`, dashboard di `http://localhost:20128`). 9Router hanya untuk LLM; aset dipanggil lewat API masing-masing.
- Kunci API: OpenRouter (Seedream 5.5), Tripo, dan GitHub fine-grained PAT (Contents + Pull requests: Read and write) dibatasi ke repositori tujuan.
- Opsional: [Sculta](https://github.com/wrong-nebula/sculta) (3D geometris gratis). Jika tidak terpasang native, set `SCULTA_CMD="npx -y sculta-3d"`.

## Menjalankan

```bash
npm install
cp .env.example .env     # isi kunci Anda; .env tidak pernah di-commit
npm run dev:server       # API di http://127.0.0.1:8787
npm run dev -w apps/web  # UI di http://localhost:5173 (proxy ke server)
```

Lalu buka **Pengaturan**: isi nama model/combo 9Router untuk peran *architect* dan *bulk*, serta harga per aset untuk Cost Guard (harga Tripo wajib diisi; tanpa itu estimasi ditolak, bukan dianggap 0).

## Pipeline

1. **Ide → GDD JSON + Asset Manifest** (dapat disunting sebelum disetujui).
2. **Style Bible**: 1–3 gambar Seedream sebagai jangkar gaya (otomatis menjadi reference image pada aset 2D berikutnya).
3. **Aset paralel** setelah *Cost Guard*: centang/batal aset, alihkan 3D organik dari Tripo ke Sculta, lalu setujui biaya. Regenerate per aset tersedia.
4. **Kode game** (Phaser atau Three.js di atas template Vite) dengan path aset yang valid.
5. **Playtest** di iframe sandbox + auto-fix (maksimal 3 percobaan), **quality gate** (`npm run typecheck`, `npm run build`, cek integritas aset; retry LLM maksimal 3 kali), lalu **PR** ke branch `feat/initial-prototype` hanya setelah Anda menekan "Buka PR".

Aset game disimpan di `public/assets/` pada workspace (agar ikut ke `dist` saat `vite build`), dan metadata produksi di `assets.manifest.json`.

## Keamanan

- Kunci dan token hanya dibaca dari `.env`; API hanya mengembalikan status terkonfigurasi/tidak, tidak pernah nilainya.
- Token GitHub dikirim ke `git` lewat variabel lingkungan sementara (tidak ditulis ke `.git/config`) dan dihapus dari pesan error.
- Game dari LLM berjalan di `<iframe sandbox="allow-scripts">` tanpa `allow-same-origin`; pesan error hanya diterima dari jendela iframe itu.
- Path berkas dari keluaran LLM divalidasi sebelum menulis ke disk; seluruh keluaran ditolak bila ada satu path berbahaya. LLM tidak boleh menulis `.github/`, `.gitignore`, `.gitattributes`, `.gitmodules`, `assets.manifest.json`, atau `public/assets/`.
- `npm install`/`typecheck`/`build` pada game hasil LLM berjalan dengan environment minimal (tanpa kunci API/token server). Kode tetap berjalan di mesin Anda: tinjau PR sebelum menjalankan `npm install` di luar studio, terutama bila `package.json` berubah.
- API menolak Host selain localhost/127.0.0.1 (tambahkan lewat `ALLOWED_HOSTS`) dan permintaan mutasi lintas-origin. Branch PR bernama `feat/initial-prototype-<8 huruf id proyek>` dan di-push dengan force (hanya milik proyek itu) agar retry setelah PR gagal dapat berhasil.
- Tahap yang tertinggal `running` saat server mati ditandai `failed` ketika server dijalankan lagi; permintaan ke LLM dibatasi `LLM_TIMEOUT_MS` (default 180000).

## Batasan dan hal yang belum terverifikasi

- Transparansi PNG (RGBA) native Seedream 5.5 belum terdokumentasi di sumber yang diperiksa; prompt meminta latar transparan dan alfa dipertahankan bila ada.
- Tripo: hanya *text-to-model* (API v3). *Image-to-model* dan 2D-to-3D Bridge menunggu Fase 2.
- Sculta: argumen `bevel`/`shell` tidak terdokumentasi di README-nya; prompt memuat keluaran `sculta spec`.
- Estimasi Cost Guard mencakup aset saja; biaya token LLM belum diestimasi. Harga input gambar referensi Seedream (~$0,008/gambar menurut halaman modelnya) belum dihitung terpisah.
- Frontend baru diuji lewat tes komponen, typecheck, dan `vite build`; belum diuji manual di peramban.
- Server belum menyajikan `apps/web/dist`; jalankan dua proses seperti di atas.
- Belum ada: Playable Preview Link (Pages), thumbnail pada tabel aset PR, Context-Aware Feature Mode, PR Review → Auto-Fix Loop, Asset Vault, Genre Presets, Auto-Normalizer 3D, External Asset Sync (Fase 2).

## Pengujian

```bash
npm test        # vitest: server dan web
npx tsc -p apps/server --noEmit && npx tsc -p apps/web --noEmit
```
