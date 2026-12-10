# Rumah Tahfiz Management System — Rencana Fase 1

Status dokumen: Fase 1 (analisis & perencanaan). Belum ada kode aplikasi; yang sudah ada hanya skema database dan migration.

## 1. Keputusan arsitektur (ringkas)

| Aspek | Keputusan | Alasan |
|---|---|---|
| Hosting | Cloudflare Pages + Pages Functions | Satu deploy untuk statis + API, murah, cocok untuk developer individu |
| Database | Cloudflare D1 (SQLite) | Sesuai permintaan; relasional, FK, index, trigger tersedia |
| Frontend | Vanilla JS (ES modules) + router hash + CSS modular tanpa build step | Ringan untuk koneksi terbatas, tidak butuh toolchain, mudah dipelihara |
| Grafik | Helper SVG kecil buatan sendiri (keputusan final di Fase 6) | Chart.js tidak bisa diunduh di lingkungan ini dan menambah ukuran bundle |
| Auth | Session di tabel `sessions`, cookie HttpOnly + Secure + SameSite=Lax; hanya hash token disimpan | Bisa dicabut kapan saja, tidak ada JWT yang sulit dibatalkan |
| Password | PBKDF2-SHA256 via WebCrypto, salt acak per user, format `pbkdf2$iter$salt$hash` | Argon2/bcrypt tidak tersedia native di Workers. Workers membatasi iterasi (sekitar 100.000, **perlu diverifikasi saat deploy**), lebih rendah dari rekomendasi OWASP. Dikompensasi rate limiting, penguncian akun, dan kebijakan password panjang |
| CSRF | SameSite cookie + pengecekan header `Origin` + header kustom pada request mutasi | Cukup untuk aplikasi satu-origin |
| Export | PDF: tampilan cetak (print stylesheet) → simpan sebagai PDF; Excel: ditentukan di Fase 6 (kandidat: penulis XLSX minimal atau CSV) | Hindari dependensi besar |
| Foto santri | Cloudflare R2 (kolom `photo_key`), opsional | D1 tidak cocok untuk blob |

Struktur repo yang direncanakan:

```
/migrations        migration untuk wrangler (hanya file maju, urut)
/db/rollback       skrip rollback (di luar /migrations agar tidak ikut dijalankan wrangler)
/functions/api     handler API (Pages Functions)
/functions/_lib    auth, otorisasi, validasi, repository, util
/public            frontend statis (index.html, js/, css/)
/scripts           test migration, test API, bootstrap admin
/tests             unit + integrasi
```

Strategi pengujian di lingkungan tanpa jaringan: handler ditulis terhadap antarmuka mirip D1 (`prepare/bind/all/first/run/batch`) dan diuji lokal dengan adapter di atas `node:sqlite`, sehingga SQL, constraint, dan trigger diuji pada SQLite sungguhan. Yang **tidak** bisa diuji lokal: perilaku runtime Workers, batas iterasi PBKDF2, dan deploy Cloudflare; item ini akan ditandai NOT TESTED sampai ada akses wrangler.

## 2. Role dan hak akses

Role: `super_admin`, `admin`, `teacher`, `guardian` (guardian disiapkan di skema; UI-nya tahap berikutnya).

| Sumber daya | super_admin | admin | teacher | guardian |
|---|---|---|---|---|
| Akun pengguna & pengaturan | CRUD | — | profil sendiri | profil sendiri |
| Santri | CRUD semua | CRUD semua | baca santri di halaqah miliknya | baca anak sendiri |
| Pengajar, halaqah, jadwal | CRUD | CRUD | baca miliknya | — |
| Presensi | semua | semua + koreksi | isi/koreksi untuk halaqah miliknya | baca anak sendiri |
| Ziyadah/Murajaah/Tasmi' | semua | semua | isi untuk santri binaannya | baca anak sendiri |
| Target hafalan | semua | semua | atur untuk santri binaannya | baca anak sendiri |
| Laporan & export | semua | semua | hanya santri binaannya | laporan anak sendiri |
| Audit log | baca | baca | — | — |

Aturan otorisasi data (wajib di setiap endpoint, bukan hanya di UI):
1. Cek sesi valid dan akun aktif.
2. Cek permission untuk aksi.
3. Cek kepemilikan baris: teacher hanya boleh menyentuh `student_id` yang punya penempatan aktif di halaqah dengan `teacher_id` miliknya; guardian hanya `students.guardian_id` miliknya. ID dari klien tidak pernah dipercaya.
4. Resource di luar hak akses dijawab 404 (bukan 403) agar keberadaan ID tidak bocor.

