// Registri halaman. perm = permission dari server yang diperlukan (null = semua pengguna yang login).
// Halaman dimuat malas (dynamic import) agar tampilan awal ringan di koneksi terbatas.
// Rute berparameter: '#/students/12' -> halaman '/students' dengan param '12' (hanya angka).
export const PAGES = {
  '/dashboard': { title: 'Dashboard', perm: 'dashboard:view', load: () => import('./pages/dashboard.js') },
  '/attendance': { title: 'Absensi', perm: 'attendance:read', load: () => import('./pages/attendance.js') },
  '/memorization': { title: 'Hafalan', perm: 'memorization:read', load: () => import('./pages/memorization.js') },
  '/ummi': { title: 'Mengaji (Ummi)', perm: 'ummi:read', load: () => import('./pages/ummi.js') },
  '/students': { title: 'Santri', perm: 'students:read', load: () => import('./pages/students.js') },
  '/groups': { title: 'Halaqah', perm: 'groups:read', load: () => import('./pages/groups.js') },
  '/targets': { title: 'Target', perm: 'targets:read', load: () => import('./pages/targets.js') },
  '/reports': { title: 'Laporan', perm: 'reports:read', load: () => import('./pages/reports.js') },
  '/schedules': { title: 'Jadwal', perm: 'schedules:read', load: () => import('./pages/schedules.js') },
  '/teachers': { title: 'Pengajar', perm: 'teachers:read', load: () => import('./pages/teachers.js') },
  '/users': { title: 'Pengguna', perm: 'users:manage', load: () => import('./pages/users.js') },
  '/settings': { title: 'Pengaturan', perm: 'settings:manage', load: () => import('./pages/settings.js') },
  '/portal': { title: 'Portal Wali', perm: 'portal:view', load: () => import('./pages/portal.js') },
  '/account': { title: 'Akun', perm: null, load: () => import('./pages/account.js') },
};

// '/students/12' -> { base: '/students', param: '12' }; param tidak valid -> null
export function parseRoute(path) {
  const parts = path.split('/').filter(Boolean);
  const base = `/${parts[0] || ''}`;
  if (parts.length > 2) return null;
  if (parts[1] !== undefined && !/^\d{1,12}$/.test(parts[1])) return null;
  return { base, param: parts[1] ?? null };
}
