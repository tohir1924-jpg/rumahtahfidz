// Referensi Al-Qur'an untuk formulir (semua pengguna login) dan pengaturan penilaian (Super Admin).
import { json, readJson } from '../http.js';
import { validationError } from '../validate.js';
import { auditStmt } from '../audit.js';
import { loadQuran } from '../quran.js';
import { EDITABLE_SETTINGS, getGradingScale } from '../settings.js';

async function quran(ctx) {
  const q = await loadQuran(ctx.db);
  const pass = await ctx.db.prepare("SELECT value FROM app_settings WHERE key = 'passing_score_pct'").first();
  return json({ surahs: q.surahs, juz: q.juzRows, total_ayat: q.total, grading_scale: await getGradingScale(ctx.db), passing_score_pct: Number(pass?.value) || 70 });
}

async function getSettings(ctx) {
  const rows = (await ctx.db.prepare('SELECT key, value, description FROM app_settings ORDER BY key').all()).results;
  return json({ items: rows.map((r) => ({ ...r, editable: r.key in EDITABLE_SETTINGS })) });
}

async function patchSettings(ctx) {
  const raw = await readJson(ctx.request);
  const errs = {}; const changes = [];
  for (const [key, val] of Object.entries(raw)) {
    const rule = EDITABLE_SETTINGS[key];
    if (!rule) { errs[key] = 'Pengaturan tidak dapat diubah'; continue; }
    if (rule.values) { if (!rule.values.includes(val)) errs[key] = 'Pilihan tidak valid'; else changes.push([key, val]); } else if (!Number.isInteger(val) || val < rule.int[0] || val > rule.int[1]) errs[key] = `Harus bilangan bulat ${rule.int[0]}–${rule.int[1]}`; else changes.push([key, String(val)]);
  }
  if (Object.keys(errs).length) throw validationError(errs);
  const stmts = [];
  for (const [key, value] of changes) {
    const old = await ctx.db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first();
    if (old?.value === value) continue;
    stmts.push(ctx.db.prepare('UPDATE app_settings SET value = ?, updated_at = ?, updated_by = ? WHERE key = ?').bind(value, ctx.nowIso, ctx.user.id, key));
    stmts.push(auditStmt(ctx, { action: 'settings.update', entityType: 'app_setting', before: { key, value: old?.value ?? null }, after: { key, value } }));
  }
  if (stmts.length) await ctx.db.batch(stmts);
  return json({ changed: stmts.length / 2 });
}

export const referenceRoutes = [
  { method: 'GET', path: '/api/reference/quran', auth: true, handler: quran },
  { method: 'GET', path: '/api/settings', auth: true, perm: 'settings:manage', handler: getSettings },
  { method: 'PATCH', path: '/api/settings', auth: true, perm: 'settings:manage', handler: patchSettings },
];
