// Data pengajar. Tulis/baca: admin & super admin (teachers:read/write). Akun login ustaz dapat ditautkan lewat user_id.
import { AppError, json, readJson } from '../http.js';
import { parse, validationError } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { likeEscape, parseId, queryInt } from '../util.js';

const RULES = {
  full_name: { type: 'string', required: true, min: 2, max: 100 },
  gender: { type: 'enum', values: ['L', 'P'] },
  phone: { type: 'string', max: 20, pattern: /^[0-9+\-\s()]{6,20}$/, patternMsg: 'Format nomor telepon tidak valid' },
  address: { type: 'string', max: 255 },
  is_active: { type: 'bool', default: true },
  user_id: { type: 'int', min: 1 },
};

const SELECT = `SELECT t.id, t.full_name, t.gender, t.phone, t.address, t.is_active, t.user_id, t.created_at, u.username,
  (SELECT COUNT(*) FROM halaqah_groups g WHERE g.teacher_id = t.id AND g.deleted_at IS NULL) AS group_count
  FROM teachers t LEFT JOIN users u ON u.id = t.user_id AND u.deleted_at IS NULL`;

const dto = (t) => ({ ...t, is_active: !!t.is_active });
const snap = (t) => ({ full_name: t.full_name, gender: t.gender, phone: t.phone, is_active: !!t.is_active, user_id: t.user_id });

async function find(db, id) {
  const t = await db.prepare(`${SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`).bind(id).first();
  if (!t) throw new AppError(404, 'NOT_FOUND', 'Pengajar tidak ditemukan');
  return t;
}

// Ustaz hanya melihat data pengajarnya sendiri (tautan teachers.user_id); admin/super melihat semua.
async function teacherScope(ctx) {
  if (ctx.user.role === 'teacher') return { where: 't.user_id = ?', params: [ctx.user.id], restricted: true };
  return { where: '1=1', params: [], restricted: false };
}

async function findScoped(ctx, id) {
  const sc = await teacherScope(ctx);
  const t = await ctx.db.prepare(`${SELECT} WHERE t.id = ? AND t.deleted_at IS NULL AND ${sc.where}`).bind(id, ...sc.params).first();
  if (!t) throw new AppError(404, 'NOT_FOUND', 'Pengajar tidak ditemukan');
  return t;
}

// Akun harus berperan ustaz, aktif, dan belum tertaut ke pengajar lain
async function assertLinkable(db, userId, exceptTeacherId = 0) {
  const u = await db
    .prepare(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND r.code = 'teacher' AND u.is_active = 1 AND u.deleted_at IS NULL`)
    .bind(userId)
    .first();
  if (!u) throw validationError({ user_id: 'Akun tidak ditemukan atau bukan akun Ustaz/Ustazah aktif' });
  const used = await db.prepare('SELECT id FROM teachers WHERE user_id = ? AND id <> ?').bind(userId, exceptTeacherId).first();
  if (used) throw new AppError(409, 'CONFLICT', 'Akun sudah tertaut ke pengajar lain', { user_id: 'Akun sudah tertaut ke pengajar lain' });
}

async function list(ctx) {
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const pageSize = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const search = (ctx.url.searchParams.get('search') || '').trim().slice(0, 50);
  const status = ctx.url.searchParams.get('status') || '';
  if (status && !['active', 'inactive'].includes(status)) throw validationError({ status: 'Pilihan tidak valid' });
  const where = ['t.deleted_at IS NULL'];
  const params = [];
  const sc = await teacherScope(ctx);
  if (sc.restricted) { where.push(sc.where); params.push(...sc.params); }
  if (search) { where.push(`t.full_name LIKE ? ESCAPE '\\'`); params.push(`%${likeEscape(search)}%`); }
  if (status) { where.push('t.is_active = ?'); params.push(status === 'active' ? 1 : 0); }
  const w = where.join(' AND ');
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c FROM teachers t WHERE ${w}`).bind(...params).first()).c;
  const rows = (await ctx.db.prepare(`${SELECT} WHERE ${w} ORDER BY t.full_name COLLATE NOCASE, t.id LIMIT ? OFFSET ?`).bind(...params, pageSize, (page - 1) * pageSize).all()).results;
  return json({ items: rows.map(dto), total, page, page_size: pageSize });
}

// Pilihan ringkas untuk dropdown (form halaqah/jadwal): hanya pengajar aktif
async function options(ctx) {
  const rows = (await ctx.db.prepare('SELECT id, full_name FROM teachers WHERE deleted_at IS NULL AND is_active = 1 ORDER BY full_name COLLATE NOCASE').all()).results;
  return json({ items: rows });
}

