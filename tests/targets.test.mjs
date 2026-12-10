import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { get, all } from './helpers.mjs';

const TODAY = '2026-11-13'; // Jumat; minggu: 2026-11-09..2026-11-15; bulan: 2026-11
async function setup() {
  const o = await org({ capacity: 10 });
  const s1 = await mkStudent(o.admin, { group_id: o.gA.id });
  const sB = await mkStudent(o.admin, { group_id: o.gB.id });
  const z = (extra) => o.ust1('POST', '/api/memorization/ziyadah', { student_id: s1.id, date: TODAY, surah_id: 1, ayah_start: 1, ayah_end: 7, ...extra });
  await z({ date: '2026-11-09' }); // Al-Fatihah 7 ayat (Senin)
  await z({ date: '2026-11-12', surah_id: 2, ayah_start: 1, ayah_end: 10 }); // +10
  await z({ date: TODAY, ayah_start: 3, ayah_end: 7 }); // mengulang ayat lama: tidak dihitung
  await z({ date: TODAY, surah_id: 2, ayah_start: 11, ayah_end: 13 }); // +3 baru hari ini
  return { o, s1, sB };
}
const T = (s, extra = {}) => ({ student_id: s.id, period_type: 'harian', target_ayah: 4, valid_from: '2026-11-01', ...extra });
const errs = (r) => r.body.error?.details || {};
const prog = async (o, studentId, q = '') => (await o.admin('GET', `/api/targets?student_id=${studentId}${q}`)).body.items;

test('target: otorisasi dan scope', async () => {
  const { o, s1, sB } = await setup();
  assert.equal((await o.anon('POST', '/api/targets', T(s1))).status, 401);
  assert.equal((await o.wali('POST', '/api/targets', T(s1))).status, 403);
  assert.equal((await o.wali('GET', '/api/targets')).status, 403);
  assert.equal((await o.ust1('POST', '/api/targets', T(sB))).status, 404);
  assert.equal((await o.ust1('POST', '/api/targets', T(s1))).status, 201);
  assert.equal((await get(o.env, 'SELECT created_by FROM memorization_targets')).created_by, o.u1.id);
  assert.equal((await o.ust2('GET', '/api/targets')).body.total, 0);
  assert.equal((await o.ust1('GET', '/api/targets')).body.total, 1);
  const id = (await get(o.env, 'SELECT id FROM memorization_targets')).id;
  assert.equal((await o.ust2('PATCH', `/api/targets/${id}`, { target_ayah: 9 })).status, 404);
  assert.equal((await o.ust2('DELETE', `/api/targets/${id}`)).status, 404);
});

test('target: validasi', async () => {
  const { o, s1 } = await setup();
  const bad = async (extra, field) => { const r = await o.admin('POST', '/api/targets', T(s1, extra)); assert.equal(r.status, 422, JSON.stringify(extra)); assert.ok(errs(r)[field], `${field}: ${JSON.stringify(r.body)}`); };
  await bad({ target_ayah: null }, 'target_ayah'); // tanpa satu pun dimensi
  await bad({ target_ayah: 0 }, 'target_ayah');
  await bad({ target_ayah: 7000 }, 'target_ayah');
  await bad({ target_surah: 115 }, 'target_surah');
  await bad({ target_juz: 31 }, 'target_juz');
  await bad({ target_juz: -1 }, 'target_juz');
  await bad({ target_juz: 'lima' }, 'target_juz');
  await bad({ period_type: 'tahunan' }, 'period_type');
  await bad({ valid_from: undefined }, 'valid_from');
  await bad({ valid_until: '2026-10-01' }, 'valid_until');
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { target_ayah: null, target_juz: 0.5 }))).status, 201, 'setengah juz diperbolehkan');
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM memorization_targets')).c, 1);
});

test('target: satu periode per rentang tanggal — tumpang tindih ditolak 409, jenis lain/rentang lain boleh', async () => {
  const { o, s1 } = await setup();
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { valid_until: '2026-11-30' }))).status, 201);
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { valid_from: '2026-11-20' }))).status, 409);
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { period_type: 'mingguan' }))).status, 201);
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { valid_from: '2026-12-01' }))).status, 201, 'periode berikutnya tidak bentrok');
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { valid_from: '2026-12-15' }))).status, 409, 'target terbuka (tanpa akhir) sudah ada');
});

test('capaian target: periode memakai ayat BARU saja (tanpa hitung ganda)', async () => {
  const { o, s1 } = await setup();
  const mk = (extra) => o.admin('POST', '/api/targets', T(s1, extra));
  await mk({ period_type: 'harian', target_ayah: 4 });
  await mk({ period_type: 'mingguan', target_ayah: 20 });
  await mk({ period_type: 'bulanan', target_ayah: 40 });
  await mk({ period_type: 'total', target_ayah: 17, target_surah: 1 });
  const by = Object.fromEntries((await prog(o, s1.id)).map((t) => [t.period_type, t.progress]));
  // Hari ini (13 Nov): hanya 2:11-13 yang baru = 3 ayat. Jika pengulangan 1:3-7 ikut dihitung akan menjadi 8.
  assert.deepEqual([by.harian.dimensions[0].done, by.harian.percent, by.harian.met], [3, 75, false]);
  assert.deepEqual([by.mingguan.dimensions[0].done, by.mingguan.percent, by.mingguan.met, by.mingguan.window.from, by.mingguan.window.to], [20, 100, true, '2026-11-09', '2026-11-15']);
  assert.deepEqual([by.bulanan.dimensions[0].done, by.bulanan.percent], [20, 50]);
  assert.equal(by.bulanan.window.to, '2026-11-30');
  const tot = Object.fromEntries(by.total.dimensions.map((d) => [d.key, d]));
  assert.deepEqual([tot.ayat.done, tot.ayat.percent, tot.surah.done, tot.surah.percent], [20, 100, 1, 100]);
  assert.equal(by.total.met, true);
});

