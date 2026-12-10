import test from 'node:test';
import assert from 'node:assert/strict';
import { org } from './master-helpers.mjs';
import { get, all } from './helpers.mjs';

const body = (o, extra = {}) => ({ group_id: o.gA.id, day_of_week: 1, start_time: '16:00', end_time: '17:30', subject: 'Ziyadah', ...extra });

test('jadwal: otorisasi — hanya admin menulis; ustaz membaca; wali/anonim ditolak', async () => {
  const o = await org();
  const s = (await o.admin('POST', '/api/schedules', body(o))).body;
  assert.equal((await o.anon('GET', '/api/schedules')).status, 401);
  assert.equal((await o.wali('GET', '/api/schedules')).status, 403);
  assert.equal((await o.ust1('POST', '/api/schedules', body(o, { day_of_week: 2 }))).status, 403);
  assert.equal((await o.ust1('PATCH', `/api/schedules/${s.id}`, { subject: 'X' })).status, 403);
  assert.equal((await o.ust1('DELETE', `/api/schedules/${s.id}`)).status, 403);
  assert.equal((await o.ust1('GET', '/api/schedules')).status, 200);
});

test('jadwal: buat — pengajar bawaan = pengajar halaqah; validasi lengkap', async () => {
  const o = await org();
  const ok = await o.admin('POST', '/api/schedules', body(o));
  assert.equal(ok.status, 201);
  assert.deepEqual([ok.body.teacher_name, ok.body.group_name, ok.body.start_time, ok.body.is_active], ['Ustaz Satu', 'Halaqah A', '16:00', true]);
  const bad = async (patch) => (await o.admin('POST', '/api/schedules', body(o, patch))).body.error?.details;
  assert.equal((await o.admin('POST', '/api/schedules', {})).status, 422);
  assert.ok((await bad({ day_of_week: 0 })).day_of_week);
  assert.ok((await bad({ day_of_week: 8 })).day_of_week);
  assert.ok((await bad({ start_time: '4pm' })).start_time);
  assert.ok((await bad({ start_time: '24:00' })).start_time);
  assert.ok((await bad({ start_time: '16:60' })).start_time);
  assert.ok((await bad({ day_of_week: 2, start_time: '17:00', end_time: '16:00' })).end_time);
  assert.ok((await bad({ day_of_week: 2, start_time: '17:00', end_time: '17:00' })).end_time);
  assert.ok((await bad({ day_of_week: 2, effective_from: '2026-12-01', effective_until: '2026-11-01' })).effective_until);
  assert.ok((await bad({ group_id: 99999 })).group_id);
  assert.ok((await bad({ teacher_id: 99999 })).teacher_id);
  assert.equal((await all(o.env, 'SELECT id FROM schedules')).length, 1, 'hanya yang valid yang tersimpan');
});

test('jadwal: bentrok pengajar/halaqah ditolak; berdempetan, hari lain, dan masa berlaku terpisah diizinkan', async () => {
  const o = await org();
  assert.equal((await o.admin('POST', '/api/schedules', body(o))).status, 201); // A senin 16:00-17:30 (t1)
  const teacherClash = await o.admin('POST', '/api/schedules', { group_id: o.gB.id, teacher_id: o.t1.id, day_of_week: 1, start_time: '17:00', end_time: '18:00' });
  assert.equal(teacherClash.status, 409);
  assert.match(teacherClash.body.error.message, /Pengajar sudah memiliki jadwal/);
  const groupClash = await o.admin('POST', '/api/schedules', { group_id: o.gA.id, teacher_id: o.t2.id, day_of_week: 1, start_time: '15:00', end_time: '16:30' });
  assert.equal(groupClash.status, 409);
  assert.match(groupClash.body.error.message, /Halaqah sudah memiliki jadwal/);
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { start_time: '17:30', end_time: '18:30' }))).status, 201, 'berdempetan (selesai = mulai) boleh');
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { day_of_week: 2 }))).status, 201, 'hari lain boleh');
  // masa berlaku terpisah
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { day_of_week: 3, effective_from: '2026-01-01', effective_until: '2026-06-30' }))).status, 201);
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { day_of_week: 3, effective_from: '2026-07-01' }))).status, 201, 'tidak beririsan');
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { day_of_week: 3, effective_from: '2026-06-01', effective_until: '2026-07-15' }))).status, 409, 'beririsan');
  // jadwal nonaktif tidak memicu bentrok
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { day_of_week: 4, is_active: false }))).status, 201);
  assert.equal((await o.admin('POST', '/api/schedules', body(o, { day_of_week: 4 }))).status, 201);
});

