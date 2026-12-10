import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { get, all } from './helpers.mjs';

const TODAY = '2026-11-13'; // Jumat (hari ISO 5) menurut jam uji
async function setup(capacity = 5) {
  const o = await org({ capacity });
  const s1 = await mkStudent(o.admin, { group_id: o.gA.id });
  const s2 = await mkStudent(o.admin, { group_id: o.gA.id });
  const s3 = await mkStudent(o.admin, { group_id: o.gA.id });
  const sB = await mkStudent(o.admin, { group_id: o.gB.id });
  return { o, s1, s2, s3, sB };
}
const save = (api, o, extra = {}) => api('PUT', '/api/attendance/sheet', { group_id: o.gA.id, date: TODAY, ...extra });
const recs = (...pairs) => pairs.map(([s, status, note]) => ({ student_id: s.id, status, ...(note ? { note } : {}) }));

test('absensi: otorisasi dan scope — anonim 401, wali 403, ustaz lain 404 (bukan 403)', async () => {
  const { o, s1 } = await setup();
  const url = `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}`;
  assert.equal((await o.anon('GET', url)).status, 401);
  assert.equal((await o.wali('GET', url)).status, 403);
  assert.equal((await o.wali('PUT', '/api/attendance/sheet', {})).status, 403);
  assert.equal((await o.ust2('GET', url)).status, 404);
  assert.equal((await save(o.ust2, o, { records: recs([s1, 'hadir']) })).status, 404);
  assert.equal((await o.ust1('GET', url)).status, 200);
  assert.equal((await o.admin('GET', url)).status, 200);
  assert.equal((await o.admin('GET', '/api/attendance/sheet?group_id=999999')).status, 404);
  assert.equal(await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_sessions').then((r) => r.c), 0);
});

test('absensi: lembar memuat anggota halaqah saja, belum ada status', async () => {
  const { o, s1, s2, s3, sB } = await setup();
  const r = (await o.ust1('GET', `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}`)).body;
  assert.deepEqual(r.students.map((s) => s.id).sort(), [s1.id, s2.id, s3.id].sort());
  assert.ok(!r.students.some((s) => s.id === sB.id));
  assert.ok(r.students.every((s) => s.status === null));
  assert.equal(r.session, null);
  assert.equal(r.needs_schedule, false);
});

test('absensi: simpan massal, tanpa duplikat, simpan ulang identik = tanpa perubahan', async () => {
  const { o, s1, s2, s3 } = await setup();
  const body = { records: recs([s1, 'hadir'], [s2, 'sakit', 'demam'], [s3, 'terlambat']), topic: 'Ziyadah Juz 30' };
  const a = await save(o.ust1, o, body);
  assert.equal(a.status, 201);
  assert.deepEqual([a.body.inserted, a.body.corrected], [3, 0]);
  const b = await save(o.ust1, o, body);
  assert.equal(b.status, 200);
  assert.deepEqual([b.body.inserted, b.body.corrected, b.body.unchanged], [0, 0, 3]);
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_sessions')).c, 1);
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_records')).c, 3);
  const sheet = (await o.ust1('GET', `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}`)).body;
  assert.equal(sheet.session.topic, 'Ziyadah Juz 30');
  assert.deepEqual(sheet.students.map((s) => s.status).sort(), ['hadir', 'sakit', 'terlambat']);
  assert.equal(sheet.students.find((s) => s.id === s2.id).note, 'demam');
});

test('absensi: dua penyimpanan bersamaan tidak membuat sesi/catatan ganda', async () => {
  const { o, s1, s2, s3 } = await setup();
  const body = { records: recs([s1, 'hadir'], [s2, 'hadir'], [s3, 'hadir']) };
  const rs = await Promise.all([save(o.ust1, o, body), save(o.admin, o, body), save(o.ust1, o, body)]);
  assert.ok(rs.every((r) => [200, 201].includes(r.status)), JSON.stringify(rs.map((r) => r.body)));
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_sessions')).c, 1);
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_records')).c, 3);
});

test('absensi: validasi — status, duplikat, santri luar halaqah, tanggal depan, kosong', async () => {
  const { o, s1, s2, sB } = await setup();
  const d = async (extra) => { const r = await save(o.ust1, o, extra); assert.equal(r.status, 422, JSON.stringify(r.body)); return r.body.error.details || {}; };
  await d({ records: [] });
  await d({});
  await d({ records: [{ student_id: s1.id, status: 'bolos' }] });
  await d({ records: [{ status: 'hadir' }] });
  await d({ records: recs([s1, 'hadir'], [s1, 'alpa']) });
  assert.ok((await d({ records: recs([sB, 'hadir']) })).records, 'santri halaqah lain ditolak');
  assert.ok((await d({ records: recs([s1, 'hadir']), date: '2026-11-14' })).date, 'tanggal depan ditolak');
  assert.ok((await d({ records: recs([s1, 'hadir']), date: '2026-02-30' })).date);
  await d({ records: [{ student_id: s1.id, status: 'hadir', note: 'x'.repeat(300) }] });
  await d({ records: Array.from({ length: 201 }, () => ({ student_id: s1.id, status: 'hadir' })) });
  // satu baris buruk membatalkan seluruhnya (atomik)
  await d({ records: recs([s1, 'hadir'], [sB, 'hadir']) });
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_sessions')).c, 0);
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_records')).c, 0);
  void s2;
});

test('absensi: koreksi wajib alasan, tercatat di audit (sebelum/sesudah), tidak menduplikasi', async () => {
  const { o, s1, s2 } = await setup();
  await save(o.ust1, o, { records: recs([s1, 'alpa'], [s2, 'hadir']) });
  const noReason = await save(o.ust1, o, { records: recs([s1, 'izin'], [s2, 'hadir']) });
  assert.equal(noReason.status, 422);
  assert.ok(noReason.body.error.details.reason);
  assert.equal((await get(o.env, 'SELECT status FROM attendance_records WHERE student_id = ?', s1.id)).status, 'alpa', 'tidak berubah tanpa alasan');
  const ok = await save(o.ust1, o, { records: recs([s1, 'izin', 'surat orang tua'], [s2, 'hadir']), reason: 'Orang tua mengirim surat izin' });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.corrected, ok.body.unchanged], [1, 1]);
  const row = await get(o.env, 'SELECT * FROM attendance_records WHERE student_id = ?', s1.id);
  assert.deepEqual([row.status, row.note], ['izin', 'surat orang tua']);
  const [log] = await all(o.env, "SELECT * FROM audit_logs WHERE action = 'attendance.correct'");
  assert.equal(log.entity_id, row.id);
  assert.equal(log.reason, 'Orang tua mengirim surat izin');
  assert.equal(JSON.parse(log.before_json).status, 'alpa');
  assert.equal(JSON.parse(log.after_json).status, 'izin');
  assert.ok(log.user_id);
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM attendance_records')).c, 2);
});

