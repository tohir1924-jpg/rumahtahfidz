import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { createUser, all, get, run } from './helpers.mjs';
import { runBatch, capacityGuardStmt } from '../functions/_lib/assignments.js';

/* ---------------- Pengajar ---------------- */
test('pengajar: otorisasi — admin boleh; ustaz hanya data dirinya; wali/anonim ditolak', async () => {
  const o = await org();
  assert.equal((await o.anon('GET', '/api/teachers')).status, 401);
  assert.equal((await o.wali('GET', '/api/teachers')).status, 403);
  for (const who of [o.ust1, o.wali]) {
    assert.equal((await who('POST', '/api/teachers', { full_name: 'Peretas' })).status, 403);
    assert.equal((await who('GET', '/api/teachers/options')).status, 403);
  }
  assert.equal((await o.admin('GET', '/api/teachers')).status, 200);
  // Ustaz melihat data pengajarnya sendiri; pengajar lain -> 404 (ID tidak bocor)
  const own = await o.ust1('GET', '/api/teachers');
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.items.map((t) => t.id), [o.t1.id]);
  assert.equal((await o.ust1('GET', `/api/teachers/${o.t1.id}`)).status, 200);
  assert.equal((await o.ust1('GET', `/api/teachers/${o.t2.id}`)).status, 404);
});

test('pengajar: buat, validasi, cari, ubah, dan audit', async () => {
  const o = await org();
  assert.equal((await o.admin('POST', '/api/teachers', {})).status, 422);
  assert.ok((await o.admin('POST', '/api/teachers', { full_name: 'A' })).body.error.details.full_name);
  assert.ok((await o.admin('POST', '/api/teachers', { full_name: 'Ustazah Aisyah', gender: 'X' })).body.error.details.gender);
  assert.ok((await o.admin('POST', '/api/teachers', { full_name: 'Ustazah Aisyah', phone: 'abc' })).body.error.details.phone);
  const c = await o.admin('POST', '/api/teachers', { full_name: 'Ustazah Aisyah', gender: 'P', phone: '0812-3456-7890' });
  assert.equal(c.status, 201);
  assert.equal(c.body.is_active, true);
  assert.equal(c.body.user_id, null);
  assert.equal((await o.admin('GET', '/api/teachers?search=aisyah')).body.total, 1);
  assert.equal((await o.admin('GET', '/api/teachers?search=%25')).body.total, 0);
  assert.equal((await o.admin('GET', '/api/teachers?status=hacker')).status, 422);
  const p = await o.admin('PATCH', `/api/teachers/${c.body.id}`, { full_name: 'Ustazah Aisyah Binti X' });
  assert.equal(p.body.full_name, 'Ustazah Aisyah Binti X');
  assert.equal((await o.admin('PATCH', `/api/teachers/${c.body.id}`, {})).status, 422);
  assert.equal((await o.admin('GET', '/api/teachers/999999')).status, 404);
  assert.equal((await o.admin('GET', '/api/teachers/abc')).status, 422);
  const acts = (await all(o.env, "SELECT action FROM audit_logs WHERE entity_type='teacher' ORDER BY id")).map((r) => r.action);
  assert.ok(acts.includes('teacher.create') && acts.includes('teacher.update'));
  const created = await get(o.env, "SELECT entity_id FROM audit_logs WHERE action='teacher.create' ORDER BY id DESC LIMIT 1");
  assert.equal(created.entity_id, c.body.id, 'audit pembuatan merujuk ID baris baru');
});

test('pengajar: penautan akun hanya untuk akun ustaz aktif yang belum tertaut', async () => {
  const o = await org();
  const free = await createUser(o.env, { username: 'ustaz3', role: 'teacher' });
  const adminUser = await get(o.env, "SELECT id FROM users WHERE username='admin'");
  const lk = await o.admin('GET', '/api/teachers/linkable-users');
  assert.deepEqual(lk.body.items.map((u) => u.username), ['ustaz3'], 'ustaz1/2 sudah tertaut');
  assert.ok(!JSON.stringify(lk.body).includes('password'));
  assert.equal((await o.admin('POST', '/api/teachers', { full_name: 'X Y', user_id: adminUser.id })).status, 422, 'bukan akun ustaz');
  assert.equal((await o.admin('POST', '/api/teachers', { full_name: 'X Y', user_id: o.u1.id })).status, 409, 'sudah tertaut');
  assert.equal((await o.admin('POST', '/api/teachers', { full_name: 'X Y', user_id: 99999 })).status, 422);
  const ok = await o.admin('POST', '/api/teachers', { full_name: 'Ustaz Tiga', user_id: free.id });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.username, 'ustaz3');
});

