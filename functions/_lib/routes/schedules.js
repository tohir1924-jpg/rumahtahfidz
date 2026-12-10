// Jadwal pembelajaran. Ustaz melihat jadwal halaqah miliknya serta jadwal yang ia ampu (termasuk sebagai pengganti).
// Penulisan hanya admin/super admin. Bentrok jam pada pengajar atau halaqah yang sama ditolak (409).
import { AppError, json, readJson } from '../http.js';
import { parse, validationError } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { parseId } from '../util.js';

const TIME = { type: 'string', pattern: /^([01]\d|2[0-3]):[0-5]\d$/, patternMsg: 'Format jam HH:MM (00:00-23:59)' };
const RULES = {
  group_id: { type: 'int', required: true, min: 1 },
  teacher_id: { type: 'int', min: 1 }, // kosong = pengajar halaqah
  day_of_week: { type: 'int', required: true, min: 1, max: 7 },
  start_time: { ...TIME, required: true },
  end_time: { ...TIME, required: true },
  subject: { type: 'string', max: 100 },
  effective_from: { type: 'date' },
  effective_until: { type: 'date' },
  is_active: { type: 'bool', default: true },
};

const SELECT = `SELECT sc.id, sc.group_id, g.name AS group_name, sc.teacher_id, t.full_name AS teacher_name, sc.day_of_week,
  sc.start_time, sc.end_time, sc.subject, sc.effective_from, sc.effective_until, sc.is_active
  FROM schedules sc JOIN halaqah_groups g ON g.id = sc.group_id JOIN teachers t ON t.id = sc.teacher_id`;

const dto = (r) => ({ ...r, is_active: !!r.is_active });
const snap = (r) => ({ group_id: r.group_id, teacher_id: r.teacher_id, day_of_week: r.day_of_week, start_time: r.start_time, end_time: r.end_time, is_active: !!r.is_active });

// Fragmen scope: admin semua; ustaz = halaqah miliknya ATAU jadwal yang ia ampu
async function scopeFragment(ctx) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  if (!scope.restricted) return { where: '1=1', params: [] };
  if (!scope.teacherId) return { where: '1=0', params: [] };
  return { where: '(g.teacher_id = ? OR sc.teacher_id = ?)', params: [scope.teacherId, scope.teacherId] };
}

async function findScoped(ctx, id) {
  const sc = await scopeFragment(ctx);
  const r = await ctx.db.prepare(`${SELECT} WHERE sc.id = ? AND sc.deleted_at IS NULL AND g.deleted_at IS NULL AND ${sc.where}`).bind(id, ...sc.params).first();
  if (!r) throw new AppError(404, 'NOT_FOUND', 'Jadwal tidak ditemukan');
  return r;
}

