// Hafalan: daftar dan pencatatan ziyadah, murajaah, dan tasmi'. Koreksi/hapus wajib beralasan (tercatat di audit).
import { api } from '../api.js';
import { can } from '../store.js';
import { h, icon, mount, badge, latest, pager, skeletonRows, emptyState, errorState, promptReason, toast } from '../ui.js';
import { fmtDate } from '../format.js';
import { openRecordForm, KIND_LABEL } from './memorization-form.js';

const KINDS = ['ziyadah', 'murajaah', 'tasmi'];
const RANGE = (r) => `${r.surah_name} ${r.ayah_start}–${r.ayah_end}`;
const SCALE = (r, v) => (v == null ? '—' : `${v}${r.score_scale === '1-5' ? ' / 5' : ''}`);

const COLUMNS = {
  ziyadah: [['Tanggal'], ['Santri'], ['Hafalan'], ['Nilai akhir'], ['Hasil']],
  murajaah: [['Tanggal'], ['Santri'], ['Murajaah'], ['Nilai'], ['Evaluasi']],
  tasmi: [['Tanggal'], ['Santri'], ['Cakupan'], ['Nilai'], ['Status']],
};
const EVAL_BADGE = { lancar: ['Lancar', 'badge-ok'], cukup: ['Cukup', 'badge-info'], perlu_diulang: ['Perlu diulang', 'badge-warn'] };

function cells(kind, r) {
  const who = h('td', { 'data-label': 'Santri' }, h('div', { class: 'strong' }, r.student_name), h('div', { class: 'cell-sub' }, `NIS ${r.nis}`));
  if (kind === 'ziyadah') {
    return [who, h('td', { 'data-label': 'Hafalan' }, RANGE(r), h('div', { class: 'cell-sub' }, `${r.ayah_count} ayat`)),
      h('td', { 'data-label': 'Nilai akhir' }, SCALE(r, r.score_overall)),
      h('td', { 'data-label': 'Hasil' }, r.result === 'lanjut' ? badge('Lanjut', 'badge-ok') : badge('Ulang', 'badge-warn'))];
  }
  if (kind === 'murajaah') {
    const [t, c] = EVAL_BADGE[r.evaluation];
    return [who, h('td', { 'data-label': 'Murajaah' }, RANGE(r), h('div', { class: 'cell-sub' }, `${r.ayah_count} ayat${r.mistake_notes ? ` · ${r.mistake_notes}` : ''}`)),
      h('td', { 'data-label': 'Nilai' }, SCALE(r, r.quality_score)), h('td', { 'data-label': 'Evaluasi' }, badge(t, c))];
  }
  const scope = r.scope_type === 'juz' ? `Juz ${r.juz_number}` : r.scope_type === 'surah' ? r.surah_name : RANGE(r);
  return [who, h('td', { 'data-label': 'Cakupan' }, scope, r.error_count != null ? h('div', { class: 'cell-sub' }, `${r.error_count} kesalahan`) : null),
    h('td', { 'data-label': 'Nilai' }, SCALE(r, r.score)), h('td', { 'data-label': 'Status' }, r.status === 'lulus' ? badge('Lulus', 'badge-ok') : badge('Mengulang', 'badge-warn'))];
}

export async function render(view) {
  const canWrite = can('memorization:write');
  const q = { kind: 'ziyadah', page: 1, group_id: '', from: '', to: '' };
  const guard = latest();
  const tabs = h('div', { class: 'chips tabs-row', role: 'group', 'aria-label': 'Jenis hafalan' });
  const results = h('div', {});
  const groupSel = h('select', { class: 'input', 'aria-label': 'Filter halaqah' }, h('option', { value: '' }, 'Semua halaqah'));
  // Satu filter tanggal saja (sebelumnya dua input date berdampingan sehingga tampak ganda)
  const dateInput = h('input', { class: 'input', type: 'date', 'aria-label': 'Tanggal setoran', title: 'Tanggal setoran' });
  const addBtn = canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openRecordForm({ kind: q.kind, onDone: load }) }, icon('plus', 18), 'Catat hafalan') : null;

  view.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Hafalan'), h('p', { class: 'muted' }, 'Ziyadah (hafalan baru), murajaah (pengulangan), dan tasmi\' (ujian).')), addBtn),
    tabs, h('div', { class: 'toolbar' }, groupSel, dateInput), results);

  const drawTabs = () => mount(tabs, KINDS.map((k) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(q.kind === k), onclick: () => { q.kind = k; q.page = 1; drawTabs(); load(); } }, KIND_LABEL[k])));

  async function remove(r) {
    const reason = await promptReason({ title: 'Hapus catatan?', message: `Catatan ${KIND_LABEL[q.kind]} ${r.student_name} tanggal ${fmtDate(r.date)} akan dihapus dari daftar dan capaian. Riwayat penghapusan tetap tercatat di audit.`, confirmText: 'Hapus catatan', danger: true });
    if (!reason) return;
    try { await api('DELETE', `/memorization/${q.kind}/${r.id}`, { reason }); toast('Catatan dihapus', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }

  async function load() {
    const n = guard.next();
    mount(results, skeletonRows(5));
    try {
      const qs = new URLSearchParams({ page: q.page, page_size: 15 });
      if (q.group_id) qs.set('group_id', q.group_id);
      if (q.from) qs.set('from', q.from);
      if (q.to) qs.set('to', q.to);
      const data = await api('GET', `/memorization/${q.kind}?${qs}`);
      if (!guard.isCurrent(n)) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      if (!data.items.length) {
        return mount(results, emptyState(`Belum ada catatan ${KIND_LABEL[q.kind]}`, q.group_id || q.from || q.to ? 'Tidak ada yang cocok dengan filter Anda.' : (canWrite ? 'Klik "Catat hafalan" untuk menambahkan.' : 'Belum ada catatan.'), 'star'));
      }
      mount(results,
        h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
          h('thead', {}, h('tr', {}, [...COLUMNS[q.kind].map(([t]) => h('th', {}, t)), canWrite ? h('th', {}, 'Aksi') : null])),
          h('tbody', {}, data.items.map((r) => h('tr', { 'data-id': String(r.id) },
            h('td', { class: 'cell-main' }, fmtDate(r.date), h('div', { class: 'cell-sub' }, r.teacher_name)),
            ...cells(q.kind, r),
            canWrite ? h('td', { class: 'cell-actions', 'data-label': 'Aksi' }, h('div', { class: 'row-actions' },
              h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openRecordForm({ kind: q.kind, record: r, onDone: load }) }, 'Koreksi'),
              h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => remove(r) }, 'Hapus'))) : null))))),
        pager(data, 'catatan', (p) => { q.page = p; load(); }));
    } catch (e) { if (guard.isCurrent(n)) mount(results, errorState(e.message, load)); }
  }

  groupSel.addEventListener('change', () => { q.group_id = groupSel.value; q.page = 1; load(); });
  dateInput.addEventListener('change', () => { q.from = dateInput.value; q.to = dateInput.value; q.page = 1; load(); });
  drawTabs();
  try {
    const groups = (await api('GET', '/groups?page_size=100')).items;
    mount(groupSel, h('option', { value: '' }, 'Semua halaqah'), groups.map((g) => h('option', { value: String(g.id) }, g.name)));
  } catch { /* filter halaqah kosong; daftar tetap dimuat */ }
  await load();
}
