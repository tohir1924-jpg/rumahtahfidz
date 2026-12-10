// Pembuat berkas laporan (XLSX dan PDF) dari data laporan JSON. Bahasa Indonesia, ramah dibaca orang tua.
import { buildXlsx } from './xlsx.js';
import { Pdf, COLORS } from './pdf.js';

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const idDate = (ymd) => (ymd ? `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}` : '-');
const periodText = (p) => `${idDate(p.from)} – ${idDate(p.to)}`;
const pct = (v) => (v === null || v === undefined ? '-' : `${String(v).replace('.', ',')}%`);
const dec = (v) => String(v).replace('.', ',');
const score = (v, scale) => (v === null || v === undefined ? '-' : `${v}${scale === '1-5' ? ' / 5' : ''}`);
const STATUS = { hadir: 'Hadir', izin: 'Izin', sakit: 'Sakit', alpa: 'Alpa', terlambat: 'Terlambat' };
const EVAL = { lancar: 'Lancar', cukup: 'Cukup', perlu_diulang: 'Perlu diulang' };

export const reportMeta = (ctx, appName) => ({
  appName, created: ctx.now, printedBy: ctx.user.full_name || ctx.user.username,
  footer: `Dicetak ${idDate(ctx.today)} oleh ${ctx.user.full_name || ctx.user.username}`,
});

/* ---------------- Kehadiran ---------------- */
export function attendanceXlsx(d, meta) {
  return buildXlsx([
    {
      name: 'Kehadiran', title: 'Laporan Kehadiran Santri',
      notes: [`Periode: ${periodText(d.period)}`, `Halaqah: ${d.group ? d.group.name : 'Semua halaqah'}`,
        `Persentase hadir = (hadir + terlambat) / seluruh catatan. Di bawah ${d.alert_pct}% ditandai "Perlu perhatian".`],
      columns: [{ header: 'NIS', width: 12 }, { header: 'Nama santri', width: 30 }, { header: 'Halaqah', width: 22 },
        { header: 'Hadir', width: 9, kind: 'int' }, { header: 'Terlambat', width: 11, kind: 'int' }, { header: 'Izin', width: 8, kind: 'int' },
        { header: 'Sakit', width: 8, kind: 'int' }, { header: 'Alpa', width: 8, kind: 'int' }, { header: 'Total', width: 9, kind: 'int' },
        { header: '% Hadir', width: 10, kind: 'percent' }, { header: 'Status', width: 18 }],
      rows: d.rows.map((r) => [r.nis, r.full_name, r.group_name, r.hadir, r.terlambat, r.izin, r.sakit, r.alpa, r.total, r.present_percent, r.needs_attention ? 'Perlu perhatian' : '']),
      totals: ['', `Total (${d.rows.length} santri, ${d.sessions} sesi)`, '', d.totals.hadir, d.totals.terlambat, d.totals.izin, d.totals.sakit, d.totals.alpa, d.totals.total, d.totals.present_percent, ''],
    },
    {
      name: 'Per tanggal', title: 'Kehadiran per Tanggal', notes: [`Periode: ${periodText(d.period)}`],
      columns: [{ header: 'Tanggal', width: 16 }, { header: 'Jumlah catatan', width: 16, kind: 'int' }, { header: 'Hadir + terlambat', width: 18, kind: 'int' }, { header: '% Hadir', width: 10, kind: 'percent' }],
      rows: d.series.map((s) => [s.date, s.total, s.present, s.present_percent]),
    },
  ], { title: 'Laporan Kehadiran', creator: meta.appName, created: meta.created });
}

