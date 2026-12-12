-- Identitas lembaga (nama, subjudul, logo data URL) yang dapat diubah Super
-- Admin dari menu Pengaturan. Logo kosong = lencana "RT" bawaan.
-- INSERT OR IGNORE agar aman dijalankan pada database yang sudah selaras.
INSERT OR IGNORE INTO app_settings (key, value, description) VALUES
  ('institution_name', 'Rumah Tahfidz', 'Nama lembaga (judul web, sidebar, layar masuk)'),
  ('institution_tagline', 'Sistem Administrasi Hafalan', 'Subjudul lembaga di layar masuk'),
  ('institution_logo', '', 'Logo lembaga sebagai data URL gambar; kosong = logo bawaan');
