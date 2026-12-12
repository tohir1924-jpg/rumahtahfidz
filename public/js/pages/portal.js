// Portal wali (guardian): HANYA BACA. Ringkasan semua anak, lalu rincian per anak
// (jadwal, absensi, hafalan, mengaji) dari /api/portal/*. Gerbang modul mengikuti izin portal:*:read.
import { api } from '../api.js';
import { can } from '../store.js';
import { h, mount, badge, skeletonRows, emptyState, errorState, latest } from '../ui.js';
import { fmtDate, fmtNumber, todayJakarta, STATUS_LABEL } from '../format.js';
import { targetText, PERIOD_LABEL } from './targets.js';

const DAYS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Ahad'];
const STATUS_KIND = { hadir: 'badge-ok', terlambat: 'badge-info', izin: 'badge-info', sakit: 'badge-warn', alpa: 'badge-off' };
const pct = (n) => (n === null || n === undefined ? '—' : `${String(n).replace('.', ',')}%`);
const statusBadge = (s) => badge(STATUS_LABEL[s] || s, STATUS_KIND[s] || '');

const stat = (label, value, sub) =>
  h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null);

const table = (heads, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
  h('thead', {}, h('tr', {}, heads.map((t) => h('th', {}, t)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { 'data-label': heads[i] }, c)))))));

function schedulesCard(list) {
  return h('section', { class: 'card portal-section', id: 'portal-jadwal' },
    h('div', { class: 'card-title' }, h('h3', {}, 'Jadwal halaqah')),
    list.length
      ? h('div', { class: 'kv' }, list.map((s) => h('div', {},
          h('span', {}, `${DAYS[s.day_of_week]} · ${s.start_time}–${s.end_time}`),
          h('b', {}, s.subject || s.teacher_name || '—'))))
      : emptyState('Belum ada jadwal', 'Jadwal halaqah belum ditetapkan.'));
}

function attendanceCard(d) {
  const s = d.summary;
  return h('section', { class: 'card portal-section', id: 'portal-absensi' },
    h('div', { class: 'card-title' }, h('h3', {}, 'Absensi')),
    h('div', { class: 'stat-grid' },
      stat('Hadir', fmtNumber(s.hadir), s.terlambat ? `${s.terlambat} terlambat` : null),
      stat('Izin', fmtNumber(s.izin)),
      stat('Sakit', fmtNumber(s.sakit)),
      stat('Alpa', fmtNumber(s.alpa)),
      stat('Persentase kehadiran', pct(s.present_percent))),
    d.items.length
      ? table(['Tanggal', 'Status', 'Halaqah', 'Catatan'], d.items.slice(0, 12).map((r) => [fmtDate(r.session_date), statusBadge(r.status), r.group_name, r.note || '—']))
      : emptyState('Belum ada absensi', 'Belum ada catatan absensi untuk anak Anda.'));
}

function memorizationCard(m) {
  const mem = m.memorized;
  return h('section', { class: 'card portal-section', id: 'portal-hafalan' },
    h('div', { class: 'card-title' }, h('h3', {}, 'Hafalan')),
    h('div', { class: 'stat-grid' },
      stat('Total hafalan', `${fmtNumber(mem.ayat)} ayat`, `${pct(mem.percent_of_quran)} Al-Qur'an`),
      stat('Juz', fmtNumber(mem.juz)),
      stat('Surah tuntas', fmtNumber(mem.surah_complete))),
    m.last_ziyadah
      ? h('p', { class: 'muted mt' }, `Setoran terakhir: ${m.last_ziyadah.surah_name} ${m.last_ziyadah.ayah_start}–${m.last_ziyadah.ayah_end} (${fmtDate(m.last_ziyadah.record_date)})`)
      : null,
    m.per_surah.length
      ? table(['Surah', 'Dihafal', 'Keterangan'], m.per_surah.map((x) => [x.name, `${x.covered} dari ${x.ayat_count}`, x.complete ? badge('Tuntas', 'badge-ok') : 'Sebagian']))
      : emptyState('Belum ada hafalan', 'Belum ada catatan setoran hafalan.'));
}

