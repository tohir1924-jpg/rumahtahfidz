// Pengaturan penilaian dan ambang (khusus Super Admin). Perubahan skala hanya berlaku untuk catatan BARU;
// catatan lama menyimpan skala saat dibuat sehingga nilai lama tidak berubah makna.
import { api, ApiError } from '../api.js';
import { h, field, applyFieldErrors, withBusy, toast, errorState, mount } from '../ui.js';
import { resetQuran } from '../quran.js';

export async function render(view) {
  const host = h('div', {});
  view.append(h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Pengaturan'), h('p', { class: 'muted' }, 'Pengaturan penilaian dan ambang perhatian.'))), host);
  let items;
  try { items = (await api('GET', '/settings')).items; } catch (e) { return mount(host, errorState(e.message, () => render(view))); }
  const val = (k) => items.find((x) => x.key === k)?.value;
  const f = {
    grading_scale: field({ label: 'Skala penilaian hafalan', name: 'grading_scale', value: val('grading_scale'), options: [{ value: '0-100', label: '0–100' }, { value: '1-5', label: '1–5' }],
      hint: 'Hanya berlaku untuk catatan baru. Catatan lama tetap memakai skala saat dicatat.' }),
    passing_score_pct: field({ label: 'Batas lulus tasmi\' (%)', name: 'passing_score_pct', type: 'number', value: val('passing_score_pct') }),
    attendance_alert_pct: field({ label: 'Kehadiran perlu perhatian di bawah (%)', name: 'attendance_alert_pct', type: 'number', value: val('attendance_alert_pct') }),
  };
  const formError = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Simpan pengaturan');
  const form = h('form', { class: 'form', novalidate: true }, Object.values(f).map((x) => x.el), formError, h('div', { class: 'modal-actions' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formError.textContent = ''; for (const x of Object.values(f)) x.setError('');
    const body = { grading_scale: f.grading_scale.input.value, passing_score_pct: Number(f.passing_score_pct.input.value), attendance_alert_pct: Number(f.attendance_alert_pct.input.value) };
    await withBusy(submit, async () => {
      try {
        const r = await api('PATCH', '/settings', body);
        resetQuran();
        toast(r.changed ? 'Pengaturan disimpan' : 'Tidak ada perubahan', 'success');
      } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(f, err.details)) formError.textContent = err.message; }
    });
  });
  mount(host, h('section', { class: 'card narrow' }, form));
}
