-- 0004_ummi.sql — Jalur MENGAJI (metode Ummi): Jilid 1..6 lalu Al-Qur'an.
-- Jalur ini terpisah dari hafalan (memorization_records): mengaji mengukur kemampuan MEMBACA,
-- hafalan mengukur jumlah AYAT yang dihafal. Santri punya progres di kedua jalur secara paralel.
--
-- Konvensi sama dengan tabel lain:
--   * tanggal  : TEXT 'YYYY-MM-DD' dengan CHECK date(x) IS x (NULL ikut lolos, jadi pakai IS).
--   * nilai    : score_scale disimpan per catatan agar mengganti skala tidak mengubah arti nilai lama.
--   * hapus    : lunak (deleted_at); data tidak pernah dihapus fisik.
--   * index    : parsial (WHERE deleted_at IS NULL) agar tetap berguna setelah soft delete.

-- Referensi 7 level Ummi (6 jilid + Al-Qur'an). page_count = jumlah halaman buku pegangan.
CREATE TABLE ummi_levels (
  code       TEXT PRIMARY KEY CHECK (code IN ('jilid_1','jilid_2','jilid_3','jilid_4','jilid_5','jilid_6','al_quran')),
  label      TEXT NOT NULL CHECK (length(trim(label)) > 0),
  order_no   INTEGER NOT NULL UNIQUE CHECK (order_no BETWEEN 1 AND 7),
  page_count INTEGER CHECK (page_count IS NULL OR page_count > 0)
);

INSERT INTO ummi_levels (code, label, order_no, page_count) VALUES
  ('jilid_1',  'Ummi Jilid 1',  1, 40),
  ('jilid_2',  'Ummi Jilid 2',  2, 40),
  ('jilid_3',  'Ummi Jilid 3',  3, 40),
  ('jilid_4',  'Ummi Jilid 4',  4, 40),
  ('jilid_5',  'Ummi Jilid 5',  5, 40),
  ('jilid_6',  'Ummi Jilid 6',  6, 40),
  ('al_quran', 'Al-Qur''an',    7, NULL);   -- NULL = tidak dibatasi jumlah halaman buku

-- Catatan setoran mengaji per santri.
CREATE TABLE ummi_records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES students(id),
  teacher_id    INTEGER NOT NULL REFERENCES teachers(id),
  session_id    INTEGER REFERENCES attendance_sessions(id),
  record_date   TEXT NOT NULL CHECK (date(record_date) IS record_date),
  level_code    TEXT NOT NULL REFERENCES ummi_levels(code),
  page_start    INTEGER NOT NULL CHECK (page_start >= 1),
  page_end      INTEGER NOT NULL,
  page_count    INTEGER NOT NULL,
  score_scale   TEXT NOT NULL DEFAULT '0-100' CHECK (score_scale IN ('1-5','0-100')),
  score_fluency INTEGER,   -- kelancaran
  score_tajwid  INTEGER,   -- tajwid
  score_makhraj INTEGER,   -- makhraj huruf
  score_overall INTEGER,   -- nilai keseluruhan
  result        TEXT NOT NULL DEFAULT 'lanjut' CHECK (result IN ('lanjut','ulang')),
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at    TEXT,
  CHECK (page_end >= page_start),
  CHECK (page_count = page_end - page_start + 1),
  CHECK (
    (score_scale = '0-100'
      AND (score_fluency IS NULL OR score_fluency BETWEEN 0 AND 100)
      AND (score_tajwid  IS NULL OR score_tajwid  BETWEEN 0 AND 100)
      AND (score_makhraj IS NULL OR score_makhraj BETWEEN 0 AND 100)
      AND (score_overall IS NULL OR score_overall BETWEEN 0 AND 100))
    OR
    (score_scale = '1-5'
      AND (score_fluency IS NULL OR score_fluency BETWEEN 1 AND 5)
      AND (score_tajwid  IS NULL OR score_tajwid  BETWEEN 1 AND 5)
      AND (score_makhraj IS NULL OR score_makhraj BETWEEN 1 AND 5)
      AND (score_overall IS NULL OR score_overall BETWEEN 1 AND 5))
  )
);
CREATE INDEX ix_ummi_student_date ON ummi_records(student_id, record_date);
CREATE INDEX ix_ummi_teacher_date ON ummi_records(teacher_id, record_date);
CREATE INDEX ix_ummi_level        ON ummi_records(level_code);

-- Anti-duplikasi: satu catatan untuk (santri, tanggal, level, rentang halaman) yang sama.
CREATE UNIQUE INDEX ux_ummi_unique ON ummi_records(student_id, record_date, level_code, page_start, page_end)
  WHERE deleted_at IS NULL;

-- Halaman tidak boleh melebihi jumlah halaman jilid (dilewati untuk Al-Qur'an yang page_count-nya NULL).
CREATE TRIGGER trg_ummi_page_within_level
BEFORE INSERT ON ummi_records
FOR EACH ROW
WHEN (SELECT page_count FROM ummi_levels WHERE code = NEW.level_code) IS NOT NULL
  AND NEW.page_end > (SELECT page_count FROM ummi_levels WHERE code = NEW.level_code)
BEGIN
  SELECT RAISE(ABORT, 'Halaman melebihi jumlah halaman jilid');
END;

CREATE TRIGGER trg_ummi_page_within_level_update
BEFORE UPDATE OF page_end, level_code ON ummi_records
FOR EACH ROW
WHEN (SELECT page_count FROM ummi_levels WHERE code = NEW.level_code) IS NOT NULL
  AND NEW.page_end > (SELECT page_count FROM ummi_levels WHERE code = NEW.level_code)
BEGIN
  SELECT RAISE(ABORT, 'Halaman melebihi jumlah halaman jilid');
END;
