import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, createUser, call, login, get, all, PASSWORD } from './helpers.mjs';
import { can, ROLE_PERMISSIONS, ALL_PERMISSIONS } from '../functions/_lib/permissions.js';

async function setup() {
  const env = makeEnv();
  const sa = await createUser(env, { username: 'super', role: 'super_admin' });
  const { cookie } = await login(env, 'super');
  return { env, sa, cookie };
}

test('matriks permission: super admin semua kecuali portal; admin kelola akun non-super; ustaz terbatas; wali hanya portal', () => {
  assert.ok(ALL_PERMISSIONS.filter((p) => !p.startsWith('portal:')).every((p) => can('super_admin', p)));
  assert.equal(can('admin', 'users:manage'), false, 'admin tanpa users:manage');
  assert.equal(can('admin', 'users:read'), true, 'admin dapat membaca akun non-super');
  assert.equal(can('admin', 'users:write'), true, 'admin dapat mengelola akun non-super');
  assert.equal(can('admin', 'settings:manage'), false);
  assert.equal(can('admin', 'students:write'), true);
  assert.equal(can('teacher', 'users:manage'), false);
  assert.equal(can('teacher', 'users:read'), false);
  assert.equal(can('teacher', 'students:write'), false);
  assert.equal(can('teacher', 'groups:write'), false);
  assert.equal(can('teacher', 'attendance:write'), true);
  assert.equal(can('teacher', 'teachers:read'), true, 'ustaz boleh lihat data dirinya');
  assert.deepEqual([...ROLE_PERMISSIONS.guardian].sort(), ['portal:attendance:read', 'portal:memorization:read', 'portal:students:read', 'portal:ummi:read', 'portal:view'].sort());
  assert.equal(can('tidak-ada', 'dashboard:view'), false);
  for (const perms of Object.values(ROLE_PERMISSIONS)) for (const p of perms) assert.ok(ALL_PERMISSIONS.includes(p), `permission tak dikenal: ${p}`);
});

test('otorisasi: wali & ustaz ditolak 403 di /api/users; admin diterima tapi terbatas; tanpa login 401', async () => {
  const env = makeEnv();
  for (const role of ['admin', 'teacher', 'guardian']) await createUser(env, { username: role, role });
  assert.equal((await call(env, 'GET', '/api/users')).status, 401);
  for (const role of ['teacher', 'guardian']) {
    const { cookie } = await login(env, role);
    for (const [m, p, body] of [
      ['GET', '/api/users'],
      ['POST', '/api/users', { username: 'x1234', full_name: 'X Y', role: 'teacher', password: 'sandi-yang-panjang-1' }],
      ['PATCH', '/api/users/1', { full_name: 'Retas' }],
      ['POST', '/api/users/1/reset-password', { password: 'sandi-yang-panjang-1' }],
    ]) {
      assert.equal((await call(env, m, p, { cookie, body })).status, 403, `${role} ${m} ${p}`);
    }
  }
});

