// Status sesi di sisi klien. Daftar permission berasal dari server (/auth/me) agar tidak ada duplikasi aturan.
export const state = { user: null, permissions: [] };

export function setSession(session) {
  state.user = session.user;
  state.permissions = session.permissions;
}
export function clearSession() {
  state.user = null;
  state.permissions = [];
}
export const can = (permission) => state.permissions.includes(permission);
