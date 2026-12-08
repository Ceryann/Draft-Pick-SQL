-- queries.sql
-- Padanan MySQL untuk db/draft_pick_queries.js (bagian C, D, E, F) versi Mongo.
-- Jalankan SETELAH npm run seed:  npm run queries
-- Database hasil seed hanya berisi data master, jadi query yang membaca data transaksi (match, langkah draft,
-- pemain) mengembalikan hasil kosong sampai aplikasi dipakai. Variabel @id_* di bawah bernilai NULL bila datanya belum ada.
--
-- Pemetaan: $lookup+$unwind -> JOIN, $group -> GROUP BY, $facet -> beberapa SELECT (atau UNION ALL),
--           $dateToString -> DATE_FORMAT, view Mongo v_match_lengkap -> query JOIN pada bagian D3.

SET @id_match := (SELECT _id FROM `match` ORDER BY tanggal_match ASC LIMIT 1);
SET @id_tim := (SELECT _id FROM tim_master ORDER BY _id ASC LIMIT 1);
SET @id_turnamen := (SELECT _id FROM turnamen ORDER BY _id ASC LIMIT 1);
SET @id_pemain := (SELECT id_player FROM draft_action WHERE id_player IS NOT NULL LIMIT 1);

-- === C1a. 10 hero paling sering di-ban ===
SELECT h.nama_hero AS hero, COUNT(*) AS total
FROM draft_action a
JOIN hero h ON h._id = a.id_hero
WHERE a.tipe_aksi = 'BAN' AND a.id_hero IS NOT NULL
GROUP BY h._id, h.nama_hero
ORDER BY total DESC, hero ASC
LIMIT 10;

-- === C1b. 10 hero paling sering di-pick ===
SELECT h.nama_hero AS hero, COUNT(*) AS total
FROM draft_action a
JOIN hero h ON h._id = a.id_hero
WHERE a.tipe_aksi = 'PICK' AND a.id_hero IS NOT NULL
GROUP BY h._id, h.nama_hero
ORDER BY total DESC, hero ASC
LIMIT 10;

-- === C2. Durasi giliran per format: AVG, MIN, MAX ===
SELECT m.id_format, ROUND(AVG(a.durasi_detik), 1) AS rata2, MIN(a.durasi_detik) AS tercepat, MAX(a.durasi_detik) AS terlama
FROM draft_action a
JOIN `match` m ON m._id = a.id_match
WHERE a.status = 'Selesai'
GROUP BY m.id_format
ORDER BY m.id_format;

-- === C3. Win rate dan kategori hero: subquery + CASE ===
SELECT t.id_hero, t.main, t.menang, t.win_rate,
       CASE WHEN t.win_rate >= 55 THEN 'Tinggi' WHEN t.win_rate >= 48 THEN 'Sedang' ELSE 'Rendah' END AS kategori
FROM (
  SELECT id_hero, SUM(total_match_hero) AS main, SUM(total_menang) AS menang,
         ROUND(SUM(total_menang) * 100 / SUM(total_match_hero), 1) AS win_rate
  FROM player_hero_stat
  GROUP BY id_hero
  HAVING SUM(total_match_hero) > 0
) t
ORDER BY t.win_rate DESC
LIMIT 5;

-- === C4. Skin yang dimiliki tiap pemain: JOIN + GROUP_CONCAT ===
SELECT p.nickname AS pemain, COUNT(*) AS jumlah, GROUP_CONCAT(s.nama_skin ORDER BY s.nama_skin SEPARATOR ', ') AS skin
FROM punya_skin ps
JOIN hero_skin s ON s._id = ps.id_skin
JOIN player p ON p._id = ps.id_player
GROUP BY p._id, p.nickname
ORDER BY jumlah DESC
LIMIT 3;

-- === C5. Jumlah match dan rata-rata durasi draft per format ===
SELECT f.nama_format AS format, COUNT(*) AS jumlah_match, ROUND(AVG(m.durasi_draft_detik), 0) AS rata2_detik
FROM `match` m
JOIN draft_format f ON f._id = m.id_format
WHERE m.status = 'Selesai'
GROUP BY f._id, f.nama_format
ORDER BY jumlah_match DESC;

-- === C6. Jumlah match per bulan (zona Asia/Jakarta, UTC+7) ===
SELECT DATE_FORMAT(CONVERT_TZ(tanggal_match, '+00:00', '+07:00'), '%Y-%m') AS bulan, COUNT(*) AS jumlah
FROM `match`
GROUP BY bulan
ORDER BY bulan;

