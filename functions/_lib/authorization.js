// Enhanced Authorization Middleware
import { AppError } from './http.js';
import { ROLES, hasPermission, PERMISSION_CATEGORIES } from './permissions.js';
import { ensureValidRole } from './auth.js';

// Role validation middleware
export function validateRole(user) {
  if (!user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Silakan login terlebih dahulu');
  }
  
  ensureValidRole(user);
  return user;
}

// Permission checking middleware
export function requirePermission(permission) {
  return (user) => {
    if (!hasPermission(user.role, permission)) {
      throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini');
    }
    return user;
  };
}

// Category permission checking middleware
export function requireCategoryPermission(category) {
  return (user) => {
    if (!hasPermission(user.role, `${category}:read`)) {
      throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke kategori fitur ini');
    }
    return user;
  };
}

// Role-based access control middleware
export function requireRole(requiredRole) {
  return (user) => {
    const roleHierarchy = {
      super_admin: 4,
      admin: 3,
      teacher: 2,
      guardian: 1
    };
    
    if (roleHierarchy[user.role] < roleHierarchy[requiredRole]) {
      throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini');
    }
    return user;
  };
}

// Multi-level authorization middleware
export function authorize(...checks) {
  return (user) => {
    for (const check of checks) {
      if (typeof check === 'string') {
        requirePermission(check)(user);
      } else if (typeof check === 'function') {
        check(user);
      }
    }
    return user;
  };
}

// Admin-only access
export function requireAdmin() {
  return authorize(
    requireRole('admin'),
    requirePermission('dashboard:admin')
  );
}

// Staff-only access (admin and teachers)
export function requireStaff() {
  return authorize(
    (user) => {
      if (!['super_admin', 'admin', 'teacher'].includes(user.role)) {
        throw new AppError(403, 'FORBIDDEN', 'Hanya staf yang diizinkan mengakses fitur ini');
      }
    }
  );
}

// Guardian-only access
export function requireGuardian() {
  return authorize(
    requireRole('guardian')
  );
}

// Data ownership validation
export function validateDataOwnership(user, dataType, dataId = null) {
  // This will be enhanced based on specific data types
  if (user.role === 'super_admin' || user.role === 'admin') {
    return true; // Full access for admin roles
  }
  
  if (user.role === 'teacher') {
    // Teachers can only access data related to their groups
    // Additional validation needed in the specific route handlers
    return true;
  }
  
  if (user.role === 'guardian') {
    // Guardians can only access data related to their children
    // Additional validation needed in the specific route handlers
    return true;
  }
  
  return false;
}

// Permission checker for UI
export function getAvailablePermissions(user) {
  if (!user) return [];
  
  const permissions = {
    role: user.role,
    description: PERMISSION_CATEGORIES[user.role.split(':')[0]] || 'Access',
    permissions: hasPermission(user.role, 'all') ? Object.keys(PERMISSION_CATEGORIES) : 
      Object.keys(PERMISSION_CATEGORIES).filter(cat => hasPermission(user.role, `${cat}:read`)),
    canManageUsers: hasPermission(user.role, 'users:manage'),
    canManageSettings: hasPermission(user.role, 'settings:manage'),
    canViewDashboard: hasPermission(user.role, 'dashboard:view'),
    canViewReports: hasPermission(user.role, 'reports:read'),
    canAccessPortal: hasPermission(user.role, 'portal:view')
  };
  
  return permissions;
}