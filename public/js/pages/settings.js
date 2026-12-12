// Pengaturan (khusus Super Admin): identitas lembaga (nama, subjudul, logo)
// serta penilaian dan ambang. Perubahan skala hanya berlaku untuk catatan
// BARU; catatan lama menyimpan skala saat dibuat.
import { api, ApiError } from '../api.js';
import { h, field, applyFieldErrors, withBusy, toast, errorState, mount } from '../ui.js';
import { resetQuran } from '../quran.js';
import { setIdentity, DEFAULT_IDENTITY } from '../identity.js';

const MAX_LOGO_BYTES = 300 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

// Kecilkan gambar raster maks 512x512 lalu jadikan data URL; SVG dibiarkan apa adanya.
async function fileToLogoDataUrl(file) {
  if (!LOGO_TYPES.includes(file.type)) throw new Error('Format logo harus PNG, JPG, WebP, atau SVG.');
  if (file.type === 'image/svg+xml') {
    if (file.size > MAX_LOGO_BYTES) throw new Error('Ukuran logo SVG maksimal 300 KB.');
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return `data:image/svg+xml;base64,${btoa(bin)}`;
  }
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('Berkas gambar tidak dapat dibaca.'); });
  const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  // PNG mempertahankan transparansi; bila masih terlalu besar, coba WebP.
  let url = canvas.toDataURL('image/png');
  if (url.length > MAX_LOGO_BYTES * 1.4) url = canvas.toDataURL('image/webp', 0.9);
  if (url.length > MAX_LOGO_BYTES * 1.4) throw new Error('Logo terlalu besar setelah dikecilkan (maksimal 300 KB). Coba gambar yang lebih sederhana.');
  return url;
}

function identitySection(val) {
  let logo = val('institution_logo') || '';
  const f = {
    institution_name: field({ label: 'Nama lembaga', name: 'institution_name', required: true, maxlength: 80,
      value: val('institution_name') || DEFAULT_IDENTITY.name,
      hint: 'Tampil di sidebar, layar masuk, dan judul tab browser.' }),
    institution_tagline: field({ label: 'Subjudul lembaga', name: 'institution_tagline', maxlength: 120,
      value: val('institution_tagline') ?? DEFAULT_IDENTITY.tagline,
      hint: 'Tampil di bawah nama lembaga pada layar masuk.' }),
  };
  const preview = h('div', { class: 'identity-logo-preview', 'aria-hidden': 'true' });
  const logoError = h('div', { class: 'field-error', role: 'alert' });
  const fileInput = h('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml', hidden: true, 'aria-label': 'Pilih berkas logo' });
  const pickBtn = h('button', { class: 'btn btn-secondary', type: 'button' }, 'Upload logo');
  const removeBtn = h('button', { class: 'btn btn-ghost', type: 'button' }, 'Hapus logo');
  const paintPreview = () => {
    preview.replaceChildren(...(logo ? [h('img', { class: 'brand-logo-img', src: logo, alt: '' })] : ['RT']));
    pickBtn.textContent = logo ? 'Ganti logo' : 'Upload logo';
    removeBtn.hidden = !logo;
  };
  paintPreview();
  pickBtn.addEventListener('click', () => fileInput.click());
  removeBtn.addEventListener('click', () => { logo = ''; logoError.textContent = ''; paintPreview(); });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    logoError.textContent = '';
    try { logo = await fileToLogoDataUrl(file); paintPreview(); }
    catch (err) { logoError.textContent = err.message; }
  });

  const formError = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Simpan identitas');
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'card-title' }, h('h2', {}, 'Identitas Lembaga')),
    f.institution_name.el,
    f.institution_tagline.el,
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, 'Logo lembaga'),
      h('div', { class: 'identity-logo-row' }, preview,
        h('div', { class: 'identity-logo-actions' }, pickBtn, removeBtn, fileInput)),
      h('div', { class: 'hint' }, 'PNG, JPG, WebP, atau SVG, maksimal 300 KB. Gambar dikecilkan otomatis. Logo langsung menggantikan lencana RT di sidebar, layar masuk, dan favicon setelah disimpan.'),
      logoError),
    formError,
    h('div', { class: 'modal-actions' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formError.textContent = ''; logoError.textContent = '';
    for (const x of Object.values(f)) x.setError('');
    const body = {
      institution_name: f.institution_name.input.value.trim(),
      institution_tagline: f.institution_tagline.input.value.trim(),
      institution_logo: logo,
    };
    await withBusy(submit, async () => {
      try {
        const r = await api('PATCH', '/settings', body);
        // Terapkan seketika: sidebar, favicon, dan judul tab berubah tanpa muat ulang.
        setIdentity({ name: body.institution_name || DEFAULT_IDENTITY.name, tagline: body.institution_tagline, logo: body.institution_logo });
        toast(r.changed ? 'Identitas lembaga disimpan' : 'Tidak ada perubahan', 'success');
      } catch (err) {
        if (err instanceof ApiError && err.details?.institution_logo) logoError.textContent = err.details.institution_logo;
        if (!(err instanceof ApiError) || !applyFieldErrors(f, err.details)) formError.textContent = err.message;
      }
    });
  });
  return h('section', { class: 'card narrow' }, form);
}

export async function render(view) {
  const host = h('div', {});
  view.append(h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Pengaturan'), h('p', { class: 'muted' }, 'Identitas lembaga, pengaturan penilaian, dan ambang perhatian.'))), host);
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
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'card-title' }, h('h2', {}, 'Penilaian & Ambang')),
    ...Object.values(f).map((x) => x.el), formError, h('div', { class: 'modal-actions' }, submit));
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
  mount(host, identitySection(val), h('section', { class: 'card narrow' }, form));
}
