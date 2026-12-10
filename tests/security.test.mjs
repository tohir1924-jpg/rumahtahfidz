// Uji keamanan adversarial pada API: SQL injection, mass assignment, XSS tersimpan, CSRF, input rusak. Tidak boleh ada 5xx atau kebocoran data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { call, get, all } from './helpers.mjs';

const PAYLOADS = ["' OR '1'='1", "x'); DROP TABLE students;--", '1 UNION SELECT password_hash,2,3 FROM users', '%', '_', '\\', '"><img src=x onerror=alert(1)>', '../../etc/passwd', '\u0000abc', 'a'.repeat(5000)];

test('SQL injection pada parameter daftar: tidak ada 5xx, tidak ada kebocoran', async () => {
  const o = await org({ capacity: 5 });
  await mkStudent(o.admin, { group_id: o.gA.id, full_name: 'Aman' });
  const paths = ['/api/students', '/api/groups', '/api/teachers', '/api/users', '/api/attendance/sessions', '/api/memorization/ziyadah', '/api/targets', '/api/reports/attendance', '/api/schedules'];
  for (const p of paths) for (const v of PAYLOADS) {
    for (const key of ['search', 'q', 'status', 'group_id', 'sort', 'page', 'role', 'from', 'to']) {
      const r = await o.admin('GET', `${p}?${key}=${encodeURIComponent(v)}`);
      assert.ok(r.status < 500, `${p}?${key}=${v.slice(0, 30)} -> ${r.status}`);
      assert.ok(!JSON.stringify(r.body || {}).includes('password_hash'), `${p}?${key} membocorkan hash`);
    }
  }
  const leak = await o.admin('GET', `/api/students?search=${encodeURIComponent("' OR '1'='1")}`);
  assert.equal(leak.body.total, 0, 'payload tidak boleh mengembalikan semua baris');
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM students')).c, 1, 'tabel tidak berubah');
});

test('mass assignment: field terlarang di body tidak mengubah kolom sistem', async () => {
  const o = await org({ capacity: 5 });
  const s = await mkStudent(o.admin, { group_id: o.gA.id });
  const before = await get(o.env, 'SELECT id, created_at FROM students WHERE id = ?', s.id);
  const r = await o.admin('PATCH', `/api/students/${s.id}`, { id: 999, deleted_at: '2020-01-01', created_at: '2000-01-01', full_name: 'Baru' });
  assert.ok(r.status < 500, String(r.status));
  const after = await get(o.env, 'SELECT id, created_at, deleted_at, full_name FROM students WHERE id = ?', s.id);
  assert.equal(after.id, before.id, 'id tidak berubah');
  assert.equal(after.created_at, before.created_at, 'created_at tidak berubah');
  assert.equal(after.deleted_at, null, 'deleted_at tidak bisa diset dari body');
  assert.equal(await get(o.env, 'SELECT COUNT(*) AS c FROM students WHERE id = 999').then((x) => x.c), 0, 'tidak ada baris id 999');
  // Admin (bukan super_admin) tidak boleh mengelola akun atau peran
  const ustaz = await get(o.env, "SELECT id, password_hash FROM users WHERE username = 'ustaz1'");
  const role = await o.admin('PATCH', `/api/users/${ustaz.id}`, { role: 'super_admin', password_hash: 'x' });
  assert.equal(role.status, 403);
  const row = await get(o.env, "SELECT r.code, u.password_hash FROM users u JOIN roles r ON r.id = u.role_id WHERE u.username = 'ustaz1'");
  assert.equal(row.code, 'teacher');
  assert.equal(row.password_hash, ustaz.password_hash, 'hash tidak bisa ditimpa lewat body');
});

test('XSS tersimpan: payload disimpan sebagai teks dan dikembalikan apa adanya (dirender aman di klien)', async () => {
  const o = await org({ capacity: 5 });
  const evil = '"><img src=x onerror=alert(1)>';
  const s = await mkStudent(o.admin, { group_id: o.gA.id, full_name: evil, notes: '<script>alert(1)</script>' });
  const r = await o.admin('GET', `/api/students/${s.id}`);
  assert.equal(r.body.full_name, evil);
  assert.equal(r.headers.get('content-type').split(';')[0], 'application/json', 'respons bukan HTML');
});

