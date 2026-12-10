// Klien API. Semua request membawa header X-Requested-With (proteksi CSRF) dan cookie sesi same-origin.
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        'X-Requested-With': 'rt-app',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Tidak dapat terhubung ke server. Periksa koneksi internet Anda.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* respons tanpa body JSON */ }
  if (!res.ok) {
    const e = data?.error || {};
    const err = new ApiError(res.status, e.code, e.message || 'Terjadi kesalahan. Silakan coba lagi.', e.details);
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') {
      window.dispatchEvent(new CustomEvent('auth:expired'));
    }
    throw err;
  }
  return data;
}

// Mengunduh berkas (mis. CSV) dengan cookie sesi, lalu memicu simpan di browser.
export async function apiDownload(path, fallbackName) {
  let res;
  try {
    res = await fetch(`/api${path}`, { credentials: 'same-origin', headers: { 'X-Requested-With': 'rt-app' } });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Tidak dapat terhubung ke server. Periksa koneksi internet Anda.');
  }
  if (!res.ok) {
    let msg = 'Gagal mengunduh berkas.';
    try { msg = (await res.json()).error?.message || msg; } catch { /* bukan JSON */ }
    throw new ApiError(res.status, 'DOWNLOAD', msg);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || fallbackName;
  saveBlob(await res.blob(), name);
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
