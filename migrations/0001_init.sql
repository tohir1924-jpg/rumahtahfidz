-- 0001_init.sql — skema inti Rumah Tahfiz Management System (Cloudflare D1 / SQLite)
-- Konvensi: tanggal 'YYYY-MM-DD', waktu ISO-8601 UTC, boolean 0/1, soft delete via deleted_at.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Autentikasi & hak akses
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE CHECK (code IN ('super_admin','admin','teacher','guardian')),
  name TEXT NOT NULL
);

CREATE TABLE users (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  role_id              INTEGER NOT NULL REFERENCES roles(id),
  username             TEXT NOT NULL CHECK (length(username) BETWEEN 3 AND 50),
  email                TEXT,
  password_hash        TEXT NOT NULL,            -- 'pbkdf2$iter$salt$hash'
  full_name            TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  phone                TEXT,
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
  failed_login_count   INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until         TEXT,
  last_login_at        TEXT,
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at           TEXT
);
CREATE UNIQUE INDEX ux_users_username ON users(username COLLATE NOCASE) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ux_users_email    ON users(email COLLATE NOCASE)    WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ix_users_role ON users(role_id);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,                  -- SHA-256 (hex) dari token; token mentah tidak disimpan
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX ix_sessions_user    ON sessions(user_id);
CREATE INDEX ix_sessions_expires ON sessions(expires_at);

CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,                  -- mis. 'login:ip:1.2.3.4' / 'login:user:budi'
  window_start TEXT NOT NULL,
  hits         INTEGER NOT NULL DEFAULT 0 CHECK (hits >= 0)
);

-- ---------------------------------------------------------------------------
-- Data master
-- ---------------------------------------------------------------------------
CREATE TABLE teachers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER UNIQUE REFERENCES users(id),
  full_name  TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  gender     TEXT CHECK (gender IN ('L','P')),
  phone      TEXT,
  address    TEXT,
  is_active  INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT
);
CREATE INDEX ix_teachers_name ON teachers(full_name COLLATE NOCASE);

CREATE TABLE guardians (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER UNIQUE REFERENCES users(id),   -- terisi bila wali punya akun portal
  full_name    TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  relationship TEXT,                                  -- ayah / ibu / wali
  phone        TEXT,
  address      TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at   TEXT
);
CREATE INDEX ix_guardians_name ON guardians(full_name COLLATE NOCASE);

CREATE TABLE students (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  nis         TEXT NOT NULL CHECK (length(trim(nis)) > 0),
  full_name   TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  photo_key   TEXT,                                   -- kunci objek di R2 (opsional)
  gender      TEXT NOT NULL CHECK (gender IN ('L','P')),
  birth_place TEXT,
  birth_date  TEXT CHECK (birth_date IS NULL OR date(birth_date) IS birth_date),
  address     TEXT,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id),
  start_date  TEXT CHECK (start_date IS NULL OR date(start_date) IS start_date),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','graduated')),
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_students_nis ON students(nis COLLATE NOCASE) WHERE deleted_at IS NULL;
CREATE INDEX ix_students_name     ON students(full_name COLLATE NOCASE);
CREATE INDEX ix_students_status   ON students(status);
CREATE INDEX ix_students_guardian ON students(guardian_id);

CREATE TABLE halaqah_groups (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  teacher_id  INTEGER NOT NULL REFERENCES teachers(id),
  capacity    INTEGER NOT NULL DEFAULT 15 CHECK (capacity > 0),
  description TEXT,
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at  TEXT
);
CREATE UNIQUE INDEX ux_groups_name ON halaqah_groups(name COLLATE NOCASE) WHERE deleted_at IS NULL;
CREATE INDEX ix_groups_teacher ON halaqah_groups(teacher_id);

-- Penempatan santri di halaqah. end_date NULL = penempatan aktif.
CREATE TABLE student_group_assignments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  group_id   INTEGER NOT NULL REFERENCES halaqah_groups(id),
  start_date TEXT NOT NULL CHECK (date(start_date) IS start_date),
  end_date   TEXT CHECK (end_date IS NULL OR (date(end_date) IS end_date AND end_date >= start_date)),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- satu santri hanya boleh punya satu penempatan aktif
