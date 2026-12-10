import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, randomToken, sha256Hex, timingSafeEqual, DEFAULT_PBKDF2_ITERATIONS } from '../functions/_lib/crypto.js';
import { checkPasswordPolicy } from '../functions/_lib/auth.js';

test('hash password: format, salt unik, verifikasi benar/salah', async () => {
  const a = await hashPassword('rahasia-panjang-1', 1000);
  const b = await hashPassword('rahasia-panjang-1', 1000);
  assert.match(a, /^pbkdf2\$1000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(a, b, 'salt harus berbeda sehingga hash berbeda');
  assert.ok(!a.includes('rahasia'));
  assert.equal(await verifyPassword('rahasia-panjang-1', a), true);
  assert.equal(await verifyPassword('rahasia-panjang-2', a), false);
  assert.equal(await verifyPassword('', a), false);
});

test('verifyPassword menolak format rusak tanpa melempar error', async () => {
  for (const bad of ['', 'plain', 'pbkdf2$x$y$z', 'pbkdf2$0$AAAA$AAAA', 'pbkdf2$99999999$AAAA$AAAA', 'bcrypt$10$a$b', null, undefined]) {
    assert.equal(await verifyPassword('apa-saja', bad), false, String(bad));
  }
});

test('iterasi default sesuai batas Workers', () => {
  assert.equal(DEFAULT_PBKDF2_ITERATIONS, 100000);
});

test('token acak: panjang cukup, unik, aman untuk cookie; sha256 deterministik', async () => {
  const t1 = randomToken(); const t2 = randomToken();
  assert.notEqual(t1, t2);
  assert.ok(t1.length >= 43);
  assert.match(t1, /^[A-Za-z0-9_-]+$/);
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('timingSafeEqual', () => {
  assert.equal(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assert.equal(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(timingSafeEqual(new Uint8Array([1]), new Uint8Array([1, 2])), false);
});

test('kebijakan password', () => {
  assert.match(checkPasswordPolicy('pendek1'), /minimal 10/);
  assert.match(checkPasswordPolicy('a'.repeat(129)), /maksimal 128/);
  assert.match(checkPasswordPolicy('aaaaaaaaaaaa'), /diulang/);
  assert.match(checkPasswordPolicy('budi-santoso-99', 'Budi'), /username/);
  assert.equal(checkPasswordPolicy('kalimat sandi yang panjang', 'budi'), null);
});
