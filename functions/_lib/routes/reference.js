// Referensi Al-Qur'an untuk formulir (semua pengguna login), identitas lembaga
// (publik, untuk logo/judul sebelum login), dan pengaturan (Super Admin).
import { json, readJson } from '../http.js';
import { validationError } from '../validate.js';
import { auditStmt } from '../audit.js';
import { loadQuran } from '../quran.js';
import { EDITABLE_SETTINGS, getGradingScale, getIdentity, validateLogo, MAX_LOGO_BYTES } from '../settings.js';

async function quran(ctx) {
  const q = await loadQuran(ctx.db);
  const pass = await ctx.db.prepare("SELECT value FROM app_settings WHERE key = 'passing_score_pct'").first();
  return json({ surahs: q.surahs, juz: q.juzRows, total_ayat: q.total, grading_scale: await getGradingScale(ctx.db), passing_score_pct: Number(pass?.value) || 70 });
}

// Identitas lembaga bersifat publik (nama + logo tampil di layar masuk dan
// favicon), jadi endpoint ini tidak memerlukan login.
async function identity(ctx) {
  return json(await getIdentity(ctx.db));
}

async function getSettings(ctx) {
  const rows = (await ctx.db.prepare('SELECT key, value, description FROM app_settings ORDER BY key').all()).results;
  return json({ items: rows.map((r) => ({ ...r, editable: r.key in EDITABLE_SETTINGS })) });
}

async function patchSettings(ctx) {
  // Logo data URL bisa ~400 KB base64; batas bawaan 64 KB tidak cukup.
  const raw = await readJson(ctx.request, MAX_LOGO_BYTES * 2);
  const errs = {}; const changes = [];
  for (const [key, val] of Object.entries(raw)) {
    const rule = EDITABLE_SETTINGS[key];
    if (!rule) { errs[key] = 'Pengaturan tidak dapat diubah'; continue; }
    if (rule.values) {
      if (!rule.values.includes(val)) errs[key] = 'Pilihan tidak valid'; else changes.push([key, val]);
    } else if (rule.int) {
      if (!Number.isInteger(val) || val < rule.int[0] || val > rule.int[1]) errs[key] = `Harus bilangan bulat ${rule.int[0]}–${rule.int[1]}`;
      else changes.push([key, String(val)]);
    } else if (rule.text) {
      const text = typeof val === 'string' ? val.trim() : '';
      if (typeof val !== 'string' || text.length < rule.text[0] || text.length > rule.text[1]) {
        errs[key] = rule.text[0] > 0 ? `Harus ${rule.text[0]}–${rule.text[1]} karakter` : `Maksimal ${rule.text[1]} karakter`;
      } else changes.push([key, text]);
    } else if (rule.logo) {
      const err = validateLogo(val);
      if (err) errs[key] = err; else changes.push([key, val]);
    }
  }
  if (Object.keys(errs).length) throw validationError(errs);
  const stmts = [];
  for (const [key, value] of changes) {
    const old = await ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first();
    if (old?.value === value) continue;
    // Upsert: baris identitas mungkin belum ada di database lama yang belum
    // menjalankan migrasi 0006.
    stmts.push(ctx.db.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).bind(key, value, ctx.nowIso, ctx.user.id));
    // Data URL logo tidak ditulis ke audit (besar); cukup penanda ada/tidak.
    const auditVal = (v) => (key === 'institution_logo' ? (v ? '[logo]' : '') : (v ?? null));
    stmts.push(auditStmt(ctx, { action: 'settings.update', entityType: 'app_setting', before: { key, value: auditVal(old?.value) }, after: { key, value: auditVal(value) } }));
  }
  if (stmts.length) await ctx.db.batch(stmts);
  return json({ changed: stmts.length / 2 });
}

export const referenceRoutes = [
  { method: 'GET', path: '/api/identity', auth: false, handler: identity },
  { method: 'GET', path: '/api/reference/quran', auth: true, handler: quran },
  { method: 'GET', path: '/api/settings', auth: true, perm: 'settings:manage', handler: getSettings },
  { method: 'PATCH', path: '/api/settings', auth: true, perm: 'settings:manage', handler: patchSettings },
];
