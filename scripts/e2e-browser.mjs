// Uji end-to-end di Chromium sungguhan terhadap dev server (SQLite in-memory). Jalankan: node --no-warnings scripts/e2e-browser.mjs
// Butuh Playwright terpasang (require('playwright')). Screenshot disimpan ke direktori di argv[2] (opsional).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { createDevServer } from './dev-server.mjs';
import { hashPassword } from '../functions/_lib/crypto.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const shotDir = process.argv[2];
if (shotDir) mkdirSync(shotDir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); };

const dev = await createDevServer({ dbPath: ':memory:', port: 0 });
const base = `http://127.0.0.1:${dev.port}`;
const PW = 'Sandi-Uji-Panjang-1';
const hash = await hashPassword(PW);
const addUser = async (username, role, name, must = 0) =>
  (await dev.db.prepare(`INSERT INTO users (role_id, username, password_hash, full_name, must_change_password) VALUES ((SELECT id FROM roles WHERE code=?),?,?,?,?)`).bind(role, username, hash, name, must).run()).meta.last_row_id;

const superId = await addUser('super', 'super_admin', 'Super Admin Uji');
const adminId = await addUser('admin', 'admin', 'Admin Uji');
const teacherUid = await addUser('ustaz', 'teacher', 'Ustaz Uji');
await addUser('wali', 'guardian', 'Wali Uji');
await addUser('baru', 'admin', 'Pegawai Baru', 1);
// data minimal agar dashboard punya angka nyata
const tid = (await dev.db.prepare("INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz Uji')").bind(teacherUid).run()).meta.last_row_id;
const gid = (await dev.db.prepare("INSERT INTO guardians (full_name) VALUES ('Wali')").run()).meta.last_row_id;
const grp = (await dev.db.prepare("INSERT INTO halaqah_groups (name, teacher_id) VALUES ('Halaqah Al-Fatih', ?)").bind(tid).run()).meta.last_row_id;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
const sess = (await dev.db.prepare('INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, ?)').bind(grp, today).run()).meta.last_row_id;
const statuses = ['hadir', 'hadir', 'terlambat', 'sakit', 'alpa'];
for (let i = 0; i < statuses.length; i++) {
  const sid = (await dev.db.prepare(`INSERT INTO students (nis, full_name, gender, guardian_id) VALUES (?, ?, 'L', ?)`).bind(`N${i}`, `Santri ${i}`, gid).run()).meta.last_row_id;
  await dev.db.prepare("INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?, ?, '2026-01-01')").bind(sid, grp).run();
  await dev.db.prepare('INSERT INTO attendance_records (session_id, student_id, status) VALUES (?, ?, ?)').bind(sess, sid, statuses[i]).run();
}

const browser = await chromium.launch();
const consoleErrors = [];
const failedRequests = [];

