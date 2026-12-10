import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent, studentBody } from './master-helpers.mjs';
import { all, get, call } from './helpers.mjs';
import { csvCell } from '../functions/_lib/routes/students.js';

test('santri: otorisasi tulis — ustaz/wali/anonim ditolak; ustaz boleh baca', async () => {
  const o = await org();
  const s = await mkStudent(o.admin, { group_id: o.gA.id });
  assert.equal((await o.anon('GET', '/api/students')).status, 401);
  assert.equal((await o.wali('GET', '/api/students')).status, 403);
  for (const [m, p, b] of [
    ['POST', '/api/students', studentBody()],
    ['PATCH', `/api/students/${s.id}`, { full_name: 'Diubah Ustaz' }],
    ['DELETE', `/api/students/${s.id}`],
    ['POST', '/api/students/import', { rows: [{}] }],
  ]) assert.equal((await o.ust1(m, p, b)).status, 403, `${m} ${p}`);
  assert.equal((await o.ust1('GET', `/api/students/${s.id}`)).status, 200);
  assert.equal((await get(o.env, 'SELECT full_name FROM students WHERE id = ?', s.id)).full_name, s.full_name, 'data tidak berubah');
});

test('santri: buat dengan wali baru + halaqah; profil memuat wali, halaqah, ustaz, riwayat', async () => {
  const o = await org();
  const r = await o.admin('POST', '/api/students', studentBody({
    nis: 'A-001', full_name: 'Muhammad Fatih', birth_place: 'Bogor', birth_date: '2015-04-12', address: 'Jl. Melati 3', notes: 'Alergi kacang',
    guardian_name: 'Bapak Fatih', guardian_phone: '0812-1111-2222', guardian_relationship: 'ayah', group_id: o.gA.id,
  }));
  assert.equal(r.status, 201);
  const s = r.body;
  assert.equal(s.status, 'active');
  assert.equal(s.start_date, '2026-11-13', 'tanggal mulai bawaan = hari ini (WIB)');
  assert.deepEqual([s.group_name, s.teacher_name, s.guardian_name, s.guardian_relationship], ['Halaqah A', 'Ustaz Satu', 'Bapak Fatih', 'ayah']);
  const d = (await o.admin('GET', `/api/students/${s.id}`)).body;
  assert.equal(d.assignment_history.length, 1);
  assert.equal(d.assignment_history[0].end_date, null);
  assert.deepEqual(d.siblings, []);
  const audit = await get(o.env, "SELECT entity_id, after_json FROM audit_logs WHERE action='student.create'");
  assert.equal(audit.entity_id, s.id);
  assert.ok(!audit.after_json.includes('0812'), 'audit tidak memuat nomor HP');
});

test('santri: validasi pembuatan', async () => {
  const o = await org();
  const bad = async (patch) => (await o.admin('POST', '/api/students', studentBody(patch))).body.error.details;
  assert.equal((await o.admin('POST', '/api/students', {})).status, 422);
  assert.ok((await bad({ nis: 'ada spasi' })).nis);
  assert.ok((await bad({ nis: 'x'.repeat(31) })).nis);
  assert.ok((await bad({ full_name: 'A' })).full_name);
  assert.ok((await bad({ gender: 'Q' })).gender);
  assert.ok((await bad({ birth_date: '2099-01-01' })).birth_date);
  assert.ok((await bad({ birth_date: '1800-01-01' })).birth_date);
  assert.ok((await bad({ birth_date: '2015-02-30' })).birth_date);
  assert.ok((await bad({ start_date: '2099-01-01' })).start_date);
  assert.ok((await bad({ guardian_name: undefined })).guardian_name, 'wali wajib bila tanpa guardian_id');
  assert.ok((await bad({ guardian_phone: 'abc' })).guardian_phone);
  assert.ok((await bad({ guardian_id: 99999, guardian_name: undefined })).guardian_id);
  assert.ok((await bad({ group_id: 99999 })).group_id);
  assert.ok((await bad({ status: 'inactive' })).status);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, 0, 'tidak ada yang tersimpan');
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM guardians')).c, 0, 'wali tidak tersimpan bila santri gagal');
});

