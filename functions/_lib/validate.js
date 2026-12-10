// Validasi input server-side berbasis skema kecil. Semua endpoint wajib memakai ini.
import { AppError } from './http.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function validationError(errors) {
  return new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', errors);
}

/**
 * schema: { field: { type: 'string'|'int'|'enum'|'bool'|'date', required, min, max, values, pattern, patternMsg, raw } }
 * partial=true: hanya field yang dikirim yang diproses (untuk PATCH).
 * String dipangkas (trim) kecuali raw=true (mis. password). String kosong pada field opsional menjadi null.
 */
export function parse(input, schema, { partial = false } = {}) {
  const out = {};
  const errors = {};
  for (const [key, rule] of Object.entries(schema)) {
    const present = Object.prototype.hasOwnProperty.call(input, key);
    if (!present) {
      if (partial) continue;
      if (rule.required) errors[key] = 'Wajib diisi';
      else out[key] = rule.default ?? null;
      continue;
    }
    let v = input[key];
    if (typeof v === 'string' && rule.type !== 'string') v = v.trim();
    if (rule.type === 'string' && typeof v === 'string' && !rule.raw) v = v.trim();
    if (v === null || v === '') {
      if (rule.required) errors[key] = 'Wajib diisi';
      else out[key] = null;
      continue;
    }
    switch (rule.type) {
      case 'string':
        if (typeof v !== 'string') { errors[key] = 'Harus berupa teks'; break; }
        if (rule.min && v.length < rule.min) { errors[key] = `Minimal ${rule.min} karakter`; break; }
        if (rule.max && v.length > rule.max) { errors[key] = `Maksimal ${rule.max} karakter`; break; }
        if (rule.pattern && !rule.pattern.test(v)) { errors[key] = rule.patternMsg || 'Format tidak valid'; break; }
        out[key] = v;
        break;
      case 'int':
        if (!Number.isInteger(v)) { errors[key] = 'Harus berupa bilangan bulat'; break; }
        if (rule.min !== undefined && v < rule.min) { errors[key] = `Minimal ${rule.min}`; break; }
        if (rule.max !== undefined && v > rule.max) { errors[key] = `Maksimal ${rule.max}`; break; }
        out[key] = v;
        break;
      case 'enum':
        if (!rule.values.includes(v)) { errors[key] = 'Pilihan tidak valid'; break; }
        out[key] = v;
        break;
      case 'bool':
        if (typeof v !== 'boolean') { errors[key] = 'Harus bernilai true/false'; break; }
        out[key] = v;
        break;
      case 'date':
        if (!isValidDate(v)) { errors[key] = 'Tanggal tidak valid (format YYYY-MM-DD)'; break; }
        out[key] = v;
        break;
      default:
        throw new Error(`Tipe validasi tidak dikenal: ${rule.type}`);
    }
  }
  if (Object.keys(errors).length) throw validationError(errors);
  return out;
}