test('capaian target: dimensi surah & juz, tanggal acuan, target belum mulai/berakhir', async () => {
  const { o, s1 } = await setup();
  await o.admin('POST', '/api/targets', T(s1, { period_type: 'mingguan', target_ayah: null, target_surah: 2, target_juz: 1 }));
  let p = (await prog(o, s1.id))[0].progress;
  const dims = Object.fromEntries(p.dimensions.map((d) => [d.key, d]));
  assert.deepEqual([dims.surah.done, dims.surah.percent], [1, 50], 'hanya Al-Fatihah yang tuntas minggu ini');
  assert.equal(dims.juz.done, Math.round((20 / 148) * 100) / 100);
  assert.equal(p.percent, Math.min(...p.dimensions.map((d) => d.percent)), 'persen keseluruhan = dimensi terendah');
  // tanggal acuan: Senin 9 Nov baru 7 ayat
  p = (await prog(o, s1.id, '&as_of=2026-11-09'))[0].progress;
  assert.equal(p.dimensions.find((d) => d.key === 'surah').done, 1);
  assert.equal((await o.admin('GET', '/api/targets?as_of=2026-11-14')).status, 422, 'tanggal acuan tidak boleh di masa depan');
  // target berakhir dinilai pada periode terakhirnya; target belum mulai = 0
  await o.admin('POST', '/api/targets', T(s1, { period_type: 'harian', target_ayah: 5, valid_from: '2026-11-12', valid_until: '2026-11-12' }));
  await o.admin('POST', '/api/targets', T(s1, { period_type: 'bulanan', target_ayah: 5, valid_from: '2026-12-01' }));
  const items = await prog(o, s1.id);
  const ended = items.find((t) => t.period_type === 'harian').progress;
  assert.deepEqual([ended.status, ended.dimensions[0].done], ['berakhir', 10]);
  const future = items.find((t) => t.period_type === 'bulanan').progress;
  assert.deepEqual([future.status, future.dimensions[0].done], ['belum_mulai', 0]);
  assert.equal((await prog(o, s1.id, '&active=1')).length, 1, 'filter active hanya target yang berlaku pada tanggal acuan');
});

test('target: ubah, akhiri, hapus lunak — semuanya teraudit', async () => {
  const { o, s1 } = await setup();
  const id = (await o.admin('POST', '/api/targets', T(s1))).body.id;
  assert.equal((await o.admin('PATCH', `/api/targets/${id}`, { period_type: 'total' })).status, 422);
  assert.equal((await o.admin('PATCH', `/api/targets/${id}`, { target_ayah: 4 })).body.changed, 0);
  assert.equal((await o.admin('PATCH', `/api/targets/${id}`, { target_ayah: null })).status, 422, 'tidak boleh kehilangan semua dimensi');
  assert.equal((await o.admin('PATCH', `/api/targets/${id}`, { target_ayah: 6, valid_until: '2026-11-20' })).body.changed, 2);
  const log = await get(o.env, "SELECT * FROM audit_logs WHERE action = 'target.update'");
  assert.deepEqual(JSON.parse(log.before_json), { target_ayah: 4, valid_until: null });
  assert.deepEqual(JSON.parse(log.after_json), { target_ayah: 6, valid_until: '2026-11-20' });
  // setelah diakhiri, target baru pada rentang berikutnya dapat dibuat
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { valid_from: '2026-11-21' }))).status, 201);
  assert.equal((await o.admin('DELETE', `/api/targets/${id}`)).status, 200);
  assert.ok((await get(o.env, 'SELECT deleted_at FROM memorization_targets WHERE id = ?', id)).deleted_at);
  assert.equal((await o.admin('GET', `/api/targets?student_id=${s1.id}`)).body.total, 1);
  assert.equal((await o.admin('DELETE', `/api/targets/${id}`)).status, 404);
  assert.equal((await all(o.env, "SELECT * FROM audit_logs WHERE action LIKE 'target.%'")).length, 4);
  assert.equal((await o.admin('POST', '/api/targets', T(s1, { valid_from: '2026-11-01', valid_until: '2026-11-20' }))).status, 201, 'rentang bekas target terhapus bebas dipakai lagi');
});

test('progres santri memuat target berjalan beserta capaiannya', async () => {
  const { o, s1 } = await setup();
  await o.ust1('POST', '/api/targets', T(s1, { period_type: 'mingguan', target_ayah: 40 }));
  const p = (await o.ust1('GET', `/api/progress/students/${s1.id}`)).body;
  assert.equal(p.targets.length, 1);
  assert.deepEqual([p.targets[0].progress.dimensions[0].done, p.targets[0].progress.percent], [20, 50]);
  assert.equal(p.memorized.ayat, 20);
});