-- === C7a. Ringkasan halaman statistik ($facet jadi UNION ALL): total ban, pick, timeout ===
SELECT 'total_ban' AS metrik, COUNT(*) AS n FROM draft_action WHERE tipe_aksi = 'BAN' AND status = 'Selesai'
UNION ALL SELECT 'total_pick', COUNT(*) FROM draft_action WHERE tipe_aksi = 'PICK' AND status = 'Selesai'
UNION ALL SELECT 'total_timeout', COUNT(*) FROM draft_action WHERE status = 'Timeout';

-- === C7b. Pick per lane ===
SELECT lane, COUNT(*) AS n
FROM draft_action
WHERE lane IS NOT NULL
GROUP BY lane
ORDER BY n DESC;

-- === C8. Sebaran hero per role utama ===
SELECT r.nama_role AS role, COUNT(*) AS jumlah
FROM hero_role hr
JOIN role r ON r._id = hr.id_role
WHERE hr.jenis_role = 'Utama'
GROUP BY r._id, r.nama_role
ORDER BY jumlah DESC;

-- === C9. Hero andalan pemain pertama (MMR di atas batas 1800) ===
SELECT p.nickname, h.nama_hero AS hero, s.mmr_hero
FROM (SELECT _id, nickname FROM player ORDER BY _id LIMIT 1) p
JOIN player_hero_stat s ON s.id_player = p._id AND s.mmr_hero >= 1800
JOIN hero h ON h._id = s.id_hero
ORDER BY s.mmr_hero DESC;

-- === C10a. Battle spell paling sering dipakai ===
SELECT x.nama_spell AS nama, COUNT(*) AS total
FROM draft_action a
JOIN spell x ON x._id = a.id_spell
GROUP BY x._id, x.nama_spell
ORDER BY total DESC, nama ASC
LIMIT 5;

-- === C10b. Emblem paling sering dipakai ===
SELECT x.nama_emblem AS nama, COUNT(*) AS total
FROM draft_action a
JOIN emblem x ON x._id = a.id_emblem
GROUP BY x._id, x.nama_emblem
ORDER BY total DESC, nama ASC
LIMIT 5;

-- === C11. Roster tiap tim (pemain aktif) ===
SELECT tm.nama_tim, COUNT(p._id) AS jumlah_pemain,
       GROUP_CONCAT(p.nickname ORDER BY p.nickname SEPARATOR ', ') AS roster
FROM tim_master tm
LEFT JOIN player p ON p.id_tim = tm._id AND p.aktif = 1
GROUP BY tm._id, tm.nama_tim
ORDER BY tm.nama_tim;

-- === D1. v_draft_board: papan draft satu match (termasuk spell dan emblem) ===
SELECT turn_number, sisi, tipe_aksi, hero, pemain, lane, spell, emblem
FROM v_draft_board
WHERE id_match = @id_match
ORDER BY turn_number
LIMIT 6 OFFSET 6;

-- === D2. v_hero_stats: 5 hero dengan ban terbanyak ===
SELECT nama_hero, total_ban, total_pick, win_rate
FROM v_hero_stats
ORDER BY total_ban DESC, nama_hero ASC
LIMIT 5;

-- === D3. Pengganti v_match_lengkap: format, tim, dan jumlah langkah satu match ===
SELECT m._id AS id, f.nama_format AS format,
       (SELECT GROUP_CONCAT(CONCAT(t.warna_aksi, ': ', t.nama_tim) ORDER BY t.warna_aksi SEPARATOR ' | ') FROM team t WHERE t.id_match = m._id) AS tim,
       (SELECT COUNT(*) FROM draft_action a WHERE a.id_match = m._id) AS jumlah_langkah
FROM `match` m
JOIN draft_format f ON f._id = m.id_format
WHERE m._id = @id_match;

-- === D4. v_draft_format_tidak_konsisten (harus kosong) ===
SELECT * FROM v_draft_format_tidak_konsisten;

-- === E1. EXPLAIN: langkah satu match memakai uq_match_turn ===
EXPLAIN SELECT * FROM draft_action WHERE id_match = @id_match AND turn_number = 5;

-- === E2. EXPLAIN: pick satu pemain memakai idx_action_player ===
EXPLAIN SELECT * FROM draft_action WHERE id_player = @id_pemain AND tipe_aksi = 'PICK';

