// Absensi. Satu sesi = halaqah + tanggal + (jadwal | sesi umum). Satu catatan per santri per sesi (dijamin UNIQUE di DB).
// Entri pertama = penulisan biasa. Mengubah catatan yang sudah ada = KOREKSI: wajib alasan dan tercatat di audit (sebelum/sesudah).
// Tidak ada endpoint hapus absensi; riwayat hanya bisa dikoreksi, tidak dihilangkan.
import { AppError, json, readJson } from '../http.js';
import { parse, validationError, isValidDate } from '../validate.js';
import { auditStmt } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { can } from '../permissions.js';
import { jakartaDate, parseId, queryInt } from '../util.js';

export const STATUSES = ['hadir', 'izin', 'sakit', 'alpa', 'terlambat'];
const MAX_RECORDS = 200;

const isoDay = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7;
const bindAssert = (v, label) => { if (!v) throw validationError({ [label]: 'Wajib diisi' }); return v; };

function needDate(raw, today, { allowFuture = false } = {}) {
  if (!isValidDate(raw)) throw validationError({ date: 'Tanggal tidak valid (format YYYY-MM-DD)' });
  if (!allowFuture && raw > today) throw validationError({ date: 'Absensi tidak dapat dicatat untuk tanggal yang belum tiba' });
  return raw;
}

// Halaqah yang boleh diakses. Ustaz: halaqah miliknya, atau jadwal yang ia ampu sebagai pengganti.
async function loadGroup(ctx, groupId, scheduleId) {
  const g = await ctx.db.prepare('SELECT g.id, g.name, g.teacher_id, g.is_active, t.full_name AS teacher_name FROM halaqah_groups g JOIN teachers t ON t.id = g.teacher_id WHERE g.id = ? AND g.deleted_at IS NULL').bind(groupId).first();
  if (!g) throw new AppError(404, 'NOT_FOUND', 'Halaqah tidak ditemukan');
  const scope = await getGroupScope(ctx.db, ctx.user);
  if (scope.restricted) {
    let ok = scope.teacherId && g.teacher_id === scope.teacherId;
    if (!ok && scope.teacherId && scheduleId) {
      ok = !!(await ctx.db.prepare('SELECT 1 AS x FROM schedules WHERE id = ? AND group_id = ? AND teacher_id = ? AND deleted_at IS NULL AND is_active = 1').bind(scheduleId, groupId, scope.teacherId).first());
    }
    if (!ok) throw new AppError(404, 'NOT_FOUND', 'Halaqah tidak ditemukan');
  }
  return g;
}

async function schedulesOn(db, groupId, date) {
  return (await db.prepare(
    `SELECT sc.id, sc.start_time, sc.end_time, sc.subject, sc.teacher_id, t.full_name AS teacher_name FROM schedules sc JOIN teachers t ON t.id = sc.teacher_id
     WHERE sc.group_id = ? AND sc.deleted_at IS NULL AND sc.is_active = 1 AND sc.day_of_week = ?
       AND (sc.effective_from IS NULL OR sc.effective_from <= ?) AND (sc.effective_until IS NULL OR ? <= sc.effective_until)
     ORDER BY sc.start_time`).bind(groupId, isoDay(date), date, date).all()).results;
}

// Santri yang berada di halaqah pada tanggal tersebut (berdasarkan riwayat penempatan)
async function roster(db, groupId, date) {
  return (await db.prepare(
    `SELECT s.id, s.nis, s.full_name FROM student_group_assignments a JOIN students s ON s.id = a.student_id
     WHERE a.group_id = ? AND a.start_date <= ? AND (a.end_date IS NULL OR a.end_date >= ?) AND s.deleted_at IS NULL
     ORDER BY s.full_name COLLATE NOCASE, s.id`).bind(groupId, date, date).all()).results;
}

async function resolveSchedule(db, group, date, scheduleId) {
  const options = await schedulesOn(db, group.id, date);
  if (scheduleId == null) {
    if (options.length) throw validationError({ schedule_id: 'Pilih sesi jadwal untuk hari ini' });
    return { schedule: null, options };
  }
  const schedule = options.find((o) => o.id === scheduleId);
  if (!schedule) throw validationError({ schedule_id: 'Jadwal tidak berlaku untuk halaqah dan tanggal ini' });
  return { schedule, options };
}

const optId = (url, name) => {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return null;
  return parseId(raw, name);
};

