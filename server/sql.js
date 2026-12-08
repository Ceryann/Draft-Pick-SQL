'use strict';
/*
 * Lapisan akses data MySQL (kontrak bersama AI-B dan AI-C).
 *
 *   q(sql, params)     -> array baris. Kolom bernilai NULL dibuang dari objek; TINYINT(1) menjadi true/false.
 *   exec(sql, params)  -> { affectedRows, insertId }. affectedRows = baris yang COCOK (bukan hanya yang berubah).
 *   tx(async (t) => { await t.q(...); await t.exec(...); })  -> commit bila selesai, rollback bila melempar galat.
 *
 * Placeholder `?`. Array pada satu `?` diperluas menjadi daftar (untuk `IN (?)`); array kosong menjadi NULL,
 * jadi `IN (?)` tidak cocok dengan apa pun (hati-hati: `NOT IN (?)` dengan array kosong juga tidak cocok).
 * Tanggal disimpan UTC dan dibaca sebagai objek Date (JSON.stringify menjadikannya string ISO).
 *
 * mysql2 baru dimuat saat query pertama, sehingga tes bisa memakai implementasi tiruan tanpa MySQL:
 * semua service menerima objek { q, exec, tx } lewat init().
 */

let pool = null;

function buatPool() {
  const mysql = require('mysql2/promise');
  const p = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'draft_pick_sql',
    charset: 'utf8mb4',
    timezone: 'Z',
    dateStrings: false,
    decimalNumbers: true, // SUM() dan DECIMAL keluar sebagai angka, bukan string
    connectionLimit: parseInt(process.env.DB_POOL, 10) || 10,
    typeCast(field, next) {
      if (field.type === 'TINY' && field.length === 1) {
        const v = field.string();
        return v === null ? null : v !== '0';
      }
      return next();
    },
  });
  // NOW() dan TIMESTAMP ikut UTC, sama dengan konversi di sisi klien
  p.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
  return p;
}
const ambilPool = () => pool || (pool = buatPool());

// Nilai dari request tidak boleh mengubah bentuk query: objek biasa dijadikan teks JSON
// (bawaan mysql2 akan memperluasnya menjadi `kolom` = nilai).
function bersihParam(v) {
  if (v === undefined) return null;
  if (typeof v === 'number' && !Number.isFinite(v)) {
    const e = new Error('Isian angka tidak valid.'); e.status = 422; throw e;
  }
  if (Array.isArray(v)) return v.length ? v.map(bersihParam) : [null];
  if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) return JSON.stringify(v);
  return v;
}

function bersihBaris(baris) {
  const out = {};
  for (const k of Object.keys(baris)) if (baris[k] !== null && baris[k] !== undefined) out[k] = baris[k];
  return out;
}

const pembungkus = (ambil) => ({
  async q(sql, params = []) {
    const [rows] = await ambil().query(sql, params.map(bersihParam));
    return rows.map(bersihBaris);
  },
  async exec(sql, params = []) {
    const [r] = await ambil().query(sql, params.map(bersihParam));
    return { affectedRows: r.affectedRows, insertId: r.insertId };
  },
});

const dasar = pembungkus(ambilPool);

async function tx(fn) {
  const conn = await ambilPool().getConnection();
  try {
    await conn.beginTransaction();
    const hasil = await fn(pembungkus(() => conn));
    await conn.commit();
    return hasil;
  } catch (e) {
    try { await conn.rollback(); } catch { /* koneksi sudah putus; galat asli yang dilempar */ }
    throw e;
  } finally {
    conn.release();
  }
}

async function tutup() {
  if (pool) { const p = pool; pool = null; await p.end(); }
}

// ---------------------------------------------------------------------
// Pembantu. `r` = objek { q, exec } (database biasa atau transaksi).
// Nama tabel dan kolom hanya boleh berasal dari kode, tidak pernah dari input pengguna.
// ---------------------------------------------------------------------
function nama(id) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) throw new Error('Nama tabel/kolom tidak sah: ' + id);
  return '`' + id + '`';
}
const nilaiKolom = (v) => (Array.isArray(v) ? JSON.stringify(v) : v);

const satu = async (r, sql, params) => (await r.q(sql, params))[0] || null;
const ada = async (r, sql, params) => (await r.q(sql, params)).length > 0;

function sisip(r, tabel, doc) {
  const kolom = Object.keys(doc).filter((k) => doc[k] !== undefined);
  return r.exec(
    'INSERT INTO ' + nama(tabel) + ' (' + kolom.map(nama).join(', ') + ') VALUES (' + kolom.map(() => '?').join(', ') + ')',
    kolom.map((k) => nilaiKolom(doc[k])),
  );
}

// UPDATE satu baris berdasarkan _id. Kolom di `kosongkan` diisi NULL (pengganti $unset).
async function ubahBaris(r, tabel, id, set, kosongkan = []) {
  const kolom = Object.keys(set);
  if (!kolom.length && !kosongkan.length) return { affectedRows: 0 };
  const bagian = kolom.map((k) => nama(k) + ' = ?').concat(kosongkan.map((k) => nama(k) + ' = NULL'));
  return r.exec('UPDATE ' + nama(tabel) + ' SET ' + bagian.join(', ') + ' WHERE _id = ?', kolom.map((k) => nilaiKolom(set[k])).concat(id));
}

// Nama index dari pesan ER_DUP_ENTRY: "... for key 'tabel.uq_x'" (MySQL 8) atau "... for key 'uq_x'".
const indexBentrok = (e) => (String(e && e.message).match(/for key '(?:[^'.]+\.)?([^']+)'/) || [])[1];

// Mengulang transaksi bila dua permintaan berebut _id berurutan yang sama, atau terjadi deadlock.
async function ulang(fn, kali = 8) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      const bisaDiulang = e && (e.code === 'ER_LOCK_DEADLOCK' || (e.code === 'ER_DUP_ENTRY' && indexBentrok(e) === 'PRIMARY'));
      if (!bisaDiulang || i >= kali) throw e;
    }
  }
}

module.exports = { q: dasar.q, exec: dasar.exec, tx, tutup, nama, satu, ada, sisip, ubahBaris, indexBentrok, ulang, bersihParam, bersihBaris };
