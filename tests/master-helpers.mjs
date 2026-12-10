// Fixture bersama untuk tes data master. Semua data dibuat lewat API sungguhan (bukan SQL langsung) kecuali akun login.
import { makeEnv, createUser, call, login } from './helpers.mjs';

export async function org({ capacity = 3 } = {}) {
  const env = makeEnv();
  await createUser(env, { username: 'admin', role: 'admin' });
  await createUser(env, { username: 'super', role: 'super_admin' });
  const u1 = await createUser(env, { username: 'ustaz1', role: 'teacher' });
  const u2 = await createUser(env, { username: 'ustaz2', role: 'teacher' });
  await createUser(env, { username: 'wali', role: 'guardian' });
  const A = (await login(env, 'admin')).cookie;
  const S = (await login(env, 'super')).cookie;
  const T1 = (await login(env, 'ustaz1')).cookie;
  const T2 = (await login(env, 'ustaz2')).cookie;
  const W = (await login(env, 'wali')).cookie;
  const t1 = (await call(env, 'POST', '/api/teachers', { cookie: A, body: { full_name: 'Ustaz Satu', user_id: u1.id } })).body;
  const t2 = (await call(env, 'POST', '/api/teachers', { cookie: A, body: { full_name: 'Ustaz Dua', user_id: u2.id } })).body;
  const gA = (await call(env, 'POST', '/api/groups', { cookie: A, body: { name: 'Halaqah A', teacher_id: t1.id, capacity } })).body;
  const gB = (await call(env, 'POST', '/api/groups', { cookie: A, body: { name: 'Halaqah B', teacher_id: t2.id, capacity } })).body;
  const api = (cookie) => (method, path, body) => call(env, method, path, { cookie, body });
  return { env, A, S, T1, T2, W, t1, t2, gA, gB, u1, u2, admin: api(A), ust1: api(T1), ust2: api(T2), wali: api(W), anon: (m, p, b) => call(env, m, p, { body: b }) };
}

let seq = 0;
export function studentBody(extra = {}) {
  seq += 1;
  return { nis: `S${String(seq).padStart(3, '0')}`, full_name: `Santri ${seq}`, gender: 'L', guardian_name: `Wali ${seq}`, guardian_phone: '081234567890', ...extra };
}

export async function mkStudent(admin, extra = {}) {
  const r = await admin('POST', '/api/students', studentBody(extra));
  if (r.status !== 201) throw new Error(`mkStudent gagal: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
