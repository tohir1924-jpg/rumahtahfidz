// Titik masuk SPA: router hash, guard login/role, layout (sidebar desktop + bottom nav mobile).
import { api, ApiError } from './api.js';
import { state, setSession, clearSession } from './store.js';
import { PAGES, parseRoute } from './pages.js';
import { visibleNav, bottomNav, defaultPath } from './nav.js';
import { h, icon, toast, field, withBusy, skeletonRows, errorState, openModal, hasUnsaved, confirmUnsavedLeave, setUnsavedGuard } from './ui.js';
import { ROLE_LABEL } from './format.js';
import { identity, loadIdentity, applyIdentity } from './identity.js';

const root = document.getElementById('app');
let renderToken = 0; // mencegah halaman lama menimpa halaman baru bila respons datang terlambat

const logoImg = () => h('img', { class: 'brand-logo-img', src: identity.logo, alt: '' });
const brand = () => h('div', { class: 'brand' },
  h('span', { class: 'brand-logo', 'data-identity-logo': '', 'data-fallback': 'icon' }, identity.logo ? logoImg() : icon('book', 20)),
  h('span', { 'data-identity-name': '' }, identity.name));
const authMarkSpan = () => h('span', { class: 'auth-mark', 'data-identity-logo': '', 'data-fallback': 'RT' }, identity.logo ? logoImg() : 'RT');

// Inisial untuk avatar (mis. "Ahmad Fauzi" -> "AF")
function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

function userRow() {
  return h('div', { class: 'user-row' },
    h('span', { class: 'avatar' }, initials(state.user.full_name)),
    h('div', { class: 'user-meta' },
      h('div', { class: 'user-name' }, state.user.full_name),
      h('div', { class: 'user-role' }, ROLE_LABEL[state.user.role] || state.user.role)));
}

// Kerangka halaman login: panel brand (desktop) + panel form
function authShell(formNode) {
  return h('div', { class: 'auth-split' },
    h('aside', { class: 'auth-brand' },
      h('div', { class: 'brand' },
        authMarkSpan(),
        h('div', {}, h('div', { 'data-identity-name': '' }, identity.name), h('div', { class: 'brand-sub', 'data-identity-tagline': '' }, identity.tagline))),
      h('div', { class: 'auth-pitch' },
        h('h2', { class: 'auth-headline' }, 'Mengelola hafalan santri dengan tertib dan amanah'),
        h('ul', { class: 'auth-features' },
          h('li', {}, 'Setoran hafalan tercatat'),
          h('li', {}, 'Murojaah terpantau'),
          h('li', {}, 'Laporan untuk wali santri'))),
      h('div', { class: 'auth-foot' },
        h('p', {}, 'Akses khusus ustaz, ustazah, administrator, dan wali santri.'),
        h('p', {}, 'Butuh bantuan? Hubungi administrator yayasan.'))),
    h('main', { class: 'auth-panel' }, formNode));
}

const authMark = () => h('div', { class: 'auth-mark-mobile' }, authMarkSpan(), h('span', { 'data-identity-name': '' }, identity.name));

