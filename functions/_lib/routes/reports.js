// Laporan: kehadiran, hafalan, dan rapor santri. Format json (layar), xlsx, pdf (ekspor, butuh reports:export dan tercatat di audit).
// Semua query dibatasi scope pengguna (ustaz hanya halaqah miliknya). Rentang tanggal maksimum 366 hari, tidak boleh melewati hari ini.
import { AppError, json } from '../http.js';
import { validationError, isValidDate } from '../validate.js';
import { auditStmt } from '../audit.js';
import { can } from '../permissions.js';
import { getGroupScope } from '../scope.js';
import { loadScopedStudent, SCOPE_JOIN, scopeWhere } from '../student-scope.js';
import { loadQuran } from '../quran.js';
import { firstDates, firstFromRecords, measure, achievement } from '../progress.js';
import { jakartaDate, parseId } from '../util.js';
import { attendanceXlsx, attendancePdf, memorizationXlsx, memorizationPdf, studentPdf, reportMeta, idDate } from '../report-files.js';

const MAX_DAYS = 366;
const MAX_STUDENTS = 500;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const pctOf = (num, den) => (den ? Math.round((num / den) * 1000) / 10 : null);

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
  if ((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000 > MAX_DAYS) throw validationError({ to: `Rentang laporan maksimal ${MAX_DAYS} hari` });
  return { from, to, today };
}

function parseFormat(ctx, allowed) {
  const f = ctx.url.searchParams.get('format') || 'json';
  if (!allowed.includes(f)) throw validationError({ format: `Format harus salah satu dari: ${allowed.join(', ')}` });
  if (f !== 'json' && !can(ctx.user.role, 'reports:export')) throw new AppError(403, 'FORBIDDEN', 'Anda tidak berwenang mengekspor laporan');
  return f;
}

async function scopedGroup(ctx, scope) {
  const raw = ctx.url.searchParams.get('group_id');
  if (raw === null || raw === '') return null;
  const id = parseId(raw, 'group_id');
  const g = await ctx.db.prepare(`SELECT g.id, g.name FROM halaqah_groups g WHERE g.id = ? AND g.deleted_at IS NULL AND ${scope.where}`).bind(id, ...scope.params).first();
  if (!g) throw new AppError(404, 'NOT_FOUND', 'Halaqah tidak ditemukan');
  return g;
}

async function setting(db, key, def) {
  const r = await db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first();
  return r?.value ?? def;
}

async function fileResponse(ctx, kind, format, bytes, name, audit) {
  await auditStmt(ctx, { action: 'report.export', entityType: 'report', after: { kind, format, ...audit } }).run();
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': format === 'xlsx' ? XLSX : 'application/pdf',
      'content-disposition': `attachment; filename="${name}.${format}"`,
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    },
  });
}

const prepCtx = async (ctx) => { ctx.today = jakartaDate(ctx.now); return reportMeta(ctx, await setting(ctx.db, 'app_name', 'Rumah Tahfiz')); };

