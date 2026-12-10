// Router dan middleware API. Satu pintu masuk untuk semua endpoint /api/*:
// CSRF -> autentikasi -> penggantian password wajib -> permission -> handler.
import { AppError, errorResponse } from './http.js';
import { authenticate } from './auth.js';
import { can } from './permissions.js';
import { validateRole, requirePermission, requireCategoryPermission, requireRole, authorize } from './authorization.js';
import { clientIp, nowDate } from './util.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { teacherRoutes } from './routes/teachers.js';
import { groupRoutes } from './routes/groups.js';
import { studentRoutes } from './routes/students.js';
import { scheduleRoutes } from './routes/schedules.js';
import { attendanceRoutes } from './routes/attendance.js';
import { memorizationRoutes } from './routes/memorization.js';
import { ummiRoutes } from './routes/ummi.js';
import { ummiReportRoutes } from './routes/reports-ummi.js';
import { targetRoutes } from './routes/targets.js';
import { referenceRoutes } from './routes/reference.js';
import { reportRoutes } from './routes/reports.js';
import { portalRoutes } from './routes/portal.js';

function compile(routes) {
  return routes.map((r) => {
    const names = [];
    const source = r.path.replace(/:([a-z_]+)/g, (_, n) => { names.push(n); return '([^/]+)'; });
    return { ...r, names, re: new RegExp(`^${source}/?$`) };
  });
}

const ROUTES = compile([...authRoutes, ...userRoutes, ...dashboardRoutes, ...teacherRoutes, ...groupRoutes, ...studentRoutes, ...scheduleRoutes, ...attendanceRoutes, ...memorizationRoutes, ...ummiRoutes, ...targetRoutes, ...referenceRoutes, ...reportRoutes, ...ummiReportRoutes, ...portalRoutes]);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function checkCsrf(request, url) {
  if (SAFE_METHODS.has(request.method)) return;
  // Header kustom tidak dapat dikirim lintas-origin tanpa preflight; Origin diperiksa sebagai lapisan kedua
  if (request.headers.get('x-requested-with') !== 'rt-app') {
    throw new AppError(403, 'CSRF', 'Permintaan tidak valid');
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) throw new AppError(403, 'CSRF', 'Permintaan tidak valid');
}

export async function handleRequest(request, env) {
  try {
    if (!env?.DB) throw new AppError(500, 'CONFIG', 'Database belum dikonfigurasi');
    const url = new URL(request.url);

    const byPath = ROUTES.map((r) => ({ r, m: url.pathname.match(r.re) })).filter((x) => x.m);
    if (!byPath.length) throw new AppError(404, 'NOT_FOUND', 'Endpoint tidak ditemukan');
    const hit = byPath.find((x) => x.r.method === request.method);
    if (!hit) {
      throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Metode tidak diizinkan', undefined, {
        allow: byPath.map((x) => x.r.method).join(', '),
      });
    }
    const { r: route, m } = hit;

    checkCsrf(request, url);

    const now = nowDate(env);
    const ctx = {
      request, env, url, db: env.DB, now,
      nowIso: now.toISOString(),
      ip: clientIp(request),
      ua: (request.headers.get('user-agent') || '').slice(0, 255) || null,
      params: Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])),
      user: null,
      sessionId: null,
    };

    if (route.auth) {
      const auth = await authenticate(ctx);
      if (auth) { 
        ctx.user = auth.user; 
        ctx.sessionId = auth.sessionId; 
        // Enhanced role validation
        validateRole(ctx.user);
      }
      
      if (route.auth === true) {
        if (!ctx.user) throw new AppError(401, 'UNAUTHENTICATED', 'Silakan login terlebih dahulu');
        
        if (ctx.user.must_change_password && !route.allowPasswordChange) {
          throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Anda harus mengganti password terlebih dahulu');
        }
        
        // Enhanced permission checking
        if (route.perm) {
          if (!can(ctx.user.role, route.perm)) {
            throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini');
          }
        }
        
        // Role-based route authorization
        if (route.roles) {
          const roleHierarchy = {
            super_admin: 4,
            admin: 3,
            teacher: 2,
            guardian: 1
          };
          
          const userRoleLevel = roleHierarchy[ctx.user.role] || 0;
          const requiredRoleLevel = Math.max(...route.roles.map(role => roleHierarchy[role] || 0));
          
          if (userRoleLevel < requiredRoleLevel) {
            throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini');
          }
        }
      }
    }
    return await route.handler(ctx);
  } catch (e) {
    if (e instanceof AppError) return errorResponse(e);
    console.error('[api]', request.method, new URL(request.url).pathname, e);
    return errorResponse(new AppError(500, 'INTERNAL', 'Terjadi kesalahan pada server'));
  }
}