test('santri: NIS unik (tanpa membedakan huruf besar/kecil) dan dapat dipakai ulang setelah dihapus', async () => {
  const o = await org();
  const a = await mkStudent(o.admin, { nis: 'NIS-1' });
  const dup = await o.admin('POST', '/api/students', studentBody({ nis: 'nis-1' }));
  assert.equal(dup.status, 409);
  assert.ok(dup.body.error.details.nis);
  const b = await mkStudent(o.admin, { nis: 'NIS-2' });
  assert.equal((await o.admin('PATCH', `/api/students/${b.id}`, { nis: 'NIS-1' })).status, 409);
  assert.equal((await o.admin('PATCH', `/api/students/${b.id}`, { nis: 'NIS-2' })).status, 200, 'NIS milik sendiri boleh');
  assert.equal((await o.admin('DELETE', `/api/students/${a.id}`)).status, 200);
  assert.equal((await o.admin('POST', '/api/students', studentBody({ nis: 'NIS-1' }))).status, 201);
});

test('santri: saudara berbagi wali (guardian_id); profil menampilkan saudara untuk admin, tidak untuk ustaz', async () => {
  const o = await org();
  const a = await mkStudent(o.admin, { guardian_name: 'Bapak Kembar', group_id: o.gA.id });
  const b = await o.admin('POST', '/api/students', studentBody({ guardian_id: a.guardian_id, guardian_name: undefined, guardian_phone: undefined, group_id: o.gB.id }));
  assert.equal(b.status, 201);
  assert.equal(b.body.guardian_id, a.guardian_id);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM guardians')).c, 1);
  assert.deepEqual((await o.admin('GET', `/api/students/${a.id}`)).body.siblings.map((x) => x.id), [b.body.id]);
  assert.deepEqual((await o.ust1('GET', `/api/students/${a.id}`)).body.siblings, [], 'ustaz tidak melihat santri di luar halaqahnya');
});

test('santri: daftar — cari (nama/NIS/wali), filter status & halaqah & tanpa halaqah, paginasi, urutan, wildcard aman', async () => {
  const o = await org({ capacity: 10 });
  await mkStudent(o.admin, { nis: 'B-10', full_name: 'Budi Santoso', guardian_name: 'Pak Slamet', group_id: o.gA.id });
  await mkStudent(o.admin, { nis: 'A-20', full_name: 'Ahmad Zaki', group_id: o.gA.id });
  await mkStudent(o.admin, { nis: 'C-30', full_name: 'Citra Dewi', group_id: o.gB.id });
  const free = await mkStudent(o.admin, { nis: 'D-40', full_name: 'Dani Tanpa Kelompok' });
  await o.admin('PATCH', `/api/students/${free.id}`, { status: 'inactive' });
  const names = async (qs) => (await o.admin('GET', `/api/students${qs}`)).body.items.map((s) => s.full_name);
  assert.deepEqual(await names(''), ['Ahmad Zaki', 'Budi Santoso', 'Citra Dewi', 'Dani Tanpa Kelompok']);
  assert.deepEqual(await names('?search=budi'), ['Budi Santoso']);
  assert.deepEqual(await names('?search=C-30'), ['Citra Dewi']);
  assert.deepEqual(await names('?search=slamet'), ['Budi Santoso'], 'cari lewat nama wali');
  assert.deepEqual(await names('?search=%25'), []);
  assert.deepEqual(await names(`?group_id=${o.gA.id}`), ['Ahmad Zaki', 'Budi Santoso']);
  assert.deepEqual(await names('?group_id=none'), ['Dani Tanpa Kelompok']);
  assert.deepEqual(await names('?status=inactive'), ['Dani Tanpa Kelompok']);
  assert.deepEqual(await names(`?status=active&group_id=${o.gB.id}`), ['Citra Dewi']);
  const p = (await o.admin('GET', '/api/students?page=2&page_size=3')).body;
  assert.deepEqual([p.items.length, p.total, p.page], [1, 4, 2]);
  for (const bad of ['?status=hacker', '?group_id=abc', '?page=0', '?page_size=500', "?group_id=1%20OR%201=1"]) assert.equal((await o.admin('GET', `/api/students${bad}`)).status, 422, bad);
  assert.equal((await o.admin('GET', `/api/students?search=${encodeURIComponent("' OR 1=1 --")}`)).body.total, 0);
});

