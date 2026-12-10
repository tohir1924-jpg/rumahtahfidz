// Portal wali (guardian): HANYA BACA data anak sendiri. Tidak ada endpoint tulis di sini.
// Semua handler memakai loadPortalStudent/guardianIdFor (portal-scope.js); santri di luar
// hak wali dijawab 404. Permission portal:*:read memberi gerbang masukan per modul.
import { json } from '../http.js';
import { validationError, isValidDate } from '../validate.js';
import { guardianIdFor, loadPortalStudent } from '../portal-scope.js';
import { loadQuran } from '../quran.js';
import { firstDates, measure, achievement } from '../progress.js';
import { ummiProgress } from '../ummi-progress.js';
import { jakartaDate, parseId } from '../util.js';

const CHILD_LIST = `SELECT s.id, s.nis, s.full_name, s.gender, s.status,
    g.id AS group_id, g.name AS group_name, t.full_name AS teacher_name
  FROM students s
  LEFT JOIN student_group_assignments a ON a.student_id = s.id AND a.end_date IS NULL
  LEFT JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL
  LEFT JOIN teachers t ON t.id = g.teacher_id
  WHERE s.guardian_id = ? AND s.deleted_at IS NULL
  ORDER BY s.full_name COLLATE NOCASE, s.id`;

async function childrenRows(db, gid) {
  if (!gid) return [];
  return (await db.prepare(CHILD_LIST).bind(gid).all()).results;
}

// GET /api/portal/children — daftar anak wali yang login.
async function children(ctx) {
  const gid = await guardianIdFor(ctx.db, ctx.user);
  return json({ items: await childrenRows(ctx.db, gid) });
}

// GET /api/portal/children/:id — profil anak + jadwal halaqahnya.
async function child(ctx) {
  const s = await loadPortalStudent(ctx, parseId(ctx.params.id));
  const today = jakartaDate(ctx.now);
  const schedules = s.group_id
    ? (await ctx.db.prepare(
        `SELECT sc.id, sc.day_of_week, sc.start_time, sc.end_time, sc.subject, t.full_name AS teacher_name
         FROM schedules sc JOIN teachers t ON t.id = sc.teacher_id
         WHERE sc.group_id = ? AND sc.deleted_at IS NULL AND sc.is_active = 1
           AND (sc.effective_from IS NULL OR sc.effective_from <= ?)
           AND (sc.effective_until IS NULL OR sc.effective_until >= ?)
         ORDER BY sc.day_of_week, sc.start_time`).bind(s.group_id, today, today).all()).results
    : [];
  return json({ ...s, schedules });
}

// GET /api/portal/children/:id/attendance — ringkasan + riwayat presensi anak (rentang opsional).
async function attendance(ctx) {
  const s = await loadPortalStudent(ctx, parseId(ctx.params.id));
  const where = ['r.student_id = ?'];
  const params = [s.id];
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = ctx.url.searchParams.get(name);
    if (val) {
      if (!isValidDate(val)) throw validationError({ [name]: 'Tanggal tidak valid (format YYYY-MM-DD)' });
      where.push(`ses.session_date ${op} ?`);
      params.push(val);
    }
  }
  const W = where.join(' AND ');
  const sum = await ctx.db.prepare(
    `SELECT COUNT(*) AS total, SUM(r.status='hadir') AS hadir, SUM(r.status='terlambat') AS terlambat,
            SUM(r.status='izin') AS izin, SUM(r.status='sakit') AS sakit, SUM(r.status='alpa') AS alpa
     FROM attendance_records r JOIN attendance_sessions ses ON ses.id = r.session_id WHERE ${W}`).bind(...params).first();
  const summary = { total: sum.total || 0, hadir: sum.hadir || 0, terlambat: sum.terlambat || 0, izin: sum.izin || 0, sakit: sum.sakit || 0, alpa: sum.alpa || 0 };
  summary.present_percent = summary.total ? Math.round(((summary.hadir + summary.terlambat) / summary.total) * 1000) / 10 : null;
  const items = (await ctx.db.prepare(
    `SELECT ses.session_date, r.status, r.note, g.name AS group_name, sc.start_time, sc.end_time
     FROM attendance_records r JOIN attendance_sessions ses ON ses.id = r.session_id
     JOIN halaqah_groups g ON g.id = ses.group_id LEFT JOIN schedules sc ON sc.id = ses.schedule_id
     WHERE ${W} ORDER BY ses.session_date DESC, ses.id DESC LIMIT 100`).bind(...params).all()).results;
  return json({ summary, items });
}

