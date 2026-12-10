// Memuat santri sesuai hak akses. Ustaz hanya santri yang kini berada di halaqah miliknya; di luar itu -> 404 (bukan 403).
import { AppError } from './http.js';
import { getGroupScope } from './scope.js';

// Fragmen JOIN/WHERE untuk membatasi baris berdasarkan santri (alias s) menurut scope pengguna
export const SCOPE_JOIN = `LEFT JOIN student_group_assignments a ON a.student_id = s.id AND a.end_date IS NULL
  LEFT JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL`;
export const scopeWhere = (scope) => (scope.restricted ? `g.id IS NOT NULL AND ${scope.where}` : '1=1');

export async function loadScopedStudent(ctx, id) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  const student = await ctx.db.prepare(
    `SELECT s.id, s.nis, s.full_name, s.status, g.id AS group_id, g.teacher_id AS group_teacher_id
     FROM students s ${SCOPE_JOIN} WHERE s.id = ? AND s.deleted_at IS NULL AND ${scopeWhere(scope)}`).bind(id, ...scope.params).first();
  if (!student) throw new AppError(404, 'NOT_FOUND', 'Santri tidak ditemukan');
  return { student, scope };
}