test('absensi: santri yang belum diisi dapat ditambahkan kemudian tanpa alasan', async () => {
  const { o, s1, s2, s3 } = await setup();
  await save(o.ust1, o, { records: recs([s1, 'hadir']) });
  const r = await save(o.ust1, o, { records: recs([s1, 'hadir'], [s2, 'alpa'], [s3, 'hadir']) });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.inserted, r.body.corrected], [2, 0]);
  assert.equal((await all(o.env, "SELECT * FROM audit_logs WHERE action = 'attendance.correct'")).length, 0);
});

test('absensi: jadwal — hari berjadwal wajib memilih sesi; jadwal salah hari/halaqah ditolak', async () => {
  const { o, s1, s2 } = await setup();
  const fri = (await o.admin('POST', '/api/schedules', { group_id: o.gA.id, day_of_week: 5, start_time: '07:00', end_time: '08:00', subject: 'Ziyadah' })).body;
  const mon = (await o.admin('POST', '/api/schedules', { group_id: o.gA.id, day_of_week: 1, start_time: '07:00', end_time: '08:00' })).body;
  const sheet = (await o.ust1('GET', `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}`)).body;
  assert.equal(sheet.needs_schedule, true);
  assert.deepEqual(sheet.schedules.map((x) => x.id), [fri.id]);
  assert.deepEqual(sheet.students, []);
  const noSched = await save(o.ust1, o, { records: recs([s1, 'hadir']) });
  assert.equal(noSched.status, 422);
  assert.ok(noSched.body.error.details.schedule_id);
  assert.equal((await save(o.ust1, o, { records: recs([s1, 'hadir']), schedule_id: mon.id })).status, 422, 'jadwal hari lain');
  const ok = await save(o.ust1, o, { records: recs([s1, 'hadir'], [s2, 'hadir']), schedule_id: fri.id });
  assert.equal(ok.status, 201);
  const s = await get(o.env, 'SELECT * FROM attendance_sessions');
  assert.equal(s.schedule_id, fri.id);
  const again = (await o.ust1('GET', `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}&schedule_id=${fri.id}`)).body;
  assert.equal(again.students.filter((x) => x.status === 'hadir').length, 2);
  const other = await o.admin('POST', '/api/schedules', { group_id: o.gB.id, day_of_week: 5, start_time: '09:00', end_time: '10:00' });
  assert.equal((await save(o.admin, o, { records: recs([s1, 'hadir']), schedule_id: other.body.id })).status, 422, 'jadwal halaqah lain');
});

test('absensi: ustaz pengganti hanya boleh lewat jadwal yang ia ampu', async () => {
  const { o, s1 } = await setup();
  const sc = (await o.admin('POST', '/api/schedules', { group_id: o.gA.id, teacher_id: o.t2.id, day_of_week: 5, start_time: '07:00', end_time: '08:00' })).body;
  assert.equal((await o.ust2('GET', `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}`)).status, 404);
  assert.equal((await o.ust2('GET', `/api/attendance/sheet?group_id=${o.gA.id}&date=${TODAY}&schedule_id=${sc.id}`)).status, 200);
  assert.equal((await save(o.ust2, o, { records: recs([s1, 'hadir']), schedule_id: sc.id })).status, 201);
  const sess = await get(o.env, 'SELECT teacher_id FROM attendance_sessions');
  assert.equal(sess.teacher_id, o.t2.id, 'sesi dicatat atas nama pengajar pengganti');
});

