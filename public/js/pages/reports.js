// Laporan: kehadiran, hafalan, rapor santri. Angka dihitung server; ekspor Excel/PDF lewat endpoint yang tercatat di audit.
import { api, apiDownload } from '../api.js';
import { can } from '../store.js';
import { h, icon, mount, badge, latest, skeletonRows, emptyState, errorState, toast, withBusy } from '../ui.js';
import { fmtDate, todayJakarta } from '../format.js';
import { barChart } from '../chart.js';

const dec = (v) => (v == null ? '-' : String(v).replace('.', ','));
const pct = (v) => (v == null ? '-' : `${dec(v)}%`);
const TABS = [['attendance', 'Kehadiran'], ['memorization', 'Hafalan'], ['student', 'Rapor santri']];

const addDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function presets(today) {
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const lm = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); lm.setUTCMonth(lm.getUTCMonth() - 1);
  const lmFrom = lm.toISOString().slice(0, 10); const lmTo = addDays(`${today.slice(0, 7)}-01`, -1);
  return [['Minggu ini', monday, today], ['Bulan ini', `${today.slice(0, 7)}-01`, today], ['Bulan lalu', lmFrom, lmTo], ['30 hari', addDays(today, -29), today]];
}

export async function render(view) {
  const today = todayJakarta();
  const canExport = can('reports:export');
  const q = { tab: 'attendance', group_id: '', student_id: '', from: `${today.slice(0, 7)}-01`, to: today };
  const guard = latest();
  const results = h('div', {});
  const groupSel = h('select', { class: 'input', 'aria-label': 'Halaqah' }, h('option', { value: '' }, 'Semua halaqah'));
  const studentSel = h('select', { class: 'input', 'aria-label': 'Santri' }, h('option', { value: '' }, 'Pilih santri…'));
  const fromIn = h('input', { class: 'input', type: 'date', value: q.from, max: today, 'aria-label': 'Dari tanggal' });
  const toIn = h('input', { class: 'input', type: 'date', value: q.to, max: today, 'aria-label': 'Sampai tanggal' });
  const tabsRow = h('div', { class: 'tabs-row', role: 'tablist' });
  const presetRow = h('div', { class: 'tabs-row' }, presets(today).map(([l, f, t]) => h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-preset': l, onclick: () => { q.from = f; q.to = t; fromIn.value = f; toIn.value = t; load(); } }, l)));
  const exportBtns = h('div', { class: 'page-actions' });

  function qs(extra = {}) {
    const p = new URLSearchParams({ from: q.from, to: q.to, ...extra });
    if (q.tab !== 'student' && q.group_id) p.set('group_id', q.group_id);
    return p;
  }
  const path = (fmt) => (q.tab === 'student' ? `/reports/students/${q.student_id}` : `/reports/${q.tab}`) + `?${qs(fmt ? { format: fmt } : {})}`;

  function drawTabs() {
    mount(tabsRow, TABS.map(([k, l]) => h('button', { class: `btn ${q.tab === k ? 'btn-primary' : 'btn-secondary'} btn-sm`, type: 'button', role: 'tab', 'aria-selected': String(q.tab === k), 'data-tab': k,
      onclick: () => { q.tab = k; drawTabs(); const w = document.getElementById('student-filter'); if (w) w.hidden = k !== 'student'; load(); } }, l)));
  }
  const slug = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function exportName(fmt) {
    const period = `${q.from}_sd_${q.to}`;
    if (q.tab === 'student') {
      const label = studentSel.selectedOptions[0]?.textContent || '';
      const name = slug(label.replace(/\s*\([^)]*\)\s*$/, '')) || q.student_id;
      return `rapor-${name}-${period}.${fmt}`;
    }
    return `laporan-${q.tab === 'attendance' ? 'kehadiran' : 'hafalan'}-${period}.${fmt}`;
  }
  function drawExport(enabled, reason = '') {
    const dl = (fmt) => async (e) => { try { await withBusy(e.currentTarget, () => apiDownload(path(fmt), exportName(fmt))); toast('Berkas diunduh', 'success'); } catch (err) { toast(err.message, 'error'); } };
    mount(exportBtns,
      h('div', { class: 'page-actions' },
        canExport && q.tab !== 'student' ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: !enabled, title: enabled ? '' : reason, 'data-export': 'xlsx', onclick: dl('xlsx') }, icon('download', 16), 'Excel') : null,
        canExport ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: !enabled, title: enabled ? '' : reason, 'data-export': 'pdf', onclick: dl('pdf') }, icon('download', 16), 'PDF') : null,
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: !enabled, title: enabled ? '' : reason, onclick: () => window.print() }, 'Cetak')),
      !enabled && reason ? h('p', { class: 'export-reason', role: 'status' }, reason) : null,
      !canExport ? h('p', { class: 'export-reason' }, 'Ekspor Excel/PDF memerlukan izin ekspor laporan; hubungi administrator bila diperlukan.') : null);
  }

  const stat = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'cell-sub' }, sub) : null);
  const table = (heads, rows, totals) => h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
    h('thead', {}, h('tr', {}, heads.map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { 'data-label': heads[i], class: i === 1 ? 'cell-main' : '' }, c)))),
      totals ? h('tr', { class: 'row-total' }, totals.map((c, i) => h('td', { 'data-label': heads[i] }, h('b', {}, c)))) : null)));

  function showAttendance(d) {
    const warn = d.rows.filter((r) => r.needs_attention).length;
    mount(results,
      h('div', { class: 'stat-grid' }, stat('Santri', String(d.rows.length)), stat('Sesi', String(d.sessions)), stat('Kehadiran rata-rata', pct(d.totals.present_percent)), stat('Perlu perhatian', String(warn), `di bawah ${d.alert_pct}%`)),
      d.series.length ? h('section', { class: 'card' }, h('div', { class: 'card-title' }, h('h2', {}, 'Kehadiran per tanggal')),
        h('div', { class: 'chart-wrap' }, barChart(d.series.map((s) => ({ label: s.date.slice(8), value: s.present_percent, alert: d.alert_pct, title: `${fmtDate(s.date)}: ${pct(s.present_percent)} (${s.present} dari ${s.total})` })), { label: `Grafik persentase kehadiran per tanggal, rata-rata ${pct(d.totals.present_percent)}` }))) : null,
      d.rows.length ? table(['NIS', 'Santri', 'Halaqah', 'Hadir', 'Terlambat', 'Izin', 'Sakit', 'Alpa', '% Hadir', 'Status'],
        d.rows.map((r) => [r.nis, r.full_name, r.group_name, r.hadir, r.terlambat, r.izin, r.sakit, r.alpa, pct(r.present_percent), r.needs_attention ? badge('Perlu perhatian', 'badge-warn') : '']),
        ['', 'Total', '', d.totals.hadir, d.totals.terlambat, d.totals.izin, d.totals.sakit, d.totals.alpa, pct(d.totals.present_percent), ''])
        : emptyState('Tidak ada santri', 'Tidak ada santri aktif pada filter ini.', 'users'));
  }

  function showMemorization(d) {
    mount(results,
      h('div', { class: 'stat-grid' }, stat('Santri', String(d.rows.length)), stat('Ayat baru', String(d.totals.new_ayat), 'pertama kali dihafal'), stat('Setoran ziyadah', String(d.totals.ziyadah)), stat("Tasmi' lulus", `${d.totals.tasmi_lulus}/${d.totals.tasmi}`)),
      d.rows.length ? table(['NIS', 'Santri', 'Halaqah', 'Ayat baru', 'Juz baru', 'Total ayat', 'Total juz', 'Ziyadah', 'Murajaah', "Tasmi'"],
        d.rows.map((r) => [r.nis, r.full_name, r.group_name, r.new_ayat, dec(r.new_juz), r.total_ayat, dec(r.total_juz), r.ziyadah, r.murajaah, `${r.tasmi_lulus}/${r.tasmi}`]),
        ['', 'Total', '', d.totals.new_ayat, '', d.totals.total_ayat, '', d.totals.ziyadah, d.totals.murajaah, `${d.totals.tasmi_lulus}/${d.totals.tasmi}`])
        : emptyState('Tidak ada santri', 'Tidak ada santri aktif pada filter ini.', 'users'),
      h('p', { class: 'muted small' }, 'Ayat baru dihitung sekali (saat pertama kali dihafal); mengulang ayat yang sama tidak menambah capaian.'));
  }

  function showStudent(d) {
    const a = d.attendance.summary; const m = d.memorization;
    mount(results,
      h('section', { class: 'card print-area' }, h('div', { class: 'card-title' }, h('h2', {}, d.student.full_name), badge(`NIS ${d.student.nis}`, 'badge-info')),
        h('p', { class: 'muted' }, [d.student.group_name, d.student.teacher_name].filter(Boolean).join(' · ')),
        h('ul', { class: 'plain-list' }, d.summary.map((s) => h('li', {}, s)))),
      h('div', { class: 'stat-grid' }, stat('Kehadiran', pct(a.present_percent), `${a.hadir + a.terlambat} dari ${a.total} pertemuan`), stat('Hafalan baru', `${m.period.ayat} ayat`, `${dec(m.period.juz)} juz`),
        stat('Total hafalan', `${m.total.ayat} ayat`, `${dec(m.total.juz)} juz · ${pct(m.percent_of_quran)}`), stat("Tasmi'", `${d.tasmi.filter((t) => t.status === 'lulus').length}/${d.tasmi.length}`, 'lulus')),
      d.attendance.absences.length ? h('section', { class: 'card' }, h('div', { class: 'card-title' }, h('h2', {}, 'Pertemuan tidak hadir penuh')),
        table(['Tanggal', 'Status', 'Keterangan'], d.attendance.absences.map((x) => [fmtDate(x.session_date), x.status, x.note || '']))) : null,
      m.per_surah.length ? h('section', { class: 'card' }, h('div', { class: 'card-title' }, h('h2', {}, 'Surah yang dihafal')),
        table(['Surah', 'Ayat dihafal', 'Keterangan'], m.per_surah.map((x) => [x.name, `${x.covered} dari ${x.ayat_count}`, x.complete ? badge('Tuntas', 'badge-ok') : 'Sebagian']))) : null);
  }

  async function load() {
    q.from = fromIn.value; q.to = toIn.value; q.group_id = groupSel.value; q.student_id = studentSel.value;
    const n = guard.next();
    drawExport(false, q.tab === 'student' && !q.student_id ? 'Pilih santri dulu untuk mengaktifkan ekspor dan cetak.' : 'Menyiapkan laporan…');
    if (q.tab === 'student' && !q.student_id) { mount(results, emptyState('Pilih santri', 'Pilih halaqah lalu santri untuk menampilkan rapor perkembangannya.', 'user')); return; }
    mount(results, skeletonRows(4));
    try {
      const d = await api('GET', path());
      if (!guard.isCurrent(n)) return;
      ({ attendance: showAttendance, memorization: showMemorization, student: showStudent })[q.tab](d);
      drawExport(true);
    } catch (e) { if (guard.isCurrent(n)) { drawExport(false, 'Laporan gagal dimuat; perbaiki filter lalu coba lagi sebelum mengekspor.'); mount(results, errorState(Object.values(e.details || {}).join(' ') || e.message, load)); } }
  }

  async function loadStudents() {
    const sel = studentSel; q.student_id = '';
    try {
      const gid = groupSel.value;
      const { items } = await api('GET', `/students?status=active&page_size=100${gid ? `&group_id=${gid}` : ''}`);
      mount(sel, h('option', { value: '' }, items.length ? 'Pilih santri…' : 'Tidak ada santri'), items.map((s) => h('option', { value: String(s.id) }, `${s.full_name} (${s.nis})`)));
    } catch (e) { toast(e.message, 'error'); }
  }

  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  view.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Laporan'), h('p', { class: 'muted' }, 'Ringkasan kehadiran dan hafalan. Unduh sebagai Excel atau PDF, atau cetak.')), exportBtns),
    tabsRow, h('div', { class: 'toolbar' },
      h('label', { class: 'filter-field' }, 'Halaqah', groupSel),
      h('label', { class: 'filter-field', id: 'student-filter' }, 'Santri', studentSel),
      h('label', { class: 'filter-field' }, 'Dari tanggal', fromIn),
      h('label', { class: 'filter-field' }, 'Sampai tanggal', toIn)), presetRow, results);
  document.getElementById('student-filter').hidden = true;
  drawTabs(); drawExport(false, 'Menyiapkan laporan…');
  for (const x of [fromIn, toIn, studentSel]) x.addEventListener('change', load);
  groupSel.addEventListener('change', async () => { if (q.tab === 'student') await loadStudents(); load(); });
  studentSel.addEventListener('focus', () => { if (studentSel.options.length <= 1) loadStudents(); }, { once: true });
  try {
    const groups = (await api('GET', '/groups?page_size=100')).items;
    mount(groupSel, h('option', { value: '' }, 'Semua halaqah'), groups.map((g) => h('option', { value: String(g.id) }, g.name)));
  } catch { /* filter kosong */ }
  await loadStudents();
  if (params.get('student') && /^\d+$/.test(params.get('student'))) { q.tab = 'student'; drawTabs(); document.getElementById('student-filter').hidden = false; studentSel.value = params.get('student'); }
  await load();
}
