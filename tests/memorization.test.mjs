import test from 'node:test';
import assert from 'node:assert/strict';
import { org, mkStudent } from './master-helpers.mjs';
import { call, get, all } from './helpers.mjs';

const TODAY = '2026-11-13'; // Jumat; minggu ini Senin 2026-11-09 s.d. Ahad 2026-11-15
async function setup() {
  const o = await org({ capacity: 10 });
  const s1 = await mkStudent(o.admin, { group_id: o.gA.id });
  const s2 = await mkStudent(o.admin, { group_id: o.gA.id });
  const sB = await mkStudent(o.admin, { group_id: o.gB.id });
  const sup = (m, p, b) => call(o.env, m, p, { cookie: o.S, body: b });
  return { o, s1, s2, sB, sup };
}
const zi = (s, extra = {}) => ({ student_id: s.id, date: TODAY, surah_id: 1, ayah_start: 1, ayah_end: 7, ...extra });
const errs = (r) => r.body.error?.details || {};

test('referensi Al-Qur\'an: 114 surah, 6236 ayat, 30 juz; wajib login', async () => {
  const { o } = await setup();
  assert.equal((await o.anon('GET', '/api/reference/quran')).status, 401);
  const r = (await o.ust1('GET', '/api/reference/quran')).body;
  assert.equal(r.surahs.length, 114);
  assert.equal(r.total_ayat, 6236);
  assert.equal(r.juz.length, 30);
  assert.equal(r.grading_scale, '0-100');
});

test('ziyadah: otorisasi — anonim 401, wali 403, santri halaqah lain 404', async () => {
  const { o, s1, sB } = await setup();
  assert.equal((await o.anon('POST', '/api/memorization/ziyadah', zi(s1))).status, 401);
  assert.equal((await o.wali('POST', '/api/memorization/ziyadah', zi(s1))).status, 403);
  assert.equal((await o.wali('GET', '/api/memorization/ziyadah')).status, 403);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(sB))).status, 404);
  assert.equal((await o.admin('POST', '/api/memorization/tidak-ada', zi(s1))).status, 404);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1))).status, 201);
  assert.equal((await get(o.env, 'SELECT teacher_id FROM memorization_records')).teacher_id, o.t1.id);
});

test('ziyadah: validasi surah/ayat/tanggal/nilai/status santri', async () => {
  const { o, s1 } = await setup();
  const bad = async (extra, field) => { const r = await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, extra)); assert.equal(r.status, 422, JSON.stringify(extra)); assert.ok(errs(r)[field], `${field}: ${JSON.stringify(r.body)}`); return errs(r)[field]; };
  assert.match(await bad({ ayah_end: 8 }, 'ayah_end'), /hanya memiliki 7 ayat/);
  await bad({ ayah_start: 5, ayah_end: 3 }, 'ayah_end');
  await bad({ surah_id: 115 }, 'surah_id');
  await bad({ surah_id: 0 }, 'surah_id');
  await bad({ ayah_start: 0 }, 'ayah_start');
  await bad({ ayah_start: 8, ayah_end: 8 }, 'ayah_start');
  await bad({ date: '2026-11-14' }, 'date');
  await bad({ date: '2026-02-30' }, 'date');
  await bad({ score_overall: 101 }, 'score_overall');
  await bad({ score_fluency: -1 }, 'score_fluency');
  await bad({ result: 'mungkin' }, 'result');
  await bad({ notes: 'x'.repeat(501) }, 'notes');
  await bad({ student_id: undefined }, 'student_id');
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { ayah_end: 3.5 }))).status, 422);
  assert.equal((await o.admin('PATCH', `/api/students/${s1.id}`, { status: 'inactive' })).status, 200);
  assert.equal((await o.admin('POST', '/api/memorization/ziyadah', zi(s1))).status, 422, 'santri nonaktif tidak dapat dicatat hafalannya');
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1))).status, 404, 'ustaz: santri nonaktif sudah keluar dari halaqahnya');
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM memorization_records')).c, 0);
});

test('ziyadah: duplikat persis ditolak 409; rentang berbeda/tanggal berbeda boleh', async () => {
  const { o, s1 } = await setup();
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1))).status, 201);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1))).status, 409);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { ayah_end: 5 }))).status, 201);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { date: '2026-11-12' }))).status, 201);
  assert.equal((await get(o.env, 'SELECT COUNT(*) AS c FROM memorization_records')).c, 3);
});

