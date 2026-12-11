// Formulir catat/koreksi setoran mengaji (Ummi). Validasi final ada di server; di sini hanya petunjuk dan pemetaan pesan galat.
import { api } from '../api.js';
import { h, mount, field, segmentedField, applyFieldErrors, withBusy, openModal, toast } from '../ui.js';
import { todayJakarta } from '../format.js';

const RESULT = [{ value: 'lanjut', label: 'Lanjut (naik level)' }, { value: 'ulang', label: 'Ulang (belum lancar)' }];
const num = (v) => (v === '' || v == null ? null : Number(v));

export async function openUmmiForm({ levels = [], record, onDone }) {
  const editing = !!record;
  let groups = [];
  if (!editing) {
    try { groups = (await api('GET', '/groups?page_size=100')).items.filter((g) => g.is_active); } catch (e) { return toast(e.message, 'error'); }
    if (!groups.length) return toast('Belum ada halaqah aktif.', 'error');
  }
  const scale = record?.score_scale || '0-100';
  const [lo, hi] = scale === '1-5' ? [1, 5] : [0, 100];
  const scoreHint = `Skala ${lo}–${hi} (opsional)`;

  openModal(`${editing ? 'Koreksi' : 'Catat'} setoran mengaji`, ({ close, requestClose, markClean }) => {
    const f = {};
    if (!editing) {
      f.group_id = field({ label: 'Halaqah', name: 'group_id', options: [{ value: '', label: 'Pilih halaqah…' }, ...groups.map((g) => ({ value: String(g.id), label: g.name }))] });
      f.student_id = field({ label: 'Santri', name: 'student_id', required: true, options: [{ value: '', label: 'Pilih halaqah dulu…' }] });
    }
    f.date = field({ label: 'Tanggal', name: 'date', type: 'date', required: true, value: record?.date || todayJakarta() });
    f.date.input.max = todayJakarta();

    f.level_code = field({
      label: 'Level Ummi', name: 'level_code', required: true,
      options: levels.map((l) => ({ value: l.code, label: l.label })),
      value: record?.level_code || (levels[0]?.code ?? ''),
    });

    f.page_start = field({ label: 'Halaman awal', name: 'page_start', type: 'number', required: true, value: record?.page_start ?? '' });
    f.page_end = field({ label: 'Halaman akhir', name: 'page_end', type: 'number', required: true, value: record?.page_end ?? '' });
    const pageHint = h('div', { class: 'hint' });
    const syncLevel = () => {
      const lv = levels.find((x) => x.code === f.level_code.input.value);
      pageHint.textContent = lv?.page_count
        ? `${lv.label} memiliki ${lv.page_count} halaman.`
        : (lv ? `${lv.label} tidak dibatasi jumlah halaman.` : '');
    };
    f.level_code.input.addEventListener('change', syncLevel);
    syncLevel();

    f.score_fluency = field({ label: 'Kelancaran', name: 'score_fluency', type: 'number', value: record?.score_fluency ?? '', hint: scoreHint });
    f.score_tajwid = field({ label: 'Tajwid', name: 'score_tajwid', type: 'number', value: record?.score_tajwid ?? '', hint: scoreHint });
    f.score_makhraj = field({ label: 'Makhraj', name: 'score_makhraj', type: 'number', value: record?.score_makhraj ?? '', hint: scoreHint });
    f.score_overall = field({ label: 'Nilai akhir', name: 'score_overall', type: 'number', value: record?.score_overall ?? '', hint: scoreHint });

    // Nilai akhir terhitung dari komponen, bisa ditimpa manual.
    {
      const parts = ['score_fluency', 'score_tajwid', 'score_makhraj'];
      let overallManual = record?.score_overall != null;
      f.score_overall.input.addEventListener('input', () => { overallManual = f.score_overall.input.value !== ''; });
      const syncOverall = () => {
        if (overallManual) return;
        const vals = parts.map((k) => num(f[k].input.value)).filter((v) => v !== null && !Number.isNaN(v));
        f.score_overall.input.value = vals.length ? String(Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10) : '';
      };
      for (const k of parts) f[k].input.addEventListener('input', syncOverall);
      const hintEl = f.score_overall.el.querySelector('.hint');
      if (hintEl) hintEl.textContent = `${scoreHint}. Terhitung otomatis dari rata-rata komponen; bisa ditimpa.`;
    }
    f.result = segmentedField({
      label: 'Hasil', name: 'result', options: RESULT, value: record?.result || 'lanjut',
      hint: 'Level naik bila seluruh halaman level itu sudah tercakup.',
    });
    f.notes = field({ label: 'Catatan', name: 'notes', maxlength: 500, value: record?.notes || '' });
    if (editing) f.reason = field({ label: 'Alasan koreksi', name: 'reason', required: true, maxlength: 255, hint: 'Wajib diisi; tercatat di audit.' });

    return submitBlock({ f, close, requestClose, markClean, editing, record, onDone });
  });
}

