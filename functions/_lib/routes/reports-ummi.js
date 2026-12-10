// Laporan jalur MENGAJI (Ummi): progres per santri pada rentang tanggal.
// Mengikuti pola reports/memorization: scope halaqah ditegakkan, rentang maksimum 366 hari, tidak melewati hari ini.
import { AppError, json } from '../http.js';
import { validationError, isValidDate } from '../validate.js';
import { getGroupScope } from '../scope.js';
import { loadScopedStudent, SCOPE_JOIN, scopeWhere } from '../student-scope.js';
import { jakartaDate, parseId } from '../util.js';
import { ummiProgress } from '../ummi-progress.js';

const MAX_DAYS = 366;
const MAX_STUDENTS = 500;

function parseRange(ctx) {
  const today = jakartaDate(ctx.now);
  const q = ctx.url.searchParams;
  const from = q.get('from') || `${today.slice(0, 7)}-01`;
  const to = q.get('to') || today;
  const errs = {};
  if (!isValidDate(from)) errs.from = 'Tanggal tidak valid (format YYYY-MM-DD)';
  if (!isValidDate(to)) errs.to = 'Tanggal tidak valid (format YYYY-MM-DD)';
  if (Object.keys(errs).length) throw validationError(errs);
  if (to > today) throw validationError({ to: 'Tanggal akhir tidak boleh melewati hari ini' });
  if (from > to) throw validationError({ from: 'Tanggal mulai tidak boleh setelah tanggal akhir' });
  if ((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000 > MAX_DAYS) {
    throw validationError({ to: `Rentang laporan maksimal ${MAX_DAYS} hari` });
  }
  return { from, to };
}

async function loadLevels(db) {
  return (await db.prepare('SELECT code, label, order_no, page_count FROM ummi_levels ORDER BY order_no').all()).results;
}

// GET /api/reports/ummi?from=&to=&group_id=  -> ringkasan mengaji seluruh santri dalam scope
async function ummiReport(ctx) {
  const { from, to } = parseRange(ctx);
  const scope = await getGroupScope(ctx.db, ctx.user);
  const rawGroup = ctx.url.searchParams.get('group_id');
  let group = null;
  if (rawGroup !== null && rawGroup !== '') {
    const id = parseId(rawGroup, 'group_id');
    group = await ctx.db.prepare(
      `SELECT g.id, g.name FROM halaqah_groups g WHERE g.id = ? AND g.deleted_at IS NULL AND ${scope.where}`)
      .bind(id, ...scope.params).first();
    if (!group) throw new AppError(404, 'NOT_FOUND', 'Halaqah tidak ditemukan');
  }
  const gw = group ? ' AND a.group_id = ?' : '';
  const gp = group ? [group.id] : [];
  const sw = `s.deleted_at IS NULL AND s.status = 'active' AND ${scopeWhere(scope)}${gw}`;
  const sa = [...scope.params, ...gp];

  const students = (await ctx.db.prepare(
    `SELECT s.id, s.nis, s.full_name, g.name AS group_name
     FROM students s ${SCOPE_JOIN} WHERE ${sw}
     ORDER BY g.name COLLATE NOCASE, s.full_name COLLATE NOCASE`).bind(...sa).all()).results;
  if (students.length > MAX_STUDENTS) {
    throw validationError({ group_id: `Terlalu banyak santri (${students.length}). Pilih halaqah tertentu (maksimal ${MAX_STUDENTS} santri).` });
  }

  const levels = await loadLevels(ctx.db);
  const recs = (await ctx.db.prepare(
    `SELECT r.student_id, r.level_code, r.page_start, r.page_end, r.record_date
     FROM ummi_records r JOIN students s ON s.id = r.student_id ${SCOPE_JOIN}
     WHERE r.deleted_at IS NULL AND r.record_date <= ? AND ${sw}`).bind(to, ...sa).all()).results;

  const byStudent = new Map();
  for (const r of recs) {
    if (!byStudent.has(r.student_id)) byStudent.set(r.student_id, []);
    byStudent.get(r.student_id).push(r);
  }

  const rows = students.map((s) => {
    const p = ummiProgress(byStudent.get(s.id) || [], levels, { from, to });
    return {
      student_id: s.id, nis: s.nis, full_name: s.full_name, group_name: s.group_name || '-',
      level_code: p.current?.code ?? null,
      level_label: p.current?.label ?? '-',
      level_order: p.current?.order_no ?? 0,
      level_pages_read: p.current?.pages_read ?? 0,
      level_page_count: p.current?.page_count ?? null,
      level_percent: p.current?.percent ?? null,
      levels_passed: p.levels_passed,
      period_pages: p.period_pages,
      finished: p.finished,
    };
  });

  const totals = {
    students: rows.length,
    period_pages: rows.reduce((n, r) => n + r.period_pages, 0),
    finished: rows.filter((r) => r.finished).length,
    per_level: levels.map((lv) => ({
      code: lv.code, label: lv.label,
      students: rows.filter((r) => r.level_code === lv.code).length,
    })),
  };

  return json({ period: { from, to }, group, levels, rows, totals });
}

// GET /api/reports/students/:id/ummi?from=&to=  -> progres mengaji satu santri (untuk rapor)
async function studentUmmi(ctx) {
  const id = parseId(ctx.params.id);
  const { from, to } = parseRange(ctx);
  await loadScopedStudent(ctx, id); // 404 bila di luar scope
  const levels = await loadLevels(ctx.db);
  const rows = (await ctx.db.prepare(
    `SELECT level_code, page_start, page_end, record_date FROM ummi_records
     WHERE student_id = ? AND deleted_at IS NULL AND record_date <= ?`).bind(id, to).all()).results;
  const progress = ummiProgress(rows, levels, { from, to });
  const detail = (await ctx.db.prepare(
    `SELECT r.record_date, r.level_code, ul.label AS level_label, r.page_start, r.page_end, r.page_count,
            r.score_overall, r.score_scale, r.result, r.notes
     FROM ummi_records r JOIN ummi_levels ul ON ul.code = r.level_code
     WHERE r.student_id = ? AND r.deleted_at IS NULL AND r.record_date >= ? AND r.record_date <= ?
     ORDER BY r.record_date, r.id LIMIT 200`).bind(id, from, to).all()).results;
  return json({ period: { from, to }, progress, records: detail });
}

export const ummiReportRoutes = [
  { method: 'GET', path: '/api/reports/ummi', auth: true, perm: 'reports:read', handler: ummiReport },
  { method: 'GET', path: '/api/reports/students/:id/ummi', auth: true, perm: 'reports:read', handler: studentUmmi },
];