test('skala nilai: pengaturan Super Admin menentukan rentang; catatan menyimpan skalanya', async () => {
  const { o, s1, sup } = await setup();
  assert.equal((await o.admin('PATCH', '/api/settings', { grading_scale: '1-5' })).status, 403, 'admin biasa tidak boleh');
  assert.equal((await sup('PATCH', '/api/settings', { grading_scale: '1-10' })).status, 422);
  assert.equal((await sup('PATCH', '/api/settings', { app_name: 'x' })).status, 422, 'hanya pengaturan tertentu yang boleh diubah');
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { score_overall: 85 }))).status, 201);
  assert.equal((await sup('PATCH', '/api/settings', { grading_scale: '1-5', passing_score_pct: 60 })).body.changed, 2);
  const r = await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { ayah_end: 6, score_overall: 85 }));
  assert.equal(r.status, 422);
  assert.match(errs(r).score_overall, /1–5/);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { ayah_end: 6, score_overall: 0 }))).status, 422);
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { ayah_end: 6, score_overall: 4, score_tajwid: 5 }))).status, 201);
  assert.deepEqual((await all(o.env, 'SELECT score_scale FROM memorization_records ORDER BY id')).map((x) => x.score_scale), ['0-100', '1-5']);
  assert.equal((await all(o.env, "SELECT * FROM audit_logs WHERE action = 'settings.update'")).length, 2);
  // mengedit catatan lama (skala 0-100) tetap memakai skalanya sendiri
  const old = (await get(o.env, "SELECT id FROM memorization_records WHERE score_scale = '0-100'")).id;
  assert.equal((await o.ust1('PATCH', `/api/memorization/ziyadah/${old}`, { score_overall: 90, reason: 'Koreksi nilai' })).status, 200);
  assert.equal((await sup('GET', '/api/settings')).body.items.find((x) => x.key === 'grading_scale').value, '1-5');
});

test('murajaah dan tasmi\': validasi dan normalisasi cakupan ujian', async () => {
  const { o, s1 } = await setup();
  const mur = (extra) => o.ust1('POST', '/api/memorization/murajaah', { student_id: s1.id, date: TODAY, surah_id: 78, ayah_start: 1, ayah_end: 40, ...extra });
  assert.equal((await mur({ evaluation: 'lancar', quality_score: 90, mistake_notes: 'ayat 12' })).status, 201);
  assert.equal((await mur({ ayah_end: 41, date: '2026-11-12' })).status, 422);
  assert.equal((await mur({ evaluation: 'baik', date: '2026-11-12' })).status, 422);
  assert.equal((await get(o.env, 'SELECT ayah_count FROM murajaah_records')).ayah_count, 40);
  const t = (extra) => o.ust1('POST', '/api/memorization/tasmi', { student_id: s1.id, date: TODAY, status: 'lulus', ...extra });
  assert.equal((await t({ scope_type: 'juz' })).status, 422, 'juz wajib nomor');
  assert.equal((await t({ scope_type: 'juz', juz_number: 31 })).status, 422);
  assert.equal((await t({ scope_type: 'surah' })).status, 422);
  assert.equal((await t({ scope_type: 'range', surah_id: 1, ayah_start: 1, ayah_end: 9 })).status, 422);
  assert.equal((await t({ scope_type: 'juz', juz_number: 30, surah_id: 78, ayah_start: 1, ayah_end: 5, error_count: 2, score: 88 })).status, 201);
  const row = await get(o.env, 'SELECT * FROM tasmi_records');
  assert.deepEqual([row.scope_type, row.juz_number, row.surah_id, row.ayah_start, row.ayah_end], ['juz', 30, null, null, null], 'kolom yang tidak relevan dikosongkan');
  assert.equal((await t({ scope_type: 'surah', surah_id: 112, date: '2026-11-12', status: 'mengulang' })).status, 201);
  assert.equal((await t({ scope_type: 'range', surah_id: 114, ayah_start: 1, ayah_end: 6, date: '2026-11-11' })).status, 201);
  assert.equal((await t({ scope_type: 'juz', juz_number: 30 })).status, 409, 'duplikat ujian');
  assert.equal((await t({ scope_type: 'juz', juz_number: 29, status: 'selesai' })).status, 422);
});