function submitBlock({ f, close, requestClose, markClean, editing, record, onDone }) {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, editing ? 'Simpan koreksi' : 'Simpan setoran');
  let saveNext = false;
  const nextBtn = editing ? null : h('button', { class: 'btn btn-secondary', type: 'button' }, 'Simpan & catat berikutnya');

  const form = h('form', { class: 'form' },
    ...Object.values(f).map((x) => x.el), err,
    h('div', { class: 'modal-actions sticky' },
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: requestClose }, 'Batal'), nextBtn, submit));
  if (nextBtn) nextBtn.addEventListener('click', () => { saveNext = true; form.requestSubmit(); });

  if (!editing) {
    f.group_id.input.addEventListener('change', async () => {
      const gid = f.group_id.input.value;
      if (!gid) return mount(f.student_id.input, h('option', { value: '' }, 'Pilih halaqah dulu…'));
      try {
        const { items } = await api('GET', `/students?status=active&page_size=100&group_id=${gid}`);
        mount(f.student_id.input, h('option', { value: '' }, 'Pilih santri…'),
          items.map((s) => h('option', { value: String(s.id) }, `${s.full_name} (${s.nis})`)));
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    err.textContent = '';
    const body = {
      date: f.date.input.value,
      level_code: f.level_code.input.value,
      page_start: num(f.page_start.input.value),
      page_end: num(f.page_end.input.value),
      score_fluency: num(f.score_fluency.input.value),
      score_tajwid: num(f.score_tajwid.input.value),
      score_makhraj: num(f.score_makhraj.input.value),
      score_overall: num(f.score_overall.input.value),
      result: f.result.input.value,
      notes: f.notes.input.value.trim() || null,
    };
    if (!editing) body.student_id = num(f.student_id.input.value);
    if (editing) body.reason = f.reason.input.value.trim();

    const keepOpen = saveNext && !editing;
    saveNext = false;
    if (nextBtn) nextBtn.disabled = true;
    withBusy(submit, async () => {
      try {
        if (editing) await api('PATCH', `/ummi/${record.id}`, body);
        else await api('POST', '/ummi', body);
        toast(editing ? 'Koreksi disimpan' : 'Setoran disimpan', 'success');
        onDone?.();
        if (keepOpen) {
          // Halaqah, tanggal, dan level dipertahankan untuk santri berikutnya.
          for (const [k, v] of Object.entries(f)) {
            if (['group_id', 'date', 'level_code'].includes(k)) continue;
            if (v.setValue) v.setValue('lanjut');
            else v.input.value = '';
            v.setError('');
          }
          markClean();
          f.student_id.input.focus();
        } else close();
      } catch (e) {
        err.textContent = e.message;
        if (e.details) applyFieldErrors(f, e.details);
      } finally { if (nextBtn) nextBtn.disabled = false; }
    });
  });

  return form;
}