function ummiCard(u) {
  const cur = u.progress?.current;
  return h('section', { class: 'card portal-section', id: 'portal-mengaji' },
    h('div', { class: 'card-title' }, h('h3', {}, 'Mengaji (Ummi)')),
    cur
      ? h('div', { class: 'stat-grid' }, stat('Level saat ini', cur.label), stat('Progres level', pct(cur.percent)))
      : emptyState('Belum ada setoran', 'Belum ada catatan mengaji.'),
    u.records.length
      ? table(['Tanggal', 'Level', 'Halaman', 'Hasil'], u.records.slice(0, 12).map((r) => [
          fmtDate(r.record_date),
          badge(r.level_label, 'badge-info'),
          `${r.page_start}–${r.page_end}`,
          r.result === 'lanjut' ? badge('Lanjut', 'badge-ok') : badge('Ulang', 'badge-warn')]))
      : null);
}

// Ringkasan "hari ini" dari data yang sudah dimuat: kehadiran hari ini, setoran
// terakhir (hafalan/mengaji), target aktif berikutnya, dan catatan terakhir.
function todayCard({ att, mem, ummi }) {
  const today = todayJakarta();
  const todayAtt = att?.items.find((r) => r.session_date === today);
  const lastMem = mem?.last_ziyadah
    ? { date: mem.last_ziyadah.record_date, text: `${mem.last_ziyadah.surah_name} ${mem.last_ziyadah.ayah_start}–${mem.last_ziyadah.ayah_end}` } : null;
  const lastUmmi = ummi?.records[0]
    ? { date: ummi.records[0].record_date, text: `${ummi.records[0].level_label} hlm. ${ummi.records[0].page_start}–${ummi.records[0].page_end}` } : null;
  const lastSetoran = [lastMem, lastUmmi].filter(Boolean).sort((a, b) => b.date.localeCompare(a.date))[0];
  const target = mem?.targets.find((t) => t.progress.status === 'berjalan' && !t.progress.met)
    || mem?.targets.find((t) => t.progress.status === 'berjalan');
  const lastDates = [att?.items[0]?.session_date, lastMem?.date, lastUmmi?.date].filter(Boolean).sort();
  const lastUpdated = lastDates[lastDates.length - 1];
  return h('section', { class: 'card' },
    h('div', { class: 'card-title' }, h('h3', {}, `Hari ini · ${fmtDate(today)}`),
      lastUpdated ? h('span', { class: 'muted' }, `Catatan terakhir ${fmtDate(lastUpdated)}`) : null),
    h('div', { class: 'today-grid' },
      stat('Kehadiran hari ini', todayAtt ? (STATUS_LABEL[todayAtt.status] || todayAtt.status) : 'Belum tercatat',
        todayAtt?.group_name || 'Absensi hari ini belum diisi ustaz/ustazah'),
      stat('Setoran terakhir', lastSetoran ? lastSetoran.text : '—', lastSetoran ? fmtDate(lastSetoran.date) : 'Belum ada setoran'),
      stat('Target berikutnya', target ? targetText(target) : '—',
        target ? `Target ${PERIOD_LABEL[target.period_type].toLowerCase()} · capaian ${pct(target.progress.percent)}` : 'Belum ada target aktif'),
      stat('Level mengaji', ummi?.progress?.current ? ummi.progress.current.label : '—',
        ummi?.progress?.current ? `Progres ${pct(ummi.progress.current.percent)}` : 'Belum ada setoran mengaji')));
}

// Penjelasan privasi untuk wali. DRAF: perlu ditinjau yayasan sebelum
// dianggap kebijakan resmi; isinya hanya menjelaskan perilaku aplikasi.
function privacyCard() {
  return h('section', { class: 'card portal-section', id: 'portal-privasi' },
    h('div', { class: 'card-title' }, h('h3', {}, 'Privasi data anak Anda')),
    h('p', { class: 'muted' }, 'Draf penjelasan — menunggu peninjauan yayasan.'),
    h('ul', { class: 'privacy-list' },
      h('li', {}, 'Portal ini hanya menampilkan data anak yang ditautkan ke akun Anda: jadwal halaqah, absensi, hafalan, dan mengaji. Wali lain tidak dapat melihat data anak Anda.'),
      h('li', {}, 'Data dicatat oleh ustaz/ustazah dan administrator yayasan untuk keperluan pembelajaran dan laporan perkembangan.'),
      h('li', {}, 'Laporan yang dikirim ke WhatsApp wali hanya berisi ringkasan perkembangan anak Anda dan dikirim setelah diperiksa pengirimnya.'),
      h('li', {}, 'Berkas ekspor (Excel/PDF) berisi data santri; mohon simpan dan bagikan dengan hati-hati, hanya kepada pihak yang berkepentingan.'),
      h('li', {}, 'Bila ada data yang keliru atau Anda ingin menanyakan penggunaan data anak Anda, hubungi administrator yayasan.')));
}