async function findSession(db, groupId, date, scheduleId) {
  return db.prepare('SELECT id, topic, notes, teacher_id FROM attendance_sessions WHERE group_id = ? AND session_date = ? AND COALESCE(schedule_id, 0) = ?').bind(groupId, date, scheduleId ?? 0).first();
}

async function getSheet(ctx) {
  const q = ctx.url.searchParams;
  const today = jakartaDate(ctx.now);
  const groupId = parseId(bindAssert(q.get('group_id'), 'group_id'), 'group_id');
  const date = needDate(q.get('date') || today, today, { allowFuture: true });
  const scheduleId = optId(ctx.url, 'schedule_id');
  const group = await loadGroup(ctx, groupId, scheduleId);
  const options = await schedulesOn(ctx.db, groupId, date);
  let schedule = null;
  if (scheduleId != null) {
    schedule = options.find((o) => o.id === scheduleId);
    if (!schedule) throw validationError({ schedule_id: 'Jadwal tidak berlaku untuk halaqah dan tanggal ini' });
  }
  const needsSchedule = scheduleId == null && options.length > 0;
  const session = needsSchedule ? null : await findSession(ctx.db, groupId, date, scheduleId);
  const students = needsSchedule ? [] : await roster(ctx.db, groupId, date);
  const existing = new Map();
  if (session) {
    for (const r of (await ctx.db.prepare('SELECT student_id, status, note FROM attendance_records WHERE session_id = ?').bind(session.id).all()).results) existing.set(r.student_id, r);
  }
  return json({
    group: { id: group.id, name: group.name, teacher_name: group.teacher_name, is_active: !!group.is_active },
    date, future: date > today, weekday: isoDay(date),
    schedules: options, needs_schedule: needsSchedule, schedule_id: scheduleId,
    session: session ? { id: session.id, topic: session.topic, notes: session.notes } : null,
    students: students.map((s) => ({ ...s, status: existing.get(s.id)?.status ?? null, note: existing.get(s.id)?.note ?? null })),
  });
}

const SAVE_RULES = {
  group_id: { type: 'int', required: true, min: 1 },
  date: { type: 'date', required: true },
  schedule_id: { type: 'int', min: 1 },
  topic: { type: 'string', max: 150 },
  notes: { type: 'string', max: 500 },
  reason: { type: 'string', max: 255 },
};
const REC_RULES = {
  student_id: { type: 'int', required: true, min: 1 },
  status: { type: 'enum', required: true, values: STATUSES },
  note: { type: 'string', max: 255 },
};

