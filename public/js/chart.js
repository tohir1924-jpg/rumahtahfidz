// Grafik batang SVG ringan (tanpa pustaka). Dibuat dengan createElementNS, tanpa innerHTML. Dapat diakses: role="img" + aria-label ringkasan.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};

// items: [{label, value(0-100|null), title}] -> batang persentase
export function barChart(items, { label = 'Grafik', height = 180 } = {}) {
  const W = Math.max(640, items.length * 36 + 50); const padL = 34; const padB = 26; const padT = 8;
  const plotH = height - padB - padT; const plotW = W - padL - 6; const step = plotW / Math.max(items.length, 1); const bw = Math.min(26, step * 0.7);
  const svg = el('svg', { viewBox: `0 0 ${W} ${height}`, class: 'chart', role: 'img', 'aria-label': label, preserveAspectRatio: 'xMinYMid meet' });
  for (const g of [0, 50, 100]) {
    const y = padT + plotH - (g / 100) * plotH;
    svg.append(el('line', { x1: padL, x2: W - 6, y1: y, y2: y, class: 'chart-grid' }), el('text', { x: padL - 4, y: y + 3, class: 'chart-axis', 'text-anchor': 'end' }, `${g}%`));
  }
  items.forEach((it, i) => {
    const x = padL + i * step + (step - bw) / 2;
    const v = it.value == null ? 0 : Math.max(0, Math.min(100, it.value)); const bh = (v / 100) * plotH;
    const bar = el('rect', { x, y: padT + plotH - bh, width: bw, height: Math.max(bh, it.value == null ? 0 : 1), rx: 3, class: `chart-bar${it.value != null && it.value < (it.alert ?? 0) ? ' low' : ''}` });
    bar.append(el('title', {}, it.title || `${it.label}: ${it.value == null ? '-' : `${it.value}%`}`));
    svg.append(bar, el('text', { x: x + bw / 2, y: height - 8, class: 'chart-axis', 'text-anchor': 'middle' }, it.label));
  });
  return svg;
}