-- === E3. EXPLAIN: daftar match milik satu analis memakai idx_match_pemilik ===
EXPLAIN SELECT _id FROM `match` WHERE id_pemilik = 'U002' ORDER BY tanggal_match DESC LIMIT 10;

-- === E4. EXPLAIN: seri BO memakai idx_match_seri ===
EXPLAIN SELECT _id FROM `match` WHERE id_seri = 'SR001' ORDER BY game_ke;

-- === E5. Bukti aturan dijaga database: baris berikut sengaja DITOLAK (kosong bila belum ada match) ===
-- Hero ganda dalam satu match: ER_DUP_ENTRY pada uq_match_hero
INSERT INTO draft_action (_id, id_match, id_team, turn_number, tipe_aksi, status, id_hero, durasi_detik, waktu_aksi)
SELECT 'A99999', id_match, id_team, 99, 'BAN', 'Selesai', id_hero, 1, UTC_TIMESTAMP(3)
FROM draft_action WHERE id_hero IS NOT NULL LIMIT 1;

-- PICK dengan skin tetapi tanpa pemain: pelanggaran CHECK ck_action_skin_pemain (3819)
INSERT INTO draft_action (_id, id_match, id_team, turn_number, tipe_aksi, status, id_hero, id_skin, waktu_aksi)
SELECT 'A99998', id_match, id_team, 98, 'PICK', 'Selesai', 'H020', 'SK0001', UTC_TIMESTAMP(3)
FROM team LIMIT 1;

-- BAN dengan battle spell: pelanggaran CHECK ck_action_detail_pick (3819)
INSERT INTO draft_action (_id, id_match, id_team, turn_number, tipe_aksi, status, id_hero, id_spell, waktu_aksi)
SELECT 'A99997', id_match, id_team, 97, 'BAN', 'Selesai', 'H021', 'SP10', UTC_TIMESTAMP(3)
FROM team LIMIT 1;

-- Timeout dengan hero: pelanggaran CHECK ck_action_hero_status (3819)
INSERT INTO draft_action (_id, id_match, id_team, turn_number, tipe_aksi, status, id_hero, waktu_aksi)
SELECT 'A99996', id_match, id_team, 96, 'BAN', 'Timeout', 'H022', UTC_TIMESTAMP(3)
FROM team LIMIT 1;

-- Pemenang pada match yang belum Selesai: pelanggaran CHECK ck_match_pemenang (3819)
UPDATE `match` SET pemenang = 'BLUE' WHERE status <> 'Selesai' LIMIT 1;

-- Referensi yatim (pengganti cekReferensi()): hero tidak ada ditolak foreign key (1452)
INSERT INTO hero_skin (_id, id_hero, nama_skin, tier) VALUES ('SK9999', 'H999', 'Skin Yatim', 'Epic');

-- Pembersihan bila ada baris uji yang lolos
DELETE FROM draft_action WHERE _id IN ('A99999', 'A99998', 'A99997', 'A99996');

-- === F1a. Analisis tim: ringkasan dan per sisi (hanya match Selesai; win rate = menang / dicatat) ===
WITH dasar AS (
  SELECT t.warna_aksi,
         IF(m.pemenang IN ('BLUE', 'RED'), 1, 0) AS dicatat,
         IF(m.pemenang = t.warna_aksi, 1, 0) AS menang
  FROM team t
  JOIN `match` m ON m._id = t.id_match
  WHERE t.id_tim_master = @id_tim AND m.status = 'Selesai'
)
SELECT COALESCE(warna_aksi, 'TOTAL') AS sisi, COUNT(*) AS main, SUM(dicatat) AS dicatat, SUM(menang) AS menang,
       SUM(dicatat) - SUM(menang) AS kalah,
       CASE WHEN SUM(dicatat) > 0 THEN ROUND(SUM(menang) * 100 / SUM(dicatat), 1) END AS win_rate
FROM dasar
GROUP BY warna_aksi WITH ROLLUP;

-- === F1b. Analisis tim: hasil melawan tiap tim ===
SELECT lw.nama_tim, COUNT(*) AS main,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat,
       SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang
