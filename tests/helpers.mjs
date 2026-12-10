import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1Adapter, applyMigrations } from '../scripts/lib/d1-adapter.mjs';
import { handleRequest } from '../functions/_lib/app.js';
import { hashPassword } from '../functions/_lib/crypto.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PASSWORD = 'Password-Uji-123';

export function makeEnv(extra = {}) {
  const db = new D1Adapter(':memory:');
  applyMigrations(db, join(root, 'migrations'));
  let t = Date.parse('2026-11-13T07:00:00.000Z');
  return {
    DB: db,
    PBKDF2_ITERATIONS: '1000', // cepat untuk tes; hash tersimpan membawa jumlah iterasinya sendiri
    clock: () => new Date(t),
    setTime: (iso) => { t = Date.parse(iso); },
    advance: (ms) => { t += ms; },
    ...extra,
  };
}

export async function createUser(env, { username, password = PASSWORD, role = 'teacher', full_name, is_active = 1, must_change_password = 0 }) {
  const hash = await hashPassword(password, 1000);
  const r = await env.DB
    .prepare(`INSERT INTO users (role_id, username, password_hash, full_name, is_active, must_change_password)
              VALUES ((SELECT id FROM roles WHERE code = ?), ?, ?, ?, ?, ?)`)
    .bind(role, username, hash, full_name || username, is_active, must_change_password)
    .run();
  return { id: r.meta.last_row_id, username, password, role };
}

export async function call(env, method, path, { body, cookie, headers = {}, csrf = true, ip = '10.0.0.1' } = {}) {
  const h = new Headers(headers);
  if (csrf) h.set('x-requested-with', 'rt-app');
  if (cookie) h.set('cookie', cookie);
  if (ip && !h.has('cf-connecting-ip')) h.set('cf-connecting-ip', ip);
  const init = { method, headers: h };
  if (body !== undefined) { h.set('content-type', 'application/json'); init.body = JSON.stringify(body); }
  const res = await handleRequest(new Request(`http://localhost${path}`, init), env);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* bukan JSON */ }
  return { status: res.status, body: data, headers: res.headers, cookies: res.headers.getSetCookie() };
}

export async function login(env, username, password = PASSWORD, ip) {
  const r = await call(env, 'POST', '/api/auth/login', { body: { username, password }, ip });
  return { ...r, cookie: r.cookies[0]?.split(';')[0] };
}

export const sql = (env, text, ...params) => env.DB.prepare(text).bind(...params);
export const run = (env, text, ...params) => sql(env, text, ...params).run();
export const get = (env, text, ...params) => sql(env, text, ...params).first();
export const all = async (env, text, ...params) => (await sql(env, text, ...params).all()).results;