/* ---------------- Kehadiran ---------------- */
async function attendanceReport(ctx) {
  const { from, to } = parseRange(ctx);
  const format = parseFormat(ctx, ['json', 'xlsx', 'pdf']);
  const scope = await getGroupScope(ctx.db, ctx.user);
  const group = await scopedGroup(ctx, scope);
  const gw = group ? ' AND g.id = ?' : '';
  const gp = group ? [group.id] : [];
  const alertPct = Number(await setting(ctx.db, 'attendance_alert_pct', '75')) || 75;

  const base = `FROM attendance_records r JOIN attendance_sessions se ON se.id = r.session_id
    JOIN halaqah_groups g ON g.id = se.group_id AND g.deleted_at IS NULL JOIN students st ON st.id = r.student_id AND st.deleted_at IS NULL
    WHERE se.session_date >= ? AND se.session_date <= ? AND ${scope.where}${gw}`;
  const args = [from, to, ...scope.params, ...gp];
  const recs = (await ctx.db.prepare(
    `SELECT st.id AS student_id, st.nis, st.full_name, g.id AS group_id, g.name AS group_name,
       SUM(r.status = 'hadir') AS hadir, SUM(r.status = 'izin') AS izin, SUM(r.status = 'sakit') AS sakit, SUM(r.status = 'alpa') AS alpa, SUM(r.status = 'terlambat') AS terlambat, COUNT(r.id) AS total
     ${base} GROUP BY st.id, g.id`).bind(...args).all()).results;
  // santri aktif tanpa catatan pada periode tetap ditampilkan (0 catatan), agar laporan lengkap
  const roster = (await ctx.db.prepare(
    `SELECT st.id AS student_id, st.nis, st.full_name, g.id AS group_id, g.name AS group_name FROM students st
     JOIN student_group_assignments a ON a.student_id = st.id AND a.end_date IS NULL JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL
     WHERE st.deleted_at IS NULL AND st.status = 'active' AND ${scope.where}${gw}`).bind(...scope.params, ...gp).all()).results;
  const seen = new Set(recs.map((r) => `${r.student_id}:${r.group_id}`));
  for (const r of roster) if (!seen.has(`${r.student_id}:${r.group_id}`)) recs.push({ ...r, hadir: 0, izin: 0, sakit: 0, alpa: 0, terlambat: 0, total: 0 });
  recs.sort((a, b) => a.group_name.localeCompare(b.group_name, 'id') || a.full_name.localeCompare(b.full_name, 'id'));

  const rows = recs.map((r) => {
    const present_percent = pctOf(r.hadir + r.terlambat, r.total);
    return { ...r, present_percent, needs_attention: present_percent !== null && present_percent < alertPct };
  });
  const totals = { hadir: 0, izin: 0, sakit: 0, alpa: 0, terlambat: 0, total: 0 };
  for (const r of rows) for (const k of Object.keys(totals)) totals[k] += r[k];
  totals.present_percent = pctOf(totals.hadir + totals.terlambat, totals.total);
  const series = (await ctx.db.prepare(
    `SELECT se.session_date AS date, COUNT(r.id) AS total, SUM(r.status IN ('hadir','terlambat')) AS present ${base} GROUP BY se.session_date ORDER BY se.session_date`).bind(...args).all()).results
    .map((s) => ({ ...s, present_percent: pctOf(s.present, s.total) }));
  const sessions = (await ctx.db.prepare(`SELECT COUNT(DISTINCT se.id) AS c ${base}`).bind(...args).first()).c;

  const data = { period: { from, to }, group, alert_pct: alertPct, rows, totals, series, sessions };
  if (format === 'json') return json(data);
  const meta = await prepCtx(ctx);
  const bytes = format === 'xlsx' ? await attendanceXlsx(data, meta) : attendancePdf(data, meta);
  return fileResponse(ctx, 'attendance', format, bytes, `kehadiran-${from}_${to}`, { group_id: group?.id ?? null, from, to, rows: rows.length });
}

