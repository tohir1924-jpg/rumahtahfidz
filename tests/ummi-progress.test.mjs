// Progres jalur mengaji (Ummi): halaman unik per level, level selesai bila semua halaman tercakup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRanges, coveredPages, ummiProgress } from '../functions/_lib/ummi-progress.js';

const LEVELS = [
  { code: 'jilid_1', label: 'Ummi Jilid 1', order_no: 1, page_count: 4 },
  { code: 'jilid_2', label: 'Ummi Jilid 2', order_no: 2, page_count: 3 },
  { code: 'jilid_3', label: 'Ummi Jilid 3', order_no: 3, page_count: 2 },
  { code: 'al_quran', label: "Al-Qur'an", order_no: 4, page_count: null },
];

test('mergeRanges: menggabungkan rentang bertumpuk dan bersambung', () => {
  assert.deepEqual(mergeRanges([[1, 3], [2, 5], [7, 8]]), [[1, 5], [7, 8]]);
  assert.deepEqual(mergeRanges([[1, 2], [3, 4]]), [[1, 4]]); // bersambung tetap digabung
  assert.deepEqual(mergeRanges([]), []);
});

test('coveredPages: menghitung halaman unik dari interval yang SUDAH digabung', () => {
  assert.equal(coveredPages(mergeRanges([[1, 3], [2, 5]])), 5);  // merge -> [[1,5]] -> 5
  assert.equal(coveredPages([[1, 10]], 4), 4);                   // dibatasi 4
  assert.equal(coveredPages([[5, 9]], 4), 0);                    // seluruhnya di luar batas
});

test('ummiProgress: membaca ulang halaman yang sama tidak menambah progres', () => {
  const rows = [
    { level_code: 'jilid_1', page_start: 1, page_end: 2, record_date: '2026-11-01' },
    { level_code: 'jilid_1', page_start: 1, page_end: 2, record_date: '2026-11-02' }, // ulang
  ];
  const p = ummiProgress(rows, LEVELS);
  assert.equal(p.levels[0].pages_read, 2);       // bukan 4
  assert.equal(p.levels[0].done, false);
  assert.equal(p.current.code, 'jilid_1');
});

test('ummiProgress: level selesai bila seluruh halaman tercakup, lalu pindah ke level berikutnya', () => {
  const rows = [
    { level_code: 'jilid_1', page_start: 1, page_end: 2, record_date: '2026-11-01' },
    { level_code: 'jilid_1', page_start: 3, page_end: 4, record_date: '2026-11-02' },
  ];
  const p = ummiProgress(rows, LEVELS);
  assert.equal(p.levels[0].done, true);
  assert.equal(p.levels[0].percent, 100);
  assert.equal(p.levels_passed, 1);
  assert.equal(p.current.code, 'jilid_2');       // pindah otomatis
});

test('ummiProgress: semua jilid tuntas -> level sekarang Al-Qur\'an (belum finished sebelum ada catatan Quran)', () => {
  const rows = [
    { level_code: 'jilid_1', page_start: 1, page_end: 4, record_date: '2026-11-01' },
    { level_code: 'jilid_2', page_start: 1, page_end: 3, record_date: '2026-11-02' },
    { level_code: 'jilid_3', page_start: 1, page_end: 2, record_date: '2026-11-03' },
  ];
  const p = ummiProgress(rows, LEVELS);
  assert.equal(p.levels_passed, 3);              // tiga jilid tuntas
  assert.equal(p.current.code, 'al_quran');      // sekarang di Al-Qur'an
  assert.equal(p.finished, false);               // belum ada catatan Al-Qur'an
});

test('ummiProgress: finished=true bila Al-Qur\'an sudah ada catatan', () => {
  const rows = [
    { level_code: 'jilid_1', page_start: 1, page_end: 4, record_date: '2026-11-01' },
    { level_code: 'jilid_2', page_start: 1, page_end: 3, record_date: '2026-11-02' },
    { level_code: 'jilid_3', page_start: 1, page_end: 2, record_date: '2026-11-03' },
    { level_code: 'al_quran', page_start: 1, page_end: 5, record_date: '2026-11-04' },
  ];
  const p = ummiProgress(rows, LEVELS);
  assert.equal(p.levels_passed, 4);
  assert.equal(p.finished, true);
});

test('ummiProgress: period_pages hanya menghitung catatan dalam jendela periode', () => {
  const rows = [
    { level_code: 'jilid_1', page_start: 1, page_end: 2, record_date: '2026-11-01' },
    { level_code: 'jilid_1', page_start: 3, page_end: 4, record_date: '2026-11-10' },
  ];
  const inWin = ummiProgress(rows, LEVELS, { from: '2026-11-05', to: '2026-11-30' });
  assert.equal(inWin.period_pages, 2);           // hanya 3..4
  const outside = ummiProgress(rows, LEVELS, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(outside.period_pages, 0);
  // level selesai tetap dihitung dari seluruh riwayat sampai `to`
  assert.equal(inWin.levels[0].done, true);
});
