// Manajemen akun pengguna. Hanya super_admin (permission users:manage).
import { AppError, json, readJson } from '../http.js';
import { parse, validationError } from '../validate.js';
import { ROLES } from '../permissions.js';
import { checkPasswordPolicy, iterationsFor } from '../auth.js';
import { hashPassword } from '../crypto.js';
import { auditStmt } from '../audit.js';
import { likeEscape, parseId, queryInt } from '../util.js';

const USER_COLUMNS = `u.id, u.username, u.full_name, u.email, u.phone, u.is_active, u.must_change_password,
  u.last_login_at, u.created_at, r.code AS role`;

const toDto = (u) => ({ ...u, is_active: !!u.is_active, must_change_password: !!u.must_change_password });

// Aktor non-super_admin tidak boleh melihat/menyentuh akun super_admin (404 agar keberadaannya tidak bocor).
const isSuper = (u) => u.role === 'super_admin';
function assertTouchable(actor, target) {
  if (actor.role !== 'super_admin' && isSuper(target)) throw new AppError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan');
}

async function findUser(db, id, actor = null) {
  const u = await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.deleted_at IS NULL`)
    .bind(id)
    .first();
  if (!u) throw new AppError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan');
  if (actor) assertTouchable(actor, u);
  return u;
}

const snapshot = (u) => ({ username: u.username, full_name: u.full_name, email: u.email, phone: u.phone, role: u.role, is_active: !!u.is_active });

async function listUsers(ctx) {
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const pageSize = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const search = (ctx.url.searchParams.get('search') || '').trim().slice(0, 50);
  const role = ctx.url.searchParams.get('role') || '';
  if (role && !ROLES.includes(role)) throw validationError({ role: 'Pilihan tidak valid' });

  const where = ['u.deleted_at IS NULL'];
  const params = [];
  // Admin melihat semua pengguna KECUALI super_admin; super_admin melihat semuanya.
  if (!isSuper(ctx.user)) where.push("r.code <> 'super_admin'");
  if (search) {
    where.push(`(u.full_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')`);
    const like = `%${likeEscape(search)}%`;
    params.push(like, like);
  }
  if (role) { where.push('r.code = ?'); params.push(role); }
  const from = `FROM users u JOIN roles r ON r.id = u.role_id WHERE ${where.join(' AND ')}`;

  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c ${from}`).bind(...params).first()).c;
  const rows = (
    await ctx.db
      .prepare(`SELECT ${USER_COLUMNS} ${from} ORDER BY u.full_name COLLATE NOCASE, u.id LIMIT ? OFFSET ?`)
      .bind(...params, pageSize, (page - 1) * pageSize)
      .all()
  ).results;
  return json({ items: rows.map(toDto), total, page, page_size: pageSize });
}

const FIELD_RULES = {
  full_name: { type: 'string', required: true, min: 2, max: 100 },
  email: { type: 'string', max: 120, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, patternMsg: 'Format email tidak valid' },
  phone: { type: 'string', max: 20, pattern: /^[0-9+\-\s()]{6,20}$/, patternMsg: 'Format nomor telepon tidak valid' },
  role: { type: 'enum', required: true, values: ROLES },
};

async function assertUnique(db, { username, email, exceptId = 0 }) {
  const errors = {};
  if (username) {
    const r = await db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').bind(username, exceptId).first();
    if (r) errors.username = 'Username sudah dipakai';
  }
  if (email) {
    const r = await db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').bind(email, exceptId).first();
    if (r) errors.email = 'Email sudah dipakai';
  }
  if (Object.keys(errors).length) throw new AppError(409, 'CONFLICT', 'Data sudah dipakai pengguna lain', errors);
}

async function createUser(ctx) {
  const body = await readJson(ctx.request);
  const v = parse(body, {
    username: { type: 'string', required: true, min: 3, max: 50, pattern: /^[a-zA-Z0-9._-]+$/, patternMsg: 'Hanya huruf, angka, titik, garis bawah, dan strip' },
    ...FIELD_RULES,
    password: { type: 'string', required: true, max: 128, raw: true },
  });
  // Hanya super_admin yang boleh membuat akun super_admin.
  if (v.role === 'super_admin' && !isSuper(ctx.user)) throw new AppError(403, 'FORBIDDEN', 'Hanya Super Admin yang dapat membuat akun Super Admin');
  const policy = checkPasswordPolicy(v.password, v.username);
  if (policy) throw validationError({ password: policy });
  await assertUnique(ctx.db, v);

  const hash = await hashPassword(v.password, iterationsFor(ctx.env));
  let id;
  try {
    const [ins] = await ctx.db.batch([
      ctx.db
        .prepare(
          `INSERT INTO users (role_id, username, email, password_hash, full_name, phone, must_change_password, created_at, updated_at)
           VALUES ((SELECT id FROM roles WHERE code = ?), ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(v.role, v.username, v.email, hash, v.full_name, v.phone, ctx.nowIso, ctx.nowIso),
      auditStmt(ctx, {
        action: 'user.create', entityType: 'user',
        after: { username: v.username, full_name: v.full_name, role: v.role },
      }),
    ]);
    id = ins.meta.last_row_id;
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new AppError(409, 'CONFLICT', 'Username atau email sudah dipakai');
    throw e;
  }
  return json(toDto(await findUser(ctx.db, id)), 201);
}

