// Capaian hafalan TANPA hitung ganda.
// Hanya ziyadah berhasil (result='lanjut') yang dihitung. Setiap ayat dipetakan ke tanggal PERTAMA ia dihafal;
// mengulang ayat yang sama (ziyadah ulang, murajaah, tasmi') tidak menambah capaian.
// Capaian periode = ayat yang tanggal pertamanya jatuh di dalam jendela periode.
const addDays = (ymd, n) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const isoDow = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7;

export function firstFromRecords(q, rows) {
  const first = new Array(q.total).fill(null);
  for (const r of rows) {
    const base = q.offsets[r.surah_id] - 1;
    for (let a = r.ayah_start; a <= r.ayah_end; a += 1) {
      const i = base + a;
      if (first[i] === null || r.record_date < first[i]) first[i] = r.record_date;
    }
  }
  return first;
}

export async function firstDates(db, q, studentId) {
  const rows = (await db.prepare(
    `SELECT surah_id, ayah_start, ayah_end, record_date FROM memorization_records
     WHERE student_id = ? AND deleted_at IS NULL AND result = 'lanjut'`).bind(studentId).all()).results;
  return firstFromRecords(q, rows);
}

// Ringkasan pada jendela [from, to] (null = tanpa batas)
export function measure(q, first, from = null, to = null) {
  const inWin = (d) => d !== null && (from === null || d >= from) && (to === null || d <= to);
  let ayat = 0;
  for (const d of first) if (inWin(d)) ayat += 1;
  let juz = 0;
  for (const j of q.juz) {
    let c = 0;
    for (let i = j.start; i <= j.end; i += 1) if (inWin(first[i])) c += 1;
    juz += c / j.size;
  }
  let surah = 0;
  for (const s of q.surahs) {
    const start = q.offsets[s.id];
    let complete = true; let last = null;
    for (let i = start; i < start + s.ayat_count; i += 1) {
      if (first[i] === null) { complete = false; break; }
      if (last === null || first[i] > last) last = first[i];
    }
    if (complete && inWin(last)) surah += 1;
  }
  return { ayat, juz: Math.round(juz * 100) / 100, surah };
}

export function periodWindow(type, asOf, validFrom, validUntil) {
  let status = 'berjalan';
  if (asOf < validFrom) status = 'belum_mulai';
  else if (validUntil && asOf > validUntil) status = 'berakhir';
  const ref = status === 'berakhir' ? validUntil : asOf; // target berakhir dinilai pada periode terakhirnya
  let from = null; let to = ref;
  if (type === 'harian') from = ref;
  else if (type === 'mingguan') { from = addDays(ref, -(isoDow(ref) - 1)); to = addDays(from, 6); }
  else if (type === 'bulanan') {
    from = `${ref.slice(0, 7)}-01`;
    const d = new Date(`${from}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1);
    to = addDays(d.toISOString().slice(0, 10), -1);
  } else { to = ref; } // total: seluruh hafalan sampai tanggal acuan
  if (from !== null && from < validFrom) from = validFrom;
  if (validUntil && to > validUntil) to = validUntil;
  return { status, from, to };
}

export function achievement(q, first, target, asOf) {
  const win = periodWindow(target.period_type, asOf, target.valid_from, target.valid_until);
  const done = win.status === 'belum_mulai' ? { ayat: 0, juz: 0, surah: 0 } : measure(q, first, win.from, win.to);
  const dims = [];
  for (const [key, field] of [['ayat', 'target_ayah'], ['surah', 'target_surah'], ['juz', 'target_juz']]) {
    if (target[field] == null) continue;
    const pct = Math.min(100, Math.round((done[key] / target[field]) * 1000) / 10);
    dims.push({ key, target: target[field], done: done[key], percent: pct });
  }
  const percent = dims.length ? Math.min(...dims.map((d) => d.percent)) : 0;
  return { status: win.status, window: { from: win.from, to: win.to }, dimensions: dims, percent, met: dims.length > 0 && dims.every((d) => d.done >= d.target) };
}
