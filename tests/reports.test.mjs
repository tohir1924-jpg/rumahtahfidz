import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { org, mkStudent } from './master-helpers.mjs';
import { get, all, login } from './helpers.mjs';
import { handleRequest } from '../functions/_lib/app.js';

const TODAY = '2026-11-13';
async function setup() {
  const o = await org({ capacity: 10 });
  const s1 = await mkStudent(o.admin, { group_id: o.gA.id });
  const s2 = await mkStudent(o.admin, { group_id: o.gA.id });
  const sB = await mkStudent(o.admin, { group_id: o.gB.id });
  await o.env.DB.prepare("UPDATE student_group_assignments SET start_date = '2026-10-01'").run();
  const att = (date, recs, g = o.gA) => o.admin('PUT', '/api/attendance/sheet', { group_id: g.id, date, records: recs.map(([s, status]) => ({ student_id: s.id, status })) });
  assert.equal((await att('2026-11-09', [[s1, 'hadir'], [s2, 'alpa']])).status, 201);
  assert.equal((await att('2026-11-10', [[s1, 'terlambat'], [s2, 'hadir']])).status, 201);
  assert.equal((await att('2026-11-11', [[s1, 'izin'], [s2, 'sakit']])).status, 201);
  assert.equal((await att('2026-11-09', [[sB, 'hadir']], o.gB)).status, 201);
  const z = (extra) => o.ust1('POST', '/api/memorization/ziyadah', { student_id: s1.id, date: TODAY, surah_id: 1, ayah_start: 1, ayah_end: 7, ...extra });
  assert.equal((await z({ date: '2026-11-09' })).status, 201);
  assert.equal((await z({ date: '2026-11-12', surah_id: 2, ayah_start: 1, ayah_end: 10 })).status, 201);
  assert.equal((await z({ ayah_start: 3, ayah_end: 7 })).status, 201); // pengulangan
  assert.equal((await o.ust1('POST', '/api/memorization/murajaah', { student_id: s1.id, date: TODAY, surah_id: 1, ayah_start: 1, ayah_end: 7, evaluation: 'lancar' })).status, 201);
  assert.equal((await o.ust1('POST', '/api/memorization/tasmi', { student_id: s1.id, date: TODAY, status: 'lulus', scope_type: 'surah', surah_id: 1 })).status, 201);
  assert.equal((await o.ust2('POST', '/api/memorization/ziyadah', { student_id: sB.id, date: TODAY, surah_id: 112, ayah_start: 1, ayah_end: 4 })).status, 201);
  return { o, s1, s2, sB };
}
async function raw(o, user, path) {
  const cookie = (await login(o.env, user)).cookie;
  const res = await handleRequest(new Request(`http://localhost${path}`, { headers: { cookie, 'x-requested-with': 'rt-app', 'cf-connecting-ip': '10.0.0.9' } }), o.env);
  return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
}
const R = '?from=2026-11-01&to=2026-11-13';

test('laporan kehadiran: angka sesuai data, santri tanpa catatan ikut, rentang tanggal', async () => {
  const { o, s1, s2 } = await setup();
  const d = (await o.admin('GET', `/api/reports/attendance${R}&group_id=${o.gA.id}`)).body;
  const r1 = d.rows.find((r) => r.student_id === s1.id); const r2 = d.rows.find((r) => r.student_id === s2.id);
  assert.deepEqual([r1.hadir, r1.terlambat, r1.izin, r1.total, r1.present_percent, r1.needs_attention], [1, 1, 1, 3, 66.7, true]);
  assert.deepEqual([r2.hadir, r2.sakit, r2.alpa, r2.total, r2.present_percent], [1, 1, 1, 3, 33.3]);
  assert.deepEqual([d.totals.total, d.totals.present_percent, d.sessions, d.series.length], [6, 50, 3, 3]);
  await mkStudent(o.admin, { group_id: o.gA.id });
  const all2 = (await o.admin('GET', `/api/reports/attendance${R}`)).body;
  assert.equal(all2.rows.length, 4, 'semua santri aktif, termasuk yang belum punya catatan');
  assert.equal(all2.rows.find((r) => r.total === 0 && r.present_percent === null).needs_attention, false);
  const narrow = (await o.admin('GET', '/api/reports/attendance?from=2026-11-10&to=2026-11-10')).body;
  assert.equal(narrow.totals.total, 2);
});

