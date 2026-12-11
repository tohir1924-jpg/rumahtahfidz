// Formulir catat/koreksi hafalan (ziyadah, murajaah, tasmi'). Validasi final ada di server; di sini hanya petunjuk dan pemetaan pesan galat.
import { api, ApiError } from '../api.js';
import { h, mount, field, segmentedField, applyFieldErrors, withBusy, openModal, toast } from '../ui.js';
import { getQuran, surahOptions } from '../quran.js';
import { todayJakarta } from '../format.js';

export const KIND_LABEL = { ziyadah: 'Ziyadah', murajaah: 'Murajaah', tasmi: "Tasmi'" };
const RESULT = [{ value: 'lanjut', label: 'Lanjut (diterima)' }, { value: 'ulang', label: 'Ulang (belum lancar)' }];
const EVAL = [{ value: 'lancar', label: 'Lancar' }, { value: 'cukup', label: 'Cukup' }, { value: 'perlu_diulang', label: 'Perlu diulang' }];
const STATUS = [{ value: 'lulus', label: 'Lulus' }, { value: 'mengulang', label: 'Mengulang' }];
const SCOPE = [{ value: 'juz', label: 'Per juz' }, { value: 'surah', label: 'Per surah' }, { value: 'range', label: 'Rentang ayat' }];
const num = (v) => (v === '' || v == null ? null : Number(v));

