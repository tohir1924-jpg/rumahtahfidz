// Menu navigasi. Hanya halaman yang benar-benar berfungsi yang boleh masuk daftar ini.
import { PAGES } from './pages.js';

export const NAV = [
  { path: '/dashboard', label: 'Dashboard', icon: 'home' },
  { path: '/attendance', label: 'Absensi', icon: 'clipboard' },
  { path: '/memorization', label: 'Hafalan', icon: 'star' },
  { path: '/ummi', label: 'Mengaji', icon: 'book' },
  { path: '/students', label: 'Santri', icon: 'users' },
  { path: '/groups', label: 'Halaqah', icon: 'layers' },
  { path: '/targets', label: 'Target', icon: 'target' },
  { path: '/reports', label: 'Laporan', icon: 'chart' },
  { path: '/schedules', label: 'Jadwal', icon: 'calendar' },
  { path: '/teachers', label: 'Pengajar', icon: 'award' },
  { path: '/users', label: 'Pengguna', icon: 'shield' },
  { path: '/settings', label: 'Pengaturan', icon: 'sliders' },
  { path: '/portal', label: 'Portal Wali', icon: 'heart' },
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

// Slot bottom nav ponsel per peran: menu tugas harian dulu, sisanya ke "Lainnya".
// Wali hanya punya Portal + Akun sehingga tidak perlu tombol "Lainnya" redundan
// (Keluar tetap tersedia lewat avatar di topbar).
const BOTTOM_PREFERRED = {
  teacher: ['/dashboard', '/attendance', '/memorization', '/ummi'],
  guardian: ['/portal', '/account'],
  admin: ['/dashboard', '/attendance', '/students', '/reports'],
  super_admin: ['/dashboard', '/attendance', '/students', '/reports'],
};

export function bottomNav(role, permissions) {
  const items = visibleNav(permissions);
  const preferred = BOTTOM_PREFERRED[role];
  if (!preferred) return { primary: items.slice(0, 4), overflow: items.slice(4) };
  const primary = preferred.map((path) => items.find((n) => n.path === path)).filter(Boolean);
  const overflow = items.filter((n) => !primary.includes(n));
  return { primary, overflow };
}
