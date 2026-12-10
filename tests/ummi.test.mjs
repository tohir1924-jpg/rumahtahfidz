// Mengaji (metode Ummi): jalur BACA terpisah dari hafalan. Jilid 1..6 lalu Al-Qur'an.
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
  return { o, s1, sB };
}
const ummi = (s, extra = {}) => ({ student_id: s.id, date: TODAY, level_code: 'jilid_4', page_start: 22, page_end: 25, ...extra });

test('ummi: referensi 7 level berurutan Jilid 1..6 lalu Al-Qur\'an; wajib login', async () => {
  const { o } = await setup();
  assert.equal((await o.anon('GET', '/api/ummi/levels')).status, 401);
  const r = (await o.ust1('GET', '/api/ummi/levels')).body;
  assert.equal(r.items.length, 7);
  assert.deepEqual(r.items.map((x) => x.code), ['jilid_1', 'jilid_2', 'jilid_3', 'jilid_4', 'jilid_5', 'jilid_6', 'al_quran']);
  assert.equal(r.items[0].label, 'Ummi Jilid 1');
  assert.equal(r.items[6].label, "Al-Qur'an");
  assert.equal(r.items[6].page_count, null);
});

test('ummi: otorisasi — anonim 401, wali 403, santri halaqah lain 404', async () => {
  const { o, s1, sB } = await setup();
  assert.equal((await o.anon('POST', '/api/ummi', ummi(s1))).status, 401);
  assert.equal((await o.wali('POST', '/api/ummi', ummi(s1))).status, 403);
  assert.equal((await o.wali('GET', '/api/ummi')).status, 403);

test('ummi: validasi level, rentang halaman, batas halaman jilid, tanggal, dan nilai', async () => {
  const { o, s1 } = await setup();
  assert.ok(errs(await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_9' }))).level_code);
  assert.ok(errs(await o.admin('POST', '/api/ummi', ummi(s1, { page_start: 10, page_end: 5 }))).page_end);
  assert.ok(errs(await o.admin('POST', '/api/ummi', ummi(s1, { page_start: 38, page_end: 45 }))).page_end);
  assert.ok(errs(await o.admin('POST', '/api/ummi', ummi(s1, { date: '2099-01-01' }))).date);
  assert.ok(errs(await o.admin('POST', '/api/ummi', ummi(s1, { score_overall: 150 }))).score_overall);
  await o.admin('POST', '/api/ummi', ummi(s1, { page_start: 22, page_end: 25 }));
  assert.equal((await get(o.env, 'SELECT page_count FROM ummi_records')).page_count, 4);
});

test('ummi: Al-Qur\'an tidak dibatasi jumlah halaman', async () => {
  const { o, s1 } = await setup();
  const r = await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'al_quran', page_start: 500, page_end: 505 }));
  assert.equal(r.status, 201);
  assert.equal((await get(o.env, 'SELECT page_count FROM ummi_records')).page_count, 6);
});

test('ummi: duplikat persis ditolak 409, rentang/level berbeda diterima', async () => {
  const { o, s1 } = await setup();
  assert.equal((await o.admin('POST', '/api/ummi', ummi(s1))).status, 201);
  assert.equal((await o.admin('POST', '/api/ummi', ummi(s1))).status, 409);
  assert.equal((await o.admin('POST', '/api/ummi', ummi(s1, { page_start: 26, page_end: 30 }))).status, 201);
  assert.equal((await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_3' }))).status, 201);
});

test('ummi: koreksi wajib alasan dan tercatat di audit', async () => {
  const { o, s1 } = await setup();
  const id = (await o.admin('POST', '/api/ummi', ummi(s1))).body.id;
  assert.ok(errs(await o.admin('PATCH', `/api/ummi/${id}`, { score_overall: 90 })).reason);
  const r = await o.admin('PATCH', `/api/ummi/${id}`, { score_overall: 90, reason: 'Salah input nilai' });
  assert.equal(r.status, 200);
  assert.equal((await get(o.env, 'SELECT score_overall FROM ummi_records')).score_overall, 90);
  const log = await get(o.env, "SELECT reason FROM audit_logs WHERE action = 'ummi.update'");
  assert.equal(log.reason, 'Salah input nilai');
});

test('ummi: hapus bersifat lunak dan tidak lagi muncul di daftar', async () => {
  const { o, s1 } = await setup();
  const id = (await o.admin('POST', '/api/ummi', ummi(s1))).body.id;
  assert.equal((await o.admin('DELETE', `/api/ummi/${id}`, { reason: 'Catatan ganda' })).status, 200);
  assert.ok(await get(o.env, 'SELECT deleted_at FROM ummi_records WHERE id = ?', id));
  assert.equal((await o.admin('GET', '/api/ummi')).body.total, 0);
  assert.ok(await get(o.env, "SELECT 1 AS x FROM audit_logs WHERE action = 'ummi.delete'"));
});

test('ummi: scope ustaz, filter level & tanggal', async () => {
  const { o, s1, sB } = await setup();
  await o.admin('POST', '/api/ummi', ummi(s1, { level_code: 'jilid_2' }));
  await o.admin('POST', '/api/ummi', ummi(sB, { level_code: 'jilid_2' }));
  assert.equal((await o.ust1('GET', '/api/ummi')).body.total, 1);
  assert.equal((await o.admin('GET', '/api/ummi')).body.total, 2);
  assert.equal((await o.admin('GET', '/api/ummi?level_code=jilid_2')).body.total, 2);
  assert.equal((await o.admin('GET', '/api/ummi?level_code=jilid_5')).body.total, 0);
  assert.equal((await o.admin('GET', '/api/ummi?from=2026-11-13&to=2026-11-13')).body.total, 2);
  assert.equal((await o.admin('GET', '/api/ummi?from=2026-11-14')).body.total, 0);
  assert.equal((await o.admin('GET', '/api/ummi?level_code=ngawur')).status, 422);
});

test('ummi: jalur mengaji TIDAK mengubah capaian hafalan', async () => {
  const { o, s1 } = await setup();
  await o.admin('POST', '/api/ummi', ummi(s1));
  assert.equal((await all(o.env, 'SELECT * FROM memorization_records')).length, 0);
  assert.equal((await all(o.env, 'SELECT * FROM ummi_records')).length, 1);
});

  assert.equal((await o.ust1('POST', '/api/ummi', ummi(sB))).status, 404);
  assert.equal((await o.ust1('POST', '/api/ummi', ummi(s1))).status, 201);
  assert.equal((await get(o.env, 'SELECT teacher_id FROM ummi_records')).teacher_id, o.t1.id);
});