export function attendancePdf(d, meta) {
  const pdf = new Pdf({ title: 'Laporan Kehadiran', headerLeft: meta.appName, footerLeft: meta.footer, landscape: true, created: meta.created, author: meta.printedBy });
  pdf.h1('Laporan Kehadiran Santri');
  pdf.kv([['Periode', periodText(d.period)], ['Halaqah', d.group ? d.group.name : 'Semua halaqah'], ['Ringkasan', `${d.rows.length} santri · ${d.sessions} sesi · kehadiran rata-rata ${pct(d.totals.present_percent)}`]]);
  pdf.p(`Persentase hadir = (hadir + terlambat) dibagi seluruh catatan. Santri di bawah ${d.alert_pct}% ditandai "Perlu perhatian".`, { size: 8.5, color: COLORS.muted });
  if (!d.rows.length) return pdf.p('Tidak ada data kehadiran pada periode ini.').finish();
  pdf.table({
    columns: [{ header: 'NIS', w: 1.2 }, { header: 'Nama santri', w: 3.2 }, { header: 'Halaqah', w: 2.2 }, { header: 'Hadir', w: 1, align: 'right' }, { header: 'Terlambat', w: 1.2, align: 'right' },
      { header: 'Izin', w: 0.9, align: 'right' }, { header: 'Sakit', w: 0.9, align: 'right' }, { header: 'Alpa', w: 0.9, align: 'right' }, { header: 'Total', w: 0.9, align: 'right' },
      { header: '% Hadir', w: 1.1, align: 'right' }, { header: 'Status', w: 1.8 }],
    rows: d.rows.map((r) => [r.nis, r.full_name, r.group_name, r.hadir, r.terlambat, r.izin, r.sakit, r.alpa, r.total, pct(r.present_percent), r.needs_attention ? 'Perlu perhatian' : '']),
    totals: ['', 'Total', '', d.totals.hadir, d.totals.terlambat, d.totals.izin, d.totals.sakit, d.totals.alpa, d.totals.total, pct(d.totals.present_percent), ''],
  });
  return pdf.finish();
}

/* ---------------- Hafalan ---------------- */
export function memorizationXlsx(d, meta) {
  return buildXlsx([{
    name: 'Hafalan', title: 'Laporan Hafalan Santri',
    notes: [`Periode: ${periodText(d.period)}`, `Halaqah: ${d.group ? d.group.name : 'Semua halaqah'}`,
      'Ayat baru = ayat yang PERTAMA kali dihafal (ziyadah diterima) pada periode; pengulangan tidak dihitung dua kali. Nilai tidak dirata-ratakan karena skala dapat berbeda antar catatan.'],
    columns: [{ header: 'NIS', width: 12 }, { header: 'Nama santri', width: 30 }, { header: 'Halaqah', width: 22 },
      { header: 'Ayat baru', width: 11, kind: 'int' }, { header: 'Juz baru', width: 10 }, { header: 'Surah tuntas (periode)', width: 14, kind: 'int' },
      { header: 'Total ayat', width: 11, kind: 'int' }, { header: 'Total juz', width: 10 }, { header: 'Surah tuntas (total)', width: 14, kind: 'int' },
      { header: 'Ziyadah', width: 10, kind: 'int' }, { header: 'Murajaah', width: 10, kind: 'int' }, { header: 'Tasmi\'', width: 9, kind: 'int' }, { header: 'Tasmi\' lulus', width: 11, kind: 'int' }],
    rows: d.rows.map((r) => [r.nis, r.full_name, r.group_name, r.new_ayat, r.new_juz, r.new_surah, r.total_ayat, r.total_juz, r.total_surah, r.ziyadah, r.murajaah, r.tasmi, r.tasmi_lulus]),
    totals: ['', `Total (${d.rows.length} santri)`, '', d.totals.new_ayat, '', '', d.totals.total_ayat, '', '', d.totals.ziyadah, d.totals.murajaah, d.totals.tasmi, d.totals.tasmi_lulus],
  }], { title: 'Laporan Hafalan', creator: meta.appName, created: meta.created });
}