export async function openRecordForm({ kind, record, onDone }) {
  let quran; let groups = [];
  try {
    quran = await getQuran();
    if (!record) groups = (await api('GET', '/groups?page_size=100')).items.filter((g) => g.is_active);
  } catch (e) { return toast(e.message, 'error'); }
  if (!record && !groups.length) return toast('Belum ada halaqah aktif.', 'error');
  const scale = record?.score_scale || quran.grading_scale;
  const [lo, hi] = scale === '1-5' ? [1, 5] : [0, 100];
  const scoreHint = `Skala ${lo}–${hi}`;
  const editing = !!record;

  openModal(`${editing ? 'Koreksi' : 'Catat'} ${KIND_LABEL[kind]}`, ({ close, requestClose, markClean }) => {
    const f = {};
    const scoreField = (name, label) => field({ label: `${label} (opsional)`, name, type: 'number', value: record?.[name] ?? '', hint: scoreHint });
    if (!editing) {
      f.group_id = field({ label: 'Halaqah', name: 'group_id', options: [{ value: '', label: 'Pilih halaqah…' }, ...groups.map((g) => ({ value: String(g.id), label: g.name }))] });
      f.student_id = field({ label: 'Santri', name: 'student_id', required: true, options: [{ value: '', label: 'Pilih halaqah dulu…' }] });
    }
    f.date = field({ label: 'Tanggal', name: 'date', type: 'date', required: true, value: record?.date || todayJakarta() });
    f.date.input.max = todayJakarta();
    if (kind === 'tasmi') {
      f.scope_type = field({ label: 'Cakupan ujian', name: 'scope_type', required: true, options: SCOPE, value: record?.scope_type || 'juz' });
      f.juz_number = field({ label: 'Juz', name: 'juz_number', type: 'number', value: record?.juz_number ?? '', hint: '1–30' });
    }
    f.surah_id = field({ label: 'Surah', name: 'surah_id', required: kind !== 'tasmi', options: surahOptions(quran, kind === 'tasmi' ? 'Pilih surah…' : 'Pilih surah…'), value: record?.surah_id ? String(record.surah_id) : '' });
    f.ayah_start = field({ label: 'Ayat awal', name: 'ayah_start', type: 'number', required: kind !== 'tasmi', value: record?.ayah_start ?? '' });
    f.ayah_end = field({ label: 'Ayat akhir', name: 'ayah_end', type: 'number', required: kind !== 'tasmi', value: record?.ayah_end ?? '' });
    const ayatHint = h('div', { class: 'hint' });
    const syncSurah = () => {
      const s = quran.surahs.find((x) => String(x.id) === f.surah_id.input.value);
      ayatHint.textContent = s ? `${s.name_latin} memiliki ${s.ayat_count} ayat.` : '';
      for (const k of ['ayah_start', 'ayah_end']) { f[k].input.min = '1'; if (s) f[k].input.max = String(s.ayat_count); }
    };
    f.surah_id.input.addEventListener('change', syncSurah);
    if (kind === 'ziyadah') {
      f.score_fluency = scoreField('score_fluency', 'Kelancaran'); f.score_tajwid = scoreField('score_tajwid', 'Tajwid');
      f.score_makhraj = scoreField('score_makhraj', 'Makhraj'); f.score_overall = scoreField('score_overall', 'Nilai akhir');
      f.result = segmentedField({ label: 'Hasil', name: 'result', options: RESULT, value: record?.result || 'lanjut', hint: 'Hanya "Lanjut" yang dihitung sebagai hafalan baru pada capaian.' });
    } else if (kind === 'murajaah') {
      f.quality_score = scoreField('quality_score', 'Nilai kualitas');
      f.evaluation = segmentedField({ label: 'Evaluasi', name: 'evaluation', options: EVAL, value: record?.evaluation || 'cukup' });
      f.mistake_notes = field({ label: 'Catatan kesalahan', name: 'mistake_notes', maxlength: 500, value: record?.mistake_notes || '' });
    } else {
      f.error_count = field({ label: 'Jumlah kesalahan (opsional)', name: 'error_count', type: 'number', value: record?.error_count ?? '' });
      f.score = scoreField('score', 'Nilai');
      f.status = segmentedField({ label: 'Status', name: 'status', required: true, options: STATUS, value: record?.status || 'lulus' });
    }
    if (kind === 'ziyadah') {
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
    f.notes = field({ label: 'Catatan (opsional)', name: 'notes', maxlength: 500, value: record?.notes || '' });
    if (editing) f.reason = field({ label: 'Alasan koreksi', name: 'reason', required: true, maxlength: 255, placeholder: 'mis. Salah input nilai', hint: 'Dicatat di log audit.' });

    // Cakupan tasmi' menentukan field yang tampil
    const syncScope = () => {
      if (kind !== 'tasmi') return;
      const sc = f.scope_type.input.value;
      f.juz_number.el.hidden = sc !== 'juz';
      f.surah_id.el.hidden = sc === 'juz';
      f.ayah_start.el.hidden = sc !== 'range'; f.ayah_end.el.hidden = sc !== 'range';
      ayatHint.hidden = sc !== 'range';
    };
    if (kind === 'tasmi') f.scope_type.input.addEventListener('change', syncScope);

    // Santri mengikuti halaqah yang dipilih (server membatasi sesuai hak akses)
    async function loadStudents() {
      const gid = f.group_id.input.value;
      const sel = f.student_id.input;
      if (!gid) return mount(sel, h('option', { value: '' }, 'Pilih halaqah dulu…'));
      mount(sel, h('option', { value: '' }, 'Memuat…'));
      try {
        const { items } = await api('GET', `/students?group_id=${gid}&status=active&page_size=100`);
        mount(sel, h('option', { value: '' }, items.length ? 'Pilih santri…' : 'Halaqah belum memiliki santri'), items.map((s) => h('option', { value: String(s.id) }, `${s.full_name} (${s.nis})`)));
      } catch (e) { mount(sel, h('option', { value: '' }, 'Gagal memuat santri')); toast(e.message, 'error'); }
    }
    if (!editing) {
      f.group_id.input.addEventListener('change', loadStudents);
      if (groups.length === 1) { f.group_id.input.value = String(groups[0].id); loadStudents(); }
    }

    const formError = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, editing ? 'Simpan koreksi' : 'Simpan');
    let saveNext = false;
    const nextBtn = editing ? null : h('button', { class: 'btn btn-secondary', type: 'button' }, 'Simpan & catat berikutnya');
    const ordered = Object.entries(f).flatMap(([k, v]) => (k === 'ayah_end' ? [v.el, ayatHint] : [v.el]));
    const form = h('form', { class: 'form', novalidate: true },
      editing ? h('p', {}, h('b', {}, record.student_name), h('span', { class: 'muted' }, ` · NIS ${record.nis}`)) : null,
      ordered, formError,
      h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: requestClose }, 'Batal'), nextBtn, submit));
    if (nextBtn) nextBtn.addEventListener('click', () => { saveNext = true; form.requestSubmit(); });
    syncSurah(); syncScope();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = '';
      for (const v of Object.values(f)) v.setError('');
      const val = (k) => f[k].input.value;
      const body = { date: val('date'), notes: val('notes') };
      if (kind === 'tasmi') {
        Object.assign(body, { scope_type: val('scope_type'), juz_number: num(val('juz_number')), surah_id: num(val('surah_id')), ayah_start: num(val('ayah_start')), ayah_end: num(val('ayah_end')), error_count: num(val('error_count')), score: num(val('score')), status: val('status') });
      } else {
        Object.assign(body, { surah_id: num(val('surah_id')), ayah_start: num(val('ayah_start')), ayah_end: num(val('ayah_end')) });
        if (kind === 'ziyadah') Object.assign(body, { score_fluency: num(val('score_fluency')), score_tajwid: num(val('score_tajwid')), score_makhraj: num(val('score_makhraj')), score_overall: num(val('score_overall')), result: val('result') });
        else Object.assign(body, { quality_score: num(val('quality_score')), evaluation: val('evaluation'), mistake_notes: val('mistake_notes') });
      }
      if (editing) body.reason = val('reason'); else body.student_id = num(val('student_id'));
      const keepOpen = saveNext && !editing;
      saveNext = false;
      if (nextBtn) nextBtn.disabled = true;
      await withBusy(submit, async () => {
        try {
          if (editing) await api('PATCH', `/memorization/${kind}/${record.id}`, body); else await api('POST', `/memorization/${kind}`, body);
          toast(editing ? 'Koreksi disimpan' : `${KIND_LABEL[kind]} tersimpan`, 'success');
          onDone();
          if (keepOpen) {
            // Catat berikutnya: halaqah & tanggal dipertahankan, isian santri dikosongkan.
            for (const [k, v] of Object.entries(f)) {
              if (['group_id', 'date', 'scope_type'].includes(k)) continue;
              if (v.setValue) v.setValue(k === 'result' ? 'lanjut' : k === 'evaluation' ? 'cukup' : 'lulus');
              else v.input.value = '';
              v.setError('');
            }
            syncSurah(); markClean();
            f.student_id.input.focus();
          } else close();
        } catch (err) {
          const matched = err instanceof ApiError && applyFieldErrors(f, err.details);
          if (!matched) formError.textContent = err.message;
        } finally { if (nextBtn) nextBtn.disabled = false; }
      });
    });
    return form;
  });
}
