// Mengaji (metode Ummi): progres MEMBACA dari Jilid 1..6 sampai Al-Qur'an.
// Terpisah dari hafalan: di sini yang diukur halaman yang dibaca, bukan ayat yang dihafal.
// Mengubah/menghapus catatan = KOREKSI: wajib alasan, tercatat di audit; hapus bersifat lunak.
import { AppError, json, readJson } from '../http.js';
import { parse, validationError, isValidDate } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { SCOPE_JOIN, scopeWhere, loadScopedStudent } from '../student-scope.js';
import { getGradingScale } from '../settings.js';
import { jakartaDate, parseId, queryInt } from '../util.js';

const score = { type: 'int', min: 0, max: 100 };
const NOTES = { type: 'string', max: 500 };
export const LEVELS = ['jilid_1', 'jilid_2', 'jilid_3', 'jilid_4', 'jilid_5', 'jilid_6', 'al_quran'];

const COLS = ['level_code', 'page_start', 'page_end', 'page_count', 'score_scale',
  'score_fluency', 'score_tajwid', 'score_makhraj', 'score_overall', 'result', 'notes'];

const rules = {
  level_code: { type: 'enum', required: true, values: LEVELS },
  page_start: { type: 'int', required: true, min: 1, max: 1000 },
  page_end: { type: 'int', required: true, min: 1, max: 1000 },
  score_fluency: score, score_tajwid: score, score_makhraj: score, score_overall: score,
  result: { type: 'enum', values: ['lanjut', 'ulang'] },
  notes: NOTES,
};
const dateRules = { date: { type: 'date', required: true } };

const needReason = (reason) => {
  if (typeof reason !== 'string' || reason.trim().length < 3) throw validationError({ reason: 'Alasan wajib diisi (minimal 3 karakter)' });
  return reason.trim().slice(0, 255);
};
const apiShape = (row) => ({ date: row.record_date, ...Object.fromEntries(COLS.map((c) => [c, row[c]])) });

// Validasi lintas-field: rentang halaman, batas halaman jilid, dan skala nilai.
function normalize(v, level, scale) {
  const errs = {};
  const [lo, hi] = scale === '1-5' ? [1, 5] : [0, 100];
  for (const f of ['score_fluency', 'score_tajwid', 'score_makhraj', 'score_overall']) {
    if (v[f] != null && (v[f] < lo || v[f] > hi)) errs[f] = `Nilai harus ${lo}–${hi}`;
  }
  if (v.page_start == null) errs.page_start = 'Wajib diisi';
  if (v.page_end == null) errs.page_end = 'Wajib diisi';
  if (v.page_start != null && v.page_end != null) {
    if (v.page_end < v.page_start) errs.page_end = 'Halaman akhir tidak boleh sebelum halaman awal';
    else if (level?.page_count != null && v.page_end > level.page_count) {
      errs.page_end = `${level.label} hanya memiliki ${level.page_count} halaman`;
    } else v.page_count = v.page_end - v.page_start + 1;
  }
  if (Object.keys(errs).length) throw validationError(errs);
  v.result ??= 'lanjut';
  return v;
}

async function loadLevel(db, code) {
  const row = await db.prepare('SELECT code, label, order_no, page_count FROM ummi_levels WHERE code = ?').bind(code).first();
  if (!row) throw validationError({ level_code: 'Level Ummi tidak ditemukan' });
  return row;
}

async function recordsScope(ctx) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  return { scope, where: scopeWhere(scope) };
}

async function loadRecord(ctx, id) {
  const { scope, where } = await recordsScope(ctx);
  const row = await ctx.db.prepare(
    `SELECT r.* FROM ummi_records r JOIN students s ON s.id = r.student_id AND s.deleted_at IS NULL ${SCOPE_JOIN}
     WHERE r.id = ? AND r.deleted_at IS NULL AND ${where}`).bind(id, ...scope.params).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Catatan tidak ditemukan');
  return row;
}

async function duplicateExists(db, studentId, v, exceptId = 0) {
  const row = await db.prepare(
    `SELECT id FROM ummi_records
     WHERE student_id = ? AND record_date = ? AND level_code = ? AND page_start = ? AND page_end = ?
       AND deleted_at IS NULL AND id != ?`)
    .bind(studentId, v.date, v.level_code, v.page_start, v.page_end, exceptId).first();
  return !!row;
}


// GET /api/ummi/levels — daftar 7 level (untuk dropdown di klien).
async function levels(ctx) {
  const rows = (await ctx.db.prepare('SELECT code, label, order_no, page_count FROM ummi_levels ORDER BY order_no').all()).results;
  return json({ items: rows });
}