async function saveSheet(ctx) {
  const raw = await readJson(ctx.request, 128 * 1024);
  const v = parse(raw, SAVE_RULES);
  const today = jakartaDate(ctx.now);
  needDate(v.date, today);
  if (!Array.isArray(raw.records) || raw.records.length === 0) throw validationError({ records: 'Minimal satu santri harus diisi' });
  if (raw.records.length > MAX_RECORDS) throw validationError({ records: `Maksimal ${MAX_RECORDS} santri per penyimpanan` });
  const group = await loadGroup(ctx, v.group_id, v.schedule_id);
  if (!group.is_active) throw validationError({ group_id: 'Halaqah tidak aktif' });
  const { schedule } = await resolveSchedule(ctx.db, group, v.date, v.schedule_id);

  const recErrors = {};
  const recs = raw.records.map((r, i) => {
    try { return parse(r && typeof r === 'object' ? r : {}, REC_RULES); } catch (e) { recErrors[`records.${i}`] = e.details || 'Tidak valid'; return null; }
  });
  if (Object.keys(recErrors).length) throw validationError(recErrors);
  const seen = new Set();
  for (const r of recs) { if (seen.has(r.student_id)) throw validationError({ records: 'Santri yang sama dikirim lebih dari sekali' }); seen.add(r.student_id); }

  const inGroup = new Set((await roster(ctx.db, group.id, v.date)).map((s) => s.id));
  const outsiders = recs.filter((r) => !inGroup.has(r.student_id));
  if (outsiders.length) throw validationError({ records: 'Ada santri yang bukan anggota halaqah ini pada tanggal tersebut' });

  const session = await findSession(ctx.db, group.id, v.date, schedule?.id ?? null);
  const existing = new Map();
  if (session) {
    for (const r of (await ctx.db.prepare('SELECT id, student_id, status, note FROM attendance_records WHERE session_id = ?').bind(session.id).all()).results) existing.set(r.student_id, r);
  }
  const inserts = []; const corrections = [];
  for (const r of recs) {
    const old = existing.get(r.student_id);
    if (!old) inserts.push(r);
    else if (old.status !== r.status || (old.note ?? null) !== (r.note ?? null)) corrections.push({ r, old });
  }
  if (corrections.length) {
    if (!can(ctx.user.role, 'attendance:correct')) throw new AppError(403, 'FORBIDDEN', 'Anda tidak berwenang mengoreksi absensi');
    if (!v.reason || v.reason.length < 3) throw validationError({ reason: 'Alasan koreksi wajib diisi (minimal 3 karakter)' });
  }
  const sessionChanged = !session || (v.topic ?? null) !== (session.topic ?? null) || (v.notes ?? null) !== (session.notes ?? null);
  if (!inserts.length && !corrections.length && !sessionChanged) return json({ session_id: session.id, inserted: 0, corrected: 0, unchanged: recs.length });

  const key = [group.id, v.date, schedule?.id ?? 0];
  const sessSub = { sql: 'SELECT id FROM attendance_sessions WHERE group_id = ? AND session_date = ? AND COALESCE(schedule_id, 0) = ?', params: key };
  const stmts = [];
  const teacherId = schedule?.teacher_id ?? group.teacher_id;
  if (!session) {
    stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO attendance_sessions (group_id, schedule_id, session_date, teacher_id, topic, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(group.id, schedule?.id ?? null, v.date, teacherId, v.topic, v.notes, ctx.user.id, ctx.nowIso, ctx.nowIso));
    stmts.push(auditStmt(ctx, { action: 'attendance.session_create', entityType: 'attendance_session', entityId: sessSub, after: { group_id: group.id, date: v.date, schedule_id: schedule?.id ?? null, records: inserts.length } }));
  } else if (sessionChanged) {
    stmts.push(ctx.db.prepare('UPDATE attendance_sessions SET topic = ?, notes = ?, updated_at = ? WHERE id = ?').bind(v.topic, v.notes, ctx.nowIso, session.id));
  }
  for (const r of inserts) {
    stmts.push(ctx.db.prepare(
      `INSERT INTO attendance_records (session_id, student_id, status, note, recorded_by, created_at, updated_at)
       SELECT id, ?, ?, ?, ?, ?, ? FROM attendance_sessions WHERE group_id = ? AND session_date = ? AND COALESCE(schedule_id, 0) = ?
       ON CONFLICT(session_id, student_id) DO NOTHING`).bind(r.student_id, r.status, r.note, ctx.user.id, ctx.nowIso, ctx.nowIso, ...key));
  }
  for (const { r, old } of corrections) {
    stmts.push(ctx.db.prepare('UPDATE attendance_records SET status = ?, note = ?, recorded_by = ?, updated_at = ? WHERE id = ?').bind(r.status, r.note, ctx.user.id, ctx.nowIso, old.id));
    stmts.push(auditStmt(ctx, {
      action: 'attendance.correct', entityType: 'attendance_record', entityId: old.id, reason: v.reason,
      before: { student_id: r.student_id, status: old.status, note: old.note }, after: { student_id: r.student_id, status: r.status, note: r.note },
    }));
  }
  await ctx.db.batch(stmts);
  const saved = await findSession(ctx.db, group.id, v.date, schedule?.id ?? null);
  return json({ session_id: saved.id, inserted: inserts.length, corrected: corrections.length, unchanged: recs.length - inserts.length - corrections.length }, session ? 200 : 201);
}

