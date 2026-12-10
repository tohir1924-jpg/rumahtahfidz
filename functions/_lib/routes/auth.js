import { json, readJson } from '../http.js';
import { parse, validationError } from '../validate.js';
import { permissionsFor } from '../permissions.js';
import {
  checkPasswordPolicy, enforceRateLimit, iterationsFor, loginUser, publicUser, sessionCookie,
} from '../auth.js';
import { hashPassword, verifyPassword } from '../crypto.js';
import { auditStmt } from '../audit.js';

const session = (user) => ({ user: publicUser(user), permissions: permissionsFor(user.role) });

async function login(ctx) {
  const body = await readJson(ctx.request);
  const v = parse(body, {
    username: { type: 'string', required: true, max: 50 },
    password: { type: 'string', required: true, max: 128, raw: true },
  });
  const { user, cookie } = await loginUser(ctx, v.username, v.password);
  return json(session(user), 200, { cookies: [cookie] });
}

async function logout(ctx) {
  const stmts = [];
  if (ctx.sessionId) {
    stmts.push(ctx.db.prepare('DELETE FROM sessions WHERE id = ?').bind(ctx.sessionId));
    stmts.push(auditStmt(ctx, { action: 'auth.logout', entityType: 'user', entityId: ctx.user.id }));
    await ctx.db.batch(stmts);
  }
  return json({ ok: true }, 200, { cookies: [sessionCookie(ctx.env, '', 0)] });
}

async function me(ctx) {
  return json(session(ctx.user));
}

async function changePassword(ctx) {
  await enforceRateLimit(ctx, `pwchange:user:${ctx.user.id}`, 5);
  const body = await readJson(ctx.request);
  const v = parse(body, {
    current_password: { type: 'string', required: true, max: 128, raw: true },
    new_password: { type: 'string', required: true, max: 128, raw: true },
  });
  const row = await ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(ctx.user.id).first();
  if (!(await verifyPassword(v.current_password, row.password_hash))) {
    throw validationError({ current_password: 'Password saat ini salah' });
  }
  const policy = checkPasswordPolicy(v.new_password, ctx.user.username);
  if (policy) throw validationError({ new_password: policy });
  if (v.new_password === v.current_password) {
    throw validationError({ new_password: 'Password baru harus berbeda dari password saat ini' });
  }
  const hash = await hashPassword(v.new_password, iterationsFor(ctx.env));
  await ctx.db.batch([
    ctx.db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?')
      .bind(hash, ctx.nowIso, ctx.user.id),
    // Sesi lain dicabut; sesi yang dipakai sekarang tetap berlaku
    ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(ctx.user.id, ctx.sessionId),
    auditStmt(ctx, { action: 'auth.password_change', entityType: 'user', entityId: ctx.user.id }),
  ]);
  return json({ ok: true });
}

export const authRoutes = [
  { method: 'POST', path: '/api/auth/login', auth: false, handler: login },
  { method: 'POST', path: '/api/auth/logout', auth: 'optional', handler: logout },
  { method: 'GET', path: '/api/auth/me', auth: true, allowPasswordChange: true, handler: me },
  { method: 'POST', path: '/api/auth/change-password', auth: true, allowPasswordChange: true, handler: changePassword },
];
