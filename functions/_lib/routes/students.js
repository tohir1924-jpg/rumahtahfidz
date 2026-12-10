// Data santri. Ustaz hanya melihat santri yang saat ini ditempatkan di halaqah miliknya (scope);
// santri di luar scope dijawab 404. Menulis data hanya untuk admin/super admin (students:write).
import { AppError, json, readJson } from '../http.js';
import { parse, validationError } from '../validate.js';
import { auditStmt, LAST_ID } from '../audit.js';
import { getGroupScope } from '../scope.js';
import { assertCapacity, capacityGuardStmt, currentAssignment, loadActiveGroup, moveStatements, runBatch } from '../assignments.js';
import { jakartaDate, likeEscape, parseId, queryInt } from '../util.js';

const PHONE = { type: 'string', max: 20, pattern: /^[0-9+\-\s()]{6,20}$/, patternMsg: 'Format nomor telepon tidak valid' };
const STATUSES = ['active', 'inactive', 'graduated'];

const RULES = {
  nis: { type: 'string', required: true, max: 30, pattern: /^[A-Za-z0-9._/-]+$/, patternMsg: 'Hanya huruf, angka, titik, garis bawah, strip, dan garis miring' },
  full_name: { type: 'string', required: true, min: 2, max: 100 },
  gender: { type: 'enum', required: true, values: ['L', 'P'] },
  birth_place: { type: 'string', max: 80 },
  birth_date: { type: 'date' },
  address: { type: 'string', max: 255 },
  start_date: { type: 'date' },
  notes: { type: 'string', max: 1000 },
  status: { type: 'enum', values: STATUSES },
  group_id: { type: 'int', min: 1 },
  guardian_id: { type: 'int', min: 1 },
  guardian_name: { type: 'string', min: 2, max: 100 },
  guardian_phone: PHONE,
  guardian_relationship: { type: 'string', max: 30 },
};

const COLS = `s.id, s.nis, s.full_name, s.gender, s.birth_place, s.birth_date, s.address, s.start_date, s.status, s.notes, s.photo_key,
  s.created_at, s.updated_at, gd.id AS guardian_id, gd.full_name AS guardian_name, gd.phone AS guardian_phone, gd.relationship AS guardian_relationship,
  g.id AS group_id, g.name AS group_name, a.start_date AS group_since, t.full_name AS teacher_name`;
const FROM = `FROM students s JOIN guardians gd ON gd.id = s.guardian_id
  LEFT JOIN student_group_assignments a ON a.student_id = s.id AND a.end_date IS NULL
  LEFT JOIN halaqah_groups g ON g.id = a.group_id AND g.deleted_at IS NULL
  LEFT JOIN teachers t ON t.id = g.teacher_id`;

const snap = (s) => ({
  nis: s.nis, full_name: s.full_name, gender: s.gender, birth_date: s.birth_date, status: s.status,
  start_date: s.start_date, group_id: s.group_id ?? null, guardian_id: s.guardian_id,
});

function validateDates(v, today) {
  const errors = {};
  if (v.birth_date && v.birth_date > today) errors.birth_date = 'Tanggal lahir tidak boleh di masa depan';
  if (v.birth_date && v.birth_date < '1900-01-01') errors.birth_date = 'Tanggal lahir tidak masuk akal';
  if (v.start_date && v.start_date > today) errors.start_date = 'Tanggal mulai tidak boleh di masa depan';
  if (Object.keys(errors).length) throw validationError(errors);
}

async function assertNisFree(db, nis, exceptId = 0) {
  const r = await db.prepare('SELECT id FROM students WHERE nis = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').bind(nis, exceptId).first();
  if (r) throw new AppError(409, 'CONFLICT', 'Nomor induk sudah dipakai santri lain', { nis: 'Nomor induk sudah dipakai' });
}

// Mengembalikan santri bila ada dalam scope pengguna; selain itu 404
async function findScoped(ctx, id) {
  const scope = await getGroupScope(ctx.db, ctx.user);
  const s = await ctx.db
    .prepare(`SELECT ${COLS} ${FROM} WHERE s.id = ? AND s.deleted_at IS NULL AND ${scope.restricted ? `g.id IS NOT NULL AND ${scope.where}` : '1=1'}`)
    .bind(id, ...(scope.restricted ? scope.params : []))
    .first();
  if (!s) throw new AppError(404, 'NOT_FOUND', 'Santri tidak ditemukan');
  return s;
}

