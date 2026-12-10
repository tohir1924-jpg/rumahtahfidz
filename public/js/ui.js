// Pembantu UI. Tidak ada innerHTML: semua teks dimasukkan sebagai text node sehingga data pengguna tidak dapat menjadi markup (anti XSS).
import { ICONS } from './icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function appendChildren(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// Mengganti isi parent dengan children; array diratakan, null/false diabaikan (replaceChildren bawaan TIDAK meratakan array).
export function mount(parent, ...children) {
  parent.replaceChildren();
  appendChildren(parent, children);
  return parent;
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    // CSP melarang atribut style inline; properti lewat CSSOM (el.style.x) diizinkan. String style tidak didukung.
    else if (k === 'style') { if (typeof v !== 'object') throw new Error('style harus berupa objek'); Object.assign(el.style, v); }
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  appendChildren(el, children);
  return el;
}

export function icon(name, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

export function toast(message, type = 'info') {
  const box = document.getElementById('toasts');
  const el = h('div', { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' }, message);
  box.append(el);
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 3500);
}

export function openModal(title, build) {
  const dialog = h('dialog', { class: 'modal', 'aria-label': title });
  const close = () => { if (dialog.open) dialog.close(); };
  dialog.append(
    h('div', { class: 'modal-head' },
      h('h2', {}, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Tutup', onclick: close }, icon('x'))),
    h('div', { class: 'modal-body' }, build({ close })),
  );
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

export function confirmDialog({ title, message, confirmText = 'Ya, lanjutkan', cancelText = 'Batal', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const { dialog } = openModal(title, ({ close }) =>
      h('div', {},
        h('p', {}, message),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, cancelText),
          h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button', onclick: () => { result = true; close(); } }, confirmText))));
    dialog.addEventListener('close', () => resolve(result));
  });
}

let fieldSeq = 0;
export function field({ label, name, type = 'text', required = false, value = '', hint, options, autocomplete, maxlength, placeholder, disabled = false }) {
  const id = `f-${name}-${++fieldSeq}`;
  const input = options
    ? h('select', { id, name, class: 'input', disabled }, options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label)))
    : type === 'textarea'
      ? h('textarea', { id, name, class: 'input', rows: 3, maxlength, placeholder, disabled }, value)
      : h('input', { id, name, type, class: 'input', required, autocomplete, maxlength, placeholder, value, disabled });
  const err = h('div', { class: 'field-error', id: `${id}-err`, role: 'alert' });
  input.setAttribute('aria-describedby', `${id}-err`);
  const el = h('div', { class: 'field' },
    h('label', { for: id }, label, required ? h('span', { class: 'req' }, ' *') : null),
    input,
    hint ? h('div', { class: 'hint' }, hint) : null,
    err);
  return {
    el, input,
    setError(msg) {
      err.textContent = msg || '';
      input.classList.toggle('invalid', !!msg);
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    },
  };
}

// Menampilkan pesan validasi server di bawah field yang sesuai. Mengembalikan true bila ada field yang cocok.
export function applyFieldErrors(fields, details) {
  let matched = false;
  for (const [name, f] of Object.entries(fields)) {
    const msg = details?.[name];
    f.setError(msg || '');
    if (msg) matched = true;
  }
  return matched;
}

export async function withBusy(button, fn) {
  button.disabled = true;
  button.classList.add('is-busy');
  try { return await fn(); } finally { button.disabled = false; button.classList.remove('is-busy'); }
}

export const skeletonCards = (n = 4) => h('div', { class: 'stat-grid', 'aria-busy': 'true' }, Array.from({ length: n }, () => h('div', { class: 'skeleton skeleton-card' })));
export const skeletonRows = (n = 5) => h('div', { 'aria-busy': 'true' }, Array.from({ length: n }, () => h('div', { class: 'skeleton skeleton-row' })));

export function emptyState(title, description, iconName = 'inbox') {
  return h('div', { class: 'empty' }, icon(iconName), h('h3', {}, title), description ? h('p', { class: 'muted' }, description) : null);
}

export function errorState(message, onRetry) {
  return h('div', { class: 'empty is-error' }, icon('alert'), h('h3', {}, 'Terjadi kesalahan'), h('p', { class: 'muted' }, message),
    onRetry ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: onRetry }, 'Coba lagi') : null);
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// Pager standar untuk respons { total, page, page_size }. onPage(nomorHalaman)
export function pager(data, label, onPage) {
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  return h('div', { class: 'pager' },
    h('span', { class: 'muted' }, `${data.total} ${label} · halaman ${data.page} dari ${pages}`),
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: data.page <= 1, onclick: () => onPage(data.page - 1) }, 'Sebelumnya'),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: data.page >= pages, onclick: () => onPage(data.page + 1) }, 'Berikutnya')));
}

export const badge = (text, kind = '') => h('span', { class: `badge ${kind}`.trim() }, text);

// Memuat data berurutan: hanya hasil permintaan TERBARU yang ditampilkan (menghindari balapan saat mengetik/berganti filter)
export function latest() {
  let seq = 0;
  return { next: () => ++seq, isCurrent: (n) => n === seq };
}

// Dialog yang meminta alasan (koreksi/hapus). Mengembalikan teks alasan, atau null bila dibatalkan.
export function promptReason({ title, message, confirmText = 'Simpan', danger = false }) {
  return new Promise((resolve) => {
    let result = null;
    const { dialog } = openModal(title, ({ close }) => {
      const reason = field({ label: 'Alasan', name: 'reason', required: true, maxlength: 255, placeholder: 'mis. Salah input nilai' });
      const err = h('div', { class: 'form-error', role: 'alert' });
      const form = h('form', { class: 'form', novalidate: true }, message ? h('p', {}, message) : null, reason.el, err,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Batal'),
          h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit' }, confirmText)));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = reason.input.value.trim();
        if (v.length < 3) { err.textContent = 'Alasan wajib diisi (minimal 3 karakter)'; return; }
        result = v; close();
      });
      setTimeout(() => reason.input.focus(), 0);
      return form;
    });
    dialog.addEventListener('close', () => resolve(result));
  });
}
