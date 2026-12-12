// Identitas lembaga (nama, subjudul, logo) dari /api/identity.
// Dimuat sedini mungkin dan di-cache di localStorage agar logo/judul tidak
// berkedip berganti dari bawaan. Bawaan: "Rumah Tahfidz" + lencana RT.
import { api } from './api.js';
import { icon } from './ui.js';

export const DEFAULT_IDENTITY = { name: 'Rumah Tahfidz', tagline: 'Sistem Administrasi Hafalan', logo: '' };
const CACHE_KEY = 'rt-identity';

export const identity = { ...DEFAULT_IDENTITY };
try {
  const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  if (cached?.name) Object.assign(identity, cached);
} catch { /* cache rusak: pakai bawaan */ }

// Pasang identitas ke favicon, judul web, dan semua elemen brand yang sudah
// ter-render (sidebar, layar masuk). Elemen ditandai data-identity-*.
export function applyIdentity(pageTitle) {
  const link = document.querySelector('link[rel="icon"]');
  if (link) {
    link.href = identity.logo || '/favicon.svg';
    link.type = identity.logo ? (identity.logo.slice(5, identity.logo.indexOf(';')) || 'image/png') : 'image/svg+xml';
  }
  document.title = pageTitle ? `${pageTitle} · ${identity.name}` : identity.name;
  for (const el of document.querySelectorAll('[data-identity-name]')) el.textContent = identity.name;
  for (const el of document.querySelectorAll('[data-identity-tagline]')) el.textContent = identity.tagline;
  for (const el of document.querySelectorAll('[data-identity-logo]')) {
    if (identity.logo) {
      el.replaceChildren(Object.assign(document.createElement('img'), {
        src: identity.logo, alt: '', className: 'brand-logo-img',
      }));
    } else if (el.dataset.fallback === 'icon') {
      el.replaceChildren(icon('book', 20));
    } else if (el.dataset.fallback) {
      el.textContent = el.dataset.fallback;
    }
  }
}

export function setIdentity(next) {
  Object.assign(identity, DEFAULT_IDENTITY, next);
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(identity)); } catch { /* penyimpanan penuh/diblokir */ }
  applyIdentity();
}

export async function loadIdentity() {
  try {
    setIdentity(await api('GET', '/identity'));
  } catch { applyIdentity(); /* gagal muat: tetap pakai cache/bawaan */ }
}
