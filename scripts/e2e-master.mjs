// E2E Fase 3 (data master) di Chromium sungguhan: alur lewat formulir dan halaman nyata, bukan memanggil API langsung.
// Jalankan: node --no-warnings scripts/e2e-master.mjs [direktori-screenshot]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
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
const run = (sql, ...p) => dev.db.prepare(sql).bind(...p).run();
const addUser = async (username, role, name) =>
  (await run(`INSERT INTO users (role_id, username, password_hash, full_name) VALUES ((SELECT id FROM roles WHERE code=?),?,?,?)`, role, username, hash, name)).meta.last_row_id;

await addUser('admin', 'admin', 'Admin Uji');
await addUser('ustaz1', 'teacher', 'Akun Ustaz Ali');
const u2 = await addUser('ustaz2', 'teacher', 'Akun Ustaz Budi');
let t2, gOther, sOther;
async function seedOther() {
// Data milik ustaz lain (untuk uji IDOR lewat URL): dibuat langsung di DB
t2 = (await run("INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz Budi')", u2)).meta.last_row_id;
gOther = (await run("INSERT INTO halaqah_groups (name, teacher_id, capacity) VALUES ('Halaqah Milik Budi', ?, 10)", t2)).meta.last_row_id;
const gd = (await run("INSERT INTO guardians (full_name) VALUES ('Wali Lain')")).meta.last_row_id;
sOther = (await run("INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('X-1', 'Santri Milik Budi', 'L', ?)", gd)).meta.last_row_id;
await run("INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?, ?, '2026-01-01')", sOther, gOther);

}

