// Laporan jalur mengaji (Ummi): agregasi per santri + scope halaqah.
import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { call, get, all } from './helpers.mjs';

const TODAY = '2026-11-13';
const errs = (r) => r.body.error?.details || {};

async function setup() {
  const o = await org({ capacity: 10 });
  const s1 = await mkStudent(o.admin, { group_id: o.gA.id });
  const sB = await mkStudent(o.admin, { group_id: o.gB.id });
  const ummi = (s, extra = {}) => ({ student_id: s.id, date: TODAY, level_code: 'jilid_4', page_start: 1, page_end: 4, ...extra });
  return { o, s1, sB, ummi };
}

test('laporan ummi: wajib login; wali 403', async () => {
  const { o } = await setup();
  assert.equal((await o.anon('GET', '/api/reports/ummi')).status, 401);
  assert.equal((await o.wali('GET', '/api/reports/ummi')).status, 403);
});

test('laporan ummi: level sekarang dihitung berurutan dari Jilid 1', async () => {
  const { o, s1, ummi } = await setup();
  // Jilid 1 tuntas penuh (1..40) -> level sekarang pindah ke jilid_2
  await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_1', page_start: 1, page_end: 40 }));
  const r = (await o.admin('GET', `/api/reports/ummi?from=2026-11-01&to=${TODAY}`)).body;
  const row = r.rows.find((x) => x.student_id === s1.id);
  assert.ok(row, 'santri ada di laporan');
  assert.equal(row.level_code, 'jilid_2');       // naik level otomatis setelah Jilid 1 tuntas
  assert.equal(row.levels_passed, 1);
  assert.equal(row.period_pages, 40);
});

test('laporan ummi: scope ustaz hanya santri halaqahnya', async () => {
  const { o, s1, sB, ummi } = await setup();
  await o.admin('POST', '/api/ummi', ummi(s1));
  await o.admin('POST', '/api/ummi', ummi(sB));
  const admin = (await o.admin('GET', '/api/reports/ummi')).body;
  assert.equal(admin.rows.length, 2);
  const ust = (await o.ust1('GET', '/api/reports/ummi')).body;
  assert.equal(ust.rows.length, 1);
  assert.equal(ust.rows[0].student_id, s1.id);
});

test('laporan ummi: validasi rentang tanggal', async () => {
  const { o } = await setup();
  assert.ok(errs(await o.admin('GET', '/api/reports/ummi?from=kemarin')).from);
  assert.ok(errs(await o.admin('GET', '/api/reports/ummi?to=2099-01-01')).to);
  assert.ok(errs(await o.admin('GET', `/api/reports/ummi?from=${TODAY}&to=2026-11-01`)).from);
});

test('laporan ummi: totals.per_level menghitung sebaran level SEKARANG santri', async () => {
  const { o, s1, sB, ummi } = await setup();
  // Keduanya baru mencatat jilid_2; karena jilid_1 belum tuntas, level sekarang tetap jilid_1.
  await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_2', page_start: 1, page_end: 5 }));
  await o.admin('POST', '/api/ummi', ummi(sB, { level_code: 'jilid_2', page_start: 1, page_end: 5 }));
  const r = (await o.admin('GET', '/api/reports/ummi')).body;
  assert.equal(r.totals.per_level.find((x) => x.code === 'jilid_1').students, 2);
  assert.equal(r.totals.per_level.find((x) => x.code === 'jilid_2').students, 0);
});

test('rapor ummi santri: 404 untuk santri di luar scope', async () => {
  const { o, sB } = await setup();
  assert.equal((await o.ust1('GET', `/api/reports/students/${sB.id}/ummi`)).status, 404);
});

test('rapor ummi santri: progres + daftar catatan periode', async () => {
  const { o, s1, ummi } = await setup();
  // Mulai dari Jilid 1: level sekarang ditentukan berurutan, bukan dari level yang dicatat.
  await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_1', page_start: 1, page_end: 10, score_overall: 88 }));
  const r = (await o.admin('GET', `/api/reports/students/${s1.id}/ummi?from=2026-11-01&to=${TODAY}`)).body;
  assert.equal(r.progress.current.code, 'jilid_1');
  assert.equal(r.progress.current.pages_read, 10);
  assert.equal(r.records.length, 1);
  assert.equal(r.records[0].score_overall, 88);
});

test('rapor ummi santri: level tidak melompat walau mencatat jilid tinggi lebih dulu', async () => {
  const { o, s1, ummi } = await setup();
  await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_4', page_start: 1, page_end: 10 }));
  const r = (await o.admin('GET', `/api/reports/students/${s1.id}/ummi`)).body;
  assert.equal(r.progress.current.code, 'jilid_1'); // Jilid 1 belum tuntas
  assert.equal(r.progress.levels_passed, 0);
});