async function buildFilter(ctx) {
  const q = ctx.url.searchParams;
  const search = (q.get('search') || '').trim().slice(0, 50);
  const status = q.get('status') || '';
  const groupRaw = q.get('group_id') || '';
  if (status && !STATUSES.includes(status)) throw validationError({ status: 'Pilihan tidak valid' });
  if (groupRaw && groupRaw !== 'none' && !/^\d{1,12}$/.test(groupRaw)) throw validationError({ group_id: 'Pilihan tidak valid' });

  const scope = await getGroupScope(ctx.db, ctx.user);
  const where = ['s.deleted_at IS NULL'];
  const params = [];
  if (scope.restricted) { where.push(`g.id IS NOT NULL AND ${scope.where}`); params.push(...scope.params); }
  if (search) {
    const like = `%${likeEscape(search)}%`;
    where.push(`(s.full_name LIKE ? ESCAPE '\\' OR s.nis LIKE ? ESCAPE '\\' OR gd.full_name LIKE ? ESCAPE '\\')`);
    params.push(like, like, like);
  }
  if (status) { where.push('s.status = ?'); params.push(status); }
  if (groupRaw === 'none') where.push('g.id IS NULL');
  else if (groupRaw) { where.push('g.id = ?'); params.push(Number(groupRaw)); }
  return { where: where.join(' AND '), params };
}

async function list(ctx) {
  const page = queryInt(ctx.url, 'page', { def: 1, min: 1, max: 100000 });
  const pageSize = queryInt(ctx.url, 'page_size', { def: 20, min: 1, max: 100 });
  const f = await buildFilter(ctx);
  const total = (await ctx.db.prepare(`SELECT COUNT(*) AS c ${FROM} WHERE ${f.where}`).bind(...f.params).first()).c;
  const rows = (
    await ctx.db
      .prepare(`SELECT ${COLS} ${FROM} WHERE ${f.where} ORDER BY s.full_name COLLATE NOCASE, s.id LIMIT ? OFFSET ?`)
      .bind(...f.params, pageSize, (page - 1) * pageSize)
      .all()
  ).results;
  return json({ items: rows, total, page, page_size: pageSize });
}

async function detail(ctx) {
  const s = await findScoped(ctx, parseId(ctx.params.id));
  const history = (
    await ctx.db
      .prepare(
        `SELECT a.id, a.group_id, g.name AS group_name, a.start_date, a.end_date
         FROM student_group_assignments a LEFT JOIN halaqah_groups g ON g.id = a.group_id
         WHERE a.student_id = ? ORDER BY a.start_date DESC, a.id DESC`,
      )
      .bind(s.id)
      .all()
  ).results;
  const siblings = (
    await ctx.db
      .prepare(`SELECT id, full_name FROM students WHERE guardian_id = ? AND id <> ? AND deleted_at IS NULL ORDER BY full_name COLLATE NOCASE`)
      .bind(s.guardian_id, s.id)
      .all()
  ).results;
  // Saudara hanya ditampilkan ke admin agar ustaz tidak melihat santri di luar halaqahnya
  return json({ ...s, assignment_history: history, siblings: ctx.user.role === 'teacher' ? [] : siblings });
}

async function create(ctx) {
  const v = parse(await readJson(ctx.request), RULES);
  const today = jakartaDate(ctx.now);
  validateDates(v, today);
  if (v.status && v.status !== 'active') throw validationError({ status: 'Santri baru harus berstatus aktif' });
  await assertNisFree(ctx.db, v.nis);

  const guardianStmts = [];
  let guardianExpr;
  if (v.guardian_id) {
    const gd = await ctx.db.prepare('SELECT id FROM guardians WHERE id = ? AND deleted_at IS NULL').bind(v.guardian_id).first();
    if (!gd) throw validationError({ guardian_id: 'Wali tidak ditemukan' });
    guardianExpr = v.guardian_id;
  } else {
    if (!v.guardian_name) throw validationError({ guardian_name: 'Nama orang tua/wali wajib diisi' });
    guardianStmts.push(
      ctx.db
        .prepare('INSERT INTO guardians (full_name, relationship, phone, created_at, updated_at) VALUES (?,?,?,?,?)')
        .bind(v.guardian_name, v.guardian_relationship, v.guardian_phone, ctx.nowIso, ctx.nowIso),
    );
    guardianExpr = null; // memakai last_insert_rowid()
  }

  let group = null;
  if (v.group_id) { group = await loadActiveGroup(ctx.db, v.group_id); assertCapacity(group, false); }

  const stmts = [
    ...guardianStmts,
    ctx.db
      .prepare(
        `INSERT INTO students (nis, full_name, gender, birth_place, birth_date, address, guardian_id, start_date, status, notes, created_at, updated_at)
         VALUES (?,?,?,?,?,?,${guardianExpr === null ? 'last_insert_rowid()' : '?'},?,'active',?,?,?)`,
      )
      .bind(v.nis, v.full_name, v.gender, v.birth_place, v.birth_date, v.address, ...(guardianExpr === null ? [] : [guardianExpr]), v.start_date ?? today, v.notes, ctx.nowIso, ctx.nowIso),
  ];
  const studentIdx = stmts.length - 1;
  stmts.push(auditStmt(ctx, { action: 'student.create', entityType: 'student', entityId: LAST_ID, after: { nis: v.nis, full_name: v.full_name, group_id: v.group_id ?? null } }));
  if (group) {
    stmts.push(...moveStatements(ctx, { student: { nis: v.nis }, current: null, groupId: group.id, today }), capacityGuardStmt(ctx.db, group.id));
  }
  const results = await runBatch(ctx.db, stmts);
  const id = results[studentIdx].meta.last_row_id;
  return json(await findScoped(ctx, id), 201);
}