async function activeSuperAdminsExcept(db, id) {
  return (
    await db
      .prepare(
        `SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.code = 'super_admin' AND u.is_active = 1 AND u.deleted_at IS NULL AND u.id <> ?`,
      )
      .bind(id)
      .first()
  ).c;
}

async function updateUser(ctx) {
  const id = parseId(ctx.params.id);
  const target = await findUser(ctx.db, id, ctx.user);
  const body = await readJson(ctx.request);
  const v = parse(body, {
    full_name: FIELD_RULES.full_name,
    email: FIELD_RULES.email,
    phone: FIELD_RULES.phone,
    role: FIELD_RULES.role,
    is_active: { type: 'bool', required: true },
  }, { partial: true });
  if (!Object.keys(v).length) throw validationError({ _: 'Tidak ada data yang diubah' });
  // Hanya super_admin yang boleh mengangkat peran super_admin.
  if (v.role === 'super_admin' && !isSuper(ctx.user)) throw new AppError(403, 'FORBIDDEN', 'Hanya Super Admin yang dapat mengatur peran Super Admin');

  const roleChanges = v.role !== undefined && v.role !== target.role;
  const deactivates = v.is_active === false && !!target.is_active;
  if (id === ctx.user.id && (roleChanges || deactivates)) {
    throw new AppError(409, 'CONFLICT', 'Anda tidak dapat mengubah peran atau menonaktifkan akun Anda sendiri');
  }
  if (target.role === 'super_admin' && !!target.is_active && (roleChanges || deactivates)) {
    if ((await activeSuperAdminsExcept(ctx.db, id)) === 0) {
      throw new AppError(409, 'CONFLICT', 'Harus ada minimal satu Super Admin aktif');
    }
  }
  if (v.email) await assertUnique(ctx.db, { email: v.email, exceptId: id });

  const sets = [];
  const params = [];
  if (v.full_name !== undefined) { sets.push('full_name = ?'); params.push(v.full_name); }
  if (v.email !== undefined) { sets.push('email = ?'); params.push(v.email); }
  if (v.phone !== undefined) { sets.push('phone = ?'); params.push(v.phone); }
  if (v.role !== undefined) { sets.push('role_id = (SELECT id FROM roles WHERE code = ?)'); params.push(v.role); }
  if (v.is_active !== undefined) { sets.push('is_active = ?'); params.push(v.is_active ? 1 : 0); }
  sets.push('updated_at = ?'); params.push(ctx.nowIso);

  const stmts = [ctx.db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id)];
  // Perubahan peran/penonaktifan harus langsung berlaku: cabut semua sesi pengguna tersebut
  if (roleChanges || deactivates) stmts.push(ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
  const after = { ...snapshot(target), ...Object.fromEntries(Object.entries(v)) };
  stmts.push(auditStmt(ctx, { action: 'user.update', entityType: 'user', entityId: id, before: snapshot(target), after }));
  await ctx.db.batch(stmts);
  return json(toDto(await findUser(ctx.db, id, ctx.user)));
}

async function resetPassword(ctx) {
  const id = parseId(ctx.params.id);
  const target = await findUser(ctx.db, id, ctx.user);
  if (id === ctx.user.id) {
    throw new AppError(409, 'CONFLICT', 'Gunakan menu Akun untuk mengganti password Anda sendiri');
  }
  const body = await readJson(ctx.request);
  const v = parse(body, { password: { type: 'string', required: true, max: 128, raw: true } });
  const policy = checkPasswordPolicy(v.password, target.username);
  if (policy) throw validationError({ password: policy });
  const hash = await hashPassword(v.password, iterationsFor(ctx.env));
  await ctx.db.batch([
    ctx.db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?')
      .bind(hash, ctx.nowIso, id),
    ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    auditStmt(ctx, { action: 'user.reset_password', entityType: 'user', entityId: id }),
  ]);
  return json({ ok: true });
}

export const userRoutes = [
  { method: 'GET', path: '/api/users', auth: true, perm: 'users:read', handler: listUsers },
  { method: 'POST', path: '/api/users', auth: true, perm: 'users:write', handler: createUser },
  { method: 'PATCH', path: '/api/users/:id', auth: true, perm: 'users:write', handler: updateUser },
  { method: 'POST', path: '/api/users/:id/reset-password', auth: true, perm: 'users:write', handler: resetPassword },
];