export function memorizationPdf(d, meta) {
  const pdf = new Pdf({ title: 'Laporan Hafalan', headerLeft: meta.appName, footerLeft: meta.footer, landscape: true, created: meta.created, author: meta.printedBy });
  pdf.h1('Laporan Hafalan Santri');
  pdf.kv([['Periode', periodText(d.period)], ['Halaqah', d.group ? d.group.name : 'Semua halaqah'], ['Ringkasan', `${d.rows.length} santri · ${d.totals.new_ayat} ayat baru · ${d.totals.ziyadah} setoran ziyadah · ${d.totals.murajaah} murajaah · ${d.totals.tasmi} tasmi'`]]);
  pdf.p('Ayat baru = ayat yang pertama kali dihafal pada periode (ziyadah diterima); pengulangan tidak dihitung dua kali. Nilai tidak dirata-ratakan karena skala dapat berbeda.', { size: 8.5, color: COLORS.muted });
  if (!d.rows.length) return pdf.p('Tidak ada santri aktif pada filter ini.').finish();
  pdf.table({
    columns: [{ header: 'NIS', w: 1.1 }, { header: 'Nama santri', w: 3.1 }, { header: 'Halaqah', w: 2 }, { header: 'Ayat baru', w: 1, align: 'right' }, { header: 'Juz baru', w: 1, align: 'right' },
      { header: 'Total ayat', w: 1.1, align: 'right' }, { header: 'Total juz', w: 1, align: 'right' }, { header: 'Surah tuntas', w: 1.2, align: 'right' },
      { header: 'Ziyadah', w: 1, align: 'right' }, { header: 'Murajaah', w: 1.1, align: 'right' }, { header: 'Tasmi\'', w: 0.9, align: 'right' }, { header: 'Lulus', w: 0.8, align: 'right' }],
    rows: d.rows.map((r) => [r.nis, r.full_name, r.group_name, r.new_ayat, dec(r.new_juz), r.total_ayat, dec(r.total_juz), r.total_surah, r.ziyadah, r.murajaah, r.tasmi, r.tasmi_lulus]),
    totals: ['', 'Total', '', d.totals.new_ayat, '', d.totals.total_ayat, '', '', d.totals.ziyadah, d.totals.murajaah, d.totals.tasmi, d.totals.tasmi_lulus],
  });
  return pdf.finish();
}

/* ---------------- Rapor santri (ramah orang tua) ---------------- */
const tasmiScope = (t) => (t.scope_type === 'juz' ? `Juz ${t.juz_number}` : t.scope_type === 'surah' ? t.surah_name : `${t.surah_name} ${t.ayah_start}–${t.ayah_end}`);
const DIM = { ayat: 'ayat', surah: 'surah', juz: 'juz' };

