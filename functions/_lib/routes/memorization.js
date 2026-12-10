// Hafalan: ziyadah (hafalan baru), murajaah (pengulangan), tasmi' (ujian). Satu implementasi generik, tiga jenis.
// Rentang selalu per surah + ayat; ayat akhir divalidasi terhadap jumlah ayat surah (server, plus trigger DB sebagai cadangan).
// Mengubah/menghapus catatan = KOREKSI: wajib alasan, tercatat di audit; penghapusan bersifat lunak (soft delete).
import { AppError, json, readJson } from '../http.js';
import { parse, validationError, isValidDate } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { SCOPE_JOIN, scopeWhere, loadScopedStudent } from '../student-scope.js';
import { getGradingScale } from '../settings.js';
import { loadQuran } from '../quran.js';
import { jakartaDate, parseId, queryInt } from '../util.js';

const surahRules = {
  surah_id: { type: 'int', required: true, min: 1, max: 114 },
  ayah_start: { type: 'int', required: true, min: 1, max: 300 },
  ayah_end: { type: 'int', required: true, min: 1, max: 300 },
};
const score = { type: 'int', min: 0, max: 100 };
const NOTES = { type: 'string', max: 500 };

export const KINDS = {
  ziyadah: {
    table: 'memorization_records', dateCol: 'record_date', teacherCol: 'teacher_id', ranged: true,
    scores: ['score_fluency', 'score_tajwid', 'score_makhraj', 'score_overall'],
    cols: ['surah_id', 'ayah_start', 'ayah_end', 'ayah_count', 'score_scale', 'score_fluency', 'score_tajwid', 'score_makhraj', 'score_overall', 'result', 'notes'],
    rules: { ...surahRules, score_fluency: score, score_tajwid: score, score_makhraj: score, score_overall: score, result: { type: 'enum', values: ['lanjut', 'ulang'] }, notes: NOTES },
  },
  murajaah: {
    table: 'murajaah_records', dateCol: 'record_date', teacherCol: 'teacher_id', ranged: true,
    scores: ['quality_score'],
    cols: ['surah_id', 'ayah_start', 'ayah_end', 'ayah_count', 'score_scale', 'quality_score', 'evaluation', 'mistake_notes', 'notes'],
    rules: { ...surahRules, quality_score: score, evaluation: { type: 'enum', values: ['lancar', 'cukup', 'perlu_diulang'] }, mistake_notes: NOTES, notes: NOTES },
  },
  tasmi: {
    table: 'tasmi_records', dateCol: 'exam_date', teacherCol: 'examiner_id', ranged: false,
    scores: ['score'],
    cols: ['scope_type', 'juz_number', 'surah_id', 'ayah_start', 'ayah_end', 'error_count', 'score_scale', 'score', 'status', 'notes'],
    rules: {
      scope_type: { type: 'enum', required: true, values: ['juz', 'surah', 'range'] },
      juz_number: { type: 'int', min: 1, max: 30 },
      surah_id: { type: 'int', min: 1, max: 114 }, ayah_start: { type: 'int', min: 1, max: 300 }, ayah_end: { type: 'int', min: 1, max: 300 },
      error_count: { type: 'int', min: 0, max: 1000 }, score,
      status: { type: 'enum', required: true, values: ['lulus', 'mengulang'] }, notes: NOTES,
    },
  },
};

const kindOf = (ctx) => {
  const k = KINDS[ctx.params.kind];
  if (!k) throw new AppError(404, 'NOT_FOUND', 'Jenis hafalan tidak ditemukan');
  return k;
};
const needReason = (reason) => {
  if (typeof reason !== 'string' || reason.trim().length < 3) throw validationError({ reason: 'Alasan wajib diisi (minimal 3 karakter)' });
  return reason.trim().slice(0, 255);
};