test('absensi: anggota dihitung menurut riwayat penempatan pada tanggal itu', async () => {
  const { o, s1, s2 } = await setup();
  o.env.setTime('2026-11-16T07:00:00.000Z'); // Senin
  assert.equal((await o.admin('POST', `/api/groups/${o.gB.id}/members`, { student_id: s1.id })).status, 201);
  const rosterIds = async (g, date) => (await o.admin('GET', `/api/attendance/sheet?group_id=${g.id}&date=${date}`)).body.students.map((s) => s.id);
  assert.ok((await rosterIds(o.gA, '2026-11-13')).includes(s1.id), 'masih anggota A pada 13 Nov');
  assert.ok(!(await rosterIds(o.gA, '2026-11-16')).includes(s1.id));
  assert.ok((await rosterIds(o.gB, '2026-11-16')).includes(s1.id));
  assert.ok(!(await rosterIds(o.gB, '2026-11-13')).includes(s1.id));
  const r = await o.admin('PUT', '/api/attendance/sheet', { group_id: o.gA.id, date: '2026-11-16', records: recs([s1, 'hadir']) });
  assert.equal(r.status, 422, 'santri yang sudah pindah tidak bisa diabsen di halaqah lama');
  assert.equal((await o.admin('PUT', '/api/attendance/sheet', { group_id: o.gA.id, date: '2026-11-13', records: recs([s1, 'hadir'], [s2, 'hadir']) })).status, 201, 'isi susulan hari lampau');
});

test('absensi: daftar sesi dengan hitungan status dan scope ustaz', async () => {
  const { o, s1, s2, s3, sB } = await setup();
  await save(o.ust1, o, { records: recs([s1, 'hadir'], [s2, 'alpa'], [s3, 'terlambat']) });
  await o.ust2('PUT', '/api/attendance/sheet', { group_id: o.gB.id, date: TODAY, records: recs([sB, 'hadir']) });
  const mine = (await o.ust1('GET', '/api/attendance/sessions')).body;
  assert.equal(mine.total, 1);
  assert.deepEqual([mine.items[0].hadir, mine.items[0].alpa, mine.items[0].terlambat, mine.items[0].total], [1, 1, 1, 3]);
  assert.equal((await o.admin('GET', '/api/attendance/sessions')).body.total, 2);
  assert.equal((await o.admin('GET', `/api/attendance/sessions?group_id=${o.gB.id}&from=${TODAY}&to=${TODAY}`)).body.total, 1);
  assert.equal((await o.admin('GET', '/api/attendance/sessions?from=bukan')).status, 422);
});

test('absensi: riwayat santri — ringkasan persen hadir dan IDOR', async () => {
  const { o, s1, sB } = await setup();
  o.env.setTime('2026-11-14T07:00:00.000Z');
  await save(o.ust1, o, { records: recs([s1, 'hadir']) });
  o.env.setTime('2026-11-17T07:00:00.000Z');
  for (const [d, st] of [['2026-11-16', 'terlambat'], ['2026-11-17', 'alpa']]) {
    await o.ust1('PUT', '/api/attendance/sheet', { group_id: o.gA.id, date: d, records: recs([s1, st]) });
  }
  const h = (await o.ust1('GET', `/api/attendance/students/${s1.id}`)).body;
  assert.deepEqual([h.summary.total, h.summary.hadir, h.summary.terlambat, h.summary.alpa], [3, 1, 1, 1]);
  assert.equal(h.summary.present_percent, 66.7);
  assert.equal(h.items[0].session_date, '2026-11-17');
  assert.equal((await o.ust1('GET', `/api/attendance/students/${sB.id}`)).status, 404);
  assert.equal((await o.admin('GET', `/api/attendance/students/${sB.id}`)).status, 200);
  assert.equal((await o.wali('GET', `/api/attendance/students/${s1.id}`)).status, 403);
  assert.equal((await o.admin('GET', '/api/attendance/students/abc')).status, 422);
  const empty = (await o.admin('GET', `/api/attendance/students/${sB.id}`)).body.summary;
  assert.equal(empty.present_percent, null);
});

test('absensi: tidak ada endpoint hapus; injeksi SQL pada catatan disimpan sebagai teks biasa', async () => {
  const { o, s1 } = await setup();
  const evil = "x'); DROP TABLE attendance_records;--";
  assert.equal((await save(o.ust1, o, { records: recs([s1, 'hadir', evil]) })).status, 201);
  assert.equal((await get(o.env, 'SELECT note FROM attendance_records')).note, evil);
  assert.equal((await o.admin('DELETE', '/api/attendance/sheet')).status, 405);
  assert.equal((await o.admin('GET', `/api/attendance/sheet?group_id=${o.gA.id}%20OR%201=1`)).status, 422);
});
