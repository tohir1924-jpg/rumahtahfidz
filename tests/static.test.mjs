// Pemeriksaan statis frontend: semua impor terselesaikan, tidak ada innerHTML, rute & navigasi konsisten, CSP ketat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const jsFiles = walk(join(pub, 'js'));

test('semua modul JS dapat di-parse (sintaks valid)', async () => {
  const { execFileSync } = await import('node:child_process');
  for (const f of jsFiles) execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
});

test('semua import relatif menunjuk file yang ada, dan nama yang diimpor memang diekspor', () => {
  for (const f of jsFiles) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/import\s*(?:\{([^}]*)\}\s*from\s*)?['"](\.[^'"]+)['"]/g)) {
      const target = resolve(dirname(f), m[2]);
      assert.ok(existsSync(target), `${f}: impor ${m[2]} tidak ditemukan`);
      if (m[1]) {
        const exported = readFileSync(target, 'utf8');
        for (const name of m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
          const re = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`);
          assert.ok(re.test(exported), `${f}: ${name} tidak diekspor oleh ${m[2]}`);
        }
      }
    }
  }
});

test('tidak ada innerHTML/outerHTML/insertAdjacentHTML/eval/document.write (anti XSS)', () => {
  for (const f of jsFiles) {
    const src = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, ''); // abaikan komentar baris
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(src), `${f} memakai API berbahaya`);
  }
});

test('tidak ada style inline berbentuk string (diblokir CSP) dan tidak ada replaceChildren/append dengan array atau ternary null', () => {
  for (const f of jsFiles) {
    const src = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/style:\s*['"`]/.test(src), `${f}: atribut style string`);
    assert.ok(!/setAttribute\(\s*['"]style['"]/.test(src), `${f}: setAttribute('style')`);
    // replaceChildren() bawaan tidak meratakan array => gunakan mount()
    assert.ok(!/replaceChildren\([^)]*\.map\(/.test(src), `${f}: replaceChildren dengan .map`);
  }
});

test('setiap halaman terdaftar punya file dengan export render(); navigasi hanya menunjuk halaman terdaftar', async () => {
  const { PAGES } = await import('../public/js/pages.js');
  const { NAV } = await import('../public/js/nav.js');
  for (const [path, p] of Object.entries(PAGES)) {
    const file = join(pub, 'js', 'pages', `${path.slice(1)}.js`);
    assert.ok(existsSync(file), `halaman ${path} tidak punya file`);
    assert.match(readFileSync(file, 'utf8'), /export\s+async\s+function\s+render\(/, `${path} tanpa render()`);
    assert.ok(p.title);
  }
  for (const n of NAV) assert.ok(PAGES[n.path], `menu ${n.path} tidak punya halaman`);
});

test('izin yang dirujuk halaman ada di daftar permission server', async () => {
  const { PAGES } = await import('../public/js/pages.js');
  const { ALL_PERMISSIONS } = await import('../functions/_lib/permissions.js');
  for (const p of Object.values(PAGES)) if (p.perm) assert.ok(ALL_PERMISSIONS.includes(p.perm), p.perm);
});

test('ikon yang dipakai terdaftar', () => {
  const icons = readFileSync(join(pub, 'js', 'icons.js'), 'utf8');
  for (const f of jsFiles) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bicon\('([a-z]+)'/g)) assert.ok(new RegExp(`\\b${m[1]}:`).test(icons), `ikon "${m[1]}" tidak ada (${f})`);
    for (const m of readFileSync(f, 'utf8').matchAll(/icon:\s*'([a-z]+)'/g)) assert.ok(new RegExp(`\\b${m[1]}:`).test(icons), `ikon "${m[1]}" tidak ada (${f})`);
  }
});

test('index.html: semua aset lokal ada; tidak ada skrip/gaya inline atau sumber eksternal', () => {
  const html = readFileSync(join(pub, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:href|src)="(\/[^"]+)"/g)) assert.ok(existsSync(join(pub, m[1])), `aset hilang: ${m[1]}`);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'skrip inline dilarang CSP');
  assert.ok(!/style="/.test(html));
  assert.ok(!/https?:\/\//.test(html), 'tidak boleh memuat sumber eksternal');
});

test('_headers: CSP ketat tanpa unsafe-inline/eval dan frame-ancestors none', () => {
  const hdr = readFileSync(join(pub, '_headers'), 'utf8');
  assert.match(hdr, /Content-Security-Policy: .*default-src 'self'/);
  assert.match(hdr, /frame-ancestors 'none'/);
  assert.ok(!/unsafe-eval/.test(hdr));
  assert.ok(!/script-src[^;]*unsafe-inline/.test(hdr));
  assert.match(hdr, /Strict-Transport-Security/);
});
test('field() dipakai lewat properti .el (bukan .node) di semua halaman', () => {
  for (const f of jsFiles) {
    const src = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/\.node\b/.test(src), `${f}: memakai .node (field() mengekspos .el)`);
  }
});