test('santri: scope ustaz — daftar, profil, ekspor hanya santri di halaqah miliknya; yang lain 404 (IDOR)', async () => {
  const o = await org({ capacity: 10 });
  const a = await mkStudent(o.admin, { full_name: 'Santri Milik Satu', group_id: o.gA.id });
  const b = await mkStudent(o.admin, { full_name: 'Santri Milik Dua', group_id: o.gB.id });
  const free = await mkStudent(o.admin, { full_name: 'Santri Tanpa Halaqah' });
  assert.deepEqual((await o.ust1('GET', '/api/students')).body.items.map((s) => s.full_name), ['Santri Milik Satu']);
  assert.equal((await o.ust1('GET', '/api/students')).body.total, 1);
  assert.equal((await o.ust1('GET', `/api/students/${a.id}`)).status, 200);
  assert.equal((await o.ust1('GET', `/api/students/${b.id}`)).status, 404);
  assert.equal((await o.ust1('GET', `/api/students/${free.id}`)).status, 404, 'santri tanpa halaqah bukan binaan ustaz mana pun');
  assert.equal((await o.ust1('GET', `/api/students?group_id=${o.gB.id}`)).body.total, 0, 'filter halaqah lain tidak membocorkan data');
  assert.equal((await o.ust1('GET', '/api/students?group_id=none')).body.total, 0);
  assert.equal((await o.ust1('GET', '/api/students?search=Dua')).body.total, 0);
  const csv = (await call(o.env, 'GET', '/api/students/export', { cookie: o.T1 }));
  assert.equal(csv.status, 200);
});

test('santri: ubah data + wali; wali bersama ikut berubah; validasi parsial', async () => {
  const o = await org();
  const s = await mkStudent(o.admin, { guardian_name: 'Wali Lama' });
  const r = await o.admin('PATCH', `/api/students/${s.id}`, { full_name: 'Nama Baru', birth_date: '2014-01-02', guardian_name: 'Wali Baru', guardian_phone: '0899-0000-1111' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.full_name, r.body.birth_date, r.body.guardian_name, r.body.guardian_phone], ['Nama Baru', '2014-01-02', 'Wali Baru', '0899-0000-1111']);
  assert.equal((await o.admin('PATCH', `/api/students/${s.id}`, {})).status, 422);
  assert.ok((await o.admin('PATCH', `/api/students/${s.id}`, { gender: 'Z' })).body.error.details.gender);
  assert.ok((await o.admin('PATCH', `/api/students/${s.id}`, { guardian_name: null })).body.error.details.guardian_name);
  assert.equal((await o.admin('PATCH', '/api/students/999999', { full_name: 'Siapa' })).status, 404);
  assert.equal((await o.admin('PATCH', '/api/students/abc', { full_name: 'Siapa' })).status, 422);
  const log = await get(o.env, "SELECT before_json, after_json FROM audit_logs WHERE action='student.update'");
  assert.equal(JSON.parse(log.before_json).full_name, s.full_name);
  assert.equal(JSON.parse(log.after_json).full_name, 'Nama Baru');
});

