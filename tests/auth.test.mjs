import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, createUser, call, login, get, all, run, PASSWORD } from './helpers.mjs';
import { sha256Hex } from '../functions/_lib/crypto.js';

test('login berhasil: cookie HttpOnly+Secure+SameSite, token tersimpan sebagai hash, tanpa password_hash di respons', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi', role: 'admin' });
  const r = await login(env, 'budi');
  assert.equal(r.status, 200);
  const c = r.cookies[0];
  for (const part of [/HttpOnly/, /Secure/, /SameSite=Lax/, /Path=\//, /Max-Age=604800/]) assert.match(c, part);
  assert.equal(r.body.user.role, 'admin');
  assert.ok(Array.isArray(r.body.permissions) && r.body.permissions.includes('dashboard:view'));
  assert.ok(!JSON.stringify(r.body).includes('password_hash'));
  assert.ok(!JSON.stringify(r.body).includes('pbkdf2'));
  const token = r.cookie.split('=')[1];
  const row = await get(env, 'SELECT id FROM sessions');
  assert.notEqual(row.id, token, 'token mentah tidak boleh disimpan');
  assert.equal(row.id, await sha256Hex(token));
});

test('login: username case-insensitive', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'Budi', role: 'admin' });
  assert.equal((await login(env, 'bUDI')).status, 200);
});

test('login gagal: pesan generik sama untuk user tidak ada, password salah, dan akun nonaktif', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'aktif' });
  await createUser(env, { username: 'mati', is_active: 0 });
  const a = await login(env, 'tidakada', PASSWORD);
  const b = await login(env, 'aktif', 'salah-salah-salah');
  const c = await login(env, 'mati', PASSWORD);
  for (const r of [a, b, c]) assert.equal(r.status, 401);
  assert.equal(a.body.error.message, b.body.error.message);
  assert.equal(b.body.error.message, c.body.error.message);
  assert.equal(a.cookies.length, 0);
});

test('CSRF: mutasi tanpa header X-Requested-With atau dengan Origin asing ditolak', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  const noHeader = await call(env, 'POST', '/api/auth/login', { body: { username: 'budi', password: PASSWORD }, csrf: false });
  assert.equal(noHeader.status, 403);
  assert.equal(noHeader.body.error.code, 'CSRF');
  const foreign = await call(env, 'POST', '/api/auth/login', { body: { username: 'budi', password: PASSWORD }, headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  const same = await call(env, 'POST', '/api/auth/login', { body: { username: 'budi', password: PASSWORD }, headers: { origin: 'http://localhost' } });
  assert.equal(same.status, 200);
});

test('/me butuh sesi; cookie palsu ditolak', async () => {
  const env = makeEnv();
  assert.equal((await call(env, 'GET', '/api/auth/me')).status, 401);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: 'rt_session=palsu' })).status, 401);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: `rt_session=${'x'.repeat(500)}` })).status, 401);
});

test('logout mencabut sesi di server', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  const { cookie } = await login(env, 'budi');
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie })).status, 200);
  const out = await call(env, 'POST', '/api/auth/logout', { cookie });
  assert.equal(out.status, 200);
  assert.match(out.cookies[0], /Max-Age=0/);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie })).status, 401);
  assert.equal((await get(env, 'SELECT COUNT(*) c FROM sessions')).c, 0);
});

test('sesi kedaluwarsa ditolak dan dibersihkan', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  const { cookie } = await login(env, 'budi');
  env.advance(167 * 3600 * 1000);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie })).status, 200);
  env.advance(2 * 3600 * 1000);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie })).status, 401);
  assert.equal((await get(env, 'SELECT COUNT(*) c FROM sessions')).c, 0);
});

test('menonaktifkan akun langsung mematikan sesi yang berjalan', async () => {
  const env = makeEnv();
  const u = await createUser(env, { username: 'budi' });
  const { cookie } = await login(env, 'budi');
  await run(env, 'UPDATE users SET is_active = 0 WHERE id = ?', u.id);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie })).status, 401);
});

test('penguncian akun: 5 password salah mengunci, password benar pun ditolak sampai 15 menit berlalu', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  for (let i = 0; i < 5; i++) assert.equal((await login(env, 'budi', 'salah-salah-salah')).status, 401);
  const locked = await login(env, 'budi', PASSWORD);
  assert.equal(locked.status, 429);
  assert.equal(locked.cookies.length, 0);
  env.advance(16 * 60 * 1000);
  assert.equal((await login(env, 'budi', PASSWORD)).status, 200);
});

test('rate limit per IP: melebihi batas -> 429 dengan Retry-After; IP lain tidak terdampak', async () => {
  const env = makeEnv({ LOGIN_IP_LIMIT: '5' });
  for (let i = 0; i < 5; i++) assert.equal((await login(env, `u${i}`, 'x'.repeat(12), '9.9.9.9')).status, 401);
  const limited = await login(env, 'u9', 'x'.repeat(12), '9.9.9.9');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await login(env, 'u9', 'x'.repeat(12), '8.8.8.8')).status, 401);
  env.advance(16 * 60 * 1000);
  assert.equal((await login(env, 'u9', 'x'.repeat(12), '9.9.9.9')).status, 401, 'jendela baru');
});

test('rate limit per username berlaku juga untuk username yang tidak ada (tidak membocorkan keberadaan akun)', async () => {
  const env = makeEnv({ LOGIN_USER_LIMIT: '3' });
  for (let i = 0; i < 3; i++) assert.equal((await login(env, 'hantu', 'x'.repeat(12), `1.1.1.${i}`)).status, 401);
  assert.equal((await login(env, 'hantu', 'x'.repeat(12), '1.1.1.99')).status, 429);
});

