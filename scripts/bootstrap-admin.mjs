// Membuat Super Admin pertama. Password dibaca dari environment (BUKAN argumen) agar tidak masuk riwayat shell.
//
// Database lokal:
//   BOOTSTRAP_PASSWORD='...' node scripts/bootstrap-admin.mjs --username admin --name "Nama Anda" --db .dev/dev.sqlite
// Cloudflare D1 (cetak SQL, lalu jalankan):
//   BOOTSTRAP_PASSWORD='...' node scripts/bootstrap-admin.mjs --username admin --name "Nama Anda" > /tmp/bootstrap.sql
//   wrangler d1 execute rumah-tahfiz --remote --file /tmp/bootstrap.sql && shred -u /tmp/bootstrap.sql
//
// Aman dijalankan ulang: tidak membuat akun bila sudah ada Super Admin.
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../functions/_lib/crypto.js';
import { checkPasswordPolicy } from '../functions/_lib/auth.js';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const fail = (msg) => { console.error(`Error: ${msg}`); process.exit(1); };

const username = opt('username');
const name = opt('name');
const dbPath = opt('db');
const password = process.env.BOOTSTRAP_PASSWORD;

if (!username || !/^[a-zA-Z0-9._-]{3,50}$/.test(username)) fail('--username wajib (3-50 karakter: huruf, angka, titik, garis bawah, strip)');
if (!name || name.trim().length < 2 || name.length > 100) fail('--name wajib (2-100 karakter)');
if (!password) fail('Set environment BOOTSTRAP_PASSWORD');
const policy = checkPasswordPolicy(password, username);
if (policy) fail(policy);

const hash = await hashPassword(password); // iterasi default sama dengan runtime aplikasi
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sql = `INSERT INTO users (role_id, username, password_hash, full_name, must_change_password)
SELECT (SELECT id FROM roles WHERE code = 'super_admin'), ${q(username)}, ${q(hash)}, ${q(name.trim())}, 0
WHERE NOT EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'super_admin' AND u.deleted_at IS NULL);`;

if (!dbPath) {
  console.log(sql);
} else {
  const db = new DatabaseSync(dbPath);
  try {
    const info = db.prepare(sql).run();
    console.log(info.changes ? `Super Admin "${username}" dibuat.` : 'Dilewati: sudah ada Super Admin.');
  } catch (e) {
    fail(`${e.message} (apakah migration sudah diterapkan? jalankan "npm run dev" sekali untuk membuat database)`);
  }
}