// Validasi lintas-field + normalisasi. v = nilai gabungan (create: body; patch: data lama + perubahan).
function normalize(kind, v, q, scale) {
  const K = KINDS[kind];
  const errs = {};
  const [lo, hi] = scale === '1-5' ? [1, 5] : [0, 100];
  for (const f of K.scores) if (v[f] != null && (v[f] < lo || v[f] > hi)) errs[f] = `Nilai harus ${lo}–${hi}`;
  const checkRange = () => {
    const s = q.byId.get(v.surah_id);
    if (!s) { errs.surah_id = 'Surah tidak ditemukan'; return; }
    if (v.ayah_start == null) errs.ayah_start = 'Wajib diisi';
    if (v.ayah_end == null) errs.ayah_end = 'Wajib diisi';
    if (v.ayah_start == null || v.ayah_end == null) return;
    if (v.ayah_start > s.ayat_count) errs.ayah_start = `${s.name_latin} hanya memiliki ${s.ayat_count} ayat`;
    else if (v.ayah_end > s.ayat_count) errs.ayah_end = `${s.name_latin} hanya memiliki ${s.ayat_count} ayat`;
    else if (v.ayah_end < v.ayah_start) errs.ayah_end = 'Ayat akhir tidak boleh sebelum ayat awal';
  };
  if (K.ranged) {
    checkRange();
    if (!Object.keys(errs).length) v.ayah_count = v.ayah_end - v.ayah_start + 1;
    if (kind === 'ziyadah') v.result ??= 'lanjut';
    if (kind === 'murajaah') v.evaluation ??= 'cukup';
  } else if (v.scope_type === 'juz') {
    if (v.juz_number == null) errs.juz_number = 'Wajib diisi untuk ujian per juz';
    Object.assign(v, { surah_id: null, ayah_start: null, ayah_end: null });
  } else if (v.scope_type === 'surah') {
    if (v.surah_id == null || !q.byId.get(v.surah_id)) errs.surah_id = 'Surah wajib dipilih';
    Object.assign(v, { juz_number: null, ayah_start: null, ayah_end: null });
  } else {
    v.juz_number = null;
    if (v.surah_id == null) errs.surah_id = 'Surah wajib dipilih'; else checkRange();
  }
  if (Object.keys(errs).length) throw validationError(errs);
  return v;
}

const apiShape = (K, row) => ({ date: row[K.dateCol], ...Object.fromEntries(K.cols.map((c) => [c, row[c]])) });
const dateRules = { date: { type: 'date', required: true } };

async function recordsScope(ctx) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  return { scope, where: scopeWhere(scope) };
}

async function loadRecord(ctx, K, id) {
  const { scope, where } = await recordsScope(ctx);
  const row = await ctx.db.prepare(
    `SELECT r.* FROM ${K.table} r JOIN students s ON s.id = r.student_id AND s.deleted_at IS NULL ${SCOPE_JOIN}
     WHERE r.id = ? AND r.deleted_at IS NULL AND ${where}`).bind(id, ...scope.params).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Catatan tidak ditemukan');
  return row;
}

async function duplicateExists(db, K, studentId, v, exceptId = 0) {
  const keys = K.ranged ? ['surah_id', 'ayah_start', 'ayah_end'] : ['scope_type', 'juz_number', 'surah_id', 'ayah_start', 'ayah_end'];
  const row = await db.prepare(
    `SELECT id FROM ${K.table} WHERE student_id = ? AND ${K.dateCol} = ? AND deleted_at IS NULL AND id != ? AND ${keys.map((k) => `${k} IS ?`).join(' AND ')}`)
    .bind(studentId, v.date, exceptId, ...keys.map((k) => v[k] ?? null)).first();
  return !!row;
}

