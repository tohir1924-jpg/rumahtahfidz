#!/usr/bin/env node
// Auto-generate module MD docs in docs/knowledge_base/modules based on code exports
// Lightweight heuristic-based exporter detector for JS/TS
import { promises as fs } from 'fs';
import path from 'path';

const ROOT = path.resolve(process.cwd());
const MODULE_DOCS_DIR = path.join(ROOT, 'docs', 'knowledge_base', 'modules');

async function ensureDir(p) {
  try {
    await fs.mkdir(p, { recursive: true });
  } catch {}
}

function slugify(s) {
  return s
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

async function scanFiles(dir) {
  const results = [];
  const items = await fs.readdir(dir, { withFileTypes: true });
  for (const it of items) {
    const full = path.join(dir, it.name);
    if (it.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'build'].includes(it.name)) continue;
      const sub = await scanFiles(full);
      results.push(...sub);
    } else {
      const ext = path.extname(it.name).toLowerCase();
      if (!['.js', '.mjs', '.ts'].includes(ext)) continue;
      results.push(full);
    }
  }
  return results;
}

function extractExports(code) {
  const exports = new Set();
  // export function name(
  for (const m of code.matchAll(/export\s+function\s+([A-Za-z0-9_$]+)\s*\(/g)) {
    exports.add(m[1]);
  }
  // export const name =
  for (const m of code.matchAll(/export\s+const\s+([A-Za-z0-9_$]+)\s*=\s*/g)) {
    exports.add(m[1]);
  }
  // export class Name {
  for (const m of code.matchAll(/export\s+class\s+([A-Za-z0-9_$]+)\s+/g)) {
    exports.add(m[1]);
  }
  // export default function/const (optional)
  for (const m of code.matchAll(/export\s+default\s+(?:function|class|const)\s+([A-Za-z0-9_$]+)\s*/g)) {
    exports.add(m[1]);
  }
  return Array.from(exports);
}

async function renderModuleDoc(modulePath, exportsList) {
  const relPath = path.relative(ROOT, modulePath);
  const moduleDir = path.dirname(modulePath);
  // module id from path
  const moduleId = slugify(relPath.replace(/^modules\//, '')) || 'root_module';
  // language
  const ext = path.extname(modulePath).toLowerCase();
  const language = ext === '.ts' ? 'TypeScript' : 'JavaScript';
  // version from package.json if exists next to module, else main version
  let version = 'unknown';
  try {
    const pkgPath = path.join(moduleDir, 'package.json');
    const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
    if (pkg.version) version = pkg.version;
  } catch {}
  const exportsListStr = exportsList.join(', ');
  const template = `---
title: "${path.basename(modulePath)}"
module_id: "${moduleId}"
path: "${relPath}"
last_synced: "${new Date().toISOString()}"
hash: "auto-generated"
---

# ${path.basename(modulePath)}

Module path: ${relPath}

## Metadata
- Exports: ${exportsListStr}
- Language: ${language}
- Version: ${version}

## Summary of Logic
Auto-detected public API surface from source exports: ${exportsListStr}

## Public API / Functions
${exportsList.map(n => `- ${n}(...): unknown`).join('\n')}

## Dependencies
- (Auto-scanned) ${modulePath}

## References
- File: ${relPath}
`;
  await fs.writeFile(path.join(MODULE_DOCS_DIR, moduleId + '.md'), template, 'utf8');
}

async function main() {
  await ensureDir(MODULE_DOCS_DIR);
  const roots = [path.join(ROOT, 'modules'), path.join(ROOT, 'functions'), path.join(ROOT, 'src')];
  const allFiles = [];
  for (const r of roots) {
    try {
      const stat = await fs.stat(r);
      if (stat.isDirectory()) {
        const files = await scanFiles(r);
        allFiles.push(...files);
      }
    } catch {}
  }
  const moduleExportMap = new Map();
  for (const f of allFiles) {
    try {
      const code = await fs.readFile(f, 'utf8');
      const exports = extractExports(code);
      if (exports.length > 0) {
        moduleExportMap.set(f, exports);
      }
    } catch {}
  }
  // Generate docs per module file. Each module gets a module.md under modules/placeholder
  for (const [file, exportsList] of moduleExportMap) {
    await renderModuleDoc(file, exportsList);
  }
  console.log('Docs sync complete. Generated modules MD:', moduleExportMap.size);
}

main().catch(err => {
  console.error('Docs sync failed:', err);
  process.exit(1);
});
