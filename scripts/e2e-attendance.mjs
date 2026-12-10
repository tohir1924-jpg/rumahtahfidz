// E2E Fase 4 (absensi) di Chromium sungguhan. Data awal lewat SQL; semua aksi lewat UI nyata.
// Jalankan: node --no-warnings scripts/e2e-attendance.mjs [direktori-screenshot]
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
const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = ymd(new Date());
const addDays = (s, n) => ymd(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 86400000 + 12 * 3600000));
const yesterday = addDays(today, -1);
const tomorrow = addDays(today, 1);
const isoDow = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;

const addUser = async (username, role, name) =>
  (await run(`INSERT INTO users (role_id, username, password_hash, full_name) VALUES ((SELECT id FROM roles WHERE code=?),?,?,?)`, role, username, hash, name)).meta.last_row_id;
const uAdmin = await addUser('admin', 'admin', 'Admin Uji');
const u1 = await addUser('ustaz1', 'teacher', 'Akun Ustaz Ali');
const u2 = await addUser('ustaz2', 'teacher', 'Akun Ustaz Budi');
const t1 = (await run("INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz Ali')", u1)).meta.last_row_id;
const t2 = (await run("INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz Budi')", u2)).meta.last_row_id;
const mkGroup = async (name, t) => (await run('INSERT INTO halaqah_groups (name, teacher_id, capacity) VALUES (?,?,10)', name, t)).meta.last_row_id;
const gA = await mkGroup('Halaqah Fajar', t1);
const gC = await mkGroup('Halaqah Dhuha', t1);
const gB = await mkGroup('Halaqah Milik Budi', t2);
const gd = (await run("INSERT INTO guardians (full_name) VALUES ('Wali Uji')")).meta.last_row_id;
const mkStudent = async (nis, name, g) => {
  const id = (await run("INSERT INTO students (nis, full_name, gender, guardian_id) VALUES (?,?, 'L', ?)", nis, name, gd)).meta.last_row_id;
  await run("INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?,?, '2026-01-01')", id, g);
  return id;
};
const sAhmad = await mkStudent('A-1', 'Ahmad', gA);
const sBilal = await mkStudent('A-2', 'Bilal', gA);
const sCitra = await mkStudent('A-3', 'Citra', gA);
const sDedi = await mkStudent('C-1', 'Dedi', gC);
const sEko = await mkStudent('B-1', 'Eko Milik Budi', gB);
// Halaqah Dhuha punya jadwal hari ini (menguji sesi terkait jadwal)
await run("INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time, subject) VALUES (?,?,?, '16:00', '17:00', 'Murajaah')", gC, t1, isoDow);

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
const gSel = 'select[aria-label="Halaqah"]';
const rowOf = (p, name) => p.locator('.att-row', { hasText: name });
const press = (p, name, st) => rowOf(p, name).locator(`.stbtn[data-status=${st}]`).click();
const waitToast = (p, re) => p.waitForFunction((src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src).test(t.textContent)), re.source);
const clearToasts = (p) => p.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const unsetCount = (p) => p.locator('[data-unset]').innerText();

