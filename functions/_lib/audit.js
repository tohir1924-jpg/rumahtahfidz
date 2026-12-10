// Audit log. Mengembalikan prepared statement agar dapat disertakan dalam db.batch() (atomik dengan perubahan datanya).
// JANGAN pernah memasukkan password atau token ke before/after.

// Gunakan entityId: LAST_ID tepat SETELAH statement INSERT entitas di dalam batch yang sama.
export const LAST_ID = Symbol('last_insert_rowid');

export function auditStmt(ctx, { action, entityType, entityId = null, before = null, after = null, reason = null, userId }) {
  const useLast = entityId === LAST_ID;
  // entityId juga boleh { sql, params }: subquery skalar untuk entitas yang dibuat dalam batch yang sama
  const sub = entityId && typeof entityId === 'object' ? entityId : null;
  return ctx.db
    .prepare(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, before_json, after_json, reason, ip, user_agent, created_at)
       VALUES (?,?,?,${useLast ? 'last_insert_rowid()' : sub ? `(${sub.sql})` : '?'},?,?,?,?,?,?)`,
    )
    .bind(
      userId === undefined ? ctx.user?.id ?? null : userId,
      action,
      entityType,
      ...(useLast ? [] : sub ? sub.params : [entityId]),
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      reason,
      ctx.ip,
      ctx.ua,
      ctx.nowIso,
    );
}