CREATE UNIQUE INDEX ux_assign_one_active ON student_group_assignments(student_id) WHERE end_date IS NULL;
CREATE INDEX ix_assign_group   ON student_group_assignments(group_id, end_date);
CREATE INDEX ix_assign_student ON student_group_assignments(student_id);

CREATE TABLE schedules (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id       INTEGER NOT NULL REFERENCES halaqah_groups(id),
  teacher_id     INTEGER NOT NULL REFERENCES teachers(id),   -- pengajar pelaksana (boleh pengganti)
  day_of_week    INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),  -- 1=Senin .. 7=Ahad
  start_time     TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time       TEXT NOT NULL CHECK (end_time   GLOB '[0-2][0-9]:[0-5][0-9]'),
  subject        TEXT,
  effective_from TEXT CHECK (effective_from IS NULL OR date(effective_from) IS effective_from),
  effective_until TEXT CHECK (effective_until IS NULL OR date(effective_until) IS effective_until),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at     TEXT,
  CHECK (end_time > start_time)
);
CREATE INDEX ix_schedules_group   ON schedules(group_id, day_of_week);
CREATE INDEX ix_schedules_teacher ON schedules(teacher_id, day_of_week);

-- ---------------------------------------------------------------------------
-- Presensi
-- ---------------------------------------------------------------------------
CREATE TABLE attendance_sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id     INTEGER NOT NULL REFERENCES halaqah_groups(id),
  schedule_id  INTEGER REFERENCES schedules(id),
  session_date TEXT NOT NULL CHECK (date(session_date) IS session_date),
  teacher_id   INTEGER REFERENCES teachers(id),
  topic        TEXT,
  notes        TEXT,
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- satu sesi per halaqah + tanggal + jadwal (tanpa jadwal dianggap satu sesi umum)
CREATE UNIQUE INDEX ux_att_session ON attendance_sessions(group_id, session_date, COALESCE(schedule_id, 0));
CREATE INDEX ix_att_session_date ON attendance_sessions(session_date);

CREATE TABLE attendance_records (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  student_id  INTEGER NOT NULL REFERENCES students(id),
  status      TEXT NOT NULL CHECK (status IN ('hadir','izin','sakit','alpa','terlambat')),
  note        TEXT,
  recorded_by INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (session_id, student_id)
);
CREATE INDEX ix_att_rec_student ON attendance_records(student_id);
CREATE INDEX ix_att_rec_status  ON attendance_records(status);

-- ---------------------------------------------------------------------------
-- Referensi Al-Qur'an
-- ---------------------------------------------------------------------------
CREATE TABLE surahs (
  id          INTEGER PRIMARY KEY CHECK (id BETWEEN 1 AND 114),   -- = nomor surah
  name_latin  TEXT NOT NULL,
  ayat_count  INTEGER NOT NULL CHECK (ayat_count > 0)
);

-- Awal setiap juz sebagai (surah, ayat)
CREATE TABLE juz_boundaries (
  juz         INTEGER PRIMARY KEY CHECK (juz BETWEEN 1 AND 30),
  start_surah INTEGER NOT NULL REFERENCES surahs(id),
  start_ayah  INTEGER NOT NULL CHECK (start_ayah >= 1)
);