test('pengajar: tidak boleh dinonaktifkan/dihapus selagi membimbing halaqah; hapus melepas tautan akun dan menghapus jadwalnya', async () => {
  const o = await org();
  assert.equal((await o.admin('PATCH', `/api/teachers/${o.t1.id}`, { is_active: false })).status, 409);
  assert.equal((await o.admin('DELETE', `/api/teachers/${o.t1.id}`)).status, 409);
  const sch = await o.admin('POST', '/api/schedules', { group_id: o.gA.id, day_of_week: 1, start_time: '16:00', end_time: '17:00' });
  assert.equal(sch.status, 201);
  assert.equal(sch.body.teacher_name, 'Ustaz Satu');
  // jadwal pengganti: t1 mengampu satu sesi di halaqah B
  const sub = await o.admin('POST', '/api/schedules', { group_id: o.gB.id, teacher_id: o.t1.id, day_of_week: 3, start_time: '10:00', end_time: '11:00' });
  assert.equal(sub.status, 201);
  // ganti pengajar halaqah A ke t2: jadwal halaqah A ikut berpindah ke t2; jadwal pengganti t1 tidak berubah
  assert.equal((await o.admin('PATCH', `/api/groups/${o.gA.id}`, { teacher_id: o.t2.id })).status, 200);
  assert.equal((await o.admin('GET', `/api/schedules/${sch.body.id}`)).body.teacher_name, 'Ustaz Dua');
  assert.equal((await o.admin('GET', `/api/schedules/${sub.body.id}`)).body.teacher_name, 'Ustaz Satu');
  // t1 tidak lagi membimbing halaqah mana pun -> dapat dihapus; jadwal pengganti miliknya ikut terhapus
  assert.equal((await o.admin('DELETE', `/api/teachers/${o.t1.id}`)).status, 200);
  assert.equal((await o.admin('GET', `/api/teachers/${o.t1.id}`)).status, 404);
  assert.equal((await get(o.env, 'SELECT user_id FROM teachers WHERE id = ?', o.t1.id)).user_id, null, 'tautan akun dilepas');
  assert.ok((await o.admin('GET', '/api/teachers/linkable-users')).body.items.some((u) => u.username === 'ustaz1'), 'akun ustaz1 bebas ditautkan lagi');
  const left = (await o.admin('GET', '/api/schedules')).body.items;
  assert.deepEqual(left.map((x) => x.id), [sch.body.id], 'hanya jadwal halaqah A (kini milik t2) yang tersisa');
});

test('halaqah: ganti pengajar ditolak bila jadwal yang berpindah bentrok dengan jadwal pengajar baru', async () => {
  const o = await org();
  await o.admin('POST', '/api/schedules', { group_id: o.gA.id, day_of_week: 1, start_time: '16:00', end_time: '17:00' }); // t1
  await o.admin('POST', '/api/schedules', { group_id: o.gB.id, day_of_week: 1, start_time: '16:30', end_time: '17:30' }); // t2
  const r = await o.admin('PATCH', `/api/groups/${o.gA.id}`, { teacher_id: o.t2.id });
  assert.equal(r.status, 409);
  assert.equal((await get(o.env, 'SELECT teacher_id FROM halaqah_groups WHERE id = ?', o.gA.id)).teacher_id, o.t1.id, 'tidak ada perubahan setengah jalan');
});

test('pengajar: opsi dropdown hanya memuat pengajar aktif', async () => {
  const o = await org();
  const extra = (await o.admin('POST', '/api/teachers', { full_name: 'Ustaz Nonaktif', is_active: false })).body;
  const opts = (await o.admin('GET', '/api/teachers/options')).body.items.map((t) => t.id);
  assert.ok(opts.includes(o.t1.id) && !opts.includes(extra.id));
});