try {
  const m = await newPage({ width: 390, height: 844 }, 'mobile-ustaz');
  await login(m, 'ustaz1');
  const bottom = await m.locator('.bottomnav a, .bottomnav button').allInnerTexts();
  check('Mobile: Absensi ada di bottom nav ustaz', bottom.includes('Absensi'), bottom.join('|'));
  await m.click('.bottomnav >> text=Absensi');
  await m.waitForSelector(gSel);
  const options = await m.locator(`${gSel} option`).allInnerTexts();
  check('Ustaz hanya melihat halaqah miliknya (bukan milik Budi)', options.includes('Halaqah Fajar') && options.includes('Halaqah Dhuha') && !options.join('').includes('Budi'), options.join('|'));
  await m.waitForSelector('.empty h3:has-text("Pilih halaqah")');
  check('Tanpa halaqah terpilih: empty state mengarahkan', true);

  // ---- Catat + Hadir Semua ----
  await m.selectOption(gSel, { label: 'Halaqah Fajar' });
  await m.waitForSelector('.att-row');
  check('Daftar santri halaqah tampil (3 santri, belum diisi 3)', (await m.locator('.att-row').count()) === 3 && (await unsetCount(m)) === '3');
  check('Tombol Simpan nonaktif sebelum ada perubahan', await m.locator('.savebar .btn-primary').isDisabled());
  await m.click('text=Hadir Semua');
  check('Hadir Semua: 3 santri terisi hadir, belum diisi 0', (await unsetCount(m)) === '0' && (await m.locator('.stbtn[data-status=hadir][aria-pressed=true]').count()) === 3);
  await press(m, 'Bilal', 'sakit');
  await rowOf(m, 'Bilal').locator('input[aria-label^="Catatan untuk"]').fill('demam');
  await m.locator('.att-controls input[aria-label="Materi sesi"]').fill('Ziyadah An-Naba');
  await shot(m, '20-attendance-mobile');
  check('Mobile: tanpa scroll horizontal di lembar absensi', !(await overflowX(m)));
  await clearToasts(m);
  await m.click('.savebar .btn-primary');
  await waitToast(m, /Absensi disimpan/);
  const recs = await rows('SELECT r.status, r.note, s.full_name FROM attendance_records r JOIN students s ON s.id = r.student_id ORDER BY s.full_name');
  check('DB: 3 catatan tersimpan (Ahmad hadir, Bilal sakit+catatan, Citra hadir)', recs.length === 3 && recs[1].status === 'sakit' && recs[1].note === 'demam' && recs[0].status === 'hadir', JSON.stringify(recs));
  const sess = await one('SELECT * FROM attendance_sessions');
  check('DB: satu sesi dengan materi dan pencatat', sess.topic === 'Ziyadah An-Naba' && sess.created_by === u1 && sess.schedule_id === null);

  // ---- Muat ulang: data persisten ----
  await m.reload();
  await m.waitForSelector(gSel);
  await m.selectOption(gSel, { label: 'Halaqah Fajar' });
  await m.waitForSelector('.att-row');
  check('Setelah muat ulang: status & catatan tampil dari database', (await rowOf(m, 'Bilal').locator('.stbtn[aria-pressed=true]').getAttribute('data-status')) === 'sakit' && (await rowOf(m, 'Bilal').locator('input[aria-label^="Catatan untuk"]').inputValue()) === 'demam');
  check('Pemberitahuan: sesi sudah tersimpan, ubah = koreksi', (await m.locator('.notice').first().innerText()).includes('koreksi'));

  // ---- Koreksi wajib alasan ----
  await press(m, 'Bilal', 'izin');
  await clearToasts(m);
  await m.click('.savebar .btn-primary');
  await m.waitForSelector('dialog[open] input[name=reason]');
  await m.click('dialog button[type=submit]');
  check('Koreksi tanpa alasan ditolak di dialog', (await m.locator('dialog .form-error').innerText()).includes('Alasan wajib'));
  await m.fill('dialog input[name=reason]', 'Orang tua mengirim surat izin');
  await clearToasts(m);
  await m.click('dialog button[type=submit]');
  await waitToast(m, /1 koreksi tercatat/);
  const bilal = await one("SELECT r.id, r.status FROM attendance_records r WHERE r.student_id = ?", sBilal);
  const audit = await one("SELECT * FROM audit_logs WHERE action = 'attendance.correct'");
  check('Koreksi: status berubah & audit mencatat sebelum/sesudah/alasan/pengguna', bilal.status === 'izin' && audit && audit.entity_id === bilal.id && audit.reason === 'Orang tua mengirim surat izin' && JSON.parse(audit.before_json).status === 'sakit' && JSON.parse(audit.after_json).status === 'izin' && audit.user_id === u1, JSON.stringify(audit));
  check('Koreksi tidak membuat catatan ganda (tetap 3)', (await one('SELECT COUNT(*) AS c FROM attendance_records')).c === 3);

  // ---- Tanggal lain, simpan sebagian ----
  await m.fill('input[type=date]', yesterday);
  await m.waitForFunction(() => document.querySelector('[data-unset]')?.textContent === '3');
  await press(m, 'Citra', 'alpa');
  await clearToasts(m);
  await m.click('.savebar .btn-primary');
  await m.waitForSelector('dialog[open]');
  check('Simpan sebagian: dialog konfirmasi menyebut 2 santri belum diisi', (await m.locator('dialog').innerText()).includes('2 santri belum diisi'));
  await m.click('dialog button.btn-primary');
  await waitToast(m, /Absensi disimpan/);
  check('DB: sesi kemarin dengan 1 catatan (alpa)', (await one('SELECT COUNT(*) AS c FROM attendance_records r JOIN attendance_sessions s ON s.id = r.session_id WHERE s.session_date = ?', yesterday)).c === 1);
  await press(m, 'Ahmad', 'hadir');
  await clearToasts(m);
  await m.click('.savebar .btn-primary');
  await m.waitForSelector('dialog[open]');
  await m.click('dialog button.btn-primary');
  await waitToast(m, /Absensi disimpan/);
  check('Melengkapi susulan tanpa alasan (bukan koreksi): total audit koreksi tetap 1', (await one("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'attendance.correct'")).c === 1 && (await one('SELECT COUNT(*) AS c FROM attendance_records')).c === 5);

  // ---- Tanggal depan ----
  await m.fill('input[type=date]', tomorrow);
  await m.waitForSelector('.notice.warn');
  check('Tanggal depan: peringatan tampil, tombol status dinonaktifkan', (await m.locator('.stbtn:not([disabled])').count()) === 0 && (await m.locator('.savebar').count()) === 0);
  await m.fill('input[type=date]', today);
  await m.waitForSelector('.att-row');

  // ---- Sesi terkait jadwal ----
  await m.selectOption(gSel, { label: 'Halaqah Dhuha' });
  await m.waitForSelector('select[aria-label="Sesi jadwal"]:not([disabled])');
  await m.waitForSelector('.att-row');
  check('Halaqah berjadwal hari ini: sesi 16:00–17:00 dipilih otomatis', (await m.locator('select[aria-label="Sesi jadwal"] option:checked').innerText()).includes('16:00–17:00'));
  await press(m, 'Dedi', 'terlambat');
  await clearToasts(m);
  await m.click('.savebar .btn-primary');
  await waitToast(m, /Absensi disimpan/);
  const sc = await one('SELECT schedule_id FROM attendance_sessions WHERE group_id = ?', gC);
  check('DB: sesi Halaqah Dhuha tertaut ke jadwal', sc && sc.schedule_id !== null);

  // ---- Riwayat ----
  await m.click('.chips >> text=Riwayat sesi');
  await m.waitForSelector('tbody tr');
  check('Riwayat: 3 sesi tampil (hari ini Fajar, kemarin Fajar, Dhuha)', (await m.locator('tbody tr').count()) === 3);
  check('Mobile: riwayat tanpa scroll horizontal', !(await overflowX(m)));
  await shot(m, '21-history-mobile');
  await m.locator('tbody tr', { hasText: 'Halaqah Dhuha' }).locator('text=Buka').click();
  await m.waitForSelector('.att-row');
  check('Riwayat → Buka: lembar sesi dimuat dengan status tersimpan', (await rowOf(m, 'Dedi').locator('.stbtn[aria-pressed=true]').getAttribute('data-status')) === 'terlambat');

  // ---- IDOR lewat API dari sesi ustaz1 ----
  const idor = await m.evaluate(async (g) => {
    const r = await fetch(`/api/attendance/sheet?group_id=${g}&date=2026-01-02`, { credentials: 'same-origin' });
    return r.status;
  }, gB);
  check('IDOR: ustaz1 membaca lembar halaqah Budi lewat API -> 404', idor === 404, String(idor));

  // ---- Admin desktop: profil santri ----
  const d = await newPage({ width: 1280, height: 800 }, 'desktop-admin');
  await login(d, 'admin');
  await d.click('.sidebar nav >> text=Absensi');
  await d.waitForSelector(gSel);
  const adminOpts = await d.locator(`${gSel} option`).allInnerTexts();
  check('Admin melihat semua halaqah di Absensi', adminOpts.includes('Halaqah Milik Budi') && adminOpts.includes('Halaqah Fajar'));
  await shot(d, '22-attendance-desktop-empty');
  await d.goto(`${base}/#/students/${sBilal}`);
  await d.waitForSelector('text=Kehadiran');
  await d.waitForSelector('.att-hist li');
  const card = await d.locator('section.card', { hasText: 'Kehadiran' }).innerText();
  check('Profil santri: kartu Kehadiran menampilkan persentase & riwayat (Bilal: izin 1 sesi)', /0%/.test(card) && /Izin/.test(card) && /surat|demam|Izin/.test(card), card);
  await d.goto(`${base}/#/students/${sAhmad}`);
  await d.waitForSelector('.att-hist li');
  check('Profil santri: Ahmad hadir 100% dari 2 sesi', /100%/.test(await d.locator('section.card', { hasText: 'Kehadiran' }).innerText()));
  await shot(d, '23-student-attendance-desktop');
  await d.goto(`${base}/#/attendance`);
  await d.waitForSelector(gSel);
  await d.selectOption(gSel, { label: 'Halaqah Fajar' });
  await d.waitForSelector('.att-row');
  await shot(d, '24-attendance-desktop');
  check('Desktop: tanpa scroll horizontal', !(await overflowX(d)));
  void sCitra; void sDedi; void sEko; void uAdmin;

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