## 3. Alur pengguna utama

**Presensi (ustaz):** Beranda menampilkan "Jadwal hari ini" → ketuk jadwal → daftar santri halaqah (semua berstatus *belum diisi*) → tombol "Hadir Semua" lalu ubah pengecualian satu per satu (Hadir/Izin/Sakit/Alpa/Terlambat) → Simpan. Server membuat/menemukan `attendance_sessions` (halaqah + tanggal + jadwal), lalu upsert `attendance_records` dalam satu batch. Koreksi: ubah status + wajib isi alasan; perubahan dicatat di `audit_logs` (siapa, kapan, nilai lama/baru).

**Setoran ziyadah:** pilih santri → surah → ayat awal/akhir (divalidasi terhadap jumlah ayat surah) → nilai → catatan → simpan.

**Orang tua (tahap berikutnya):** login → pilih anak → presensi, progres, target, catatan.

## 4. Navigasi

Desktop (sidebar): Dashboard · Santri · Presensi · Hafalan (Ziyadah/Murajaah/Tasmi') · Target · Halaqah · Jadwal · Laporan · Pengguna & Pengaturan (admin).
Mobile (bottom nav, 5 item): Beranda · Presensi · Hafalan · Santri · Lainnya (Laporan, Halaqah, Jadwal, Pengaturan).
Menu disaring menurut role.

## 5. Desain database (ringkas)

Rinci ada di `migrations/0001_init.sql`. Prinsip yang diterapkan:

- Tanggal `YYYY-MM-DD`, waktu `ISO-8601 UTC` (TEXT); tampilan memakai zona Asia/Jakarta di klien. Kolom tanggal kunci diberi CHECK `date(x) = x`.
- Soft delete (`deleted_at`) pada users, teachers, guardians, students, halaqah_groups, dan catatan hafalan. Unique index bersifat parsial (`WHERE deleted_at IS NULL`) agar NIS/username bisa dipakai ulang setelah penghapusan.
- Tidak ada duplikasi data: "ustaz pembimbing" santri **diturunkan** dari penempatan halaqah aktif, bukan disalin ke tabel santri.
- Satu santri hanya satu penempatan aktif: unique index parsial pada `student_group_assignments(student_id) WHERE end_date IS NULL`. Pindah halaqah = tutup penempatan lama + buka yang baru, riwayat terjaga.
- Anti-duplikasi presensi: unique `(group_id, session_date, COALESCE(schedule_id,0))` pada sesi dan unique `(session_id, student_id)` pada record. "Belum diisi" = belum ada baris record.
- Rentang ayat: CHECK `ayah_count = ayah_end - ayah_start + 1` plus trigger yang menolak `ayah_end` melebihi jumlah ayat surah.
- Penilaian dapat dikonfigurasi: `app_settings.grading_scale` (`0-100` atau `1-5`). Setiap catatan menyimpan `score_scale` yang dipakai saat input, dengan CHECK rentang sesuai skala, sehingga data lama tidak rancu bila skala diganti.
- Data referensi: 114 surah (nomor, nama, jumlah ayat; total harus 6.236) dan 30 batas juz (surah:ayat awal) untuk menghitung "juz yang dihafal".

## 6. Perhitungan progres hafalan (tanpa hitung ganda)

- Hanya setoran ziyadah dengan `result = 'lanjut'` (diterima) dan belum dihapus yang dihitung. `'ulang'` berarti perlu mengulang dan tidak dihitung.
- Per santri per surah, rentang ayat setoran **digabung (interval union)**; jumlah ayat terhafal = jumlah ayat unik. Setoran ulang pada ayat yang sama tidak menambah total.
- Surah selesai = ayat unik terhafal sama dengan jumlah ayat surah.
- Juz terhafal = semua ayat dalam batas juz tercakup; juz sebagian dihitung pecahan untuk progress bar.
- Capaian terhadap target periodik (harian/mingguan/bulanan) dihitung dari ayat **baru** yang pertama kali tercakup dalam periode itu (bukan jumlah mentah setoran).
- Logika ini ditulis sebagai fungsi murni (`mergeIntervals`, `coverage`) dengan unit test, dihitung saat permintaan; tidak ada tabel cache agar tidak ada masalah sinkronisasi.

## 7. Keamanan

Hash password; validasi server (skema per endpoint); query selalu berparameter (anti SQL injection); output di-escape di klien (tidak memakai `innerHTML` untuk data pengguna) plus header CSP ketat; rate limit login di `rate_limits` per IP dan per username, penguncian sementara setelah gagal berulang; sesi kedaluwarsa dan dapat dicabut; audit log untuk login, perubahan data santri, koreksi presensi, perubahan hak akses; header keamanan (HSTS, X-Content-Type-Options, frame-ancestors 'none').
Backup: D1 Time Travel untuk pemulihan titik waktu + ekspor berkala (`wrangler d1 export`) ke R2; prosedur pemulihan ditulis dan diuji di Fase 7 bila akses wrangler tersedia.
Super admin pertama dibuat lewat skrip bootstrap satu kali dengan secret dari environment, bukan lewat data contoh di migration.

## 8. Risiko teknis

| # | Risiko | Dampak | Mitigasi |
|---|---|---|---|
| 1 | Batas iterasi PBKDF2 di Workers lebih rendah dari rekomendasi | Hash lebih lemah terhadap brute force offline | Rate limit + lockout + password minimal 10 karakter; opsi scrypt WASM kemudian |
| 2 | Tidak ada wrangler/jaringan di lingkungan ini | Tidak bisa menjalankan runtime Workers atau deploy | Adapter D1 di atas node:sqlite untuk test; deploy dan uji runtime ditandai NOT TESTED |
| 3 | Batas D1 (ukuran query/batch, tanpa transaksi interaktif) | Presensi massal bisa gagal parsial | Gunakan `db.batch()` (atomik) untuk simpan presensi |
| 4 | Hitung ganda hafalan | Progres tidak akurat | Interval union + unit test dengan kasus tumpang tindih |
| 5 | Kebocoran data antar pengajar via manipulasi ID | Pelanggaran privasi anak | Cek kepemilikan di semua repository, test otorisasi khusus |
| 6 | Perubahan skala nilai di tengah penggunaan | Nilai lama tak sebanding | `score_scale` per catatan; laporan menormalkan ke persen |
| 7 | Export Excel/PDF tanpa library | Fitur laporan lebih sederhana | Putuskan di Fase 6; cetak-ke-PDF dan CSV/XLSX minimal |
| 8 | Impor data santri massal | Data kotor/duplikat | Validasi baris per baris, pratinjau, laporan error sebelum commit |

## 9. Asumsi (mohon dikoreksi bila keliru)

1. Satu instalasi = satu Rumah Tahfiz (belum multi-tenant). Skema dapat diberi `tenant_id` nanti bila benar-benar akan dijual sebagai SaaS.
2. Nama surah memakai transliterasi Latin Indonesia; nama Arab belum disertakan.
3. Hari dalam jadwal memakai angka ISO: 1 = Senin … 7 = Ahad.
4. Satu halaqah dipegang satu pengajar utama; jadwal boleh menunjuk pengajar pengganti.
5. Zona waktu operasional: Asia/Jakarta.

## 10. Kriteria selesai Fase 1

- [x] Analisis lingkungan
- [x] Dokumen ini
- [x] Migration `0001_init.sql` + `0002_seed_reference.sql` dan rollback (`db/rollback/`)
- [x] Migration lolos tes otomatis: `node --no-warnings scripts/test-migrations.mjs` (81 PASS, 0 FAIL)

Catatan temuan saat pengujian: `CHECK (date(x) = x)` meloloskan tanggal tidak valid karena hasilnya NULL; sudah diganti `date(x) IS x` dan diberi uji regresi.

---

## Status Fase 2 — Foundation (selesai)

Dibangun: setup proyek, autentikasi sesi, role & permission, scope data, API (auth, pengguna, dashboard), layout responsif, login, dashboard, manajemen pengguna, halaman akun.

Hasil uji (lihat README untuk cara menjalankan):
- `npm test`: 53 PASS (kripto, auth, otorisasi, manajemen pengguna, dashboard, statis frontend)
- `npm run test:migrations`: 81 PASS
- `npm run test:e2e` (Chromium): 35 PASS, stabil 3x berturut-turut

Bug yang ditemukan dan diperbaiki selama Fase 2:
1. CSP memblokir atribut `style` inline (grafik distribusi kehadiran rusak) → `style` kini hanya objek via CSSOM, gaya statis di kelas CSS; ada uji statis.
2. `replaceChildren()` tidak meratakan array (opsi filter halaqah tampil "[object HTMLOptionElement]") → helper `mount()`; ada uji statis.

Deviasi dari rencana: halaman portal orang tua tidak dibuat (belum ada backend); wali yang login hanya melihat halaman Akun dengan keterangan. Dashboard Fase 2 memuat kartu statistik dan distribusi kehadiran; grafik 7 hari, grafik hafalan bulanan, dan daftar "perlu perhatian" menunggu data presensi/hafalan (Fase 4-6).


## Status Fase 3 (Data Master) — selesai diuji

- Backend: pengajar, halaqah (kapasitas atomik via `_guard`), santri (CRUD, nonaktif aman, impor/ekspor CSV), jadwal (deteksi bentrok). Scope ustaz: ID di luar cakupan -> 404.
- Tes: `npm test` 98 lulus; `npm run test:migrations` 83 lulus; e2e Chromium Fase 2 (35) dan Fase 3 (44, `npm run test:e2e:master`) lulus.
- Belum dikerjakan / sengaja ditunda: unggah foto santri (R2), riwayat absensi & hafalan di profil (Fase 4-5), runtime Cloudflare asli (D1/Pages) belum diuji; pengujian memakai adaptor D1 di atas node:sqlite.


## Status Fase 4 (Absensi) — selesai diuji

- Backend `/api/attendance`: lembar (GET/PUT `sheet`), daftar sesi, riwayat santri. Sesi = halaqah + tanggal + (jadwal | sesi umum); UNIQUE di DB mencegah duplikat; hari berjadwal wajib memilih sesi. Daftar anggota dihitung dari riwayat penempatan pada tanggal tsb.
- Entri pertama = tulis biasa; mengubah catatan tersimpan = KOREKSI (wajib alasan, audit sebelum/sesudah). Tidak ada endpoint hapus. Tanggal depan ditolak. Ustaz pengganti hanya lewat jadwal yang ia ampu.
- Persentase hadir = (hadir + terlambat) / seluruh catatan, sama dengan dashboard.
- Tes: `npm test` 111 lulus; e2e `npm run test:e2e:attendance` 30 lulus; e2e Fase 2 (35) dan Fase 3 (44) tetap lulus.
- Belum: ekspor/laporan absensi (Fase 6), tampilan orang tua/wali, batas waktu susulan untuk ustaz (saat ini tanpa batas, setiap koreksi tetap beralasan dan diaudit), runtime Cloudflare asli.


## Status Fase 5 (Hafalan & Target) — selesai diuji

- Backend: `/api/memorization/:kind` (ziyadah, murajaah, tasmi; CRUD), `/api/targets`, `/api/progress/students/:id`, `/api/reference/quran`, `/api/settings` (Super Admin).
- Rentang selalu surah + ayat; ayat akhir divalidasi terhadap jumlah ayat surah (server + trigger DB). Duplikat persis ditolak 409.
- Skala nilai (0-100 / 1-5) dari pengaturan Super Admin; setiap catatan menyimpan skalanya sendiri, sehingga mengganti skala tidak mengubah arti nilai lama.
- Koreksi dan hapus catatan wajib alasan, teraudit (sebelum/sesudah); hapus bersifat lunak.
- Capaian tanpa hitung ganda: hanya ziyadah berhasil (result 'lanjut'); tiap ayat dipetakan ke tanggal PERTAMA dihafal. Murajaah, tasmi', ziyadah "ulang", dan catatan terhapus tidak menambah capaian. Periode: harian (hari itu), mingguan (Senin-Ahad), bulanan (bulan kalender), total (sampai tanggal acuan). Juz = proporsi ayat tiap juz (juz 1 = 148 ayat).
- Target: satu per santri per periode per rentang tanggal (tumpang tindih -> 409).
- Tes: `npm test` 130 lulus; migrasi 83; e2e Fase 5 (`npm run test:e2e:memorization`) 43 lulus; e2e Fase 2 (35), 3 (44), 4 (30) tetap lulus.
- Belum: target per halaqah (skema hanya per santri), pemakaian `passing_score_pct` dan `attendance_alert_pct` pada tampilan/laporan (Fase 6), grafik progres, runtime Cloudflare asli.

## Status Fase 6 (Laporan & Ekspor) — selesai diuji

Yang dibangun:
- API `/api/reports/attendance`, `/api/reports/memorization`, `/api/reports/students/:id` (format json, xlsx, pdf). Ekspor membutuhkan `reports:export`, dicatat di audit (`report.export`), rentang maksimal 366 hari dan tidak melewati hari ini.
- Generator berkas tanpa pustaka: `functions/_lib/xlsx.js`, `functions/_lib/pdf.js`, `functions/_lib/report-files.js`.
- Halaman `/reports` (tab Kehadiran, Hafalan, Rapor santri), grafik SVG `public/js/chart.js`, tombol "Unduh rapor" di profil santri, cetak lewat CSS `@media print`.

Hasil uji:
- PASS: `tests/reports.test.mjs` (8 tes: angka, scope/IDOR, validasi tanggal dan format, ekspor audit, struktur PDF/XLSX, formula tidak dieksekusi).
- PASS: `npm run test:e2e:reports` (24 cek di Chromium: admin desktop, ustaz mobile, wali, IDOR, cetak, unduh).
- PASS: verifikasi independen. openpyxl membaca XLSX dengan nilai yang benar; pypdf dan pdftotext membaca PDF; PNG rapor diperiksa visual.
- PASS: regresi e2e-browser 35, e2e-attendance 30, e2e-memorization 43, e2e-master 44 (menu admin diperbarui ke 10 item).
- NOT TESTED: Cloudflare runtime nyata (D1 dan Pages), browser selain Chromium, dan ekspor berat (mendekati 500 santri).
- Catatan: `passing_score_pct` belum dipakai di laporan. Ambang kehadiran `attendance_alert_pct` sudah dipakai.

## Status Fase 7 (Pengujian menyeluruh, keamanan, deployment) — sebagian diuji

PASS:
- Unit dan API `npm test`: 148 tes (termasuk `tests/security.test.mjs` 8 tes adversarial dan `tests/backup.test.mjs` 2 tes).
- Migrasi dan rollback: 83 cek.
- E2E Chromium: browser 35 (stabil setelah perbaikan race), master 44, attendance 30, memorization 43, reports 24.
- Audit keamanan statis: semua rute kecuali login memakai autentikasi; izin per rute; semua interpolasi SQL berasal dari daftar tetap atau scope yang dibangun kode; CSP, X-Frame-Options, Referrer-Policy, HSTS, dan Permissions-Policy aktif lewat `public/_headers`; cookie HttpOnly, SameSite=Lax; CSRF lewat X-Requested-With; kunci lockout setelah 5 kali gagal login.
- Backup dan pemulihan lokal: ekspor 21 tabel, verifikasi checksum, pemulihan end-to-end.

NOT TESTED:
- Deploy ke Cloudflare (Pages, D1 remote, wrangler). CLI tidak dapat dijangkau dari lingkungan ini. `database_id` di wrangler.toml masih placeholder dan harus diisi.
- Runtime Workers nyata (batas CPU, PBKDF2 pada iterasi produksi).
- Time Travel dan ekspor D1 remote.
- Browser selain Chromium.
- Beban dan performa pada data besar.
- Pemeriksaan TLS dan domain produksi.

Catatan kebersihan: uji CLI backup sempat membuat berkas kosong `/tmp/x` (folder) dan kemungkinan `/nonexistent.db`. Keduanya bukan bagian aplikasi dan perlu dihapus manual.

## Status Pembatasan Role (`Role.md`) — Tahap 2 Backend RBAC

Yang dikerjakan (permission di semua endpoint + validasi data layer + API testing):
- Admin (`admin`) dapat mengelola akun operasional: rute `/api/users` memakai izin granular `users:read`/`users:write`. Admin TIDAK boleh melihat/menyentuh akun `super_admin` (404) dan tidak dapat membuat/mengangkat peran `super_admin` (403). `users:manage` tetap khusus super_admin.
- Ustaz (`teacher`) dapat melihat data pengajarnya sendiri: izin `teachers:read` + scope `teachers.user_id` (pengajar lain -> 404).
- Portal wali (`guardian`) read-only: `/api/portal/dashboard`, `/api/portal/children`, `/api/portal/children/:id`, `.../attendance`, `.../memorization`, `.../ummi` dengan izin `portal:*:read`. Scope di `functions/_lib/portal-scope.js` (guardians.user_id = users.id); anak di luar hak wali -> 404. Tidak ada endpoint tulis.
- Data layer: cabang `guardian` di `scope.js` (`getStudentScope`/`getAttendanceScope`) diperbaiki memakai relasi `guardians.user_id` (sebelumnya keliru membandingkan `user.id` dengan `guardians.id`).
- API testing: `tests/rbac-matrix.test.mjs` (matriks izin per endpoint, 401 anonim, sampel 403 lintas-role) dan `tests/portal.test.mjs` (positif/negatif/IDOR portal). Test lama yang terdampak diperbarui.

Hasil verifikasi: `npm test` 188 PASS; `npm run test:migrations` 83 PASS.

Belum (Tahap 3, frontend): halaman portal wali, menu "Pengguna" untuk admin (kini masih digerbangi `users:manage` di `public/js/pages.js:15`), dan penyesuaian navigasi per-role.

