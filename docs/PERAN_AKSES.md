# Peran & Akses (RBAC) — Rumah Tahfiz

Dokumen ini menjelaskan model pembatasan peran pada sistem: siapa boleh melihat/melakukan apa,
di lapisan mana aturannya ditegakkan, cara mengujinya, dan kaitannya dengan deploy.

## 1. Peran

| Peran (`role`) | Label UI | Ruang lingkup |
| --- | --- | --- |
| `super_admin` | Super Admin | Seluruh sistem (akun & pengaturan, audit, master data, laporan) |
| `admin` | Admin Rumah Tahfiz | Operasional institusi; tanpa kelola akun/pengaturan sistem |
| `teacher` | Ustaz/Ustazah | Halaqah & santri yang dibina; input presensi, hafalan, mengaji |
| `guardian` | Orang Tua/Wali | Hanya baca data anak sendiri lewat Portal Wali |

Hierarki (untuk dokumentasi): `super_admin → admin → teacher → guardian`.
**Catatan penting:** hierarki TIDAK memberi izin otomatis ke peran bawahan (`getInheritedPermissions` mengembalikan izin peran itu sendiri saja — tanpa eskalasi). Izin selalu eksplisit per peran.

## 2. Sumber kebenaran izin

- `functions/_lib/permissions.js` → `ALL_PERMISSIONS`, `ROLE_PERMISSIONS`, `can(role, perm)`.
- Klien mengambil izin dari server via `GET /api/auth/me` dan menyimpannya di `public/js/store.js`
  (`state.permissions`, helper `can(perm)`), sehingga tidak ada duplikasi aturan di frontend.

## 3. Penegakan berlapis (server)

Urutan pada `functions/_lib/app.js` untuk setiap request `/api/*`:

1. **CSRF** (`x-requested-with` + Origin).
2. **Autentikasi** sesi cookie (`authenticate`) + **validasi peran** (`validateRole`).
3. **Password wajib ganti** (kecuali endpoint yang diizinkan).
4. **Izin per endpoint**: setiap rute ber-`auth` wajib punya `perm` (kecuali allowlist:
   `/api/auth/me`, `/api/auth/change-password`, `/api/reference/quran`). Dicek dengan `can()`.
5. **Ruang lingkup data** (ownership) di lapisan query:
   - `scope.js` (`getGroupScope`) — ustaz hanya halaqah miliknya; ID di luar scope → 404.
   - `student-scope.js` — siswa hanya milik halaqah ustaz.
   - `portal-scope.js` (`guardianIdFor`, `loadPortalStudent`) — wali hanya anak miliknya; ID anak lain → 404.

Tes `tests/rbac-matrix.test.mjs` memastikan setiap endpoint ber-`auth` punya `perm` dan tanpa login = 401.

### Allowlist & kepengecualian yang disengaja
- Portal wali punya izin `portal:*:read` khusus (tidak diberikan ke staf). Endpoint `/api/portal/*` → staf 403.
- Endpoint tulis portal tidak ada (mutasi dijawab 405).

## 4. Frontend (Tahap 3)

- **Navigasi berbasis izin**: `public/js/pages.js` mendaftarkan tiap halaman dengan `perm`;
  `public/js/nav.js` (`visibleNav`) menyaring menu; `public/js/app.js` menolak rute tanpa izin dan
  `defaultPath` memilih halaman awal sesuai izin.
- **Conditional rendering**: tiap halaman memakai `can('...:write')` (mis. `students:write`,
  `groups:write`, `reports:export`) untuk menampilkan/menyembunyikan tombol aksi. Wali hanya punya
  `portal:view` → mendarat di Portal Wali.
- **Portal Wali**: halaman `public/js/pages/portal.js` (baca-saja) memuat `/api/portal/dashboard`
  (hanya anak milik wali yang login) dan menampilkan **satu anak pada satu waktu** dengan pemilih
  anak (chips) bila wali punya lebih dari satu anak; rincian per anak (profil+jadwal, presensi,
  hafalan, mengaji) dimuat sesuai izin `portal:*:read`.

## 5. Pengujian

```bash
npm test                  # unit + integrasi API + pemeriksaan statis frontend + RBAC matriks + portal
npm run test:migrations   # skema, constraint, rollback (termasuk rollback views 0005)
```

Cakupan khusus peran:
- `tests/rbac-matrix.test.mjs` — setiap endpoint ber-`auth` punya izin; 401 tanpa login; sampel penolakan lintas role.
- `tests/portal.test.mjs` — portal wali positif/negatif/batas (IDOR).
- `tests/portal-ui.test.mjs` — pendaftaran halaman/menu portal, navigasi per peran, sifat baca-saja.
- `tests/users.test.mjs`, `tests/teachers-groups.test.mjs`, `tests/students.test.mjs`, dll — matriks izin per modul.
- `tests/static.test.mjs` — semua impor & ikon valid, tanpa `innerHTML`/`eval`/`style` inline, CPS ketat.

Uji browser (opsional, butuh Playwright): `npm run test:e2e`.

## 6. Data referensi migrasi

- `migrations/0005_security_views.sql` membuat views baca (`user_view`, `teacher_view`, `guardian_view`)
  sebagai lapisan pembatas data bila diperlukan; rollback di `db/rollback/0005_security_views.down.sql`.
- SQLite/D1 tidak memiliki *stored procedures*; operasi sensitif ditempatkan pada handler JS +
  constraint/trigger database, bukan prosedur tersimpan.

## 7. Deploy (ringkas)

Ikuti langkah di `README.md` (bagian "Deploy ke Cloudflare"): buat D1, `wrangler d1 migrations apply`,
bootstrap super admin, lalu `wrangler pages deploy public`. Pastikan akses hanya lewat HTTPS.
Status: alur deploy TIDAK diuji di lingkungan pengembangan ini (wrangler tidak dijangkau).