/* ---------------- Hafalan ---------------- */
async function memorizationReport(ctx) {
  const { from, to } = parseRange(ctx);
  const format = parseFormat(ctx, ['json', 'xlsx', 'pdf']);
  const scope = await getGroupScope(ctx.db, ctx.user);
  const group = await scopedGroup(ctx, scope);
  const gw = group ? ' AND a.group_id = ?' : '';
  const gp = group ? [group.id] : [];
  const sw = `s.deleted_at IS NULL AND s.status = 'active' AND ${scopeWhere(scope)}${gw}`;
  const sa = [...scope.params, ...gp];

  const students = (await ctx.db.prepare(
    `SELECT s.id, s.nis, s.full_name, g.name AS group_name FROM students s ${SCOPE_JOIN} WHERE ${sw} ORDER BY g.name COLLATE NOCASE, s.full_name COLLATE NOCASE`).bind(...sa).all()).results;
  if (students.length > MAX_STUDENTS) throw validationError({ group_id: `Terlalu banyak santri (${students.length}). Pilih halaqah tertentu (maksimal ${MAX_STUDENTS} santri).` });

  const q = await loadQuran(ctx.db);
  const zrecs = (await ctx.db.prepare(
    `SELECT r.student_id, r.surah_id, r.ayah_start, r.ayah_end, r.record_date FROM memorization_records r JOIN students s ON s.id = r.student_id ${SCOPE_JOIN}
     WHERE r.deleted_at IS NULL AND r.result = 'lanjut' AND r.record_date <= ? AND ${sw}`).bind(to, ...sa).all()).results;
  const byStudent = new Map();
  for (const r of zrecs) { if (!byStudent.has(r.student_id)) byStudent.set(r.student_id, []); byStudent.get(r.student_id).push(r); }
  const counts = async (table, dateCol, extra = '') => new Map((await ctx.db.prepare(
    `SELECT r.student_id, COUNT(*) AS c FROM ${table} r JOIN students s ON s.id = r.student_id ${SCOPE_JOIN}
     WHERE r.deleted_at IS NULL AND r.${dateCol} >= ? AND r.${dateCol} <= ? ${extra} AND ${sw} GROUP BY r.student_id`).bind(from, to, ...sa).all()).results.map((x) => [x.student_id, x.c]));
  const zc = await counts('memorization_records', 'record_date');
  const mc = await counts('murajaah_records', 'record_date');
  const tc = await counts('tasmi_records', 'exam_date');
  const tl = await counts('tasmi_records', 'exam_date', "AND r.status = 'lulus'");

  const rows = students.map((s) => {
    const first = firstFromRecords(q, byStudent.get(s.id) || []);
    const inP = measure(q, first, from, to); const all = measure(q, first, null, to);
    return { student_id: s.id, nis: s.nis, full_name: s.full_name, group_name: s.group_name || '-',
      new_ayat: inP.ayat, new_juz: inP.juz, new_surah: inP.surah, total_ayat: all.ayat, total_juz: all.juz, total_surah: all.surah,
      ziyadah: zc.get(s.id) || 0, murajaah: mc.get(s.id) || 0, tasmi: tc.get(s.id) || 0, tasmi_lulus: tl.get(s.id) || 0 };
  });
  const totals = { new_ayat: 0, total_ayat: 0, ziyadah: 0, murajaah: 0, tasmi: 0, tasmi_lulus: 0 };
  for (const r of rows) for (const k of Object.keys(totals)) totals[k] += r[k];

  const data = { period: { from, to }, group, rows, totals };
  if (format === 'json') return json(data);
  const meta = await prepCtx(ctx);
  const bytes = format === 'xlsx' ? await memorizationXlsx(data, meta) : memorizationPdf(data, meta);
  return fileResponse(ctx, 'memorization', format, bytes, `hafalan-${from}_${to}`, { group_id: group?.id ?? null, from, to, rows: rows.length });
}

