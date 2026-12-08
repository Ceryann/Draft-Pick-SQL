/*
 * schema.sql
 * Skema MySQL untuk Draft Pick Simulator (padanan 19 koleksi MongoDB + 2 tabel anak + 2 view).
 *
 * Syarat: MySQL 8.0.23 atau lebih baru (CHECK, kolom INVISIBLE, collation utf8mb4_0900_*).
 * Dijalankan oleh scripts/seed.js pada database yang sudah dipilih (nama database TIDAK ditulis di sini).
 * Aman diulang: semua view dan tabel dihapus lalu dibuat lagi.
 *
 * Konvensi:
 *  - Nama tabel = nama koleksi, nama kolom = nama field. Pengenal yang bentrok dengan kata kunci MySQL
 *    (`match`, `rank`, `server`) selalu ditulis dengan backtick.
 *  - PK bernama _id (VARCHAR, utf8mb4_bin: huruf besar/kecil dibedakan, seperti MongoDB). Semua kolom id_* yang
 *    merujuknya memakai tipe dan collation yang sama (syarat foreign key).
 *  - Teks nama memakai collation bawaan tabel utf8mb4_0900_ai_ci: unik tanpa membedakan huruf besar/kecil dan aksen.
 *  - Tanggal: DATETIME(3), isinya UTC. Koneksi harus memakai time_zone '+00:00' (mysql2: timezone 'Z').
 *  - Boolean (aktif, persen): TINYINT(1). Lapisan akses data mengubahnya menjadi true/false.
 *  - Field opsional di MongoDB = kolom NULL. Lapisan akses data membuang NULL dari objek keluaran.
 *  - Foreign key memakai RESTRICT, kecuali relasi induk-anak yang memang selalu hilang bersama (CASCADE):
 *    match -> team, match -> draft_action, team -> draft_action, draft_format -> langkah, emblem -> atribut, pengguna -> sesi.
 *    Kolom yang dipakai di CHECK tidak memakai aksi referensial selain RESTRICT (syarat MySQL).
 */

SET FOREIGN_KEY_CHECKS = 0;
DROP VIEW IF EXISTS v_draft_board;
DROP VIEW IF EXISTS v_hero_stats;
DROP VIEW IF EXISTS v_draft_format_tidak_konsisten;
DROP TABLE IF EXISTS
  draft_action, team, `match`, punya_skin, player_hero_stat, player_backup, player, tim_master, turnamen,
  hero_skin, hero_role, hero, role, `server`, spell, emblem_atribut, emblem, draft_format_langkah, draft_format,
  sesi, pengguna;
SET FOREIGN_KEY_CHECKS = 1;

