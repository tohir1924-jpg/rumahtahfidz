// Parser CSV (RFC 4180) dan pemetaan kolom untuk impor santri. Murni (tanpa DOM) sehingga dapat diuji di Node.

// Mendeteksi pemisah (koma/titik koma/tab) dari baris pertama di luar tanda kutip
export function detectDelimiter(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  let inQ = false;
  const count = { ',': 0, ';': 0, '\t': 0 };
  for (const ch of first) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in count) count[ch] += 1;
  }
  return Object.entries(count).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(count).sort((a, b) => b[1] - a[1])[0][0] : ',';
}

export function parseCsv(input) {
  const text = String(input).replace(/^﻿/, '');
  const delim = detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; } else inQ = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') inQ = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

// Nama kolom (Indonesia/Inggris) -> nama field API
const ALIASES = {
  nis: 'nis', nomor_induk: 'nis', no_induk: 'nis',
  nama_lengkap: 'full_name', nama: 'full_name', full_name: 'full_name',
  jenis_kelamin: 'gender', gender: 'gender', jk: 'gender',
  tempat_lahir: 'birth_place', birth_place: 'birth_place',
  tanggal_lahir: 'birth_date', birth_date: 'birth_date',
  alamat: 'address', address: 'address',
  nama_wali: 'guardian_name', nama_orang_tua: 'guardian_name', guardian_name: 'guardian_name', wali: 'guardian_name',
  hp_wali: 'guardian_phone', no_hp_wali: 'guardian_phone', guardian_phone: 'guardian_phone', hp_orang_tua: 'guardian_phone',
  hubungan_wali: 'guardian_relationship', hubungan: 'guardian_relationship', guardian_relationship: 'guardian_relationship',
  tanggal_mulai: 'start_date', start_date: 'start_date',
  halaqah: 'group_name', kelompok: 'group_name', group_name: 'group_name',
  catatan: 'notes', notes: 'notes',
};
const REQUIRED = ['nis', 'full_name', 'gender', 'guardian_name'];
const LABEL = { nis: 'nis', full_name: 'nama_lengkap', gender: 'jenis_kelamin', guardian_name: 'nama_wali' };

export const TEMPLATE_HEADERS = ['nis', 'nama_lengkap', 'jenis_kelamin', 'tempat_lahir', 'tanggal_lahir', 'alamat', 'nama_wali', 'hp_wali', 'hubungan_wali', 'tanggal_mulai', 'halaqah', 'catatan'];

const normHeader = (h) => String(h).replace(/^﻿/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');

// 12/03/2015 atau 12-3-2015 -> 2015-03-12 (format Excel Indonesia); selain itu dibiarkan agar server yang memvalidasi
export function normalizeDate(v) {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(String(v).trim());
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v;
}

// Awalan ' yang ditambahkan ekspor untuk melindungi dari formula dibuang kembali saat impor
const unprotect = (v) => (/^'[=+\-@]/.test(v) ? v.slice(1) : v);

/** rows (hasil parseCsv) -> { records, ignored, error } */
export function rowsToRecords(rows) {
  if (!rows.length) return { records: [], ignored: [], error: 'Berkas kosong' };
  const headers = rows[0].map(normHeader);
  const fields = headers.map((h) => ALIASES[h] || null);
  const missing = REQUIRED.filter((f) => !fields.includes(f));
  if (missing.length) return { records: [], ignored: [], error: `Kolom wajib tidak ditemukan: ${missing.map((f) => LABEL[f]).join(', ')}` };
  const ignored = headers.filter((h, i) => !fields[i] && h);
  const records = rows.slice(1).map((r) => {
    const rec = {};
    fields.forEach((f, i) => {
      if (!f) return;
      let v = unprotect(String(r[i] ?? '').trim());
      if (f === 'birth_date' || f === 'start_date') v = normalizeDate(v);
      rec[f] = v;
    });
    return rec;
  });
  return { records, ignored, error: null };
}

export const templateCsv = () => `﻿${TEMPLATE_HEADERS.join(',')}\r\n`;
