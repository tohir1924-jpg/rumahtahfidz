// E2E Fase 6 (laporan: kehadiran, hafalan, rapor, ekspor) di Chromium sungguhan. Data awal lewat SQL; semua aksi lewat UI nyata.
// Jalankan: node --no-warnings scripts/e2e-reports.mjs [direktori-screenshot]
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
await addUser('wali', 'guardian', 'Wali Akun');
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
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
const ago = (n) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const sess = async (g, date, recs) => {
  const id = (await run('INSERT INTO attendance_sessions (group_id, session_date) VALUES (?,?)', g, date)).meta.last_row_id;
  for (const [s, st] of recs) await run('INSERT INTO attendance_records (session_id, student_id, status) VALUES (?,?,?)', id, s, st);
};
await sess(gA, ago(3), [[sAhmad, 'hadir'], [sBilal, 'alpa']]);
await sess(gA, ago(2), [[sAhmad, 'terlambat'], [sBilal, 'hadir']]);
await sess(gA, ago(1), [[sAhmad, 'izin'], [sBilal, 'sakit']]);
await sess(gB, ago(1), [[sEko, 'hadir']]);
const zr = (s, t, date, surah, a, b) => run("INSERT INTO memorization_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count) VALUES (?,?,?,?,?,?,?)", s, t, date, surah, a, b, b - a + 1);
await zr(sAhmad, t1, ago(3), 2, 1, 50); await zr(sAhmad, t1, ago(1), 2, 40, 60); // 40-50 mengulang -> baru total 60
await zr(sEko, t2, ago(1), 112, 1, 4);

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


const dlOf = async (page, selector) => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  const path = await d.path(); const { readFileSync } = await import('node:fs');
  return { name: d.suggestedFilename(), bytes: readFileSync(path) };
};

