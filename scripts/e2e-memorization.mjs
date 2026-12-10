// E2E Fase 5 (hafalan, target, pengaturan skala) di Chromium sungguhan. Data awal lewat SQL; semua aksi lewat UI nyata.
// Jalankan: node --no-warnings scripts/e2e-memorization.mjs [direktori-screenshot]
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
const run = (sql, ...p) => dev.db.prepare(sql).bind(...p).run();
const rows = async (sql, ...p) => (await dev.db.prepare(sql).bind(...p).all()).results;
const one = async (sql, ...p) => dev.db.prepare(sql).bind(...p).first();
const addUser = async (username, role, name) =>
  (await run(`INSERT INTO users (role_id, username, password_hash, full_name) VALUES ((SELECT id FROM roles WHERE code=?),?,?,?)`, role, username, hash, name)).meta.last_row_id;
await addUser('admin', 'admin', 'Admin Uji');
await addUser('super', 'super_admin', 'Super Uji');
const u1 = await addUser('ustaz1', 'teacher', 'Akun Ustaz Ali');
const u2 = await addUser('ustaz2', 'teacher', 'Akun Ustaz Budi');
const t1 = (await run("INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz Ali')", u1)).meta.last_row_id;
const t2 = (await run("INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz Budi')", u2)).meta.last_row_id;
const gA = (await run("INSERT INTO halaqah_groups (name, teacher_id, capacity) VALUES ('Halaqah Fajar', ?, 10)", t1)).meta.last_row_id;
const gB = (await run("INSERT INTO halaqah_groups (name, teacher_id, capacity) VALUES ('Halaqah Milik Budi', ?, 10)", t2)).meta.last_row_id;
const gd = (await run("INSERT INTO guardians (full_name) VALUES ('Wali Uji')")).meta.last_row_id;
const mkStudent = async (nis, name, g) => {
  const id = (await run("INSERT INTO students (nis, full_name, gender, guardian_id) VALUES (?,?, 'L', ?)", nis, name, gd)).meta.last_row_id;
  await run("INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?,?, '2026-01-01')", id, g);
  return id;
};
const sAhmad = await mkStudent('A-1', 'Ahmad', gA);
const sBilal = await mkStudent('A-2', 'Bilal', gA);
const sEko = await mkStudent('B-1', 'Eko Milik Budi', gB);
void sBilal;

const browser = await chromium.launch();
const consoleErrors = []; const serverErrors = [];
async function newPage(viewport, label) {
  const ctx = await browser.newContext({ viewport });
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
  await page.waitForSelector(page.viewportSize().width < 900 ? '.bottomnav a' : '.sidebar nav a');
}
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const clearToasts = (p) => p.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const waitToast = (p, re) => p.waitForFunction((src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src).test(t.textContent)), re.source);
const dlg = (p, sel) => p.locator(`dialog ${sel}`);
const closed = (p) => p.waitForSelector('dialog', { state: 'detached' });
const fieldErr = async (p) => (await p.locator('dialog .field-error:not(:empty), dialog .form-error:not(:empty)').allInnerTexts()).join(' | ');
const waitErr = (p) => p.waitForFunction(() => document.querySelector('dialog .field-error:not(:empty), dialog .form-error:not(:empty)'));
const ready = (p) => p.waitForSelector('[aria-busy="true"]', { state: 'detached' });

async function openCatat(p) {
  await p.click('text=Catat hafalan');
  await p.waitForSelector('dialog[open]');
  await p.waitForFunction(() => document.querySelector('dialog [name=student_id]')?.options.length > 1);
}
async function fillZiyadah(p, { student, surah, start, end, score, result }) {
  await dlg(p, '[name=student_id]').selectOption({ label: student });
  await dlg(p, '[name=surah_id]').selectOption(String(surah));
  await dlg(p, '[name=ayah_start]').fill(String(start));
  await dlg(p, '[name=ayah_end]').fill(String(end));
  if (score !== undefined) await dlg(p, '[name=score_overall]').fill(String(score));
  if (result) await dlg(p, '[name=result]').selectOption(result);
}

