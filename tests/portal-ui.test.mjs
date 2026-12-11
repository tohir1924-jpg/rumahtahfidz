// UI Portal Wali: pendaftaran halaman/menu, navigasi per peran, dan sifat baca-saja.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV, visibleNav, bottomNav, defaultPath } from '../public/js/nav.js';
import { PAGES } from '../public/js/pages.js';
import { ROLE_PERMISSIONS } from '../functions/_lib/permissions.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('portal wali terdaftar sebagai halaman + menu dengan izin portal:view', () => {
  assert.equal(PAGES['/portal'].perm, 'portal:view');
  assert.ok(NAV.find((n) => n.path === '/portal'), 'menu /portal tidak ada');
});

test('wali: menu utama = Portal Wali + Akun, halaman awal /portal', () => {
  const perms = ROLE_PERMISSIONS.guardian;
  const items = visibleNav(perms).map((n) => n.path);
  assert.deepEqual(items, ['/portal', '/account']);
  assert.equal(defaultPath(perms), '/portal');
});

test('staf tidak melihat menu Portal Wali', () => {
  for (const role of ['super_admin', 'admin', 'teacher']) {
    assert.ok(!visibleNav(ROLE_PERMISSIONS[role]).some((n) => n.path === '/portal'), `role ${role} melihat portal`);
  }
});

test('halaman portal hanya membaca endpoint /portal/* (tanpa aksi tulis)', () => {
  const src = readFileSync(join(root, 'public/js/pages/portal.js'), 'utf8');
  assert.ok(!/api\(\s*'(?:POST|PATCH|PUT|DELETE)'/.test(src), 'portal memakai aksi tulis');
  assert.ok(src.includes('/portal/'), 'portal tidak memanggil endpoint portal');
});

test('portal memfokuskan satu anak dengan pemilih anak (chips)', () => {
  const src = readFileSync(join(root, 'public/js/pages/portal.js'), 'utf8');
  assert.ok(src.includes("class: 'chips'") && src.includes('Pilih anak'), 'tidak ada pemilih anak');
  assert.ok(src.includes("'/portal/dashboard'") && src.includes('/portal/children/'), 'sumber data anak tidak lengkap');
});

test('bottom nav sadar peran: slot ponsel per peran, wali tanpa menu sisa', () => {
  const paths = (role) => bottomNav(role, ROLE_PERMISSIONS[role]);
  assert.deepEqual(paths('teacher').primary.map((n) => n.path), ['/dashboard', '/attendance', '/memorization', '/ummi']);
  assert.deepEqual(paths('guardian').primary.map((n) => n.path), ['/portal', '/account']);
  assert.deepEqual(paths('guardian').overflow, []);
  for (const role of ['admin', 'super_admin']) {
    assert.deepEqual(paths(role).primary.map((n) => n.path), ['/dashboard', '/attendance', '/students', '/reports']);
    assert.ok(paths(role).overflow.length > 0);
  }
  const icons = NAV.map((n) => n.icon);
  assert.equal(new Set(icons).size, icons.length, 'ikon menu harus unik');
});
