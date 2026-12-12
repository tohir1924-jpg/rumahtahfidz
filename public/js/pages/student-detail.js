// Profil santri: biodata, wali, halaqah saat ini, riwayat penempatan, saudara. Aksi ubah/status/hapus hanya untuk admin.
import { api, apiDownload, ApiError } from '../api.js';
import { can } from '../store.js';
import { h, icon, mount, badge, confirmDialog, errorState, openModal, toast, withBusy, field, skeletonRows } from '../ui.js';
import { fmtDate, todayJakarta, STATUS_LABEL as ATT_LABEL } from '../format.js';
import { STATUS_BADGE, STATUS_LABEL, openStudentForm } from './student-form.js';
import { progressView, targetText, PERIOD_LABEL } from './targets.js';
import { identity } from '../identity.js';
import { normalizeWaNumber, buildWaReportMessage, waMeUrl } from '../wa-report.js';

// Pratinjau pesan WA yang bisa disunting sebelum membuka WhatsApp, agar
// pengirim memeriksa isi laporan anak ini sebelum terkirim ke wali.
async function openWaReport(student) {
  const [progress, attendance] = await Promise.all([
    can('memorization:read') ? api('GET', `/progress/students/${student.id}`).catch(() => null) : null,
    can('attendance:read') ? api('GET', `/attendance/students/${student.id}?limit=8`).catch(() => null) : null,
  ]);
  const message = buildWaReportMessage({ student, institutionName: identity.name, progress, attendance });
  openModal('Kirim laporan ke WA wali', ({ close }) => {
    const area = h('textarea', { class: 'input wa-message', rows: 14, maxlength: 4000, 'aria-label': 'Isi pesan WhatsApp' }, message);
    const open = h('a', {
      class: 'btn btn-primary', target: '_blank', rel: 'noopener noreferrer',
      href: waMeUrl(student.guardian_phone, message),
    }, 'Buka WhatsApp');
    area.addEventListener('input', () => { open.href = waMeUrl(student.guardian_phone, area.value); });
    open.addEventListener('click', () => close());
    return h('div', { class: 'form' },
      h('p', { class: 'muted' }, `Pesan akan dibuka di WhatsApp untuk nomor wali ${student.guardian_name || ''} (${student.guardian_phone}). Periksa dan sunting isinya bila perlu, lalu tekan kirim di WhatsApp.`),
      area,
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), open));
  }, { guardDirty: false });
}

const GENDER = { L: 'Laki-laki', P: 'Perempuan' };
function memorizationCard(studentId) {
  const host = h('div', {}, skeletonRows(2));
  api('GET', `/progress/students/${studentId}`).then((p) => {
    const m = p.memorized;
    const stat = (value, label) => h('div', { class: 's' }, h('b', {}, value), h('span', {}, label));
    mount(host,
      h('div', { class: 'mem-stats' },
        stat(String(m.ayat), 'ayat dihafal'), stat(`${String(m.percent_of_quran).replace('.', ',')}%`, "dari Al-Qur'an"),
        stat(String(m.juz).replace('.', ','), 'juz'), stat(String(m.surah_complete), 'surah tuntas')),
      p.last_ziyadah ? h('p', { class: 'muted' }, `Ziyadah terakhir: ${p.last_ziyadah.surah_name} ${p.last_ziyadah.ayah_start}–${p.last_ziyadah.ayah_end} (${fmtDate(p.last_ziyadah.record_date)})`) : h('p', { class: 'muted' }, 'Belum ada catatan ziyadah.'),
      p.targets.length ? h('div', { class: 'target-list' }, p.targets.map((t) => h('div', { class: 'target-item' }, h('div', { class: 'strong' }, `Target ${PERIOD_LABEL[t.period_type].toLowerCase()}: ${targetText(t)}`), progressView(t.progress)))) : null,
      h('p', { class: 'muted' }, `30 hari terakhir: ${p.last_30_days.ziyadah} ziyadah · ${p.last_30_days.murajaah} murajaah · ${p.last_30_days.tasmi} tasmi'`));
  }).catch((e) => mount(host, h('p', { class: 'muted' }, e.message)));
  return h('section', { class: 'card portal-section', id: 'detail-hafalan' }, h('div', { class: 'card-title' }, h('h2', {}, 'Hafalan')), host);
}

