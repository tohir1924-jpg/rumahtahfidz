import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { org, mkStudent } from './master-helpers.mjs';
import { D1Adapter, applyMigrations } from '../scripts/lib/d1-adapter.mjs';
import { exportDb, restoreDb, verifyBackup } from '../scripts/backup-restore.mjs';

// fileURLToPath (bukan .pathname) agar path Windows dengan spasi tetap valid, sama seperti tests/helpers.mjs
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const counts = async (db) => {
  const out = {};
  for (const { name } of (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%'").all()).results) {
    out[name] = (await db.prepare(`SELECT COUNT(*) AS c FROM "${name}"`).first()).c;
  }
  return out;
};

test('backup: ekspor → pulihkan ke database kosong → isi identik (jumlah dan checksum)', async () => {
  const o = await org({ capacity: 5 });
  await mkStudent(o.admin, { group_id: o.gA.id, full_name: 'Backup Satu' });
  await mkStudent(o.admin, { group_id: o.gB.id, full_name: 'Backup Dua' });
  const dir = mkdtempSync(join(tmpdir(), 'rt-bak-'));
  try {
    const m = await exportDb(o.env.DB, dir);
    assert.equal(m.tables.students.rows, 2);
    assert.equal(verifyBackup(dir).problems.length, 0);

    const fresh = new D1Adapter(':memory:');
    applyMigrations(fresh, join(root, 'migrations'));
    await restoreDb(fresh, dir);
    assert.deepEqual(await counts(fresh), await counts(o.env.DB));
    const names = (await fresh.prepare('SELECT full_name FROM students ORDER BY id').all()).results.map((r) => r.full_name);
    assert.deepEqual(names, ['Backup Satu', 'Backup Dua']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('backup: berkas yang diubah terdeteksi (checksum) dan pemulihan ditolak', async () => {
  const o = await org({ capacity: 5 });
  await mkStudent(o.admin, { group_id: o.gA.id });
  const dir = mkdtempSync(join(tmpdir(), 'rt-bak-'));
  try {
    await exportDb(o.env.DB, dir);
    writeFileSync(join(dir, 'students.json'), readFileSync(join(dir, 'students.json'), 'utf8').replace('"active"', '"inactive"'));
    const { problems } = verifyBackup(dir);
    assert.ok(problems.some((p) => /students: checksum/.test(p)));
    const fresh = new D1Adapter(':memory:');
    applyMigrations(fresh, join(root, 'migrations'));
    await assert.rejects(() => restoreDb(fresh, dir), /Backup rusak/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