/* ---------------- Halaqah ---------------- */
test('halaqah: validasi pembuatan, nama unik (case-insensitive), pengajar harus aktif', async () => {
  const o = await org();
  assert.equal((await o.admin('POST', '/api/groups', {})).status, 422);
  assert.ok((await o.admin('POST', '/api/groups', { name: 'Halaqah C', teacher_id: 99999 })).body.error.details.teacher_id);
  assert.ok((await o.admin('POST', '/api/groups', { name: 'Halaqah C', teacher_id: o.t1.id, capacity: 0 })).body.error.details.capacity);
  assert.ok((await o.admin('POST', '/api/groups', { name: 'Halaqah C', teacher_id: o.t1.id, capacity: 101 })).body.error.details.capacity);
  const dup = await o.admin('POST', '/api/groups', { name: 'halaqah a', teacher_id: o.t1.id });
  assert.equal(dup.status, 409);
  const inactive = (await o.admin('POST', '/api/teachers', { full_name: 'Nonaktif', is_active: false })).body;
  assert.ok((await o.admin('POST', '/api/groups', { name: 'Halaqah C', teacher_id: inactive.id })).body.error.details.teacher_id);
  const ok = await o.admin('POST', '/api/groups', { name: 'Halaqah C', teacher_id: o.t1.id });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.capacity, 15, 'kapasitas bawaan');
  assert.equal(ok.body.member_count, 0);
});

test('halaqah: scope — ustaz hanya melihat halaqah miliknya; halaqah orang lain 404', async () => {
  const o = await org();
  const l1 = await o.ust1('GET', '/api/groups');
  assert.deepEqual(l1.body.items.map((g) => g.name), ['Halaqah A']);
  assert.equal(l1.body.total, 1);
  assert.equal((await o.ust1('GET', `/api/groups/${o.gA.id}`)).status, 200);
  assert.equal((await o.ust1('GET', `/api/groups/${o.gB.id}`)).status, 404);
  assert.equal((await o.admin('GET', '/api/groups')).body.total, 2);
  assert.equal((await o.wali('GET', '/api/groups')).status, 403);
  assert.equal((await o.ust1('POST', '/api/groups', { name: 'Hack', teacher_id: o.t1.id })).status, 403);
  assert.equal((await o.ust1('PATCH', `/api/groups/${o.gA.id}`, { capacity: 50 })).status, 403);
  assert.equal((await o.ust1('DELETE', `/api/groups/${o.gA.id}`)).status, 403);
  assert.equal((await o.ust1('POST', `/api/groups/${o.gA.id}/members`, { student_id: 1 })).status, 403);
});

test('halaqah: anggota — tambah, kapasitas penuh ditolak tanpa efek samping, pindah menyimpan riwayat', async () => {
  const o = await org({ capacity: 2 });
  const s = [];
  for (let i = 0; i < 4; i++) s.push(await mkStudent(o.admin));
  assert.equal((await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: s[0].id })).status, 201);
  const second = await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: s[1].id });
  assert.equal(second.body.member_count, 2);
  assert.deepEqual(second.body.members.map((m) => m.student_id).sort(), [s[0].id, s[1].id].sort());
  const full = await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: s[2].id });
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'CAPACITY_FULL');
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM student_group_assignments WHERE student_id = ?', s[2].id)).c, 0);
  assert.equal((await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: s[0].id })).status, 409, 'sudah anggota');
  assert.equal((await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: 99999 })).status, 422);

  // pindah esok hari: riwayat lama ditutup H-1, baru dimulai hari itu
  o.env.advance(24 * 3600 * 1000);
  assert.equal((await o.admin('POST', `/api/groups/${o.gB.id}/members`, { student_id: s[0].id })).status, 201);
  const hist = (await o.admin('GET', `/api/students/${s[0].id}`)).body.assignment_history;
  assert.equal(hist.length, 2);
  assert.deepEqual(hist.map((h) => [h.group_name, h.start_date, h.end_date]), [['Halaqah B', '2026-11-14', null], ['Halaqah A', '2026-11-13', '2026-11-13']]);
  assert.equal((await o.admin('GET', `/api/groups/${o.gA.id}`)).body.member_count, 1, 'halaqah A berkurang satu');
});

test('halaqah: pindah di hari yang sama mengoreksi baris yang sama (tanpa riwayat palsu)', async () => {
  const o = await org();
  const s = await mkStudent(o.admin, { group_id: o.gA.id });
  await o.admin('POST', `/api/groups/${o.gB.id}/members`, { student_id: s.id });
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM student_group_assignments WHERE student_id = ?', s.id)).c, 1);
  assert.equal((await o.admin('GET', `/api/students/${s.id}`)).body.group_name, 'Halaqah B');
});