async function update(ctx) {
  const id = parseId(ctx.params.id);
  const s = await findScoped(ctx, id);
  const v = parse(await readJson(ctx.request), RULES, { partial: true });
  if (!Object.keys(v).length) throw validationError({ _: 'Tidak ada data yang diubah' });
  const today = jakartaDate(ctx.now);
  validateDates(v, today);
  if (v.nis !== undefined) await assertNisFree(ctx.db, v.nis, id);

  const stmts = [];
  const cols = [];
  const params = [];
  for (const k of ['nis', 'full_name', 'gender', 'birth_place', 'birth_date', 'address', 'start_date', 'notes']) {
    if (v[k] !== undefined) { cols.push(`${k} = ?`); params.push(v[k]); }
  }

  // Wali: pindah ke wali lain (guardian_id) atau ubah data wali yang tertaut
  if (v.guardian_id !== undefined && v.guardian_id !== s.guardian_id) {
    if (v.guardian_id === null) throw validationError({ guardian_id: 'Wali wajib ada' });
    const gd = await ctx.db.prepare('SELECT id FROM guardians WHERE id = ? AND deleted_at IS NULL').bind(v.guardian_id).first();
    if (!gd) throw validationError({ guardian_id: 'Wali tidak ditemukan' });
    cols.push('guardian_id = ?'); params.push(v.guardian_id);
  } else if (v.guardian_name !== undefined || v.guardian_phone !== undefined || v.guardian_relationship !== undefined) {
    if (v.guardian_name === null) throw validationError({ guardian_name: 'Nama orang tua/wali wajib diisi' });
    const g = [];
    const gp = [];
    if (v.guardian_name !== undefined) { g.push('full_name = ?'); gp.push(v.guardian_name); }
    if (v.guardian_phone !== undefined) { g.push('phone = ?'); gp.push(v.guardian_phone); }
    if (v.guardian_relationship !== undefined) { g.push('relationship = ?'); gp.push(v.guardian_relationship); }
    g.push('updated_at = ?'); gp.push(ctx.nowIso);
    stmts.push(ctx.db.prepare(`UPDATE guardians SET ${g.join(', ')} WHERE id = ?`).bind(...gp, s.guardian_id));
  }

  // Status: nonaktif/lulus mengakhiri penempatan halaqah (riwayat tetap tersimpan)
  const newStatus = v.status ?? s.status;
  const current = await currentAssignment(ctx.db, id);
  let targetGroup = v.group_id !== undefined ? v.group_id : (current?.group_id ?? null);
  if (newStatus !== 'active') {
    if (v.group_id) throw validationError({ group_id: 'Santri nonaktif/lulus tidak dapat ditempatkan di halaqah' });
    targetGroup = null;
  }
  if (v.status !== undefined) { cols.push('status = ?'); params.push(v.status); }

  let group = null;
  if (targetGroup) {
    group = await loadActiveGroup(ctx.db, targetGroup);
    assertCapacity(group, current?.group_id === targetGroup);
  }
  if (cols.length) {
    cols.push('updated_at = ?'); params.push(ctx.nowIso);
    stmts.push(ctx.db.prepare(`UPDATE students SET ${cols.join(', ')} WHERE id = ?`).bind(...params, id));
  }
  stmts.push(...moveStatements(ctx, { student: { id }, current, groupId: targetGroup, today }));
  if (group && current?.group_id !== group.id) stmts.push(capacityGuardStmt(ctx.db, group.id));
  const after = { ...snap(s), ...Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('guardian_'))), group_id: targetGroup };
  const statusChanged = v.status !== undefined && v.status !== s.status;
  stmts.push(auditStmt(ctx, { action: statusChanged ? 'student.status_change' : 'student.update', entityType: 'student', entityId: id, before: snap(s), after }));
  await runBatch(ctx.db, stmts);
  return json(await findScoped(ctx, id));
}