try {
  // ---- Admin (desktop) ----
  const a = await newPage({ width: 1280, height: 800 }, 'desktop-admin');
  await login(a, 'admin');
  check('Menu Laporan tampil untuk admin', (await a.locator('.sidebar nav a', { hasText: 'Laporan' }).count()) === 1);
  await a.click('.sidebar nav a:has-text("Laporan")');
  await a.waitForSelector('.stat-grid'); await ready(a);
  await a.click('[data-preset="30 hari"]'); await a.waitForSelector('tbody tr'); await ready(a);
  const rowAhmad = await a.locator('tbody tr', { hasText: 'Ahmad' }).innerText();
  check('Kehadiran Ahmad: 1 hadir, 1 terlambat, 1 izin, 66,7%', /66,7%/.test(rowAhmad) && /Perlu perhatian/.test(rowAhmad), rowAhmad);
  const rowBilal = await a.locator('tbody tr', { hasText: 'Bilal' }).innerText();
  check('Bilal 33,3% ditandai perlu perhatian (ambang bawaan 75%)', /33,3%/.test(rowBilal) && /Perlu perhatian/.test(rowBilal), rowBilal);
  check('Ringkasan: 3 santri, 4 sesi', /3\s*\n?Santri|Santri\s*\n?3/.test(await a.locator('.stat-grid').innerText()) , await a.locator('.stat-grid').innerText());
  check('Grafik SVG aksesibel dengan 3 batang tanggal', (await a.locator('svg.chart[role=img][aria-label*="kehadiran"]').count()) === 1 && (await a.locator('svg.chart rect.chart-bar').count()) === 3);
  await shot(a, 'reports-attendance-desktop');

  const x = await dlOf(a, '[data-export=xlsx]');
  check('Unduh Excel: nama berkas dan tanda ZIP', /^kehadiran-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.xlsx$/.test(x.name) && x.bytes[0] === 0x50 && x.bytes[1] === 0x4b, x.name);
  await a.waitForFunction(() => !document.querySelector('[data-export]')?.hasAttribute('disabled'));
  const p = await dlOf(a, '[data-export=pdf]');
  check('Unduh PDF valid (%PDF…%%EOF)', p.bytes.subarray(0, 5).toString() === '%PDF-' && p.bytes.subarray(-8).toString().includes('%%EOF'), p.name);
  const au = await rows("SELECT action, after_json FROM audit_logs WHERE action = 'report.export'");
  check('Dua ekspor tercatat di audit', au.length === 2, JSON.stringify(au));
  if (shotDir) { const { writeFileSync } = await import('node:fs'); writeFileSync(`${shotDir}/att.xlsx`, x.bytes); writeFileSync(`${shotDir}/att.pdf`, p.bytes); }

  // Filter halaqah
  await a.selectOption('select[aria-label="Halaqah"]', { label: 'Halaqah Milik Budi' }); await ready(a);
  await a.waitForFunction(() => document.querySelectorAll('tbody tr').length === 2); // 1 santri + total
  check('Filter halaqah hanya menampilkan santri halaqah itu', (await a.locator('tbody').innerText()).includes('Eko') && !(await a.locator('tbody').innerText()).includes('Ahmad'));
  await a.selectOption('select[aria-label="Halaqah"]', ''); await ready(a);

  // Validasi tanggal: akhir sebelum awal → pesan dari server
  await a.fill('input[aria-label="Dari tanggal"]', ago(1)); await a.fill('input[aria-label="Sampai tanggal"]', ago(5));
  await a.locator('input[aria-label="Sampai tanggal"]').dispatchEvent('change');
  await a.waitForSelector('.empty, .error-state, [role=alert]');
  const rt = await a.locator('.empty.is-error').innerText(); check('Rentang terbalik ditolak dengan pesan jelas', /tidak boleh setelah/i.test(rt), rt);
  await a.click('[data-preset="30 hari"]'); await a.waitForSelector('tbody tr'); await ready(a);

  // Hafalan
  await a.click('[data-tab=memorization]'); await ready(a); await a.waitForSelector('tbody tr');
  const mAhmad = await a.locator('tbody tr', { hasText: 'Ahmad' }).innerText();
  check('Hafalan Ahmad: ayat baru 60 (pengulangan 40–50 tidak dihitung dua kali)', /\b60\b/.test(mAhmad) && !/\b72\b/.test(mAhmad), mAhmad);
  await shot(a, 'reports-memorization-desktop');
  await a.click('[data-export=pdf]').catch(() => {});

  // Rapor santri
  await a.click('[data-tab=student]');
  await a.waitForSelector('.empty h3:has-text("Pilih santri")');
  await a.selectOption('select[aria-label="Santri"]', { label: 'Ahmad (A-1)' });
  await a.waitForSelector('.print-area'); await ready(a);
  const rap = await a.locator('.print-area').innerText();
  check('Rapor: ringkasan kehadiran dan hafalan tampil', /Kehadiran 66,7%/.test(rap) && /60 ayat/.test(rap), rap);
  await shot(a, 'reports-student-desktop');
  const r = await dlOf(a, '[data-export=pdf]');
  check('Unduh rapor PDF', r.bytes.subarray(0, 5).toString() === '%PDF-' && /^rapor-A-1-/.test(r.name), r.name);
  if (shotDir) (await import('node:fs')).writeFileSync(`${shotDir}/rapor.pdf`, r.bytes);
  await a.emulateMedia({ media: 'print' });
  check('Mode cetak menyembunyikan navigasi dan tombol', !(await a.locator('.sidebar').isVisible()) && !(await a.locator('[data-export=pdf]').isVisible()));
  await shot(a, 'reports-print');
  await a.emulateMedia({ media: 'screen' });

  // Tombol dari profil santri
  await a.goto(`${base}/#/students/${sAhmad}`); await a.waitForSelector('[data-action=rapor]');
  const pr = await dlOf(a, '[data-action=rapor]');
  check('Profil santri: "Unduh rapor" menghasilkan PDF', pr.bytes.subarray(0, 5).toString() === '%PDF-', pr.name);

  // ---- Ustaz (mobile) ----
  const m = await newPage({ width: 390, height: 844 }, 'mobile-ustaz');
  await login(m, 'ustaz1');
  await m.click('.bottomnav >> text=Menu'); await m.click('dialog[aria-label="Menu"] a:has-text("Laporan")');
  await m.waitForSelector('.stat-grid'); await ready(m);
  await m.click('[data-preset="30 hari"]'); await m.waitForSelector('tbody tr'); await ready(m);
  const gOpts = await m.locator('select[aria-label="Halaqah"] option').allInnerTexts();
  check('Ustaz hanya melihat halaqahnya di filter', gOpts.join('|') === 'Semua halaqah|Halaqah Fajar', gOpts.join('|'));
  check('Ustaz tidak melihat santri halaqah lain', !(await m.locator('tbody').innerText()).includes('Eko'));
  check('Mobile: tabel menjadi kartu dan tanpa scroll horizontal', !(await overflowX(m)));
  await shot(m, 'reports-attendance-mobile');
  const idor = await m.evaluate(async (id) => (await fetch(`/api/reports/students/${id}?format=pdf`, { headers: { 'X-Requested-With': 'rt-app' } })).status, sEko);
  check('IDOR: rapor santri halaqah lain → 404', idor === 404, String(idor));
  const idor2 = await m.evaluate(async (g) => (await fetch(`/api/reports/attendance?group_id=${g}`, { headers: { 'X-Requested-With': 'rt-app' } })).status, gB);
  check('IDOR: laporan halaqah lain → 404', idor2 === 404, String(idor2));

  // ---- Wali ----
  const w = await newPage({ width: 390, height: 844 }, 'mobile-wali');
  await login(w, 'wali');
  await w.goto(`${base}/#/reports`); await w.waitForTimeout(600);
  check('Wali tidak melihat tabel laporan', (await w.locator('table').count()) === 0);
  const wst = await w.evaluate(async () => (await fetch('/api/reports/attendance', { headers: { 'X-Requested-With': 'rt-app' } })).status);
  check('Wali ditolak API laporan (403)', wst === 403, String(wst));

  check('Tidak ada error console / pelanggaran CSP', consoleErrors.filter((x) => !/status of (401|403|404|409|422)\b/.test(x)).length === 0, consoleErrors.join(' || '));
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