test('halaqah: keluarkan anggota, kapasitas tidak boleh di bawah jumlah anggota, hapus hanya bila kosong', async () => {
  const o = await org({ capacity: 3 });
  const s1 = await mkStudent(o.admin, { group_id: o.gA.id });
  await mkStudent(o.admin, { group_id: o.gA.id });
  const low = await o.admin('PATCH', `/api/groups/${o.gA.id}`, { capacity: 1 });
  assert.equal(low.status, 409);
  assert.ok(low.body.error.details.capacity);
  assert.equal((await o.admin('PATCH', `/api/groups/${o.gA.id}`, { capacity: 2 })).status, 200);
  assert.equal((await o.admin('DELETE', `/api/groups/${o.gA.id}`)).status, 409);
  assert.equal((await o.admin('DELETE', `/api/groups/${o.gA.id}/members/${s1.id}`)).status, 200);
  assert.equal((await o.admin('DELETE', `/api/groups/${o.gA.id}/members/${s1.id}`)).status, 404, 'sudah bukan anggota');
  assert.equal((await o.admin('GET', `/api/students/${s1.id}`)).body.group_id, null);
  // keluarkan semua lalu hapus; jadwal halaqah ikut dihapus
  const rest = (await o.admin('GET', `/api/groups/${o.gA.id}`)).body.members;
  for (const m of rest) await o.admin('DELETE', `/api/groups/${o.gA.id}/members/${m.student_id}`);
  await o.admin('POST', '/api/schedules', { group_id: o.gA.id, day_of_week: 2, start_time: '08:00', end_time: '09:00' });
  assert.equal((await o.admin('DELETE', `/api/groups/${o.gA.id}`)).status, 200);
  assert.equal((await o.admin('GET', `/api/groups/${o.gA.id}`)).status, 404);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM schedules WHERE deleted_at IS NULL')).c, 0);
  // nama dapat dipakai ulang setelah dihapus
  assert.equal((await o.admin('POST', '/api/groups', { name: 'Halaqah A', teacher_id: o.t1.id })).status, 201);
});

test('halaqah: mengganti pengajar langsung mengubah scope ustaz', async () => {
  const o = await org();
  const s = await mkStudent(o.admin, { group_id: o.gA.id });
  assert.equal((await o.ust1('GET', `/api/students/${s.id}`)).status, 200);
  assert.equal((await o.ust2('GET', `/api/students/${s.id}`)).status, 404);
  await o.admin('PATCH', `/api/groups/${o.gA.id}`, { teacher_id: o.t2.id });
  assert.equal((await o.ust1('GET', `/api/students/${s.id}`)).status, 404);
  assert.equal((await o.ust2('GET', `/api/students/${s.id}`)).status, 200);
});

test('penjaga kapasitas atomik: pelanggaran di akhir batch membatalkan SEMUA perubahan batch tersebut', async () => {
  const o = await org({ capacity: 1 });
  await mkStudent(o.admin, { group_id: o.gA.id }); // grup A penuh (1/1)
  const db = o.env.DB;
  const before = (await get(o.env, 'SELECT COUNT(*) c FROM students')).c;
  const stmts = [
    db.prepare("INSERT INTO guardians (full_name) VALUES ('Wali Siluman')"),
    db.prepare("INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('GHOST', 'Santri Siluman', 'L', last_insert_rowid())"),
    db.prepare("INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES ((SELECT id FROM students WHERE nis='GHOST'), ?, '2026-11-13')").bind(o.gA.id),
    capacityGuardStmt(db, o.gA.id),
  ];
  await assert.rejects(runBatch(db, stmts), (e) => e.status === 409 && e.code === 'CAPACITY_FULL');
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, before, 'santri siluman tidak tersimpan');
  assert.equal((await get(o.env, "SELECT COUNT(*) c FROM guardians WHERE full_name='Wali Siluman'")).c, 0, 'wali siluman tidak tersimpan');
});

test('halaqah: audit perubahan penting tercatat (create/update/member)', async () => {
  const o = await org();
  const s = await mkStudent(o.admin);
  await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: s.id });
  await o.admin('PATCH', `/api/groups/${o.gA.id}`, { capacity: 5 });
  const acts = (await all(o.env, "SELECT action FROM audit_logs WHERE entity_type='group'")).map((r) => r.action);
  for (const a of ['group.create', 'group.member_add', 'group.update']) assert.ok(acts.includes(a), a);
  assert.ok(run);
});
