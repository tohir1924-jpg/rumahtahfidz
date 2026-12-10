import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, rowsToRecords, normalizeDate, detectDelimiter, templateCsv, TEMPLATE_HEADERS } from '../public/js/csv.js';
import { csvCell } from '../functions/_lib/routes/students.js';

test('parseCsv: kutip, koma, baris baru di dalam sel, kutip ganda, CRLF, BOM, baris kosong', () => {
  const rows = parseCsv('﻿a,b,c\r\n1,"x, y","baris\nbaru"\r\n\r\n"say ""hi""",,3\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1', 'x, y', 'baris\nbaru'], ['say "hi"', '', '3']]);
  assert.deepEqual(parseCsv('a,b'), [['a', 'b']], 'tanpa newline akhir');
  assert.deepEqual(parseCsv(''), []);
});

test('detectDelimiter: koma, titik koma (Excel Indonesia), tab; abaikan pemisah di dalam kutip', () => {
  assert.equal(detectDelimiter('a,b,c'), ',');
  assert.equal(detectDelimiter('a;b;c'), ';');
  assert.equal(detectDelimiter('a\tb\tc'), '\t');
  assert.equal(detectDelimiter('"a,b";c'), ';');
  assert.deepEqual(parseCsv('nis;nama\n1;"Budi; S"'), [['nis', 'nama'], ['1', 'Budi; S']]);
});

test('rowsToRecords: peta alias kolom, abaikan kolom asing, normalisasi tanggal dd/mm/yyyy, trim', () => {
  const { records, ignored, error } = rowsToRecords(parseCsv('NIS,Nama Lengkap,Jenis Kelamin,Nama Wali,Tanggal Lahir,ustaz\n  A1 , Budi ,L,Pak Budi,05/03/2015,Ustaz X'));
  assert.equal(error, null);
  assert.deepEqual(ignored, ['ustaz']);
  assert.deepEqual(records, [{ nis: 'A1', full_name: 'Budi', gender: 'L', guardian_name: 'Pak Budi', birth_date: '2015-03-05' }]);
});

test('rowsToRecords: kolom wajib hilang dilaporkan dengan nama yang dikenal pengguna', () => {
  const r = rowsToRecords(parseCsv('nis,nama_lengkap\n1,Budi'));
  assert.match(r.error, /jenis_kelamin, nama_wali/);
  assert.equal(rowsToRecords([]).error, 'Berkas kosong');
});

test('rowsToRecords: awalan pelindung formula dari ekspor dibuang saat impor ulang (round-trip)', () => {
  const exported = ['nis,nama_lengkap,jenis_kelamin,nama_wali', ['X1', csvCell('=Budi'), 'L', csvCell('Wali, Koma')].join(',')].join('\r\n');
  const { records } = rowsToRecords(parseCsv(exported));
  assert.equal(records[0].full_name, '=Budi');
  assert.equal(records[0].guardian_name, 'Wali, Koma');
});

test('normalizeDate', () => {
  assert.equal(normalizeDate('1/2/2015'), '2015-02-01');
  assert.equal(normalizeDate('31-12-2015'), '2015-12-31');
  assert.equal(normalizeDate('2015-12-31'), '2015-12-31');
  assert.equal(normalizeDate('kemarin'), 'kemarin');
});

test('templat: berisi semua kolom dan dapat dibaca kembali tanpa error kolom', () => {
  const t = templateCsv();
  assert.ok(t.startsWith('﻿nis,nama_lengkap'));
  const r = rowsToRecords(parseCsv(t));
  assert.equal(r.error, null);
  assert.equal(r.records.length, 0);
  assert.equal(TEMPLATE_HEADERS.length, 12);
});
