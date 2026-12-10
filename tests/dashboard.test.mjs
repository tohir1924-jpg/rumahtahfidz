import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, createUser, call, login, run, get } from './helpers.mjs';

const D = '2026-11-13';

// Skenario:
//  Halaqah A (ustaz T1): S1 hadir, S2 terlambat, S3 sakit; S7 nonaktif (tidak dihitung)
//  Halaqah B (ustaz T2): S4 hadir, S5 alpa
//  S6 aktif tapi belum ditempatkan di halaqah mana pun
async function scenario() {
  const env = makeEnv();
  const admin = await createUser(env, { username: 'admin', role: 'admin' });
  const u1 = await createUser(env, { username: 'ustaz1', role: 'teacher' });
  const u2 = await createUser(env, { username: 'ustaz2', role: 'teacher' });
  await createUser(env, { username: 'ustaz3_tanpa_data', role: 'teacher' });
  await createUser(env, { username: 'wali', role: 'guardian' });

  const t1 = (await run(env, 'INSERT INTO teachers (user_id, full_name) VALUES (?, ?)', u1.id, 'Ustaz Satu')).meta.last_row_id;
  const t2 = (await run(env, 'INSERT INTO teachers (user_id, full_name) VALUES (?, ?)', u2.id, 'Ustaz Dua')).meta.last_row_id;
  const guardian = (await run(env, "INSERT INTO guardians (full_name) VALUES ('Wali')")).meta.last_row_id;
  const gA = (await run(env, "INSERT INTO halaqah_groups (name, teacher_id) VALUES ('Halaqah A', ?)", t1)).meta.last_row_id;
  const gB = (await run(env, "INSERT INTO halaqah_groups (name, teacher_id) VALUES ('Halaqah B', ?)", t2)).meta.last_row_id;

  const student = async (nis, status = 'active') =>
    (await run(env, `INSERT INTO students (nis, full_name, gender, guardian_id, status) VALUES (?, ?, 'L', ?, ?)`, nis, `Santri ${nis}`, guardian, status)).meta.last_row_id;
  const S = {};
  for (const n of ['1', '2', '3', '4', '5', '6']) S[n] = await student(n);
  S['7'] = await student('7', 'inactive');

  const assign = (s, g) => run(env, "INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?, ?, '2026-01-01')", s, g);
  for (const n of ['1', '2', '3', '7']) await assign(S[n], gA);
  for (const n of ['4', '5']) await assign(S[n], gB);

  const sessA = (await run(env, 'INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, ?)', gA, D)).meta.last_row_id;
  const sessB = (await run(env, 'INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, ?)', gB, D)).meta.last_row_id;
  const att = (sess, s, st) => run(env, 'INSERT INTO attendance_records (session_id, student_id, status) VALUES (?, ?, ?)', sess, s, st);
  await att(sessA, S['1'], 'hadir'); await att(sessA, S['2'], 'terlambat'); await att(sessA, S['3'], 'sakit');
  await att(sessB, S['4'], 'hadir'); await att(sessB, S['5'], 'alpa');

  const zi = (s, t) => run(env, `INSERT INTO memorization_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count) VALUES (?, ?, ?, 1, 1, 3, 3)`, s, t, D);
  await zi(S['1'], t1); await zi(S['4'], t2);
  await run(env, `INSERT INTO murajaah_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count) VALUES (?, ?, ?, 114, 1, 6, 6)`, S['2'], t1, D);
  await run(env, `INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, juz_number, status) VALUES (?, ?, ?, 'juz', 30, 'lulus')`, S['5'], t2, D);
  // catatan terhapus (soft delete) tidak boleh dihitung
  await run(env, `INSERT INTO memorization_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count, deleted_at) VALUES (?, ?, ?, 1, 4, 5, 2, '2026-11-13T00:00:00.000Z')`, S['1'], t1, D);

  return { env, gA, gB, S };
}

test('dashboard: akses — tanpa login 401, wali 403', async () => {
  const { env } = await scenario();
  assert.equal((await call(env, 'GET', '/api/dashboard')).status, 401);
  const w = await login(env, 'wali');
  assert.equal((await call(env, 'GET', '/api/dashboard', { cookie: w.cookie })).status, 403);
});

test('dashboard admin: angka tepat untuk seluruh halaqah', async () => {
  const { env } = await scenario();
  const { cookie } = await login(env, 'admin');
  const r = await call(env, 'GET', `/api/dashboard?date=${D}`, { cookie });
  assert.equal(r.status, 200);
  const s = r.body.stats;
  assert.equal(r.body.scope, 'all');
  assert.equal(s.students_active, 6, 'S1..S6 aktif; S7 nonaktif tidak dihitung');
  assert.equal(s.teachers_active, 2);
  assert.equal(s.groups, 2);
  assert.deepEqual(
    { hadir: s.attendance.hadir, terlambat: s.attendance.terlambat, izin: s.attendance.izin, sakit: s.attendance.sakit, alpa: s.attendance.alpa },
    { hadir: 2, terlambat: 1, izin: 0, sakit: 1, alpa: 1 },
  );
  assert.equal(s.attendance.total_filled, 5);
  assert.equal(s.attendance.present_percent, 60);
  assert.equal(s.attendance.not_filled, 0, 'S1..S5 sudah terisi; S6 tidak punya halaqah sehingga tidak ikut dihitung');
  assert.deepEqual(s.submissions, { ziyadah: 2, murajaah: 1, tasmi: 1 }, 'catatan soft-delete tidak dihitung');
  assert.deepEqual(r.body.groups.map((g) => g.name), ['Halaqah A', 'Halaqah B']);
});

