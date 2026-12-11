// Manajemen pengguna (Super Admin). Semua aksi memanggil /api/users dan divalidasi ulang di server.
import { api, ApiError } from '../api.js';
import { state } from '../store.js';
import { h, icon, field, applyFieldErrors, withBusy, openModal, confirmDialog, toast, skeletonRows, emptyState, errorState } from '../ui.js';
import { ROLE_LABEL, fmtDateTime } from '../format.js';

const ROLE_OPTIONS = Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label }));

function userForm({ user, onDone, close }) {
  const editing = !!user;
  const f = {
    username: editing ? null : field({ label: 'Username', name: 'username', required: true, maxlength: 50, autocomplete: 'off', hint: 'Huruf, angka, titik, garis bawah, strip' }),
    full_name: field({ label: 'Nama lengkap', name: 'full_name', required: true, maxlength: 100, value: user?.full_name || '' }),
    role: field({ label: 'Peran', name: 'role', required: true, options: ROLE_OPTIONS, value: user?.role || 'teacher', disabled: editing && user.id === state.user.id }),
    email: field({ label: 'Email', name: 'email', type: 'email', maxlength: 120, value: user?.email || '' }),
    phone: field({ label: 'Nomor HP', name: 'phone', type: 'tel', maxlength: 20, value: user?.phone || '' }),
    password: editing ? null : field({ label: 'Password sementara', name: 'password', type: 'password', copyable: true, required: true, maxlength: 128, autocomplete: 'off', hint: 'Minimal 10 karakter. Pengguna wajib menggantinya saat login pertama.' }),
  };
  const active = editing
    ? h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: !!user.is_active, disabled: user.id === state.user.id }), 'Akun aktif')
    : null;
  const formError = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, editing ? 'Simpan perubahan' : 'Buat akun');
  const present = Object.values(f).filter(Boolean);

  const form = h('form', { class: 'form', novalidate: true },
    present.map((x) => x.el), active, formError,
    h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formError.textContent = '';
    const body = {
      full_name: f.full_name.input.value,
      email: f.email.input.value,
      phone: f.phone.input.value,
    };
    if (editing) {
      if (!f.role.input.disabled) body.role = f.role.input.value;
      if (!active.querySelector('input').disabled) body.is_active = active.querySelector('input').checked;
    } else {
      body.role = f.role.input.value;
      body.username = f.username.input.value;
      body.password = f.password.input.value;
    }
    await withBusy(submit, async () => {
      try {
        if (editing) await api('PATCH', `/users/${user.id}`, body);
        else await api('POST', '/users', body);
        toast(editing ? 'Perubahan disimpan' : 'Akun berhasil dibuat', 'success');
        close();
        onDone();
      } catch (err) {
        const matched = err instanceof ApiError && applyFieldErrors(Object.fromEntries(Object.entries(f).filter(([, v]) => v)), err.details);
        if (!matched) formError.textContent = err.message;
      }
    });
  });
  return form;
}

