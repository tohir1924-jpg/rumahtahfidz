// Data pengajar (admin): cari, filter, paginasi, tambah/ubah, hapus, tautan akun login ustaz.
import { api, ApiError } from '../api.js';
import { can } from '../store.js';
import { h, icon, badge, debounce, latest, pager, skeletonRows, emptyState, errorState, field, applyFieldErrors, withBusy, openModal, confirmDialog, toast } from '../ui.js';

const PAGE_SIZE = 15;
const GENDER = [{ value: '', label: '—' }, { value: 'L', label: 'Laki-laki' }, { value: 'P', label: 'Perempuan' }];

async function openTeacherForm({ teacher, onDone }) {
  let linkable = [];
  try { linkable = (await api('GET', '/teachers/linkable-users')).items; } catch (e) { return toast(e.message, 'error'); }
  const accounts = [{ value: '', label: 'Tanpa akun login' }];
  if (teacher?.user_id) accounts.push({ value: String(teacher.user_id), label: `${teacher.username || 'akun saat ini'} (tertaut)` });
  for (const u of linkable) accounts.push({ value: String(u.id), label: `${u.full_name} (${u.username})` });

  openModal(teacher ? 'Ubah pengajar' : 'Tambah pengajar', ({ close }) => {
    const f = {
      full_name: field({ label: 'Nama lengkap', name: 'full_name', required: true, maxlength: 100, value: teacher?.full_name || '' }),
      gender: field({ label: 'Jenis kelamin', name: 'gender', options: GENDER, value: teacher?.gender || '' }),
      phone: field({ label: 'Nomor HP', name: 'phone', type: 'tel', maxlength: 20, value: teacher?.phone || '' }),
      address: field({ label: 'Alamat', name: 'address', maxlength: 255, value: teacher?.address || '' }),
      user_id: field({ label: 'Akun login', name: 'user_id', options: accounts, value: teacher?.user_id ? String(teacher.user_id) : '',
        hint: accounts.length === 1 ? 'Belum ada akun Ustaz/Ustazah yang tersedia. Super Admin dapat membuatnya di menu Pengguna.' : 'Tautkan agar ustaz dapat login dan hanya melihat halaqah miliknya.' }),
    };
    const active = h('input', { type: 'checkbox', checked: teacher ? !!teacher.is_active : true });
    const formError = h('div', { class: 'form-error', role: 'alert' });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, teacher ? 'Simpan perubahan' : 'Tambah pengajar');
    const form = h('form', { class: 'form', novalidate: true },
      Object.values(f).map((x) => x.el), h('label', { class: 'check' }, active, 'Pengajar aktif'), formError,
      h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.input.value]));
      body.user_id = body.user_id === '' ? null : Number(body.user_id);
      body.is_active = active.checked;
      await withBusy(submit, async () => {
        try {
          if (teacher) await api('PATCH', `/teachers/${teacher.id}`, body); else await api('POST', '/teachers', body);
          toast(teacher ? 'Data pengajar disimpan' : 'Pengajar ditambahkan', 'success');
          close(); onDone();
        } catch (err) {
          if (!(err instanceof ApiError) || !applyFieldErrors(f, err.details)) formError.textContent = err.message;
        }
      });
    });
    return form;
  });
}

export async function render(view) {
  const canWrite = can('teachers:write');
  const q = { page: 1, search: '', status: '' };
  const results = h('div', {});
  const guard = latest();
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Cari nama pengajar', 'aria-label': 'Cari pengajar', maxlength: 50 });
  const statusSel = h('select', { class: 'input', 'aria-label': 'Filter status' },
    h('option', { value: '' }, 'Semua status'), h('option', { value: 'active' }, 'Aktif'), h('option', { value: 'inactive' }, 'Nonaktif'));

  view.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Pengajar'), h('p', { class: 'muted' }, 'Ustaz dan ustazah pembimbing halaqah.')),
      canWrite ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openTeacherForm({ onDone: load }) }, icon('plus', 18), 'Tambah pengajar') : null),
    h('div', { class: 'toolbar' }, search, statusSel), results);

  async function remove(t) {
    const ok = await confirmDialog({ title: 'Hapus pengajar?', message: `${t.full_name} akan dihapus dari daftar pengajar dan tautan akunnya dilepas. Pengajar yang masih membimbing halaqah tidak dapat dihapus.`, confirmText: 'Hapus', danger: true });
    if (!ok) return;
    try { await api('DELETE', `/teachers/${t.id}`); toast('Pengajar dihapus', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }

  function table(data) {
    const rows = data.items.map((t) => h('tr', {},
      h('td', { class: 'cell-main' }, h('div', { class: 'strong' }, t.full_name), h('div', { class: 'cell-sub' }, t.phone || '—')),
      h('td', { 'data-label': 'Akun login' }, t.username ? t.username : h('span', { class: 'cell-sub' }, 'Belum ditautkan')),
      h('td', { 'data-label': 'Halaqah' }, String(t.group_count)),
      h('td', { 'data-label': 'Status' }, badge(t.is_active ? 'Aktif' : 'Nonaktif', t.is_active ? 'badge-ok' : 'badge-off')),
      canWrite ? h('td', { class: 'cell-actions' }, h('div', { class: 'row-actions' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openTeacherForm({ teacher: t, onDone: load }) }, 'Ubah'),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => remove(t) }, 'Hapus'))) : null));
    return h('div', {},
      h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
        h('thead', {}, h('tr', {}, ['Pengajar', 'Akun login', 'Halaqah', 'Status', canWrite ? 'Aksi' : null].map((t) => (t ? h('th', {}, t) : null)))),
        h('tbody', {}, rows))),
      pager(data, 'pengajar', (p) => { q.page = p; load(); }));
  }

  async function load() {
    const n = guard.next();
    results.replaceChildren(skeletonRows(4));
    try {
      const qs = new URLSearchParams({ page: q.page, page_size: PAGE_SIZE });
      if (q.search) qs.set('search', q.search);
      if (q.status) qs.set('status', q.status);
      const data = await api('GET', `/teachers?${qs}`);
      if (!guard.isCurrent(n)) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      results.replaceChildren(data.items.length ? table(data)
        : emptyState('Tidak ada pengajar', q.search || q.status ? 'Tidak ada yang cocok dengan pencarian Anda.' : 'Belum ada pengajar. Tambahkan pengajar sebelum membuat halaqah.', 'award'));
    } catch (e) { if (guard.isCurrent(n)) results.replaceChildren(errorState(e.message, load)); }
  }

  search.addEventListener('input', debounce(() => { q.search = search.value.trim(); q.page = 1; load(); }));
  statusSel.addEventListener('change', () => { q.status = statusSel.value; q.page = 1; load(); });
  await load();
}
