// Kelompok halaqah + anggota. Ustaz hanya melihat halaqah miliknya (scope); halaqah lain dijawab 404.
import { AppError, json, readJson } from '../http.js';
import { parse, validationError } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { assertCapacity, capacityGuardStmt, currentAssignment, loadActiveGroup, moveStatements, runBatch } from '../assignments.js';
import { assertNoConflict } from './schedules.js';
import { jakartaDate, likeEscape, parseId, queryInt } from '../util.js';

const RULES = {
  name: { type: 'string', required: true, min: 2, max: 80 },
  teacher_id: { type: 'int', required: true, min: 1 },
  capacity: { type: 'int', min: 1, max: 100, default: 15 },
  description: { type: 'string', max: 255 },
  is_active: { type: 'bool', default: true },
};

const SELECT = `SELECT g.id, g.name, g.teacher_id, t.full_name AS teacher_name, g.capacity, g.description, g.is_active, g.created_at,
  (SELECT COUNT(*) FROM student_group_assignments a JOIN students s ON s.id = a.student_id AND s.deleted_at IS NULL
     WHERE a.group_id = g.id AND a.end_date IS NULL) AS member_count
  FROM halaqah_groups g JOIN teachers t ON t.id = g.teacher_id`;

const dto = (g) => ({ ...g, is_active: !!g.is_active });
const snap = (g) => ({ name: g.name, teacher_id: g.teacher_id, capacity: g.capacity, is_active: !!g.is_active });

// Mengembalikan halaqah bila ada dalam scope pengguna; selain itu 404 (tidak membocorkan keberadaan ID)
async function findScoped(ctx, id) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  const g = await ctx.db.prepare(`${SELECT} WHERE g.id = ? AND g.deleted_at IS NULL AND ${scope.where}`).bind(id, ...scope.params).first();
  if (!g) throw new AppError(404, 'NOT_FOUND', 'Halaqah tidak ditemukan');
  return g;
}

async function assertTeacher(db, teacherId) {
  const t = await db.prepare('SELECT id FROM teachers WHERE id = ? AND deleted_at IS NULL AND is_active = 1').bind(teacherId).first();
  if (!t) throw validationError({ teacher_id: 'Pengajar tidak ditemukan atau tidak aktif' });
}

async function assertNameFree(db, name, exceptId = 0) {
  const r = await db.prepare('SELECT id FROM halaqah_groups WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').bind(name, exceptId).first();
  if (r) throw new AppError(409, 'CONFLICT', 'Nama halaqah sudah dipakai', { name: 'Nama halaqah sudah dipakai' });
}