-- ---------------------------------------------------------------------------
-- Hafalan
-- Skala nilai: '0-100' atau '1-5'. Setiap catatan menyimpan skala saat input.
-- ---------------------------------------------------------------------------
CREATE TABLE memorization_records (   -- Ziyadah (hafalan baru)
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES students(id),
  teacher_id    INTEGER NOT NULL REFERENCES teachers(id),
  session_id    INTEGER REFERENCES attendance_sessions(id),
  record_date   TEXT NOT NULL CHECK (date(record_date) IS record_date),
  surah_id      INTEGER NOT NULL REFERENCES surahs(id),
  ayah_start    INTEGER NOT NULL CHECK (ayah_start >= 1),
  ayah_end      INTEGER NOT NULL,
  ayah_count    INTEGER NOT NULL,
  score_scale   TEXT NOT NULL DEFAULT '0-100' CHECK (score_scale IN ('1-5','0-100')),
  score_fluency INTEGER,
  score_tajwid  INTEGER,
  score_makhraj INTEGER,
  score_overall INTEGER,
  result        TEXT NOT NULL DEFAULT 'lanjut' CHECK (result IN ('lanjut','ulang')),  -- 'ulang' tidak dihitung ke progres
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at    TEXT,
  CHECK (ayah_end >= ayah_start),
  CHECK (ayah_count = ayah_end - ayah_start + 1),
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
CREATE INDEX ix_mem_student_date  ON memorization_records(student_id, record_date);
CREATE INDEX ix_mem_student_surah ON memorization_records(student_id, surah_id);
CREATE INDEX ix_mem_teacher_date  ON memorization_records(teacher_id, record_date);
CREATE INDEX ix_mem_date          ON memorization_records(record_date);

CREATE TABLE murajaah_records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES students(id),
  teacher_id    INTEGER NOT NULL REFERENCES teachers(id),
  session_id    INTEGER REFERENCES attendance_sessions(id),
  record_date   TEXT NOT NULL CHECK (date(record_date) IS record_date),
  surah_id      INTEGER NOT NULL REFERENCES surahs(id),
  ayah_start    INTEGER NOT NULL CHECK (ayah_start >= 1),
  ayah_end      INTEGER NOT NULL,
  ayah_count    INTEGER NOT NULL,
  score_scale   TEXT NOT NULL DEFAULT '0-100' CHECK (score_scale IN ('1-5','0-100')),
  quality_score INTEGER,
  evaluation    TEXT NOT NULL DEFAULT 'cukup' CHECK (evaluation IN ('lancar','cukup','perlu_diulang')),
  mistake_notes TEXT,
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at    TEXT,
  CHECK (ayah_end >= ayah_start),
  CHECK (ayah_count = ayah_end - ayah_start + 1),
  CHECK (
    quality_score IS NULL
    OR (score_scale = '0-100' AND quality_score BETWEEN 0 AND 100)
    OR (score_scale = '1-5'   AND quality_score BETWEEN 1 AND 5)
  )
);
CREATE INDEX ix_mur_student_date ON murajaah_records(student_id, record_date);
CREATE INDEX ix_mur_teacher_date ON murajaah_records(teacher_id, record_date);

CREATE TABLE tasmi_records (        -- Ujian hafalan
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id  INTEGER NOT NULL REFERENCES students(id),
  examiner_id INTEGER NOT NULL REFERENCES teachers(id),
  exam_date   TEXT NOT NULL CHECK (date(exam_date) IS exam_date),
  scope_type  TEXT NOT NULL CHECK (scope_type IN ('juz','surah','range')),
  juz_number  INTEGER CHECK (juz_number BETWEEN 1 AND 30),
  surah_id    INTEGER REFERENCES surahs(id),
  ayah_start  INTEGER,
  ayah_end    INTEGER,
  error_count INTEGER CHECK (error_count IS NULL OR error_count >= 0),
  score_scale TEXT NOT NULL DEFAULT '0-100' CHECK (score_scale IN ('1-5','0-100')),
  score       INTEGER,
  status      TEXT NOT NULL CHECK (status IN ('lulus','mengulang')),
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at  TEXT,
  CHECK (
    (scope_type = 'juz'   AND juz_number IS NOT NULL AND surah_id IS NULL AND ayah_start IS NULL AND ayah_end IS NULL)
    OR (scope_type = 'surah' AND surah_id IS NOT NULL AND juz_number IS NULL AND ayah_start IS NULL AND ayah_end IS NULL)
    OR (scope_type = 'range' AND surah_id IS NOT NULL AND juz_number IS NULL
        AND ayah_start IS NOT NULL AND ayah_end IS NOT NULL AND ayah_start >= 1 AND ayah_end >= ayah_start)
  ),
  CHECK (
    score IS NULL
    OR (score_scale = '0-100' AND score BETWEEN 0 AND 100)
    OR (score_scale = '1-5'   AND score BETWEEN 1 AND 5)
  )
);
CREATE INDEX ix_tasmi_student_date ON tasmi_records(student_id, exam_date);
CREATE INDEX ix_tasmi_examiner     ON tasmi_records(examiner_id, exam_date);

