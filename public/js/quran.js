// Referensi surah/juz dan pengaturan skala nilai dari server (di-cache selama sesi halaman).
import { api } from './api.js';

let cache = null;
export async function getQuran() {
  if (!cache) cache = await api('GET', '/reference/quran');
  return cache;
}
export const resetQuran = () => { cache = null; };
export const surahOptions = (q, blank) => [
  ...(blank ? [{ value: '', label: blank }] : []),
  ...q.surahs.map((s) => ({ value: String(s.id), label: `${s.id}. ${s.name_latin} (${s.ayat_count} ayat)` })),
];
export const surahName = (q, id) => q.surahs.find((s) => s.id === Number(id))?.name_latin || `Surah ${id}`;
