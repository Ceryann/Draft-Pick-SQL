-- bersihkan_log.sql
-- Mengosongkan data TRANSAKSI (log) tanpa menyentuh data MASTER.
--
-- Jalankan (dari folder proyek):  npm run bersihkan
--
-- Yang dikosongkan: draft_action, team, match, player_hero_stat, player_backup, player, tim_master, turnamen.
-- Yang TIDAK disentuh: server, role, hero, hero_role, spell, emblem, emblem_atribut, draft_format,
--   draft_format_langkah, serta pengguna dan sesi (akun tetap, seperti bersihkan_log.js di versi Mongo).
-- Tabel, constraint, index, dan view tetap utuh (DELETE, bukan DROP/TRUNCATE; TRUNCATE ditolak MySQL pada tabel
-- yang dirujuk foreign key). Urutan: anak dulu, induk belakangan.

-- === Sebelum ===
SELECT 'draft_action' AS tabel, COUNT(*) AS baris FROM draft_action
UNION ALL SELECT 'team', COUNT(*) FROM team
UNION ALL SELECT 'match', COUNT(*) FROM `match`
UNION ALL SELECT 'player_hero_stat', COUNT(*) FROM player_hero_stat
UNION ALL SELECT 'player_backup', COUNT(*) FROM player_backup
UNION ALL SELECT 'player', COUNT(*) FROM player
UNION ALL SELECT 'tim_master', COUNT(*) FROM tim_master
UNION ALL SELECT 'turnamen', COUNT(*) FROM turnamen;

-- === Menghapus draft_action ===
DELETE FROM draft_action;
-- === Menghapus team ===
DELETE FROM team;
-- === Menghapus match ===
DELETE FROM `match`;
-- === Menghapus player_hero_stat ===
DELETE FROM player_hero_stat;
-- === Menghapus player_backup ===
DELETE FROM player_backup;
-- === Menghapus player ===
DELETE FROM player;
-- === Menghapus tim_master ===
DELETE FROM tim_master;
-- === Menghapus turnamen ===
DELETE FROM turnamen;

-- === Sesudah: transaksi (harus 0) ===
SELECT 'draft_action' AS tabel, COUNT(*) AS baris FROM draft_action
UNION ALL SELECT 'team', COUNT(*) FROM team
UNION ALL SELECT 'match', COUNT(*) FROM `match`
UNION ALL SELECT 'player_hero_stat', COUNT(*) FROM player_hero_stat
UNION ALL SELECT 'player_backup', COUNT(*) FROM player_backup
UNION ALL SELECT 'player', COUNT(*) FROM player
UNION ALL SELECT 'tim_master', COUNT(*) FROM tim_master
UNION ALL SELECT 'turnamen', COUNT(*) FROM turnamen;

-- === Data master (tidak diubah) ===
SELECT 'server' AS tabel, COUNT(*) AS baris FROM `server`
UNION ALL SELECT 'role', COUNT(*) FROM role
UNION ALL SELECT 'hero', COUNT(*) FROM hero
UNION ALL SELECT 'hero_role', COUNT(*) FROM hero_role
UNION ALL SELECT 'spell', COUNT(*) FROM spell
UNION ALL SELECT 'emblem', COUNT(*) FROM emblem
UNION ALL SELECT 'emblem_atribut', COUNT(*) FROM emblem_atribut
UNION ALL SELECT 'draft_format', COUNT(*) FROM draft_format
UNION ALL SELECT 'draft_format_langkah', COUNT(*) FROM draft_format_langkah;