function resetForm({ user, close }) {
  const pw = field({ label: 'Password sementara baru', name: 'password', type: 'password', copyable: true, required: true, maxlength: 128, autocomplete: 'off', hint: 'Semua sesi pengguna ini akan dikeluarkan dan ia wajib menggantinya saat login.' });
  const formError = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-danger', type: 'submit' }, 'Reset password');
  const form = h('form', { class: 'form', novalidate: true }, pw.el, formError,
    h('div', { class: 'modal-actions sticky' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'), submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formError.textContent = ''; pw.setError('');
    await withBusy(submit, async () => {
      try {
        await api('POST', `/users/${user.id}/reset-password`, { password: pw.input.value });
        toast(`Password ${user.username} direset`, 'success');
        close();
      } catch (err) {
        if (!(err instanceof ApiError) || !applyFieldErrors({ password: pw }, err.details)) formError.textContent = err.message;
      }
    });
  });
  return form;
}

export async function render(view) {
  const q = { page: 1, search: '', role: '' };
  const PAGE_SIZE = 15;
  const results = h('div', {});

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Cari nama atau username', 'aria-label': 'Cari pengguna', maxlength: 50 });
  const roleSel = h('select', { class: 'input', 'aria-label': 'Filter peran' }, h('option', { value: '' }, 'Semua peran'), ROLE_OPTIONS.map((o) => h('option', { value: o.value }, o.label)));
  const addBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openModal('Tambah pengguna', ({ close }) => userForm({ onDone: load, close })) }, icon('plus', 18), 'Tambah pengguna');

  view.append(
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Pengguna'), h('p', { class: 'muted' }, 'Kelola akun dan peran akses.')), addBtn),
    h('div', { class: 'toolbar' }, search, roleSel),
    results);

  async function toggleActive(u) {
    const ok = await confirmDialog({
      title: u.is_active ? 'Nonaktifkan akun?' : 'Aktifkan akun?',
      message: u.is_active ? `${u.full_name} tidak akan dapat login dan sesinya langsung diakhiri.` : `${u.full_name} dapat login kembali.`,
      confirmText: u.is_active ? 'Nonaktifkan' : 'Aktifkan', danger: u.is_active,
    });
    if (!ok) return;
    try {
      await api('PATCH', `/users/${u.id}`, { is_active: !u.is_active });
      toast('Status akun diperbarui', 'success');
      load();
    } catch (err) { toast(err.message, 'error'); }
  }

  function table(data) {
    const rows = data.items.map((u) => {
      const self = u.id === state.user.id;
      return h('tr', {},
        h('td', { class: 'cell-main' }, h('div', { class: 'strong' }, u.full_name), h('div', { class: 'cell-sub' }, u.username)),
        h('td', { 'data-label': 'Peran' }, h('span', { class: 'badge badge-info' }, ROLE_LABEL[u.role])),
        h('td', { 'data-label': 'Status' }, h('span', { class: `badge ${u.is_active ? 'badge-ok' : 'badge-off'}` }, u.is_active ? 'Aktif' : 'Nonaktif')),
        h('td', { 'data-label': 'Login terakhir' }, h('span', { class: 'cell-sub' }, fmtDateTime(u.last_login_at))),
        h('td', { class: 'cell-actions' }, h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openModal('Ubah pengguna', ({ close }) => userForm({ user: u, onDone: load, close })) }, 'Ubah'),
          self ? null : h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openModal(`Reset password: ${u.username}`, ({ close }) => resetForm({ user: u, close })) }, 'Reset password'),
          self ? null : h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => toggleActive(u) }, u.is_active ? 'Nonaktifkan' : 'Aktifkan'))));
    });
    const pages = Math.max(1, Math.ceil(data.total / data.page_size));
    return h('div', {},
      h('div', { class: 'table-wrap' }, h('table', { class: 'rtable' },
        h('thead', {}, h('tr', {}, ['Pengguna', 'Peran', 'Status', 'Login terakhir', 'Aksi'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows))),
      h('div', { class: 'pager' },
        h('span', { class: 'muted' }, `${data.total} pengguna · halaman ${data.page} dari ${pages}`),
        h('div', { class: 'row-actions' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: data.page <= 1, onclick: () => { q.page -= 1; load(); } }, 'Sebelumnya'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: data.page >= pages, onclick: () => { q.page += 1; load(); } }, 'Berikutnya'))));
  }

  let seq = 0;
  async function load() {
    const mine = ++seq;
    results.replaceChildren(skeletonRows(5));
    try {
      const qs = new URLSearchParams({ page: q.page, page_size: PAGE_SIZE });
      if (q.search) qs.set('search', q.search);
      if (q.role) qs.set('role', q.role);
      const data = await api('GET', `/users?${qs}`);
      if (mine !== seq) return;
      if (!data.items.length && data.page > 1) { q.page = 1; return load(); }
      results.replaceChildren(data.items.length ? table(data) : emptyState('Tidak ada pengguna', q.search || q.role ? 'Tidak ada yang cocok dengan pencarian Anda.' : 'Belum ada pengguna.', 'users'));
    } catch (err) {
      if (mine === seq) results.replaceChildren(errorState(err.message, load));
    }
  }

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { q.search = search.value.trim(); q.page = 1; load(); }, 300); });
  roleSel.addEventListener('change', () => { q.role = roleSel.value; q.page = 1; load(); });
  await load();
}