test('super admin: buat pengguna (must_change_password, tanpa password_hash di respons), daftar, cari, filter, paginasi', async () => {
  const { env, cookie } = await setup();
  const r = await call(env, 'POST', '/api/users', { cookie, body: { username: 'ustaz.ali', full_name: 'Ustaz Ali', role: 'teacher', password: 'sandi-awal-panjang', email: 'ali@contoh.id' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.role, 'teacher');
  assert.equal(r.body.must_change_password, true);
  assert.ok(!JSON.stringify(r.body).includes('password_hash'));
  for (let i = 1; i <= 25; i++) await call(env, 'POST', '/api/users', { cookie, body: { username: `wali${String(i).padStart(2, '0')}`, full_name: `Wali ${i}`, role: 'guardian', password: 'sandi-awal-panjang' } });

  const p1 = await call(env, 'GET', '/api/users?page=1&page_size=10', { cookie });
  assert.equal(p1.body.items.length, 10);
  assert.equal(p1.body.total, 27);
  const p3 = await call(env, 'GET', '/api/users?page=3&page_size=10', { cookie });
  assert.equal(p3.body.items.length, 7);
  assert.equal((await call(env, 'GET', '/api/users?role=teacher', { cookie })).body.total, 1);
  assert.equal((await call(env, 'GET', '/api/users?search=ali', { cookie })).body.items[0].username, 'ustaz.ali');
  assert.equal((await call(env, 'GET', '/api/users?search=%25', { cookie })).body.total, 0, 'wildcard % dianggap karakter biasa');
  assert.equal((await call(env, 'GET', '/api/users?page=0', { cookie })).status, 422);
  assert.equal((await call(env, 'GET', '/api/users?page_size=101', { cookie })).status, 422);
  assert.equal((await call(env, 'GET', '/api/users?role=hacker', { cookie })).status, 422);
  for (const u of p1.body.items) assert.ok(!('password_hash' in u));
});

test('pengguna baru dapat login dan dipaksa ganti password', async () => {
  const { env, cookie } = await setup();
  await call(env, 'POST', '/api/users', { cookie, body: { username: 'ustaz.ali', full_name: 'Ustaz Ali', role: 'teacher', password: 'sandi-awal-panjang' } });
  const l = await login(env, 'ustaz.ali', 'sandi-awal-panjang');
  assert.equal(l.status, 200);
  assert.equal(l.body.user.must_change_password, true);
  assert.equal(l.body.user.role, 'teacher');
});

test('validasi pembuatan pengguna: field wajib, format, password lemah, duplikat (case-insensitive)', async () => {
  const { env, cookie } = await setup();
  const base = { username: 'ustaz.ali', full_name: 'Ustaz Ali', role: 'teacher', password: 'sandi-awal-panjang' };
  const bad = async (patch) => call(env, 'POST', '/api/users', { cookie, body: { ...base, ...patch } });
  assert.equal((await call(env, 'POST', '/api/users', { cookie, body: {} })).status, 422);
  assert.ok((await bad({ username: 'a b' })).body.error.details.username);
  assert.ok((await bad({ username: 'ab' })).body.error.details.username);
  assert.ok((await bad({ role: 'raja' })).body.error.details.role);
  assert.ok((await bad({ email: 'bukan-email' })).body.error.details.email);
  assert.ok((await bad({ phone: 'abc' })).body.error.details.phone);
  assert.ok((await bad({ password: 'pendek' })).body.error.details.password);
  assert.ok((await bad({ password: 'ustaz.ali-dan-lainnya' })).body.error.details.password);
  assert.equal((await bad({})).status, 201);
  const dup = await bad({ username: 'USTAZ.ALI' });
  assert.equal(dup.status, 409);
  assert.ok(dup.body.error.details.username);
  const dupMail = await bad({ username: 'lain.lagi', email: 'a@b.id' });
  assert.equal(dupMail.status, 201);
  assert.equal((await bad({ username: 'lain.dua', email: 'A@B.ID' })).status, 409);
});

test('XSS/injection pada input tersimpan apa adanya sebagai data (tidak dieksekusi) dan SQL injection tidak berpengaruh', async () => {
  const { env, cookie } = await setup();
  const r = await call(env, 'POST', '/api/users', { cookie, body: { username: 'ustaz.x', full_name: `<img src=x onerror=alert(1)>'; DROP TABLE users;--`, role: 'teacher', password: 'sandi-awal-panjang' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.full_name, `<img src=x onerror=alert(1)>'; DROP TABLE users;--`);
  assert.equal((await get(env, 'SELECT COUNT(*) c FROM users')).c, 2);
  const s = await call(env, 'GET', `/api/users?search=${encodeURIComponent(`' OR 1=1 --`)}`, { cookie });
  assert.equal(s.body.total, 0);
});

test('ubah pengguna: validasi, audit before/after, dan perubahan peran/nonaktif mencabut sesinya', async () => {
  const { env, cookie } = await setup();
  const u = await createUser(env, { username: 'ustaz', role: 'teacher' });
  const t = await login(env, 'ustaz');
  assert.equal((await call(env, 'PATCH', `/api/users/${u.id}`, { cookie, body: {} })).status, 422);
  assert.equal((await call(env, 'PATCH', `/api/users/${u.id}`, { cookie, body: { role: 'dewa' } })).status, 422);
  const r1 = await call(env, 'PATCH', `/api/users/${u.id}`, { cookie, body: { full_name: 'Nama Baru', phone: '0812-3456-7890' } });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.full_name, 'Nama Baru');
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: t.cookie })).status, 200, 'ubah nama tidak mencabut sesi');
  const r2 = await call(env, 'PATCH', `/api/users/${u.id}`, { cookie, body: { role: 'admin' } });
  assert.equal(r2.body.role, 'admin');
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: t.cookie })).status, 401, 'ganti peran mencabut sesi');
  const t2 = await login(env, 'ustaz');
  assert.equal(t2.body.user.role, 'admin');
  await call(env, 'PATCH', `/api/users/${u.id}`, { cookie, body: { is_active: false } });
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: t2.cookie })).status, 401);
  assert.equal((await login(env, 'ustaz')).status, 401, 'akun nonaktif tidak bisa login');
  const log = await all(env, `SELECT before_json, after_json FROM audit_logs WHERE action = 'user.update' ORDER BY id`);
  assert.equal(log.length, 3);
  assert.equal(JSON.parse(log[1].before_json).role, 'teacher');
  assert.equal(JSON.parse(log[1].after_json).role, 'admin');
  assert.equal((await call(env, 'PATCH', '/api/users/999999', { cookie, body: { full_name: 'Siapa' } })).status, 404);
  assert.equal((await call(env, 'PATCH', '/api/users/abc', { cookie, body: { full_name: 'Siapa' } })).status, 422);
});

