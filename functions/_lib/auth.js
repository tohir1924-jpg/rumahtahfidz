// Autentikasi berbasis sesi: cookie berisi token acak, database hanya menyimpan hash SHA-256 token.
import { AppError } from './http.js';
import { DEFAULT_PBKDF2_ITERATIONS, hashPassword, randomToken, sha256Hex, verifyPassword } from './crypto.js';
import { auditStmt } from './audit.js';
import { ROLES } from './permissions.js';

export const COOKIE_NAME = 'rt_session';
const WINDOW_SEC = 15 * 60;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const TOUCH_MS = 5 * 60 * 1000;
const GENERIC_LOGIN_ERROR = 'Username atau password salah';
const RATE_MSG = 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.';

export const iterationsFor = (env) => Number(env.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS;

export function readCookie(request, name) {
  const raw = request.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(env, token, maxAgeSec) {
  // INSECURE_COOKIES=1 hanya untuk dev server lokal (http). Produksi selalu Secure.
  const secure = env.INSECURE_COOKIES === '1' ? '' : '; Secure';
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  full_name: u.full_name,
  role: u.role,
  must_change_password: !!u.must_change_password,
});

// Validasi role dan format data user
export function validateUserData(userData) {
  if (!userData || typeof userData !== 'object') {
    throw new AppError(400, 'INVALID_DATA', 'Data pengguna tidak valid');
  }
  
  if (!userData.id || !Number.isInteger(userData.id)) {
    throw new AppError(400, 'INVALID_DATA', 'ID pengguna tidak valid');
  }
  
  if (!userData.username || typeof userData.username !== 'string' || userData.username.length < 3 || userData.username.length > 50) {
    throw new AppError(400, 'INVALID_DATA', 'Username tidak valid');
  }
  
  if (!ROLES.includes(userData.role)) {
    throw new AppError(400, 'INVALID_DATA', `Role tidak valid: ${userData.role}`);
  }
  
  if (!userData.full_name || typeof userData.full_name !== 'string' || userData.full_name.trim().length === 0) {
    throw new AppError(400, 'INVALID_DATA', 'Nama lengkap tidak boleh kosong');
  }
  
  return true;
}

// Fungsi untuk memastikan user memiliki role yang valid
export function ensureValidRole(user) {
  if (!user || !user.role || !ROLES.includes(user.role)) {
    throw new AppError(403, 'INVALID_ROLE', 'Role pengguna tidak valid atau tidak dikenali');
  }
  return user.role;
}

// Mendapatkan informasi user untuk audit trail
export function getUserForAudit(user) {
  if (!user) return null;
  
  return {
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    role: user.role
  };
}

// Kebijakan password: panjang > komposisi (rekomendasi NIST)
export function checkPasswordPolicy(password, username = '') {
  if (typeof password !== 'string') return 'Password tidak valid';
  if (password.length < 10) return 'Password minimal 10 karakter';
  if (password.length > 128) return 'Password maksimal 128 karakter';
  if (/^(.)\1+$/.test(password)) return 'Password tidak boleh berisi satu karakter yang diulang';
  if (username && password.toLowerCase().includes(String(username).toLowerCase())) {
    return 'Password tidak boleh mengandung username';
  }
  return null;
}

async function getSetting(db, key, fallback) {
  const row = await db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first();
  return row ? row.value : fallback;
}

async function sessionTtlHours(db) {
  const n = Number(await getSetting(db, 'session_ttl_hours', '168'));
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 720) : 168;
}

