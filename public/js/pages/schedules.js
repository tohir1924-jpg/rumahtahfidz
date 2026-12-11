// Jadwal pembelajaran: tampilan mingguan dikelompokkan per hari, chip hari (termasuk "Hari ini"), filter halaqah/pengajar.
// Admin mengelola jadwal; ustaz melihat jadwal halaqahnya serta sesi yang ia ampu sebagai pengganti.
import { api, ApiError } from '../api.js';
import { can } from '../store.js';
import { h, icon, badge, latest, skeletonRows, emptyState, errorState, field, applyFieldErrors, withBusy, openModal, confirmDialog, toast } from '../ui.js';
import { fmtDate, todayJakarta } from '../format.js';

const DAYS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Ahad'];

// Hari ISO (1=Senin..7=Ahad) untuk tanggal kalender Jakarta
export const isoDay = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7;

async function openScheduleForm({ schedule, onDone }) {
  let groups; let teachers;
  try {
    [groups, teachers] = await Promise.all([api('GET', '/groups?page_size=100'), api('GET', '/teachers/options')]);
  } catch (e) { return toast(e.message, 'error'); }
  const activeGroups = groups.items.filter((g) => g.is_active);
  if (!activeGroups.length) return toast('Belum ada halaqah aktif. Buat halaqah terlebih dahulu.', 'error');

  openModal(schedule ? 'Ubah jadwal' : 'Tambah jadwal', ({ close }) => {
    const f = {
      group_id: field({ label: 'Kelompok halaqah', name: 'group_id', required: true, value: schedule ? String(schedule.group_id) : '',
        options: [...(schedule ? [] : [{ value: '', label: 'Pilih halaqah…' }]), ...activeGroups.map((g) => ({ value: String(g.id), label: g.name }))] }),
      teacher_id: field({ label: 'Pengajar pelaksana', name: 'teacher_id', value: schedule ? String(schedule.teacher_id) : '',
        options: [{ value: '', label: 'Pengajar halaqah (bawaan)' }, ...teachers.items.map((t) => ({ value: String(t.id), label: t.full_name }))],
        hint: 'Pilih pengajar lain bila jadwal ini diampu pengganti.' }),
      day_of_week: field({ label: 'Hari', name: 'day_of_week', required: true, value: String(schedule?.day_of_week ?? 1),
        options: DAYS.slice(1).map((d, i) => ({ value: String(i + 1), label: d })) }),
      start_time: field({ label: 'Jam mulai', name: 'start_time', type: 'time', required: true, value: schedule?.start_time || '' }),
      end_time: field({ label: 'Jam selesai', name: 'end_time', type: 'time', required: true, value: schedule?.end_time || '' }),
      subject: field({ label: 'Materi pembelajaran', name: 'subject', maxlength: 100, value: schedule?.subject || '', placeholder: 'mis. Ziyadah, Murajaah' }),
      effective_from: field({ label: 'Berlaku mulai (opsional)', name: 'effective_from', type: 'date', value: schedule?.effective_from || '' }),
      effective_until: field({ label: 'Berlaku sampai (opsional)', name: 'effective_until', type: 'date', value: schedule?.effective_until || '' }),
    };
    const active = h('input', { type: 'checkbox', checked: schedule ? !!schedule.is_active : true });
    const formError = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, schedule ? 'Simpan perubahan' : 'Tambah jadwal');
    const form = h('form', { class: 'form', novalidate: true },
      Object.values(f).map((x) => x.el), h('label', { class: 'check' }, active, 'Jadwal aktif'), formError,
      h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const v = (k) => f[k].input.value;
      const body = {
        group_id: v('group_id') === '' ? null : Number(v('group_id')),
        teacher_id: v('teacher_id') === '' ? null : Number(v('teacher_id')),
        day_of_week: Number(v('day_of_week')),
        start_time: v('start_time'), end_time: v('end_time'), subject: v('subject'),
        effective_from: v('effective_from'), effective_until: v('effective_until'),
        is_active: active.checked,
      };
      await withBusy(submit, async () => {
        try {
          if (schedule) await api('PATCH', `/schedules/${schedule.id}`, body); else await api('POST', '/schedules', body);
          toast(schedule ? 'Jadwal disimpan' : 'Jadwal ditambahkan', 'success');
          close(); onDone();
        } catch (err) {
          if (!(err instanceof ApiError) || !applyFieldErrors(f, err.details)) formError.textContent = err.message;
          else if (err.status === 409) formError.textContent = err.message; // bentrok: tampilkan penjelasan lengkap
        }
      });
    });
    return form;
  });
}

