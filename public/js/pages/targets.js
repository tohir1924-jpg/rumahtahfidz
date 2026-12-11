// Target hafalan dan capaian. Capaian dihitung server dari ziyadah berhasil tanpa hitung ganda (ayat unik per tanggal pertama dihafal).
import { api, ApiError } from '../api.js';
import { can } from '../store.js';
import { h, icon, mount, badge, latest, pager, skeletonRows, emptyState, errorState, field, applyFieldErrors, withBusy, openModal, confirmDialog, toast } from '../ui.js';
import { fmtDate, fmtNumber, todayJakarta } from '../format.js';

export const PERIOD_LABEL = { harian: 'Harian', mingguan: 'Mingguan', bulanan: 'Bulanan', total: 'Total' };
const DIM_LABEL = { ayat: 'ayat', surah: 'surah', juz: 'juz' };
const STATUS_BADGE = { berjalan: null, belum_mulai: ['Belum mulai', 'badge-off'], berakhir: ['Berakhir', 'badge-info'] };
const num = (v) => (v === '' || v == null ? null : Number(v));

export function targetText(t) {
  return [t.target_ayah != null ? `${fmtNumber(t.target_ayah)} ayat` : null, t.target_surah != null ? `${t.target_surah} surah` : null, t.target_juz != null ? `${String(t.target_juz).replace('.', ',')} juz` : null].filter(Boolean).join(' · ');
}

// Batang capaian per dimensi (dipakai juga di profil santri)
export function progressView(p) {
  return h('div', { class: 'target-dims' }, p.dimensions.map((d) => h('div', { class: 'prog-line' },
    h('div', { class: 'meta' }, h('span', {}, `${String(d.done).replace('.', ',')} / ${String(d.target).replace('.', ',')} ${DIM_LABEL[d.key]}`), h('b', {}, `${String(d.percent).replace('.', ',')}%`)),
    h('div', { class: `progress${d.done >= d.target ? ' done' : ''}`, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(d.percent), 'aria-label': `Capaian ${DIM_LABEL[d.key]}` },
      h('span', { style: { width: `${d.percent}%` } })))));
}

async function openTargetForm({ target, onDone }) {
  let groups = [];
  if (!target) { try { groups = (await api('GET', '/groups?page_size=100')).items.filter((g) => g.is_active); } catch (e) { return toast(e.message, 'error'); } }
  openModal(target ? 'Ubah target' : 'Tambah target', ({ close }) => {
    const f = {};
    if (!target) {
      f.group_id = field({ label: 'Halaqah', name: 'group_id', options: [{ value: '', label: 'Pilih halaqah…' }, ...groups.map((g) => ({ value: String(g.id), label: g.name }))] });
      f.student_id = field({ label: 'Santri', name: 'student_id', required: true, options: [{ value: '', label: 'Pilih halaqah dulu…' }] });
    }
    f.period_type = field({ label: 'Periode', name: 'period_type', required: true, disabled: !!target, value: target?.period_type || 'mingguan',
      options: Object.entries(PERIOD_LABEL).map(([value, label]) => ({ value, label })), hint: 'Total = target hafalan keseluruhan sampai hari ini.' });
    f.target_ayah = field({ label: 'Target ayat', name: 'target_ayah', type: 'number', value: target?.target_ayah ?? '', hint: 'Isi minimal salah satu: ayat, surah, atau juz.' });
    f.target_surah = field({ label: 'Target surah (tuntas)', name: 'target_surah', type: 'number', value: target?.target_surah ?? '' });
    f.target_juz = field({ label: 'Target juz', name: 'target_juz', type: 'number', value: target?.target_juz ?? '', hint: 'Boleh desimal, mis. 0,5.' });
    f.target_juz.input.step = 'any';
    f.valid_from = field({ label: 'Berlaku mulai', name: 'valid_from', type: 'date', required: true, value: target?.valid_from || todayJakarta() });
    f.valid_until = field({ label: 'Berlaku sampai (opsional)', name: 'valid_until', type: 'date', value: target?.valid_until || '' });
    f.notes = field({ label: 'Catatan (opsional)', name: 'notes', maxlength: 500, value: target?.notes || '' });
    const formError = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, target ? 'Simpan perubahan' : 'Simpan target');
    const form = h('form', { class: 'form', novalidate: true }, target ? h('p', {}, h('b', {}, target.student_name)) : null, Object.values(f).map((x) => x.el), formError,
      h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));
    if (!target) {
      async function loadStudents() {
        const gid = f.group_id.input.value; const sel = f.student_id.input;
        if (!gid) return mount(sel, h('option', { value: '' }, 'Pilih halaqah dulu…'));
        try {
          const { items } = await api('GET', `/students?group_id=${gid}&status=active&page_size=100`);
          mount(sel, h('option', { value: '' }, items.length ? 'Pilih santri…' : 'Halaqah belum memiliki santri'), items.map((s) => h('option', { value: String(s.id) }, `${s.full_name} (${s.nis})`)));
        } catch (e) { toast(e.message, 'error'); }
      }
      f.group_id.input.addEventListener('change', loadStudents);
      if (groups.length === 1) { f.group_id.input.value = String(groups[0].id); loadStudents(); }
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = ''; for (const v of Object.values(f)) v.setError('');
      const v = (k) => f[k].input.value;
      const body = { target_ayah: num(v('target_ayah')), target_surah: num(v('target_surah')), target_juz: num(v('target_juz')), valid_from: v('valid_from'), valid_until: v('valid_until'), notes: v('notes') };
      if (!target) Object.assign(body, { student_id: num(v('student_id')), period_type: v('period_type') });
      await withBusy(submit, async () => {
        try {
          if (target) await api('PATCH', `/targets/${target.id}`, body); else await api('POST', '/targets', body);
          toast(target ? 'Target disimpan' : 'Target ditambahkan', 'success'); close(); onDone();
        } catch (err) {
          if (!(err instanceof ApiError) || !applyFieldErrors(f, err.details)) formError.textContent = err.message;
        }
      });
    });
    return form;
  });
}

