import { api, ApiError } from '../api.js';
import { state } from '../store.js';
import { h, mount, field, applyFieldErrors, withBusy, toast } from '../ui.js';
import { ROLE_LABEL } from '../format.js';

export async function render(view, { refreshSession, navigate }) {
  const must = state.user.must_change_password;
  const current = field({ label: 'Password saat ini', name: 'current_password', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const next = field({ label: 'Password baru', name: 'new_password', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128, hint: 'Minimal 10 karakter. Kalimat panjang lebih aman daripada kata yang rumit.' });
  const confirm = field({ label: 'Ulangi password baru', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128 });
  const formError = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Simpan password');
  const fields = { current_password: current, new_password: next };

  const form = h('form', { class: 'form', novalidate: true }, current.el, next.el, confirm.el, formError, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formError.textContent = '';
    applyFieldErrors(fields, {}); confirm.setError('');
    if (next.input.value !== confirm.input.value) return confirm.setError('Konfirmasi password tidak sama');
    await withBusy(submit, async () => {
      try {
        await api('POST', '/auth/change-password', { current_password: current.input.value, new_password: next.input.value });
        form.reset();
        toast('Password berhasil diganti', 'success');
        await refreshSession();
        if (must) navigate('/');
      } catch (err) {
        if (!(err instanceof ApiError) || !applyFieldErrors(fields, err.details)) formError.textContent = err.message;
      }
    });
  });

  mount(view,
    h('div', { class: 'page-head' }, h('h1', {}, 'Akun')),
    must ? h('div', { class: 'banner mb' }, 'Demi keamanan, ganti password sementara Anda sebelum menggunakan aplikasi.') : null,
    h('div', { class: 'stack narrow' },
      h('section', { class: 'card' },
        h('div', { class: 'kv' },
          h('div', {}, h('span', {}, 'Nama'), h('b', {}, state.user.full_name)),
          h('div', {}, h('span', {}, 'Username'), h('b', {}, state.user.username)),
          h('div', {}, h('span', {}, 'Peran'), h('b', {}, ROLE_LABEL[state.user.role] || state.user.role)))),
      state.user.role === 'guardian'
        ? h('div', { class: 'banner' }, 'Buka menu "Portal Wali" untuk melihat presensi dan perkembangan hafalan anak Anda.')
        : null,
      h('section', { class: 'card' }, h('div', { class: 'card-title' }, h('h2', {}, 'Ganti password')), form)));
}