test('santri: pindah halaqah lewat PATCH, kapasitas penuh ditolak tanpa efek samping', async () => {
  const o = await org({ capacity: 1 });
  const a = await mkStudent(o.admin, { group_id: o.gA.id });
  const b = await mkStudent(o.admin, { group_id: o.gB.id });
  const r = await o.admin('PATCH', `/api/students/${b.id}`, { group_id: o.gA.id, full_name: 'Tidak Boleh Tersimpan' });
  assert.equal(r.status, 409);
  assert.equal((await o.admin('GET', `/api/students/${b.id}`)).body.group_name, 'Halaqah B');
  assert.notEqual((await get(o.env, 'SELECT full_name FROM students WHERE id = ?', b.id)).full_name, 'Tidak Boleh Tersimpan');
  assert.equal((await o.admin('PATCH', `/api/students/${a.id}`, { group_id: null })).body.group_id, null, 'keluarkan dari halaqah');
  assert.equal((await o.admin('PATCH', `/api/students/${b.id}`, { group_id: o.gA.id })).body.group_name, 'Halaqah A');
});

test('santri: pembuatan dengan halaqah penuh ditolak dan TIDAK menyisakan santri/wali', async () => {
  const o = await org({ capacity: 1 });
  await mkStudent(o.admin, { group_id: o.gA.id });
  const r = await o.admin('POST', '/api/students', studentBody({ group_id: o.gA.id }));
  assert.equal(r.status, 409);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, 1);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM guardians')).c, 1);
});

test('santri: nonaktifkan mengakhiri penempatan, riwayat tetap; tidak bisa masuk halaqah saat nonaktif; aktifkan kembali', async () => {
  const o = await org();
  const s = await mkStudent(o.admin, { group_id: o.gA.id });
  o.env.advance(48 * 3600 * 1000);
  const off = await o.admin('PATCH', `/api/students/${s.id}`, { status: 'graduated' });
  assert.equal(off.status, 200);
  assert.equal(off.body.status, 'graduated');
  assert.equal(off.body.group_id, null);
  const hist = (await o.admin('GET', `/api/students/${s.id}`)).body.assignment_history;
  assert.deepEqual(hist.map((h) => [h.group_name, h.end_date]), [['Halaqah A', '2026-11-14']], 'riwayat dipertahankan dan ditutup H-1');
  assert.equal((await o.admin('GET', `/api/groups/${o.gA.id}`)).body.member_count, 0);
  assert.equal((await o.admin('POST', `/api/groups/${o.gA.id}/members`, { student_id: s.id })).status, 422);
  assert.ok((await o.admin('PATCH', `/api/students/${s.id}`, { group_id: o.gA.id })).body.error.details.group_id);
  const back = await o.admin('PATCH', `/api/students/${s.id}`, { status: 'active', group_id: o.gB.id });
  assert.equal(back.status, 200);
  assert.equal(back.body.group_name, 'Halaqah B');
  assert.ok((await all(o.env, "SELECT action FROM audit_logs WHERE entity_type='student'")).some((r) => r.action === 'student.status_change'));
  assert.equal((await o.admin('GET', '/api/dashboard?date=2026-11-15')).body.stats.students_active, 1);
});

test('santri: hapus (soft) — hilang dari daftar/profil, data riwayat tetap ada di database, audit tercatat', async () => {
  const o = await org();
  const s = await mkStudent(o.admin, { group_id: o.gA.id });
  assert.equal((await o.admin('DELETE', `/api/students/${s.id}`)).status, 200);
  assert.equal((await o.admin('GET', `/api/students/${s.id}`)).status, 404);
  assert.equal((await o.admin('GET', '/api/students')).body.total, 0);
  assert.equal((await o.admin('DELETE', `/api/students/${s.id}`)).status, 404, 'tidak bisa dihapus dua kali');
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students WHERE id = ? AND deleted_at IS NOT NULL', s.id)).c, 1, 'baris masih ada (soft delete)');
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM student_group_assignments WHERE student_id = ? AND end_date IS NULL', s.id)).c, 0);
  assert.equal((await o.admin('GET', `/api/groups/${o.gA.id}`)).body.member_count, 0);
  assert.ok((await all(o.env, "SELECT action FROM audit_logs")).some((r) => r.action === 'student.delete'));
});

