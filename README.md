# Glyffa

Studio ikon & aset **local-first** di browser: impor SVG lewat sanitizer
allowlist, linter L001–L015 (termasuk cek kontras light/dark), dukungan tema
light/dark untuk semua koleksi, playground, codegen paket multi-framework,
pipeline gambar, dan generate ikon AI dengan key milikmu sendiri (BYOK).

Tidak ada server Glyffa dan tidak ada akun. Seluruh data — koleksi, ikon,
gambar, paket, rilis, preset, dan API key BYOK — tersimpan di **IndexedDB
browser** tempat aplikasi dibuka.

## Menjalankan

Butuh Node.js ≥ 20.

```bash
npm install
npm run dev      # pengembangan (Vite)
npm test         # tes regresi offline
npm run build    # typecheck + build produksi ke dist/
npm run preview  # pratinjau hasil build
npm run verify:consumers  # fixture package terisolasi, packed/installed di temp
```

`verify:consumers` menghasilkan paket fixture memakai codegen aplikasi, mem-pack
lalu meng-install tarball ke project consumer sementara. Toolchain React/Vue,
Angular/ng-packagr, Svelte, Vite, Playwright/Chromium, dan Iconify dipin di
`scripts/consumer-fixture/`, terpisah dari dependency runtime Glyffa; bila
diperlukan, runner memasangnya di sana. Run ini memeriksa typecheck dan SSR
React/Vue (termasuk gambar raster dan SVG-only), build + SSR Svelte, build +
consumer Angular, output Web Components di browser, static SVG/sprite dengan
render eksternal, rendering Iconify JSON dengan `@iconify/utils`, serta
sentinel tree-shaking React/Vue pada bundle production Vite. Pemeriksaan
menggunakan fixture kecil dan versi framework/toolchain yang dipin, bukan
sertifikasi untuk setiap versi atau konfigurasi paket produksi. Pemeriksaan
browser memakai Google Chrome terpasang di mesin.

Hasil `dist/` adalah situs statis; bisa di-host di mana saja (GitHub Pages,
Netlify, server statis biasa) atau dibuka lewat `npm run preview`.

## Fitur

- **Library & koleksi** — 144 ikon orisinal bawaan dalam 7 koleksi gaya
  (Contoh, Soft Duotone, Bauhaus, Hand-Drawn, Blueprint, Pixel Retro,
  Kawaii Sticker), semua berlisensi MIT dan boleh dihapus. Inspektor ikon
  dengan pratinjau viewBox, transformasi ringan, auto-fix lint, editor kode
  SVG, dan riwayat versi.
- **Pipeline ingest** — sanitizer allowlist → normalisasi → IconNode →
  lint. SVG mentah tidak pernah disimpan sebagai konten aktif dan tidak
  pernah dirender langsung; grup `<g>` bersarang digabung otomatis menjadi
  satu grup dengan transform terkomposisi.
- **Light/dark untuk semua koleksi** — ikon stroke/fill mengikuti
  `currentColor`; ikon multicolor memakai token CSS variable `--icon-c1…cN`
  dengan nilai terang/gelap yang disesuaikan kontrasnya (deteksi lewat
  `prefers-color-scheme`, class `.dark`, atau `[data-theme="dark"]`).
  Lint L015 memperingatkan warna yang berisiko tenggelam di salah satu mode.
- **Packages & rilis** — codegen deterministik untuk React, Vue, Angular
  (pola registry), Svelte, Web Components, static SVG/sprite, dan Iconify,
  lengkap dengan license/lint gate, diff, saran bump semver, changelog,
  dan unduhan ZIP. Token tema ikut ter-generate di semua target.
- **Pipeline gambar** — impor sheet/gambar/ilustrasi via Canvas: analyzer,
  slicing grid + auto-detect, hapus latar, vectorize, varian
  original/web/thumbnail, dan paket images (React/Vue + manifest).