// Rate limit atomik dalam satu statement. Melempar 429 bila melewati batas.
async function enforceRateLimit(ctx, key, limit) {
  const row = (
    await ctx.db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, hits) VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET
           hits = CASE WHEN (julianday(?) - julianday(window_start)) * 86400 > ? THEN 1 ELSE hits + 1 END,
           window_start = CASE WHEN (julianday(?) - julianday(window_start)) * 86400 > ? THEN ? ELSE window_start END
         RETURNING hits, window_start`,
      )
      .bind(key, ctx.nowIso, ctx.nowIso, WINDOW_SEC, ctx.nowIso, WINDOW_SEC, ctx.nowIso)
      .all()
  ).results[0];
  if (row.hits > limit) {
    const elapsed = Math.floor((ctx.now.getTime() - Date.parse(row.window_start)) / 1000);
    const retry = Math.max(1, WINDOW_SEC - elapsed);
    throw new AppError(429, 'RATE_LIMITED', RATE_MSG, undefined, { 'retry-after': String(retry) });
  }
}
export { enforceRateLimit };

let dummyHashCache = null;
async function dummyHash(env) {
  // Dipakai agar waktu respons untuk username yang tidak ada setara dengan yang ada
  dummyHashCache ??= await hashPassword('dummy-password-untuk-timing', iterationsFor(env));
  return dummyHashCache;
}

export async function loginUser(ctx, username, password) {
  const { db, env } = ctx;
  const ip = ctx.ip || 'unknown';
  await enforceRateLimit(ctx, `login:ip:${ip}`, Number(env.LOGIN_IP_LIMIT) || 60);
  await enforceRateLimit(ctx, `login:user:${username.toLowerCase()}`, Number(env.LOGIN_USER_LIMIT) || 10);

  const user = await db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.password_hash, u.is_active, u.must_change_password, u.locked_until, r.code AS role
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.username = ? COLLATE NOCASE AND u.deleted_at IS NULL`,
    )
    .bind(username)
    .first();

  if (user?.locked_until && user.locked_until > ctx.nowIso) {
    await auditStmt(ctx, { action: 'auth.login_failed', entityType: 'user', entityId: user.id, userId: user.id, reason: 'locked' }).run();
    throw new AppError(429, 'RATE_LIMITED', RATE_MSG);
  }

  const ok = await verifyPassword(password, user ? user.password_hash : await dummyHash(env));
  if (!user || !ok || !user.is_active) {
    const stmts = [];
    if (user && !ok) {
      stmts.push(
        db
          .prepare(
            `UPDATE users SET
               locked_until = CASE WHEN failed_login_count + 1 >= ? THEN ? ELSE locked_until END,
               failed_login_count = CASE WHEN failed_login_count + 1 >= ? THEN 0 ELSE failed_login_count + 1 END
             WHERE id = ?`,
          )
          .bind(MAX_FAILS, new Date(ctx.now.getTime() + LOCK_MS).toISOString(), MAX_FAILS, user.id),
      );
    }
    stmts.push(
      auditStmt(ctx, {
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: user?.id ?? null,
        userId: user?.id ?? null,
        reason: !user ? 'unknown_user' : !ok ? 'bad_password' : 'inactive',
      }),
    );
    await db.batch(stmts);
    throw new AppError(401, 'INVALID_CREDENTIALS', GENERIC_LOGIN_ERROR);
  }

  const token = randomToken();
  const sid = await sha256Hex(token);
  const ttlHours = await sessionTtlHours(db);
  const expiresAt = new Date(ctx.now.getTime() + ttlHours * 3600 * 1000).toISOString();
  const hourAgo = new Date(ctx.now.getTime() - 3600 * 1000).toISOString();
  await db.batch([
    db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').bind(ctx.nowIso, user.id),
    db
      .prepare('INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?,?)')
      .bind(sid, user.id, ctx.nowIso, ctx.nowIso, expiresAt, ip === 'unknown' ? null : ip, ctx.ua),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(user.id, ctx.nowIso),
    db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(hourAgo),
    db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(`login:user:${username.toLowerCase()}`),
    auditStmt(ctx, { action: 'auth.login', entityType: 'user', entityId: user.id, userId: user.id }),
  ]);
  return { user, cookie: sessionCookie(env, token, ttlHours * 3600) };
}

// Mengembalikan { user, sessionId } atau null
export async function authenticate(ctx) {
  const token = readCookie(ctx.request, COOKIE_NAME);
  if (!token || token.length > 100) return null;
  const sid = await sha256Hex(token);
  const row = await ctx.db
    .prepare(
      `SELECT s.expires_at, s.last_seen_at, u.id, u.username, u.full_name, u.is_active, u.must_change_password, u.deleted_at, r.code AS role
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
       WHERE s.id = ?`,
    )
    .bind(sid)
    .first();
  if (!row) return null;
  if (row.expires_at <= ctx.nowIso || !row.is_active || row.deleted_at) {
    await ctx.db.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run();
    return null;
  }
  if (ctx.now.getTime() - Date.parse(row.last_seen_at) > TOUCH_MS) {
    await ctx.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(ctx.nowIso, sid).run();
  }
  
  // Validasi role tambahan
  const user = publicUser(row);
  ensureValidRole(user);
  
  return { user, sessionId: sid };
}
