// Laporan WA wali (click-to-chat): normalisasi nomor, isi pesan, pencarian absensi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeWaNumber, buildWaReportMessage, waMeUrl } from '../public/js/wa-report.js';
import { matchesSearch } from '../public/js/format.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('normalisasi nomor WA Indonesia', () => {
  assert.equal(normalizeWaNumber('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeWaNumber('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizeWaNumber('6281234567890'), '6281234567890');
  assert.equal(normalizeWaNumber('81234567890'), '6281234567890');
  assert.equal(normalizeWaNumber(''), null);
  assert.equal(normalizeWaNumber(null), null);
  assert.equal(normalizeWaNumber('12345'), null);
  assert.equal(normalizeWaNumber('021-5550100'), null, 'nomor telepon rumah bukan WA');
});

test('URL wa.me ter-encode dan null untuk nomor tidak valid', () => {
  assert.equal(waMeUrl('081234567890', 'Halo dunia & salam'), 'https://wa.me/6281234567890?text=Halo%20dunia%20%26%20salam');
  assert.equal(waMeUrl('', 'Halo'), null);
});

test('pesan laporan berisi ringkasan santri itu saja, tanpa data sensitif', () => {
  const msg = buildWaReportMessage({
    student: { full_name: 'Ahmad', group_name: 'Halaqah A', nis: '001', address: 'Jl. Rahasia' },
    institutionName: 'Rumah Tahfidz Contoh',
    progress: {
      memorized: { ayat: 120, juz: 1.5, surah_complete: 3 },
      last_ziyadah: { surah_name: 'Al-Mulk', ayah_start: 1, ayah_end: 5, record_date: '2026-12-10' },
      last_30_days: { ziyadah: 4, murajaah: 2, tasmi: 1 },
    },
    attendance: { summary: { total: 10, present_percent: 90, hadir: 8, terlambat: 1, izin: 1, sakit: 0, alpa: 0 } },
  });
  assert.match(msg, /Assalamu’alaikum/);
  assert.match(msg, /\*Ahmad\* \(halaqah Halaqah A\)/);
  assert.match(msg, /120 ayat \(1,5 juz, 3 surah tuntas\)/);
  assert.match(msg, /Al-Mulk ayat 1–5 \(10 Desember 2026\)/);
  assert.match(msg, /Kehadiran 90% dari 10 sesi/);
  assert.match(msg, /— Rumah Tahfidz Contoh$/);
  assert.ok(!msg.includes('Rahasia') && !msg.includes('001'), 'alamat/NIS tidak disertakan');
});

test('pesan tetap utuh tanpa data hafalan/absensi', () => {
  const msg = buildWaReportMessage({ student: { full_name: 'Siti' } });
  assert.match(msg, /\*Siti\*/);
  assert.ok(!msg.includes('*Hafalan*') && !msg.includes('*Absensi*'));
});

test('pencarian absensi: nama/NIS, semua kata harus cocok', () => {
  assert.equal(matchesSearch('', 'Ahmad Zaki', '001'), true);
  assert.equal(matchesSearch('ahmad', 'Ahmad Zaki', '001'), true);
  assert.equal(matchesSearch('zaki 001', 'Ahmad Zaki', '001'), true);
  assert.equal(matchesSearch('budi', 'Ahmad Zaki', '001'), false);
});

test('UI: tombol WA + pratinjau sunting, pencarian absensi, privasi wali, skip-link', () => {
  const detail = readFileSync(join(root, 'public/js/pages/student-detail.js'), 'utf8');
  const att = readFileSync(join(root, 'public/js/pages/attendance.js'), 'utf8');
  const portal = readFileSync(join(root, 'public/js/pages/portal.js'), 'utf8');
  const app = readFileSync(join(root, 'public/js/app.js'), 'utf8');
  const ui = readFileSync(join(root, 'public/js/ui.js'), 'utf8');
  assert.ok(detail.includes("'Kirim ke WA Wali'") && detail.includes("'Buka WhatsApp'"), 'tombol + pratinjau WA');
  assert.ok(detail.includes('disabled: !valid'), 'tombol nonaktif bila nomor tidak valid');
  assert.ok(att.includes('Cari nama atau NIS santri'), 'pencarian di lembar absensi');
  assert.ok(portal.includes('Privasi data anak Anda') && portal.includes('menunggu peninjauan yayasan'), 'privasi wali ditandai draf');
  assert.ok(app.includes('skip-link') && app.includes('Lewati ke konten utama'), 'skip-link');
  assert.ok(ui.includes('.modal-body input'), 'fokus awal modal ke field pertama');
});