test('dashboard admin dengan filter halaqah', async () => {
  const { env, gB } = await scenario();
  const { cookie } = await login(env, 'admin');
  const r = await call(env, 'GET', `/api/dashboard?date=${D}&group_id=${gB}`, { cookie });
  const s = r.body.stats;
  assert.equal(r.body.group_id, gB);
  assert.equal(s.students_active, 2);
  assert.equal(s.groups, 1);
  assert.equal(s.teachers_active, null);
  assert.equal(s.attendance.total_filled, 2);
  assert.equal(s.attendance.present_percent, 50);
  assert.deepEqual(s.submissions, { ziyadah: 1, murajaah: 0, tasmi: 1 });
});

test('dashboard ustaz: hanya data halaqah miliknya', async () => {
  const { env } = await scenario();
  const { cookie } = await login(env, 'ustaz1');
  const r = await call(env, 'GET', `/api/dashboard?date=${D}`, { cookie });
  const s = r.body.stats;
  assert.equal(r.body.scope, 'own');
  assert.equal(s.students_active, 3, 'S1..S3 (S7 nonaktif tidak dihitung)');
  assert.equal(s.teachers_active, null);
  assert.equal(s.groups, 1);
  assert.equal(s.attendance.total_filled, 3);
  assert.equal(s.attendance.present_percent, 66.7);
  assert.equal(s.attendance.alpa, 0);
  assert.deepEqual(s.submissions, { ziyadah: 1, murajaah: 1, tasmi: 0 });
  assert.deepEqual(r.body.groups.map((g) => g.name), ['Halaqah A'], 'daftar halaqah di filter hanya miliknya');
});

test('IDOR: ustaz tidak bisa melihat halaqah ustaz lain lewat group_id (404, bukan 403)', async () => {
  const { env, gA, gB } = await scenario();
  const { cookie } = await login(env, 'ustaz1');
  assert.equal((await call(env, 'GET', `/api/dashboard?date=${D}&group_id=${gB}`, { cookie })).status, 404);
  assert.equal((await call(env, 'GET', `/api/dashboard?date=${D}&group_id=${gA}`, { cookie })).status, 200);
  assert.equal((await call(env, 'GET', `/api/dashboard?group_id=999999`, { cookie })).status, 404);
  assert.equal((await call(env, 'GET', `/api/dashboard?group_id=abc`, { cookie })).status, 422);
  assert.equal((await call(env, 'GET', `/api/dashboard?group_id=1%20OR%201=1`, { cookie })).status, 422);
});

test('ustaz yang belum ditautkan ke data pengajar tidak melihat apa pun', async () => {
  const { env } = await scenario();
  const { cookie } = await login(env, 'ustaz3_tanpa_data');
  const r = await call(env, 'GET', `/api/dashboard?date=${D}`, { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.body.stats.students_active, 0);
  assert.equal(r.body.stats.attendance.total_filled, 0);
  assert.deepEqual(r.body.groups, []);
});

test('dashboard: tanggal tanpa data -> nol, persen null, belum diisi = santri di halaqah', async () => {
  const { env } = await scenario();
  const { cookie } = await login(env, 'ustaz1');
  const r = await call(env, 'GET', '/api/dashboard?date=2026-11-14', { cookie });
  const a = r.body.stats.attendance;
  assert.equal(a.total_filled, 0);
  assert.equal(a.present_percent, null);
  assert.equal(a.not_filled, 3);
  assert.deepEqual(r.body.stats.submissions, { ziyadah: 0, murajaah: 0, tasmi: 0 });
});

test('dashboard: tanggal default = hari ini di Asia/Jakarta, dan validasi tanggal', async () => {
  const { env } = await scenario();
  const { cookie } = await login(env, 'admin');
  env.setTime('2026-11-13T18:30:00.000Z'); // 14 Nov 01:30 WIB
  assert.equal((await call(env, 'GET', '/api/dashboard', { cookie })).body.date, '2026-11-14');
  env.setTime('2026-11-13T16:59:00.000Z'); // 13 Nov 23:59 WIB
  assert.equal((await call(env, 'GET', '/api/dashboard', { cookie })).body.date, '2026-11-13');
  for (const bad of ['2026-02-30', '13-11-2026', 'kemarin', '2026-11-13;DROP']) {
    assert.equal((await call(env, 'GET', `/api/dashboard?date=${encodeURIComponent(bad)}`, { cookie })).status, 422, bad);
  }
});

test('dashboard: penempatan yang sudah berakhir tidak dihitung pada tanggal sesudahnya', async () => {
  const { env, S } = await scenario();
  await run(env, "UPDATE student_group_assignments SET end_date = '2026-06-30' WHERE student_id = ?", S['3']);
  const { cookie } = await login(env, 'ustaz1');
  const r = await call(env, 'GET', `/api/dashboard?date=${D}`, { cookie });
  assert.equal(r.body.stats.students_active, 2);
  const before = await call(env, 'GET', '/api/dashboard?date=2026-03-01', { cookie });
  assert.equal(before.body.stats.students_active, 3, 'sebelum berakhir masih dihitung');
  assert.equal((await get(env, 'SELECT COUNT(*) c FROM student_group_assignments')).c, 6);
});
