'use strict';
/*
 * Pembantu pengujian berbasis MySQL sungguhan (database draft_pick_sql_test).
 *
 * - Mengatur DB_NAME = TEST_DB_NAME || 'draft_pick_sql_test' SEBELUM memuat .env,
 *   sehingga database aplikasi (draft_pick_sql) tidak pernah tersentuh.
 * - Menggunakan db/schema.sql bila tersedia; bila belum ada, memakai DDL cadangan
 *   yang disusun dari README_database.md dan CATATAN_AI-B.md.
 * - Memakai GET_LOCK di MySQL agar beberapa file tes yang dijalankan paralel
 *   oleh `node --test` tetap berurutan rapi tanpa saling mengosongkan tabel.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TEST_DB = process.env.TEST_DB_NAME || 'draft_pick_sql_test';
process.env.DB_NAME = TEST_DB;
require('../server/loadEnv').loadEnv();

const mysql = require('mysql2/promise');
const sql = require('../server/sql');
const draft = require('../server/draftService');
const tim = require('../server/timService');
const ekstra = require('../server/ekstraService');
const auth = require('../server/authService');
const akses = require('../server/akses');
const analisis = require('../server/analisisService');

const SCHEMA_KANDIDAT = [
  path.join(ROOT, 'db', 'schema.sql'),
  path.join(ROOT, 'schema.sql'),
];

const FALLBACK_DDL = `
CREATE TABLE pengguna (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  username VARCHAR(30) NOT NULL,
  nama VARCHAR(60) NOT NULL,
  sandi_hash VARCHAR(255) NOT NULL,
  peran ENUM('admin', 'analis') NOT NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  dibuat DATETIME(3) NOT NULL,
  terakhir_masuk DATETIME(3) NULL,
  UNIQUE KEY uq_pengguna_username (username),
  CONSTRAINT ck_pengguna_username CHECK (REGEXP_LIKE(username, '^[a-z0-9][a-z0-9_.-]{2,29}$', 'c'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE sesi (
  _id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  id_pengguna VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  dibuat DATETIME(3) NOT NULL,
  kedaluwarsa DATETIME(3) NOT NULL,
  KEY idx_sesi_kedaluwarsa (kedaluwarsa),
  CONSTRAINT fk_sesi_pengguna FOREIGN KEY (id_pengguna) REFERENCES pengguna (_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE server (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_server VARCHAR(40) NOT NULL,
  UNIQUE KEY uq_server_nama (nama_server)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE role (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_role VARCHAR(40) NOT NULL,
  UNIQUE KEY uq_role_nama (nama_role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hero (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_hero VARCHAR(40) NOT NULL,
  harga_bp INT NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_hero_nama (nama_hero),
  CONSTRAINT ck_hero_bp CHECK (harga_bp IS NULL OR harga_bp >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE hero_role (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  id_hero VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_role VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  jenis_role ENUM('Utama', 'Sekunder') NOT NULL,
  id_hero_utama VARCHAR(16) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IF(jenis_role = 'Utama', id_hero, NULL)) STORED INVISIBLE,
  UNIQUE KEY uq_hero_role (id_hero, id_role),
  UNIQUE KEY uq_hero_role_utama (id_hero_utama),
  CONSTRAINT fk_hr_hero FOREIGN KEY (id_hero) REFERENCES hero (_id),
  CONSTRAINT fk_hr_role FOREIGN KEY (id_role) REFERENCES role (_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE spell (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_spell VARCHAR(40) NOT NULL,
  cooldown_detik INT NOT NULL DEFAULT 0,
  level_unlock INT NOT NULL DEFAULT 1,
  deskripsi VARCHAR(255) NULL,
  UNIQUE KEY uq_spell_nama (nama_spell)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE emblem (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_emblem VARCHAR(40) NOT NULL,
  UNIQUE KEY uq_emblem_nama (nama_emblem)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE emblem_atribut (
  id_emblem VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  urut INT NOT NULL,
  nama VARCHAR(60) NOT NULL,
  nilai DOUBLE NOT NULL,
  persen TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id_emblem, urut),
  CONSTRAINT fk_ea_emblem FOREIGN KEY (id_emblem) REFERENCES emblem (_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE draft_format (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_format VARCHAR(60) NOT NULL,
  kategori ENUM('Ranked', 'Tournament', 'Scrim') NOT NULL DEFAULT 'Tournament',
  deskripsi VARCHAR(255) NULL,
  durasi_giliran_detik INT NOT NULL DEFAULT 30,
  total_ban INT NOT NULL DEFAULT 0,
  total_pick INT NOT NULL DEFAULT 0,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_format_nama (nama_format),
  CONSTRAINT ck_format_durasi CHECK (durasi_giliran_detik BETWEEN 5 AND 300)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE draft_format_langkah (
  id_format VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  turn INT NOT NULL,
  sisi ENUM('BLUE', 'RED') NOT NULL,
  tipe ENUM('BAN', 'PICK') NOT NULL,
  fase VARCHAR(40) NOT NULL,
  PRIMARY KEY (id_format, turn),
  CONSTRAINT fk_dfl_format FOREIGN KEY (id_format) REFERENCES draft_format (_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE turnamen (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_turnamen VARCHAR(80) NOT NULL,
  id_pemilik VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_format VARCHAR(16) COLLATE utf8mb4_bin NULL,
  tanggal_mulai DATETIME(3) NULL,
  tanggal_selesai DATETIME(3) NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  id_pemilik_kunci VARCHAR(16) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IFNULL(id_pemilik, '')) STORED INVISIBLE,
  UNIQUE KEY uq_turnamen_nama (id_pemilik_kunci, nama_turnamen),
  CONSTRAINT fk_trn_pemilik FOREIGN KEY (id_pemilik) REFERENCES pengguna (_id),
  CONSTRAINT fk_trn_format FOREIGN KEY (id_format) REFERENCES draft_format (_id) ON DELETE SET NULL,
  CONSTRAINT ck_turnamen_tanggal CHECK (tanggal_mulai IS NULL OR tanggal_selesai IS NULL OR tanggal_selesai >= tanggal_mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE tim_master (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nama_tim VARCHAR(40) NOT NULL,
  id_pemilik VARCHAR(16) COLLATE utf8mb4_bin NULL,
  singkatan VARCHAR(10) NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  id_pemilik_kunci VARCHAR(16) COLLATE utf8mb4_bin GENERATED ALWAYS AS (IFNULL(id_pemilik, '')) STORED INVISIBLE,
  UNIQUE KEY uq_tim_nama (id_pemilik_kunci, nama_tim),
  CONSTRAINT fk_tim_pemilik FOREIGN KEY (id_pemilik) REFERENCES pengguna (_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE player (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nickname VARCHAR(30) NOT NULL,
  id_tim VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_server VARCHAR(16) COLLATE utf8mb4_bin NULL,
  \`rank\` ENUM('Warrior', 'Elite', 'Master', 'Grandmaster', 'Epic', 'Legend', 'Mythic', 'Mythical Honor', 'Mythical Glory', 'Mythical Immortal') NULL,
  lane_utama ENUM('EXP Lane', 'Jungle', 'Mid Lane', 'Gold Lane', 'Roam') NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  UNIQUE KEY uq_player_tim_nickname (id_tim, nickname),
  CONSTRAINT fk_player_tim FOREIGN KEY (id_tim) REFERENCES tim_master (_id),
  CONSTRAINT fk_player_server FOREIGN KEY (id_server) REFERENCES server (_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE player_backup (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  nickname VARCHAR(30) NOT NULL,
  id_tim VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_server VARCHAR(16) COLLATE utf8mb4_bin NULL,
  \`rank\` VARCHAR(30) NULL,
  lane_utama VARCHAR(20) NULL,
  aktif TINYINT(1) NOT NULL DEFAULT 1,
  waktu_backup DATETIME(3) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE player_hero_stat (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  id_hero VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_player VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  total_match_hero INT NOT NULL DEFAULT 0,
  total_menang INT NOT NULL DEFAULT 0,
  mmr_hero INT NOT NULL DEFAULT 1000,
  UNIQUE KEY uq_stat_hero_player (id_hero, id_player),
  CONSTRAINT fk_phs_hero FOREIGN KEY (id_hero) REFERENCES hero (_id),
  CONSTRAINT fk_phs_player FOREIGN KEY (id_player) REFERENCES player (_id),
  CONSTRAINT ck_stat_menang CHECK (total_menang >= 0 AND total_menang <= total_match_hero),
  CONSTRAINT ck_stat_mmr CHECK (mmr_hero BETWEEN 0 AND 5000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE \`match\` (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  id_format VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_pemilik VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_turnamen VARCHAR(16) COLLATE utf8mb4_bin NULL,
  nama_match VARCHAR(80) NULL,
  id_seri VARCHAR(16) COLLATE utf8mb4_bin NULL,
  bo INT NULL,
  tahap VARCHAR(40) NULL,
  game_ke INT NULL,
  tanggal_match DATETIME(3) NOT NULL,
  status ENUM('Terjadwal', 'Berlangsung', 'Selesai') NOT NULL,
  pemenang ENUM('BLUE', 'RED') NULL,
  durasi_draft_detik INT NULL,
  KEY idx_match_pemilik (id_pemilik, tanggal_match),
  KEY idx_match_seri (id_seri, game_ke),
  CONSTRAINT fk_match_format FOREIGN KEY (id_format) REFERENCES draft_format (_id),
  CONSTRAINT fk_match_pemilik FOREIGN KEY (id_pemilik) REFERENCES pengguna (_id),
  CONSTRAINT fk_match_turnamen FOREIGN KEY (id_turnamen) REFERENCES turnamen (_id),
  CONSTRAINT ck_match_bo CHECK (bo IS NULL OR bo IN (1, 3, 5, 7)),
  CONSTRAINT ck_match_pemenang CHECK (pemenang IS NULL OR status = 'Selesai')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE team (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  id_match VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_tim_master VARCHAR(16) COLLATE utf8mb4_bin NULL,
  nama_tim VARCHAR(40) NOT NULL,
  warna_aksi ENUM('BLUE', 'RED') NOT NULL,
  UNIQUE KEY uq_match_sisi (id_match, warna_aksi),
  CONSTRAINT fk_team_match FOREIGN KEY (id_match) REFERENCES \`match\` (_id) ON DELETE CASCADE,
  CONSTRAINT fk_team_master FOREIGN KEY (id_tim_master) REFERENCES tim_master (_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE draft_action (
  _id VARCHAR(16) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  id_match VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  id_team VARCHAR(16) COLLATE utf8mb4_bin NOT NULL,
  turn_number INT NOT NULL,
  tipe_aksi ENUM('BAN', 'PICK') NOT NULL,
  status ENUM('Selesai', 'Timeout') NOT NULL,
  id_hero VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_player VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_spell VARCHAR(16) COLLATE utf8mb4_bin NULL,
  id_emblem VARCHAR(16) COLLATE utf8mb4_bin NULL,
  lane ENUM('EXP Lane', 'Jungle', 'Mid Lane', 'Gold Lane', 'Roam') NULL,
  durasi_detik INT NULL,
  waktu_aksi DATETIME(3) NOT NULL,
  UNIQUE KEY uq_match_turn (id_match, turn_number),
  UNIQUE KEY uq_match_hero (id_match, id_hero),
  KEY idx_action_player (id_player, tipe_aksi, status),
  CONSTRAINT fk_da_match FOREIGN KEY (id_match) REFERENCES \`match\` (_id) ON DELETE CASCADE,
  CONSTRAINT fk_da_team FOREIGN KEY (id_team) REFERENCES team (_id) ON DELETE CASCADE,
  CONSTRAINT fk_da_hero FOREIGN KEY (id_hero) REFERENCES hero (_id),
  CONSTRAINT fk_da_player FOREIGN KEY (id_player) REFERENCES player (_id),
  CONSTRAINT fk_da_spell FOREIGN KEY (id_spell) REFERENCES spell (_id),
  CONSTRAINT fk_da_emblem FOREIGN KEY (id_emblem) REFERENCES emblem (_id),
  CONSTRAINT ck_action_hero_status CHECK ((status = 'Timeout' AND id_hero IS NULL) OR (status = 'Selesai' AND id_hero IS NOT NULL)),
  CONSTRAINT ck_action_detail_pick CHECK (tipe_aksi = 'PICK' OR (id_player IS NULL AND lane IS NULL AND id_spell IS NULL AND id_emblem IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE VIEW v_draft_board AS
SELECT a._id, a.id_match, a.turn_number, a.tipe_aksi, a.status, a.lane, a.durasi_detik,
       a.id_hero, a.id_player, a.id_spell, a.id_emblem,
       h.nama_hero AS hero, t.nama_tim AS tim, t.warna_aksi AS sisi,
       p.nickname AS pemain, sp.nama_spell AS spell, e.nama_emblem AS emblem
FROM draft_action a
JOIN team t ON t._id = a.id_team
LEFT JOIN hero h ON h._id = a.id_hero
LEFT JOIN player p ON p._id = a.id_player
LEFT JOIN spell sp ON sp._id = a.id_spell
LEFT JOIN emblem e ON e._id = a.id_emblem;

CREATE VIEW v_hero_stats AS
SELECT h._id, h.nama_hero, h.harga_bp, h.aktif,
       COALESCE(da.total_ban, 0) AS total_ban,
       COALESCE(da.total_pick, 0) AS total_pick,
       COALESCE(st.total_match, 0) AS total_match,
       COALESCE(st.total_menang, 0) AS total_menang,
       st.avg_mmr,
       CASE WHEN COALESCE(st.total_match, 0) > 0 THEN ROUND(st.total_menang * 100 / st.total_match, 1) END AS win_rate
FROM hero h
LEFT JOIN (
  SELECT id_hero,
         SUM(IF(tipe_aksi = 'BAN', 1, 0)) AS total_ban,
         SUM(IF(tipe_aksi = 'PICK', 1, 0)) AS total_pick
  FROM draft_action
  WHERE id_hero IS NOT NULL
  GROUP BY id_hero
) da ON da.id_hero = h._id
LEFT JOIN (
  SELECT id_hero,
         SUM(total_match_hero) AS total_match,
         SUM(total_menang) AS total_menang,
         ROUND(AVG(mmr_hero), 0) AS avg_mmr
  FROM player_hero_stat
  GROUP BY id_hero
) st ON st.id_hero = h._id;

CREATE VIEW v_draft_format_tidak_konsisten AS
SELECT f._id, f.nama_format, f.total_ban, f.total_pick, COUNT(l.turn) AS jumlah_langkah
FROM draft_format f
LEFT JOIN draft_format_langkah l ON l.id_format = f._id
GROUP BY f._id, f.nama_format, f.total_ban, f.total_pick
HAVING (f.total_ban + f.total_pick) <> COUNT(l.turn);
`;

// Urutan hapus anak -> induk agar aman terhadap FOREIGN KEY tanpa memutus koneksi
const URUTAN_HAPUS = [
  'draft_action', 'team', 'match', 'player_hero_stat', 'player_backup',
  'player', 'tim_master', 'turnamen', 'draft_format_langkah', 'draft_format',
  'emblem_atribut', 'emblem', 'spell', 'hero_role', 'hero', 'role', 'server',
  'sesi', 'pengguna',
];

let lockConn = null;
let sumberSkema = null;

function cariSchemaSql() {
  for (const p of SCHEMA_KANDIDAT) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function siapkanSkema() {
  if (!lockConn) {
    lockConn = await mysql.createConnection({
      host: process.env.DB_HOST || '127.0.0.1',
      port: parseInt(process.env.DB_PORT, 10) || 3306,
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      multipleStatements: true,
    });
    const [r] = await lockConn.query("SELECT GET_LOCK('draft_pick_sql_test_suite', 120) AS ok");
    if (!r[0] || r[0].ok !== 1) throw new Error('Gagal memperoleh kunci MySQL untuk database tes.');
  }

  const fileSchema = cariSchemaSql();
  await lockConn.query('DROP DATABASE IF EXISTS `' + TEST_DB + '`');
  await lockConn.query('CREATE DATABASE `' + TEST_DB + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
  await lockConn.query('USE `' + TEST_DB + '`');

  if (fileSchema) {
    sumberSkema = path.relative(ROOT, fileSchema);
    let isi = fs.readFileSync(fileSchema, 'utf8');
    // Pastikan CREATE DATABASE / USE di schema.sql tidak mengarah ke database produksi
    isi = isi.replace(/CREATE\s+DATABASE[\s\S]*?;\s*/gi, '').replace(/USE\s+[`\w]+\s*;\s*/gi, '');
    await lockConn.query(isi);
  } else {
    sumberSkema = 'cadangan (db/schema.sql belum tersedia)';
    await lockConn.query(FALLBACK_DDL);
  }

  initSemua();
  return { db: sql, testDb: TEST_DB, sumberSkema };
}

function initSemua() {
  draft.init(sql);
  tim.init(sql);
  ekstra.init(sql);
  auth.init(sql);
  akses.init(sql);
  analisis.init(sql);
}

async function kosongkan() {
  for (const tabel of URUTAN_HAPUS) {
    await sql.exec('DELETE FROM `' + tabel + '`');
  }
}

async function tutupTes() {
  await sql.tutup();
  if (lockConn) {
    try { await lockConn.query("SELECT RELEASE_LOCK('draft_pick_sql_test_suite')"); } catch { /* abaikan */ }
    await lockConn.end();
    lockConn = null;
  }
}

async function sisipFormat(id, { nama = 'Mini', kategori = 'Tournament', durasi = 30, aktif = true, urutan = [] } = {}) {
  const totalBan = urutan.filter((u) => u.tipe === 'BAN').length;
  const totalPick = urutan.filter((u) => u.tipe === 'PICK').length;
  await sql.sisip(sql, 'draft_format', {
    _id: id,
    nama_format: nama,
    kategori,
    durasi_giliran_detik: durasi,
    total_ban: totalBan,
    total_pick: totalPick,
    aktif,
  });
  for (const u of urutan) {
    await sql.sisip(sql, 'draft_format_langkah', {
      id_format: id,
      turn: u.turn,
      sisi: u.sisi,
      tipe: u.tipe,
      fase: u.fase,
    });
  }
}

module.exports = {
  TEST_DB, sql, siapkanSkema, initSemua, kosongkan, tutupTes, sisipFormat,
  infoSkema: () => sumberSkema,
};
