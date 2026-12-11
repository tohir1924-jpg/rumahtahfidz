// Akun + data contoh untuk uji coba lokal pada database SQLite dev (.dev/dev.sqlite).
//   DEMO_PASSWORD='...' npm run seed:demo      -> membuat/menyegarkan akun demo + data contoh (password wajib dari environment)
//   DEMO_PASSWORD='...' npm run seed:demo      -> password lain (minimal 10 karakter)
//   node scripts/seed-demo.mjs --db .dev/x.sqlite
// Idempoten: baris yang sudah ada tidak diduplikasi; password akun demo selalu disetel ulang.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1Adapter } from './lib/d1-adapter.mjs';
import { hashPassword } from '../functions/_lib/crypto.js';
import { checkPasswordPolicy } from '../functions/_lib/auth.js';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const dbPath = opt('db') || join(here, '..', '.dev', 'dev.sqlite');
const password = process.env.DEMO_PASSWORD || '';

const fail = (m) => { console.error(`Error: ${m}`); process.exit(1); };
const policy = checkPasswordPolicy(password);
if (policy) fail(policy);

if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
const db = new D1Adapter(dbPath);

// Terapkan migrasi yang belum ada (database lama sering tertinggal, mis. belum punya tabel Ummi).
// Deteksi per file: lewati file yang tabel utamanya sudah ada.
function applyMissingMigrations() {
  const dir = join(here, '..', 'migrations');
  const done = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8');
    const table = sql.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?(\w+)/i)?.[1];
    if (table) {
      const exists = db.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (exists) continue;
    } else if (db.sqlite.prepare("SELECT COUNT(*) AS n FROM surahs").get()?.n > 0) {
      continue; // file seed referensi (tanpa CREATE TABLE) sudah terisi
    }
    db.exec(sql);
    done.push(file);
  }
  return done;
}
const migrated = applyMissingMigrations();

const one = (sql, ...p) => db.sqlite.prepare(sql).get(...p);
const all = (sql, ...p) => db.sqlite.prepare(sql).all(...p);
const run = (sql, ...p) => db.sqlite.prepare(sql).run(...p);
const hash = await hashPassword(password);
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const today = day(0);
const roles = Object.fromEntries(all('SELECT id, code FROM roles').map((r) => [r.code, r.id]));
const created = [];

function upsertUser(username, role, fullName) {
  const row = one('SELECT id FROM users WHERE username = ? AND deleted_at IS NULL', username);
  if (row) {
    run('UPDATE users SET password_hash = ?, full_name = ?, is_active = 1, failed_login_count = 0, locked_until = NULL, must_change_password = 0 WHERE id = ?', hash, fullName, row.id);
    return row.id;
  }
  const info = run('INSERT INTO users (role_id, username, password_hash, full_name, is_active, must_change_password) VALUES (?,?,?,?,1,0)', roles[role], username, hash, fullName);
  created.push(`${username} · ${role}`);
  return Number(info.lastInsertRowid);
}

/* ---------- Akun ---------- */
const superId = upsertUser('superadmin', 'super_admin', 'Super Admin Demo');
upsertUser('admin', 'admin', 'Admin Yayasan');
const ustazId = upsertUser('ustaz', 'teacher', 'Ustaz Ahmad Fauzi');
const ustazahId = upsertUser('ustazah', 'teacher', 'Ustazah Nur Hidayah');
const waliId = upsertUser('wali', 'guardian', 'Bapak Sulaiman');

function ensureTeacher(userId, fullName, gender) {
  const row = one('SELECT id FROM teachers WHERE user_id = ? AND deleted_at IS NULL', userId);
  if (row) return row.id;
  return Number(run('INSERT INTO teachers (user_id, full_name, gender, is_active) VALUES (?,?,?,1)', userId, fullName, gender).lastInsertRowid);
}
const guruUmar = ensureTeacher(ustazId, 'Ustaz Ahmad Fauzi', 'L');
const guruAli = ensureTeacher(ustazahId, 'Ustazah Nur Hidayah', 'P');

function ensureGuardian(userId, fullName, relationship) {
  const row = one('SELECT id FROM guardians WHERE user_id = ? AND deleted_at IS NULL', userId);
  if (row) return row.id;
  return Number(run('INSERT INTO guardians (user_id, full_name, relationship, phone) VALUES (?,?,?,?)', userId, fullName, relationship, '081200000001').lastInsertRowid);
}
const waliSulaiman = ensureGuardian(waliId, 'Bapak Sulaiman', 'ayah');
if (!one("SELECT id FROM guardians WHERE full_name = 'Ibu Aisyah'")) run("INSERT INTO guardians (full_name, relationship) VALUES ('Ibu Aisyah', 'ibu')");
const waliAisyah = one("SELECT id FROM guardians WHERE full_name = 'Ibu Aisyah'").id;

