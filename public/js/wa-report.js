// Laporan ke wali via WhatsApp click-to-chat (gratis, tanpa WA Business API).
// Logika murni agar bisa dites: normalisasi nomor, penyusunan pesan, URL wa.me.
// Pesan hanya berisi data santri itu sendiri; data sensitif (NIK, alamat,
// tanggal lahir) sengaja tidak pernah disertakan.
import { fmtDate, STATUS_LABEL } from './format.js';

// '0812-3456-7890' / '+62 812…' / '62812…' -> '6281234567890'; tidak valid -> null.
export function normalizeWaNumber(phone) {
  if (!phone) return null;
  let digits = String(phone).replace(/[^\d]/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `62${digits}`;
  if (!/^628\d{7,12}$/.test(digits)) return null; // hanya nomor seluler (08xx)
  return digits;
}

export function waMeUrl(phone, message) {
  const number = normalizeWaNumber(phone);
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

// progress: respons /progress/students/:id; attendance: respons
// /attendance/students/:id. Keduanya boleh null bila izin/data tidak ada.
export function buildWaReportMessage({ student, institutionName = 'Rumah Tahfidz', progress = null, attendance = null, note = '' }) {
  const lines = [
    'Assalamu’alaikum warahmatullahi wabarakatuh.',
    '',
    `Berikut laporan perkembangan ananda *${student.full_name}*${student.group_name ? ` (halaqah ${student.group_name})` : ''}:`,
  ];
  if (progress?.memorized) {
    const m = progress.memorized;
    lines.push('', '*Hafalan*',
      `Total hafalan: ${m.ayat} ayat (${String(m.juz).replace('.', ',')} juz, ${m.surah_complete} surah tuntas).`);
    if (progress.last_ziyadah) {
      const z = progress.last_ziyadah;
      lines.push(`Setoran terakhir: ${z.surah_name} ayat ${z.ayah_start}–${z.ayah_end} (${fmtDate(z.record_date)}).`);
    }
    if (progress.last_30_days) {
      const d = progress.last_30_days;
      lines.push(`30 hari terakhir: ${d.ziyadah} ziyadah, ${d.murajaah} murajaah, ${d.tasmi} tasmi'.`);
    }
  }
  if (attendance?.summary?.total) {
    const s = attendance.summary;
    lines.push('', '*Absensi*',
      `Kehadiran ${s.present_percent}% dari ${s.total} sesi (${['hadir', 'terlambat', 'izin', 'sakit', 'alpa'].map((k) => `${STATUS_LABEL[k]} ${s[k]}`).join(', ')}).`);
  }
  if (note.trim()) lines.push('', '*Catatan*', note.trim());
  lines.push('', 'Terima kasih atas perhatian dan pendampingan Bapak/Ibu di rumah.',
    'Wassalamu’alaikum warahmatullahi wabarakatuh.', '', `— ${institutionName}`);
  return lines.join('\n');
}