export function studentPdf(d, meta) {
  const pdf = new Pdf({ title: 'Rapor Perkembangan Santri', headerLeft: meta.appName, footerLeft: meta.footer, created: meta.created, author: meta.printedBy });
  const s = d.student;
  pdf.h1('Rapor Perkembangan Santri');
  pdf.kv([['Nama', s.full_name], ['NIS', s.nis], ['Halaqah', s.group_name || 'Belum ditempatkan'], ['Ustaz/Ustazah', s.teacher_name || '-'], ['Orang tua/wali', s.guardian_name || '-'], ['Periode', periodText(d.period)]]);

  pdf.h2('Ringkasan');
  for (const line of d.summary) pdf.p(`• ${line}`, { gap: 2 });

  pdf.h2('Kehadiran');
  const a = d.attendance.summary;
  if (a.total) {
    pdf.bar('Persentase kehadiran', pct(a.present_percent), a.present_percent, { color: a.present_percent < d.alert_pct ? COLORS.warn : COLORS.green });
    pdf.p(`Hadir ${a.hadir} · Terlambat ${a.terlambat} · Izin ${a.izin} · Sakit ${a.sakit} · Alpa ${a.alpa} (dari ${a.total} pertemuan)`, { size: 9.5 });
    if (d.attendance.absences.length) {
      pdf.p('Pertemuan yang tidak hadir penuh:', { size: 9, color: COLORS.muted, gap: 2 });
      pdf.table({ columns: [{ header: 'Tanggal', w: 2 }, { header: 'Status', w: 1.5 }, { header: 'Keterangan', w: 4 }],
        rows: d.attendance.absences.slice(0, 15).map((x) => [idDate(x.session_date), STATUS[x.status], x.note || '']) });
      if (d.attendance.absences.length > 15) pdf.p(`… dan ${d.attendance.absences.length - 15} pertemuan lainnya.`, { size: 8.5, color: COLORS.muted });
    }
  } else pdf.p('Belum ada catatan kehadiran pada periode ini.');

  pdf.h2('Hafalan');
  const m = d.memorization;
  pdf.kv([['Hafalan baru (periode)', `${m.period.ayat} ayat · ${dec(m.period.juz)} juz`], ['Total hafalan', `${m.total.ayat} ayat · ${dec(m.total.juz)} juz · ${m.total.surah} surah tuntas (${pct(m.percent_of_quran)} Al-Qur'an)`],
    ['Murajaah (periode)', m.murajaah.count ? `${m.murajaah.count} kali · ${m.murajaah.ayat} ayat diulang` : 'Belum ada']], { labelWidth: 140 });
  if (m.ziyadah.length) {
    pdf.p('Setoran hafalan baru pada periode:', { size: 9, color: COLORS.muted, gap: 2 });
    pdf.table({ columns: [{ header: 'Tanggal', w: 2 }, { header: 'Hafalan', w: 3.5 }, { header: 'Nilai', w: 1, align: 'right' }, { header: 'Hasil', w: 1.4 }],
      rows: m.ziyadah.slice(0, 40).map((z) => [idDate(z.record_date), `${z.surah_name} ${z.ayah_start}–${z.ayah_end}`, score(z.score_overall, z.score_scale), z.result === 'lanjut' ? 'Diterima' : 'Diulang']) });
    if (m.ziyadah.length > 40) pdf.p(`… dan ${m.ziyadah.length - 40} setoran lainnya.`, { size: 8.5, color: COLORS.muted });
  }
  if (m.per_surah.length) {
    pdf.p('Surah yang sudah dihafal:', { size: 9, color: COLORS.muted, gap: 2 });
    pdf.table({ columns: [{ header: 'Surah', w: 3 }, { header: 'Ayat dihafal', w: 2, align: 'right' }, { header: 'Keterangan', w: 2 }],
      rows: m.per_surah.slice(0, 40).map((x) => [x.name, `${x.covered} dari ${x.ayat_count}`, x.complete ? 'Tuntas' : 'Sebagian']) });
  }

  if (d.targets.length) {
    pdf.h2('Target dan capaian');
    for (const t of d.targets) {
      const lbl = { harian: 'Harian', mingguan: 'Mingguan', bulanan: 'Bulanan', total: 'Total' }[t.period_type];
      for (const dim of t.progress.dimensions) pdf.bar(`Target ${lbl.toLowerCase()} (${DIM[dim.key]})`, `${dec(dim.done)} / ${dec(dim.target)} ${DIM[dim.key]} · ${pct(dim.percent)}`, dim.percent, { color: dim.done >= dim.target ? COLORS.green : COLORS.green });
    }
  }

  if (d.tasmi.length) {
    pdf.h2('Ujian tasmi\'');
    pdf.table({ columns: [{ header: 'Tanggal', w: 2 }, { header: 'Cakupan', w: 3 }, { header: 'Kesalahan', w: 1.3, align: 'right' }, { header: 'Nilai', w: 1, align: 'right' }, { header: 'Hasil', w: 1.4 }],
      rows: d.tasmi.map((t) => [idDate(t.exam_date), tasmiScope(t), t.error_count ?? '-', score(t.score, t.score_scale), t.status === 'lulus' ? 'Lulus' : 'Mengulang']) });
  }

  pdf.spacer(10);
  pdf.p('Keterangan: Ziyadah = hafalan baru; Murajaah = mengulang hafalan lama; Tasmi\' = ujian hafalan di hadapan ustaz. Nilai memakai skala yang berlaku saat dicatat. Pengulangan ayat yang sama tidak dihitung dua kali pada capaian.', { size: 8.5, color: COLORS.muted });
  return pdf.finish();
}
