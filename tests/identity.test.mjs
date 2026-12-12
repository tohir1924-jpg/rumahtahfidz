import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, createUser, call, login, all } from './helpers.mjs';
import { validateLogo, MAX_LOGO_BYTES } from '../functions/_lib/settings.js';

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

async function setup() {
  const env = makeEnv();
  await createUser(env, { username: 'super', role: 'super_admin' });
  await createUser(env, { username: 'admin1', role: 'admin' });
  await createUser(env, { username: 'ustaz', role: 'teacher' });
  const sup = (await login(env, 'super')).cookie;
  return { env, sup };
}

test('identitas publik: bawaan sebelum diatur, tanpa login', async () => {
  const { env } = await setup();
  const r = await call(env, 'GET', '/api/identity');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { name: 'Rumah Tahfidz', tagline: 'Sistem Administrasi Hafalan', logo: '' });
});

test('super admin menyimpan nama, subjudul, dan logo; identitas publik berubah', async () => {
  const { env, sup } = await setup();
  const r = await call(env, 'PATCH', '/api/settings', {
    cookie: sup,
    body: { institution_name: 'Rumah Tahfidz Al-Ikhlas', institution_tagline: 'Yayasan Pendidikan Islam', institution_logo: PNG_1PX },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.changed, 3);
  const id = await call(env, 'GET', '/api/identity');
  assert.equal(id.body.name, 'Rumah Tahfidz Al-Ikhlas');
  assert.equal(id.body.tagline, 'Yayasan Pendidikan Islam');
  assert.equal(id.body.logo, PNG_1PX);
  // Audit tidak menyimpan data URL logo.
  const audits = await all(env, "SELECT after_json FROM audit_logs WHERE action = 'settings.update'");
  assert.ok(audits.every((a) => !a.after_json.includes('base64')));
  // Hapus logo kembali ke bawaan.
  const del = await call(env, 'PATCH', '/api/settings', { cookie: sup, body: { institution_logo: '' } });
  assert.equal(del.body.changed, 1);
  assert.equal((await call(env, 'GET', '/api/identity')).body.logo, '');
});

test('hanya super admin yang dapat mengubah identitas', async () => {
  const { env } = await setup();
  for (const u of ['admin1', 'ustaz']) {
    const { cookie } = await login(env, u);
    const r = await call(env, 'PATCH', '/api/settings', { cookie, body: { institution_name: 'Nama Baru' } });
    assert.equal(r.status, 403, `${u} harus ditolak`);
  }
  assert.equal((await call(env, 'PATCH', '/api/settings', { body: { institution_name: 'Nama Baru' } })).status, 401);
});

test('validasi identitas: nama terlalu pendek/panjang, logo format & ukuran', async () => {
  const { env, sup } = await setup();
  const patch = (body) => call(env, 'PATCH', '/api/settings', { cookie: sup, body });
  assert.equal((await patch({ institution_name: 'A' })).status, 422);
  assert.equal((await patch({ institution_name: 'x'.repeat(81) })).status, 422);
  assert.equal((await patch({ institution_tagline: 'x'.repeat(121) })).status, 422);
  assert.equal((await patch({ institution_logo: 'bukan-data-url' })).status, 422);
  assert.equal((await patch({ institution_logo: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' })).status, 422, 'GIF tidak diizinkan');
  assert.equal((await patch({ institution_logo: svgUrl('<svg onload="alert(1)"></svg>') })).status, 422, 'SVG aktif ditolak');
  assert.equal((await patch({ institution_logo: svgUrl('<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>') })).status, 200);
  const big = `data:image/png;base64,${'A'.repeat(Math.ceil(((MAX_LOGO_BYTES + 1024) * 4) / 3))}`;
  assert.equal((await patch({ institution_logo: big })).status, 422, 'logo terlalu besar ditolak');
});

test('validateLogo: unit', () => {
  assert.equal(validateLogo(''), null);
  assert.equal(validateLogo(PNG_1PX), null);
  assert.ok(validateLogo(null));
  assert.ok(validateLogo('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='));
  assert.ok(validateLogo(svgUrl('<p>bukan svg</p>')));
});
