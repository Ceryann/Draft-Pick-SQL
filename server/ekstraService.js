'use strict';
/*
 * Tambahan perbaikan UX:
 *  - setPemenang : mengisi, mengubah, atau mengosongkan pemenang match yang sudah ditutup.
 *                  Statistik pemain-hero ikut disesuaikan (cabut hasil lama, terapkan hasil baru).
 */

const draft = require('./draftService');
const sql = require('./sql');

const { AppError, ubahStat } = draft;
const { satu, ulang } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

const SISI = ['BLUE', 'RED'];

async function setPemenang(idMatch, pemenang) {
  const m = await satu(db, 'SELECT * FROM `match` WHERE _id = ?', [idMatch]);
  if (!m) throw new AppError(404, 'Match tidak ditemukan.');
  if (m.status !== 'Selesai') throw new AppError(409, 'Pemenang bisa diubah setelah match ditutup. Saat match masih berjalan, pilih pemenang ketika menutupnya.');
  const baru = pemenang === undefined || pemenang === null || pemenang === '' ? null : String(pemenang);
  if (baru && !SISI.includes(baru)) throw new AppError(400, 'Pemenang harus BLUE atau RED.');
  const lama = m.pemenang || null;
  if (lama === baru) return { pemenang: baru, statistik_diperbarui: 0 };

  // Sisi tiap tim di match ini berasal dari tabel team; hanya pick yang pemainnya terisi masuk statistik.
  const diperbarui = await ulang(() => db.tx(async (t) => {
    const sisi = new Map((await t.q('SELECT _id, warna_aksi FROM team WHERE id_match = ?', [m._id])).map((x) => [x._id, x.warna_aksi]));
    const pick = (await t.q("SELECT * FROM draft_action WHERE id_match = ? AND tipe_aksi = 'PICK'", [m._id])).filter((a) => a.id_hero && a.id_player);
    for (const a of pick) {
      const s = sisi.get(a.id_team);
      if (lama) await ubahStat(a.id_hero, a.id_player, s === lama, -1, t);
      if (baru) await ubahStat(a.id_hero, a.id_player, s === baru, 1, t);
    }
    await t.exec('UPDATE `match` SET pemenang = ? WHERE _id = ?', [baru, m._id]);
    return pick.length;
  }));
  return { pemenang: baru, statistik_diperbarui: diperbarui };
}

module.exports = { init, setPemenang };