// GET /api/portal/children/:id/memorization — progres hafalan anak (tanpa hitung ganda).
async function memorization(ctx) {
  const s = await loadPortalStudent(ctx, parseId(ctx.params.id));
  const asOf = jakartaDate(ctx.now);
  const q = await loadQuran(ctx.db);
  const first = await firstDates(ctx.db, q, s.id);
  const all = measure(q, first);
  const perSurah = [];
  for (const su of q.surahs) {
    let covered = 0;
    for (let i = q.offsets[su.id]; i < q.offsets[su.id] + su.ayat_count; i += 1) if (first[i] !== null) covered += 1;
    if (covered) perSurah.push({ surah_id: su.id, name: su.name_latin, ayat_count: su.ayat_count, covered, complete: covered === su.ayat_count });
  }
  const targets = (await ctx.db.prepare(
    `SELECT * FROM memorization_targets WHERE student_id = ? AND deleted_at IS NULL AND (valid_until IS NULL OR valid_until >= ?)
     ORDER BY period_type, valid_from`).bind(s.id, asOf).all()).results
    .map((t) => ({ id: t.id, period_type: t.period_type, target_ayah: t.target_ayah, target_surah: t.target_surah, target_juz: t.target_juz, valid_from: t.valid_from, valid_until: t.valid_until, progress: achievement(q, first, t, asOf) }));
  const lastZ = await ctx.db.prepare(
    `SELECT r.record_date, sr.name_latin AS surah_name, r.ayah_start, r.ayah_end, r.result
     FROM memorization_records r JOIN surahs sr ON sr.id = r.surah_id
     WHERE r.student_id = ? AND r.deleted_at IS NULL ORDER BY r.record_date DESC, r.id DESC LIMIT 1`).bind(s.id).first();
  return json({
    student: { id: s.id, full_name: s.full_name },
    memorized: { ayat: all.ayat, percent_of_quran: Math.round((all.ayat / q.total) * 1000) / 10, juz: all.juz, surah_complete: all.surah, total_ayat: q.total },
    per_surah: perSurah, targets, last_ziyadah: lastZ || null,
  });
}

// GET /api/portal/children/:id/ummi — progres mengaji (Ummi) anak + catatan terbaru.
async function ummi(ctx) {
  const s = await loadPortalStudent(ctx, parseId(ctx.params.id));
  const levels = (await ctx.db.prepare('SELECT code, label, order_no, page_count FROM ummi_levels ORDER BY order_no').all()).results;
  const rows = (await ctx.db.prepare(
    'SELECT level_code, page_start, page_end, record_date FROM ummi_records WHERE student_id = ? AND deleted_at IS NULL').bind(s.id).all()).results;
  const progress = ummiProgress(rows, levels, {});
  const records = (await ctx.db.prepare(
    `SELECT r.record_date, r.level_code, ul.label AS level_label, r.page_start, r.page_end, r.page_count,
            r.score_overall, r.score_scale, r.result, r.notes
     FROM ummi_records r JOIN ummi_levels ul ON ul.code = r.level_code
     WHERE r.student_id = ? AND r.deleted_at IS NULL ORDER BY r.record_date DESC, r.id DESC LIMIT 30`).bind(s.id).all()).results;
  return json({ progress, records });
}

// GET /api/portal/dashboard — ringkasan seluruh anak wali (kehadiran, hafalan, mengaji).
async function dashboard(ctx) {
  const gid = await guardianIdFor(ctx.db, ctx.user);
  const rows = await childrenRows(ctx.db, gid);
  const q = await loadQuran(ctx.db);
  const levels = (await ctx.db.prepare('SELECT code, label, order_no, page_count FROM ummi_levels ORDER BY order_no').all()).results;
  const children = [];
  for (const c of rows) {
    const att = await ctx.db.prepare(
      `SELECT COUNT(*) AS total, SUM(r.status IN ('hadir','terlambat')) AS present
       FROM attendance_records r WHERE r.student_id = ?`).bind(c.id).first();
    const mem = measure(q, await firstDates(ctx.db, q, c.id));
    const ummiRows = (await ctx.db.prepare(
      'SELECT level_code, page_start, page_end, record_date FROM ummi_records WHERE student_id = ? AND deleted_at IS NULL').bind(c.id).all()).results;
    const up = ummiProgress(ummiRows, levels, {});
    children.push({
      ...c,
      attendance: { total: att.total || 0, present: att.present || 0, present_percent: att.total ? Math.round((att.present / att.total) * 1000) / 10 : null },
      memorized: { ayat: mem.ayat, juz: mem.juz, surah_complete: mem.surah },
      ummi: up.current ? { level_code: up.current.code, level_label: up.current.label, percent: up.current.percent } : null,
    });
  }
  return json({ children });
}

export const portalRoutes = [
  { method: 'GET', path: '/api/portal/dashboard', auth: true, perm: 'portal:view', handler: dashboard },
  { method: 'GET', path: '/api/portal/children', auth: true, perm: 'portal:students:read', handler: children },
  { method: 'GET', path: '/api/portal/children/:id', auth: true, perm: 'portal:students:read', handler: child },
  { method: 'GET', path: '/api/portal/children/:id/attendance', auth: true, perm: 'portal:attendance:read', handler: attendance },
  { method: 'GET', path: '/api/portal/children/:id/memorization', auth: true, perm: 'portal:memorization:read', handler: memorization },
  { method: 'GET', path: '/api/portal/children/:id/ummi', auth: true, perm: 'portal:ummi:read', handler: ummi },
];
