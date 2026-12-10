// Peta role -> permission. Pengecekan KEPEMILIKAN data (mis. ustaz hanya santri binaannya) ada di scope.js
// dan di lapisan repository; permission di sini hanya menjawab "boleh melakukan jenis aksi ini?".
export const ALL_PERMISSIONS = [
  // Authentication & User Management
  'users:manage', 'users:read', 'users:write',
  'settings:manage', 'settings:read', 'settings:write',
  
  // System Administration
  'audit:read', 'audit:write', 'system:backup', 'system:restore',
  
  // Dashboard & Overview
  'dashboard:view', 'dashboard:admin',
  
  // Master Data - Students
  'students:read', 'students:write', 'students:delete',
  'students:import', 'students:export',
  
  // Master Data - Teachers
  'teachers:read', 'teachers:write', 'teachers:delete',
  'teachers:import', 'teachers:export',
  
  // Master Data - Groups
  'groups:read', 'groups:write', 'groups:delete',
  'groups:import', 'groups:export',
  
  // Master Data - Schedules
  'schedules:read', 'schedules:write', 'schedules:delete',
  
  // Attendance
  'attendance:read', 'attendance:write', 'attendance:correct', 'attendance:delete',
  
  // Memorization
  'memorization:read', 'memorization:write', 'memorization:delete',
  'tasmi:read', 'tasmi:write', 'tasmi:delete',

  // Target Hafalan
  'targets:read', 'targets:write', 'targets:delete',
  
  // Ummi (Reading)
  'ummi:read', 'ummi:write', 'ummi:delete',
  
  // Reports
  'reports:read', 'reports:export', 'reports:admin',
  
  // Portal (Guardian Access)
  'portal:view', 'portal:students:read', 'portal:attendance:read',
  'portal:memorization:read', 'portal:ummi:read',
];

const STAFF_ONLY = new Set(['users:manage', 'settings:manage', 'audit:write', 'system:backup', 'system:restore']);
const ADMIN_ONLY = new Set(['users:manage', 'settings:manage', 'audit:read', 'audit:write', 'system:backup', 'system:restore', 'dashboard:admin', 'reports:admin']);
const TEACHING_STAFF = new Set(['attendance:correct', 'memorization:write', 'memorization:delete', 'targets:write', 'tasmi:write', 'tasmi:delete', 'ummi:write', 'ummi:delete']);

export const ROLE_PERMISSIONS = {
  // Portal wali adalah tampilan PRIBADI wali santri; super admin tidak memakainya.
  super_admin: ALL_PERMISSIONS.filter((p) => !p.startsWith('portal:')),

  // Admin mengelola akun operasional (users:read/write) tetapi TIDAK boleh menyentuh
  // super_admin maupun mengangkat peran super_admin — penegakan ada di routes/users.js.
  admin: ALL_PERMISSIONS.filter((p) =>
    !STAFF_ONLY.has(p) &&
    !p.startsWith('portal:') &&
    p !== 'system:backup' &&
    p !== 'system:restore'
  ),
  
  teacher: [
    // Dashboard & Overview
    'dashboard:view',

    // Master Data — hanya baca, dibatasi lingkup halaqah oleh scope.js
    'students:read', 'groups:read', 'schedules:read',
    // Profil pengajar diri sendiri (dibatasi di routes/teachers.js)
    'teachers:read',

    // Attendance (input & koreksi untuk halaqah sendiri)
    'attendance:read', 'attendance:write', 'attendance:correct',

    // Memorization
    'memorization:read', 'memorization:write', 'tasmi:read', 'tasmi:write',

    // Target hafalan
    'targets:read', 'targets:write',

    // Ummi (mengajar baca)
    'ummi:read', 'ummi:write',

    // Reports (lingkup halaqah sendiri)
    'reports:read', 'reports:export',
  ],
  
  guardian: [
    // Portal wali: hanya BACA data anak sendiri. Ruang lingkup ditegakkan di
    // portal-scope.js (students.guardian_id milik wali yang login); ID anak lain -> 404.
    'portal:view', 'portal:students:read', 'portal:attendance:read',
    'portal:memorization:read', 'portal:ummi:read',
  ],
};

export const ROLES = Object.keys(ROLE_PERMISSIONS);

export function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] ? [...ROLE_PERMISSIONS[role]] : [];
}

export function can(role, permission) {
  return !!ROLE_PERMISSIONS[role]?.includes(permission);
}

// Permission inheritance: hierarki role TIDAK menambah izin anak (tanpa eskalasi).
// Setiap role hanya memakai daftarnya sendiri; getInheritedPermissions dipertahankan untuk kompatibilitas API.
export function getInheritedPermissions(role) {
  return ROLE_PERMISSIONS[role] ? [...ROLE_PERMISSIONS[role]] : [];
}

// Check if role has any permission in a given category
export function hasCategoryPermission(role, category) {
  return getInheritedPermissions(role).some((perm) => perm.startsWith(category));
}

// Check if user has specific permission
export function hasPermission(role, permission) {
  return can(role, permission);
}

// Get all available categories
export const PERMISSION_CATEGORIES = {
  'users': 'User Management',
  'settings': 'Settings',
  'audit': 'System Audit',
  'system': 'System Administration',
  'dashboard': 'Dashboard',
  'students': 'Student Management',
  'teachers': 'Teacher Management',
  'groups': 'Group Management',
  'schedules': 'Schedule Management',
  'attendance': 'Attendance',
  'memorization': 'Memorization',
  'tasmi': 'Tasmi (Testing)',
  'ummi': 'Ummi (Reading)',
  'reports': 'Reports',
  'portal': 'Portal Access'
};

// Get role description for UI
export function getRoleDescription(role) {
  const descriptions = {
    super_admin: 'Super Admin - Akses penuh ke seluruh sistem',
    admin: 'Admin - Akses ke semua modul kecuali pengguna & pengaturan sistem',
    teacher: 'Pengajar - Akses ke halaqah dan santri yang dibina',
    guardian: 'Wali Santri - Akses ke portal anaknya'
  };
  return descriptions[role] || 'Role tidak dikenal';
}