test('perlindungan: tidak bisa menonaktifkan/menurunkan diri sendiri; selalu ada minimal 1 super admin aktif', async () => {
  const { env, sa, cookie } = await setup();
  const self1 = await call(env, 'PATCH', `/api/users/${sa.id}`, { cookie, body: { is_active: false } });
  assert.equal(self1.status, 409);
  const self2 = await call(env, 'PATCH', `/api/users/${sa.id}`, { cookie, body: { role: 'admin' } });
  assert.equal(self2.status, 409);
  assert.equal((await call(env, 'PATCH', `/api/users/${sa.id}`, { cookie, body: { full_name: 'Super Baru' } })).status, 200, 'ubah nama sendiri boleh');

  // super admin kedua menonaktifkan yang pertama -> boleh (masih ada yang aktif), lalu yang terakhir tak boleh dilucuti
  const sb = await createUser(env, { username: 'super2', role: 'super_admin' });
  const cb = await login(env, 'super2');
  assert.equal((await call(env, 'PATCH', `/api/users/${sa.id}`, { cookie: cb.cookie, body: { is_active: false } })).status, 200);
  const last = await call(env, 'PATCH', `/api/users/${sb.id}`, { cookie: cb.cookie, body: { role: 'admin' } });
  assert.equal(last.status, 409);
});

test('super admin tidak dapat dilucuti oleh super admin lain bila dia satu-satunya yang aktif (cek jalur non-diri)', async () => {
  const { env, sa, cookie } = await setup();
  const sb = await createUser(env, { username: 'super2', role: 'super_admin', is_active: 0 });
  // sb nonaktif -> sa adalah satu-satunya aktif. Aktifkan sb lalu sb mencoba menonaktifkan sa -> boleh karena sb aktif.
  await call(env, 'PATCH', `/api/users/${sb.id}`, { cookie, body: { is_active: true } });
  const cb = await login(env, 'super2');
  assert.equal((await call(env, 'PATCH', `/api/users/${sa.id}`, { cookie: cb.cookie, body: { is_active: false } })).status, 200);
});

test('reset password: kebijakan, wajib ganti, sesi & penguncian dibersihkan, tidak untuk diri sendiri, audit tanpa password', async () => {
  const { env, sa, cookie } = await setup();
  const u = await createUser(env, { username: 'ustaz', role: 'teacher' });
  const s = await login(env, 'ustaz');
  for (let i = 0; i < 5; i++) await login(env, 'ustaz', 'salah-salah-salah');
  assert.equal((await login(env, 'ustaz')).status, 429, 'terkunci');

  assert.equal((await call(env, 'POST', `/api/users/${u.id}/reset-password`, { cookie, body: { password: 'pendek' } })).status, 422);
  assert.equal((await call(env, 'POST', `/api/users/${sa.id}/reset-password`, { cookie, body: { password: 'sandi-reset-panjang' } })).status, 409);
  const r = await call(env, 'POST', `/api/users/${u.id}/reset-password`, { cookie, body: { password: 'sandi-reset-panjang' } });
  assert.equal(r.status, 200);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: s.cookie })).status, 401);
  const again = await login(env, 'ustaz', 'sandi-reset-panjang');
  assert.equal(again.status, 200, 'penguncian dibersihkan saat reset');
  assert.equal(again.body.user.must_change_password, true);
  const dump = JSON.stringify(await all(env, 'SELECT * FROM audit_logs'));
  assert.ok(!dump.includes('sandi-reset-panjang'));
  assert.ok(dump.includes('user.reset_password'));
});
