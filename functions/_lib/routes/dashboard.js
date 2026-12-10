// Dashboard. Semua angka berasal dari database dan dibatasi scope role:
// admin melihat semua; ustaz hanya halaqah miliknya. group_id di luar scope dijawab 404.
import { AppError, json } from '../http.js';
import { isValidDate, validationError } from '../validate.js';
import { getGroupScope } from '../scope.js';
import { jakartaDate, parseId } from '../util.js';

const STATUSES = ['hadir', 'terlambat', 'izin', 'sakit', 'alpa'];

async function dashboard(ctx) {
  const { db } = ctx;
  const date = ctx.url.searchParams.get('date') || jakartaDate(ctx.now);
  if (!isValidDate(date)) throw validationError({ date: 'Tanggal tidak valid (format YYYY-MM-DD)' });
  const groupRaw = ctx.url.searchParams.get('group_id');
  const groupId = groupRaw ? parseId(groupRaw, 'group_id') : null;

  const scope = await getGroupScope(db, ctx.user);
  const groups = (
    await db
      .prepare(`SELECT g.id, g.name FROM halaqah_groups g WHERE g.deleted_at IS NULL AND g.is_active = 1 AND ${scope.where} ORDER BY g.name COLLATE NOCASE`)
      .bind(...scope.params)
      .all()
  ).results;
  if (groupId !== null && !groups.some((g) => g.id === groupId)) {
    throw new AppError(404, 'NOT_FOUND', 'Kelompok halaqah tidak ditemukan');
  }

  const where = groupId === null ? scope.where : `${scope.where} AND g.id = ?`;
  const params = groupId === null ? scope.params : [...scope.params, groupId];
  const unrestricted = !scope.restricted && groupId === null;

  // Santri aktif yang ditempatkan di halaqah dalam scope pada tanggal tsb
  const assignedSql = `
    SELECT DISTINCT a.student_id FROM student_group_assignments a
    JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL AND g.is_active = 1
    JOIN students s ON s.id = a.student_id AND s.deleted_at IS NULL AND s.status = 'active'
    WHERE a.start_date <= ? AND (a.end_date IS NULL OR a.end_date >= ?) AND ${where}`;
  const assigned = (await db.prepare(`SELECT COUNT(*) AS c FROM (${assignedSql})`).bind(date, date, ...params).first()).c;

  const studentsActive = unrestricted
    ? (await db.prepare(`SELECT COUNT(*) AS c FROM students WHERE deleted_at IS NULL AND status = 'active'`).first()).c
    : assigned;

  const teachersActive = unrestricted
    ? (await db.prepare('SELECT COUNT(*) AS c FROM teachers WHERE deleted_at IS NULL AND is_active = 1').first()).c
    : null;

  const groupsCount = groupId === null
    ? (await db.prepare(`SELECT COUNT(*) AS c FROM halaqah_groups g WHERE g.deleted_at IS NULL AND g.is_active = 1 AND ${scope.where}`).bind(...scope.params).first()).c
    : 1;

  const attendanceRows = (
    await db
      .prepare(
        `SELECT r.status, COUNT(*) AS c FROM attendance_records r
         JOIN attendance_sessions s ON s.id = r.session_id
         JOIN halaqah_groups g ON g.id = s.group_id
         WHERE s.session_date = ? AND g.deleted_at IS NULL AND ${where}
         GROUP BY r.status`,
      )
      .bind(date, ...params)
      .all()
  ).results;
  const attendance = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const row of attendanceRows) attendance[row.status] = row.c;
  const filled = STATUSES.reduce((n, s) => n + attendance[s], 0);
  attendance.total_filled = filled;
  attendance.not_filled = Math.max(0, assigned - filled);
  attendance.present_percent = filled > 0
    ? Math.round(((attendance.hadir + attendance.terlambat) / filled) * 1000) / 10
    : null;

  const studentFilter = unrestricted ? '1=1' : `m.student_id IN (${assignedSql})`;
  const studentParams = unrestricted ? [] : [date, date, ...params];
  const count = async (table, dateCol) => (
    await db
      .prepare(`SELECT COUNT(*) AS c FROM ${table} m WHERE m.${dateCol} = ? AND m.deleted_at IS NULL AND ${studentFilter}`)
      .bind(date, ...studentParams)
      .first()
  ).c;
  const submissions = {
    ziyadah: await count('memorization_records', 'record_date'),
    murajaah: await count('murajaah_records', 'record_date'),
    tasmi: await count('tasmi_records', 'exam_date'),
  };

  return json({
    date,
    group_id: groupId,
    groups,
    scope: scope.restricted ? 'own' : 'all',
    stats: { students_active: studentsActive, teachers_active: teachersActive, groups: groupsCount, attendance, submissions },
  });
}

export const dashboardRoutes = [
  { method: 'GET', path: '/api/dashboard', auth: true, perm: 'dashboard:view', handler: dashboard },
];