try {
  const m = await newPage({ width: 390, height: 844 }, 'mobile-ustaz');
  await login(m, 'ustaz1');
  const bottom = await m.locator('.bottomnav a, .bottomnav button').allInnerTexts();
  check('Mobile: Hafalan ada di bottom nav ustaz', bottom.includes('Hafalan'), bottom.join('|'));
  await m.click('.bottomnav >> text=Hafalan');
  await m.waitForSelector('.empty');
  check('Ziyadah: empty state saat belum ada catatan', (await m.locator('.empty h3').innerText()).includes('Belum ada catatan Ziyadah'));
  const gOpts = await m.locator('select[aria-label="Filter halaqah"] option').allInnerTexts();
  check('Ustaz hanya melihat halaqah miliknya di filter', gOpts.join('|') === 'Semua halaqah|Halaqah Fajar', gOpts.join('|'));

  // ---- Ziyadah: validasi surah/ayat lalu simpan ----
  await openCatat(m);
  check('Halaqah tunggal terpilih otomatis, santri halaqah termuat (2 santri)', (await dlg(m, '[name=student_id] option').count()) === 3);
  await fillZiyadah(m, { student: 'Ahmad (A-1)', surah: 1, start: 1, end: 8, score: 85 });
  check('Petunjuk jumlah ayat surah tampil', (await m.locator('dialog .hint', { hasText: 'memiliki 7 ayat' }).count()) === 1);
  await dlg(m, 'button[type=submit]').click();
  await waitErr(m);
  check('Ayat melebihi jumlah ayat surah ditolak dengan pesan di field', (await fieldErr(m)).includes('hanya memiliki 7 ayat'), await fieldErr(m));
  await dlg(m, '[name=ayah_end]').fill('7');
  await clearToasts(m);
  await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Ziyadah tersimpan/);
  await m.waitForSelector('tbody tr');
  const row1 = await m.locator('tbody tr').first().innerText();
  check('Daftar menampilkan Al-Fatihah 1–7, 7 ayat, nilai 85, Lanjut', /Al-Fatihah 1–7/.test(row1) && /7 ayat/.test(row1) && /85/.test(row1) && /Lanjut/.test(row1), row1);
  const rec = await one('SELECT * FROM memorization_records');
  check('DB: catatan ziyadah tersimpan atas nama ustaz, skala 0-100, ayah_count 7', rec && rec.teacher_id === t1 && rec.score_scale === '0-100' && rec.ayah_count === 7 && rec.student_id === sAhmad);
  check('DB: audit pembuatan tercatat', !!(await one("SELECT 1 AS x FROM audit_logs WHERE action = 'ziyadah.create'")));
  check('Mobile: daftar hafalan tanpa scroll horizontal', !(await overflowX(m)));
  await shot(m, '30-memorization-mobile');

  // ---- duplikat ditolak ----
  await openCatat(m);
  await fillZiyadah(m, { student: 'Ahmad (A-1)', surah: 1, start: 1, end: 7 });
  await dlg(m, 'button[type=submit]').click();
  await waitErr(m);
  check('Catatan duplikat ditolak (409) dan dialog tetap terbuka', (await fieldErr(m)).includes('sudah ada') && (await m.locator('dialog[open]').count()) === 1, await fieldErr(m));
  await m.locator('dialog >> text=Batal').click(); await closed(m);

  // ---- tambah: Al-Baqarah 1–10, ulang sebagian Al-Fatihah, dan satu "ulang" ----
  for (const spec of [
    { student: 'Ahmad (A-1)', surah: 2, start: 1, end: 10 },
    { student: 'Ahmad (A-1)', surah: 1, start: 3, end: 7 },
    { student: 'Ahmad (A-1)', surah: 2, start: 20, end: 30, result: 'ulang' },
  ]) {
    await openCatat(m); await fillZiyadah(m, spec);
    await clearToasts(m); await dlg(m, 'button[type=submit]').click();
    await closed(m); await waitToast(m, /Ziyadah tersimpan/);
  }
  await m.waitForFunction(() => document.querySelectorAll('tbody tr').length === 4);
  check('Empat catatan ziyadah tampil (termasuk satu "Ulang")', (await m.locator('tbody tr', { hasText: 'Ulang' }).count()) === 1);

  // ---- koreksi: wajib alasan, tercatat di audit ----
  const fatihahRow = m.locator('tbody tr', { hasText: 'Al-Fatihah 1–7' });
  await fatihahRow.locator('text=Koreksi').click();
  await m.waitForSelector('dialog[open]');
  await dlg(m, '[name=score_overall]').fill('90');
  await dlg(m, 'button[type=submit]').click();
  await waitErr(m);
  check('Koreksi tanpa alasan ditolak dengan pesan pada field alasan', (await fieldErr(m)).length > 0 && (await m.locator('dialog [name=reason]').count()) === 1, await fieldErr(m));
  await dlg(m, '[name=reason]').fill('Salah input nilai');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Koreksi disimpan/);
  const log = await one("SELECT * FROM audit_logs WHERE action = 'ziyadah.update'");
  check('Koreksi: nilai berubah & audit mencatat sebelum/sesudah + alasan', log && log.reason === 'Salah input nilai' && JSON.parse(log.before_json).score_overall === 85 && JSON.parse(log.after_json).score_overall === 90 && (await one('SELECT score_overall AS s FROM memorization_records WHERE ayah_start = 1 AND surah_id = 1')).s === 90, JSON.stringify(log));

  // ---- hapus: wajib alasan, hapus lunak ----
  const ulangRow = m.locator('tbody tr', { hasText: 'Ulang' });
  await ulangRow.locator('text=Hapus').click();
  await m.waitForSelector('dialog[open] [name=reason]');
  await dlg(m, 'button[type=submit]').click();
  check('Hapus tanpa alasan ditolak di dialog', (await fieldErr(m)).includes('Alasan wajib'), await fieldErr(m));
  await dlg(m, '[name=reason]').fill('Salah santri');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Catatan dihapus/);
  await m.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);
  const del = await one('SELECT COUNT(*) AS c FROM memorization_records WHERE deleted_at IS NOT NULL');
  check('Hapus lunak: baris tetap di DB bertanda deleted_at, hilang dari daftar, teraudit', del.c === 1 && !!(await one("SELECT 1 AS x FROM audit_logs WHERE action = 'ziyadah.delete' AND reason = 'Salah santri'")));

  // ---- Murajaah ----
  await m.click('.chips >> text=Murajaah');
  await m.waitForSelector('.empty');
  await m.click('text=Catat hafalan');
  await m.waitForSelector('dialog[open]');
  await m.waitForFunction(() => document.querySelector('dialog [name=student_id]')?.options.length > 1);
  await dlg(m, '[name=student_id]').selectOption({ label: 'Bilal (A-2)' });
  await dlg(m, '[name=surah_id]').selectOption('78');
  await dlg(m, '[name=ayah_start]').fill('1'); await dlg(m, '[name=ayah_end]').fill('40');
  await dlg(m, '[name=evaluation]').selectOption('lancar');
  await dlg(m, '[name=quality_score]').fill('92');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Murajaah tersimpan/);
  await m.waitForSelector('tbody tr');
  const mr = await m.locator('tbody tr').first().innerText();
  check('Murajaah: An-Naba 1–40, 40 ayat, Lancar tampil', /An-Naba'? 1–40/.test(mr) && /40 ayat/.test(mr) && /Lancar/.test(mr), mr);

  // ---- Tasmi' ----
  await m.click('.chips >> text=Tasmi');
  await m.waitForSelector('.empty');
  await m.click('text=Catat hafalan');
  await m.waitForSelector('dialog[open]');
  await m.waitForFunction(() => document.querySelector('dialog [name=student_id]')?.options.length > 1);
  check("Tasmi' per juz: kolom juz tampil, surah/ayat disembunyikan", (await dlg(m, '[name=juz_number]').isVisible()) && !(await dlg(m, '[name=surah_id]').isVisible()) && !(await dlg(m, '[name=ayah_start]').isVisible()));
  await dlg(m, '[name=scope_type]').selectOption('range');
  check("Tasmi' rentang: surah & ayat tampil, juz disembunyikan", (await dlg(m, '[name=surah_id]').isVisible()) && (await dlg(m, '[name=ayah_start]').isVisible()) && !(await dlg(m, '[name=juz_number]').isVisible()));
  await dlg(m, '[name=scope_type]').selectOption('juz');
  await dlg(m, '[name=student_id]').selectOption({ label: 'Ahmad (A-1)' });
  await dlg(m, '[name=juz_number]').fill('30');
  await dlg(m, '[name=score]').fill('88'); await dlg(m, '[name=error_count]').fill('2');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Tasmi' tersimpan/);
  await m.waitForSelector('tbody tr');
  const tr = await m.locator('tbody tr').first().innerText();
  check("Tasmi': Juz 30, 2 kesalahan, nilai 88, Lulus tampil", /Juz 30/.test(tr) && /2 kesalahan/.test(tr) && /88/.test(tr) && /Lulus/.test(tr), tr);
  check("DB: ujian tasmi' juz menyimpan kolom surah/ayat kosong", (await one('SELECT * FROM tasmi_records')).surah_id === null);

  // ---- Target (ustaz) ----
  await m.goto(`${base}/#/targets`);
  await m.waitForSelector('h1:has-text("Target")');
  await m.waitForSelector('.empty');
  await m.click('text=Tambah target');
  await m.waitForSelector('dialog[open]');
  await m.waitForFunction(() => document.querySelector('dialog [name=student_id]')?.options.length > 1);
  await dlg(m, '[name=student_id]').selectOption({ label: 'Ahmad (A-1)' });
  await dlg(m, '[name=target_surah]').fill('200');
  await dlg(m, 'button[type=submit]').click();
  await waitErr(m);
  check('Target: validasi server (surah 200, belum ada dimensi ayat) tampil di field', (await fieldErr(m)).length > 0, await fieldErr(m));
  await dlg(m, '[name=target_surah]').fill('');
  await dlg(m, '[name=target_ayah]').fill('20');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Target ditambahkan/);
  await m.waitForSelector('tbody tr');
  await ready(m);
  const trow = await m.locator('tbody tr').first().innerText();
  check('Capaian target mingguan 17/20 ayat = 85% (pengulangan & "ulang" tidak dihitung)', /17 \/ 20 ayat/.test(trow) && /85%/.test(trow), trow);
  check('Batang capaian memiliki aria-valuenow 85', (await m.locator('[role=progressbar]').first().getAttribute('aria-valuenow')) === '85');
  await shot(m, '31-targets-mobile');
  check('Mobile: halaman target tanpa scroll horizontal', !(await overflowX(m)));
  await m.click('text=Tambah target');
  await m.waitForSelector('dialog[open]');
  await m.waitForFunction(() => document.querySelector('dialog [name=student_id]')?.options.length > 1);
  await dlg(m, '[name=student_id]').selectOption({ label: 'Ahmad (A-1)' });
  await dlg(m, '[name=target_ayah]').fill('5');
  await dlg(m, 'button[type=submit]').click();
  await waitErr(m);
  check('Target periode sama yang tumpang tindih ditolak (409)', /Sudah ada target mingguan/.test(await fieldErr(m)), await fieldErr(m));
  await m.locator('dialog >> text=Batal').click(); await closed(m);
  await m.locator('tbody tr').first().locator('text=Ubah').click();
  await m.waitForSelector('dialog[open]');
  await dlg(m, '[name=target_ayah]').fill('17');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Target disimpan/);
  await m.waitForSelector('text=Tercapai');
  check('Target diubah menjadi 17 ayat: capaian 100% dan lencana Tercapai', /100%/.test(await m.locator('tbody tr').first().innerText()));
  check('DB: perubahan target teraudit', !!(await one("SELECT 1 AS x FROM audit_logs WHERE action = 'target.update'")));

  // ---- IDOR ----
  const idor = await m.evaluate(async (id) => {
    const a = await fetch(`/api/progress/students/${id}`); const b = await fetch(`/api/memorization/ziyadah?student_id=${id}`); const c = await fetch(`/api/targets?student_id=${id}`);
    return [a.status, (await b.json()).total, (await c.json()).total];
  }, sEko);
  check('IDOR: ustaz1 membaca progres santri Budi -> 404, daftar & target kosong', idor[0] === 404 && idor[1] === 0 && idor[2] === 0, idor.join(','));
  const post = await m.evaluate(async (id) => {
    const r = await fetch('/api/memorization/ziyadah', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'rt-app' }, body: JSON.stringify({ student_id: id, date: '2026-01-02', surah_id: 1, ayah_start: 1, ayah_end: 7 }) });
    return r.status;
  }, sEko);
  check('IDOR: ustaz1 mencatat hafalan untuk santri Budi -> 404', post === 404, String(post));
  check('Menu ustaz tidak memuat Pengaturan', !(await m.locator('.bottomnav, dialog').allInnerTexts()).join('').includes('Pengaturan'));

  // ---- Admin desktop: profil santri ----
  const d = await newPage({ width: 1280, height: 800 }, 'desktop-admin');
  await login(d, 'admin');
  const navs = await d.locator('.sidebar nav a').allInnerTexts();
  check('Admin: ada Hafalan & Target, tanpa Pengaturan (khusus Super Admin)', navs.includes('Hafalan') && navs.includes('Target') && !navs.includes('Pengaturan'), navs.join('|'));
  await d.goto(`${base}/#/students/${sAhmad}`);
  await d.waitForSelector('text=Ziyadah terakhir');
  await d.waitForSelector('.mem-stats');
  const card = await d.locator('section.card', { hasText: 'Hafalan' }).first().innerText();
  check('Profil santri: 17 ayat dihafal, Ziyadah terakhir, target mingguan 17 / 17 ayat', /17\s*ayat dihafal/.test(card.replace(/\n/g, ' ')) && /Ziyadah terakhir/.test(card) && /17 \/ 17 ayat/.test(card), card.replace(/\n/g, ' | '));
  await shot(d, '32-student-memorization-desktop');
  await d.goto(`${base}/#/settings`);
  await d.waitForSelector('.stat-grid, .skeleton');
  check('Admin biasa dialihkan dari #/settings', (await d.evaluate(() => location.hash)) === '#/dashboard');
  await d.goto(`${base}/#/memorization`);
  await d.waitForSelector('tbody tr');
  await shot(d, '33-memorization-desktop');
  check('Desktop: daftar hafalan tanpa scroll horizontal', !(await overflowX(d)));

  // ---- Super Admin: ubah skala nilai ----
  const s = await newPage({ width: 1280, height: 800 }, 'desktop-super');
  await login(s, 'super');
  await s.click('.sidebar nav >> text=Pengaturan');
  await s.waitForSelector('select[name=grading_scale]');
  await s.selectOption('select[name=grading_scale]', '1-5');
  await shot(s, '34-settings-desktop');
  await clearToasts(s); await s.click('button:has-text("Simpan pengaturan")');
  await waitToast(s, /Pengaturan disimpan/);
  check('Super Admin menyimpan skala 1–5; audit pengaturan tercatat', (await one("SELECT value FROM app_settings WHERE key = 'grading_scale'")).value === '1-5' && !!(await one("SELECT 1 AS x FROM audit_logs WHERE action = 'settings.update'")));
  await s.fill('input[name=passing_score_pct]', '150');
  await s.click('button:has-text("Simpan pengaturan")');
  await s.waitForSelector('.field-error:not(:empty)');
  check('Pengaturan: nilai di luar batas ditolak dengan pesan di field', (await s.locator('.field-error:not(:empty)').innerText()).includes('1–100'));

  // ---- Skala baru berlaku untuk catatan baru ----
  await m.goto(`${base}/#/memorization`); await m.reload();
  await m.waitForSelector('.chips');
  await m.click('.chips >> text=Ziyadah');
  await m.waitForSelector('tbody tr');
  await openCatat(m);
  check('Formulir baru menampilkan petunjuk "Skala 1–5"', (await m.locator('dialog .hint', { hasText: 'Skala 1–5' }).count()) >= 1);
  await fillZiyadah(m, { student: 'Bilal (A-2)', surah: 2, start: 31, end: 35, score: 85 });
  await dlg(m, 'button[type=submit]').click();
  await waitErr(m);
  check('Nilai 85 ditolak pada skala 1–5 dengan pesan rentang', /1–5/.test(await fieldErr(m)), await fieldErr(m));
  await dlg(m, '[name=score_overall]').fill('4');
  await clearToasts(m); await dlg(m, 'button[type=submit]').click();
  await closed(m); await waitToast(m, /Ziyadah tersimpan/);
  const scales = (await rows('SELECT score_scale FROM memorization_records WHERE deleted_at IS NULL ORDER BY id')).map((x) => x.score_scale);
  check('Catatan lama tetap skala 0-100, catatan baru skala 1-5', scales[0] === '0-100' && scales[scales.length - 1] === '1-5', scales.join(','));
  const listText = await m.locator('tbody tr', { hasText: 'Al-Baqarah 31–35' }).innerText();
  check('Nilai skala 1–5 ditampilkan "4 / 5"', /4 \/ 5/.test(listText), listText);

  check('Tidak ada error console / pelanggaran CSP', consoleErrors.filter((x) => !/status of (401|404|409|422)\b/.test(x)).length === 0, consoleErrors.join(' || '));
  check('Tidak ada respons 5xx', serverErrors.length === 0, serverErrors.join(' || '));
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