-- =====================================================================
-- Akun dan sesi (tahap 5)
-- =====================================================================
CREATE TABLE pengguna (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  username VARCHAR(30) NOT NULL,
  nama VARCHAR(60) NOT NULL,
  sandi_hash VARCHAR(255) NOT NULL,
  peran ENUM('admin','analis') NOT NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  dibuat DATETIME(3) NOT NULL,
  terakhir_masuk DATETIME(3) NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_pengguna_username (username),
  CONSTRAINT ck_pengguna_username CHECK (REGEXP_LIKE(username, '^[a-z0-9][a-z0-9_.-]{2,29}$', 'c')),
  CONSTRAINT ck_pengguna_nama CHECK (CHAR_LENGTH(nama) >= 1),
  CONSTRAINT ck_pengguna_hash CHECK (CHAR_LENGTH(sandi_hash) >= 20)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- _id = SHA-256 (hex) dari token di cookie. MySQL tidak punya TTL index: lihat db/event_sesi.sql (opsional)
-- dan pembersihan di authService.sesiDari (sesi kedaluwarsa selalu ditolak dan dihapus saat dibaca).
CREATE TABLE sesi (
  _id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  id_pengguna VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  dibuat DATETIME(3) NOT NULL,
  kedaluwarsa DATETIME(3) NOT NULL,
  PRIMARY KEY (_id),
  KEY idx_sesi_kedaluwarsa (kedaluwarsa),
  KEY idx_sesi_pengguna (id_pengguna),
  CONSTRAINT fk_sesi_pengguna FOREIGN KEY (id_pengguna) REFERENCES pengguna (_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- =====================================================================
-- Data master
-- =====================================================================
CREATE TABLE `server` (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_server VARCHAR(60) NOT NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_server_nama (nama_server)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE role (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_role VARCHAR(60) NOT NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_role_nama (nama_role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- harga_bp opsional (NULL = tidak diisi)
CREATE TABLE hero (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_hero VARCHAR(60) NOT NULL,
  harga_bp INT NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_hero_nama (nama_hero),
  CONSTRAINT ck_hero_harga CHECK (harga_bp IS NULL OR harga_bp >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- id_hero_utama (kolom turunan, tidak tampil di SELECT *): berisi id_hero hanya untuk baris role Utama,
-- sehingga UNIQUE di atasnya = "tiap hero hanya punya SATU role Utama" (pengganti partial unique index MongoDB).
CREATE TABLE hero_role (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_hero VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_role VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  jenis_role ENUM('Utama','Sekunder') NOT NULL,
  id_hero_utama VARCHAR(16) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IF(jenis_role = 'Utama', id_hero, NULL)) VIRTUAL NULL INVISIBLE,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_hero_role (id_hero, id_role),
  UNIQUE KEY uq_hero_role_utama (id_hero_utama),
  KEY idx_hero_role_role (id_role),
  CONSTRAINT fk_hero_role_hero FOREIGN KEY (id_hero) REFERENCES hero (_id),
  CONSTRAINT fk_hero_role_role FOREIGN KEY (id_role) REFERENCES role (_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE spell (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_spell VARCHAR(60) NOT NULL,
  cooldown_detik INT NOT NULL,
  level_unlock INT NOT NULL,
  deskripsi VARCHAR(500) NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_spell_nama (nama_spell),
  CONSTRAINT ck_spell_cooldown CHECK (cooldown_detik >= 0),
  CONSTRAINT ck_spell_level CHECK (level_unlock >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE emblem (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_emblem VARCHAR(60) NOT NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_emblem_nama (nama_emblem)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Pecahan emblem.atribut (array). urut = posisi dalam array, supaya urutan asli bisa disusun ulang.
CREATE TABLE emblem_atribut (
  id_emblem VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  urut INT NOT NULL,
  nama VARCHAR(60) NOT NULL,
  nilai DOUBLE NOT NULL,
  persen TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id_emblem, urut),
  CONSTRAINT fk_emblem_atribut FOREIGN KEY (id_emblem) REFERENCES emblem (_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- total_ban dan total_pick disimpan seperti di MongoDB (dipakai API). Aturan "jumlah langkah = total_ban + total_pick"
-- tidak bisa menjadi CHECK (lintas tabel); ditegakkan oleh seed dan dapat diperiksa lewat v_draft_format_tidak_konsisten
-- di db/queries.sql. Format hanya ditambah lewat seed, jadi tidak dipakai trigger.
CREATE TABLE draft_format (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_format VARCHAR(60) NOT NULL,
  kategori ENUM('Ranked','Tournament','Scrim') NOT NULL,
  deskripsi VARCHAR(500) NULL,
  durasi_giliran_detik INT NOT NULL,
  total_ban INT NOT NULL,
  total_pick INT NOT NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_format_nama (nama_format),
  CONSTRAINT ck_format_durasi CHECK (durasi_giliran_detik BETWEEN 5 AND 300),
  CONSTRAINT ck_format_total CHECK (total_ban >= 0 AND total_pick >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Pecahan draft_format.urutan (array). Kunci (id_format, turn) = nomor giliran harus unik dalam satu format.
CREATE TABLE draft_format_langkah (
  id_format VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  `turn` INT NOT NULL,
  sisi ENUM('BLUE','RED') NOT NULL,
  tipe ENUM('BAN','PICK') NOT NULL,
  fase VARCHAR(40) NOT NULL,
  PRIMARY KEY (id_format, `turn`),
  CONSTRAINT fk_langkah_format FOREIGN KEY (id_format) REFERENCES draft_format (_id) ON DELETE CASCADE,
  CONSTRAINT ck_langkah_turn CHECK (`turn` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- =====================================================================
-- Turnamen, tim permanen, roster
-- =====================================================================
-- id_pemilik_kunci (turunan, tidak tampil di SELECT *): NULL dianggap sama dengan '' supaya data lama tanpa pemilik
-- tetap tunduk pada aturan "nama unik per pemilik" (UNIQUE biasa membiarkan banyak NULL).
CREATE TABLE turnamen (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_turnamen VARCHAR(80) NOT NULL,
  id_pemilik VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_format VARCHAR(16) COLLATE utf8mb4_bin NULL,
  tanggal_mulai DATETIME(3) NULL,
  tanggal_selesai DATETIME(3) NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  id_pemilik_kunci VARCHAR(16) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IFNULL(id_pemilik, '')) VIRTUAL NULL INVISIBLE,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_turnamen_nama (id_pemilik_kunci, nama_turnamen),
  KEY idx_turnamen_pemilik (id_pemilik),
  KEY idx_turnamen_format (id_format),
  CONSTRAINT fk_turnamen_pemilik FOREIGN KEY (id_pemilik) REFERENCES pengguna (_id),
  CONSTRAINT fk_turnamen_format FOREIGN KEY (id_format) REFERENCES draft_format (_id),
  CONSTRAINT ck_turnamen_nama CHECK (CHAR_LENGTH(nama_turnamen) >= 1),
  CONSTRAINT ck_turnamen_tanggal CHECK (tanggal_mulai IS NULL OR tanggal_selesai IS NULL OR tanggal_mulai <= tanggal_selesai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE tim_master (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nama_tim VARCHAR(40) NOT NULL,
  id_pemilik VARCHAR(16) COLLATE utf8mb4_bin NULL,
  singkatan VARCHAR(10) NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  id_pemilik_kunci VARCHAR(16) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IFNULL(id_pemilik, '')) VIRTUAL NULL INVISIBLE,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_tim_nama (id_pemilik_kunci, nama_tim),
  KEY idx_tim_pemilik (id_pemilik),
  CONSTRAINT fk_tim_pemilik FOREIGN KEY (id_pemilik) REFERENCES pengguna (_id),
  CONSTRAINT ck_tim_nama CHECK (CHAR_LENGTH(nama_tim) >= 1),
  CONSTRAINT ck_tim_singkatan CHECK (singkatan IS NULL OR CHAR_LENGTH(singkatan) >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Anggota roster. rank, server, dan lane_utama opsional. aktif=0: keluar dari roster, riwayat dipertahankan.
-- uq_player_tim_nickname: nickname unik per tim (id_tim NULL tidak dibatasi, seperti partial index di MongoDB).
CREATE TABLE player (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  nickname VARCHAR(30) NOT NULL,
  id_tim VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_server VARCHAR(16) COLLATE utf8mb4_bin NULL,
  `rank` ENUM('Epic','Legend','Mythic','Mythical Honor','Mythical Glory','Mythical Immortal') NULL,
  lane_utama ENUM('EXP Lane','Jungle','Mid Lane','Gold Lane','Roam') NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_player_tim_nickname (id_tim, nickname),
  KEY idx_player_server (id_server),
  KEY idx_player_nickname (nickname),
  CONSTRAINT fk_player_tim FOREIGN KEY (id_tim) REFERENCES tim_master (_id),
  CONSTRAINT fk_player_server FOREIGN KEY (id_server) REFERENCES `server` (_id),
  CONSTRAINT ck_player_nickname CHECK (CHAR_LENGTH(nickname) >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Salinan struktur player, sengaja kosong dan tanpa foreign key (arsip tidak boleh menahan penghapusan data asal).
CREATE TABLE player_backup (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  waktu_backup DATETIME(3) NULL,
  nickname VARCHAR(30) NOT NULL,
  id_tim VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_server VARCHAR(16) COLLATE utf8mb4_bin NULL,
  `rank` ENUM('Epic','Legend','Mythic','Mythical Honor','Mythical Glory','Mythical Immortal') NULL,
  lane_utama ENUM('EXP Lane','Jungle','Mid Lane','Gold Lane','Roam') NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE player_hero_stat (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_hero VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_player VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  total_match_hero INT NOT NULL,
  total_menang INT NOT NULL,
  mmr_hero INT NOT NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_stat_hero_player (id_hero, id_player),
  KEY idx_stat_player (id_player),
  CONSTRAINT fk_stat_hero FOREIGN KEY (id_hero) REFERENCES hero (_id),
  CONSTRAINT fk_stat_player FOREIGN KEY (id_player) REFERENCES player (_id),
  CONSTRAINT ck_stat_match CHECK (total_match_hero >= 0),
  CONSTRAINT ck_stat_menang CHECK (total_menang >= 0 AND total_menang <= total_match_hero),
  CONSTRAINT ck_stat_mmr CHECK (mmr_hero BETWEEN 0 AND 5000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- =====================================================================
-- Match, tim di dalam match, langkah draft
-- =====================================================================
CREATE TABLE `match` (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_format VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_pemilik VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_turnamen VARCHAR(16) COLLATE utf8mb4_bin NULL,
  nama_match VARCHAR(80) NULL,
  id_seri VARCHAR(16) COLLATE utf8mb4_bin NULL,
  bo TINYINT NULL,
  tahap VARCHAR(40) NULL,
  game_ke INT NULL,
  tanggal_match DATETIME(3) NOT NULL,
  status ENUM('Terjadwal','Berlangsung','Selesai') NOT NULL,
  pemenang ENUM('BLUE','RED') NULL,
  durasi_draft_detik INT NULL,
  PRIMARY KEY (_id),
  KEY idx_match_format (id_format),
  KEY idx_match_tanggal (tanggal_match DESC),
  KEY idx_match_pemilik (id_pemilik, tanggal_match DESC),
  KEY idx_match_turnamen (id_turnamen, tahap, game_ke),
  KEY idx_match_seri (id_seri, game_ke),
  CONSTRAINT fk_match_format FOREIGN KEY (id_format) REFERENCES draft_format (_id),
  CONSTRAINT fk_match_pemilik FOREIGN KEY (id_pemilik) REFERENCES pengguna (_id),
  CONSTRAINT fk_match_turnamen FOREIGN KEY (id_turnamen) REFERENCES turnamen (_id),
  CONSTRAINT ck_match_nama CHECK (nama_match IS NULL OR CHAR_LENGTH(nama_match) >= 1),
  CONSTRAINT ck_match_tahap CHECK (tahap IS NULL OR CHAR_LENGTH(tahap) >= 1),
  CONSTRAINT ck_match_bo CHECK (bo IS NULL OR bo IN (1, 3, 5, 7)),
  CONSTRAINT ck_match_game CHECK (game_ke IS NULL OR game_ke >= 1),
  CONSTRAINT ck_match_durasi CHECK (durasi_draft_detik IS NULL OR durasi_draft_detik >= 0),
  -- Pemenang hanya boleh ada jika match sudah Selesai
  CONSTRAINT ck_match_pemenang CHECK (pemenang IS NULL OR status = 'Selesai')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Tim di dalam satu match (Blue atau Red). nama_tim = salinan nama saat match dicatat.
-- id_tim_master NULL untuk match lama atau simulasi bebas.
CREATE TABLE team (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_match VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_tim_master VARCHAR(16) COLLATE utf8mb4_bin NULL,
  nama_tim VARCHAR(40) NOT NULL,
  warna_aksi ENUM('BLUE','RED') NOT NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_match_sisi (id_match, warna_aksi),
  KEY idx_team_tim_master (id_tim_master),
  CONSTRAINT fk_team_match FOREIGN KEY (id_match) REFERENCES `match` (_id) ON DELETE CASCADE,
  CONSTRAINT fk_team_tim_master FOREIGN KEY (id_tim_master) REFERENCES tim_master (_id),
  CONSTRAINT ck_team_nama CHECK (CHAR_LENGTH(nama_tim) >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- uq_match_hero: hero unik per match; id_hero NULL (Timeout) boleh banyak. uq_match_turn: nomor giliran unik per match.
CREATE TABLE draft_action (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_match VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_team VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  turn_number INT NOT NULL,
  tipe_aksi ENUM('BAN','PICK') NOT NULL,
  status ENUM('Selesai','Timeout') NOT NULL,
  id_hero VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_player VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_spell VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_emblem VARCHAR(16) COLLATE utf8mb4_bin NULL,
  lane ENUM('EXP Lane','Jungle','Mid Lane','Gold Lane','Roam') NULL,
  durasi_detik INT NULL,
  waktu_aksi DATETIME(3) NOT NULL,
  PRIMARY KEY (_id),
  UNIQUE KEY uq_match_turn (id_match, turn_number),
  UNIQUE KEY uq_match_hero (id_match, id_hero),
  KEY idx_action_team (id_team),
  KEY idx_action_tipe_hero (tipe_aksi, id_hero),
  KEY idx_action_player (id_player),
  KEY idx_action_spell (id_spell),
  KEY idx_action_emblem (id_emblem),
  KEY idx_action_hero (id_hero),
  CONSTRAINT fk_action_match FOREIGN KEY (id_match) REFERENCES `match` (_id) ON DELETE CASCADE,
  CONSTRAINT fk_action_team FOREIGN KEY (id_team) REFERENCES team (_id) ON DELETE CASCADE,
  CONSTRAINT fk_action_hero FOREIGN KEY (id_hero) REFERENCES hero (_id),
  CONSTRAINT fk_action_player FOREIGN KEY (id_player) REFERENCES player (_id),
  CONSTRAINT fk_action_spell FOREIGN KEY (id_spell) REFERENCES spell (_id),
  CONSTRAINT fk_action_emblem FOREIGN KEY (id_emblem) REFERENCES emblem (_id),
  CONSTRAINT ck_action_turn CHECK (turn_number >= 1),
  CONSTRAINT ck_action_durasi CHECK (durasi_detik IS NULL OR durasi_detik >= 0),
  -- Timeout: tanpa hero. Selesai: wajib hero.
  CONSTRAINT ck_action_hero_status CHECK ((status = 'Timeout' AND id_hero IS NULL) OR (status = 'Selesai' AND id_hero IS NOT NULL)),
  -- Pemain, lane, battle spell, dan emblem hanya untuk PICK
  CONSTRAINT ck_action_detail_pick CHECK (tipe_aksi = 'PICK' OR (id_player IS NULL AND lane IS NULL AND id_spell IS NULL AND id_emblem IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- =====================================================================
-- View
-- =====================================================================
-- Papan draft: tiap langkah + nama hero, tim, pemain, spell, emblem. Kolom persis seperti view MongoDB
-- (id_team dan waktu_aksi memang tidak ikut).
CREATE VIEW v_draft_board AS
SELECT
  a._id, a.id_match, a.turn_number, a.tipe_aksi, a.status, a.lane, a.durasi_detik,
  a.id_hero, a.id_player, a.id_spell, a.id_emblem,
  h.nama_hero AS hero,
  t.nama_tim AS tim,
  t.warna_aksi AS sisi,
  p.nickname AS pemain,
  sp.nama_spell AS spell,
  em.nama_emblem AS emblem
FROM draft_action a
LEFT JOIN hero h ON h._id = a.id_hero
LEFT JOIN team t ON t._id = a.id_team
LEFT JOIN player p ON p._id = a.id_player
LEFT JOIN spell sp ON sp._id = a.id_spell
LEFT JOIN emblem em ON em._id = a.id_emblem;

-- Statistik hero: berapa kali di-ban dan di-pick, dan win rate dari player_hero_stat. Semua angka bertipe numerik
-- (bukan DECIMAL) supaya terbaca sebagai number oleh driver. avg_mmr dan win_rate NULL bila belum ada data.
CREATE VIEW v_hero_stats AS
SELECT
  h._id, h.nama_hero, h.harga_bp, h.aktif,
  CAST(COALESCE(a.total_ban, 0) AS SIGNED) AS total_ban,
  CAST(COALESCE(a.total_pick, 0) AS SIGNED) AS total_pick,
  CAST(COALESCE(s.total_match, 0) AS SIGNED) AS total_match,
  CAST(COALESCE(s.total_menang, 0) AS SIGNED) AS total_menang,
  CAST(ROUND(s.avg_mmr, 0) AS SIGNED) AS avg_mmr,
  CASE WHEN COALESCE(s.total_match, 0) > 0
       THEN CAST(ROUND(s.total_menang * 100 / s.total_match, 1) AS DOUBLE) END AS win_rate
FROM hero h
LEFT JOIN (
  SELECT id_hero, SUM(tipe_aksi = 'BAN') AS total_ban, SUM(tipe_aksi = 'PICK') AS total_pick
  FROM draft_action WHERE id_hero IS NOT NULL GROUP BY id_hero
) a ON a.id_hero = h._id
LEFT JOIN (
  SELECT id_hero, SUM(total_match_hero) AS total_match, SUM(total_menang) AS total_menang, AVG(mmr_hero) AS avg_mmr
  FROM player_hero_stat GROUP BY id_hero
) s ON s.id_hero = h._id;

-- Pemeriksa aturan "jumlah langkah format = total_ban + total_pick" (kosong = semua format konsisten).
CREATE VIEW v_draft_format_tidak_konsisten AS
SELECT f._id, f.nama_format, f.total_ban, f.total_pick,
       CAST(SUM(l.tipe = 'BAN') AS SIGNED) AS langkah_ban, CAST(SUM(l.tipe = 'PICK') AS SIGNED) AS langkah_pick
FROM draft_format f
LEFT JOIN draft_format_langkah l ON l.id_format = f._id
GROUP BY f._id, f.nama_format, f.total_ban, f.total_pick
HAVING COALESCE(SUM(l.tipe = 'BAN'), 0) <> f.total_ban OR COALESCE(SUM(l.tipe = 'PICK'), 0) <> f.total_pick;