test('CSRF: POST/PATCH/DELETE tanpa X-Requested-With ditolak 403 dan tidak mengubah data', async () => {
  const o = await org({ capacity: 5 });
  const r = await call(o.env, 'POST', '/api/groups', { cookie: o.A, body: { name: 'Palsu', teacher_id: o.t1.id }, csrf: false });
  assert.equal(r.status, 403);
  assert.equal((await get(o.env, "SELECT COUNT(*) AS c FROM halaqah_groups WHERE name = 'Palsu'")).c, 0);
});

test('input rusak: JSON tidak valid, body kosong, tipe salah, body berlebih — 4xx, bukan 5xx', async () => {
  const o = await org({ capacity: 5 });
  const raw = async (method, path, text, type = 'application/json') => {
    const { handleRequest } = await import('../functions/_lib/app.js');
    const res = await handleRequest(new Request(`http://localhost${path}`, { method, headers: { cookie: o.A, 'x-requested-with': 'rt-app', 'content-type': type, 'cf-connecting-ip': '10.1.1.1' }, body: text }), o.env);
    return res.status;
  };
  assert.ok((await raw('POST', '/api/groups', '{bukan json')) < 500);
  assert.ok((await raw('POST', '/api/groups', '')) < 500);
  assert.ok((await raw('POST', '/api/groups', '[]')) < 500);
  assert.ok((await raw('POST', '/api/groups', '"string"')) < 500);
  assert.ok((await raw('POST', '/api/groups', '{}', 'text/plain')) < 500);
  assert.ok((await raw('POST', '/api/groups', JSON.stringify({ name: 'x'.repeat(2_000_000) }))) < 500);
  assert.equal((await o.admin('POST', '/api/groups', { name: 'Tipe', teacher_id: { $gt: 0 }, capacity: ['10'] })).status, 422);
  assert.equal((await o.admin('POST', '/api/groups', { name: 'Tipe', teacher_id: o.t1.id, capacity: 10, __proto__: { isAdmin: true } })).status < 500, true);
});

test('metode dan rute tidak dikenal: 404/405, tidak membocorkan stack trace', async () => {
  const o = await org({ capacity: 5 });
  const r1 = await o.admin('PUT', '/api/students');
  assert.ok([404, 405].includes(r1.status), String(r1.status));
  const r2 = await o.admin('GET', '/api/tidak-ada/../../x');
  assert.ok(r2.status < 500);
  const r3 = await o.admin('GET', '/api/students/1e999');
  assert.ok(r3.status === 422 || r3.status === 404, String(r3.status));
  for (const r of [r1, r2, r3]) assert.ok(!/at .*\.js:\d+|stack/i.test(JSON.stringify(r.body || {})), 'stack trace bocor');
});

test('sesi: logout membatalkan cookie; token lama tidak dapat dipakai', async () => {
  const o = await org({ capacity: 5 });
  const cookie = o.A;
  assert.equal((await call(o.env, 'GET', '/api/auth/me', { cookie })).status, 200);
  await call(o.env, 'POST', '/api/auth/logout', { cookie });
  assert.equal((await call(o.env, 'GET', '/api/auth/me', { cookie })).status, 401);
});

test('data lintas-pengajar tidak bocor lewat parameter tersembunyi (IDOR) pada daftar', async () => {
  const o = await org({ capacity: 5 });
  const sB = await mkStudent(o.admin, { group_id: o.gB.id, full_name: 'Rahasia B' });
  for (const q of [`group_id=${o.gB.id}`, `student_id=${sB.id}`, `teacher_id=${o.t2.id}`, '']) {
    const r = await o.ust1('GET', `/api/students?${q}`);
    assert.ok(!JSON.stringify(r.body).includes('Rahasia B'), `bocor via ?${q}`);
  }
  assert.ok(!JSON.stringify((await o.ust1('GET', '/api/dashboard')).body).includes('Rahasia B'));
  assert.ok(!JSON.stringify((await o.ust1('GET', '/api/reports/attendance?from=2026-01-01&to=2026-11-13')).body).includes('Rahasia B'));
  assert.ok(!JSON.stringify((await o.ust1('GET', '/api/reports/memorization?from=2026-01-01&to=2026-11-13')).body).includes('Rahasia B'));
});
