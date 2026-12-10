// Referensi Al-Qur'an (114 surah, 30 juz) dan pemetaan (surah, ayat) -> indeks ayat absolut 0..6235.
// Indeks absolut membuat penghitungan capaian bebas hitung-ganda: setiap ayat hanya punya satu "tanggal pertama dihafal".
export async function loadQuran(db) {
  const surahs = (await db.prepare('SELECT id, name_latin, ayat_count FROM surahs ORDER BY id').all()).results;
  const byId = new Map(surahs.map((s) => [s.id, s]));
  const offsets = new Array(surahs.length + 2).fill(0); // offsets[s] = jumlah ayat sebelum surah s
  let acc = 0;
  for (const s of surahs) { offsets[s.id] = acc; acc += s.ayat_count; }
  const rows = (await db.prepare('SELECT juz, start_surah, start_ayah FROM juz_boundaries ORDER BY juz').all()).results;
  const juz = rows.map((j) => ({ juz: j.juz, start: offsets[j.start_surah] + j.start_ayah - 1 }));
  juz.forEach((j, i) => { j.end = i + 1 < juz.length ? juz[i + 1].start - 1 : acc - 1; j.size = j.end - j.start + 1; });
  return { surahs, byId, offsets, total: acc, juz, juzRows: rows };
}
