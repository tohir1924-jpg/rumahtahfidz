import { AppError } from './http.js';

// env.clock hanya untuk pengujian; di produksi selalu jam sistem.
export const nowDate = (env) => (typeof env.clock === 'function' ? env.clock() : new Date());

// Tanggal kalender di zona Asia/Jakarta (tanpa DST) dalam format YYYY-MM-DD
export function jakartaDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// Hanya header yang diisi Cloudflare yang dipercaya untuk IP klien
export const clientIp = (request) => request.headers.get('cf-connecting-ip') || null;

export function parseId(value, label = 'ID') {
  const s = String(value);
  if (!/^\d{1,12}$/.test(s) || Number(s) < 1) {
    throw new AppError(422, 'VALIDATION_ERROR', `${label} tidak valid`);
  }
  return Number(s);
}

export const likeEscape = (s) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export function queryInt(url, name, { def, min, max }) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return def;
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < min || Number(raw) > max) {
    throw new AppError(422, 'VALIDATION_ERROR', `Parameter ${name} tidak valid`);
  }
  return Number(raw);
}
