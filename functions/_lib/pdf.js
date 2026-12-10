// Penulis PDF minimal tanpa dependensi (Workers/Node): font standar Helvetica (tanpa embed), teks, garis, kotak, tabel berpagina,
// batang progres, dan nomor halaman. Seluruh keluaran ASCII (karakter non-ASCII ditulis sebagai oktal WinAnsi), sehingga offset xref = panjang string.
const A4 = { w: 595.28, h: 841.89 };

// Lebar glyph Helvetica / Helvetica-Bold (AFM, per 1000 unit) untuk ASCII 32..126
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
const CP1252 = { '–': 0x96, '—': 0x97, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '…': 0x85, '€': 0x80 };

// Unicode -> kode byte WinAnsi (atau 63 '?')
function code(ch) {
  const c = ch.codePointAt(0);
  if (c >= 32 && c <= 126) return c;
  if (c >= 0xa0 && c <= 0xff) return c;
  return CP1252[ch] ?? (c === 9 || c === 10 ? 32 : 63);
}
const glyphW = (cd, bold) => (cd >= 32 && cd <= 126 ? (bold ? W_BOLD : W_REG)[cd - 32] : (bold ? 611 : 556));
export function textWidth(str, size, bold = false) {
  let w = 0;
  for (const ch of String(str)) w += glyphW(code(ch), bold);
  return (w * size) / 1000;
}
function pdfString(str) {
  let out = '(';
  for (const ch of String(str)) {
    const cd = code(ch);
    if (cd === 40 || cd === 41 || cd === 92) out += `\\${String.fromCharCode(cd)}`;
    else if (cd < 127 && cd >= 32) out += String.fromCharCode(cd);
    else out += `\\${cd.toString(8).padStart(3, '0')}`;
  }
  return `${out})`;
}
const num = (n) => (Math.round(n * 100) / 100).toString();
const rgb = (c) => c.map((v) => num(v / 255)).join(' ');

export const COLORS = { ink: [30, 41, 59], muted: [100, 116, 139], green: [4, 120, 87], greenLight: [209, 250, 229], line: [203, 213, 225], zebra: [244, 247, 246], warn: [180, 83, 9], white: [255, 255, 255], track: [226, 232, 240] };

export class Pdf {
  constructor({ title = 'Laporan', author = 'Rumah Tahfiz', headerLeft = '', footerLeft = '', landscape = false, margin = 40, created = new Date() } = {}) {
    this.title = title; this.author = author; this.headerLeft = headerLeft; this.footerLeft = footerLeft; this.created = created;
    this.W = landscape ? A4.h : A4.w; this.H = landscape ? A4.w : A4.h;
    this.margin = margin; this.pages = []; this.newPage();
  }

  get width() { return this.W - this.margin * 2; }