async function remove(ctx) {
  const id = parseId(ctx.params.id);
  const s = await findScoped(ctx, id);
  const current = await currentAssignment(ctx.db, id);
  await ctx.db.batch([
    ...moveStatements(ctx, { student: { id }, current, groupId: null, today: jakartaDate(ctx.now) }),
    ctx.db.prepare('UPDATE students SET deleted_at = ?, updated_at = ? WHERE id = ?').bind(ctx.nowIso, ctx.nowIso, id),
    auditStmt(ctx, { action: 'student.delete', entityType: 'student', entityId: id, before: snap(s) }),
  ]);
  return json({ ok: true });
}

/* ---------- Export CSV ---------- */
const EXPORT_COLS = [
  ['nis', 'nis'], ['full_name', 'nama_lengkap'], ['gender', 'jenis_kelamin'], ['birth_place', 'tempat_lahir'], ['birth_date', 'tanggal_lahir'],
  ['address', 'alamat'], ['guardian_name', 'nama_wali'], ['guardian_phone', 'hp_wali'], ['start_date', 'tanggal_mulai'],
  ['group_name', 'halaqah'], ['teacher_name', 'ustaz'], ['status', 'status'], ['notes', 'catatan'],
];

// Mencegah CSV/formula injection di Excel: sel yang diawali = + - @ diberi awalan '
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function exportCsv(ctx) {
  const f = await buildFilter(ctx);
  const rows = (await ctx.db.prepare(`SELECT ${COLS} ${FROM} WHERE ${f.where} ORDER BY s.full_name COLLATE NOCASE, s.id LIMIT 5000`).bind(...f.params).all()).results;
  const lines = [EXPORT_COLS.map(([, h]) => h).join(',')];
  for (const r of rows) lines.push(EXPORT_COLS.map(([k]) => csvCell(r[k])).join(','));
  await auditStmt(ctx, { action: 'student.export', entityType: 'student', after: { rows: rows.length } }).run();
  return new Response(`﻿${lines.join('\r\n')}\r\n`, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="santri-${jakartaDate(ctx.now)}.csv"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

/* ---------- Import CSV (klien mengurai CSV menjadi baris JSON) ---------- */
const MAX_IMPORT_ROWS = 200;
const IMPORT_RULES = {
  nis: RULES.nis, full_name: RULES.full_name, gender: RULES.gender, birth_place: RULES.birth_place, birth_date: RULES.birth_date,
  address: RULES.address, start_date: RULES.start_date, notes: RULES.notes,
  guardian_name: { ...RULES.guardian_name, required: true }, guardian_phone: PHONE, guardian_relationship: RULES.guardian_relationship,
  group_name: { type: 'string', max: 80 },
};

function normalizeGender(g) {
  const s = String(g ?? '').trim().toLowerCase();
  if (['l', 'laki-laki', 'laki laki', 'laki'].includes(s)) return 'L';
  if (['p', 'perempuan', 'wanita'].includes(s)) return 'P';
  return g;
}

async function importRows(ctx) {
  const body = await readJson(ctx.request, 512 * 1024);
  if (!Array.isArray(body.rows) || body.rows.length === 0) throw validationError({ rows: 'Tidak ada baris untuk diimpor' });
  if (body.rows.length > MAX_IMPORT_ROWS) throw validationError({ rows: `Maksimal ${MAX_IMPORT_ROWS} baris per impor` });
  const dryRun = body.dry_run !== false; // aman secara default: hanya validasi kecuali dry_run === false

  const today = jakartaDate(ctx.now);
  const groups = (await ctx.db.prepare(
    `SELECT g.id, g.name, g.capacity, (SELECT COUNT(*) FROM student_group_assignments a WHERE a.group_id = g.id AND a.end_date IS NULL) AS members
     FROM halaqah_groups g WHERE g.deleted_at IS NULL AND g.is_active = 1`).all()).results;
  const groupByName = new Map(groups.map((g) => [g.name.toLowerCase(), { ...g }]));
  const existingNis = new Set((await ctx.db.prepare('SELECT nis FROM students WHERE deleted_at IS NULL').all()).results.map((r) => r.nis.toLowerCase()));
  const seenNis = new Set();

  const errors = [];
  const valid = [];
  body.rows.forEach((raw, i) => {
    const rowNo = i + 1;
    const fail = (field, message) => errors.push({ row: rowNo, field, message });
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fail(null, 'Baris tidak valid');
    let v;
    try {
      v = parse({ ...raw, gender: normalizeGender(raw.gender) }, IMPORT_RULES);
    } catch (e) {
      if (e instanceof AppError && e.details) { for (const [f, m] of Object.entries(e.details)) fail(f, m); return undefined; }
      throw e;
    }
    const before = errors.length;
    if (v.birth_date && (v.birth_date > today || v.birth_date < '1900-01-01')) fail('birth_date', 'Tanggal lahir tidak masuk akal');
    if (v.start_date && v.start_date > today) fail('start_date', 'Tanggal mulai tidak boleh di masa depan');
    const key = v.nis.toLowerCase();
    if (existingNis.has(key)) fail('nis', 'Nomor induk sudah ada di database');
    else if (seenNis.has(key)) fail('nis', 'Nomor induk ganda di dalam file');
    seenNis.add(key);
    let group = null;
    if (v.group_name) {
      group = groupByName.get(v.group_name.toLowerCase());
      if (!group) fail('group_name', `Halaqah "${v.group_name}" tidak ditemukan atau tidak aktif`);
      else if (group.members >= group.capacity) fail('group_name', `Halaqah "${group.name}" sudah penuh`);
      else group.members += 1;
    }
    if (errors.length === before) valid.push({ v, groupId: group?.id ?? null });
    return undefined;
  });

  const result = { total: body.rows.length, valid: valid.length, errors, committed: false, dry_run: dryRun };
  if (dryRun || errors.length) return json(result);

  // Komit semua-atau-tidak-sama-sekali. Wali dengan nama+HP sama dipakai ulang (saudara kandung).
  const stmts = [];
  const guardedGroups = new Set();
  for (const { v, groupId } of valid) {
    const phone = v.guardian_phone ?? '';
    stmts.push(
      ctx.db
        .prepare(
          `INSERT INTO guardians (full_name, relationship, phone, created_at, updated_at)
           SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM guardians WHERE full_name = ? COLLATE NOCASE AND IFNULL(phone,'') = ? AND deleted_at IS NULL)`,
        )
        .bind(v.guardian_name, v.guardian_relationship, v.guardian_phone, ctx.nowIso, ctx.nowIso, v.guardian_name, phone),
      ctx.db
        .prepare(
          `INSERT INTO students (nis, full_name, gender, birth_place, birth_date, address, guardian_id, start_date, status, notes, created_at, updated_at)
           VALUES (?,?,?,?,?,?,(SELECT id FROM guardians WHERE full_name = ? COLLATE NOCASE AND IFNULL(phone,'') = ? AND deleted_at IS NULL ORDER BY id LIMIT 1),?,'active',?,?,?)`,
        )
        .bind(v.nis, v.full_name, v.gender, v.birth_place, v.birth_date, v.address, v.guardian_name, phone, v.start_date ?? today, v.notes, ctx.nowIso, ctx.nowIso),
    );
    if (groupId) {
      stmts.push(...moveStatements(ctx, { student: { nis: v.nis }, current: null, groupId, today }));
      guardedGroups.add(groupId);
    }
  }
  for (const gid of guardedGroups) stmts.push(capacityGuardStmt(ctx.db, gid));
  stmts.push(auditStmt(ctx, { action: 'student.import', entityType: 'student', after: { rows: valid.length } }));
  await runBatch(ctx.db, stmts);
  return json({ ...result, committed: true });
}

export const studentRoutes = [
  { method: 'GET', path: '/api/students', auth: true, perm: 'students:read', handler: list },
  { method: 'POST', path: '/api/students', auth: true, perm: 'students:write', handler: create },
  { method: 'GET', path: '/api/students/export', auth: true, perm: 'students:read', handler: exportCsv },
  { method: 'POST', path: '/api/students/import', auth: true, perm: 'students:write', handler: importRows },
  { method: 'GET', path: '/api/students/:id', auth: true, perm: 'students:read', handler: detail },
  { method: 'PATCH', path: '/api/students/:id', auth: true, perm: 'students:write', handler: update },
  { method: 'DELETE', path: '/api/students/:id', auth: true, perm: 'students:write', handler: remove },
];

