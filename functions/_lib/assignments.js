// Penempatan santri ke halaqah. Aturan: satu santri = satu penempatan aktif (end_date NULL), riwayat dipertahankan.
// Kapasitas dijaga dua lapis: pra-cek (pesan ramah) dan statement penjaga di akhir batch yang membatalkan SEMUA
// perubahan bila kapasitas terlampaui (lihat migration 0003_batch_guard).
import { AppError } from './http.js';

export function prevDay(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function loadActiveGroup(db, groupId, field = 'group_id') {
  const g = await db
    .prepare(
      `SELECT g.id, g.name, g.capacity, g.teacher_id,
              (SELECT COUNT(*) FROM student_group_assignments a WHERE a.group_id = g.id AND a.end_date IS NULL) AS members
       FROM halaqah_groups g WHERE g.id = ? AND g.deleted_at IS NULL AND g.is_active = 1`,
    )
    .bind(groupId)
    .first();
  if (!g) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { [field]: 'Halaqah tidak ditemukan atau tidak aktif' });
  return g;
}

export async function currentAssignment(db, studentId) {
  return db
    .prepare('SELECT id, group_id, start_date FROM student_group_assignments WHERE student_id = ? AND end_date IS NULL')
    .bind(studentId)
    .first();
}

// Pra-cek kapasitas. Santri yang sudah berada di halaqah tujuan tidak dihitung dua kali.
export function assertCapacity(group, alreadyInGroup, field = 'group_id') {
  if (!alreadyInGroup && group.members >= group.capacity) {
    throw new AppError(409, 'CAPACITY_FULL', `Halaqah "${group.name}" sudah penuh (${group.members}/${group.capacity})`, { [field]: 'Kapasitas halaqah penuh' });
  }
}

// Statement penjaga: gagal (dan membatalkan batch) bila jumlah anggota aktif melebihi kapasitas.
export function capacityGuardStmt(db, groupId) {
  return db
    .prepare(
      `INSERT INTO _guard (reason) SELECT 'capacity_full'
       WHERE (SELECT COUNT(*) FROM student_group_assignments WHERE group_id = ? AND end_date IS NULL)
           > (SELECT capacity FROM halaqah_groups WHERE id = ?)`,
    )
    .bind(groupId, groupId);
}

/**
 * Statement untuk memindahkan santri ke groupId (atau mengeluarkannya bila groupId = null).
 * student: { id } untuk santri yang sudah ada, atau { nis } untuk santri yang dibuat di batch yang sama.
 * current: hasil currentAssignment() (boleh null). today: 'YYYY-MM-DD' (zona Jakarta).
 * Untuk tujuan halaqah, panggil juga capacityGuardStmt() di akhir batch.
 */
export function moveStatements(ctx, { student, current, groupId, today }) {
  const { db } = ctx;
  const stmts = [];
  if (current && current.group_id === groupId) return stmts;

  if (current) {
    if (groupId === null) {
      // Dikeluarkan pada hari yang sama dengan penempatan: tidak ada riwayat berarti, hapus barisnya
      stmts.push(
        current.start_date >= today
          ? db.prepare('DELETE FROM student_group_assignments WHERE id = ?').bind(current.id)
          : db.prepare('UPDATE student_group_assignments SET end_date = ?, updated_at = ? WHERE id = ?').bind(prevDay(today), ctx.nowIso, current.id),
      );
      return stmts;
    }
    if (current.start_date >= today) {
      // Koreksi di hari yang sama: ubah halaqah pada baris yang sama
      stmts.push(db.prepare('UPDATE student_group_assignments SET group_id = ?, updated_at = ? WHERE id = ?').bind(groupId, ctx.nowIso, current.id));
      return stmts;
    }
    stmts.push(db.prepare('UPDATE student_group_assignments SET end_date = ?, updated_at = ? WHERE id = ?').bind(prevDay(today), ctx.nowIso, current.id));
  }
  if (groupId === null) return stmts;

  const idExpr = student.id !== undefined ? '?' : '(SELECT id FROM students WHERE nis = ? COLLATE NOCASE AND deleted_at IS NULL)';
  stmts.push(
    db
      .prepare(
        `INSERT INTO student_group_assignments (student_id, group_id, start_date, created_by, created_at, updated_at)
         VALUES (${idExpr}, ?, ?, ?, ?, ?)`,
      )
      .bind(student.id ?? student.nis, groupId, today, ctx.user?.id ?? null, ctx.nowIso, ctx.nowIso),
  );
  return stmts;
}

// Menjalankan batch; pelanggaran kapasitas dari penjaga dipetakan ke 409 (seluruh batch sudah dibatalkan).
export async function runBatch(db, stmts) {
  try {
    return await db.batch(stmts);
  } catch (e) {
    if (String(e.message).includes('capacity_full')) {
      throw new AppError(409, 'CAPACITY_FULL', 'Kapasitas halaqah penuh', { group_id: 'Kapasitas halaqah penuh' });
    }
    throw e;
  }
}