test('laporan: otorisasi, scope ustaz (404), wali ditolak', async () => {
  const { o, s1, sB } = await setup();
  for (const p of ['/api/reports/attendance', '/api/reports/memorization', `/api/reports/students/${s1.id}`]) {
    assert.equal((await o.anon('GET', p)).status, 401, p);
    assert.equal((await o.wali('GET', p)).status, 403, p);
  }
  assert.equal((await o.ust1('GET', `/api/reports/attendance${R}&group_id=${o.gB.id}`)).status, 404);
  assert.equal((await o.ust1('GET', `/api/reports/memorization${R}&group_id=${o.gB.id}`)).status, 404);
  assert.equal((await o.ust1('GET', `/api/reports/students/${sB.id}${R}`)).status, 404);
  assert.equal((await o.ust2('GET', `/api/reports/students/${s1.id}${R}`)).status, 404);
  const mine = (await o.ust1('GET', `/api/reports/attendance${R}`)).body;
  assert.ok(mine.rows.every((r) => r.group_id === o.gA.id), 'ustaz hanya melihat halaqahnya');
  assert.equal((await o.ust1('GET', `/api/reports/memorization${R}`)).body.rows.some((r) => r.student_id === sB.id), false);
  assert.equal((await raw(o, 'ustaz2', `/api/reports/students/${s1.id}${R}&format=pdf`)).status, 404);
});

test('laporan: validasi tanggal, format, dan id', async () => {
  const { o, s1 } = await setup();
  const st = async (q) => (await o.admin('GET', `/api/reports/attendance${q}`)).status;
  assert.equal(await st('?from=2026-13-01'), 422);
  assert.equal(await st('?from=abc&to=2026-11-01'), 422);
  assert.equal(await st('?from=2026-11-10&to=2026-11-01'), 422);
  assert.equal(await st('?from=2026-11-01&to=2026-11-14'), 422, 'melewati hari ini');
  assert.equal(await st('?from=2025-01-01&to=2026-11-13'), 422, 'lebih dari 366 hari');
  assert.equal(await st('?format=csv'), 422);
  assert.equal(await st('?group_id=abc'), 422);
  assert.equal(await st("?group_id=1' OR '1'='1"), 422);
  assert.equal((await o.admin('GET', `/api/reports/students/${s1.id}${R}&format=xlsx`)).status, 422);
  assert.equal((await o.admin('GET', `/api/reports/students/999999${R}`)).status, 404);
  assert.equal((await o.admin('GET', '/api/reports/students/abc')).status, 422);
  assert.equal(await st(''), 200, 'default: awal bulan s.d. hari ini');
});

test('laporan hafalan: ayat baru tanpa hitung ganda, total, hitungan murajaah/tasmi', async () => {
  const { o, s1, sB } = await setup();
  const d = (await o.admin('GET', `/api/reports/memorization${R}`)).body;
  const r = d.rows.find((x) => x.student_id === s1.id);
  assert.deepEqual([r.new_ayat, r.total_ayat, r.total_surah, r.ziyadah, r.murajaah, r.tasmi, r.tasmi_lulus], [17, 17, 1, 3, 1, 1, 1]);
  assert.equal(d.rows.find((x) => x.student_id === sB.id).new_ayat, 4);
  const week = (await o.admin('GET', '/api/reports/memorization?from=2026-11-12&to=2026-11-13')).body.rows.find((x) => x.student_id === s1.id);
  assert.deepEqual([week.new_ayat, week.total_ayat], [10, 17], 'baru hanya yang pertama kali pada periode; total sampai akhir periode');
  const early = (await o.admin('GET', '/api/reports/memorization?from=2026-11-01&to=2026-11-09')).body.rows.find((x) => x.student_id === s1.id);
  assert.equal(early.total_ayat, 7, 'hafalan setelah periode tidak ikut');
  assert.equal(d.totals.new_ayat, 21);
});

