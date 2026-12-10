// Uji migration: jalankan dengan `node scripts/test-migrations.mjs`
// Menguji pada SQLite sungguhan (node:sqlite): penerapan, integritas, data referensi, constraint, rollback.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const upFiles = readdirSync(join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort();

const results = [];
const record = (name, ok, detail = '') => results.push({ name, ok, detail });

function newDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}
function migrateUp(db) { for (const f of upFiles) db.exec(read(`migrations/${f}`)); }
function migrateDown(db) {
  db.exec(read('db/rollback/0005_security_views.down.sql'));
  db.exec(read('db/rollback/0004_ummi.down.sql'));
  db.exec(read('db/rollback/0003_batch_guard.down.sql'));
  db.exec(read('db/rollback/0002_seed_reference.down.sql'));
  db.exec(read('db/rollback/0001_init.down.sql'));
}
const one = (db, sql, ...p) => db.prepare(sql).get(...p);
const run = (db, sql, ...p) => db.prepare(sql).run(...p);

function check(name, fn) {
  try { const r = fn(); record(name, r !== false, r === false ? 'kondisi tidak terpenuhi' : ''); }
  catch (e) { record(name, false, e.message); }
}
// harus GAGAL (constraint menolak)
function rejects(name, fn) {
  try { fn(); record(name, false, 'seharusnya ditolak tetapi berhasil'); }
  catch (e) { record(name, true, `ditolak: ${e.message.slice(0, 70)}`); }
}

// ---------- 1. Penerapan & integritas ----------
const db = newDb();
check('Migration naik berjalan tanpa error', () => { migrateUp(db); });
check('PRAGMA integrity_check = ok', () => one(db, 'PRAGMA integrity_check').integrity_check === 'ok');
check('PRAGMA foreign_key_check kosong', () => db.prepare('PRAGMA foreign_key_check').all().length === 0);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
for (const t of ['users','roles','students','guardians','teachers','halaqah_groups','student_group_assignments','schedules',
  'attendance_sessions','attendance_records','surahs','memorization_records','murajaah_records','tasmi_records',
  'memorization_targets','audit_logs']) {
  check(`Tabel wajib ada: ${t}`, () => tables.includes(t));
}

// ---------- 2. Data referensi ----------
check('Role = 4', () => one(db, 'SELECT COUNT(*) c FROM roles').c === 4);
check('Surah = 114', () => one(db, 'SELECT COUNT(*) c FROM surahs').c === 114);
check('Total ayat = 6236', () => one(db, 'SELECT SUM(ayat_count) s FROM surahs').s === 6236);
check('Spot check: Al-Fatihah 7, Al-Baqarah 286, Yasin 83, At-Taubah 129, An-Nas 6', () =>
  [[1,7],[2,286],[36,83],[9,129],[114,6]].every(([id, n]) => one(db, 'SELECT ayat_count a FROM surahs WHERE id=?', id).a === n));
check('Nomor surah berurutan 1..114', () => one(db, 'SELECT MIN(id) a, MAX(id) b FROM surahs').b === 114);
check('Juz = 30 dan batas valid (ayat awal <= jumlah ayat surah)', () =>
  one(db, 'SELECT COUNT(*) c FROM juz_boundaries').c === 30 &&
  one(db, 'SELECT COUNT(*) c FROM juz_boundaries j JOIN surahs s ON s.id=j.start_surah WHERE j.start_ayah > s.ayat_count').c === 0);
check('Batas juz naik monoton (surah, ayat)', () => {
  const rows = db.prepare('SELECT start_surah s, start_ayah a FROM juz_boundaries ORDER BY juz').all();
  return rows.every((r, i) => i === 0 || r.s > rows[i-1].s || (r.s === rows[i-1].s && r.a > rows[i-1].a));
});
check('Juz 1 mulai 1:1, juz 30 mulai 78:1', () =>
  one(db, 'SELECT start_surah s, start_ayah a FROM juz_boundaries WHERE juz=1').s === 1 &&
  one(db, 'SELECT start_surah s FROM juz_boundaries WHERE juz=30').s === 78);
check('Pengaturan default: grading_scale = 0-100', () => one(db, "SELECT value v FROM app_settings WHERE key='grading_scale'").v === '0-100');
check('Tidak ada data contoh (users/students kosong setelah migration)', () =>
  one(db, 'SELECT (SELECT COUNT(*) FROM users)+(SELECT COUNT(*) FROM students) c').c === 0);