-- Target hafalan. period_type 'total' = target keseluruhan (mis. 5 juz).
CREATE TABLE memorization_targets (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES students(id),
  period_type   TEXT NOT NULL CHECK (period_type IN ('harian','mingguan','bulanan','total')),
  target_ayah   INTEGER CHECK (target_ayah  IS NULL OR target_ayah  > 0),
  target_surah  INTEGER CHECK (target_surah IS NULL OR target_surah > 0),
  target_juz    REAL    CHECK (target_juz   IS NULL OR (target_juz > 0 AND target_juz <= 30)),
  valid_from    TEXT NOT NULL CHECK (date(valid_from) IS valid_from),
  valid_until   TEXT CHECK (valid_until IS NULL OR (date(valid_until) IS valid_until AND valid_until >= valid_from)),
  notes         TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at    TEXT,
  CHECK (target_ayah IS NOT NULL OR target_surah IS NOT NULL OR target_juz IS NOT NULL)
);
-- satu target aktif per santri per jenis periode
CREATE UNIQUE INDEX ux_targets_one_active ON memorization_targets(student_id, period_type)
  WHERE valid_until IS NULL AND deleted_at IS NULL;
CREATE INDEX ix_targets_student ON memorization_targets(student_id);

-- ---------------------------------------------------------------------------
-- Konfigurasi & audit
-- ---------------------------------------------------------------------------
CREATE TABLE app_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  description TEXT,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by  INTEGER REFERENCES users(id)
);

CREATE TABLE audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL,                 -- mis. 'attendance.correct', 'student.update', 'auth.login'
  entity_type TEXT NOT NULL,
  entity_id   INTEGER,
  before_json TEXT,
  after_json  TEXT,
  reason      TEXT,
  ip          TEXT,
  user_agent  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ix_audit_entity  ON audit_logs(entity_type, entity_id);
CREATE INDEX ix_audit_user    ON audit_logs(user_id, created_at);
CREATE INDEX ix_audit_created ON audit_logs(created_at);

-- ---------------------------------------------------------------------------
-- Trigger: ayat akhir tidak boleh melebihi jumlah ayat surah
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_mem_ayah_ins BEFORE INSERT ON memorization_records
BEGIN
  SELECT RAISE(ABORT, 'ayah_end melebihi jumlah ayat surah')
  WHERE NEW.ayah_end > (SELECT ayat_count FROM surahs WHERE id = NEW.surah_id);
END;
CREATE TRIGGER trg_mem_ayah_upd BEFORE UPDATE OF surah_id, ayah_end ON memorization_records
BEGIN
  SELECT RAISE(ABORT, 'ayah_end melebihi jumlah ayat surah')
  WHERE NEW.ayah_end > (SELECT ayat_count FROM surahs WHERE id = NEW.surah_id);
END;

CREATE TRIGGER trg_mur_ayah_ins BEFORE INSERT ON murajaah_records
BEGIN
  SELECT RAISE(ABORT, 'ayah_end melebihi jumlah ayat surah')
  WHERE NEW.ayah_end > (SELECT ayat_count FROM surahs WHERE id = NEW.surah_id);
END;
CREATE TRIGGER trg_mur_ayah_upd BEFORE UPDATE OF surah_id, ayah_end ON murajaah_records
BEGIN
  SELECT RAISE(ABORT, 'ayah_end melebihi jumlah ayat surah')
  WHERE NEW.ayah_end > (SELECT ayat_count FROM surahs WHERE id = NEW.surah_id);
END;

CREATE TRIGGER trg_tasmi_ayah_ins BEFORE INSERT ON tasmi_records
WHEN NEW.scope_type = 'range'
BEGIN
  SELECT RAISE(ABORT, 'ayah_end melebihi jumlah ayat surah')
  WHERE NEW.ayah_end > (SELECT ayat_count FROM surahs WHERE id = NEW.surah_id);
END;
CREATE TRIGGER trg_tasmi_ayah_upd BEFORE UPDATE OF surah_id, ayah_end, scope_type ON tasmi_records
WHEN NEW.scope_type = 'range'
BEGIN
  SELECT RAISE(ABORT, 'ayah_end melebihi jumlah ayat surah')
  WHERE NEW.ayah_end > (SELECT ayat_count FROM surahs WHERE id = NEW.surah_id);
END;
