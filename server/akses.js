'use strict';
/*
 * Tahap 5: pemisahan data per analis.
 *
 * Pemilik tercatat di tiga tabel "akar": tim_master, turnamen, dan match (field id_pemilik = _id pengguna).
 * Data lain mengikuti akarnya: pemain lewat id_tim, langkah draft lewat id_match, statistik lewat pemain.
 * Admin melihat semuanya; analis hanya miliknya. Dokumen milik orang lain dijawab 404 (bukan 403),
 * supaya keberadaannya tidak bisa ditebak dari kode galat.
 *
 * sebatas(ids, kolom) -> { klausa, params } untuk disisipkan ke WHERE (klausa "1=1" bagi admin).
 *
 * Fungsi lingkup() mengembalikan id pemilik untuk dipakai sebagai filter, atau undefined untuk admin (tanpa filter).
 */

const { AppError } = require('./draftService');
const sql = require('./sql');

const { satu, nama } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

const admin = (pelaku) => pelaku.peran === 'admin';
const lingkup = (pelaku) => (admin(pelaku) ? undefined : pelaku._id);
// Syarat kepemilikan untuk tabel akar: {} bagi admin, { id_pemilik } bagi analis.
const filterPemilik = (pelaku) => (admin(pelaku) ? {} : { id_pemilik: pelaku._id });
const milik = (pelaku, doc) => Boolean(doc) && (admin(pelaku) || doc.id_pemilik === pelaku._id);

async function ambilMilik(pelaku, tabel, id, pesan) {
  const d = await satu(db, 'SELECT * FROM ' + nama(tabel) + ' WHERE _id = ?', [String(id)]);
  if (!milik(pelaku, d)) throw new AppError(404, pesan);
  return d;
}
const pastikanTim = (pelaku, id) => ambilMilik(pelaku, 'tim_master', id, 'Tim tidak ditemukan.');
const pastikanTurnamen = (pelaku, id) => ambilMilik(pelaku, 'turnamen', id, 'Turnamen tidak ditemukan.');
const pastikanMatch = (pelaku, id) => ambilMilik(pelaku, 'match', id, 'Match tidak ditemukan.');

async function pastikanPemain(pelaku, id) {
  const p = await satu(db, 'SELECT * FROM player WHERE _id = ?', [String(id)]);
  if (!p) throw new AppError(404, 'Pemain tidak ditemukan.');
  if (!admin(pelaku)) {
    const t = p.id_tim ? await satu(db, 'SELECT * FROM tim_master WHERE _id = ?', [p.id_tim]) : null;
    if (!milik(pelaku, t)) throw new AppError(404, 'Pemain tidak ditemukan.');
  }
  return p;
}

// id tim, pemain, dan match milik seorang analis (null untuk admin = tanpa batas)
async function idTimMilik(pelaku) {
  if (admin(pelaku)) return null;
  return (await db.q('SELECT _id FROM tim_master WHERE id_pemilik = ?', [pelaku._id])).map((t) => t._id);
}
async function idPemainMilik(pelaku) {
  if (admin(pelaku)) return null;
  const tim = await idTimMilik(pelaku);
  return (await db.q('SELECT _id FROM player WHERE id_tim IN (?)', [tim])).map((p) => p._id);
}
async function idMatchMilik(pelaku) {
  if (admin(pelaku)) return null;
  return (await db.q('SELECT _id FROM `match` WHERE id_pemilik = ?', [pelaku._id])).map((m) => m._id);
}

// Pembatas statistik: "1=1" bagi admin; daftar id kosong tidak cocok dengan apa pun.
const sebatas = (ids, kolom) => {
  if (!ids) return { klausa: '1=1', params: [] };
  return ids.length
    ? { klausa: kolom.split('.').map(nama).join('.') + ' IN (?)', params: [ids] }
    : { klausa: '1=0', params: [] };
};

module.exports = {
  init, admin, lingkup, filterPemilik, milik,
  pastikanTim, pastikanTurnamen, pastikanMatch, pastikanPemain,
  idTimMilik, idPemainMilik, idMatchMilik, sebatas,
};