async function create(ctx) {
  const K = kindOf(ctx);
  const raw = await readJson(ctx.request);
  const v = parse(raw, { student_id: { type: 'int', required: true, min: 1 }, teacher_id: { type: 'int', min: 1 }, ...dateRules, ...K.rules });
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
  const q = await loadQuran(ctx.db);
  const scale = await getGradingScale(ctx.db);
  normalize(ctx.params.kind, v, q, scale);
  v.score_scale = scale;
  if (await duplicateExists(ctx.db, K, student.id, v)) throw new AppError(409, 'DUPLICATE', 'Catatan yang sama untuk santri dan tanggal ini sudah ada');
  const cols = ['student_id', K.teacherCol, K.dateCol, ...K.cols, 'created_at', 'updated_at'];
  const vals = [student.id, teacherId, v.date, ...K.cols.map((c) => v[c] ?? null), ctx.nowIso, ctx.nowIso];
  const res = await ctx.db.batch([
    ctx.db.prepare(`INSERT INTO ${K.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...vals),
    auditStmt(ctx, { action: `${ctx.params.kind}.create`, entityType: K.table, entityId: LAST_ID, after: { student_id: student.id, date: v.date, ...Object.fromEntries(K.cols.map((c) => [c, v[c] ?? null])) } }),
  ]);
  return json({ id: res[0].meta.last_row_id }, 201);
}

async function list(ctx) {
  const K = kindOf(ctx);
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const size = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const { scope, where } = await recordsScope(ctx);
  const w = ['r.deleted_at IS NULL', 's.deleted_at IS NULL', where]; const params = [...scope.params];
  const sid = ctx.url.searchParams.get('student_id'); if (sid) { w.push('r.student_id = ?'); params.push(parseId(sid, 'student_id')); }
  const gid = ctx.url.searchParams.get('group_id'); if (gid) { w.push('a.group_id = ?'); params.push(parseId(gid, 'group_id')); }
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = ctx.url.searchParams.get(name);
    if (val) { if (!isValidDate(val)) throw validationError({ [name]: 'Tanggal tidak valid' }); w.push(`r.${K.dateCol} ${op} ?`); params.push(val); }
  }
  const W = w.join(' AND ');
  const from = `FROM ${K.table} r JOIN students s ON s.id = r.student_id ${SCOPE_JOIN} JOIN teachers t ON t.id = r.${K.teacherCol} LEFT JOIN surahs sr ON sr.id = r.surah_id`;
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c ${from} WHERE ${W}`).bind(...params).first()).c;
  const items = (await ctx.db.prepare(
    `SELECT r.*, r.${K.dateCol} AS date, s.full_name AS student_name, s.nis, t.full_name AS teacher_name, sr.name_latin AS surah_name
     ${from} WHERE ${W} ORDER BY r.${K.dateCol} DESC, r.id DESC LIMIT ? OFFSET ?`).bind(...params, size, (page - 1) * size).all()).results;
  return json({ items, total, page, page_size: size });
}

async function update(ctx) {
  const K = kindOf(ctx);
  const id = parseId(ctx.params.id);
  const raw = await readJson(ctx.request);
  const old = await loadRecord(ctx, K, id);
  const patch = parse(raw, { ...dateRules, ...K.rules }, { partial: true });
  const merged = { ...apiShape(K, old), ...patch };
  if (merged.date > jakartaDate(ctx.now)) throw validationError({ date: 'Tanggal tidak boleh melewati hari ini' });
  const q = await loadQuran(ctx.db);
  normalize(ctx.params.kind, merged, q, old.score_scale); // skala catatan tetap skala saat dibuat
  const before = apiShape(K, old);
  const changed = Object.keys(before).filter((k) => (merged[k] ?? null) !== (before[k] ?? null));
  if (!changed.length) return json({ id, changed: 0 });
  const reason = needReason(raw.reason);
  if (await duplicateExists(ctx.db, K, old.student_id, merged, id)) throw new AppError(409, 'DUPLICATE', 'Catatan yang sama untuk santri dan tanggal ini sudah ada');
  const sets = [`${K.dateCol} = ?`, ...K.cols.map((c) => `${c} = ?`), 'updated_at = ?'];
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE ${K.table} SET ${sets.join(', ')} WHERE id = ?`).bind(merged.date, ...K.cols.map((c) => merged[c] ?? null), ctx.nowIso, id),
    auditStmt(ctx, { action: `${ctx.params.kind}.update`, entityType: K.table, entityId: id, reason,
      before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])), after: Object.fromEntries(changed.map((k) => [k, merged[k] ?? null])) }),
  ]);
  return json({ id, changed: changed.length });
}

async function remove(ctx) {
  const K = kindOf(ctx);
  const id = parseId(ctx.params.id);
  let raw = {};
  try { raw = await readJson(ctx.request); } catch { /* alasan divalidasi di bawah */ }
  const old = await loadRecord(ctx, K, id);
  const reason = needReason(raw.reason);
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE ${K.table} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`).bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: `${ctx.params.kind}.delete`, entityType: K.table, entityId: id, reason, before: { student_id: old.student_id, ...apiShape(K, old) } }),
  ]);
  return json({ ok: true });
}

export const memorizationRoutes = [
  { method: 'GET', path: '/api/memorization/:kind', auth: true, perm: 'memorization:read', handler: list },
  { method: 'POST', path: '/api/memorization/:kind', auth: true, perm: 'memorization:write', handler: create },
  { method: 'PATCH', path: '/api/memorization/:kind/:id', auth: true, perm: 'memorization:write', handler: update },
  { method: 'DELETE', path: '/api/memorization/:kind/:id', auth: true, perm: 'memorization:write', handler: remove },
];