async function loadDetail(id) {
  const childData = await api('GET', `/portal/children/${id}`);
  const att = can('portal:attendance:read') ? await api('GET', `/portal/children/${id}/attendance`) : null;
  const mem = can('portal:memorization:read') ? await api('GET', `/portal/children/${id}/memorization`) : null;
  const ummi = can('portal:ummi:read') ? await api('GET', `/portal/children/${id}/ummi`) : null;
  const sections = [
    ['Jadwal', 'portal-jadwal', schedulesCard(childData.schedules)],
    att ? ['Absensi', 'portal-absensi', attendanceCard(att)] : null,
    mem ? ['Hafalan', 'portal-hafalan', memorizationCard(mem)] : null,
    ummi ? ['Mengaji', 'portal-mengaji', ummiCard(ummi)] : null,
    ['Privasi', 'portal-privasi', privacyCard()],
  ].filter(Boolean);
  const nav = h('nav', { class: 'section-nav', 'aria-label': 'Lompat ke bagian' },
    sections.map(([label, id]) => h('button', {
      class: 'chip', type: 'button',
      onclick: () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    }, label)));
  return h('div', { class: 'stack mt' }, todayCard({ att, mem, ummi }), nav, sections.map(([, , node]) => node));
}

function summaryCard(c) {
  return h('section', { class: 'card' },
    h('div', { class: 'title-row' }, h('h2', {}, c.full_name), badge(`NIS ${c.nis}`, 'badge-info')),
    h('p', { class: 'muted' }, [c.group_name ? `Halaqah ${c.group_name}` : 'Belum masuk halaqah', c.teacher_name || null].filter(Boolean).join(' · ')),
    h('div', { class: 'stat-grid' },
      stat('Kehadiran', pct(c.attendance.present_percent), c.attendance.total ? `${c.attendance.present} dari ${c.attendance.total} sesi` : 'Belum ada absensi'),
      stat('Hafalan', `${fmtNumber(c.memorized.ayat)} ayat`, `${fmtNumber(c.memorized.juz)} juz · ${c.memorized.surah_complete} surah tuntas`),
      stat('Mengaji', c.ummi ? c.ummi.level_label : '—', c.ummi ? pct(c.ummi.percent) : 'Belum ada setoran')));
}

export async function render(view) {
  const guard = latest();
  let children = [];
  let currentId = null;
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Pilih anak' });
  const body = h('div', {});
  view.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Portal Wali'), h('p', { class: 'muted' }, 'Absensi dan perkembangan hafalan anak Anda.')),),
    chips, body);

  function drawChips() {
    if (children.length < 2) { chips.replaceChildren(); return; }
    mount(chips, children.map((c) => {
      const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(c.id === currentId) }, c.full_name);
      b.addEventListener('click', () => { currentId = c.id; drawChips(); showChild(c); });
      return b;
    }));
  }

  async function showChild(c) {
    const token = guard.next();
    mount(body, skeletonRows(4));
    try {
      const detail = await loadDetail(c.id);
      if (!guard.isCurrent(token)) return;
      mount(body, summaryCard(c), detail);
    } catch (err) {
      if (guard.isCurrent(token)) mount(body, errorState(err.message, () => showChild(c)));
    }
  }

  async function loadDashboard() {
    const token = guard.next();
    mount(body, skeletonRows(4));
    try {
      const d = await api('GET', '/portal/dashboard');
      if (!guard.isCurrent(token)) return;
      children = d.children;
      if (!children.length) {
        chips.replaceChildren();
        mount(body, emptyState('Belum ada data anak', 'Akun Anda belum ditautkan ke data santri mana pun. Hubungi administrator yayasan.', 'users'));
        return;
      }
      currentId = children[0].id;
      drawChips();
      await showChild(children[0]);
    } catch (err) {
      if (guard.isCurrent(token)) mount(body, errorState(err.message, loadDashboard));
    }
  }

  await loadDashboard();
}