- **AI Studio (BYOK)** — generate SVG, set ikon batch, gambar ulang dari
  referensi, dan analisis vision memakai provider OpenAI-compatible pilihanmu
  (atau provider Mock berlabel jelas untuk uji lokal). Keluaran AI selalu
  masuk sebagai draf berlisensi `unknown` yang harus ditinjau dan diterima
  manual sebelum bisa masuk rilis. Ada preset gaya, task routing +
  capability probe, spend guard harian, audit log, dan uji mandiri 10/10.
- **Backup/restore** — ekspor/impor JSON seluruh data. API key **tidak
  pernah** ikut backup dan tidak pernah dipulihkan dari file.

Desain mengikuti Swiss Minimalist: terang biru kobalt `#1D4ED8`, gelap deep
slate dengan aksen teal, toggle tema manual, font Plus Jakarta Sans / Inter /
JetBrains Mono terbundel lokal (tanpa CDN).

## Batasan jujur: standalone vs versi Space

Glyffa lahir sebagai Space fullstack (server actions + database server).
Versi standalone ini menjalankan logika yang sama persis di browser, dengan
perbedaan berikut:

- **Data hanya di browser ini.** Tidak ada sinkronisasi antarperangkat dan
  tidak ada backup otomatis; gunakan ekspor backup JSON secara berkala.
  Menghapus data situs di browser akan menghapus seluruh library.
- **API key BYOK tersimpan di IndexedDB browser** (bukan di server, tanpa
  enkripsi at-rest). Siapa pun yang bisa membuka profil browser ini bisa
  membacanya. Key tidak ditampilkan utuh di UI dan tidak masuk
  log/audit/backup, tetapi perlakukan browser ini sebagai brankasnya.
- **Panggilan AI langsung dari browser ke provider**, jadi provider harus
  mengizinkan CORS dari origin tempat Glyffa di-host. Sebagian provider
  menolak panggilan browser; untuk itu gunakan provider yang mendukung CORS
  atau proxy milikmu sendiri sebagai base URL.
- **Tidak ada jadwal otomatis.** Di versi Space ada riset tren ikon
  terjadwal 2×/hari yang menambah koleksi; standalone tidak menjalankan
  apa pun di latar belakang.
- **Angular** keluaran codegen tetap berupa source TypeScript pola registry;
  runner consumer membangun salinan paket itu dengan ng-packagr lalu menguji
  hasil build yang di-install di project Angular. Ini memverifikasi toolchain
  fixture Angular 17.3.12, bukan seluruh rentang peer dependency. **Gambar**
  diproses in-browser (Canvas), bukan sharp/vtracer server; AVIF hanya bila
  browser mendukung encode.
- Job berjalan sinkron per permintaan di browser (bukan antrean worker).

## Struktur

```
src/
  App.tsx            Dashboard, Library + inspektor, Koleksi, Playground,
                     Packages, Impor, Pengaturan
  ai-studio.tsx      AI Studio BYOK, provider, backup, audit, uji mandiri
  image-studio.tsx   Pipeline gambar
  image-tools.ts     Helper Canvas (decode/encode)
  api.ts             Klien lokal: validasi Zod + panggil handler
  fields.ts          Atribut input form diturunkan dari skema Zod
  theme.css          Token tema Swiss Minimalist (light/dark)
  core/
    actions.ts       Seluruh logika aplikasi (handler per fitur)
    icon-core.ts     Sanitizer, IconNode, lint, token tema, codegen, ZIP
    image-core.ts    Algoritma piksel pipeline gambar
    ai-core.ts       Preset, capability, spend guard, parser keluaran AI
    local-db.ts      Shim query-builder di atas IndexedDB (local-first)
    seed-data.json   7 koleksi + 144 ikon bawaan (MIT)
```

## Lisensi

Belum ditentukan. Ikon bawaan di `src/core/seed-data.json` berlisensi MIT
(sesuai metadata tiap ikon); untuk kode aplikasi, tunggu keputusan pemilik
repo sebelum memakai/menyebarkan ulang.
