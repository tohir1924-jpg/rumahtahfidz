// Pengaturan aplikasi dari tabel app_settings (dengan nilai bawaan yang aman).
export const EDITABLE_SETTINGS = {
  grading_scale: { values: ['0-100', '1-5'], label: 'Skala penilaian' },
  passing_score_pct: { int: [1, 100], label: 'Batas lulus tasmi\' (%)' },
  attendance_alert_pct: { int: [1, 100], label: 'Batas kehadiran perlu perhatian (%)' },
};
export async function getGradingScale(db) {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'grading_scale'").first();
  return r?.value === '1-5' ? '1-5' : '0-100';
}