export async function render(view) {
  const canWrite = can('schedules:write');
  const today = isoDay(todayJakarta());
  const q = { day: '', group_id: '', teacher_id: '' };
  let groups = [];
  let teachers = [];
  const results = h('div', {});
  const guard = latest();

  const chipBar = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter hari' });
  const groupSel = h('select', { class: 'input', 'aria-label': 'Filter halaqah' }, h('option', { value: '' }, 'Semua halaqah'));
  const teacherSel = h('select', { class: 'input', 'aria-label': 'Filter pengajar' }, h('option', { value: '' }, 'Semua pengajar'));

  view.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Jadwal'), h('p', { class: 'muted' }, 'Jadwal pembelajaran mingguan.')),
      canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openScheduleForm({ onDone: load }) }, icon('plus', 18), 'Tambah jadwal') : null),
    chipBar,
    h('div', { class: 'toolbar' }, groupSel, canWrite ? teacherSel : null),
    results);

  function drawChips() {
    const chip = (value, label, isToday) => {
      const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(q.day === String(value)) }, label, isToday ? h('span', { class: 'today' }, 'hari ini') : null);
      b.addEventListener('click', () => { q.day = String(value); drawChips(); load(); });
      return b;
    };
    chipBar.replaceChildren(chip('', 'Semua'), chip(today, 'Hari ini'), ...DAYS.slice(1).map((d, i) => chip(i + 1, d, i + 1 === today)));
  }

  async function remove(s) {
    const ok = await confirmDialog({ title: 'Hapus jadwal?', message: `Jadwal ${s.group_name}, ${DAYS[s.day_of_week]} ${s.start_time}–${s.end_time} akan dihapus.`, confirmText: 'Hapus jadwal', danger: true });
    if (!ok) return;
    try { await api('DELETE', `/schedules/${s.id}`); toast('Jadwal dihapus', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }

  function draw(items) {
    const byDay = new Map();
    for (const s of items) byDay.set(s.day_of_week, [...(byDay.get(s.day_of_week) || []), s]);
    return h('div', {}, [...byDay.entries()].map(([day, list]) => h('section', { class: 'card day-block' },
      h('h2', {}, DAYS[day], day === today ? badge('Hari ini', 'badge-ok') : null),
      list.map((s) => h('div', { class: 'sched' },
        h('span', { class: 'time' }, `${s.start_time}–${s.end_time}`),
        h('div', { class: 'grow' },
          h('a', { class: 'link', href: `#/groups/${s.group_id}` }, s.group_name),
          h('div', { class: 'cell-sub' }, [s.subject, s.teacher_name,
            s.effective_from || s.effective_until ? `berlaku ${s.effective_from ? fmtDate(s.effective_from) : '…'} – ${s.effective_until ? fmtDate(s.effective_until) : '…'}` : null].filter(Boolean).join(' · '))),
        s.is_active ? null : badge('Nonaktif', 'badge-off'),
        canWrite ? h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openScheduleForm({ schedule: s, onDone: load }) }, 'Ubah'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => remove(s) }, 'Hapus')) : null)))));
  }

  async function load() {
    const n = guard.next();
    results.replaceChildren(skeletonRows(4));
    try {
      const qs = new URLSearchParams();
      if (q.day) qs.set('day', q.day);
      if (q.group_id) qs.set('group_id', q.group_id);
      if (q.teacher_id) qs.set('teacher_id', q.teacher_id);
      const { items } = await api('GET', `/schedules?${qs}`);
      if (!guard.isCurrent(n)) return;
      results.replaceChildren(items.length ? draw(items)
        : emptyState('Tidak ada jadwal', q.day || q.group_id || q.teacher_id ? 'Tidak ada jadwal yang cocok dengan filter Anda.' : (canWrite ? 'Belum ada jadwal. Klik "Tambah jadwal" untuk membuatnya.' : 'Belum ada jadwal untuk halaqah Anda.'), 'calendar'));
    } catch (e) { if (guard.isCurrent(n)) results.replaceChildren(errorState(e.message, load)); }
  }

  groupSel.addEventListener('change', () => { q.group_id = groupSel.value; load(); });
  teacherSel.addEventListener('change', () => { q.teacher_id = teacherSel.value; load(); });
  drawChips();
  try {
    groups = (await api('GET', '/groups?page_size=100')).items;
    groupSel.replaceChildren(h('option', { value: '' }, 'Semua halaqah'), ...groups.map((g) => h('option', { value: String(g.id) }, g.name)));
    if (canWrite) {
      teachers = (await api('GET', '/teachers/options')).items;
      teacherSel.replaceChildren(h('option', { value: '' }, 'Semua pengajar'), ...teachers.map((t) => h('option', { value: String(t.id) }, t.full_name)));
    }
  } catch { /* filter tetap kosong; daftar jadwal tetap dimuat */ }
  await load();
}
