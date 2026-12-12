// Pengaturan aplikasi dari tabel app_settings (dengan nilai bawaan yang aman).
export const EDITABLE_SETTINGS = {
  grading_scale: { values: ['0-100', '1-5'], label: 'Skala penilaian' },
  passing_score_pct: { int: [1, 100], label: 'Batas lulus tasmi\' (%)' },
  attendance_alert_pct: { int: [1, 100], label: 'Batas kehadiran perlu perhatian (%)' },
  institution_name: { text: [2, 80], label: 'Nama lembaga' },
  institution_tagline: { text: [0, 120], label: 'Subjudul lembaga' },
  institution_logo: { logo: true, label: 'Logo lembaga' },
};

export const DEFAULT_IDENTITY = {
  name: 'Rumah Tahfidz',
  tagline: 'Sistem Administrasi Hafalan',
  logo: '',
};

// Logo disimpan sebagai data URL di app_settings. Batas ukuran berkas hasil
// dekode base64; klien mengecilkan gambar raster sebelum mengirim.
export const MAX_LOGO_BYTES = 300 * 1024;
const LOGO_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

// Mengembalikan pesan kesalahan, atau null bila logo valid (string kosong = hapus logo).
export function validateLogo(value) {
  if (value === '') return null;
  if (typeof value !== 'string') return 'Logo tidak valid';
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return 'Logo harus berupa berkas gambar PNG, JPG, WebP, atau SVG';
  if (!LOGO_MIME.includes(m[1])) return 'Format logo harus PNG, JPG, WebP, atau SVG';
  const bytes = Math.floor((m[2].length * 3) / 4);
  if (bytes > MAX_LOGO_BYTES) return `Ukuran logo maksimal ${Math.round(MAX_LOGO_BYTES / 1024)} KB`;
  if (m[1] === 'image/svg+xml') {
    let svg;
    try { svg = atob(m[2]); } catch { return 'Berkas SVG tidak valid'; }
    if (!/<svg[\s>]/i.test(svg)) return 'Berkas SVG tidak valid';
    // SVG dipakai sebagai <img>/favicon (skrip tidak berjalan), tetapi tetap
    // tolak konten aktif agar aman di konteks lain.
    if (/<script|<foreignObject|javascript:|\son\w+\s*=/i.test(svg)) return 'SVG mengandung konten aktif yang tidak diizinkan';
  }
  return null;
}

export async function getIdentity(db) {
  const rows = (await db.prepare(
    "SELECT key, value FROM app_settings WHERE key IN ('institution_name', 'institution_tagline', 'institution_logo')",
  ).all()).results;
  const val = (k) => rows.find((r) => r.key === k)?.value;
  return {
    name: val('institution_name')?.trim() || DEFAULT_IDENTITY.name,
    tagline: val('institution_tagline') ?? DEFAULT_IDENTITY.tagline,
    logo: val('institution_logo') || '',
  };
}

export async function getGradingScale(db) {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'grading_scale'").first();
  return r?.value === '1-5' ? '1-5' : '0-100';
}