function attendanceCard(studentId) {
  const host = h('div', {}, skeletonRows(2));
  api('GET', `/attendance/students/${studentId}?limit=8`).then(({ summary, items }) => {
    if (!summary.total) return mount(host, h('p', { class: 'muted' }, 'Belum ada absensi tercatat.'));
    mount(host,
      h('p', {}, h('b', {}, `${summary.present_percent}%`), h('span', { class: 'muted' }, ` hadir dari ${summary.total} sesi`)),
      h('p', { class: 'muted' }, ['hadir', 'terlambat', 'izin', 'sakit', 'alpa'].map((k) => `${ATT_LABEL[k]} ${summary[k]}`).join(' · ')),
      h('ul', { class: 'att-hist' }, items.map((r) => h('li', {}, h('span', {}, fmtDate(r.session_date)), h('span', {}, `${ATT_LABEL[r.status]}${r.note ? ` · ${r.note}` : ''}`)))));
  }).catch((e) => mount(host, h('p', { class: 'muted' }, e.message)));
  return h('section', { class: 'card portal-section', id: 'detail-kehadiran' }, h('div', { class: 'card-title' }, h('h2', {}, 'Kehadiran')), host);
}

const kv = (label, value) => h('div', {}, h('span', { class: 'muted' }, label), h('b', {}, value || '—'));

function phoneNode(phone) {
  if (!phone) return '—';
  return h('a', { class: 'link', href: `tel:${phone.replace(/[^\d+]/g, '')}` }, phone);
}

function openStatusDialog(student, onDone) {
  openModal('Ubah status santri', ({ close }) => {
    const status = field({ label: 'Status', name: 'status', options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })), value: student.status });
    const err = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Simpan status');
    const note = h('p', { class: 'muted' }, 'Santri nonaktif atau lulus otomatis keluar dari halaqah. Riwayat absensi dan hafalan tetap tersimpan, dan status dapat dikembalikan kapan saja.');
    const form = h('form', { class: 'form', novalidate: true }, status.el, note, err,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (status.input.value === student.status) return close();
      await withBusy(submit, async () => {
        try {
          await api('PATCH', `/students/${student.id}`, { status: status.input.value });
          toast('Status santri diperbarui', 'success');
          close();
          onDone();
        } catch (e2) { err.textContent = e2.message; }
      });
    });
    return form;
  });
}

