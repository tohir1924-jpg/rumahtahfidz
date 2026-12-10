// Ruang lingkup portal wali (guardian). Wali hanya boleh membaca anak yang `guardian_id`-nya
// tertaut ke akunnya (guardians.user_id = users.id). Santri di luar itu -> 404 (bukan 403) agar
// keberadaan ID tidak bocor. ID dari klien tidak pernah dipercaya.
import { AppError } from './http.js';

export async function guardianIdFor(db, user) {
  const g = await db.prepare('SELECT id FROM guardians WHERE user_id = ? AND deleted_at IS NULL').bind(user.id).first();
  return g ? g.id : null;
}

// Muat satu santri bila termasuk anak wali yang login; selain itu 404.
export async function loadPortalStudent(ctx, id) {
  const gid = await guardianIdFor(ctx.db, ctx.user);
  if (!gid) throw new AppError(404, 'NOT_FOUND', 'Data santri tidak ditemukan');
  const s = await ctx.db
    .prepare(
      `SELECT s.id, s.nis, s.full_name, s.gender, s.birth_place, s.birth_date, s.status, s.start_date, s.notes,
              gd.full_name AS guardian_name, gd.relationship AS guardian_relationship,
              g.id AS group_id, g.name AS group_name, t.full_name AS teacher_name, a.start_date AS group_since
       FROM students s
       JOIN guardians gd ON gd.id = s.guardian_id
       LEFT JOIN student_group_assignments a ON a.student_id = s.id AND a.end_date IS NULL
       LEFT JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL
       LEFT JOIN teachers t ON t.id = g.teacher_id
       WHERE s.id = ? AND s.guardian_id = ? AND s.deleted_at IS NULL`)
    .bind(id, gid)
    .first();
  if (!s) throw new AppError(404, 'NOT_FOUND', 'Data santri tidak ditemukan');
  return s;
}
