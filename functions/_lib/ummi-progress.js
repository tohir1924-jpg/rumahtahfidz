// Progres jalur MENGAJI (Ummi): Jilid 1..6 lalu Al-Qur'an.
// Berbeda dari hafalan yang menghitung ayat unik, di sini progres diukur per LEVEL:
//   * level selesai bila halaman yang sudah dibaca menutupi seluruh page_count level itu;
//   * "level sekarang" = level pertama yang belum selesai (atau Al-Qur'an bila semua jilid tuntas);
//   * halaman dihitung unik (union rentang) agar menyetorkan ulang halaman yang sama tidak menambah progres.
// Catatan: berbeda dengan hafalan, catatan berstatus 'ulang' TETAP dihitung sebagai halaman sudah dibaca
// (santri memang sudah membaca halaman itu), tetapi tidak memindahkan level; kelulusan level ditentukan
// oleh tercakupnya seluruh halaman level tersebut.

const LEVEL_ORDER = ['jilid_1', 'jilid_2', 'jilid_3', 'jilid_4', 'jilid_5', 'jilid_6', 'al_quran'];

// Gabungkan rentang [start,end] menjadi daftar interval unik yang sudah diurutkan.
export function mergeRanges(ranges) {
  const list = ranges.filter((r) => r && r[0] >= 1 && r[1] >= r[0]).map((r) => [r[0], r[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of list) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + 1) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

// Jumlah halaman unik yang tercakup oleh interval gabungan, dibatasi maksimal `limit`.
export function coveredPages(merged, limit = null) {
  let n = 0;
  for (const [s, e] of merged) {
    const hi = limit == null ? e : Math.min(e, limit);
    if (hi >= s) n += hi - s + 1;
  }
  return n;
}

// Hitung progres Ummi dari baris ummi_records (kolom: level_code, page_start, page_end, record_date).
// levels: [{ code, label, order_no, page_count }] terurut.
export function ummiProgress(rows, levels, { from = null, to = null } = {}) {
  const inWin = (d) => (from === null || d >= from) && (to === null || d <= to);
  const byLevel = new Map();
  for (const r of rows) {
    if (!inWin(r.record_date)) continue;
    if (!byLevel.has(r.level_code)) byLevel.set(r.level_code, []);
    byLevel.get(r.level_code).push([r.page_start, r.page_end]);
  }
  // Halaman yang sudah dibaca sepanjang waktu (tanpa batas periode) untuk menentukan level selesai.
  const everByLevel = new Map();
  for (const r of rows) {
    if (to !== null && r.record_date > to) continue;
    if (!everByLevel.has(r.level_code)) everByLevel.set(r.level_code, []);
    everByLevel.get(r.level_code).push([r.page_start, r.page_end]);
  }

  const levelRows = [];
  let current = null;
  for (const lv of levels) {
    const everMerged = mergeRanges(everByLevel.get(lv.code) || []);
    const everPages = coveredPages(everMerged, lv.page_count);
    // Al-Qur'an (page_count null) tidak punya target halaman: dianggap tuntas bila sudah ada catatan.
    const done = lv.page_count != null ? everPages >= lv.page_count : everPages > 0;
    const periodMerged = mergeRanges(byLevel.get(lv.code) || []);
    const periodPages = coveredPages(periodMerged);
    const row = {
      code: lv.code, label: lv.label, order_no: lv.order_no,
      page_count: lv.page_count, pages_read: everPages,
      percent: lv.page_count ? Math.min(100, Math.round((everPages / lv.page_count) * 1000) / 10) : null,
      done, period_pages: periodPages,
    };
    levelRows.push(row);
    if (current === null && !done) current = row;
  }
  // Semua jilid tuntas -> level sekarang adalah Al-Qur'an (bila ada).
  const currentLevel = current || levelRows[levelRows.length - 1] || null;

  // Jilid selesai = berurutan dari awal; berhenti pada level pertama yang belum tuntas.
  let passed = 0;
  for (const row of levelRows) {
    if (!row.done) break;
    passed += 1;
  }

  const periodPages = levelRows.reduce((n, r) => n + r.period_pages, 0);
  return {
    levels: levelRows,
    current: currentLevel ? { code: currentLevel.code, label: currentLevel.label, order_no: currentLevel.order_no,
      page_count: currentLevel.page_count, pages_read: currentLevel.pages_read, percent: currentLevel.percent } : null,
    levels_passed: passed,
    period_pages: periodPages,
    finished: passed === levelRows.length,
  };
}
