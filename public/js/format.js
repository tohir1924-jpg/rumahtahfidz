export const ROLE_LABEL = {
  super_admin: 'Super Admin',
  admin: 'Admin Rumah Tahfidz',
  teacher: 'Ustaz/Ustazah',
  guardian: 'Orang Tua/Wali',
};

export const STATUS_LABEL = { hadir: 'Hadir', terlambat: 'Terlambat', izin: 'Izin', sakit: 'Sakit', alpa: 'Alpa' };

const TZ = 'Asia/Jakarta';

export function todayJakarta(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// '2026-11-13' -> '13 November 2026'
export function fmtDate(ymd) {
  if (!ymd) return '—';
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${ymd}T00:00:00Z`));
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export const fmtNumber = (n) => new Intl.NumberFormat('id-ID').format(n);

// Pencarian teks sederhana (nama/NIS): semua kata kueri harus cocok di salah
// satu field, tanpa peka huruf besar/kecil. Kueri kosong cocok dengan semua.
export function matchesSearch(query, ...fields) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => haystack.includes(w));
}