test('daftar hafalan: scope ustaz, filter, urutan, halaman', async () => {
  const { o, s1, s2, sB } = await setup();
  for (const [s, d] of [[s1, '2026-11-10'], [s1, '2026-11-12'], [s2, '2026-11-11']]) await o.ust1('POST', '/api/memorization/ziyadah', zi(s, { date: d }));
  await o.ust2('POST', '/api/memorization/ziyadah', zi(sB));
  const mine = (await o.ust1('GET', '/api/memorization/ziyadah')).body;
  assert.equal(mine.total, 3);
  assert.deepEqual(mine.items.map((x) => x.date), ['2026-11-12', '2026-11-11', '2026-11-10']);
  assert.ok(mine.items[0].surah_name, 'nama surah ikut dikembalikan');
  assert.equal((await o.admin('GET', '/api/memorization/ziyadah')).body.total, 4);
  assert.equal((await o.admin('GET', `/api/memorization/ziyadah?group_id=${o.gB.id}`)).body.total, 1);
  assert.equal((await o.ust1('GET', `/api/memorization/ziyadah?student_id=${sB.id}`)).body.total, 0, 'filter ke santri lain tidak membocorkan data');
  assert.equal((await o.admin('GET', `/api/memorization/ziyadah?student_id=${s1.id}&from=2026-11-11`)).body.total, 1);
  assert.equal((await o.admin('GET', '/api/memorization/ziyadah?page_size=2&page=2')).body.items.length, 2);
  assert.equal((await o.admin('GET', '/api/memorization/ziyadah?from=bukan')).status, 422);
  assert.equal((await o.admin('GET', '/api/memorization/ziyadah?student_id=1%20OR%201=1')).status, 422);
});

test('koreksi hafalan: wajib alasan, audit sebelum/sesudah, IDOR 404, tanpa perubahan = no-op', async () => {
  const { o, s1 } = await setup();
  const id = (await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { score_overall: 70 }))).body.id;
  const url = `/api/memorization/ziyadah/${id}`;
  assert.equal((await o.ust2('PATCH', url, { score_overall: 80, reason: 'xx ok' })).status, 404);
  assert.equal((await o.ust2('DELETE', url, { reason: 'bukan hak' })).status, 404);
  const noReason = await o.ust1('PATCH', url, { score_overall: 80 });
  assert.equal(noReason.status, 422); assert.ok(errs(noReason).reason);
  assert.equal((await o.ust1('PATCH', url, { score_overall: 70 })).body.changed, 0);
  assert.equal((await o.ust1('PATCH', url, { ayah_end: 9, reason: 'salah ketik' })).status, 422, 'validasi lintas-field pada PATCH');
  assert.equal((await o.ust1('PATCH', url, { score_overall: 80, ayah_end: 5, reason: 'Salah input nilai' })).body.changed, 3, 'nilai, ayat akhir, dan jumlah ayat');
  const row = await get(o.env, 'SELECT score_overall, ayah_end, ayah_count FROM memorization_records WHERE id = ?', id);
  assert.deepEqual([row.score_overall, row.ayah_end, row.ayah_count], [80, 5, 5]);
  const log = await get(o.env, "SELECT * FROM audit_logs WHERE action = 'ziyadah.update'");
  assert.equal(log.entity_id, id); assert.equal(log.reason, 'Salah input nilai');
  assert.deepEqual(JSON.parse(log.before_json), { ayah_end: 7, ayah_count: 7, score_overall: 70 });
  assert.deepEqual(JSON.parse(log.after_json), { ayah_end: 5, ayah_count: 5, score_overall: 80 });
  // koreksi yang menabrak catatan lain -> 409
  await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { ayah_end: 3 }));
  assert.equal((await o.ust1('PATCH', url, { ayah_end: 3, reason: 'samakan' })).status, 409);
});