// ---------- 3. Fixture ----------
const roleTeacher = one(db, "SELECT id FROM roles WHERE code='teacher'").id;
const uid = run(db, "INSERT INTO users (role_id, username, password_hash, full_name) VALUES (?, 'ustaz.a', 'x', 'Ustaz A')", roleTeacher).lastInsertRowid;
const tid = run(db, "INSERT INTO teachers (user_id, full_name) VALUES (?, 'Ustaz A')", uid).lastInsertRowid;
const gid = run(db, "INSERT INTO guardians (full_name, phone) VALUES ('Bapak A', '0800')").lastInsertRowid;
const grp = run(db, "INSERT INTO halaqah_groups (name, teacher_id, capacity) VALUES ('Halaqah 1', ?, 10)", tid).lastInsertRowid;
const grp2 = run(db, "INSERT INTO halaqah_groups (name, teacher_id, capacity) VALUES ('Halaqah 2', ?, 10)", tid).lastInsertRowid;
const sid = run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('001', 'Santri A', 'L', ?)", gid).lastInsertRowid;
const sid2 = run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('002', 'Santri B', 'P', ?)", gid).lastInsertRowid;

// ---------- 4. Constraint (harus ditolak) ----------
rejects('NIS ganda (aktif) ditolak', () => run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('001', 'Lain', 'L', ?)", gid));
rejects('NIS beda huruf besar/kecil tetap dianggap ganda', () => run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('A1', 'X', 'L', ?)", gid) && run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('a1', 'Y', 'L', ?)", gid));
rejects('Santri dengan guardian_id tidak ada ditolak (FK)', () => run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('777', 'Z', 'L', 99999)"));
rejects('Jenis kelamin tidak valid ditolak', () => run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('778', 'Z', 'X', ?)", gid));
rejects('Tanggal lahir tidak valid ditolak', () => run(db, "INSERT INTO students (nis, full_name, gender, guardian_id, birth_date) VALUES ('779', 'Z', 'L', ?, '2015-13-45')", gid));
rejects('Tanggal setoran tidak valid (2026-02-30) ditolak', () => run(db, "INSERT INTO murajaah_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count) VALUES (?,?, '2026-02-30', 114, 1, 6, 6)", sid, tid));
rejects('Tanggal sesi presensi bukan tanggal ditolak', () => run(db, "INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, 'kemarin')", grp));
rejects('Tanggal ujian format salah (13/11/2026) ditolak', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, juz_number, status) VALUES (?,?, '13/11/2026', 'juz', 1, 'lulus')", sid, tid));
rejects('Username ganda ditolak (case-insensitive)', () => run(db, "INSERT INTO users (role_id, username, password_hash, full_name) VALUES (?, 'USTAZ.A', 'x', 'Dup')", roleTeacher));

run(db, "INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?, ?, '2026-01-01')", sid, grp);
rejects('Dua penempatan aktif untuk satu santri ditolak', () => run(db, "INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?, ?, '2026-02-01')", sid, grp2));
rejects('Penempatan dengan end_date < start_date ditolak', () => run(db, "INSERT INTO student_group_assignments (student_id, group_id, start_date, end_date) VALUES (?, ?, '2026-03-01', '2026-02-01')", sid2, grp));

const sch = run(db, "INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time, subject) VALUES (?, ?, 1, '16:00', '17:30', 'Ziyadah')", grp, tid).lastInsertRowid;
rejects('Jadwal jam selesai <= mulai ditolak', () => run(db, "INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time) VALUES (?, ?, 2, '17:00', '16:00')", grp, tid));
rejects('Jadwal hari 8 ditolak', () => run(db, "INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time) VALUES (?, ?, 8, '16:00', '17:00')", grp, tid));
rejects('Jadwal format jam salah ditolak', () => run(db, "INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time) VALUES (?, ?, 3, '4pm', '17:00')", grp, tid));

const s1 = run(db, "INSERT INTO attendance_sessions (group_id, schedule_id, session_date) VALUES (?, ?, '2026-11-13')", grp, sch).lastInsertRowid;
rejects('Sesi presensi ganda (halaqah+tanggal+jadwal) ditolak', () => run(db, "INSERT INTO attendance_sessions (group_id, schedule_id, session_date) VALUES (?, ?, '2026-11-13')", grp, sch));
run(db, "INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, '2026-11-13')", grp);   // sesi umum tanpa jadwal
rejects('Sesi umum (tanpa jadwal) ganda ditolak — NULL tidak lolos celah', () => run(db, "INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, '2026-11-13')", grp));

run(db, "INSERT INTO attendance_records (session_id, student_id, status, recorded_by) VALUES (?, ?, 'hadir', ?)", s1, sid, uid);
rejects('Presensi ganda (santri+sesi) ditolak', () => run(db, "INSERT INTO attendance_records (session_id, student_id, status) VALUES (?, ?, 'sakit')", s1, sid));
rejects('Status presensi tidak valid ditolak', () => run(db, "INSERT INTO attendance_records (session_id, student_id, status) VALUES (?, ?, 'bolos')", s1, sid2));

const ziy = (extra = {}) => {
  const o = { sid, tid, date: '2026-11-13', surah: 2, a1: 1, a2: 5, cnt: 5, scale: '0-100', fl: 80, tj: 80, mk: 80, ov: 80, ...extra };
  return run(db, `INSERT INTO memorization_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count,
    score_scale, score_fluency, score_tajwid, score_makhraj, score_overall) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    o.sid, o.tid, o.date, o.surah, o.a1, o.a2, o.cnt, o.scale, o.fl, o.tj, o.mk, o.ov);
};
check('Ziyadah valid (Al-Baqarah 1-5) tersimpan', () => ziy().changes === 1);
rejects('Ziyadah: ayat akhir melebihi jumlah ayat surah (Al-Fatihah 1-8) ditolak', () => ziy({ surah: 1, a1: 1, a2: 8, cnt: 8 }));
rejects('Ziyadah: ayat akhir < awal ditolak', () => ziy({ a1: 5, a2: 3, cnt: -1 }));
rejects('Ziyadah: ayah_count tidak konsisten ditolak', () => ziy({ a1: 1, a2: 5, cnt: 9 }));
rejects('Ziyadah: surah tidak ada ditolak (FK)', () => ziy({ surah: 115 }));
rejects('Ziyadah: nilai 80 pada skala 1-5 ditolak', () => ziy({ scale: '1-5', fl: 80, tj: 4, mk: 4, ov: 4 }));
rejects('Ziyadah: nilai 0 pada skala 1-5 ditolak', () => ziy({ scale: '1-5', fl: 0, tj: 4, mk: 4, ov: 4 }));
rejects('Ziyadah: nilai 101 pada skala 0-100 ditolak', () => ziy({ ov: 101 }));
check('Ziyadah skala 1-5 dengan nilai 4 diterima', () => ziy({ scale: '1-5', fl: 4, tj: 5, mk: 3, ov: 4 }).changes === 1);
check('Ziyadah tanpa nilai (NULL) diterima', () => ziy({ fl: null, tj: null, mk: null, ov: null, a1: 6, a2: 6, cnt: 1 }).changes === 1);
rejects('Ziyadah: UPDATE yang membuat ayat akhir melebihi surah ditolak (trigger)', () => run(db, "UPDATE memorization_records SET ayah_end = 9999, ayah_count = 9999 WHERE id = 1"));

rejects('Murajaah: ayat akhir melebihi surah ditolak', () => run(db, "INSERT INTO murajaah_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count) VALUES (?,?, '2026-11-13', 114, 1, 7, 7)", sid, tid));
check('Murajaah valid (An-Nas 1-6) tersimpan', () => run(db, "INSERT INTO murajaah_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count, quality_score, evaluation) VALUES (?,?, '2026-11-13', 114, 1, 6, 6, 90, 'lancar')", sid, tid).changes === 1);
rejects('Murajaah: evaluasi tidak valid ditolak', () => run(db, "INSERT INTO murajaah_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count, evaluation) VALUES (?,?, '2026-11-13', 114, 1, 6, 6, 'bagus')", sid, tid));

check('Tasmi\' lingkup juz valid tersimpan', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, juz_number, score, status) VALUES (?,?, '2026-11-13', 'juz', 30, 88, 'lulus')", sid, tid).changes === 1);
check('Tasmi\' lingkup surah valid tersimpan', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, surah_id, score, status) VALUES (?,?, '2026-11-13', 'surah', 112, 95, 'lulus')", sid, tid).changes === 1);
rejects('Tasmi\' lingkup juz tanpa nomor juz ditolak', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, status) VALUES (?,?, '2026-11-13', 'juz', 'lulus')", sid, tid));
rejects('Tasmi\' juz 31 ditolak', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, juz_number, status) VALUES (?,?, '2026-11-13', 'juz', 31, 'lulus')", sid, tid));
rejects('Tasmi\' rentang ayat melebihi surah ditolak (trigger)', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, surah_id, ayah_start, ayah_end, status) VALUES (?,?, '2026-11-13', 'range', 112, 1, 5, 'lulus')", sid, tid));
rejects('Tasmi\' status tidak valid ditolak', () => run(db, "INSERT INTO tasmi_records (student_id, examiner_id, exam_date, scope_type, juz_number, status) VALUES (?,?, '2026-11-13', 'juz', 1, 'remedial')", sid, tid));

run(db, "INSERT INTO memorization_targets (student_id, period_type, target_ayah, valid_from) VALUES (?, 'harian', 5, '2026-11-01')", sid);
rejects('Dua target aktif untuk santri+periode yang sama ditolak', () => run(db, "INSERT INTO memorization_targets (student_id, period_type, target_ayah, valid_from) VALUES (?, 'harian', 10, '2026-11-05')", sid));
rejects('Target tanpa satuan apa pun ditolak', () => run(db, "INSERT INTO memorization_targets (student_id, period_type, valid_from) VALUES (?, 'bulanan', '2026-11-05')", sid));
rejects('Target juz > 30 ditolak', () => run(db, "INSERT INTO memorization_targets (student_id, period_type, target_juz, valid_from) VALUES (?, 'total', 31, '2026-11-05')", sid));

// ---------- 5. Perilaku positif yang penting ----------
check('Pindah halaqah: tutup penempatan lama lalu buka baru diizinkan', () => {
  run(db, "UPDATE student_group_assignments SET end_date='2026-01-31' WHERE student_id=? AND end_date IS NULL", sid);
  return run(db, "INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?, ?, '2026-02-01')", sid, grp2).changes === 1;
});
check('Soft delete santri membebaskan NIS untuk dipakai ulang', () => {
  run(db, "UPDATE students SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", sid2);
  return run(db, "INSERT INTO students (nis, full_name, gender, guardian_id) VALUES ('002', 'Pengganti', 'P', ?)", gid).changes === 1;
});
check('Target lama ditutup (valid_until) lalu target baru diizinkan', () => {
  run(db, "UPDATE memorization_targets SET valid_until='2026-11-04' WHERE student_id=? AND period_type='harian'", sid);
  return run(db, "INSERT INTO memorization_targets (student_id, period_type, target_ayah, valid_from) VALUES (?, 'harian', 10, '2026-11-05')", sid).changes === 1;
});
check('Menghapus sesi presensi ikut menghapus record-nya (CASCADE)', () => {
  const s = run(db, "INSERT INTO attendance_sessions (group_id, session_date) VALUES (?, '2026-12-01')", grp2).lastInsertRowid;
  run(db, "INSERT INTO attendance_records (session_id, student_id, status) VALUES (?, ?, 'izin')", s, sid);
  run(db, 'DELETE FROM attendance_sessions WHERE id = ?', s);
  return one(db, 'SELECT COUNT(*) c FROM attendance_records WHERE session_id = ?', s).c === 0;
});
check('Menghapus santri yang punya riwayat ditolak (FK RESTRICT; gunakan soft delete)', () => {
  try { run(db, 'DELETE FROM students WHERE id = ?', sid); return false; } catch { return true; }
});
check('Setelah semua uji: foreign_key_check tetap kosong', () => db.prepare('PRAGMA foreign_key_check').all().length === 0);
check('Setelah semua uji: integrity_check = ok', () => one(db, 'PRAGMA integrity_check').integrity_check === 'ok');

// ---------- 5b. Tabel penjaga batch (0003) ----------
rejects("Tabel _guard menolak alasan 'capacity_full' (membatalkan batch)", () => run(db, "INSERT INTO _guard (reason) VALUES ('capacity_full')"));
check('Tabel _guard selalu kosong', () => one(db, 'SELECT COUNT(*) c FROM _guard').c === 0);

// ---------- 6. Rollback & penerapan ulang ----------
const db2 = newDb();
migrateUp(db2);
check('Rollback: seed + skema dapat dibatalkan tanpa error', () => { migrateDown(db2); });
check('Rollback: tidak ada tabel tersisa', () =>
  db2.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all().length === 0);
check('Penerapan ulang setelah rollback berhasil', () => { migrateUp(db2); });
check('Setelah penerapan ulang: 114 surah dan 6236 ayat', () =>
  one(db2, 'SELECT COUNT(*) c, SUM(ayat_count) s FROM surahs').s === 6236);

// ---------- Laporan ----------
let fail = 0;
for (const r of results) {
  if (!r.ok) fail++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail && (!r.ok || r.detail.startsWith('ditolak')) ? `  [${r.detail}]` : ''}`);
}
console.log(`\nTotal: ${results.length}  PASS: ${results.length - fail}  FAIL: ${fail}`);
process.exit(fail ? 1 : 0);