export async function renderDetail(view, { param, navigate }) {
  const holder = h('div', {}, skeletonRows(4));
  view.append(holder);
  const canWrite = can('students:write');

  async function load() {
    holder.replaceChildren(skeletonRows(4));
    let s;
    try { s = await api('GET', `/students/${param}`); } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        holder.replaceChildren(errorState('Santri tidak ditemukan atau Anda tidak memiliki akses.', () => navigate('/students')));
      } else holder.replaceChildren(errorState(e.message, load));
      return;
    }

    async function edit() {
      let groups = [];
      try { groups = (await api('GET', '/groups?page_size=100')).items; } catch (e) { return toast(e.message, 'error'); }
      openStudentForm({ student: s, groups, onDone: load });
    }
    async function remove() {
      const ok = await confirmDialog({
        title: 'Hapus santri?',
        message: `${s.full_name} akan dihapus dari daftar dan dikeluarkan dari halaqah. Data riwayat tetap tersimpan di sistem. Jika hanya berhenti belajar, gunakan "Ubah status" agar mudah dikembalikan.`,
        confirmText: 'Hapus santri', danger: true,
      });
      if (!ok) return;
      try { await api('DELETE', `/students/${s.id}`); toast('Santri dihapus', 'success'); navigate('/students'); } catch (e) { toast(e.message, 'error'); }
    }

    holder.replaceChildren(
      h('a', { class: 'back-link', href: '#/students' }, icon('chevronLeft', 16), 'Daftar santri'),
      h('div', { class: 'page-head' },
        h('div', {},
          h('div', { class: 'title-row' }, h('h1', {}, s.full_name), badge(STATUS_LABEL[s.status], STATUS_BADGE[s.status])),
          h('p', { class: 'muted' }, `NIS ${s.nis}`)),
        (canWrite || can('reports:export') || can('memorization:read') || can('attendance:read')) ? h('div', { class: 'page-actions' },
          (can('memorization:read') || can('attendance:read')) ? (() => {
            const valid = !!normalizeWaNumber(s.guardian_phone);
            const reason = s.guardian_phone ? 'Nomor HP wali tidak valid untuk WhatsApp; perbaiki di data santri.' : 'Nomor HP wali belum diisi; lengkapi di data santri untuk mengirim laporan via WA.';
            return h('span', { class: 'action-with-reason' },
              h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-action': 'wa-wali', disabled: !valid, title: valid ? '' : reason, onclick: async (e) => { try { await withBusy(e.currentTarget, () => openWaReport(s)); } catch (err) { toast(err.message, 'error'); } } }, 'Kirim ke WA Wali'),
              valid ? null : h('span', { class: 'export-reason' }, reason));
          })() : null,
          can('reports:export') ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-action': 'rapor', onclick: async (e) => { try { await withBusy(e.currentTarget, () => apiDownload(`/reports/students/${s.id}?format=pdf&from=${todayJakarta().slice(0, 7)}-01`, 'rapor.pdf')); } catch (err) { toast(err.message, 'error'); } } }, icon('download', 16), 'Unduh rapor') : null,
          canWrite ? [

          h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: edit }, 'Ubah'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openStatusDialog(s, load) }, 'Ubah status'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: remove }, 'Hapus')] : null) : null),
      h('nav', { class: 'section-nav', 'aria-label': 'Lompat ke bagian' },
        [['Biodata', 'detail-biodata'], ['Wali', 'detail-wali'], ['Halaqah', 'detail-halaqah'],
         ...(can('memorization:read') ? [['Hafalan', 'detail-hafalan']] : []),
         ...(can('attendance:read') ? [['Kehadiran', 'detail-kehadiran']] : []),
         ['Riwayat', 'detail-riwayat']]
          .map(([label, id]) => h('button', { class: 'chip', type: 'button', onclick: () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, label))),
      h('div', { class: 'detail-grid' },
        h('section', { class: 'card portal-section', id: 'detail-biodata' }, h('div', { class: 'card-title' }, h('h2', {}, 'Biodata')),
          h('div', { class: 'kv' },
            kv('Jenis kelamin', GENDER[s.gender]),
            kv('Tempat lahir', s.birth_place),
            kv('Tanggal lahir', s.birth_date ? fmtDate(s.birth_date) : null),
            kv('Alamat', s.address),
            kv('Mulai belajar', s.start_date ? fmtDate(s.start_date) : null),
            kv('Catatan khusus', s.notes))),
        h('section', { class: 'card portal-section', id: 'detail-wali' }, h('div', { class: 'card-title' }, h('h2', {}, 'Orang tua/wali')),
          h('div', { class: 'kv' },
            kv('Nama', s.guardian_name),
            kv('Hubungan', s.guardian_relationship),
            h('div', {}, h('span', { class: 'muted' }, 'Nomor HP'), h('b', {}, phoneNode(s.guardian_phone))),
            ...(s.siblings.length ? [h('div', {}, h('span', { class: 'muted' }, 'Saudara'),
              h('b', {}, s.siblings.map((x, i) => [i ? ', ' : '', h('a', { class: 'link', href: `#/students/${x.id}` }, x.full_name)])))] : []))),
        h('section', { class: 'card portal-section', id: 'detail-halaqah' }, h('div', { class: 'card-title' }, h('h2', {}, 'Halaqah saat ini')),
          s.group_id
            ? h('div', { class: 'kv' },
              h('div', {}, h('span', { class: 'muted' }, 'Kelompok'), h('b', {}, h('a', { class: 'link', href: `#/groups/${s.group_id}` }, s.group_name))),
              kv('Ustaz/Ustazah', s.teacher_name),
              kv('Sejak', fmtDate(s.group_since)))
            : h('p', { class: 'muted' }, 'Belum ditempatkan di halaqah.')),
        can('memorization:read') ? memorizationCard(s.id) : null,
        can('attendance:read') ? attendanceCard(s.id) : null,
        h('section', { class: 'card portal-section', id: 'detail-riwayat' }, h('div', { class: 'card-title' }, h('h2', {}, 'Riwayat penempatan')),
          s.assignment_history.length
            ? h('div', { class: 'kv' }, s.assignment_history.map((a) => h('div', {},
              h('span', {}, a.group_name || 'Halaqah dihapus'),
              h('span', { class: 'muted' }, `${fmtDate(a.start_date)} – ${a.end_date ? fmtDate(a.end_date) : 'sekarang'}`))))
            : h('p', { class: 'muted' }, 'Belum ada riwayat penempatan.'))));
  }
  await load();
}
