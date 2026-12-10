// Ekspor dan pemulihan data (mode lokal/uji). Produksi: gunakan `wrangler d1 export` + D1 Time Travel (lihat README).
// Pemakaian:
//   node scripts/backup-restore.mjs export <berkas-db-sqlite> <folder-keluaran>
//   node scripts/backup-restore.mjs restore <folder-backup> <berkas-db-sqlite-tujuan>   (menimpa isi database tujuan)
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D1Adapter, applyMigrations } from './lib/d1-adapter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TABLES_SQL = "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%' ORDER BY name";
const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function exportDb(db, outDir) {
  mkdirSync(outDir, { recursive: true });
  const tables = (await db.prepare(TABLES_SQL).all()).results.map((r) => r.name);
  const manifest = { created_at: new Date().toISOString(), tables: {} };
  for (const t of tables) {
    const rows = (await db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all()).results;
    const text = JSON.stringify(rows);
    writeFileSync(join(outDir, `${t}.json`), text);
    manifest.tables[t] = { rows: rows.length, sha256: sha(text) };
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function verifyBackup(dir) {
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const problems = [];
  for (const [t, info] of Object.entries(m.tables)) {
    const p = join(dir, `${t}.json`);
    if (!existsSync(p)) { problems.push(`${t}: berkas hilang`); continue; }
    const text = readFileSync(p, 'utf8');
    if (sha(text) !== info.sha256) problems.push(`${t}: checksum tidak cocok`);
    if (JSON.parse(text).length !== info.rows) problems.push(`${t}: jumlah baris tidak cocok`);
  }
  return { manifest: m, problems };
}

export async function restoreDb(db, dir) {
  const { problems, manifest } = verifyBackup(dir);
  if (problems.length) throw new Error(`Backup rusak: ${problems.join('; ')}`);
  const tables = Object.keys(manifest.tables);
  await db.prepare('PRAGMA foreign_keys = OFF').run();
  for (const t of tables) await db.prepare(`DELETE FROM "${t}"`).run();
  for (const t of tables) {
    const rows = JSON.parse(readFileSync(join(dir, `${t}.json`), 'utf8'));
    for (const r of rows) {
      const cols = Object.keys(r);
      await db.prepare(`INSERT INTO "${t}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => r[c])).run();
    }
  }
  await db.prepare('PRAGMA foreign_keys = ON').run();
  return manifest;
}

// CLI
if (process.argv[1] === fileURLToPath(import.meta.url)) (async () => {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'export' && a && b) {
    if (!existsSync(resolve(a))) { console.error(`Database sumber tidak ditemukan: ${resolve(a)}`); process.exit(1); }
    const db = new D1Adapter(resolve(a));
    const m = await exportDb(db, resolve(b));
    console.log(`Ekspor selesai: ${Object.keys(m.tables).length} tabel → ${resolve(b)}`);
  } else if (cmd === 'restore' && a && b) {
    const db = new D1Adapter(resolve(b));
    applyMigrations(db, join(root, 'migrations'));
    await restoreDb(db, resolve(a));
    console.log(`Pemulihan selesai ke ${resolve(b)}`);
  } else {
    console.error('Pemakaian: backup-restore.mjs export|restore <sumber> <tujuan>');
    process.exit(2);
  }
})();
