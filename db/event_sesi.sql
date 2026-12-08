-- event_sesi.sql
-- MySQL tidak punya TTL index seperti idx_sesi_kedaluwarsa di MongoDB. EVENT ini menghapus sesi yang sudah lewat tiap jam.
-- Opsional: butuh hak EVENT dan event_scheduler=ON (SET GLOBAL event_scheduler = ON). Tanpa itu pun aplikasi aman,
-- karena authService.sesiDari menolak dan menghapus sesi kedaluwarsa saat sesi itu dibaca.
-- Dipasang otomatis oleh scripts/seed.js (gagal = dilewati).

DROP EVENT IF EXISTS ev_bersihkan_sesi;

CREATE EVENT ev_bersihkan_sesi
  ON SCHEDULE EVERY 1 HOUR
  DO DELETE FROM sesi WHERE kedaluwarsa < UTC_TIMESTAMP(3);
