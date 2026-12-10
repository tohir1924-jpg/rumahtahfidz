// Target hafalan dan capaian. Capaian dihitung dari ziyadah berhasil tanpa hitung ganda (lihat progress.js).
// Satu target per santri per jenis periode untuk rentang tanggal yang sama (tidak boleh tumpang tindih).
import { AppError, json, readJson } from '../http.js';
import { parse, validationError, isValidDate } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { SCOPE_JOIN, scopeWhere, loadScopedStudent } from '../student-scope.js';
import { loadQuran } from '../quran.js';
import { firstDates, measure, achievement } from '../progress.js';
import { jakartaDate, parseId, queryInt } from '../util.js';

const PERIODS = ['harian', 'mingguan', 'bulanan', 'total'];
const RULES = {
  period_type: { type: 'enum', required: true, values: PERIODS },
  target_ayah: { type: 'int', min: 1, max: 6236 },
  target_surah: { type: 'int', min: 1, max: 114 },
  valid_from: { type: 'date', required: true },
  valid_until: { type: 'date' },
  notes: { type: 'string', max: 500 },
};

function juzValue(raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw > 30) throw validationError({ target_juz: 'Juz harus lebih dari 0 dan paling banyak 30' });
  return Math.round(raw * 100) / 100;
}

function checkShape(t) {
  if (t.target_ayah == null && t.target_surah == null && t.target_juz == null) throw validationError({ target_ayah: 'Isi minimal salah satu: ayat, surah, atau juz' });
  if (t.valid_until && t.valid_until < t.valid_from) throw validationError({ valid_until: 'Tanggal akhir tidak boleh sebelum tanggal mulai' });
}

async function overlaps(db, studentId, t, exceptId = 0) {
  const row = await db.prepare(
    `SELECT id FROM memorization_targets WHERE student_id = ? AND period_type = ? AND deleted_at IS NULL AND id != ?
       AND valid_from <= COALESCE(?, '9999-12-31') AND COALESCE(valid_until, '9999-12-31') >= ?`)
    .bind(studentId, t.period_type, exceptId, t.valid_until ?? null, t.valid_from).first();
  return !!row;
}

const dto = (r) => ({ id: r.id, student_id: r.student_id, period_type: r.period_type, target_ayah: r.target_ayah, target_surah: r.target_surah, target_juz: r.target_juz, valid_from: r.valid_from, valid_until: r.valid_until, notes: r.notes });

async function loadTarget(ctx, id) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  const row = await ctx.db.prepare(
    `SELECT m.* FROM memorization_targets m JOIN students s ON s.id = m.student_id AND s.deleted_at IS NULL ${SCOPE_JOIN}
     WHERE m.id = ? AND m.deleted_at IS NULL AND ${scopeWhere(scope)}`).bind(id, ...scope.params).first();
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Target tidak ditemukan');
  return row;
}

