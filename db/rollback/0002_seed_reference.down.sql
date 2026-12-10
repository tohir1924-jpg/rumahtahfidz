-- Rollback untuk migrations/0002_seed_reference.sql (hanya data referensi, struktur tabel tetap).
-- Jalankan manual. Gagal bila sudah ada data yang mereferensikan surah/role (FK) — itu disengaja.
DELETE FROM app_settings;
DELETE FROM juz_boundaries;
DELETE FROM surahs;
DELETE FROM roles;