/* ---------- Halaqah ---------- */
function ensureGroup(name, teacherId, description) {
  const row = one('SELECT id FROM halaqah_groups WHERE name = ? AND deleted_at IS NULL', name);
  if (row) return row.id;
  created.push(`halaqah ${name}`);
  return Number(run('INSERT INTO halaqah_groups (name, teacher_id, capacity, description, is_active) VALUES (?,?,?,?,1)', name, teacherId, 15, description).lastInsertRowid);
}
const groupUmar = ensureGroup('Halaqah Umar', guruUmar, 'Halaqah sore, Senin & Rabu');
const groupAli = ensureGroup('Halaqah Ali', guruAli, 'Halaqah sore, Senin & Rabu');

/* ---------- Santri + penempatan ---------- */
const SANTRI = [
  ['2024001', 'Ahmad Fauzi', 'L', groupUmar, waliSulaiman],
  ['2024002', 'Fatimah Az-Zahra', 'P', groupUmar, waliAisyah],
  ['2024003', 'Muhammad Rizki', 'L', groupUmar, waliAisyah],
  ['2024004', 'Salman Al-Farisi', 'L', groupUmar, waliSulaiman],
  ['2024005', 'Aisyah Humaira', 'P', groupAli, waliAisyah],
  ['2024006', 'Yusuf Al-Ayyubi', 'L', groupAli, waliSulaiman],
  ['2024007', 'Khadijah Salsabila', 'P', groupAli, waliAisyah],
  ['2024008', 'Ibrahim Khalil', 'L', groupAli, waliAisyah],
];
const students = [];
for (const [nis, name, gender, groupId, guardianId] of SANTRI) {
  let row = one('SELECT id FROM students WHERE nis = ? AND deleted_at IS NULL', nis);
  if (!row) {
    row = { id: Number(run('INSERT INTO students (nis, full_name, gender, guardian_id, start_date, status) VALUES (?,?,?,?,?,?)', nis, name, gender, guardianId, day(-90), 'active').lastInsertRowid) };
    created.push(`santri ${name}`);
  }
  if (!one('SELECT id FROM student_group_assignments WHERE student_id = ? AND end_date IS NULL', row.id)) {
    run('INSERT INTO student_group_assignments (student_id, group_id, start_date) VALUES (?,?,?)', row.id, groupId, day(-90));
  }
  students.push({ id: row.id, name, groupId });
}

/* ---------- Jadwal ---------- */
for (const [groupId, teacherId, dow, start, end] of [
  [groupUmar, guruUmar, 1, '16:00', '17:30'], [groupUmar, guruUmar, 3, '16:00', '17:30'],
  [groupAli, guruAli, 1, '18:00', '19:30'], [groupAli, guruAli, 3, '18:00', '19:30'],
]) {
  if (!one('SELECT id FROM schedules WHERE group_id = ? AND day_of_week = ? AND start_time = ? AND deleted_at IS NULL', groupId, dow, start)) {
    run('INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time, subject, is_active) VALUES (?,?,?,?,?,?,1)', groupId, teacherId, dow, start, end, 'Ziyadah');
    created.push(`jadwal hari ${dow} ${start}`);
  }
}

/* ---------- Presensi hari ini (Halaqah Umar) ---------- */
let session = one('SELECT id FROM attendance_sessions WHERE group_id = ? AND session_date = ?', groupUmar, today);
if (!session) {
  session = { id: Number(run('INSERT INTO attendance_sessions (group_id, session_date, teacher_id, topic, created_by) VALUES (?,?,?,?,?)', groupUmar, today, guruUmar, 'Ziyadah Juz 30', ustazId).lastInsertRowid) };
  created.push('sesi presensi hari ini');
}
const STATUS = ['hadir', 'hadir', 'izin', 'terlambat'];
const umarStudents = students.filter((s) => s.groupId === groupUmar);
umarStudents.forEach((s, i) => {
  if (!one('SELECT id FROM attendance_records WHERE session_id = ? AND student_id = ?', session.id, s.id)) {
    run('INSERT INTO attendance_records (session_id, student_id, status, recorded_by) VALUES (?,?,?,?)', session.id, s.id, STATUS[i % STATUS.length], ustazId);
  }
});