async function list(ctx) {
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const pageSize = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const search = (ctx.url.searchParams.get('search') || '').trim().slice(0, 50);
  const scope = await getGroupScope(ctx.db, ctx.user);
  const where = ['g.deleted_at IS NULL', scope.where];
  const params = [...scope.params];
  if (search) { where.push(`g.name LIKE ? ESCAPE '\\'`); params.push(`%${likeEscape(search)}%`); }
  const w = where.join(' AND ');
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c FROM halaqah_groups g WHERE ${w}`).bind(...params).first()).c;
  const rows = (await ctx.db.prepare(`${SELECT} WHERE ${w} ORDER BY g.name COLLATE NOCASE, g.id LIMIT ? OFFSET ?`).bind(...params, pageSize, (page - 1) * pageSize).all()).results;
  return json({ items: rows.map(dto), total, page, page_size: pageSize });
}

async function groupDetail(ctx, id) {
  const g = await findScoped(ctx, id);
  const members = (
    await ctx.db
      .prepare(
        `SELECT s.id AS student_id, s.nis, s.full_name, s.gender, s.status, a.start_date AS since
         FROM student_group_assignments a JOIN students s ON s.id = a.student_id AND s.deleted_at IS NULL
         WHERE a.group_id = ? AND a.end_date IS NULL ORDER BY s.full_name COLLATE NOCASE`,
      )
      .bind(g.id)
      .all()
  ).results;
  return { ...dto(g), members };
}

async function get(ctx) {
  return json(await groupDetail(ctx, parseId(ctx.params.id)));
}

async function create(ctx) {
  const v = parse(await readJson(ctx.request), RULES);
  await assertTeacher(ctx.db, v.teacher_id);
  await assertNameFree(ctx.db, v.name);
  const [ins] = await ctx.db.batch([
    ctx.db
      .prepare('INSERT INTO halaqah_groups (name, teacher_id, capacity, description, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
      .bind(v.name, v.teacher_id, v.capacity, v.description, v.is_active ? 1 : 0, ctx.nowIso, ctx.nowIso),
    auditStmt(ctx, { action: 'group.create', entityType: 'group', entityId: LAST_ID, after: { name: v.name, teacher_id: v.teacher_id, capacity: v.capacity } }),
  ]);
  return json(dto(await findScoped(ctx, ins.meta.last_row_id)), 201);
}

async function update(ctx) {
  const id = parseId(ctx.params.id);
  const g = await findScoped(ctx, id);
  const v = parse(await readJson(ctx.request), RULES, { partial: true });
  if (!Object.keys(v).length) throw validationError({ _: 'Tidak ada data yang diubah' });
  if (v.teacher_id !== undefined) await assertTeacher(ctx.db, v.teacher_id);
  if (v.name !== undefined) await assertNameFree(ctx.db, v.name, id);
  if (v.capacity !== undefined && v.capacity < g.member_count) {
    throw new AppError(409, 'CONFLICT', `Kapasitas tidak boleh di bawah jumlah anggota saat ini (${g.member_count})`, { capacity: `Minimal ${g.member_count} (jumlah anggota saat ini)` });
  }
  const cols = [];
  const params = [];
  for (const k of ['name', 'teacher_id', 'capacity', 'description']) if (v[k] !== undefined) { cols.push(`${k} = ?`); params.push(v[k]); }
  if (v.is_active !== undefined) { cols.push('is_active = ?'); params.push(v.is_active ? 1 : 0); }
  cols.push('updated_at = ?'); params.push(ctx.nowIso);
  const stmts = [ctx.db.prepare(`UPDATE halaqah_groups SET ${cols.join(', ')} WHERE id = ?`).bind(...params, id)];
  if (v.teacher_id !== undefined && v.teacher_id !== g.teacher_id) {
    // Jadwal yang diampu pengajar lama ikut berpindah ke pengajar baru (jadwal pengganti tetap). Cek bentrok dulu.
    const moving = (await ctx.db.prepare(
      `SELECT id, group_id, day_of_week, start_time, end_time, effective_from, effective_until FROM schedules
       WHERE group_id = ? AND teacher_id = ? AND deleted_at IS NULL AND is_active = 1`).bind(id, g.teacher_id).all()).results;
    for (const sc of moving) await assertNoConflict(ctx.db, { ...sc, teacher_id: v.teacher_id }, sc.id);
    stmts.push(ctx.db.prepare('UPDATE schedules SET teacher_id = ?, updated_at = ? WHERE group_id = ? AND teacher_id = ? AND deleted_at IS NULL').bind(v.teacher_id, ctx.nowIso, id, g.teacher_id));
  }
  stmts.push(auditStmt(ctx, { action: 'group.update', entityType: 'group', entityId: id, before: snap(g), after: { ...snap(g), ...v } }));
  await ctx.db.batch(stmts);
  return json(dto(await findScoped(ctx, id)));
}

async function remove(ctx) {
  const id = parseId(ctx.params.id);
  const g = await findScoped(ctx, id);
  if (g.member_count > 0) {
    throw new AppError(409, 'CONFLICT', `Halaqah masih memiliki ${g.member_count} santri. Pindahkan atau keluarkan santri terlebih dahulu.`);
  }
  await ctx.db.batch([
    ctx.db.prepare('UPDATE halaqah_groups SET deleted_at = ?, is_active = 0, updated_at = ? WHERE id = ?').bind(ctx.nowIso, ctx.nowIso, id),
    ctx.db.prepare('UPDATE schedules SET deleted_at = ?, updated_at = ? WHERE group_id = ? AND deleted_at IS NULL').bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: 'group.delete', entityType: 'group', entityId: id, before: snap(g) }),
  ]);
  return json({ ok: true });
}

async function addMember(ctx) {
  const id = parseId(ctx.params.id);
  await findScoped(ctx, id);
  const v = parse(await readJson(ctx.request), { student_id: { type: 'int', required: true, min: 1 } });
  const student = await ctx.db.prepare("SELECT id, full_name FROM students WHERE id = ? AND deleted_at IS NULL AND status = 'active'").bind(v.student_id).first();
  if (!student) throw validationError({ student_id: 'Santri tidak ditemukan atau tidak aktif' });
  const group = await loadActiveGroup(ctx.db, id);
  const current = await currentAssignment(ctx.db, student.id);
  if (current?.group_id === id) throw new AppError(409, 'CONFLICT', 'Santri sudah menjadi anggota halaqah ini');
  assertCapacity(group, false, 'student_id');
  const today = jakartaDate(ctx.now);
  const stmts = [
    ...moveStatements(ctx, { student: { id: student.id }, current, groupId: id, today }),
    capacityGuardStmt(ctx.db, id),
    auditStmt(ctx, { action: 'group.member_add', entityType: 'group', entityId: id, before: { from_group_id: current?.group_id ?? null }, after: { student_id: student.id } }),
  ];
  await runBatch(ctx.db, stmts);
  return json(await groupDetail(ctx, id), 201);
}

async function removeMember(ctx) {
  const id = parseId(ctx.params.id);
  await findScoped(ctx, id);
  const studentId = parseId(ctx.params.student_id, 'ID santri');
  const current = await currentAssignment(ctx.db, studentId);
  if (!current || current.group_id !== id) throw new AppError(404, 'NOT_FOUND', 'Santri bukan anggota halaqah ini');
  await ctx.db.batch([
    ...moveStatements(ctx, { student: { id: studentId }, current, groupId: null, today: jakartaDate(ctx.now) }),
    auditStmt(ctx, { action: 'group.member_remove', entityType: 'group', entityId: id, before: { student_id: studentId } }),
  ]);
  return json(await groupDetail(ctx, id));
}

export const groupRoutes = [
  { method: 'GET', path: '/api/groups', auth: true, perm: 'groups:read', handler: list },
  { method: 'POST', path: '/api/groups', auth: true, perm: 'groups:write', handler: create },
  { method: 'GET', path: '/api/groups/:id', auth: true, perm: 'groups:read', handler: get },
  { method: 'PATCH', path: '/api/groups/:id', auth: true, perm: 'groups:write', handler: update },
  { method: 'DELETE', path: '/api/groups/:id', auth: true, perm: 'groups:write', handler: remove },
  { method: 'POST', path: '/api/groups/:id/members', auth: true, perm: 'groups:write', handler: addMember },
  { method: 'DELETE', path: '/api/groups/:id/members/:student_id', auth: true, perm: 'groups:write', handler: removeMember },
];
