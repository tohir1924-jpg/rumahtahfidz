-- Rollback untuk 0004_ummi.sql (jalur mengaji Ummi).
-- Urutan: trigger -> index -> tabel anak (ummi_records) -> tabel induk (ummi_levels).
DROP TRIGGER IF EXISTS trg_ummi_page_within_level_update;
DROP TRIGGER IF EXISTS trg_ummi_page_within_level;
DROP INDEX IF EXISTS ux_ummi_unique;
DROP INDEX IF EXISTS ix_ummi_level;
DROP INDEX IF EXISTS ix_ummi_teacher_date;
DROP INDEX IF EXISTS ix_ummi_student_date;
DROP TABLE IF EXISTS ummi_records;
DROP TABLE IF EXISTS ummi_levels;