/* ---------------- Export ---------------- */
test('csvCell: melindungi dari formula injection dan meng-escape tanda kutip/koma/baris baru', () => {
  assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  for (const f of ['=1+1', '+1', '-1', '@SUM(A1)']) assert.ok(csvCell(f).startsWith("'"), f);
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('baris\nbaru'), '"baris\nbaru"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('biasa'), 'biasa');
});

test('santri: ekspor CSV — header, BOM, filter diterapkan, isi aman, audit tercatat', async () => {
  const o = await org({ capacity: 10 });
  await mkStudent(o.admin, { nis: 'E-1', full_name: '=CMD|calc', group_id: o.gA.id, guardian_name: 'Wali, Koma' });
  await mkStudent(o.admin, { nis: 'E-2', full_name: 'Santri Dua', group_id: o.gB.id });
  const res = await call(o.env, 'GET', `/api/students/export?group_id=${o.gA.id}`, { cookie: o.A });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="santri-2026-11-13\.csv"/);
  const { handleRequest } = await import('../functions/_lib/app.js');
  const bytes = new Uint8Array(await (await handleRequest(new Request(`http://localhost/api/students/export?group_id=${o.gA.id}`, { headers: { cookie: o.A, 'cf-connecting-ip': '10.0.0.1' } }), o.env)).arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8 agar Excel membaca aksara dengan benar');
  const raw = new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes);
  assert.ok(raw.startsWith('nis,nama_lengkap,jenis_kelamin'));
  const lines = raw.trim().split('\r\n');
  assert.equal(lines.length, 2, 'header + 1 santri (filter halaqah A)');
  assert.ok(lines[1].includes("'=CMD|calc"));
  assert.ok(lines[1].includes('"Wali, Koma"'));
  assert.ok(!raw.includes('Santri Dua'));
  assert.ok((await all(o.env, "SELECT action FROM audit_logs")).some((r) => r.action === 'student.export'));
  assert.equal((await o.wali('GET', '/api/students/export')).status, 403);
  assert.equal((await o.anon('GET', '/api/students/export')).status, 401);
});

/* ---------------- Import ---------------- */
const row = (extra = {}) => ({ nis: `I-${Math.random().toString(36).slice(2, 8)}`, full_name: 'Santri Impor', gender: 'laki-laki', guardian_name: 'Wali Impor', guardian_phone: '081200000000', ...extra });

test('impor: dry-run bawaan tidak menulis apa pun; menormalkan gender; melaporkan jumlah valid', async () => {
  const o = await org();
  const r = await o.admin('POST', '/api/students/import', { rows: [row({ gender: 'Perempuan' }), row({ gender: 'P' })] });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.total, r.body.valid, r.body.errors.length, r.body.committed, r.body.dry_run], [2, 2, 0, false, true]);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, 0);
});

