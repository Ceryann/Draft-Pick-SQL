'use strict';
/*
 * Tambahan perbaikan UX:
 *  - setPemenang : mengisi, mengubah, atau mengosongkan pemenang match yang sudah ditutup.
 *                  Statistik pemain-hero ikut disesuaikan (cabut hasil lama, terapkan hasil baru).
 *  - tambahSkin  : membuat skin baru di data master oleh pengguna mana pun yang sudah masuk (sebelumnya hanya admin),
 *                  supaya analis bisa memberi skin ke pemain tanpa menunggu admin.
 */

const draft = require('./draftService');
const sql = require('./sql');

const { AppError, ubahStat } = draft;
const { satu, sisip, ulang } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

const SISI = ['BLUE', 'RED'];
const TIER = ['Basic', 'Elite', 'Epic', 'Special', 'Legend', 'Collector'];
const rapikan = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const kunci = (s) => rapikan(s).toLowerCase();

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

async function tambahSkin(body) {
  const hero = await satu(db, 'SELECT * FROM hero WHERE _id = ?', [String(body.id_hero || '')]);
  if (!hero) throw new AppError(400, 'Pilih hero untuk skin ini.');
  const nama = rapikan(body.nama_skin);
  if (!nama) throw new AppError(400, 'Nama skin wajib diisi.');
  if ([...nama].length > 60) throw new AppError(400, 'Nama skin maksimal 60 karakter.');
  if (!TIER.includes(body.tier)) throw new AppError(400, 'Tier harus salah satu dari: ' + TIER.join(', ') + '.');
  const doc = { id_hero: hero._id, nama_skin: nama, tier: body.tier };
  if (body.harga_diamond !== undefined && body.harga_diamond !== null && body.harga_diamond !== '') {
    const h = Number(body.harga_diamond);
    if (!Number.isFinite(h) || h < 0) throw new AppError(400, 'Harga diamond harus angka 0 atau lebih.');
    doc.harga_diamond = h;
  }
  const ada = await db.q('SELECT * FROM hero_skin WHERE id_hero = ?', [hero._id]);
  if (ada.some((s) => kunci(s.nama_skin) === kunci(nama))) throw new AppError(409, 'Skin "' + nama + '" untuk ' + hero.nama_hero + ' sudah ada.');
  return draft.denganId('hero_skin', 'SK', 4, async (id, t) => {
    const skin = Object.assign({ _id: id }, doc);
    await sisip(t, 'hero_skin', skin);
    return skin;
  });
}

module.exports = { init, setPemenang, tambahSkin };
