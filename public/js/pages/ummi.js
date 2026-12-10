// Mengaji (metode Ummi): daftar setoran bacaan Jilid 1..6 -> Al-Qur'an, terpisah dari hafalan.
// Koreksi/hapus wajib beralasan (tercatat di audit), sama seperti modul hafalan.
import { api } from '../api.js';
import { can } from '../store.js';
import { h, icon, mount, badge, latest, pager, skeletonRows, emptyState, errorState, promptReason, toast } from '../ui.js';
import { fmtDate } from '../format.js';
import { openUmmiForm } from './ummi-form.js';

const SCALE = (r, v) => (v == null ? '—' : `${v}${r.score_scale === '1-5' ? ' / 5' : ''}`);

function cells(r) {
  return [
    h('td', { 'data-label': 'Santri' }, h('div', { class: 'strong' }, r.student_name), h('div', { class: 'cell-sub' }, `NIS ${r.nis}`)),
    h('td', { 'data-label': 'Level' }, badge(r.level_label, 'badge-info')),
    h('td', { 'data-label': 'Halaman' }, r.page_start === r.page_end ? `hal. ${r.page_start}` : `hal. ${r.page_start}–${r.page_end}`,
      h('div', { class: 'cell-sub' }, `${r.page_count} halaman`)),
    h('td', { 'data-label': 'Nilai' }, SCALE(r, r.score_overall)),
    h('td', { 'data-label': 'Hasil' }, r.result === 'lanjut' ? badge('Lanjut', 'badge-ok') : badge('Ulang', 'badge-warn')),
    h('td', { 'data-label': 'Pengajar' }, r.teacher_name || '—'),
  ];
}

export async function render(view) {
  const canWrite = can('ummi:write');
  const q = { page: 1, level_code: '', group_id: '', from: '', to: '' };
  const guard = latest();
  const results = h('div', {});
  const levelSel = h('select', { class: 'input', 'aria-label': 'Filter level Ummi' }, h('option', { value: '' }, 'Semua level'));
  const groupSel = h('select', { class: 'input', 'aria-label': 'Filter halaqah' }, h('option', { value: '' }, 'Semua halaqah'));
  // Satu filter tanggal saja (sebelumnya dua input date berdampingan sehingga tampak ganda)
  const dateInput = h('input', { class: 'input', type: 'date', 'aria-label': 'Tanggal setoran', title: 'Tanggal setoran' });
  let levels = [];

  const addBtn = canWrite
    ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openUmmiForm({ levels, onDone: load }) }, icon('plus', 18), 'Catat setoran')
    : null;

  view.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Mengaji (Ummi)'),
        h('p', { class: 'muted' }, 'Setoran bacaan Ummi Jilid 1–6 hingga Al-Qur\'. Terpisah dari hafalan.')),
      addBtn),
    h('div', { class: 'toolbar' }, levelSel, groupSel, dateInput),
    results,
  );

  function query(extra = {}) {
    const qs = new URLSearchParams();
    if (q.level_code) qs.set('level_code', q.level_code);
    if (q.group_id) qs.set('group_id', q.group_id);
    if (q.from) qs.set('from', q.from);
    if (q.to) qs.set('to', q.to);
    for (const [k, v] of Object.entries(extra)) qs.set(k, v);
    return qs.toString();
  }

  async function loadLevels() {
    try {
      levels = (await api('GET', '/ummi/levels')).items;
      mount(levelSel,
        h('option', { value: '' }, 'Semua level'),
        levels.map((l) => h('option', { value: l.code }, l.label)));
    } catch { /* filter level tetap kosong; daftar tetap dimuat */ }
  }

  function table(data) {
    const rows = data.items.map((r) => h('tr', {}, cells(r),
      canWrite ? h('td', { class: 'cell-actions', 'data-label': 'Aksi' }, h('div', { class: 'row-actions' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openUmmiForm({ levels, record: r, onDone: load }) }, 'Ubah'),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => remove(r) }, 'Hapus'))) : null));
    return h('div', {},
      h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
        h('thead', {}, h('tr', {}, ['Santri', 'Level', 'Halaman', 'Nilai', 'Hasil', 'Pengajar', canWrite ? 'Aksi' : null]
          .filter(Boolean).map((t) => h('th', {}, t)))),
        h('tbody', {}, rows))),
      pager(data, 'setoran', (p) => { q.page = p; load(); }));
  }

  async function remove(r) {
    const reason = await promptReason({
      title: 'Hapus catatan?',
      message: `Catatan ${r.level_label} ${r.student_name} tanggal ${fmtDate(r.date)} akan dihapus dari daftar. Riwayat penghapusan tetap tercatat di audit.`,
      confirmText: 'Hapus catatan', danger: true,
    });
    if (!reason) return;
    try { await api('DELETE', `/ummi/${r.id}`, { reason }); toast('Catatan dihapus', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }

  async function load() {
    const n = guard.next();
    results.replaceChildren(skeletonRows(5));
    try {
      const data = await api('GET', `/ummi?${query({ page: q.page, page_size: 20 })}`);
      if (!guard.isCurrent(n)) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      const filtered = q.level_code || q.group_id || q.from || q.to;
      results.replaceChildren(data.items.length ? table(data)
        : emptyState('Belum ada setoran mengaji', filtered
          ? 'Tidak ada setoran yang cocok dengan filter Anda.'
          : (canWrite ? 'Catat setoran pertama: pilih santri, level Ummi, dan halaman.' : 'Belum ada setoran pada halaqah Anda.'), 'book'));
    } catch (e) {
      if (guard.isCurrent(n)) results.replaceChildren(errorState(e.message, load));
    }
  }

  levelSel.addEventListener('change', () => { q.level_code = levelSel.value; q.page = 1; load(); });
  groupSel.addEventListener('change', () => { q.group_id = groupSel.value; q.page = 1; load(); });
  // Satu tanggal: dipakai sebagai rentang from = to
  dateInput.addEventListener('change', () => {
    q.from = dateInput.value;
    q.to = dateInput.value;
    q.page = 1;
    load();
  });

  try {
    const groups = (await api('GET', '/groups?page_size=100')).items;
    mount(groupSel, h('option', { value: '' }, 'Semua halaqah'), groups.map((g) => h('option', { value: String(g.id) }, g.name)));
  } catch { /* filter halaqah kosong */ }

  await loadLevels();
  await load();
}
