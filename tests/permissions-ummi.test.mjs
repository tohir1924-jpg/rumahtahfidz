// Izin terpisah untuk modul mengaji (ummi:read / ummi:write).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_PERMISSIONS, ROLE_PERMISSIONS, can, ROLES } from '../functions/_lib/permissions.js';

test('ummi: izin terdaftar di ALL_PERMISSIONS', () => {
  assert.ok(ALL_PERMISSIONS.includes('ummi:read'));
  assert.ok(ALL_PERMISSIONS.includes('ummi:write'));
});

test('ummi: super admin & admin punya izin mengaji', () => {
  for (const role of ['super_admin', 'admin']) {
    assert.ok(can(role, 'ummi:read'), `${role} ummi:read`);
    assert.ok(can(role, 'ummi:write'), `${role} ummi:write`);
  }
});

test('ummi: ustaz punya izin mengaji (mengajar baca)', () => {
  assert.ok(can('teacher', 'ummi:read'));
  assert.ok(can('teacher', 'ummi:write'));
});

test('ummi: wali TIDAK punya izin mengaji', () => {
  assert.equal(can('guardian', 'ummi:read'), false);
  assert.equal(can('guardian', 'ummi:write'), false);
});

test('ummi: izin mengaji tidak bocor ke role tak dikenal', () => {
  assert.equal(can('unknown', 'ummi:read'), false);
});

test('ummi: setiap role punya daftar izin yang valid', () => {
  for (const role of ROLES) {
    for (const p of ROLE_PERMISSIONS[role]) {
      assert.ok(ALL_PERMISSIONS.includes(p), `${role} memakai izin tak dikenal: ${p}`);
    }
  }
});
