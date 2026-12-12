// UI mobile: baris absensi rapi (nama + tombol catatan sejajar, tombol kehadiran
// sejajar sama lebar) dan kolom catatan tersembunyi di balik tombol aksi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const att = readFileSync(join(root, 'public/js/pages/attendance.js'), 'utf8');
const css = readFileSync(join(root, 'public/css/components.css'), 'utf8');

test('absensi: kolom catatan tersembunyi, dibuka tombol Tambah/Ubah catatan', () => {
  assert.match(att, /class: 'att-note', hidden: true/, 'kolom catatan harus mulai tersembunyi');
  assert.ok(att.includes("'Tambah catatan'") && att.includes("'Ubah catatan'"), 'label tombol catatan');
  assert.ok(att.includes("'aria-expanded'"), 'tombol catatan mengumumkan keadaan terbuka');
  assert.match(att, /noteWrap\.hidden = !noteOpen/, 'klik tombol membuka/menutup kolom catatan');
  assert.match(att, /if \(noteOpen\) note\.focus\(\)/, 'kolom catatan menerima fokus saat dibuka');
});

test('absensi: catatan terisi tetap terlihat sebagai pratinjau', () => {
  assert.ok(att.includes('att-note-preview'), 'ada pratinjau catatan');
  assert.match(att, /notePreview\.hidden = noteOpen \|\| !has/, 'pratinjau tampil saat tertutup dan terisi');
  assert.match(att, /Catatan: \$\{note\.value\}/, 'isi catatan ditampilkan di pratinjau');
});

test('absensi: nama dan tombol catatan sejajar, tombol kehadiran satu baris', () => {
  assert.ok(att.includes("class: 'att-head'"), 'kepala baris absensi');
  assert.match(css, /\.att-head \{ display: flex;[^}]*justify-content: space-between/, 'nama dan tombol catatan sejajar');
  assert.match(css, /\.stbtns \{ display: grid; grid-template-columns: repeat\(5, 1fr\)/, '5 tombol kehadiran sejajar sama lebar');
});

test('mobile: tombol tersusun rapi dan target sentuh tetap 44px', () => {
  assert.match(css, /@media \(max-width: 699px\)/, 'blok mobile ada');
  assert.match(css, /\.row-actions \.btn \{ flex: 1 1 auto; \}/, 'aksi baris sama lebar');
  assert.match(css, /\.modal-actions \.btn \{ flex: 1 1 120px; \}/, 'aksi modal sama lebar');
  assert.match(css, /\.toolbar \.input[^{]*\{ flex: 1 1 100%/, 'field toolbar selebar baris');
  assert.match(css, /\.chart \{ min-width: 0; \}/, 'grafik tidak memaksa gulir menyamping');
  assert.match(css, /\.stbtn \{[^}]*min-height: 44px/, 'tombol kehadiran tetap 44px');
  assert.match(css, /\.att-note-btn \{[^}]*min-height: 44px/, 'tombol catatan tetap 44px');
});