test('hapus hafalan: wajib alasan, lunak (tetap di DB), keluar dari daftar & capaian, teraudit', async () => {
  const { o, s1 } = await setup();
  const id = (await o.ust1('POST', '/api/memorization/ziyadah', zi(s1))).body.id;
  assert.equal((await o.ust1('DELETE', `/api/memorization/ziyadah/${id}`)).status, 422);
  assert.equal((await o.ust1('DELETE', `/api/memorization/ziyadah/${id}`, { reason: 'x' })).status, 422);
  assert.equal((await o.ust1('DELETE', `/api/memorization/ziyadah/${id}`, { reason: 'Salah santri' })).status, 200);
  assert.ok((await get(o.env, 'SELECT deleted_at FROM memorization_records WHERE id = ?', id)).deleted_at);
  assert.equal((await o.ust1('GET', '/api/memorization/ziyadah')).body.total, 0);
  assert.equal((await o.ust1('GET', `/api/progress/students/${s1.id}`)).body.memorized.ayat, 0);
  assert.equal((await o.ust1('DELETE', `/api/memorization/ziyadah/${id}`, { reason: 'lagi' })).status, 404);
  const log = await get(o.env, "SELECT * FROM audit_logs WHERE action = 'ziyadah.delete'");
  assert.equal(log.reason, 'Salah santri'); assert.equal(JSON.parse(log.before_json).student_id, s1.id);
  // catatan yang sama dapat dibuat lagi setelah dihapus (tidak dianggap duplikat)
  assert.equal((await o.ust1('POST', '/api/memorization/ziyadah', zi(s1))).status, 201);
});

test('capaian: ayat dihitung unik — pengulangan, murajaah, "ulang", dan hapus tidak menambah', async () => {
  const { o, s1 } = await setup();
  const z = (extra) => o.ust1('POST', '/api/memorization/ziyadah', zi(s1, extra));
  await z({ date: '2026-11-09', ayah_start: 1, ayah_end: 7 }); // Al-Fatihah penuh
  await z({ date: '2026-11-12', ayah_start: 3, ayah_end: 7 }); // mengulang sebagian ayat yang sama -> tidak menambah
  await z({ date: '2026-11-12', surah_id: 2, ayah_start: 1, ayah_end: 5 }); // +5 baru
  await z({ date: '2026-11-13', surah_id: 2, ayah_start: 3, ayah_end: 8 }); // 3-5 tumpang tindih, 6-8 baru (+3)
  await z({ date: '2026-11-13', surah_id: 2, ayah_start: 20, ayah_end: 30, result: 'ulang' }); // belum lanjut -> tidak dihitung
  await o.ust1('POST', '/api/memorization/murajaah', { student_id: s1.id, date: TODAY, surah_id: 78, ayah_start: 1, ayah_end: 40 }); // murajaah bukan hafalan baru
  const p = (await o.ust1('GET', `/api/progress/students/${s1.id}`)).body;
  assert.equal(p.memorized.ayat, 15, JSON.stringify(p.memorized)); // 7 + 8 (2:1-8)
  assert.equal(p.memorized.surah_complete, 1);
  assert.equal(p.memorized.total_ayat, 6236);
  assert.equal(p.memorized.percent_of_quran, Math.round((15 / 6236) * 1000) / 10);
  assert.deepEqual(p.per_surah.map((x) => [x.surah_id, x.covered, x.complete]), [[1, 7, true], [2, 8, false]]);
  assert.equal(p.last_ziyadah.result, 'ulang');
  assert.deepEqual(p.last_30_days, { ziyadah: 5, murajaah: 1, tasmi: 0 });
});

test('capaian juz: juz 1 (1:1–2:141) tuntas = tepat 1 juz, 148 ayat', async () => {
  const { o, s1 } = await setup();
  await o.ust1('POST', '/api/memorization/ziyadah', zi(s1));
  await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { surah_id: 2, ayah_start: 1, ayah_end: 141 }));
  const p = (await o.admin('GET', `/api/progress/students/${s1.id}`)).body.memorized;
  assert.deepEqual([p.ayat, p.juz, p.surah_complete], [148, 1, 1]);
  await o.ust1('POST', '/api/memorization/ziyadah', zi(s1, { surah_id: 2, ayah_start: 142, ayah_end: 217 }));
  assert.equal((await o.admin('GET', `/api/progress/students/${s1.id}`)).body.memorized.juz, Math.round((1 + 76 / 111) * 100) / 100, 'juz 2 (2:142–2:252 = 111 ayat) terisi 76 ayat -> proporsional');
});

test('progres: IDOR — ustaz lain 404, wali 403, ID tidak valid 422', async () => {
  const { o, s1, sB } = await setup();
  assert.equal((await o.ust1('GET', `/api/progress/students/${sB.id}`)).status, 404);
  assert.equal((await o.wali('GET', `/api/progress/students/${s1.id}`)).status, 403);
  assert.equal((await o.admin('GET', '/api/progress/students/abc')).status, 422);
  assert.equal((await o.admin('GET', '/api/progress/students/99999')).status, 404);
});