FROM team t
JOIN `match` m ON m._id = t.id_match
JOIN team l ON l.id_match = t.id_match AND l._id <> t._id
JOIN tim_master lw ON lw._id = l.id_tim_master
WHERE t.id_tim_master = @id_tim AND m.status = 'Selesai'
GROUP BY lw._id, lw.nama_tim
ORDER BY main DESC, lw.nama_tim;

-- === F1c. Analisis tim: 10 hero teratas per kelompok (milik sendiri atau lawan, BAN atau PICK) ===
WITH dasar AS (
  SELECT a.tipe_aksi, a.id_hero, (a.id_team = t._id) AS milik,
         IF(m.pemenang IN ('BLUE', 'RED'), 1, 0) AS dicatat,
         IF(m.pemenang = t.warna_aksi, 1, 0) AS menang
  FROM team t
  JOIN `match` m ON m._id = t.id_match
  JOIN draft_action a ON a.id_match = t.id_match AND a.status = 'Selesai'
  WHERE t.id_tim_master = @id_tim AND m.status = 'Selesai'
),
per_hero AS (
  SELECT d.milik, d.tipe_aksi, h.nama_hero AS hero, COUNT(*) AS n, SUM(d.dicatat) AS dicatat, SUM(d.menang) AS menang
  FROM dasar d
  JOIN hero h ON h._id = d.id_hero
  GROUP BY d.milik, d.tipe_aksi, h._id, h.nama_hero
),
berperingkat AS (
  SELECT per_hero.*, ROW_NUMBER() OVER (PARTITION BY milik, tipe_aksi ORDER BY n DESC, hero ASC) AS urutan
  FROM per_hero
)
SELECT IF(milik = 1, 'sendiri', 'lawan') AS kelompok, tipe_aksi, hero, n, dicatat, menang
FROM berperingkat
WHERE urutan <= 10
ORDER BY milik DESC, tipe_aksi, urutan;

-- === F1d. Analisis tim: per lane (pick milik sendiri yang lane-nya terisi) ===
SELECT a.lane, COUNT(*) AS n,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat,
       SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang
FROM team t
JOIN `match` m ON m._id = t.id_match
JOIN draft_action a ON a.id_team = t._id AND a.status = 'Selesai' AND a.tipe_aksi = 'PICK'
WHERE t.id_tim_master = @id_tim AND m.status = 'Selesai' AND a.lane IS NOT NULL
GROUP BY a.lane
ORDER BY n DESC, a.lane;

-- === F1e. Analisis tim: per pemain ===
SELECT p.nickname, COUNT(*) AS n,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat,
       SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang
FROM team t
JOIN `match` m ON m._id = t.id_match
JOIN draft_action a ON a.id_team = t._id AND a.status = 'Selesai' AND a.tipe_aksi = 'PICK'
JOIN player p ON p._id = a.id_player
WHERE t.id_tim_master = @id_tim AND m.status = 'Selesai'
GROUP BY p._id, p.nickname
ORDER BY n DESC, p.nickname;

-- === F2. Klasemen turnamen ===
SELECT tm.nama_tim AS tim, COUNT(*) AS main,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat,
       SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) - SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS kalah
FROM `match` m
JOIN team t ON t.id_match = m._id
JOIN tim_master tm ON tm._id = t.id_tim_master
WHERE m.id_turnamen = @id_turnamen AND m.status = 'Selesai'
GROUP BY tm._id, tm.nama_tim
ORDER BY menang DESC, main DESC, tim ASC;

-- === F3a. Analisis pemain: hero pool (5 teratas) ===
SELECT h.nama_hero AS hero, COUNT(*) AS n,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat,
       SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang
FROM draft_action a
JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai'
JOIN team t ON t._id = a.id_team
JOIN hero h ON h._id = a.id_hero
WHERE a.id_player = @id_pemain AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai'
GROUP BY h._id, h.nama_hero
ORDER BY n DESC, hero ASC
LIMIT 5;

-- === F3b. Analisis pemain: pick per lane ===
SELECT a.lane, COUNT(*) AS n,
       SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat,
       SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang
FROM draft_action a
JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai'
JOIN team t ON t._id = a.id_team
WHERE a.id_player = @id_pemain AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai' AND a.lane IS NOT NULL
GROUP BY a.lane
ORDER BY n DESC, a.lane;

-- === F3c. EXPLAIN analisis pemain: memakai idx_action_player ===
EXPLAIN SELECT a.id_hero, a.lane FROM draft_action a WHERE a.id_player = @id_pemain AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai';