  newPage() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = this.margin + 18; // ruang header
    return this;
  }

  ensure(h) { if (this.y + h > this.H - this.margin - 14) this.newPage(); return this; }

  // y = jarak dari tepi atas halaman (garis dasar)
  text(x, y, str, { size = 10, bold = false, color = COLORS.ink, align = 'left' } = {}) {
    const w = align === 'left' ? 0 : textWidth(str, size, bold);
    const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(color)} rg ${num(px)} ${num(this.H - y)} Td ${pdfString(str)} Tj ET`);
    return this;
  }

  line(x1, y1, x2, y2, { width = 0.6, color = COLORS.line } = {}) {
    this.ops.push(`${num(width)} w ${rgb(color)} RG ${num(x1)} ${num(this.H - y1)} m ${num(x2)} ${num(this.H - y2)} l S`);
    return this;
  }

  rect(x, y, w, h, { fill, stroke } = {}) {
    const parts = [];
    if (fill) parts.push(`${rgb(fill)} rg`);
    if (stroke) parts.push(`${rgb(stroke)} RG 0.6 w`);
    parts.push(`${num(x)} ${num(this.H - y - h)} ${num(w)} ${num(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
    this.ops.push(parts.join(' '));
    return this;
  }

  wrap(str, maxW, size, bold = false) {
    const lines = [];
    for (const para of String(str ?? '').split(/\r?\n/)) {
      let cur = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const test = cur ? `${cur} ${word}` : word;
        if (textWidth(test, size, bold) <= maxW) { cur = test; continue; }
        if (cur) lines.push(cur);
        let piece = word;
        while (textWidth(piece, size, bold) > maxW && piece.length > 1) { // kata terlalu panjang: pecah
          let n = piece.length;
          while (n > 1 && textWidth(piece.slice(0, n), size, bold) > maxW) n -= 1;
          lines.push(piece.slice(0, n)); piece = piece.slice(n);
        }
        cur = piece;
      }
      lines.push(cur);
    }
    return lines.length ? lines : [''];
  }

  h1(str) { this.ensure(34); this.text(this.margin, this.y + 16, str, { size: 18, bold: true, color: COLORS.green }); this.y += 26; return this; }
  h2(str) {
    this.ensure(34);
    this.y += 8;
    this.text(this.margin, this.y + 11, str, { size: 12, bold: true, color: COLORS.green });
    this.line(this.margin, this.y + 16, this.margin + this.width, this.y + 16, { color: COLORS.green, width: 0.8 });
    this.y += 24; return this;
  }
  p(str, { size = 10, color = COLORS.ink, bold = false, gap = 4 } = {}) {
    for (const ln of this.wrap(str, this.width, size, bold)) { this.ensure(size + 4); this.text(this.margin, this.y + size, ln, { size, color, bold }); this.y += size + 4; }
    this.y += gap; return this;
  }
  spacer(n = 8) { this.y += n; return this; }

  kv(rows, { labelWidth = 110, size = 10 } = {}) {
    for (const [k, v] of rows) {
      const lines = this.wrap(v ?? '-', this.width - labelWidth, size, true);
      this.ensure(lines.length * (size + 3) + 2);
      this.text(this.margin, this.y + size, k, { size, color: COLORS.muted });
      lines.forEach((ln, i) => this.text(this.margin + labelWidth, this.y + size + i * (size + 3), ln, { size, bold: true }));
      this.y += lines.length * (size + 3) + 2;
    }
    return this;
  }

  // Batang progres: label kiri, nilai kanan, batang di bawah
  bar(label, valueText, percent, { color = COLORS.green } = {}) {
    this.ensure(30);
    this.text(this.margin, this.y + 9, label, { size: 9.5 });
    this.text(this.margin + this.width, this.y + 9, valueText, { size: 9.5, bold: true, align: 'right' });
    this.rect(this.margin, this.y + 14, this.width, 7, { fill: COLORS.track });
    const p = Math.max(0, Math.min(100, Number(percent) || 0));
    if (p > 0) this.rect(this.margin, this.y + 14, (this.width * p) / 100, 7, { fill: color });
    this.y += 28; return this;
  }

  // columns: [{ header, w (bobot), align }]; rows: array of array (string/number)
  table({ columns, rows, size = 8.5, totals = null, maxLines = 3 }) {
    const totalW = columns.reduce((a, c) => a + c.w, 0);
    const widths = columns.map((c) => (c.w / totalW) * this.width);
    const pad = 4; const lh = size + 2.5;
    const drawRow = (cells, { header = false, zebra = false, bold = false } = {}) => {
      const wrapped = cells.map((v, i) => {
        const lines = this.wrap(v ?? '', widths[i] - pad * 2, size, header || bold);
        if (lines.length > maxLines) { const cut = lines.slice(0, maxLines); cut[maxLines - 1] = `${cut[maxLines - 1].replace(/.{0,2}$/, '')}…`; return cut; }
        return lines;
      });
      const h = Math.max(...wrapped.map((l) => l.length)) * lh + pad * 2 - 1;
      if (this.y + h > this.H - this.margin - 14) { this.newPage(); if (!header) drawRow(columns.map((c) => c.header), { header: true }); }
      if (header) this.rect(this.margin, this.y, this.width, h, { fill: COLORS.greenLight });
      else if (zebra) this.rect(this.margin, this.y, this.width, h, { fill: COLORS.zebra });
      let x = this.margin;
      wrapped.forEach((lines, i) => {
        const al = columns[i].align || 'left';
        lines.forEach((ln, j) => {
          const tx = al === 'right' ? x + widths[i] - pad : al === 'center' ? x + widths[i] / 2 : x + pad;
          this.text(tx, this.y + pad + size + j * lh - 1, ln, { size, bold: header || bold, align: al });
        });
        x += widths[i];
      });
      this.line(this.margin, this.y + h, this.margin + this.width, this.y + h, { width: 0.4 });
      this.y += h;
    };
    this.ensure(30);
    drawRow(columns.map((c) => c.header), { header: true });
    rows.forEach((r, i) => drawRow(r.map((v) => (v === null || v === undefined ? '-' : String(v))), { zebra: i % 2 === 1 }));
    if (totals) drawRow(totals.map((v) => (v === null || v === undefined ? '' : String(v))), { bold: true });
    this.y += 6; return this;
  }

  finish() {
    const total = this.pages.length;
    this.pages.forEach((ops, i) => {
      this.ops = ops;
      this.text(this.margin, this.margin + 4, this.headerLeft, { size: 8.5, bold: true, color: COLORS.green });
      this.text(this.W - this.margin, this.margin + 4, this.title, { size: 8.5, color: COLORS.muted, align: 'right' });
      this.line(this.margin, this.margin + 9, this.W - this.margin, this.margin + 9, { color: COLORS.line });
      this.line(this.margin, this.H - this.margin, this.W - this.margin, this.H - this.margin, { color: COLORS.line });
      this.text(this.margin, this.H - this.margin + 11, this.footerLeft, { size: 8, color: COLORS.muted });
      this.text(this.W - this.margin, this.H - this.margin + 11, `Halaman ${i + 1} dari ${total}`, { size: 8, color: COLORS.muted, align: 'right' });
    });
    const objs = []; // index = nomor objek - 1
    objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    const kids = [];
    this.pages.forEach((ops, i) => {
      const contentNo = 5 + i * 2; const pageNo = 6 + i * 2;
      const stream = ops.join('\n');
      objs[contentNo - 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
      objs[pageNo - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.W)} ${num(this.H)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNo} 0 R >>`;
      kids.push(`${pageNo} 0 R`);
    });
    objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${total} >>`;
    const d = this.created;
    const pad2 = (n) => String(n).padStart(2, '0');
    const date = `D:${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
    objs.push(`<< /Title ${pdfString(this.title)} /Author ${pdfString(this.author)} /Creator (Rumah Tahfiz Management System) /CreationDate (${date}) >>`);
    let out = '%PDF-1.4\n%âãÏÓ\n'; // komentar biner (dalam ASCII-safe: dikodekan Latin-1 di bawah)
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff; // Latin-1: 1 karakter = 1 byte
    return bytes;
  }
}
