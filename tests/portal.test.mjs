// Portal wali (guardian): HANYA BACA data anak sendiri. Uji positif, negatif, dan batas (IDOR).
import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { get, run } from './helpers.mjs';

// Siapkan wali tertaut + satu anak di halaqah A, plus aktivitas (absensi, hafalan, ummi).
async function setup() {
  const o = await org({ capacity: 5 });
  const child = await mkStudent(o.admin, { group_id: o.gA.id, full_name: 'Anak Wali' });
  const other = await mkStudent(o.admin, { group_id: o.gA.id, full_name: 'Anak Lain' });
  const waliId = (await get(o.env, "SELECT id FROM users WHERE username = 'wali'")).id;
  await run(o.env, 'UPDATE guardians SET user_id = ? WHERE id = ?', waliId, child.guardian_id);

  const today = '2026-11-13';
  await o.admin('PUT', '/api/attendance/sheet', { group_id: o.gA.id, date: today, records: [
    { student_id: child.id, status: 'hadir' }, { student_id: other.id, status: 'alpa' },
  ] });
  await o.ust1('POST', '/api/memorization/ziyadah', { student_id: child.id, date: today, surah_id: 1, ayah_start: 1, ayah_end: 5, score_overall: 90 });
  await o.ust1('POST', '/api/ummi', { student_id: child.id, date: today, level_code: 'jilid_1', page_start: 1, page_end: 2, score_overall: 80 });
  return { o, child, other };
}

test('portal: daftar & profil anak hanya milik wali yang login (positif)', async () => {
  const { o, child } = await setup();
  const list = await o.wali('GET', '/api/portal/children');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items.map((c) => c.id), [child.id]);
  assert.equal(list.body.items[0].group_name, 'Halaqah A');

  const detail = await o.wali('GET', `/api/portal/children/${child.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.full_name, 'Anak Wali');
  assert.ok(Array.isArray(detail.body.schedules));
});

test('portal: anak di luar hak wali dijawab 404 (negatif/IDOR)', async () => {
  const { o, other } = await setup();
  for (const p of ['', '/attendance', '/memorization', '/ummi']) {
    assert.equal((await o.wali('GET', `/api/portal/children/${other.id}${p}`)).status, 404, p);
  }
});

test('portal: dashboard wali memuat ringkasan anak (kehadiran, hafalan, mengaji)', async () => {
  const { o, child } = await setup();
  const r = await o.wali('GET', '/api/portal/dashboard');
  assert.equal(r.status, 200);
  const c = r.body.children.find((x) => x.id === child.id);
  assert.ok(c, 'anak wali ada di dashboard');
  assert.equal(c.attendance.total, 1);
  assert.equal(c.attendance.present, 1);
  assert.equal(c.attendance.present_percent, 100);
  assert.equal(c.memorized.ayat, 5);
  assert.equal(c.ummi.level_code, 'jilid_1');
});

test('portal: absensi, hafalan, dan ummi anak dapat dibaca wali', async () => {
  const { o, child } = await setup();
  const a = await o.wali('GET', `/api/portal/children/${child.id}/attendance`);
  assert.equal(a.status, 200);
  assert.equal(a.body.summary.hadir, 1);
  const m = await o.wali('GET', `/api/portal/children/${child.id}/memorization`);
  assert.equal(m.body.memorized.ayat, 5);
  assert.equal(m.body.last_ziyadah.ayah_end, 5);
  const u = await o.wali('GET', `/api/portal/children/${child.id}/ummi`);
  assert.equal(u.body.progress.current.code, 'jilid_1');
  assert.equal(u.body.records.length, 1);
  assert.equal((await o.wali('GET', `/api/portal/children/${child.id}/attendance?from=2026-13-99`)).status, 422);
});

test('portal: staf & anonim tidak boleh memakai portal wali', async () => {
  const { o, child } = await setup();
  assert.equal((await o.anon('GET', '/api/portal/children')).status, 401);
  for (const who of [o.admin, o.ust1]) {
    assert.equal((await who('GET', '/api/portal/children')).status, 403);
    assert.equal((await who('GET', `/api/portal/children/${child.id}`)).status, 403);
    assert.equal((await who('GET', '/api/portal/dashboard')).status, 403);
  }
});

test('portal: wali tidak punya endpoint tulis (semua mutasi 405/403)', async () => {
  const { o, child } = await setup();
  assert.equal((await o.wali('POST', '/api/portal/children', { full_name: 'X' })).status, 405);
  assert.equal((await o.wali('DELETE', `/api/portal/children/${child.id}`)).status, 405);
});