export async function render(view) {
  const canWrite = can('targets:write');
  const q = { page: 1, group_id: '', period_type: '', active: true };
  const guard = latest();
  const results = h('div', {});
  const groupSel = h('select', { class: 'input', 'aria-label': 'Filter halaqah' }, h('option', { value: '' }, 'Semua halaqah'));
  const periodSel = h('select', { class: 'input', 'aria-label': 'Filter periode' }, h('option', { value: '' }, 'Semua periode'), Object.entries(PERIOD_LABEL).map(([k, l]) => h('option', { value: k }, l)));
  const activeChk = h('input', { type: 'checkbox', checked: true });
  view.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Target'), h('p', { class: 'muted' }, 'Target hafalan dan capaiannya. Pengulangan ayat yang sama tidak dihitung dua kali.')),
      canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openTargetForm({ onDone: load }) }, icon('plus', 18), 'Tambah target') : null),
    h('div', { class: 'toolbar' }, groupSel, periodSel, h('label', { class: 'check' }, activeChk, 'Hanya yang berlaku')), results);

  async function remove(t) {
    if (!(await confirmDialog({ title: 'Hapus target?', message: `Target ${PERIOD_LABEL[t.period_type].toLowerCase()} ${t.student_name} (${targetText(t)}) akan dihapus. Catatan hafalan tidak terpengaruh.`, confirmText: 'Hapus target', danger: true }))) return;
    try { await api('DELETE', `/targets/${t.id}`); toast('Target dihapus', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }

  async function load() {
    const n = guard.next();
    mount(results, skeletonRows(4));
    try {
      const qs = new URLSearchParams({ page: q.page, page_size: 15 });
      if (q.group_id) qs.set('group_id', q.group_id);
      if (q.period_type) qs.set('period_type', q.period_type);
      if (q.active) qs.set('active', '1');
      const data = await api('GET', `/targets?${qs}`);
      if (!guard.isCurrent(n)) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      if (!data.items.length) return mount(results, emptyState('Belum ada target', canWrite ? 'Klik "Tambah target" untuk menetapkan target hafalan santri.' : 'Belum ada target untuk santri Anda.', 'target'));
      mount(results,
        h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
          h('thead', {}, h('tr', {}, ['Santri', 'Target', 'Berlaku', 'Capaian', canWrite ? '' : null].filter((x) => x !== null).map((t) => h('th', {}, t)))),
          h('tbody', {}, data.items.map((t) => {
            const st = STATUS_BADGE[t.progress.status];
            return h('tr', { 'data-id': String(t.id) },
              h('td', { class: 'cell-main' }, h('div', { class: 'strong' }, t.student_name), h('div', { class: 'cell-sub' }, [t.group_name, `NIS ${t.nis}`].filter(Boolean).join(' · '))),
              h('td', { 'data-label': 'Target' }, h('div', {}, badge(PERIOD_LABEL[t.period_type], 'badge-info')), h('div', { class: 'cell-sub' }, targetText(t))),
              h('td', { 'data-label': 'Berlaku' }, `${fmtDate(t.valid_from)} – ${t.valid_until ? fmtDate(t.valid_until) : 'seterusnya'}`, st ? h('div', {}, badge(st[0], st[1])) : null),
              h('td', { 'data-label': 'Capaian' }, t.progress.status === 'belum_mulai' ? h('span', { class: 'muted' }, 'Belum dimulai') : progressView(t.progress),
                t.progress.met ? h('div', {}, badge('Tercapai', 'badge-ok')) : null),
              canWrite ? h('td', { class: 'cell-actions' }, h('div', { class: 'row-actions' },
                h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openTargetForm({ target: t, onDone: load }) }, 'Ubah'),
                h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => remove(t) }, 'Hapus'))) : null);
          })))),
        pager(data, 'target', (p) => { q.page = p; load(); }));
    } catch (e) { if (guard.isCurrent(n)) mount(results, errorState(e.message, load)); }
  }

  groupSel.addEventListener('change', () => { q.group_id = groupSel.value; q.page = 1; load(); });
  periodSel.addEventListener('change', () => { q.period_type = periodSel.value; q.page = 1; load(); });
  activeChk.addEventListener('change', () => { q.active = activeChk.checked; q.page = 1; load(); });
  try {
    const groups = (await api('GET', '/groups?page_size=100')).items;
    mount(groupSel, h('option', { value: '' }, 'Semua halaqah'), groups.map((g) => h('option', { value: String(g.id) }, g.name)));
  } catch { /* filter kosong */ }
  await load();
}