async function list(ctx) {
  const q = ctx.url.searchParams;
  const where = ['sc.deleted_at IS NULL', 'g.deleted_at IS NULL'];
  const params = [];
  const sc = await scopeFragment(ctx);
  where.push(sc.where); params.push(...sc.params);
  for (const [name, col] of [['group_id', 'sc.group_id'], ['teacher_id', 'sc.teacher_id'], ['day', 'sc.day_of_week']]) {
    const raw = q.get(name);
    if (raw === null || raw === '') continue;
    if (!/^\d{1,12}$/.test(raw) || (name === 'day' && (Number(raw) < 1 || Number(raw) > 7))) throw validationError({ [name]: 'Pilihan tidak valid' });
    where.push(`${col} = ?`); params.push(Number(raw));
  }
  const rows = (await ctx.db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY sc.day_of_week, sc.start_time, g.name COLLATE NOCASE LIMIT 500`).bind(...params).all()).results;
  return json({ items: rows.map(dto) });
}

async function get(ctx) {
  return json(dto(await findScoped(ctx, parseId(ctx.params.id))));
}

function validateLogic(v) {
  const errors = {};
  if (v.start_time && v.end_time && v.end_time <= v.start_time) errors.end_time = 'Jam selesai harus setelah jam mulai';
  if (v.effective_from && v.effective_until && v.effective_until < v.effective_from) errors.effective_until = 'Tidak boleh sebelum tanggal mulai berlaku';
  if (Object.keys(errors).length) throw validationError(errors);
}

// Dua jadwal bentrok bila hari sama, jam beririsan, dan masa berlakunya beririsan.
export async function assertNoConflict(db, m, exceptId = 0) {
  const sql = (col) => `SELECT sc.id, g.name AS group_name, sc.start_time, sc.end_time FROM schedules sc JOIN halaqah_groups g ON g.id = sc.group_id
    WHERE sc.deleted_at IS NULL AND sc.is_active = 1 AND g.deleted_at IS NULL AND sc.id <> ? AND sc.${col} = ? AND sc.day_of_week = ?
      AND sc.start_time < ? AND sc.end_time > ?
      AND (sc.effective_from IS NULL OR ? IS NULL OR sc.effective_from <= ?)
      AND (sc.effective_until IS NULL OR ? IS NULL OR ? <= sc.effective_until)
    LIMIT 1`;
  const bindFor = (id) => [exceptId, id, m.day_of_week, m.end_time, m.start_time, m.effective_until, m.effective_until, m.effective_from, m.effective_from];
  const t = await db.prepare(sql('teacher_id')).bind(...bindFor(m.teacher_id)).first();
  if (t) throw new AppError(409, 'CONFLICT', `Pengajar sudah memiliki jadwal ${t.start_time}-${t.end_time} (${t.group_name}) pada hari tersebut`, { start_time: 'Bentrok dengan jadwal pengajar' });
  const g = await db.prepare(sql('group_id')).bind(...bindFor(m.group_id)).first();
  if (g) throw new AppError(409, 'CONFLICT', `Halaqah sudah memiliki jadwal ${g.start_time}-${g.end_time} pada hari tersebut`, { start_time: 'Bentrok dengan jadwal halaqah' });
}

async function resolveRefs(db, m) {
  const g = await db.prepare('SELECT id, teacher_id FROM halaqah_groups WHERE id = ? AND deleted_at IS NULL AND is_active = 1').bind(m.group_id).first();
  if (!g) throw validationError({ group_id: 'Halaqah tidak ditemukan atau tidak aktif' });
  const teacherId = m.teacher_id ?? g.teacher_id;
  const t = await db.prepare('SELECT id FROM teachers WHERE id = ? AND deleted_at IS NULL AND is_active = 1').bind(teacherId).first();
  if (!t) throw validationError({ teacher_id: 'Pengajar tidak ditemukan atau tidak aktif' });
  return teacherId;
}

async function create(ctx) {
  const v = parse(await readJson(ctx.request), RULES);
  validateLogic(v);
  const teacherId = await resolveRefs(ctx.db, v);
  const m = { ...v, teacher_id: teacherId };
  if (v.is_active) await assertNoConflict(ctx.db, m);
  const [ins] = await ctx.db.batch([
    ctx.db
      .prepare(`INSERT INTO schedules (group_id, teacher_id, day_of_week, start_time, end_time, subject, effective_from, effective_until, is_active, created_at, updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(m.group_id, m.teacher_id, m.day_of_week, m.start_time, m.end_time, m.subject, m.effective_from, m.effective_until, v.is_active ? 1 : 0, ctx.nowIso, ctx.nowIso),
    auditStmt(ctx, { action: 'schedule.create', entityType: 'schedule', entityId: LAST_ID, after: snap(m) }),
  ]);
  return json(dto(await findScoped(ctx, ins.meta.last_row_id)), 201);
}

async function update(ctx) {
  const id = parseId(ctx.params.id);
  const cur = await findScoped(ctx, id);
  const v = parse(await readJson(ctx.request), RULES, { partial: true });
  if (!Object.keys(v).length) throw validationError({ _: 'Tidak ada data yang diubah' });
  const merged = { ...cur, ...v };
  if (v.teacher_id === null) merged.teacher_id = (await ctx.db.prepare('SELECT teacher_id FROM halaqah_groups WHERE id = ?').bind(merged.group_id).first()).teacher_id;
  validateLogic(merged);
  if (v.group_id !== undefined || v.teacher_id !== undefined) await resolveRefs(ctx.db, merged);
  const active = v.is_active !== undefined ? v.is_active : !!cur.is_active;
  if (active) await assertNoConflict(ctx.db, merged, id);

  const cols = [];
  const params = [];
  for (const k of ['group_id', 'day_of_week', 'start_time', 'end_time', 'subject', 'effective_from', 'effective_until']) {
    if (v[k] !== undefined) { cols.push(`${k} = ?`); params.push(v[k]); }
  }
  if (v.teacher_id !== undefined) { cols.push('teacher_id = ?'); params.push(merged.teacher_id); }
  if (v.is_active !== undefined) { cols.push('is_active = ?'); params.push(v.is_active ? 1 : 0); }
  cols.push('updated_at = ?'); params.push(ctx.nowIso);
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE schedules SET ${cols.join(', ')} WHERE id = ?`).bind(...params, id),
    auditStmt(ctx, { action: 'schedule.update', entityType: 'schedule', entityId: id, before: snap(cur), after: snap(merged) }),
  ]);
  return json(dto(await findScoped(ctx, id)));
}

async function remove(ctx) {
  const id = parseId(ctx.params.id);
  const cur = await findScoped(ctx, id);
  await ctx.db.batch([
    ctx.db.prepare('UPDATE schedules SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: 'schedule.delete', entityType: 'schedule', entityId: id, before: snap(cur) }),
  ]);
  return json({ ok: true });
}

export const scheduleRoutes = [
  { method: 'GET', path: '/api/schedules', auth: true, perm: 'schedules:read', handler: list },
  { method: 'POST', path: '/api/schedules', auth: true, perm: 'schedules:write', handler: create },
  { method: 'GET', path: '/api/schedules/:id', auth: true, perm: 'schedules:read', handler: get },
  { method: 'PATCH', path: '/api/schedules/:id', auth: true, perm: 'schedules:write', handler: update },
  { method: 'DELETE', path: '/api/schedules/:id', auth: true, perm: 'schedules:write', handler: remove },
];
