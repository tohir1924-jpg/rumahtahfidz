# Rumah Tahfidz Management System

Aplikasi web manajemen Rumah Tahfidz (santri, presensi, hafalan, target, laporan). Stack: Cloudflare Pages + Pages Functions + D1, frontend Vanilla JS tanpa build step.

Status: modul inti (autentikasi, peran, dashboard, santri, presensi, hafalan, target, mengaji/Ummi, laporan) dan **Portal Wali** (baca-saja) tersedia. Model pembatasan peran: [docs/PERAN_AKSES.md](docs/PERAN_AKSES.md). Rencana dan keputusan arsitektur: [PLAN.md](PLAN.md).

## Menjalankan secara lokal (tanpa wrangler)

Butuh Node >= 22.5.

```bash
npm run dev                      # http://localhost:8788, database di .dev/dev.sqlite
BOOTSTRAP_PASSWORD='kalimat-sandi-panjang' \
  npm run bootstrap:admin -- --username admin --name "Nama Anda" --db .dev/dev.sqlite
```

Dev server memakai router API yang sama dengan produksi di atas SQLite (`node:sqlite`). Ini bukan runtime Cloudflare.

### Akun & data demo (uji coba lokal)

```bash
# Password demo wajib dipilih sendiri (minimal 10 karakter); jangan pakai akun demo di produksi.
DEMO_PASSWORD='pilih-password-lokal-anda' npm run seed:demo
```

| Username | Peran | Cakupan |
| --- | --- | --- |
| `superadmin` | Super Admin | semua menu, termasuk Pengguna & Pengaturan |
| `admin` | Admin | semua modul kecuali Pengguna & Pengaturan |
| `ustaz` | Pengajar | hanya Halaqah Umar (4 santri) |
| `ustazah` | Pengajar | hanya Halaqah Ali (4 santri) |
| `wali` | Wali santri | Portal Wali (baca-saja) — anak yang ditautkan |

Skrip ini idempoten (aman dijalankan berulang; password akun demo selalu disetel ulang), menerapkan migrasi yang belum ada, lalu mengisi 2 halaqah, 8 santri, 4 jadwal, presensi hari ini, setoran Ummi, setoran hafalan ziyadah/murajaah, dan target mingguan. Hapus `.dev/dev.sqlite` bila ingin mulai dari nol.

## Tes

```bash
npm test                  # unit + integrasi API + pemeriksaan statis frontend
npm run test:migrations   # skema, data surah (6.236 ayat), constraint, rollback
npm run test:e2e          # uji browser Chromium (butuh Playwright)
```

## Deploy ke Cloudflare (belum diuji di lingkungan pengembangan ini)

1. `wrangler d1 create rumah_tahfiz_db`, lalu isi `database_id` di `wrangler.toml`.
2. `wrangler d1 migrations apply rumah_tahfiz_db --remote`
3. Buat Super Admin pertama (cetak SQL lalu jalankan; password dari environment):
   ```bash
   BOOTSTRAP_PASSWORD='...' node scripts/bootstrap-admin.mjs --username admin --name "Nama Anda" > bootstrap.sql
   wrangler d1 execute rumah_tahfiz_db --remote --file bootstrap.sql && rm bootstrap.sql
   ```
4. Deploy: `wrangler pages deploy public` (folder `functions/` ikut terdeteksi). Pastikan situs hanya diakses lewat HTTPS.
5. Uji login, ganti password, dan jalankan `scripts/e2e-browser.mjs` terhadap URL produksi bila memungkinkan.

Rollback database: `db/rollback/*.down.sql` (manual, menghapus data; backup dulu dengan `wrangler d1 export`).

## Backup dan pemulihan

- **Produksi (Cloudflare D1):**
  - Ekspor berkala: `wrangler d1 export rumah-tahfiz --remote --output backup-$(date +%F).sql`, lalu simpan ke penyimpanan terpisah (mis. R2) dengan akses terbatas.
  - Pemulihan titik waktu: `wrangler d1 time-travel restore rumah-tahfiz --remote --timestamp=<RFC3339>` (D1 Time Travel).
  - Status: NOT TESTED di lingkungan ini (wrangler tidak dapat dijangkau).
- **Lokal/uji (adaptor node:sqlite):** `node scripts/backup-restore.mjs export <db> <folder>` menghasilkan JSON per tabel plus `manifest.json` (jumlah baris dan SHA-256). `node scripts/backup-restore.mjs restore <folder> <db-tujuan>` memverifikasi checksum sebelum menimpa isi database. Diuji di `tests/backup.test.mjs`.

## Struktur

```
migrations/        skema + data referensi (114 surah, 30 batas juz)
db/rollback/       skrip rollback manual
functions/         API (Pages Functions): _lib/ (auth, permission, scope, validasi, rute)
public/            frontend statis (index.html, css/, js/), _headers (CSP)
scripts/           dev server, adapter D1 lokal, bootstrap admin, uji migration & e2e
tests/             unit + integrasi + statis
docs/              dokumentasi (peran & akses, knowledge base)
```

## Keamanan (ringkas)

Password PBKDF2-SHA256 + salt; sesi di database dengan token ter-hash dan cookie HttpOnly/Secure/SameSite; proteksi CSRF (header + Origin); rate limit dan penguncian akun pada login; validasi server di setiap endpoint; query berparameter; frontend tanpa innerHTML dengan CSP ketat; scope data per role (ustaz hanya halaqah miliknya, ID di luar scope dijawab 404); audit log tanpa data sensitif.