async function listSessions(ctx) {
  const q = ctx.url.searchParams;
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const size = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const where = ['g.deleted_at IS NULL']; const params = [];
  const scope = await getGroupScope(ctx.db, ctx.user);
  if (scope.restricted) {
    if (!scope.teacherId) return json({ items: [], total: 0, page, page_size: size });
    where.push('(g.teacher_id = ? OR s.teacher_id = ?)'); params.push(scope.teacherId, scope.teacherId);
  }
  const gid = optId(ctx.url, 'group_id'); if (gid) { where.push('s.group_id = ?'); params.push(gid); }
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = q.get(name);
    if (val) { if (!isValidDate(val)) throw validationError({ [name]: 'Tanggal tidak valid' }); where.push(`s.session_date ${op} ?`); params.push(val); }
  }
  const W = where.join(' AND ');
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c FROM attendance_sessions s JOIN halaqah_groups g ON g.id = s.group_id WHERE ${W}`).bind(...params).first()).c;
  const rows = (await ctx.db.prepare(
    `SELECT s.id, s.group_id, g.name AS group_name, s.session_date, s.schedule_id, sc.start_time, sc.end_time, s.topic, t.full_name AS teacher_name,
       SUM(r.status='hadir') AS hadir, SUM(r.status='izin') AS izin, SUM(r.status='sakit') AS sakit, SUM(r.status='alpa') AS alpa, SUM(r.status='terlambat') AS terlambat, COUNT(r.id) AS total
     FROM attendance_sessions s JOIN halaqah_groups g ON g.id = s.group_id LEFT JOIN schedules sc ON sc.id = s.schedule_id LEFT JOIN teachers t ON t.id = s.teacher_id
     LEFT JOIN attendance_records r ON r.session_id = s.id WHERE ${W} GROUP BY s.id ORDER BY s.session_date DESC, sc.start_time DESC, s.id DESC LIMIT ? OFFSET ?`)
    .bind(...params, size, (page - 1) * size).all()).results;
  return json({ items: rows, total, page, page_size: size });
}

// Riwayat & ringkasan satu santri. Ustaz hanya untuk santri yang kini berada di halaqah miliknya.
async function studentHistory(ctx) {
  const id = parseId(ctx.params.id);
  const scope = await getGroupScope(ctx.db, ctx.user);
  const st = await ctx.db.prepare(
    `SELECT s.id FROM students s LEFT JOIN student_group_assignments a ON a.student_id = s.id AND a.end_date IS NULL LEFT JOIN halaqah_groups g ON g.id = a.group_id
     WHERE s.id = ? AND s.deleted_at IS NULL AND ${scope.restricted ? 'g.id IS NOT NULL AND ' + scope.where : '1=1'}`).bind(id, ...scope.params).first();
  if (!st) throw new AppError(404, 'NOT_FOUND', 'Santri tidak ditemukan');
  const q = ctx.url.searchParams;
  const where = ['r.student_id = ?']; const params = [id];
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = q.get(name);
    if (val) { if (!isValidDate(val)) throw validationError({ [name]: 'Tanggal tidak valid' }); where.push(`s.session_date ${op} ?`); params.push(val); }
  }
  const W = where.join(' AND ');
  const sum = await ctx.db.prepare(
    `SELECT COUNT(*) AS total, SUM(r.status='hadir') AS hadir, SUM(r.status='izin') AS izin, SUM(r.status='sakit') AS sakit, SUM(r.status='alpa') AS alpa, SUM(r.status='terlambat') AS terlambat
     FROM attendance_records r JOIN attendance_sessions s ON s.id = r.session_id WHERE ${W}`).bind(...params).first();
  const summary = Object.fromEntries(['total', ...STATUSES].map((k) => [k, sum[k] || 0]));
  // Persentase kehadiran: (hadir + terlambat) / seluruh sesi tercatat, sama dengan dashboard
  summary.present_percent = summary.total ? Math.round(((summary.hadir + summary.terlambat) / summary.total) * 1000) / 10 : null;
  const limit = queryInt(ctx.url, 'limit', { def: 30, min: 1, max: 200 });
  const items = (await ctx.db.prepare(
    `SELECT s.session_date, r.status, r.note, g.name AS group_name, sc.start_time, sc.end_time FROM attendance_records r
     JOIN attendance_sessions s ON s.id = r.session_id JOIN halaqah_groups g ON g.id = s.group_id LEFT JOIN schedules sc ON sc.id = s.schedule_id
     WHERE ${W} ORDER BY s.session_date DESC, s.id DESC LIMIT ?`).bind(...params, limit).all()).results;
  return json({ summary, items });
}

export const attendanceRoutes = [
  { method: 'GET', path: '/api/attendance/sheet', auth: true, perm: 'attendance:read', handler: getSheet },
  { method: 'PUT', path: '/api/attendance/sheet', auth: true, perm: 'attendance:write', handler: saveSheet },
  { method: 'GET', path: '/api/attendance/sessions', auth: true, perm: 'attendance:read', handler: listSessions },
  { method: 'GET', path: '/api/attendance/students/:id', auth: true, perm: 'attendance:read', handler: studentHistory },
];
