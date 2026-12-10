// Dev server lokal TANPA wrangler: menjalankan router API yang sama dengan produksi di atas SQLite (node:sqlite)
// dan menyajikan /public lengkap dengan header dari public/_headers.
//   npm run dev            -> http://localhost:8788, database di .dev/dev.sqlite
// Ini bukan runtime Cloudflare; perilaku khusus Workers/D1 tetap harus diuji saat deploy.
import http from 'node:http';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { D1Adapter, applyMigrations, hasSchema } from './lib/d1-adapter.mjs';
import { handleRequest } from '../functions/_lib/app.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

// Parser minimal untuk blok "/*" pada public/_headers
export function loadGlobalHeaders(publicDir) {
  const file = join(publicDir, '_headers');
  if (!existsSync(file)) return {};
  const out = {};
  let inGlobal = false;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^\S/.test(line)) { inGlobal = line.trim() === '/*'; continue; }
    if (inGlobal && line.includes(':')) {
      const i = line.indexOf(':');
      out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
  }
  return out;
}

export async function createDevServer({ dbPath = join(root, '.dev', 'dev.sqlite'), port = 8788, publicDir = join(root, 'public'), insecureCookies = true } = {}) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new D1Adapter(dbPath);
  if (!hasSchema(db)) applyMigrations(db, join(root, 'migrations'));
  const env = { DB: db, INSECURE_COOKIES: insecureCookies ? '1' : '0' };
  const securityHeaders = loadGlobalHeaders(publicDir);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && k !== 'cf-connecting-ip') headers.set(k, Array.isArray(v) ? v.join(', ') : v);
        headers.set('cf-connecting-ip', req.socket.remoteAddress || '127.0.0.1'); // meniru Cloudflare; abaikan nilai dari klien
        const request = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
        const response = await handleRequest(request, env);
        res.statusCode = response.status;
        for (const [k, v] of response.headers) if (k !== 'set-cookie') res.setHeader(k, v);
        const cookies = response.headers.getSetCookie();
        if (cookies.length) res.setHeader('set-cookie', cookies);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      await serveStatic(url, res, publicDir, securityHeaders);
    } catch (e) {
      console.error(e);
      res.statusCode = 500;
      res.end('Internal Server Error');
    }
  });

  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { server, db, port: server.address().port, close: () => new Promise((r) => server.close(() => { db.close(); r(); })) };
}

async function serveStatic(url, res, publicDir, securityHeaders) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.statusCode = 400; return res.end('Bad Request'); }
  if (pathname.includes('\0')) { res.statusCode = 400; return res.end('Bad Request'); }
  const base = resolve(publicDir);
  let file = resolve(base, `.${normalize(pathname)}`);
  if (file !== base && !file.startsWith(base + sep)) { res.statusCode = 403; return res.end('Forbidden'); }
  let info = await stat(file).catch(() => null);
  if (info?.isDirectory()) { file = join(file, 'index.html'); info = await stat(file).catch(() => null); }
  if (!info && !extname(pathname)) { file = join(base, 'index.html'); info = await stat(file).catch(() => null); } // fallback SPA
  if (!info || file.endsWith('_headers')) { res.statusCode = 404; return res.end('Not Found'); }
  for (const [k, v] of Object.entries(securityHeaders)) res.setHeader(k, v);
  res.setHeader('content-type', MIME[extname(file)] || 'application/octet-stream');
  res.setHeader('cache-control', 'no-cache');
  res.end(await readFile(file));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 8788;
  const { port: p } = await createDevServer({ port });
  console.log(`Dev server: http://localhost:${p}  (database: .dev/dev.sqlite)`);
  console.log('Belum ada akun? Buat super admin: BOOTSTRAP_PASSWORD=... node scripts/bootstrap-admin.mjs --username admin --name "Nama Anda" --db .dev/dev.sqlite');
}
