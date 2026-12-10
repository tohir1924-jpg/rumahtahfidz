// Adapter yang meniru API Cloudflare D1 (prepare/bind/first/all/run/batch) di atas node:sqlite.
// Dipakai untuk dev server lokal dan pengujian. TIDAK dipakai di produksi (produksi memakai binding D1 asli).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const RETURNS_ROWS = /^\s*(select|with|pragma)\b|\breturning\b/i;

function checkParams(params) {
  for (const p of params) {
    // D1 menolak undefined; boolean juga tidak dipakai di kode ini (gunakan 0/1)
    if (p === undefined) throw new Error('D1_TYPE_ERROR: undefined tidak dapat di-bind');
    if (typeof p === 'boolean') throw new Error('D1_TYPE_ERROR: boolean tidak didukung, gunakan 0/1');
  }
}

class Statement {
  constructor(sqlite, sql, params = []) { this.sqlite = sqlite; this.sql = sql; this.params = params; }
  bind(...params) { checkParams(params); return new Statement(this.sqlite, this.sql, params); }
  async first(col) {
    const row = this.sqlite.prepare(this.sql).get(...this.params);
    if (!row) return null;
    return col ? row[col] : { ...row };
  }
  async all() { return this._all(); }
  async run() { return this._run(); }
  _all() {
    const results = this.sqlite.prepare(this.sql).all(...this.params).map((r) => ({ ...r }));
    return { results, success: true, meta: { changes: 0 } };
  }
  _run() {
    const info = this.sqlite.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
  }
  _exec() { return RETURNS_ROWS.test(this.sql) ? this._all() : this._run(); }
}

export class D1Adapter {
  constructor(path = ':memory:') {
    this.sqlite = new DatabaseSync(path);
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
  }
  prepare(sql) { return new Statement(this.sqlite, sql); }
  // Atomik: semua berhasil atau semua dibatalkan (seperti D1 batch)
  async batch(statements) {
    this.sqlite.exec('BEGIN');
    try {
      const out = statements.map((s) => s._exec());
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      try { this.sqlite.exec('ROLLBACK'); } catch { /* sudah dibatalkan */ }
      throw e;
    }
  }
  exec(sql) { this.sqlite.exec(sql); }
  close() { this.sqlite.close(); }
}

export function applyMigrations(db, dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) db.exec(readFileSync(join(dir, f), 'utf8'));
  return files;
}

export function hasSchema(db) {
  return !!db.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get();
}
