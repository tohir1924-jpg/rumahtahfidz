// Dashboard Fase 2: kartu statistik dan distribusi kehadiran harian dari API (/api/dashboard).
// Grafik 7 hari, grafik hafalan bulanan, dan daftar "perlu perhatian" dibangun di Fase 6 bersama modul presensi/hafalan.
import { api } from '../api.js';
import { h, mount, skeletonCards, errorState, emptyState } from '../ui.js';
import { fmtDate, fmtNumber, STATUS_LABEL, todayJakarta } from '../format.js';

const ORDER = ['hadir', 'terlambat', 'izin', 'sakit', 'alpa'];

const stat = (label, value, sub) =>
  h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null);

function distribution(att) {
  const total = att.total_filled;
  const bar = h('div', { class: 'stackbar', role: 'img', 'aria-label': 'Distribusi status kehadiran' },
    total > 0 ? ORDER.filter((s) => att[s] > 0).map((s) => h('div', { class: `seg-${s}`, style: { width: `${(att[s] / total) * 100}%` }, title: `${STATUS_LABEL[s]}: ${att[s]}` })) : null);
  const legend = h('ul', { class: 'legend' }, ORDER.map((s) =>
    h('li', {}, h('span', { class: `dot seg-${s}` }), STATUS_LABEL[s], h('b', {}, fmtNumber(att[s])))));
  return h('div', {}, total > 0 ? bar : emptyState('Belum ada presensi', 'Belum ada presensi yang tercatat pada tanggal ini.'), total > 0 ? legend : null);
}

export async function render(view) {
  let date = todayJakarta();
  let groupId = '';

  const dateInput = h('input', { type: 'date', class: 'input', value: date, 'aria-label': 'Tanggal', max: '2100-12-31' });
  const groupSelect = h('select', { class: 'input', 'aria-label': 'Kelompok halaqah' });
  const body = h('div', {});

  const head = h('div', { class: 'page-head' },
    h('div', {}, h('h1', {}, 'Dashboard'), h('p', { class: 'muted', id: 'dash-sub' }, fmtDate(date))),
    h('div', { class: 'filters' }, dateInput, groupSelect));
  view.append(head, body);

  function fillGroups(groups) {
    mount(groupSelect,
      h('option', { value: '' }, 'Semua halaqah'),
      groups.map((g) => h('option', { value: String(g.id), selected: String(g.id) === groupId }, g.name)));
  }

  async function load() {
    body.replaceChildren(skeletonCards(8));
    try {
      const qs = new URLSearchParams({ date });
      if (groupId) qs.set('group_id', groupId);
      const d = await api('GET', `/dashboard?${qs}`);
      fillGroups(d.groups);
      head.querySelector('#dash-sub').textContent = `${fmtDate(d.date)}${d.scope === 'own' ? ' · halaqah Anda' : ''}`;
      const s = d.stats;
      const a = s.attendance;
      const cards = [
        stat('Santri aktif', fmtNumber(s.students_active)),
        s.teachers_active !== null ? stat('Ustaz/Ustazah', fmtNumber(s.teachers_active)) : null,
        stat('Kelompok halaqah', fmtNumber(s.groups)),
        stat('Hadir', fmtNumber(a.hadir + a.terlambat), a.terlambat ? `termasuk ${a.terlambat} terlambat` : null),
        stat('Izin', fmtNumber(a.izin)),
        stat('Sakit', fmtNumber(a.sakit)),
        stat('Alpa', fmtNumber(a.alpa)),
        stat('Belum diisi', fmtNumber(a.not_filled)),
        stat('Persentase kehadiran', a.present_percent === null ? '—' : `${String(a.present_percent).replace('.', ',')}%`, a.present_percent === null ? 'Belum ada data presensi' : null),
      ].filter(Boolean);

      body.replaceChildren(
        h('div', { class: 'stat-grid' }, cards),
        h('div', { class: 'two-col' },
          h('section', { class: 'card' }, h('div', { class: 'card-title' }, h('h2', {}, 'Distribusi kehadiran')), distribution(a)),
          h('section', { class: 'card' }, h('div', { class: 'card-title' }, h('h2', {}, 'Setoran hari ini')),
            h('div', { class: 'kv' },
              h('div', {}, h('span', {}, 'Ziyadah (hafalan baru)'), h('b', {}, fmtNumber(s.submissions.ziyadah))),
              h('div', {}, h('span', {}, 'Murajaah'), h('b', {}, fmtNumber(s.submissions.murajaah))),
              h('div', {}, h('span', {}, "Tasmi'"), h('b', {}, fmtNumber(s.submissions.tasmi)))))));
    } catch (err) {
      body.replaceChildren(errorState(err.message, load));
    }
  }

  dateInput.addEventListener('change', () => { if (dateInput.value) { date = dateInput.value; load(); } });
  groupSelect.addEventListener('change', () => { groupId = groupSelect.value; load(); });
  await load();
}