test('impor: error per baris dan per kolom; satu kesalahan membatalkan seluruh komit', async () => {
  const o = await org({ capacity: 1 });
  await mkStudent(o.admin, { nis: 'ADA-1' });
  await mkStudent(o.admin, { nis: 'PENUH', group_id: o.gA.id });
  const rows = [
    row({ nis: 'OK-1' }),
    row({ nis: 'ADA-1' }),
    row({ nis: 'OK-2' }), row({ nis: 'ok-2' }),
    row({ nis: 'BAD-1', birth_date: '2015-13-40' }),
    row({ nis: 'BAD-2', gender: 'x' }),
    row({ nis: 'BAD-3', guardian_name: '' }),
    row({ nis: 'BAD-4', group_name: 'Halaqah Gaib' }),
    row({ nis: 'BAD-5', group_name: 'halaqah a' }),
    row({ nis: 'BAD-6', birth_date: '2099-01-01' }),
    'bukan objek',
  ];
  const r = await o.admin('POST', '/api/students/import', { rows, dry_run: false });
  assert.equal(r.status, 200);
  assert.equal(r.body.committed, false);
  const byRow = Object.fromEntries(r.body.errors.map((e) => [`${e.row}:${e.field}`, e.message]));
  assert.ok(byRow['2:nis'].includes('sudah ada'));
  assert.ok(byRow['4:nis'].includes('ganda'));
  assert.ok(byRow['5:birth_date']);
  assert.ok(byRow['6:gender']);
  assert.ok(byRow['7:guardian_name']);
  assert.ok(byRow['8:group_name'].includes('tidak ditemukan'));
  assert.ok(byRow['9:group_name'].includes('penuh'));
  assert.ok(byRow['10:birth_date']);
  assert.ok(r.body.errors.some((e) => e.row === 11));
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, 2, 'tidak ada baris yang masuk (OK-1 pun tidak)');
});

test('impor: komit semua baris valid; wali kembar (nama+HP) dipakai ulang; penempatan halaqah tercatat; audit', async () => {
  const o = await org({ capacity: 5 });
  const rows = [
    row({ nis: 'K-1', full_name: 'Kakak', guardian_name: 'Bapak Sama', guardian_phone: '081100000000', group_name: 'Halaqah A' }),
    row({ nis: 'K-2', full_name: 'Adik', guardian_name: 'bapak sama', guardian_phone: '081100000000', group_name: 'Halaqah A', birth_date: '2017-05-05', start_date: '2026-01-10' }),
    row({ nis: 'K-3', full_name: 'Lain', guardian_name: 'Ibu Lain', gender: 'L' }),
  ];
  const r = await o.admin('POST', '/api/students/import', { rows, dry_run: false });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.committed, r.body.valid, r.body.errors.length], [true, 3, 0]);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, 3);
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM guardians')).c, 2, 'kakak dan adik berbagi wali');
  const list = (await o.admin('GET', '/api/students')).body.items;
  assert.equal(list.find((s) => s.full_name === 'Adik').start_date, '2026-01-10');
  assert.equal(list.find((s) => s.full_name === 'Adik').group_name, 'Halaqah A');
  assert.equal(list.find((s) => s.full_name === 'Lain').group_id, null);
  assert.equal((await o.admin('GET', `/api/groups/${o.gA.id}`)).body.member_count, 2);
  assert.ok((await all(o.env, "SELECT action FROM audit_logs")).some((x) => x.action === 'student.import'));
  assert.equal((await o.admin('POST', '/api/students/import', { rows: [row({ nis: 'K-1' })], dry_run: false })).body.committed, false, 'impor ulang ditolak (NIS sudah ada)');
});

test('impor: validasi payload, batas 200 baris, dan batas kapasitas dihitung antar baris dalam satu berkas', async () => {
  const o = await org({ capacity: 2 });
  assert.equal((await o.admin('POST', '/api/students/import', {})).status, 422);
  assert.equal((await o.admin('POST', '/api/students/import', { rows: [] })).status, 422);
  assert.equal((await o.admin('POST', '/api/students/import', { rows: 'x' })).status, 422);
  assert.equal((await o.admin('POST', '/api/students/import', { rows: Array.from({ length: 201 }, () => row()) })).status, 422);
  const three = [1, 2, 3].map((i) => row({ nis: `C-${i}`, group_name: 'Halaqah A' }));
  const r = await o.admin('POST', '/api/students/import', { rows: three, dry_run: false });
  assert.equal(r.body.committed, false);
  assert.deepEqual(r.body.errors.map((e) => e.row), [3], 'baris ke-3 melebihi kapasitas 2');
  assert.equal((await get(o.env, 'SELECT COUNT(*) c FROM students')).c, 0);
  assert.equal((await o.admin('POST', '/api/students/import', { rows: three.slice(0, 2), dry_run: false })).body.committed, true);
});