function currentPath() {
  const p = location.hash.replace(/^#/, '') || '/';
  return p.split('?')[0];
}
export const navigate = (path) => { location.hash = path; };

/* ---------- Login ---------- */
function renderLogin() {
  const username = field({ label: 'Username', name: 'username', required: true, autocomplete: 'username', maxlength: 50 });
  const password = field({ label: 'Password', name: 'password', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const formError = h('div', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Masuk');

  const head = h('div', { class: 'auth-head' },
    h('h1', {}, 'Masuk ke akun Anda'),
    h('p', { class: 'muted' }, 'Gunakan username yang terdaftar di yayasan.'));

  const form = h('form', { class: 'form', novalidate: true }, head, username.el, password.el, formError, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formError.textContent = '';
    username.setError(''); password.setError('');
    if (!username.input.value.trim()) return username.setError('Username wajib diisi');
    if (!password.input.value) return password.setError('Password wajib diisi');
    await withBusy(submit, async () => {
      try {
        setSession(await api('POST', '/auth/login', { username: username.input.value.trim(), password: password.input.value }));
        navigate(state.user.must_change_password ? '/account' : defaultPath(state.permissions));
        render();
      } catch (err) {
        password.input.value = '';
        formError.textContent = err instanceof ApiError ? err.message : 'Terjadi kesalahan. Silakan coba lagi.';
      }
    });
  });

  root.replaceChildren(authShell(h('div', { class: 'auth-form' },
    authMark(),
    form,
    h('p', { class: 'auth-note' }, 'Akun dibuat oleh administrator yayasan. Hubungi admin bila akun Anda belum terdaftar.'))));
  // Autofokus hanya di perangkat pointer halus; di layar sentuh jangan langsung membuka keyboard.
  if (window.matchMedia('(pointer: fine)').matches) username.input.focus();
}

/* ---------- Layout ---------- */
async function doLogout() {
  if (!(await confirmUnsavedLeave())) return;
  try { await api('POST', '/auth/logout'); } catch { /* sesi di klien tetap dibersihkan */ }
  clearSession();
  navigate('/');
  render();
}

function navLink(item, base, onClick) {
  return h('a', { href: `#${item.path}`, 'aria-current': item.path === base ? 'page' : null, onclick: onClick }, icon(item.icon), item.label);
}

function openMenu(items, base) {
  openModal('Menu', ({ close }) => h('div', { class: 'stack' },
    h('nav', { class: 'menu-list', 'aria-label': 'Semua menu' }, items.map((n) => navLink(n, base, close))),
    h('div', { class: 'user-box-mobile' }, userRow()),
    h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { close(); doLogout(); } }, icon('logout', 18), 'Keluar')));
}

function renderShell(base) {
  const all = visibleNav(state.permissions);
  const items = state.user.must_change_password ? all.filter((n) => n.path === '/account') : all;
  const page = PAGES[base];
  const content = h('main', { class: 'view', id: 'view', tabindex: '-1' });

  const sidebar = h('aside', { class: 'sidebar' },
    brand(),
    h('nav', { 'aria-label': 'Menu utama' }, items.map((n) => navLink(n, base))),
    h('div', { class: 'user-box' },
      userRow(),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: doLogout }, icon('logout', 16), 'Keluar')));

  // Topbar ponsel mengikuti desain: judul halaman 15 SemiBold + aksi avatar menu
  const topbar = h('header', { class: 'topbar' },
    h('span', { class: 'page-title' }, page.title),
    h('button', { class: 'avatar avatar-btn', type: 'button', 'aria-label': 'Buka menu akun', onclick: () => openMenu(items, base) }, initials(state.user.full_name)));

  // Bottom nav sadar peran; "Lainnya" hanya bila ada menu sisa (wali tidak membutuhkannya).
  const { primary, overflow } = state.user.must_change_password
    ? { primary: items, overflow: [] }
    : bottomNav(state.user.role, state.permissions);
  const bottom = h('nav', { class: 'bottomnav', 'aria-label': 'Menu utama' },
    primary.map((n) => navLink(n, base)),
    overflow.length
      ? h('button', { type: 'button', 'aria-current': overflow.some((n) => n.path === base) ? 'page' : null, onclick: () => openMenu(overflow, base) }, icon('menu'), 'Lainnya')
      : null);

  const skip = h('a', { class: 'skip-link', href: '#view', onclick: (e) => { e.preventDefault(); content.focus(); } }, 'Lewati ke konten utama');
  root.replaceChildren(skip, h('div', { class: 'shell' }, sidebar, h('div', { class: 'main-col' }, topbar, content)), bottom);
  applyIdentity(page.title);
  return content;
}

/* ---------- Router ---------- */
async function render() {
  lastHash = location.hash;
  const token = ++renderToken;
  if (!state.user) return renderLogin();

  const path = currentPath();
  const route = parseRoute(path);
  const page = route && PAGES[route.base];
  const must = state.user.must_change_password;
  if (must && path !== '/account') { navigate('/account'); return; }
  if (!page || (page.perm && !state.permissions.includes(page.perm))) {
    navigate(defaultPath(state.permissions));
    return;
  }

  const view = renderShell(route.base);
  view.append(skeletonRows(4));
  try {
    const mod = await page.load();
    if (token !== renderToken) return;
    view.replaceChildren();
    await mod.render(view, { navigate, refreshSession, param: route.param, token: () => token === renderToken });
    view.focus({ preventScroll: true });
  } catch (err) {
    if (token !== renderToken) return;
    view.replaceChildren(errorState(err instanceof ApiError ? err.message : 'Halaman gagal dimuat.', render));
  }
}

async function refreshSession() {
  setSession(await api('GET', '/auth/me'));
}

let lastHash = location.hash;
let restoringHash = false;
window.addEventListener('hashchange', async () => {
  if (restoringHash) { restoringHash = false; return; }
  if (location.hash !== lastHash && hasUnsaved() && !(await confirmUnsavedLeave())) {
    restoringHash = true;
    location.hash = lastHash;
    return;
  }
  lastHash = location.hash;
  render();
});
window.addEventListener('beforeunload', (e) => {
  if (hasUnsaved()) { e.preventDefault(); e.returnValue = ''; }
});
window.addEventListener('auth:expired', () => {
  if (!state.user) return;
  setUnsavedGuard(null);
  clearSession();
  toast('Sesi Anda telah berakhir. Silakan masuk kembali.', 'error');
  render();
});

/* ---------- Start ---------- */
(async () => {
  applyIdentity(); // dari cache/bawaan, sebelum render pertama
  root.replaceChildren(authShell(h('div', { class: 'auth-form' }, authMark(), skeletonRows(2))));
  loadIdentity(); // perbarui dari server tanpa menahan render
  try {
    await refreshSession();
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 401) {
      root.replaceChildren(authShell(h('div', { class: 'auth-form' }, authMark(), errorState(err.message, () => location.reload()))));
      return;
    }
  }
  render();
})();