test('jadwal: ubah (bentrok mengecualikan diri sendiri), nonaktifkan, hapus lunak, audit', async () => {
  const o = await org();
  const a = (await o.admin('POST', '/api/schedules', body(o))).body;
  const b = (await o.admin('POST', '/api/schedules', body(o, { start_time: '18:00', end_time: '19:00' }))).body;
  assert.equal((await o.admin('PATCH', `/api/schedules/${a.id}`, { subject: 'Murajaah', end_time: '17:45' })).body.subject, 'Murajaah');
  assert.equal((await o.admin('PATCH', `/api/schedules/${a.id}`, { end_time: '18:30' })).status, 409, 'melewati jadwal b');
  assert.equal((await o.admin('PATCH', `/api/schedules/${a.id}`, { end_time: '15:00' })).status, 422, 'selesai sebelum mulai');
  assert.equal((await o.admin('PATCH', `/api/schedules/${b.id}`, { teacher_id: o.t2.id })).body.teacher_name, 'Ustaz Dua');
  assert.equal((await o.admin('PATCH', `/api/schedules/${b.id}`, { teacher_id: null })).body.teacher_name, 'Ustaz Satu', 'kosong = kembali ke pengajar halaqah');
  assert.equal((await o.admin('PATCH', `/api/schedules/${a.id}`, {})).status, 422);
  assert.equal((await o.admin('PATCH', `/api/schedules/${a.id}`, { is_active: false })).body.is_active, false);
  assert.equal((await o.admin('PATCH', `/api/schedules/${a.id}`, { is_active: true })).body.is_active, true);
  assert.equal((await o.admin('DELETE', `/api/schedules/${a.id}`)).status, 200);
  assert.equal((await o.admin('GET', `/api/schedules/${a.id}`)).status, 404);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM schedules WHERE id = ? AND deleted_at IS NOT NULL', a.id)).c, 1);
  assert.equal((await o.admin('POST', '/api/schedules', body(o))).status, 201, 'slot yang dihapus bebas dipakai lagi');
  const acts = (await all(o.env, "SELECT action FROM audit_logs WHERE entity_type='schedule'")).map((r) => r.action);
  for (const x of ['schedule.create', 'schedule.update', 'schedule.delete']) assert.ok(acts.includes(x), x);
});

test('jadwal: filter daftar (halaqah/pengajar/hari) dan urutan hari lalu jam', async () => {
  const o = await org();
  await o.admin('POST', '/api/schedules', body(o, { day_of_week: 3, start_time: '09:00', end_time: '10:00' }));
  await o.admin('POST', '/api/schedules', { group_id: o.gB.id, day_of_week: 1, start_time: '15:00', end_time: '16:00' });
  await o.admin('POST', '/api/schedules', body(o, { day_of_week: 1, start_time: '08:00', end_time: '09:00' }));
  const q = async (qs) => (await o.admin('GET', `/api/schedules${qs}`)).body.items.map((s) => `${s.day_of_week}-${s.start_time}-${s.group_name}`);
  assert.deepEqual(await q(''), ['1-08:00-Halaqah A', '1-15:00-Halaqah B', '3-09:00-Halaqah A']);
  assert.deepEqual(await q(`?group_id=${o.gB.id}`), ['1-15:00-Halaqah B']);
  assert.deepEqual(await q(`?teacher_id=${o.t1.id}`), ['1-08:00-Halaqah A', '3-09:00-Halaqah A']);
  assert.deepEqual(await q('?day=3'), ['3-09:00-Halaqah A']);
  for (const bad of ['?day=0', '?day=8', '?group_id=abc', '?teacher_id=1;DROP']) assert.equal((await o.admin('GET', `/api/schedules${bad}`)).status, 422, bad);
});

test('jadwal: scope ustaz — halaqah miliknya + jadwal yang ia ampu sebagai pengganti; lainnya 404', async () => {
  const o = await org();
  const own = (await o.admin('POST', '/api/schedules', body(o))).body; // A (t1)
  const other = (await o.admin('POST', '/api/schedules', { group_id: o.gB.id, day_of_week: 2, start_time: '10:00', end_time: '11:00' })).body; // B (t2)
  const subst = (await o.admin('POST', '/api/schedules', { group_id: o.gB.id, teacher_id: o.t1.id, day_of_week: 3, start_time: '10:00', end_time: '11:00' })).body; // B, diampu t1
  const ids = (await o.ust1('GET', '/api/schedules')).body.items.map((s) => s.id).sort();
  assert.deepEqual(ids, [own.id, subst.id].sort());
  assert.equal((await o.ust1('GET', `/api/schedules/${own.id}`)).status, 200);
  assert.equal((await o.ust1('GET', `/api/schedules/${subst.id}`)).status, 200);
  assert.equal((await o.ust1('GET', `/api/schedules/${other.id}`)).status, 404);
  assert.equal((await o.ust2('GET', `/api/schedules/${own.id}`)).status, 404);
  assert.equal((await o.admin('GET', '/api/schedules')).body.items.length, 3);
  assert.equal((await o.ust1('GET', `/api/schedules?group_id=${o.gB.id}&day=2`)).body.items.length, 0, 'filter tidak membocorkan jadwal orang lain');
});
