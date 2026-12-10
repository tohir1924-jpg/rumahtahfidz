// Matriks RBAC tahap 2: setiap endpoint ber-auth wajib punya izin (kecuali allowlist),
// dan tanpa login selalu 401. Plus sampel penolakan lintas-role.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, createUser, login, call } from './helpers.mjs';
import { can } from '../functions/_lib/permissions.js';
import { authRoutes } from '../functions/_lib/routes/auth.js';
import { userRoutes } from '../functions/_lib/routes/users.js';
import { dashboardRoutes } from '../functions/_lib/routes/dashboard.js';
import { teacherRoutes } from '../functions/_lib/routes/teachers.js';
import { groupRoutes } from '../functions/_lib/routes/groups.js';
import { studentRoutes } from '../functions/_lib/routes/students.js';
import { scheduleRoutes } from '../functions/_lib/routes/schedules.js';
import { attendanceRoutes } from '../functions/_lib/routes/attendance.js';
import { memorizationRoutes } from '../functions/_lib/routes/memorization.js';
import { ummiRoutes } from '../functions/_lib/routes/ummi.js';
import { ummiReportRoutes } from '../functions/_lib/routes/reports-ummi.js';
import { targetRoutes } from '../functions/_lib/routes/targets.js';
import { referenceRoutes } from '../functions/_lib/routes/reference.js';
import { reportRoutes } from '../functions/_lib/routes/reports.js';
import { portalRoutes } from '../functions/_lib/routes/portal.js';

const ROUTES = [...authRoutes, ...userRoutes, ...dashboardRoutes, ...teacherRoutes, ...groupRoutes,
  ...studentRoutes, ...scheduleRoutes, ...attendanceRoutes, ...memorizationRoutes, ...ummiRoutes,
  ...targetRoutes, ...referenceRoutes, ...reportRoutes, ...ummiReportRoutes, ...portalRoutes];
const AUTHED = ROUTES.filter((r) => r.auth === true);
// Endpoint yang sengaja tidak memakai izin spesifik (data referensi / profil sendiri).
const NO_PERM_OK = new Set(['/api/auth/me', '/api/auth/change-password', '/api/reference/quran']);
const mkPath = (p) => p.replace(/:[a-z_]+/g, '1');

test('setiap endpoint ber-auth punya izin (perm) kecuali allowlist yang disengaja', () => {
  assert.ok(AUTHED.length > 30, `hanya ${AUTHED.length} endpoint ber-auth terbaca`);
  for (const r of AUTHED) {
    if (NO_PERM_OK.has(r.path)) continue;
    assert.ok(r.perm, `${r.method} ${r.path} tanpa izin`);
    assert.ok(can('super_admin', r.perm) || r.perm.startsWith('portal:'), `${r.perm} tidak dikenal`);
  }
});

test('tanpa login semua endpoint ber-auth dijawab 401', async () => {
  const env = makeEnv();
  for (const r of AUTHED) {
    const res = await call(env, r.method, mkPath(r.path));
    assert.equal(res.status, 401, `${r.method} ${mkPath(r.path)} -> ${res.status}`);
  }
});

test('wali ditolak pada endpoint staf (sampel lintas modul) ', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'wali', role: 'guardian' });
  const { cookie } = await login(env, 'wali');
  for (const p of ['/api/students', '/api/teachers', '/api/users', '/api/dashboard', '/api/groups', '/api/schedules', '/api/reports/attendance', '/api/memorization/ziyadah']) {
    assert.equal((await call(env, 'GET', p, { cookie })).status, 403, `wali GET ${p}`);
  }
});

test('ustaz ditolak pada penulisan data master & akun', async () => {
  const env = makeEnv();
  await createUser(env, { username: 'ustaz', role: 'teacher' });
  const { cookie } = await login(env, 'ustaz');
  for (const [m, p, body] of [
    ['GET', '/api/users'], ['GET', '/api/teachers/options'],
    ['POST', '/api/students', { nis: 'X1', full_name: 'X Y', gender: 'L', guardian_name: 'Wali' }],
    ['POST', '/api/groups', { name: 'Hack', teacher_id: 1 }],
    ['PATCH', '/api/users/1', { full_name: 'Retas' }],
    ['DELETE', '/api/students/1'],
  ]) {
    assert.equal((await call(env, m, p, { cookie, body })).status, 403, `ustaz ${m} ${p}`);
  }
});