async function linkableUsers(ctx) {
  const rows = (
    await ctx.db
      .prepare(
        `SELECT u.id, u.username, u.full_name FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.code = 'teacher' AND u.is_active = 1 AND u.deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.user_id = u.id)
         ORDER BY u.full_name COLLATE NOCASE`,
      )
      .all()
  ).results;
  return json({ items: rows });
}

async function get(ctx) {
  return json(dto(await findScoped(ctx, parseId(ctx.params.id))));
}

async function create(ctx) {
  const v = parse(await readJson(ctx.request), RULES);
  if (v.user_id) await assertLinkable(ctx.db, v.user_id);
  const [ins] = await ctx.db.batch([
    ctx.db
      .prepare('INSERT INTO teachers (user_id, full_name, gender, phone, address, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(v.user_id, v.full_name, v.gender, v.phone, v.address, v.is_active ? 1 : 0, ctx.nowIso, ctx.nowIso),
    auditStmt(ctx, { action: 'teacher.create', entityType: 'teacher', entityId: LAST_ID, after: { full_name: v.full_name, user_id: v.user_id } }),
  ]);
  return json(dto(await find(ctx.db, ins.meta.last_row_id)), 201);
}

async function update(ctx) {
  const id = parseId(ctx.params.id);
  const t = await find(ctx.db, id);
  const v = parse(await readJson(ctx.request), RULES, { partial: true });
  if (!Object.keys(v).length) throw validationError({ _: 'Tidak ada data yang diubah' });
  if (v.user_id) await assertLinkable(ctx.db, v.user_id, id);
  if (v.is_active === false && t.is_active) {
    const g = await ctx.db.prepare('SELECT COUNT(*) AS c FROM halaqah_groups WHERE teacher_id = ? AND deleted_at IS NULL AND is_active = 1').bind(id).first();
    if (g.c > 0) throw new AppError(409, 'CONFLICT', 'Pengajar masih membimbing halaqah aktif. Ganti pengajar halaqah tersebut terlebih dahulu.');
  }
  const cols = [];
  const params = [];
  for (const k of ['full_name', 'gender', 'phone', 'address', 'user_id']) if (v[k] !== undefined) { cols.push(`${k} = ?`); params.push(v[k]); }
  if (v.is_active !== undefined) { cols.push('is_active = ?'); params.push(v.is_active ? 1 : 0); }
  cols.push('updated_at = ?'); params.push(ctx.nowIso);
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE teachers SET ${cols.join(', ')} WHERE id = ?`).bind(...params, id),
    auditStmt(ctx, { action: 'teacher.update', entityType: 'teacher', entityId: id, before: snap(t), after: { ...snap(t), ...v } }),
  ]);
  return json(dto(await find(ctx.db, id)));
}

async function remove(ctx) {
  const id = parseId(ctx.params.id);
  const t = await find(ctx.db, id);
  const g = await ctx.db.prepare('SELECT COUNT(*) AS c FROM halaqah_groups WHERE teacher_id = ? AND deleted_at IS NULL').bind(id).first();
  if (g.c > 0) throw new AppError(409, 'CONFLICT', 'Pengajar masih tercatat pada halaqah. Ganti pengajar halaqah tersebut terlebih dahulu.');
  await ctx.db.batch([
    // user_id dilepas agar akun dapat ditautkan ke pengajar lain (kolom user_id bersifat UNIQUE termasuk baris terhapus)
    ctx.db.prepare('UPDATE teachers SET deleted_at = ?, is_active = 0, user_id = NULL, updated_at = ? WHERE id = ?').bind(ctx.nowIso, ctx.nowIso, id),
    ctx.db.prepare('UPDATE schedules SET deleted_at = ?, updated_at = ? WHERE teacher_id = ? AND deleted_at IS NULL').bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: 'teacher.delete', entityType: 'teacher', entityId: id, before: snap(t) }),
  ]);
  return json({ ok: true });
}

export const teacherRoutes = [
  { method: 'GET', path: '/api/teachers', auth: true, perm: 'teachers:read', handler: list },
  { method: 'POST', path: '/api/teachers', auth: true, perm: 'teachers:write', handler: create },
  { method: 'GET', path: '/api/teachers/options', auth: true, perm: 'groups:write', handler: options },
  { method: 'GET', path: '/api/teachers/linkable-users', auth: true, perm: 'teachers:write', handler: linkableUsers },
  { method: 'GET', path: '/api/teachers/:id', auth: true, perm: 'teachers:read', handler: get },
  { method: 'PATCH', path: '/api/teachers/:id', auth: true, perm: 'teachers:write', handler: update },
  { method: 'DELETE', path: '/api/teachers/:id', auth: true, perm: 'teachers:write', handler: remove },
];
