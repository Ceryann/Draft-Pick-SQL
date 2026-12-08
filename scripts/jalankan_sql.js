'use strict';
/*
 * Penjalan file .sql dengan konfigurasi dari .env (padanan scripts/mongosh.js di versi Mongo).
 *
 * Pemakaian:  node scripts/jalankan_sql.js db/bersihkan_log.sql
 *             node scripts/jalankan_sql.js db/queries.sql
 *
 * File dipecah per pernyataan (akhir pernyataan = titik koma di ujung baris). Komentar "-- === Judul" dicetak
 * sebagai judul bagian. Galat satu pernyataan dicetak dan tidak menghentikan sisanya, supaya bagian
 * "ditolak seperti yang diharapkan" di queries.sql bisa diperlihatkan. Gunakan --ketat agar berhenti di galat pertama.
 * Modul ini juga mengekspor sambung() dan konfigurasi() yang dipakai scripts/seed.js.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Memuat .env bila server/loadEnv.js sudah ada; bila belum, memakai pemuat kecil bawaan.
function muatEnv() {
  try { return require('../server/loadEnv').loadEnv(); } catch (e) { /* lanjut ke pemuat bawaan */ }
  const berkas = path.join(ROOT, '.env');
  if (!fs.existsSync(berkas)) return { dimuat: false };
  fs.readFileSync(berkas, 'utf8').split(/\r?\n/).forEach((b) => {
    const m = b.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) return;
    let v = m[2];
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, '');
    process.env[m[1]] = v;
  });
  return { dimuat: true };
}

function konfigurasi() {
  const env = muatEnv();
  const database = process.env.DB_NAME || 'draft_pick_sql';
  if (!/^[A-Za-z0-9_]{1,64}$/.test(database)) throw new Error('DB_NAME hanya boleh huruf, angka, dan garis bawah.');
  return {
    dimuatEnv: Boolean(env.dimuat),
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database,
  };
}

// Koneksi dengan zona waktu UTC (kolom DATETIME menyimpan UTC). denganDatabase=false untuk CREATE DATABASE.
async function sambung({ denganDatabase = true, multi = false } = {}) {
  const mysql = require('mysql2/promise');
  const c = konfigurasi();
  const koneksi = await mysql.createConnection({
    host: c.host, port: c.port, user: c.user, password: c.password,
    database: denganDatabase ? c.database : undefined,
    charset: 'utf8mb4', timezone: 'Z', decimalNumbers: true, multipleStatements: multi,
  });
  await koneksi.query("SET time_zone = '+00:00'");
  return { koneksi, konfig: c };
}

// Memecah isi file .sql menjadi [{ judul, sql }]. Tidak memahami titik koma di dalam string atau BEGIN...END.
function pecah(teks) {
  const hasil = [];
  let judul = '', buf = [];
  teks.split(/\r?\n/).forEach((baris) => {
    const t = baris.trim();
    if (!buf.length && t.startsWith('--')) { const m = t.match(/^--\s*=+\s*(.+?)\s*=*\s*$/); if (m) judul = m[1]; return; }
    if (!buf.length && !t) return;
    if (t.startsWith('--')) return;
    buf.push(baris);
    if (t.endsWith(';')) {
      hasil.push({ judul, sql: buf.join('\n').trim().replace(/;$/, '') });
      judul = ''; buf = [];
    }
  });
  return hasil;
}

function cetakHasil(hasil) {
  const [baris] = hasil;
  if (Array.isArray(baris)) {
    if (!baris.length) { console.log('  (kosong)'); return; }
    console.table(baris.slice(0, 25));
    if (baris.length > 25) console.log('  ... ' + (baris.length - 25) + ' baris lagi');
  } else {
    console.log('  OK, baris terpengaruh: ' + (baris && baris.affectedRows !== undefined ? baris.affectedRows : 0));
  }
}

async function jalankanFile(berkas, { ketat = false } = {}) {
  const teks = fs.readFileSync(berkas, 'utf8');
  const { koneksi, konfig } = await sambung();
  console.log((konfig.dimuatEnv ? 'Konfigurasi dari .env' : '.env tidak ditemukan, memakai nilai bawaan')
    + ' | server: ' + konfig.host + ':' + konfig.port + ' | database: ' + konfig.database);
  let galat = 0;
  try {
    for (const { judul, sql } of pecah(teks)) {
      if (judul) console.log('\n=== ' + judul + ' ===');
      try { cetakHasil(await koneksi.query(sql)); } catch (e) {
        galat += 1;
        console.log('  GALAT ' + (e.code || '') + (e.errno ? ' (' + e.errno + ')' : '') + ': ' + e.message);
        if (ketat) throw e;
      }
    }
  } finally { await koneksi.end(); }
  return galat;
}

module.exports = { konfigurasi, sambung, pecah, jalankanFile, ROOT };

if (require.main === module) {
  const arg = process.argv[2];
  if (!arg) { console.error('Pemakaian: node scripts/jalankan_sql.js <file.sql> [--ketat]'); process.exit(2); }
  jalankanFile(path.resolve(ROOT, arg), { ketat: process.argv.includes('--ketat') })
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e.code === 'MODULE_NOT_FOUND' ? 'Paket mysql2 belum terpasang. Jalankan: npm install' : 'Gagal: ' + e.message);
      process.exit(1);
    });
}