const browser = await chromium.launch();
const consoleErrors = [];
const serverErrors = [];
async function newPage(viewport, label, opts = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...opts });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 500) serverErrors.push(`[${label}] ${r.status()} ${r.url()}`); });
  return page;
}
const shot = async (page, name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.png`, fullPage: true }); };
async function login(page, user) {
  await page.goto(base);
  await page.fill('input[name=username]', user);
  await page.fill('input[name=password]', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector((page.viewportSize().width < 900 ? '.bottomnav a' : '.sidebar nav a'));
}
const goto = async (page, label) => { await page.click(`.sidebar nav >> text=${label}`); await page.waitForSelector('#view h1'); };
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const fill = (page, name, v) => page.fill(`dialog [name=${name}]`, v);
const submitDialog = (page) => page.click('dialog button[type=submit]');
const toastGone = async (page) => { await page.waitForSelector('dialog', { state: 'detached' }); };
const dialogErrors = (page) => page.locator('dialog .field-error:not(:empty), dialog .form-error:not(:empty)').allInnerTexts();

try {
  const d = await newPage({ width: 1280, height: 800 }, 'desktop');
  await login(d, 'admin');
  const navs = await d.locator('.sidebar nav a').allInnerTexts();
  check('Menu admin lengkap (11 menu, termasuk Mengaji/Ummi)', navs.join('|') === 'Dashboard|Absensi|Hafalan|Mengaji (Ummi)|Santri|Halaqah|Target|Laporan|Jadwal|Pengajar|Akun', navs.join('|'));

  // ---------- Pengajar ----------
  await goto(d, 'Pengajar');
  await d.waitForSelector('.empty');
  check('Pengajar: empty state informatif saat belum ada data', (await d.locator('.empty').innerText()).includes('Belum ada pengajar'));
  await d.click('text=Tambah pengajar');
  await d.waitForSelector('dialog[open]');
  await submitDialog(d);
  await d.waitForFunction(() => document.querySelector('dialog .field-error:not(:empty)'));
  check('Pengajar: validasi server menampilkan pesan di field nama', (await dialogErrors(d)).some((t) => t.includes('Wajib')));
  await fill(d, 'full_name', 'Ustaz Ali');
  await fill(d, 'phone', '0812-1111-2222');
  await d.selectOption('dialog select[name=user_id]', { label: 'Akun Ustaz Ali (ustaz1)' });
  await submitDialog(d);
  await toastGone(d);
  await d.waitForSelector('tbody tr');
  check('Pengajar: baris baru tampil dengan akun login tertaut', (await d.locator('tbody tr').first().innerText()).includes('ustaz1'));
  await shot(d, '10-teachers-desktop');

  // ---------- Halaqah ----------
  await goto(d, 'Halaqah');
  await d.waitForSelector('tbody tr, .empty');
  await d.click('text=Tambah halaqah');
  await d.waitForSelector('dialog[open]');
  await fill(d, 'name', 'Halaqah Fajar');
  await d.selectOption('dialog select[name=teacher_id]', { index: 1 });
  await fill(d, 'capacity', '2');
  await submitDialog(d);
  await toastGone(d);
  await d.waitForSelector('tbody tr');
  check('Halaqah: dibuat dan tampil dengan kapasitas 0/2', (await d.locator('tbody tr').first().innerText()).includes('0/2'));
  await d.click('text=Tambah halaqah');
  await fill(d, 'name', 'halaqah fajar');
  await d.selectOption('dialog select[name=teacher_id]', { index: 1 });
  await submitDialog(d);
  await d.waitForFunction(() => document.querySelector('dialog .field-error:not(:empty)'));
  check('Halaqah: nama ganda (beda huruf) ditolak dengan pesan di field', (await dialogErrors(d)).some((t) => t.includes('sudah dipakai')));
  await d.click('dialog >> text=Batal');
  await d.waitForSelector('dialog', { state: 'detached' });

  // ---------- Santri: tambah, validasi, kapasitas ----------
  await goto(d, 'Santri');
  await d.waitForSelector('.empty');
  check('Santri: empty state mengarahkan tambah/impor', (await d.locator('.empty').innerText()).includes('Tambahkan santri pertama'));
  const addStudent = async (nis, name, { group = true, guardian = `Wali ${name}`, phone = '081200001111' } = {}) => {
    await d.click('text=Tambah santri >> nth=0');
    await d.waitForSelector('dialog[open]');
    await fill(d, 'nis', nis); await fill(d, 'full_name', name); await fill(d, 'guardian_name', guardian); await fill(d, 'guardian_phone', phone);
    if (group) await d.selectOption('dialog select[name=group_id]', { index: 1 });
    await submitDialog(d);
  };
  await d.click('text=Tambah santri >> nth=0');
  await d.waitForSelector('dialog[open]');
  await submitDialog(d);
  await d.waitForFunction(() => document.querySelectorAll('dialog .field-error:not(:empty)').length >= 2);
  check('Santri: field wajib kosong menampilkan beberapa pesan validasi', (await dialogErrors(d)).length >= 2);
  await d.click('dialog >> text=Batal');
  await d.waitForSelector('dialog', { state: 'detached' });

  await addStudent('S-001', 'Muhammad Fatih');
  await toastGone(d);
  await d.waitForSelector('tbody tr');
  check('Santri: tambah berhasil, baris menampilkan halaqah dan wali', /Halaqah Fajar/.test(await d.locator('tbody tr').first().innerText()) && /Wali Muhammad Fatih/.test(await d.locator('tbody tr').first().innerText()));
  await addStudent('s-001', 'Duplikat');
  await d.waitForFunction(() => document.querySelector('dialog .field-error:not(:empty)'));
  check('Santri: NIS ganda ditolak dengan pesan di field NIS', (await d.locator('dialog .field >> text=sudah dipakai').count()) >= 1);
  await d.click('dialog >> text=Batal');
  await d.waitForSelector('dialog', { state: 'detached' });
  await addStudent('S-002', 'Aisyah Zahra');
  await toastGone(d);
  await addStudent('S-003', 'Penuh Dulu');
  await d.waitForFunction(() => document.querySelector('dialog .field-error:not(:empty), dialog .form-error:not(:empty)'));
  check('Santri: halaqah penuh (2/2) ditolak dan dialog tetap terbuka', (await dialogErrors(d)).some((t) => /penuh/i.test(t)));
  await d.selectOption('dialog select[name=group_id]', { index: 0 });
  await submitDialog(d);
  await toastGone(d);
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);
  check('Santri: tanpa halaqah berhasil disimpan (3 santri)', true);

  // ---------- Cari & filter ----------
  await d.fill('input[type=search]', 'aisyah');
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  check('Santri: pencarian nama menyaring', (await d.locator('tbody tr').first().innerText()).includes('Aisyah'));
  await d.fill('input[type=search]', '');
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);
  await d.selectOption('select[aria-label="Filter halaqah"]', 'none');
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  check('Santri: filter "Tanpa halaqah" menampilkan 1 santri', (await d.locator('tbody tr').first().innerText()).includes('Penuh Dulu'));
  await d.selectOption('select[aria-label="Filter halaqah"]', '');
  await d.fill('input[type=search]', 'tidak-ada-orang');
  await d.waitForSelector('.empty');
  check('Santri: pencarian tanpa hasil menampilkan empty state', (await d.locator('.empty h3').innerText()) === 'Tidak ada santri');
  await d.fill('input[type=search]', '');
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);
  await shot(d, '11-students-desktop');

  // ---------- Profil + ubah status ----------
  await d.click('tbody tr >> text=Muhammad Fatih');
  await d.waitForSelector('text=Biodata');
  const profile = await d.locator('#view').innerText();
  check('Profil: menampilkan wali, halaqah, ustaz, dan riwayat penempatan', /Wali Muhammad Fatih/.test(profile) && /Halaqah Fajar/.test(profile) && /Ustaz Ali/.test(profile) && /Riwayat penempatan/.test(profile));
  await shot(d, '12-student-profile-desktop');
  await d.click('text=Ubah status');
  await d.waitForSelector('dialog[open]');
  await d.selectOption('dialog select[name=status]', 'graduated');
  await submitDialog(d);
  await d.waitForSelector('dialog', { state: 'detached' });
  await d.waitForSelector('.badge-info');
  check('Profil: status Lulus, halaqah dikosongkan otomatis', (await d.locator('#view').innerText()).includes('Belum ditempatkan di halaqah'));

  // ---------- Impor CSV ----------
  await goto(d, 'Santri');
  await d.waitForSelector('tbody tr');
  await d.click('text=Impor CSV');
  await d.waitForSelector('dialog[open]');
  const badCsv = 'nis,nama_lengkap,jenis_kelamin,nama_wali,tanggal_lahir,halaqah\nI-1,Impor Satu,L,Bapak Impor,05/03/2015,Halaqah Fajar\nS-002,Dobel NIS,P,Ibu X,,\nI-3,Impor Tiga,P,Ibu Y,2099-01-01,Halaqah Gaib\n';
  await d.setInputFiles('dialog input[type=file]', { name: 'santri.csv', mimeType: 'text/csv', buffer: Buffer.from(badCsv) });
  await d.waitForSelector('dialog .issue-table');
  check('Impor: kesalahan dilaporkan per baris & kolom, tombol impor nonaktif', (await d.locator('dialog .issue-table tbody tr').count()) >= 3 && await d.locator('dialog button.btn-primary:has-text("Impor")').isDisabled());
  await shot(d, '13-import-errors');
  const goodCsv = 'nis;nama_lengkap;jenis_kelamin;nama_wali;tanggal_lahir;halaqah\nI-1;Impor Satu;laki-laki;Bapak Impor;05/03/2015;Halaqah Fajar\nI-2;Impor Dua;Perempuan;Bapak Impor;;\n';
  await d.setInputFiles('dialog input[type=file]', { name: 'santri.csv', mimeType: 'text/csv', buffer: Buffer.from(goodCsv) });
  await d.waitForSelector('dialog button:has-text("Impor 2 santri"):not([disabled])');
  check('Impor: berkas titik-koma & tanggal DD/MM/YYYY valid, tombol aktif', true);
  await d.click('dialog button:has-text("Impor 2 santri")');
  await d.waitForSelector('dialog', { state: 'detached' });
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 5);
  check('Impor: 2 santri masuk (total 5) dan masuk halaqah Fajar', (await d.locator('tbody tr', { hasText: 'Impor Satu' }).innerText()).includes('Halaqah Fajar'));

  // ---------- Ekspor ----------
  const [dl] = await Promise.all([d.waitForEvent('download'), d.click('text=Ekspor CSV')]);
  const csv = readFileSync(await dl.path(), 'utf8');
  check('Ekspor: unduhan CSV berisi header & 5 santri', dl.suggestedFilename().startsWith('santri-') && csv.split('\r\n').filter(Boolean).length === 6 && csv.includes('Impor Satu'), dl.suggestedFilename());

  // ---------- Detail halaqah ----------
  await goto(d, 'Halaqah');
  await d.waitForSelector('tbody tr');
  await d.click('tbody tr >> text=Halaqah Fajar');
  await d.waitForSelector('text=Anggota'); await d.waitForSelector('[aria-busy="true"]', { state: 'detached' });
  await d.waitForFunction(() => document.querySelector('#view')?.innerText.includes('2/2'));
  check('Detail halaqah: menampilkan 2/2 anggota (Aisyah & Impor Satu)', (await d.locator('#view').innerText()).includes('2/2'));
  await d.click('text=Tambah santri');
  await d.waitForSelector('dialog .pick-list li');
  check('Tambah anggota: tombol dinonaktifkan karena halaqah penuh', await d.locator('dialog .pick-list button').first().isDisabled());
  await d.click('dialog >> text=Tutup');
  await d.waitForSelector('dialog', { state: 'detached' });
  await d.locator('tbody tr', { hasText: 'Aisyah' }).locator('text=Keluarkan').click();
  await d.click('dialog button.btn-danger');
  await d.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  check('Detail halaqah: keluarkan anggota lewat dialog konfirmasi', (await d.locator('#view').innerText()).includes('1/2'));

  // ---------- Jadwal ----------
  await goto(d, 'Jadwal');
  await d.waitForSelector('.empty');
  await d.click('text=Tambah jadwal');
  await d.waitForSelector('dialog[open]');
  await d.selectOption('dialog select[name=group_id]', { index: 1 });
  await d.selectOption('dialog select[name=day_of_week]', '1');
  await fill(d, 'start_time', '16:00'); await fill(d, 'end_time', '15:00');
  await submitDialog(d);
  await d.waitForFunction(() => document.querySelector('dialog .field-error:not(:empty)'));
  check('Jadwal: jam selesai sebelum mulai ditolak dengan pesan', (await dialogErrors(d)).some((t) => t.includes('setelah jam mulai')));
  await fill(d, 'end_time', '17:30'); await fill(d, 'subject', 'Ziyadah');
  await submitDialog(d);
  await d.waitForSelector('dialog', { state: 'detached' });
  await d.waitForSelector('.sched');
  await d.click('text=Tambah jadwal');
  await d.selectOption('dialog select[name=group_id]', { index: 1 });
  await d.selectOption('dialog select[name=day_of_week]', '1');
  await fill(d, 'start_time', '17:00'); await fill(d, 'end_time', '18:00');
  await submitDialog(d);
  await d.waitForFunction(() => document.querySelector('dialog .form-error:not(:empty), dialog .field-error:not(:empty)'));
  check('Jadwal: jadwal bentrok ditolak dengan penjelasan', (await dialogErrors(d)).some((t) => /sudah memiliki jadwal|Bentrok/i.test(t)));
  await d.click('dialog >> text=Batal');
  await d.waitForSelector('dialog', { state: 'detached' });
  await d.click('.chips >> text=Selasa');
  await d.waitForSelector('.empty');
  check('Jadwal: filter hari tanpa jadwal menampilkan empty state', true);
  await d.click('.chips >> text=Semua');
  await d.waitForSelector('.sched');
  await shot(d, '14-schedules-desktop');

  // ---------- Ustaz: hanya data sendiri ----------
  await seedOther();
  const t = await newPage({ width: 1280, height: 800 }, 'teacher');
  await login(t, 'ustaz1');
  check('Ustaz: menu tanpa Pengajar/Pengguna', !(await t.locator('.sidebar nav a').allInnerTexts()).some((x) => ['Pengajar', 'Pengguna'].includes(x)));
  await goto(t, 'Santri');
  await t.waitForSelector('tbody tr');
  const names = await t.locator('tbody tr').allInnerTexts();
  check('Ustaz: daftar santri hanya halaqah sendiri (1 santri, bukan milik Budi)', names.length === 1 && names[0].includes('Impor Satu') && !names.join('').includes('Milik Budi'));
  check('Ustaz: tidak ada tombol Tambah/Impor/Ubah', (await t.locator('text=Tambah santri').count()) === 0 && (await t.locator('text=Impor CSV').count()) === 0 && (await t.locator('tbody >> text=Ubah').count()) === 0);
  await t.goto(`${base}/#/students/${sOther}`);
  await t.waitForSelector('.empty.is-error');
  check('Ustaz: membuka profil santri orang lain lewat URL -> tidak ditemukan', (await t.locator('.empty').innerText()).includes('tidak ditemukan'));
  await t.goto(`${base}/#/groups/${gOther}`);
  await t.waitForSelector('.empty.is-error');
  check('Ustaz: membuka halaqah orang lain lewat URL -> tidak ditemukan', true);
  await t.goto(`${base}/#/teachers`);
  await t.waitForSelector('.stat-grid, .skeleton');
  check('Ustaz: #/teachers dialihkan ke halaman yang diizinkan', (await t.evaluate(() => location.hash)) === '#/dashboard');
  await t.goto(`${base}/#/students/abc`);
  await t.waitForSelector('.stat-grid, .skeleton');
  check('Rute dengan parameter tidak valid dialihkan', (await t.evaluate(() => location.hash)) === '#/dashboard');
  await goto(t, 'Jadwal');
  await t.waitForSelector('.sched');
  check('Ustaz: jadwal tampil tanpa tombol ubah/hapus', (await t.locator('.sched >> text=Hapus').count()) === 0);

  // ---------- Mobile ----------
  const m = await newPage({ width: 390, height: 844 }, 'mobile');
  await login(m, 'admin');
  await m.waitForSelector('.bottomnav a');
  const bottom = await m.locator('.bottomnav a, .bottomnav button').allInnerTexts();
  check('Mobile: bottom nav = 4 menu utama + Menu', bottom.join('|') === 'Dashboard|Absensi|Hafalan|Santri|Menu', bottom.join('|'));
  await m.click('.bottomnav >> text=Santri');
  await m.waitForSelector('tbody tr');
  check('Mobile: tabel santri tampil sebagai kartu (header tabel tersembunyi)', !(await m.locator('thead').first().isVisible()));
  check('Mobile: tanpa scroll horizontal di daftar santri', !(await overflowX(m)));
  await shot(m, '15-students-mobile');
  await m.click('.bottomnav >> text=Menu');
  await m.waitForSelector('dialog[open] .menu-list a');
  const menuLinks = await m.locator('dialog .menu-list a').allInnerTexts();
  check('Mobile: menu memuat semua halaman dan tombol Keluar', menuLinks.includes('Pengajar') && menuLinks.includes('Akun') && (await m.locator('dialog >> text=Keluar').count()) === 1, menuLinks.join('|'));
  await shot(m, '16-menu-mobile');
  await m.click('dialog .menu-list >> text=Pengajar');
  await m.waitForSelector('h1:has-text("Pengajar")');
  check('Mobile: memilih menu menutup dialog dan membuka halaman', (await m.locator('dialog[open]').count()) === 0);
  await m.goto(`${base}/#/students/${sOther}`);
  await m.waitForSelector('text=Biodata');
  check('Mobile: profil santri tanpa scroll horizontal', !(await overflowX(m)));
  await shot(m, '17-profile-mobile');
  await m.goto(`${base}/#/schedules`);
  await m.waitForSelector('.sched');
  check('Mobile: jadwal tanpa scroll horizontal', !(await overflowX(m)));

  check('Tidak ada error console / pelanggaran CSP selama seluruh skenario', consoleErrors.filter((x) => !/Failed to load resource: the server responded with a status of (401|404|409|422)\b/.test(x)).length === 0, consoleErrors.join(' || '));
  check('Tidak ada respons 5xx dari API', serverErrors.length === 0, serverErrors.join(' || '));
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