test('rapor santri: ringkasan, per surah, target', async () => {
  const { o, s1 } = await setup();
  assert.equal((await o.admin('POST', '/api/targets', { student_id: s1.id, period_type: 'mingguan', target_ayah: 20, valid_from: '2026-11-01' })).status, 201);
  const d = (await o.ust1('GET', `/api/reports/students/${s1.id}${R}`)).body;
  assert.equal(d.attendance.summary.total, 3);
  assert.deepEqual(d.attendance.absences.map((a) => a.status).sort(), ['izin', 'terlambat']);
  assert.deepEqual([d.memorization.period.ayat, d.memorization.total.ayat, d.memorization.murajaah.count], [17, 17, 1]);
  assert.deepEqual(d.memorization.per_surah.map((x) => [x.name, x.covered, x.complete]), [['Al-Fatihah', 7, true], ['Al-Baqarah', 10, false]]);
  assert.equal(d.targets[0].progress.dimensions[0].done, 17);
  assert.equal(d.tasmi.length, 1);
  assert.equal(d.summary.length, 3);
});

test('ekspor: butuh reports:export, tercatat di audit, header aman', async () => {
  const { o } = await setup();
  const before = (await get(o.env, "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'report.export'")).c;
  const res = await raw(o, 'admin', `/api/reports/attendance${R}&format=xlsx`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /spreadsheetml/);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="kehadiran-2026-11-01_2026-11-13\.xlsx"$/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await get(o.env, "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'report.export'")).c, before + 1);
  const wali = await raw(o, 'wali', `/api/reports/attendance${R}&format=pdf`);
  assert.equal(wali.status, 403);
  assert.equal((await get(o.env, "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'report.export'")).c, before + 1, 'penolakan tidak tercatat sebagai ekspor');
});

test('berkas PDF dan XLSX valid secara struktur', async () => {
  const { o, s1 } = await setup();
  for (const p of [`/api/reports/attendance${R}&format=pdf`, `/api/reports/memorization${R}&format=pdf`, `/api/reports/students/${s1.id}${R}&format=pdf`]) {
    const r = await raw(o, 'ustaz1', p);
    assert.equal(r.status, 200, p);
    const txt = Buffer.from(r.bytes).toString('latin1');
    assert.ok(txt.startsWith('%PDF-1.'), p);
    assert.ok(txt.trimEnd().endsWith('%%EOF'), p);
    assert.match(txt, /\/Type \/Catalog/);
  }
  for (const p of [`/api/reports/attendance${R}&format=xlsx`, `/api/reports/memorization${R}&format=xlsx`]) {
    const r = await raw(o, 'ustaz1', p);
    assert.equal(r.status, 200, p);
    assert.equal(r.bytes[0], 0x50); assert.equal(r.bytes[1], 0x4b);
    const names = []; const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset);
    for (let i = 0; i < r.bytes.length - 46; i += 1) if (dv.getUint32(i, true) === 0x02014b50) { const n = dv.getUint16(i + 28, true); names.push(Buffer.from(r.bytes.slice(i + 46, i + 46 + n)).toString()); }
    for (const n of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']) assert.ok(names.includes(n), `${p} ${n}`);
  }
});

test('ekspor: nama santri berformula tidak dieksekusi dan tidak merusak berkas', async () => {
  const { o } = await setup();
  const evil = await mkStudent(o.admin, { group_id: o.gA.id, full_name: '=HYPERLINK("http://x","a")<&>' });
  const r = await raw(o, 'admin', `/api/reports/attendance${R}&format=xlsx`);
  assert.equal(r.status, 200);
  assert.ok(evil.id);
  // isi sheet ada di dalam entri terkompresi; cukup pastikan tidak ada tag <f> di berkas yang dibuat dari data uji
  const dv = new DataView(r.bytes.buffer, r.bytes.byteOffset);
  let found = false;
  for (let i = 0; i < r.bytes.length - 30; i += 1) {
    if (dv.getUint32(i, true) !== 0x04034b50) continue;
    const method = dv.getUint16(i + 8, true); const csz = dv.getUint32(i + 18, true); const n = dv.getUint16(i + 26, true); const m = dv.getUint16(i + 28, true);
    const name = Buffer.from(r.bytes.slice(i + 30, i + 30 + n)).toString();
    if (name !== 'xl/worksheets/sheet1.xml') continue;
    const data = Buffer.from(r.bytes.slice(i + 30 + n + m, i + 30 + n + m + csz));
    const xml = (method === 8 ? inflateRawSync(data) : data).toString();
    assert.ok(!xml.includes('<f>'), 'tidak ada formula');
    assert.ok(xml.includes('&lt;&amp;&gt;'), 'karakter khusus di-escape');
    found = true;
  }
  assert.ok(found);
});
