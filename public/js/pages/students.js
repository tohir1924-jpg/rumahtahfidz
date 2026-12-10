// Daftar santri: cari, filter status/halaqah, paginasi, tambah/ubah, impor & ekspor CSV. Rute '#/students/:id' membuka profil.
import { api, apiDownload } from '../api.js';
import { can } from '../store.js';
import { h, icon, badge, debounce, latest, pager, skeletonRows, emptyState, errorState, toast, withBusy } from '../ui.js';
import { STATUS_BADGE, STATUS_LABEL, groupOptions, openStudentForm } from './student-form.js';
import { openImport } from './student-import.js';
import { renderDetail } from './student-detail.js';

const PAGE_SIZE = 15;

export async function render(view, ctx) {
  if (ctx.param) return renderDetail(view, ctx);

  const canWrite = can('students:write');
  const canExport = can('students:export');
  const q = { page: 1, search: '', status: '', group_id: '' };
  let groups = [];
  const results = h('div', {});
  const guard = latest();

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Cari nama, NIS, atau wali', 'aria-label': 'Cari santri', maxlength: 50 });
  const statusSel = h('select', { class: 'input', 'aria-label': 'Filter status' },
    h('option', { value: '' }, 'Semua status'), Object.entries(STATUS_LABEL).map(([v, l]) => h('option', { value: v }, l)));
  const groupSel = h('select', { class: 'input', 'aria-label': 'Filter halaqah' }, h('option', { value: '' }, 'Semua halaqah'));

  const exportBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, icon('download', 16), 'Ekspor CSV');
  exportBtn.addEventListener('click', () => withBusy(exportBtn, async () => {
    try { await apiDownload(`/students/export?${query()}`, 'santri.csv'); } catch (e) { toast(e.message, 'error'); }
  }));

  view.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Santri'), h('p', { class: 'muted' }, canWrite ? 'Kelola data santri.' : 'Santri di halaqah Anda.')),
      h('div', { class: 'page-actions' },
        canExport ? exportBtn : null,
        canWrite ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openImport({ onDone: load }) }, icon('upload', 16), 'Impor CSV') : null,
        canWrite ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => openStudentForm({ groups, onDone: refreshAll }) }, icon('plus', 16), 'Tambah santri') : null)),
    h('div', { class: 'toolbar' }, search, statusSel, groupSel),
    results);

  function query(extra = {}) {
    const qs = new URLSearchParams();
    if (q.search) qs.set('search', q.search);
    if (q.status) qs.set('status', q.status);
    if (q.group_id) qs.set('group_id', q.group_id);
    for (const [k, v] of Object.entries(extra)) qs.set(k, v);
    return qs.toString();
  }

  async function loadGroups() {
    try {
      groups = (await api('GET', '/groups?page_size=100')).items;
      const keep = q.group_id;
      groupSel.replaceChildren(
        h('option', { value: '' }, 'Semua halaqah'),
        ...(canWrite ? [h('option', { value: 'none' }, 'Tanpa halaqah')] : []),
        ...groups.map((g) => h('option', { value: String(g.id) }, g.name)));
      groupSel.value = keep;
    } catch { /* filter halaqah tetap kosong; daftar santri tetap dapat dimuat */ }
  }

  function table(data) {
    const rows = data.items.map((s) => h('tr', {},
      h('td', { class: 'cell-main' }, h('a', { class: 'link', href: `#/students/${s.id}` }, s.full_name), h('div', { class: 'cell-sub' }, `NIS ${s.nis}`)),
      h('td', { 'data-label': 'Halaqah' }, s.group_name ? h('div', {}, s.group_name, h('div', { class: 'cell-sub' }, s.teacher_name)) : h('span', { class: 'cell-sub' }, '—')),
      h('td', { 'data-label': 'Wali' }, h('div', {}, s.guardian_name, s.guardian_phone ? h('div', { class: 'cell-sub' }, s.guardian_phone) : null)),
      h('td', { 'data-label': 'Status' }, badge(STATUS_LABEL[s.status], STATUS_BADGE[s.status])),
      h('td', { class: 'cell-actions' }, h('div', { class: 'row-actions' },
        h('a', { class: 'btn btn-secondary btn-sm', href: `#/students/${s.id}` }, 'Profil'),
        canWrite ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openStudentForm({ student: s, groups, onDone: refreshAll }) }, 'Ubah') : null))));
    return h('div', {},
      h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
        h('thead', {}, h('tr', {}, ['Santri', 'Halaqah', 'Wali', 'Status', 'Aksi'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows))),
      pager(data, 'santri', (p) => { q.page = p; load(); }));
  }

  async function load() {
    const n = guard.next();
    results.replaceChildren(skeletonRows(5));
    try {
      const data = await api('GET', `/students?${query({ page: q.page, page_size: PAGE_SIZE })}`);
      if (!guard.isCurrent(n)) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      const filtered = q.search || q.status || q.group_id;
      results.replaceChildren(data.items.length ? table(data)
        : emptyState('Tidak ada santri', filtered ? 'Tidak ada santri yang cocok dengan pencarian atau filter Anda.' : (canWrite ? 'Belum ada santri. Tambahkan santri pertama atau impor dari CSV.' : 'Belum ada santri di halaqah Anda.'), 'users'));
    } catch (e) {
      if (guard.isCurrent(n)) results.replaceChildren(errorState(e.message, load));
    }
  }
  async function refreshAll() { await loadGroups(); await load(); }

  search.addEventListener('input', debounce(() => { q.search = search.value.trim(); q.page = 1; load(); }));
  statusSel.addEventListener('change', () => { q.status = statusSel.value; q.page = 1; load(); });
  groupSel.addEventListener('change', () => { q.group_id = groupSel.value; q.page = 1; load(); });
  await loadGroups();
  await load();
}