async function newPage(viewport, label) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 500) failedRequests.push(`[${label}] ${r.status()} ${r.url()}`); });
  return page;
}
const shot = async (page, name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.png`, fullPage: true }); };
async function login(page, user, pass = PW) {
  await page.goto(base);
  await page.fill('input[name=username]', user);
  await page.fill('input[name=password]', pass);
  await page.click('button[type=submit]');
}
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

try {
  // --- Login: validasi klien dan kegagalan ---
  const d = await newPage({ width: 1280, height: 800 }, 'desktop');
  await d.goto(base);
  await d.waitForSelector('input[name=username]');
  check('Halaman login tampil untuk pengguna anonim', await d.locator('h1', { hasText: 'Masuk' }).count() === 1);
  await shot(d, '01-login-desktop');
  await d.click('button[type=submit]');
  check('Validasi klien: username kosong menampilkan pesan', (await d.locator('.field-error').first().textContent()).includes('wajib'));
  await login(d, 'admin', 'password-salah-sekali');
  await d.waitForSelector('.form-error:not(:empty)');
  check('Login salah menampilkan pesan generik dan tetap di halaman login', (await d.locator('.form-error').textContent()) === 'Username atau password salah');

  // --- Admin: dashboard + angka dari DB ---
  await login(d, 'admin', PW);
  await d.waitForSelector('.stat-grid .stat');
  await d.waitForFunction(() => !document.querySelector('[aria-busy=true]'));
  const text = await d.locator('#view').innerText();
  check('Dashboard admin menampilkan angka santri aktif = 5', /Santri aktif\s*\n?\s*5/.test(text));
  check('Persentase kehadiran = 60% (3 hadir/terlambat dari 5)', /60%/.test(text));
  check('Menu admin: tanpa Pengguna (khusus Super Admin)', !(await d.locator('.sidebar nav a').allInnerTexts()).includes('Pengguna') && (await d.locator('.sidebar nav a').allInnerTexts()).includes('Santri'));
  await shot(d, '02-dashboard-admin-desktop');

  // filter halaqah memanggil API dan mengubah tampilan
  await d.selectOption('select[aria-label="Kelompok halaqah"]', { label: 'Halaqah Al-Fatih' });
  await d.waitForFunction(() => document.querySelector('#dash-sub')?.textContent.includes('Rabu') || true);
  await d.waitForSelector('.stat-grid .stat');
  check('Filter halaqah bekerja (halaqah = 1)', /Kelompok halaqah\s*\n?\s*1/.test(await d.locator('#view').innerText()));
  // tanggal tanpa data
  await d.fill('input[type=date]', '2026-01-05');
  await d.waitForSelector('.empty');
  check('Tanggal tanpa presensi menampilkan empty state', (await d.locator('.empty').innerText()).includes('Belum ada presensi'));

  // akses terlarang lewat URL
  await d.goto(`${base}/#/users`);
  await d.waitForSelector('.stat-grid, .skeleton');
  check('Admin yang membuka #/users dialihkan ke dashboard', (await d.evaluate(() => location.hash)) === '#/dashboard');

  // logout
  await d.click('.sidebar >> text=Keluar');
  await d.waitForSelector('input[name=username]');
  check('Logout kembali ke halaman login', true);
  const meAfter = await d.evaluate(async () => (await fetch('/api/auth/me', { headers: { 'X-Requested-With': 'rt-app' } })).status);
  check('Setelah logout sesi server tidak valid (401)', meAfter === 401);

  // --- Super admin: kelola pengguna ---
  await login(d, 'super', PW);
  await d.waitForSelector('.sidebar nav a');
  await d.click('.sidebar nav >> text=Pengguna');
  await d.waitForSelector('table tbody tr');
  check('Daftar pengguna memuat 5 akun dari DB', (await d.locator('tbody tr').count()) === 5);
  await shot(d, '03-users-desktop');

  await d.fill('input[type=search]', 'ustaz');
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  check('Pencarian "ustaz" menyaring ke 1 baris', (await d.locator('tbody tr').count()) === 1);
  await d.fill('input[type=search]', 'tidak-ada-orang-ini');
  await d.waitForSelector('.empty');
  check('Pencarian tanpa hasil menampilkan empty state', (await d.locator('.empty h3').innerText()) === 'Tidak ada pengguna');
  await d.fill('input[type=search]', '');
  await d.waitForSelector('table tbody tr');

  // tambah pengguna: validasi server tampil di bawah field
  await d.click('text=Tambah pengguna');
  await d.waitForSelector('dialog[open]');
  await d.fill('dialog input[name=username]', 'ustazah.fatimah');
  await d.fill('dialog input[name=full_name]', '<b>Ustazah</b> Fatimah');
  await d.selectOption('dialog select[name=role]', 'teacher');
  await d.fill('dialog input[name=password]', 'pendek');
  await d.click('dialog button[type=submit]');
  await d.waitForFunction(() => [...document.querySelectorAll('dialog .field-error')].some((e) => e.textContent));
  check('Password lemah ditolak server dan pesan tampil di field', (await d.locator('dialog .field-error', { hasText: 'minimal 10' }).count()) === 1);
  await d.fill('dialog input[name=password]', 'sandi-sementara-panjang');
  await d.click('dialog button[type=submit]');
  await d.waitForSelector('dialog', { state: 'detached' });
  await d.waitForSelector('.toast-success');
  check('Pengguna baru berhasil dibuat (toast sukses)', true);
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 6);
  check('Tabel menampilkan 6 pengguna setelah tambah', true);
  check('XSS: nama berisi tag HTML ditampilkan sebagai teks, bukan elemen', (await d.locator('tbody b').count()) === 0 && (await d.locator('tbody').innerText()).includes('<b>Ustazah</b> Fatimah'));

  // nonaktifkan dengan dialog konfirmasi
  const row = d.locator('tbody tr', { hasText: 'ustazah.fatimah' });
  await row.locator('text=Nonaktifkan').click();
  await d.waitForSelector('dialog[open]');
  await d.click('dialog >> text=Batal');
  await d.waitForSelector('dialog', { state: 'detached' });
  check('Batal pada dialog konfirmasi tidak mengubah status', (await row.innerText()).includes('Aktif') && !(await row.innerText()).includes('Nonaktif\n'));
  await row.locator('text=Nonaktifkan').click();
  await d.click('dialog >> button.btn-danger');
  await d.waitForFunction(() => [...document.querySelectorAll('tbody tr')].some((r) => r.innerText.includes('ustazah.fatimah') && r.innerText.includes('Nonaktif')));
  check('Konfirmasi menonaktifkan akun', true);

  // akun sendiri tidak punya tombol berbahaya
  await d.waitForSelector('[aria-busy="true"]', { state: 'detached' });
  const selfRow = d.locator('tbody tr', { hasText: 'Super Admin Uji' });
  await selfRow.locator('button', { hasText: 'Ubah' }).waitFor();
  // tunggu sampai baris render final (tabel bisa dirender ulang setelah aksi sebelumnya)
  await d.waitForFunction(() => {
    const r = [...document.querySelectorAll('tbody tr')].find((x) => x.innerText.includes('Super Admin Uji'));
    return !!r && [...r.querySelectorAll('button')].map((b) => b.textContent.trim()).join('|') === 'Ubah';
  });
  check('Baris akun sendiri tidak menampilkan Reset/Nonaktifkan', (await selfRow.locator('button').allInnerTexts()).join('|') === 'Ubah');

  // --- Wajib ganti password ---
  const m = await newPage({ width: 390, height: 844 }, 'mobile-must');
  await login(m, 'baru', PW);
  await m.waitForSelector('text=Ganti password');
  check('Akun must_change_password dialihkan ke halaman Akun', (await m.evaluate(() => location.hash)) === '#/account');
  check('Menu hanya berisi Akun untuk akun yang wajib ganti password', (await m.locator('.bottomnav a').allInnerTexts()).join('|') === 'Akun');
  await m.goto(`${base}/#/dashboard`);
  await m.waitForSelector('text=Ganti password');
  check('Tidak bisa melewati halaman ganti password lewat URL', (await m.evaluate(() => location.hash)) === '#/account');
  await m.fill('input[name=current_password]', PW);
  await m.fill('input[name=new_password]', 'kalimat-sandi-yang-panjang');
  await m.fill('input[name=confirm]', 'berbeda-sekali-banget');
  await m.click('button[type=submit]');
  check('Konfirmasi password tidak sama ditolak di klien', (await m.locator('.field-error', { hasText: 'tidak sama' }).count()) === 1);
  await m.fill('input[name=confirm]', 'kalimat-sandi-yang-panjang');
  await m.click('button[type=submit]');
  await m.waitForSelector('.stat-grid');
  check('Setelah ganti password masuk ke dashboard', (await m.evaluate(() => location.hash)) === '#/dashboard');
  await shot(m, '04-dashboard-mobile');
  check('Mobile: bottom navigation tampil, sidebar tersembunyi', (await m.locator('.bottomnav').isVisible()) && !(await m.locator('.sidebar').isVisible()));
  check('Mobile: tidak ada scroll horizontal pada dashboard', !(await overflowX(m)));

  // --- Ustaz: hanya halaqah sendiri; wali: hanya Akun ---
  const t = await newPage({ width: 768, height: 1024 }, 'tablet-teacher');
  await login(t, 'ustaz');
  await t.waitForSelector('.stat-grid .stat');
  await t.waitForFunction(() => !document.querySelector('[aria-busy=true]'));
  const tt = await t.locator('#view').innerText();
  check('Ustaz melihat 5 santri di halaqahnya, tanpa kartu "Ustaz/Ustazah"', /Santri aktif\s*\n?\s*5/.test(tt) && !tt.includes('Ustaz/Ustazah'));
  check('Opsi filter halaqah ustaz = Semua + halaqah miliknya', (await t.locator('select[aria-label="Kelompok halaqah"] option').count()) === 2);
  await shot(t, '05-dashboard-teacher-tablet');

  const w = await newPage({ width: 390, height: 844 }, 'mobile-guardian');
  await login(w, 'wali');
  await w.waitForSelector('text=Portal orang tua');
  check('Wali masuk ke halaman Akun dengan keterangan portal belum tersedia', (await w.evaluate(() => location.hash)) === '#/account');
  await shot(w, '06-account-guardian-mobile');

  // sesi kedaluwarsa di tengah pemakaian
  const e = await newPage({ width: 1280, height: 800 }, 'expired');
  await login(e, 'admin');
  await e.waitForSelector('.stat-grid .stat');
  await dev.db.prepare('DELETE FROM sessions').run();
  await e.fill('input[type=date]', '2026-02-02');
  await e.waitForSelector('input[name=username]');
  check('Sesi dicabut server -> klien kembali ke login dengan toast', (await e.locator('.toast-error', { hasText: 'Sesi Anda telah berakhir' }).count()) >= 1);

  // header keamanan pada halaman statis
  const hdr = await d.evaluate(async () => { const r = await fetch('/'); return { csp: r.headers.get('content-security-policy'), xfo: r.headers.get('x-frame-options') }; });
  check('Halaman disajikan dengan CSP dan X-Frame-Options', hdr.csp?.includes("default-src 'self'") && hdr.xfo === 'DENY');
  check('Tidak ada pelanggaran CSP / error console selama seluruh skenario', consoleErrors.filter((x) => !/Failed to load resource: the server responded with a status of (401|422)\b/.test(x)).length === 0, consoleErrors.join(' || '));
  check('Tidak ada respons 5xx dari API', failedRequests.length === 0, failedRequests.join(' || '));
} catch (err) {
  check('Skenario berjalan tanpa pengecualian', false, err.stack || String(err));
} finally {
  await browser.close();
  await dev.close();
}

let fail = 0;
for (const r of results) { if (!r.ok) fail++; console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${!r.ok && r.detail ? `\n      ${r.detail}` : ''}`); }
console.log(`\nTotal: ${results.length}  PASS: ${results.length - fail}  FAIL: ${fail}`);
process.exit(fail ? 1 : 0);
