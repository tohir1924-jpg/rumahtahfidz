// Scope data per role. Dipakai oleh setiap query yang membaca data santri/halaqah agar
// pengajar tidak pernah melihat data di luar halaqah miliknya, apa pun ID yang dikirim klien.
import { AppError } from './http.js';
import { ROLES } from './permissions.js';

/**
 * Mengembalikan fragmen WHERE untuk tabel halaqah_groups dengan alias `g`.
 * restricted=false berarti akses ke semua halaqah (admin/super admin).
 */
export async function getGroupScope(db, user) {
  if (user.role === 'super_admin' || user.role === 'admin') {
    return { where: '1=1', params: [], restricted: false };
  }
  
  if (user.role === 'teacher') {
    const t = await db
      .prepare('SELECT id FROM teachers WHERE user_id = ? AND deleted_at IS NULL AND is_active = 1')
      .bind(user.id)
      .first();
    // Akun ustaz yang belum ditautkan ke data pengajar tidak melihat apa pun (aman secara default)
    if (!t) return { where: '1=0', params: [], restricted: true, teacherId: null };
    return { where: 'g.teacher_id = ?', params: [t.id], restricted: true, teacherId: t.id };
  }
  
  if (user.role === 'guardian') {
    // Guardians can only see groups where they have children
    const g = await db
      .prepare(`
        SELECT DISTINCT g.id 
        FROM halaqah_groups g
        JOIN student_group_assignments a ON a.group_id = g.id AND a.end_date IS NULL
        JOIN students s ON s.id = a.student_id
        JOIN guardians child_guardian ON child_guardian.id = s.guardian_id
        WHERE child_guardian.user_id = ? AND g.deleted_at IS NULL AND g.is_active = 1
      `)
      .bind(user.id)
      .all();
    
    if (!g.results || g.results.length === 0) {
      return { where: '1=0', params: [], restricted: true, guardianId: null };
    }
    
    const groupIds = g.results.map(row => row.id);
    return { 
      where: `g.id IN (${groupIds.map(() => '?').join(',')})`, 
      params: groupIds, 
      restricted: true, 
      guardianId: user.id,
      groupIds: groupIds
    };
  }
  
  throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses');
}

/**
 * Mendapatkan scope untuk akses data santri
 */
export async function getStudentScope(db, user) {
  if (user.role === 'super_admin' || user.role === 'admin') {
    return { where: '1=1', params: [], restricted: false };
  }
  
  if (user.role === 'teacher') {
    const t = await db
      .prepare('SELECT id FROM teachers WHERE user_id = ? AND deleted_at IS NULL AND is_active = 1')
      .bind(user.id)
      .first();
    
    if (!t) return { where: '1=0', params: [], restricted: true, teacherId: null };
    
    return { 
      where: `
        s.id IN (
          SELECT a.student_id 
          FROM student_group_assignments a 
          JOIN halaqah_groups g ON g.id = a.group_id 
          WHERE g.teacher_id = ? AND a.end_date IS NULL
        )`,
      params: [t.id], 
      restricted: true, 
      teacherId: t.id 
    };
  }
  
  if (user.role === 'guardian') {
    // Wali hanya data anak sendiri: guardians.user_id = users.id (bukan user.id sebagai guardian.id).
    return { 
      where: 's.guardian_id IN (SELECT id FROM guardians WHERE user_id = ? AND deleted_at IS NULL)', 
      params: [user.id], 
      restricted: true, 
      guardianId: user.id 
    };
  }
  
  throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses');
}

/**
 * Mendapatkan scope untuk akses data pengajar
 */
export async function getTeacherScope(db, user) {
  if (user.role === 'super_admin' || user.role === 'admin') {
    return { where: '1=1', params: [], restricted: false };
  }
  
  if (user.role === 'teacher') {
    // Teachers can only see their own profile
    return { 
      where: 't.user_id = ?', 
      params: [user.id], 
      restricted: true, 
      teacherId: user.id 
    };
  }
  
  if (user.role === 'guardian') {
    // Guardians cannot access teacher data directly
    return { where: '1=0', params: [], restricted: true, guardianId: user.id };
  }
  
  throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses');
}

/**
 * Mendapatkan scope untuk akses data wali santri
 */
export async function getGuardianScope(db, user) {
  if (user.role === 'super_admin' || user.role === 'admin') {
    return { where: '1=1', params: [], restricted: false };
  }
  
  if (user.role === 'teacher') {
    // Teachers can see guardians of students in their groups
    return { 
      where: `
        g.id IN (
          SELECT a.group_id 
          FROM student_group_assignments a 
          JOIN halaqah_groups g ON g.id = a.group_id 
          WHERE g.teacher_id = ? AND a.end_date IS NULL
        )`,
      params: [user.id], 
      restricted: true, 
      teacherId: user.id 
    };
  }
  
  if (user.role === 'guardian') {
    // Guardians can only see their own profile
    return { 
      where: 'guardian.user_id = ?', 
      params: [user.id], 
      restricted: true, 
      guardianId: user.id 
    };
  }
  
  throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses');
}

/**
 * Mendapatkan scope untuk akses data presensi
 */
export async function getAttendanceScope(db, user) {
  if (user.role === 'super_admin' || user.role === 'admin') {
    return { where: '1=1', params: [], restricted: false };
  }
  
  if (user.role === 'teacher') {
    const t = await db
      .prepare('SELECT id FROM teachers WHERE user_id = ? AND deleted_at IS NULL AND is_active = 1')
      .bind(user.id)
      .first();
    
    if (!t) return { where: '1=0', params: [], restricted: true, teacherId: null };
    
    return { 
      where: 's.group_id IN (SELECT id FROM halaqah_groups WHERE teacher_id = ?)',
      params: [t.id], 
      restricted: true, 
      teacherId: t.id 
    };
  }
  
  if (user.role === 'guardian') {
    // Sesi absensi yang boleh dilihat wali = halaqah tempat anaknya kini ditempatkan.
    return { 
      where: `s.group_id IN (
        SELECT g.id FROM halaqah_groups g
        JOIN student_group_assignments a ON a.group_id = g.id AND a.end_date IS NULL
        JOIN students st ON st.id = a.student_id
        JOIN guardians gd ON gd.id = st.guardian_id
        WHERE gd.user_id = ? AND g.deleted_at IS NULL)`, 
      params: [user.id], 
      restricted: true, 
      guardianId: user.id 
    };
  }
  
  throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses');
}

/**
 * Validasi akses ke data spesifik berdasarkan ID
 */
export async function validateDataAccess(db, user, dataType, dataId) {
  let scope;
  
  switch (dataType) {
    case 'student':
      scope = await getStudentScope(db, user);
      break;
    case 'teacher':
      scope = await getTeacherScope(db, user);
      break;
    case 'group':
      scope = await getGroupScope(db, user);
      break;
    case 'attendance':
      scope = await getAttendanceScope(db, user);
      break;
    default:
      throw new AppError(400, 'INVALID_TYPE', 'Tipe data tidak valid');
  }
  
  if (!scope.restricted) {
    return true; // Admin can access everything
  }
  
  // Check if the specific data ID is within the allowed scope
  const count = await db.prepare(
    `SELECT COUNT(*) as c FROM ${dataType} WHERE id = ? AND ${scope.where}`
  ).bind(dataId, ...scope.params).first();
  
  return count.c > 0;
}
