// Menu navigasi. Hanya halaman yang benar-benar berfungsi yang boleh masuk daftar ini.
import { PAGES } from './pages.js';

export const NAV = [
  { path: '/dashboard', label: 'Dashboard', icon: 'home' },
  { path: '/attendance', label: 'Absensi', icon: 'clipboard' },
  { path: '/memorization', label: 'Hafalan', icon: 'star' },
  { path: '/ummi', label: 'Mengaji', icon: 'book' },
  { path: '/students', label: 'Santri', icon: 'users' },
  { path: '/groups', label: 'Halaqah', icon: 'book' },
  { path: '/targets', label: 'Target', icon: 'target' },
  { path: '/reports', label: 'Laporan', icon: 'chart' },
  { path: '/schedules', label: 'Jadwal', icon: 'calendar' },
  { path: '/teachers', label: 'Pengajar', icon: 'award' },
  { path: '/users', label: 'Pengguna', icon: 'shield' },
  { path: '/settings', label: 'Pengaturan', icon: 'sliders' },
  { path: '/portal', label: 'Portal Wali', icon: 'users' },
  { path: '/account', label: 'Akun', icon: 'user' },
];

export function visibleNav(permissions) {
  return NAV.filter((n) => {
    const need = PAGES[n.path].perm;
    return !need || permissions.includes(need);
  });
}

export function defaultPath(permissions) {
  const items = visibleNav(permissions);
  return items.length ? items[0].path : '/account';
}