/* ---------------- Rapor santri ---------------- */
async function studentReport(ctx) {
  const id = parseId(ctx.params.id);
  const { from, to } = parseRange(ctx);
  const format = parseFormat(ctx, ['json', 'pdf']);
  await loadScopedStudent(ctx, id); // 404 bila di luar scope
  const db = ctx.db;
  const student = await db.prepare(
    `SELECT s.nis, s.full_name, s.gender, g.name AS group_name, t.full_name AS teacher_name, gd.full_name AS guardian_name
     FROM students s LEFT JOIN student_group_assignments a ON a.student_id = s.id AND a.end_date IS NULL LEFT JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL
     LEFT JOIN teachers t ON t.id = g.teacher_id LEFT JOIN guardians gd ON gd.id = s.guardian_id WHERE s.id = ?`).bind(id).first();
  const alertPct = Number(await setting(db, 'attendance_alert_pct', '75')) || 75;

  const a = await db.prepare(
    `SELECT COUNT(*) AS total, SUM(r.status='hadir') AS hadir, SUM(r.status='izin') AS izin, SUM(r.status='sakit') AS sakit, SUM(r.status='alpa') AS alpa, SUM(r.status='terlambat') AS terlambat
     FROM attendance_records r JOIN attendance_sessions se ON se.id = r.session_id WHERE r.student_id = ? AND se.session_date >= ? AND se.session_date <= ?`).bind(id, from, to).first();
  const att = Object.fromEntries(['total', 'hadir', 'izin', 'sakit', 'alpa', 'terlambat'].map((k) => [k, a[k] || 0]));
  att.present_percent = pctOf(att.hadir + att.terlambat, att.total);
  const absences = (await db.prepare(
    `SELECT se.session_date, r.status, r.note FROM attendance_records r JOIN attendance_sessions se ON se.id = r.session_id
     WHERE r.student_id = ? AND se.session_date >= ? AND se.session_date <= ? AND r.status != 'hadir' ORDER BY se.session_date DESC, r.id DESC LIMIT 60`).bind(id, from, to).all()).results;

  const q = await loadQuran(db);
  const first = await firstDates(db, q, id);
  const inP = measure(q, first, from, to); const all = measure(q, first, null, to);
  const perSurah = [];
  for (const s of q.surahs) {
    let covered = 0;
    for (let i = q.offsets[s.id]; i < q.offsets[s.id] + s.ayat_count; i += 1) if (first[i] !== null && first[i] <= to) covered += 1;
    if (covered) perSurah.push({ surah_id: s.id, name: s.name_latin, ayat_count: s.ayat_count, covered, complete: covered === s.ayat_count });
  }
  const ziyadah = (await db.prepare(
    `SELECT r.record_date, sr.name_latin AS surah_name, r.ayah_start, r.ayah_end, r.score_overall, r.score_scale, r.result FROM memorization_records r JOIN surahs sr ON sr.id = r.surah_id
     WHERE r.student_id = ? AND r.deleted_at IS NULL AND r.record_date >= ? AND r.record_date <= ? ORDER BY r.record_date, r.id LIMIT 200`).bind(id, from, to).all()).results;
  const mur = await db.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(ayah_count), 0) AS ayat FROM murajaah_records WHERE student_id = ? AND deleted_at IS NULL AND record_date >= ? AND record_date <= ?`).bind(id, from, to).first();
  const tasmi = (await db.prepare(
    `SELECT r.exam_date, r.scope_type, r.juz_number, sr.name_latin AS surah_name, r.ayah_start, r.ayah_end, r.error_count, r.score, r.score_scale, r.status FROM tasmi_records r LEFT JOIN surahs sr ON sr.id = r.surah_id
     WHERE r.student_id = ? AND r.deleted_at IS NULL AND r.exam_date >= ? AND r.exam_date <= ? ORDER BY r.exam_date, r.id`).bind(id, from, to).all()).results;
  const targets = (await db.prepare(
    `SELECT * FROM memorization_targets WHERE student_id = ? AND deleted_at IS NULL AND valid_from <= ? AND (valid_until IS NULL OR valid_until >= ?) ORDER BY period_type`).bind(id, to, to).all()).results
    .map((t) => ({ id: t.id, period_type: t.period_type, target_ayah: t.target_ayah, target_surah: t.target_surah, target_juz: t.target_juz, progress: achievement(q, first, t, to) }));

  const lulus = tasmi.filter((t) => t.status === 'lulus').length;
  const summary = [
    att.total ? `Kehadiran ${String(att.present_percent).replace('.', ',')}% (${att.hadir + att.terlambat} dari ${att.total} pertemuan)${att.present_percent < alertPct ? ', perlu ditingkatkan' : ''}.` : 'Belum ada catatan kehadiran pada periode ini.',
    `Hafalan baru pada periode ini: ${inP.ayat} ayat. Total hafalan ${all.ayat} ayat (${String(String(Math.round((all.ayat / q.total) * 1000) / 10)).replace('.', ',')}% Al-Qur'an), setara ${String(all.juz).replace('.', ',')} juz.`,
    tasmi.length ? `Ujian tasmi': ${lulus} lulus dari ${tasmi.length} ujian.` : 'Belum ada ujian tasmi\' pada periode ini.',
  ];
  const data = {
    period: { from, to }, alert_pct: alertPct, student, summary,
    attendance: { summary: att, absences },
    memorization: { period: inP, total: all, percent_of_quran: Math.round((all.ayat / q.total) * 1000) / 10, per_surah: perSurah, ziyadah, murajaah: { count: mur.count, ayat: mur.ayat } },
    tasmi, targets,
  };
  if (format === 'json') return json(data);
  const meta = await prepCtx(ctx);
  const safe = student.nis.replace(/[^A-Za-z0-9_-]/g, '');
  return fileResponse(ctx, 'student_report', 'pdf', studentPdf(data, meta), `rapor-${safe || id}-${from}_${to}`, { student_id: id, from, to, label: idDate(to) });
}

export const reportRoutes = [
  { method: 'GET', path: '/api/reports/attendance', auth: true, perm: 'reports:read', handler: attendanceReport },
  { method: 'GET', path: '/api/reports/memorization', auth: true, perm: 'reports:read', handler: memorizationReport },
  { method: 'GET', path: '/api/reports/students/:id', auth: true, perm: 'reports:read', handler: studentReport },
];
