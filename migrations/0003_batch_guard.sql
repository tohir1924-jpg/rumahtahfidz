-- 0003_batch_guard.sql — tabel penjaga untuk membatalkan db.batch() secara atomik.
-- D1 membatalkan batch hanya bila ada error; UPDATE/INSERT yang menghasilkan 0 baris tidak membatalkan apa pun.
-- Statement "INSERT INTO _guard (reason) SELECT 'capacity_full' WHERE <kondisi pelanggaran>" melempar error CHECK
-- bila pelanggaran terjadi, sehingga seluruh batch (termasuk pembuatan santri/audit) di-rollback.
-- Tabel ini tidak pernah berisi baris.
CREATE TABLE _guard (
  reason TEXT NOT NULL CHECK (reason <> 'capacity_full')
);
