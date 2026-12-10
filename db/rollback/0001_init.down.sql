-- Rollback untuk migrations/0001_init.sql
-- Jalankan HANYA secara manual; file ini sengaja di luar /migrations agar tidak ikut diterapkan wrangler.
-- PERINGATAN: menghapus seluruh data aplikasi. Lakukan backup (wrangler d1 export) terlebih dahulu.

PRAGMA foreign_keys = OFF;

DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS app_settings;
DROP TABLE IF EXISTS memorization_targets;
DROP TABLE IF EXISTS tasmi_records;
DROP TABLE IF EXISTS murajaah_records;
DROP TABLE IF EXISTS memorization_records;
DROP TABLE IF EXISTS juz_boundaries;
DROP TABLE IF EXISTS surahs;
DROP TABLE IF EXISTS attendance_records;
DROP TABLE IF EXISTS attendance_sessions;
DROP TABLE IF EXISTS schedules;
DROP TABLE IF EXISTS student_group_assignments;
DROP TABLE IF EXISTS halaqah_groups;
DROP TABLE IF EXISTS students;
DROP TABLE IF EXISTS guardians;
DROP TABLE IF EXISTS teachers;
DROP TABLE IF EXISTS rate_limits;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS roles;

PRAGMA foreign_keys = ON;