async function list(ctx) {
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const size = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const { scope, where } = await recordsScope(ctx);
  const w = ['r.deleted_at IS NULL', 's.deleted_at IS NULL', where]; const params = [...scope.params];
  const sid = ctx.url.searchParams.get('student_id'); if (sid) { w.push('r.student_id = ?'); params.push(parseId(sid, 'student_id')); }
  const lvl = ctx.url.searchParams.get('level_code');
  if (lvl) {
    if (!LEVELS.includes(lvl)) throw validationError({ level_code: 'Level Ummi tidak valid' });
    w.push('r.level_code = ?'); params.push(lvl);
  }
  const gid = ctx.url.searchParams.get('group_id'); if (gid) { w.push('a.group_id = ?'); params.push(parseId(gid, 'group_id')); }
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = ctx.url.searchParams.get(name);
    if (val) { if (!isValidDate(val)) throw validationError({ [name]: 'Tanggal tidak valid' }); w.push(`r.record_date ${op} ?`); params.push(val); }
  }
  const W = w.join(' AND ');
  const from = `FROM ummi_records r JOIN students s ON s.id = r.student_id ${SCOPE_JOIN}
    JOIN teachers t ON t.id = r.teacher_id JOIN ummi_levels ul ON ul.code = r.level_code`;
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c ${from} WHERE ${W}`).bind(...params).first()).c;
  const items = (await ctx.db.prepare(
    `SELECT r.*, r.record_date AS date, s.full_name AS student_name, s.nis, t.full_name AS teacher_name,
            ul.label AS level_label, ul.order_no AS level_order
     ${from} WHERE ${W} ORDER BY r.record_date DESC, r.id DESC LIMIT ? OFFSET ?`).bind(...params, size, (page - 1) * size).all()).results;
  return json({ items, total, page, page_size: size });
}


async function create(ctx) {
  const raw = await readJson(ctx.request);
  const v = parse(raw, { student_id: { type: 'int', required: true, min: 1 }, teacher_id: { type: 'int', min: 1 }, ...dateRules, ...rules });
  const today = jakartaDate(ctx.now);
  if (v.date > today) throw validationError({ date: 'Tanggal tidak boleh melewati hari ini' });
  const { student, scope } = await loadScopedStudent(ctx, v.student_id);
  if (student.status !== 'active') throw validationError({ student_id: 'Santri tidak aktif' });
  let teacherId = scope.restricted ? scope.teacherId : (v.teacher_id ?? student.group_teacher_id);
  if (!teacherId) throw validationError({ teacher_id: 'Santri belum berada di halaqah; pilih pengajar' });
  if (!scope.restricted && v.teacher_id) {
    const t = await ctx.db.prepare('SELECT id FROM teachers WHERE id = ? AND deleted_at IS NULL').bind(v.teacher_id).first();
    if (!t) throw validationError({ teacher_id: 'Pengajar tidak ditemukan' });
    teacherId = t.id;
  }
  const level = await loadLevel(ctx.db, v.level_code);
  const scale = await getGradingScale(ctx.db);
  normalize(v, level, scale);
  v.score_scale = scale;
  if (await duplicateExists(ctx.db, student.id, v)) throw new AppError(409, 'DUPLICATE', 'Catatan yang sama untuk santri dan tanggal ini sudah ada');
  const cols = ['student_id', 'teacher_id', 'record_date', ...COLS, 'created_at', 'updated_at'];
  const vals = [student.id, teacherId, v.date, ...COLS.map((c) => v[c] ?? null), ctx.nowIso, ctx.nowIso];
  const res = await ctx.db.batch([
    ctx.db.prepare(`INSERT INTO ummi_records (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...vals),
    auditStmt(ctx, { action: 'ummi.create', entityType: 'ummi_records', entityId: LAST_ID, after: { student_id: student.id, date: v.date, ...Object.fromEntries(COLS.map((c) => [c, v[c] ?? null])) } }),
  ]);
  return json({ id: res[0].meta.last_row_id }, 201);
}

async function update(ctx) {
  const id = parseId(ctx.params.id);
  const raw = await readJson(ctx.request);
  const old = await loadRecord(ctx, id);
  const patch = parse(raw, { ...dateRules, ...rules }, { partial: true });
  const merged = { ...apiShape(old), ...patch };
  if (merged.date > jakartaDate(ctx.now)) throw validationError({ date: 'Tanggal tidak boleh melewati hari ini' });
  const level = await loadLevel(ctx.db, merged.level_code);
  normalize(merged, level, old.score_scale); // skala catatan tetap skala saat dibuat
  const before = apiShape(old);
  const changed = Object.keys(before).filter((k) => (merged[k] ?? null) !== (before[k] ?? null));
  if (!changed.length) return json({ id, changed: 0 });
  const reason = needReason(raw.reason);
  if (await duplicateExists(ctx.db, old.student_id, merged, id)) throw new AppError(409, 'DUPLICATE', 'Catatan yang sama untuk santri dan tanggal ini sudah ada');
  const sets = ['record_date = ?', ...COLS.map((c) => `${c} = ?`), 'updated_at = ?'];
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE ummi_records SET ${sets.join(', ')} WHERE id = ?`).bind(merged.date, ...COLS.map((c) => merged[c] ?? null), ctx.nowIso, id),
    auditStmt(ctx, { action: 'ummi.update', entityType: 'ummi_records', entityId: id, reason,
      before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])), after: Object.fromEntries(changed.map((k) => [k, merged[k] ?? null])) }),
  ]);
  return json({ id, changed: changed.length });
}

async function remove(ctx) {
  const id = parseId(ctx.params.id);
  let raw = {};
  try { raw = await readJson(ctx.request); } catch { /* alasan divalidasi di bawah */ }
  const old = await loadRecord(ctx, id);
  const reason = needReason(raw.reason);
  await ctx.db.batch([
    ctx.db.prepare('UPDATE ummi_records SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: 'ummi.delete', entityType: 'ummi_records', entityId: id, reason, before: { student_id: old.student_id, ...apiShape(old) } }),
  ]);
  return json({ ok: true });
}

// Izin terpisah dari hafalan: mengaji adalah modul sendiri (ummi:read / ummi:write).
export const ummiRoutes = [
  { method: 'GET', path: '/api/ummi/levels', auth: true, perm: 'ummi:read', handler: levels },
  { method: 'GET', path: '/api/ummi', auth: true, perm: 'ummi:read', handler: list },
  { method: 'POST', path: '/api/ummi', auth: true, perm: 'ummi:write', handler: create },
  { method: 'PATCH', path: '/api/ummi/:id', auth: true, perm: 'ummi:write', handler: update },
  { method: 'DELETE', path: '/api/ummi/:id', auth: true, perm: 'ummi:write', handler: remove },
];