async function create(ctx) {
  const raw = await readJson(ctx.request);
  const v = parse(raw, { student_id: { type: 'int', required: true, min: 1 }, ...RULES });
  v.target_juz = juzValue(raw.target_juz) ?? null;
  checkShape(v);
  const { student } = await loadScopedStudent(ctx, v.student_id);
  if (student.status !== 'active') throw validationError({ student_id: 'Santri tidak aktif' });
  if (await overlaps(ctx.db, student.id, v)) throw new AppError(409, 'TARGET_OVERLAP', `Sudah ada target ${v.period_type} yang berlaku pada rentang tanggal ini. Ubah atau akhiri target tersebut terlebih dahulu.`);
  const res = await ctx.db.batch([
    ctx.db.prepare(`INSERT INTO memorization_targets (student_id, period_type, target_ayah, target_surah, target_juz, valid_from, valid_until, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(student.id, v.period_type, v.target_ayah, v.target_surah, v.target_juz, v.valid_from, v.valid_until, v.notes, ctx.user.id, ctx.nowIso, ctx.nowIso),
    auditStmt(ctx, { action: 'target.create', entityType: 'memorization_target', entityId: LAST_ID, after: { student_id: student.id, ...v } }),
  ]);
  return json({ id: res[0].meta.last_row_id }, 201);
}

async function update(ctx) {
  const id = parseId(ctx.params.id);
  const raw = await readJson(ctx.request);
  const old = await loadTarget(ctx, id);
  const { period_type: _ignored, ...rules } = RULES;
  const patch = parse(raw, rules, { partial: true });
  if ('target_juz' in raw) patch.target_juz = juzValue(raw.target_juz);
  if ('period_type' in raw && raw.period_type !== old.period_type) throw validationError({ period_type: 'Jenis periode tidak dapat diubah; buat target baru' });
  const merged = { ...dto(old), ...patch };
  checkShape(merged);
  const keys = ['target_ayah', 'target_surah', 'target_juz', 'valid_from', 'valid_until', 'notes'];
  const changed = keys.filter((k) => (merged[k] ?? null) !== (old[k] ?? null));
  if (!changed.length) return json({ id, changed: 0 });
  if (await overlaps(ctx.db, old.student_id, merged, id)) throw new AppError(409, 'TARGET_OVERLAP', 'Rentang tanggal tumpang tindih dengan target lain untuk periode yang sama');
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE memorization_targets SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => merged[k] ?? null), ctx.nowIso, id),
    auditStmt(ctx, { action: 'target.update', entityType: 'memorization_target', entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, old[k] ?? null])), after: Object.fromEntries(changed.map((k) => [k, merged[k] ?? null])) }),
  ]);
  return json({ id, changed: changed.length });
}

async function remove(ctx) {
  const id = parseId(ctx.params.id);
  const old = await loadTarget(ctx, id);
  await ctx.db.batch([
    ctx.db.prepare('UPDATE memorization_targets SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: 'target.delete', entityType: 'memorization_target', entityId: id, before: dto(old) }),
  ]);
  return json({ ok: true });
}

async function list(ctx) {
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const size = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 50 });
  const asOf = ctx.url.searchParams.get('as_of') || jakartaDate(ctx.now);
  if (!isValidDate(asOf) || asOf > jakartaDate(ctx.now)) throw validationError({ as_of: 'Tanggal acuan tidak valid' });
  const scope = await getGroupScope(ctx.db, ctx.user);
  const w = ['m.deleted_at IS NULL', 's.deleted_at IS NULL', scopeWhere(scope)]; const params = [...scope.params];
  const sid = ctx.url.searchParams.get('student_id'); if (sid) { w.push('m.student_id = ?'); params.push(parseId(sid, 'student_id')); }
  const gid = ctx.url.searchParams.get('group_id'); if (gid) { w.push('a.group_id = ?'); params.push(parseId(gid, 'group_id')); }
  const per = ctx.url.searchParams.get('period_type'); if (per) { if (!PERIODS.includes(per)) throw validationError({ period_type: 'Pilihan tidak valid' }); w.push('m.period_type = ?'); params.push(per); }
  if (ctx.url.searchParams.get('active') === '1') { w.push('m.valid_from <= ? AND (m.valid_until IS NULL OR m.valid_until >= ?)'); params.push(asOf, asOf); }
  const W = w.join(' AND ');
  const from = `FROM memorization_targets m JOIN students s ON s.id = m.student_id ${SCOPE_JOIN}`;
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c ${from} WHERE ${W}`).bind(...params).first()).c;
  const rows = (await ctx.db.prepare(
    `SELECT m.*, s.full_name AS student_name, s.nis, g.name AS group_name ${from} WHERE ${W} ORDER BY s.full_name COLLATE NOCASE, m.valid_from DESC, m.id DESC LIMIT ? OFFSET ?`)
    .bind(...params, size, (page - 1) * size).all()).results;
  const q = await loadQuran(ctx.db);
  const cache = new Map();
  const items = [];
  for (const r of rows) {
    if (!cache.has(r.student_id)) cache.set(r.student_id, await firstDates(ctx.db, q, r.student_id));
    items.push({ ...dto(r), student_name: r.student_name, nis: r.nis, group_name: r.group_name, progress: achievement(q, cache.get(r.student_id), r, asOf) });
  }
  return json({ items, total, page, page_size: size, as_of: asOf });
}

// Ringkasan hafalan satu santri: total ayat unik, juz ekuivalen, surah tuntas, rincian per surah, target aktif, aktivitas terbaru.
async function studentProgress(ctx) {
  const id = parseId(ctx.params.id);
  const { student } = await loadScopedStudent(ctx, id);
  const asOf = jakartaDate(ctx.now);
  const q = await loadQuran(ctx.db);
  const first = await firstDates(ctx.db, q, id);
  const all = measure(q, first);
  const perSurah = [];
  for (const s of q.surahs) {
    let covered = 0;
    for (let i = q.offsets[s.id]; i < q.offsets[s.id] + s.ayat_count; i += 1) if (first[i] !== null) covered += 1;
    if (covered) perSurah.push({ surah_id: s.id, name: s.name_latin, ayat_count: s.ayat_count, covered, complete: covered === s.ayat_count });
  }
  const targets = (await ctx.db.prepare(
    `SELECT * FROM memorization_targets WHERE student_id = ? AND deleted_at IS NULL AND (valid_until IS NULL OR valid_until >= ?) ORDER BY period_type, valid_from`).bind(id, asOf).all()).results
    .map((t) => ({ ...dto(t), progress: achievement(q, first, t, asOf) }));
  const since = new Date(new Date(`${asOf}T00:00:00Z`).getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const count = async (table, col) => (await ctx.db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE student_id = ? AND deleted_at IS NULL AND ${col} >= ?`).bind(id, since).first()).c;
  const lastZ = await ctx.db.prepare(
    `SELECT r.record_date, r.surah_id, sr.name_latin AS surah_name, r.ayah_start, r.ayah_end, r.result FROM memorization_records r JOIN surahs sr ON sr.id = r.surah_id
     WHERE r.student_id = ? AND r.deleted_at IS NULL ORDER BY r.record_date DESC, r.id DESC LIMIT 1`).bind(id).first();
  return json({
    student: { id: student.id, full_name: student.full_name },
    memorized: { ayat: all.ayat, percent_of_quran: Math.round((all.ayat / q.total) * 1000) / 10, juz: all.juz, surah_complete: all.surah, total_ayat: q.total },
    per_surah: perSurah, targets, last_ziyadah: lastZ || null,
    last_30_days: { ziyadah: await count('memorization_records', 'record_date'), murajaah: await count('murajaah_records', 'record_date'), tasmi: await count('tasmi_records', 'exam_date') },
  });
}

export const targetRoutes = [
  { method: 'GET', path: '/api/targets', auth: true, perm: 'targets:read', handler: list },
  { method: 'POST', path: '/api/targets', auth: true, perm: 'targets:write', handler: create },
  { method: 'PATCH', path: '/api/targets/:id', auth: true, perm: 'targets:write', handler: update },
  { method: 'DELETE', path: '/api/targets/:id', auth: true, perm: 'targets:write', handler: remove },
  { method: 'GET', path: '/api/progress/students/:id', auth: true, perm: 'memorization:read', handler: studentProgress },
];