test('input login divalidasi: body bukan JSON, field kosong, terlalu panjang', async () => {
  const env = makeEnv();
  const bad = await call(env, 'POST', '/api/auth/login', { headers: { 'content-type': 'text/plain' } });
  assert.equal(bad.status, 415);
  assert.equal((await call(env, 'POST', '/api/auth/login', { body: {} })).status, 422);
  assert.equal((await call(env, 'POST', '/api/auth/login', { body: { username: 'a'.repeat(51), password: 'x' } })).status, 422);
  assert.equal((await call(env, 'POST', '/api/auth/login', { body: { username: 'budi', password: 123 } })).status, 422);
});

test('password wajib diganti: semua endpoint terkunci kecuali me/logout/change-password', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'pegawai', role: 'admin', must_change_password: 1 });
  const { cookie, body } = await login(env, 'pegawai');
  assert.equal(body.user.must_change_password, true);
  const blocked = await call(env, 'GET', '/api/dashboard', { cookie });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie })).status, 200);
  const ch = await call(env, 'POST', '/api/auth/change-password', { cookie, body: { current_password: PASSWORD, new_password: 'sandi-baru-yang-panjang' } });
  assert.equal(ch.status, 200);
  assert.equal((await call(env, 'GET', '/api/dashboard', { cookie })).status, 200);
});

test('ganti password: validasi, password lama wajib benar, sesi lain dicabut, login lama gagal', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  const a = await login(env, 'budi');
  const b = await login(env, 'budi');
  const wrong = await call(env, 'POST', '/api/auth/change-password', { cookie: a.cookie, body: { current_password: 'salah-salah-salah', new_password: 'sandi-baru-yang-panjang' } });
  assert.equal(wrong.status, 422);
  assert.ok(wrong.body.error.details.current_password);
  const weak = await call(env, 'POST', '/api/auth/change-password', { cookie: a.cookie, body: { current_password: PASSWORD, new_password: 'pendek' } });
  assert.equal(weak.status, 422);
  const same = await call(env, 'POST', '/api/auth/change-password', { cookie: a.cookie, body: { current_password: PASSWORD, new_password: PASSWORD } });
  assert.equal(same.status, 422);
  const ok = await call(env, 'POST', '/api/auth/change-password', { cookie: a.cookie, body: { current_password: PASSWORD, new_password: 'sandi-baru-yang-panjang' } });
  assert.equal(ok.status, 200);
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: a.cookie })).status, 200, 'sesi yang dipakai tetap hidup');
  assert.equal((await call(env, 'GET', '/api/auth/me', { cookie: b.cookie })).status, 401, 'sesi lain dicabut');
  assert.equal((await login(env, 'budi', PASSWORD)).status, 401);
  assert.equal((await login(env, 'budi', 'sandi-baru-yang-panjang')).status, 200);
});

test('ganti password dibatasi rate limit (anti tebak password lama dengan sesi curian)', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  const { cookie } = await login(env, 'budi');
  for (let i = 0; i < 5; i++) {
    assert.equal((await call(env, 'POST', '/api/auth/change-password', { cookie, body: { current_password: 'salah-salah-salah', new_password: 'sandi-baru-yang-panjang' } })).status, 422);
  }
  assert.equal((await call(env, 'POST', '/api/auth/change-password', { cookie, body: { current_password: PASSWORD, new_password: 'sandi-baru-yang-panjang' } })).status, 429);
});

test('audit log mencatat login/logout/gagal dan tidak pernah berisi password', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'budi' });
  await login(env, 'budi', 'tebakan-password-salah');
  await login(env, 'hantu', 'tebakan-lain-lagi-salah');
  const { cookie } = await login(env, 'budi');
  await call(env, 'POST', '/api/auth/change-password', { cookie, body: { current_password: PASSWORD, new_password: 'sandi-rahasia-baru-1' } });
  await call(env, 'POST', '/api/auth/logout', { cookie });
  const actions = (await all(env, 'SELECT action FROM audit_logs ORDER BY id')).map((r) => r.action);
  for (const a of ['auth.login_failed', 'auth.login', 'auth.password_change', 'auth.logout']) assert.ok(actions.includes(a), a);
  const dump = JSON.stringify(await all(env, 'SELECT * FROM audit_logs'));
  for (const secret of ['tebakan-password-salah', 'tebakan-lain-lagi-salah', PASSWORD, 'sandi-rahasia-baru-1', 'hantu']) {
    assert.ok(!dump.includes(secret), `audit log tidak boleh memuat "${secret}"`);
  }
});

test('method tidak didukung -> 405 dengan Allow; path tidak ada -> 404 JSON', async () => {
  const env = makeEnv();
  const r = await call(env, 'DELETE', '/api/auth/login');
  assert.equal(r.status, 405);
  assert.match(r.headers.get('allow'), /POST/);
  const n = await call(env, 'GET', '/api/tidak-ada');
  assert.equal(n.status, 404);
  assert.equal(n.body.error.code, 'NOT_FOUND');
});

test('respons API membawa header keamanan dan tidak di-cache', async () => {
  const env = makeEnv();
  const r = await call(env, 'GET', '/api/auth/me');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('error internal tidak membocorkan detail', async () => {
  const env = makeEnv();
  env.DB = { prepare() { throw new Error('rahasia: tabel x rusak di /srv/db'); } };
  const origError = console.error; console.error = () => {};
  try {
    const r = await call(env, 'POST', '/api/auth/login', { body: { username: 'budi', password: PASSWORD } });
    assert.equal(r.status, 500);
    assert.ok(!JSON.stringify(r.body).includes('rahasia'));
  } finally { console.error = origError; }
});