/* ---------- Setoran mengaji (Ummi) hari ini ---------- */
const UMMI = [['jilid_4', 12, 16, 85, 90, 88, 88], ['jilid_2', 4, 8, 90, 92, 91, 91], ['jilid_3', 20, 22, 70, 72, 74, 72]];
UMMI.forEach(([level, start, end, fluency, tajwid, makhraj, overall], i) => {
  const s = umarStudents[i];
  if (!s || one('SELECT id FROM ummi_records WHERE student_id = ? AND record_date = ? AND level_code = ?', s.id, today, level)) return;
  run(`INSERT INTO ummi_records (student_id, teacher_id, record_date, level_code, page_start, page_end, page_count, score_fluency, score_tajwid, score_makhraj, score_overall, result, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, s.id, guruUmar, today, level, start, end, end - start + 1, fluency, tajwid, makhraj, overall, i === 2 ? 'ulang' : 'lanjut', i === 2 ? 'Perlu pengulangan makhraj' : null);
  created.push(`setoran ummi ${s.name}`);
});

/* ---------- Setoran hafalan (ziyadah & murajaah) ---------- */
const HAFALAN = [
  { student: umarStudents[0], surah: 2, from: 6, to: 10, fluency: 85, tajwid: 90, makhraj: 88, overall: 88, notes: 'Perhatikan panjang mad' },
  { student: umarStudents[1], surah: 78, from: 1, to: 20, fluency: 78, tajwid: 80, makhraj: 80, overall: 79, notes: null },
];
for (const h of HAFALAN) {
  if (!h.student || one('SELECT id FROM memorization_records WHERE student_id = ? AND record_date = ? AND surah_id = ?', h.student.id, today, h.surah)) continue;
  run(`INSERT INTO memorization_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count, score_fluency, score_tajwid, score_makhraj, score_overall, result, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, h.student.id, guruUmar, today, h.surah, h.from, h.to, h.to - h.from + 1, h.fluency, h.tajwid, h.makhraj, h.overall, 'lanjut', h.notes);
}
for (const s of umarStudents.slice(0, 2)) {
  if (one('SELECT id FROM murajaah_records WHERE student_id = ? AND record_date = ?', s.id, today)) continue;
  run('INSERT INTO murajaah_records (student_id, teacher_id, record_date, surah_id, ayah_start, ayah_end, ayah_count, quality_score, evaluation, notes) VALUES (?,?,?,?,?,?,?,?,?,?)', s.id, guruUmar, today, 78, 1, 20, 20, 82, 'cukup', null);
  created.push(`murajaah ${s.name}`);
  break;
}

/* ---------- Target mingguan ---------- */
for (const s of umarStudents.slice(0, 3)) {
  if (one("SELECT id FROM memorization_targets WHERE student_id = ? AND period_type = 'mingguan' AND valid_from = ?", s.id, day(-3))) continue;
  run("INSERT INTO memorization_targets (student_id, period_type, target_ayah, valid_from, created_by) VALUES (?, 'mingguan', 10, ?, ?)", s.id, day(-3), superId);
}

/* ---------- Ringkasan ---------- */
const count = (t) => one(`SELECT COUNT(*) AS n FROM ${t}`).n;
const AKUN = [
  ['superadmin', 'Super Admin', 'semua menu termasuk Pengguna & Pengaturan'],
  ['admin', 'Admin', 'semua modul kecuali Pengguna & Pengaturan'],
  ['ustaz', 'Pengajar', 'hanya halaqah sendiri (Halaqah Umar)'],
  ['ustazah', 'Pengajar', 'hanya halaqah sendiri (Halaqah Ali)'],
  ['wali', 'Wali santri', 'role portal (belum ada halaman)'],
];
console.log(`\nDatabase : ${dbPath}`);
if (migrated.length) console.log(`Migrasi  : ${migrated.join(', ')}`);
console.log(`Password : ${password}  (semua akun demo)\n`);
console.log('Username      Peran          Keterangan');
console.log('------------- -------------- ------------------------------------------');
for (const [u, r, k] of AKUN) console.log(`${u.padEnd(13)} ${r.padEnd(14)} ${k}`);
console.log(`\nData: ${count('halaqah_groups')} halaqah · ${count('students')} santri · ${count('schedules')} jadwal · ${count('attendance_records')} presensi · ${count('ummi_records')} setoran Ummi · ${count('memorization_records')} setoran hafalan`);
if (created.length) console.log(`Dibuat: ${created.join(', ')}`);
console.log('Jalankan "npm run dev" lalu buka http://localhost:8788\n');
db.close();
