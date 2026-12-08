'use strict';
/*
 * Turnamen, tim permanen (tim_master), dan roster pemain.
 * Aturan nama kembar ditegakkan oleh unique index MySQL (uq_tim_nama, uq_turnamen_nama,
 * uq_player_tim_nickname); pemeriksaan di sini hanya untuk pesan galat yang ramah.
 */

const draft = require('./draftService');
const sql = require('./sql');

const { AppError, LANES, idBerikut, parseTanggal } = draft;
const { satu, ada, sisip, ubahBaris, ulang, indexBentrok, nama: id_ } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

const MAKS_NICKNAME = 30;
const MAKS_TEMPEL = 50; // batas pemain sekali tempel

// ---------------------------------------------------------------------
// Pembantu teks
// ---------------------------------------------------------------------
const rapikan = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const kunci = (s) => rapikan(s).toLowerCase();
const huruf = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const panjang = (s) => [...s].length;
const urut = (daftar, field) => daftar.slice().sort((a, b) => String(a[field]).localeCompare(String(b[field]), 'id', { sensitivity: 'base' }));
const benar = (v) => v === true || v === 'true';

function teksWajib(v, nama, maks) {
  const t = rapikan(v);
  if (!t) throw new AppError(400, nama + ' wajib diisi.');
  if (panjang(t) > maks) throw new AppError(400, nama + ' maksimal ' + maks + ' karakter.');
  return t;
}
function teksOpsional(v, nama, maks) {
  const t = rapikan(v);
  if (!t) return null;
  if (panjang(t) > maks) throw new AppError(400, nama + ' maksimal ' + maks + ' karakter.');
  return t;
}

// ---------------------------------------------------------------------
// Lane: nama resmi dan sebutan singkat yang lazim ("jg", "gold", dst.)
// ---------------------------------------------------------------------
const PETA_LANE = (() => {
  const m = {};
  LANES.forEach((l) => { m[huruf(l)] = l; });
  Object.assign(m, { exp: 'EXP Lane', jungler: 'Jungle', jg: 'Jungle', mid: 'Mid Lane', gold: 'Gold Lane', roamer: 'Roam' });
  return m;
})();
const kenaliLane = (v) => PETA_LANE[huruf(v)] || null;

function laneOpsional(v) {
  if (v === undefined || v === null || rapikan(v) === '') return null;
  const l = kenaliLane(v);
  if (!l) throw new AppError(400, 'Lane "' + rapikan(v) + '" tidak dikenal (' + LANES.join(', ') + ').');
  return l;
}

// ---------------------------------------------------------------------
// Penguraian daftar pemain yang ditempel (murni, tanpa database)
// Satu pemain per baris: "nickname" atau "nickname, lane" (pemisah koma, titik koma, tab, atau |).
// ---------------------------------------------------------------------
function parseRoster(teks) {
  const hasil = { pemain: [], galat: [] };
  const terlihat = new Set();
  let pertama = true;

  String(teks ?? '').split(/\r?\n/).forEach((mentah, i) => {
    const no = i + 1;
    const t = mentah.trim();
    if (!t) return;
    const kolom = t.split(/[\t,;|]/).map(rapikan);
    while (kolom.length > 1 && kolom[kolom.length - 1] === '') kolom.pop();

    // Baris judul dari spreadsheet ("nickname, lane") dilewati tanpa dianggap galat
    if (pertama) {
      pertama = false;
      if (kolom.length >= 2 && ['nickname', 'nama', 'pemain', 'player', 'ign'].includes(huruf(kolom[0]))
        && ['lane', 'laneutama', 'role', 'posisi'].includes(huruf(kolom[1]))) return;
    }

    const tolak = (alasan) => hasil.galat.push({ no, teks: t, alasan });
    const nickname = kolom[0];
    if (!nickname) return tolak('Nickname kosong.');
    if (panjang(nickname) > MAKS_NICKNAME) return tolak('Nickname maksimal ' + MAKS_NICKNAME + ' karakter.');
    if (kolom.length > 2) return tolak('Terlalu banyak kolom. Tulis satu pemain per baris: nickname, lane.');

    let lane = null;
    if (kolom[1]) {
      lane = kenaliLane(kolom[1]);
      if (!lane) return tolak('Lane "' + kolom[1] + '" tidak dikenal (' + LANES.join(', ') + ').');
    }
    if (terlihat.has(kunci(nickname))) return tolak('Nickname kembar dalam daftar yang ditempel.');
    if (hasil.pemain.length >= MAKS_TEMPEL) return tolak('Melebihi batas ' + MAKS_TEMPEL + ' pemain sekali tempel.');

    terlihat.add(kunci(nickname));
    const p = { no, nickname };
    if (lane) p.lane_utama = lane;
    hasil.pemain.push(p);
  });
  return hasil;
}

// ---------------------------------------------------------------------
// Pembantu database
// ---------------------------------------------------------------------
// `saring` = pasangan kolom/nilai (kolom dari kode, bukan dari pengguna).
function where(saring) {
  const k = Object.keys(saring || {});
  return { klausa: k.length ? ' WHERE ' + k.map((x) => id_(x) + ' = ?').join(' AND ') : '', params: k.map((x) => saring[x]) };
}
const semua = (tabel, saring) => { const w = where(saring); return db.q('SELECT * FROM ' + id_(tabel) + w.klausa, w.params); };
const cariId = (tabel, id) => satu(db, 'SELECT * FROM ' + id_(tabel) + ' WHERE _id = ?', [String(id)]);

async function cekKembar(tabel, field, nilai, pesan, { kecuali, filter } = {}) {
  const daftar = await semua(tabel, filter);
  if (daftar.some((d) => d._id !== kecuali && kunci(d[field]) === kunci(nilai))) throw new AppError(409, pesan);
}

async function pemainDipakai(ids, r = db) {
  for (const tabel of ['draft_action', 'player_hero_stat', 'punya_skin']) {
    if (await ada(r, 'SELECT 1 AS x FROM ' + id_(tabel) + ' WHERE id_player IN (?) LIMIT 1', [ids])) return true;
  }
  return false;
}

const ubah = (tabel, id, set, unset) => ubahBaris(db, tabel, id, set, Object.keys(unset));
const nonaktifkan = (tabel, id) => ubahBaris(db, tabel, id, { aktif: false });

// INSERT dengan _id berurutan; mengembalikan baris seperti dokumen yang disisipkan.
const simpanBaru = (tabel, awalan, lebar, isiBaris) => draft.denganId(tabel, awalan, lebar, async (id, t) => {
  const doc = Object.assign({ _id: id }, isiBaris);
  await sisip(t, tabel, doc);
  return doc;
});

// ---------------------------------------------------------------------
// Tim permanen
// ---------------------------------------------------------------------
async function timAda(id) {
  const t = await cariId('tim_master', id);
  if (!t) throw new AppError(404, 'Tim tidak ditemukan.');
  return t;
}
async function timUntukRoster(id) {
  const t = await timAda(id);
  if (t.aktif === false) throw new AppError(409, 'Tim ini nonaktif. Aktifkan dulu sebelum mengubah roster.');
  return t;
}

// `pemilik` (tahap 5): id pengguna pemilik; kosong = semua tim (admin).
const saringPemilik = (pemilik) => (pemilik ? { id_pemilik: pemilik } : {});

async function daftarTim(pemilik) {
  const [tim, hitung] = await Promise.all([
    semua('tim_master', saringPemilik(pemilik)),
    db.q('SELECT id_tim, COUNT(*) AS n FROM player WHERE id_tim IS NOT NULL AND (aktif IS NULL OR aktif = TRUE) GROUP BY id_tim'),
  ]);
  const n = new Map(hitung.map((x) => [x.id_tim, Number(x.n)]));
  return urut(tim.map((t) => Object.assign({}, t, { jumlah_pemain: n.get(t._id) || 0 })), 'nama_tim');
}

async function ambilTim(id) {
  const tim = await timAda(id);
  const pemain = urut(await semua('player', { id_tim: id }), 'nickname');
  return { tim, pemain };
}

async function buatTim(body, pemilik) {
  const nama = teksWajib(body.nama_tim, 'Nama tim', 40);
  const singkatan = teksOpsional(body.singkatan, 'Singkatan', 10);
  // Nama tim unik per pemilik: dua analis boleh sama-sama punya "ONIC".
  await cekKembar('tim_master', 'nama_tim', nama, 'Tim "' + nama + '" sudah ada.', { filter: saringPemilik(pemilik) });
  const isiTim = { nama_tim: nama, aktif: true };
  if (pemilik) isiTim.id_pemilik = pemilik;
  if (singkatan) isiTim.singkatan = singkatan;
  return simpanBaru('tim_master', 'TIM', 3, isiTim);
}

async function ubahTim(id, body) {
  const lama = await timAda(id);
  const set = {}, unset = {};
  if (body.nama_tim !== undefined) {
    set.nama_tim = teksWajib(body.nama_tim, 'Nama tim', 40);
    await cekKembar('tim_master', 'nama_tim', set.nama_tim, 'Tim "' + set.nama_tim + '" sudah ada.', { kecuali: id, filter: saringPemilik(lama.id_pemilik) });
  }
  if (body.singkatan !== undefined) {
    const s = teksOpsional(body.singkatan, 'Singkatan', 10);
    if (s) set.singkatan = s; else unset.singkatan = '';
  }
  if (body.aktif !== undefined) set.aktif = benar(body.aktif);
  await ubah('tim_master', id, set, unset);
  return cariId('tim_master', id);
}

async function hapusTim(id) {
  await timAda(id);
  return db.tx(async (t) => {
    const ids = (await t.q('SELECT _id FROM player WHERE id_tim = ?', [id])).map((p) => p._id);
    const punyaMatch = await ada(t, 'SELECT 1 AS x FROM team WHERE id_tim_master = ? LIMIT 1', [id]);
    if (punyaMatch || (ids.length && await pemainDipakai(ids, t))) {
      await ubahBaris(t, 'tim_master', id, { aktif: false });
      return { dinonaktifkan: true, pesan: 'Tim ini sudah punya riwayat match atau statistik, jadi dinonaktifkan (tidak dihapus).' };
    }
    // Roster dulu, baru tim (FOREIGN KEY); keduanya dalam satu transaksi.
    if (ids.length) await t.exec('DELETE FROM player WHERE id_tim = ?', [id]);
    await t.exec('DELETE FROM tim_master WHERE _id = ?', [id]);
    return { dihapus: true };
  });
}

// ---------------------------------------------------------------------
// Roster
// ---------------------------------------------------------------------
async function tambahPemain(idTim, body) {
  await timUntukRoster(idTim);
  const nickname = teksWajib(body.nickname, 'Nickname', MAKS_NICKNAME);
  const lane = laneOpsional(body.lane_utama);
  await cekKembar('player', 'nickname', nickname, 'Nickname "' + nickname + '" sudah ada di tim ini.', { filter: { id_tim: idTim } });
  const isiPemain = { nickname, id_tim: idTim, aktif: true };
  if (lane) isiPemain.lane_utama = lane;
  return simpanBaru('player', 'P', 4, isiPemain);
}

async function tempelPemain(idTim, teks) {
  await timUntukRoster(idTim);
  if (!rapikan(teks)) throw new AppError(400, 'Tempel dulu daftar pemain (satu pemain per baris).');

  const { pemain, galat } = parseRoster(teks);
  const dilewati = galat.map((g) => ({ no: g.no, nickname: g.teks, alasan: g.alasan }));

  const roster = await semua('player', { id_tim: idTim });
  const sudah = new Map(roster.map((p) => [kunci(p.nickname), p]));
  const baru = [];
  pemain.forEach((p) => {
    const lama = sudah.get(kunci(p.nickname));
    if (!lama) return baru.push(p);
    dilewati.push({ no: p.no, nickname: p.nickname, alasan: lama.aktif === false ? 'Sudah ada di roster (nonaktif). Aktifkan lewat tabel roster.' : 'Sudah ada di roster.' });
  });

  let ditambah = [];
  if (baru.length) {
    // Satu transaksi. Baris yang bentrok gagal sendiri (dilaporkan), baris lain tetap masuk.
    const hasil = await ulang(() => db.tx(async (t) => {
      const awal = parseInt((await idBerikut('player', 'P', 4, t)).slice(1), 10);
      const masuk = [], gagal = [];
      for (const p of baru) {
        const d = { _id: 'P' + String(awal + masuk.length).padStart(4, '0'), nickname: p.nickname, id_tim: idTim, aktif: true };
        if (p.lane_utama) d.lane_utama = p.lane_utama;
        try {
          await sisip(t, 'player', d);
          masuk.push(d);
        } catch (e) {
          const kembar = e.code === 'ER_DUP_ENTRY' && indexBentrok(e) !== 'PRIMARY';
          const ditolak = e.code === 'ER_CHECK_CONSTRAINT_VIOLATED' || e.code === 'ER_DATA_TOO_LONG';
          if (!kembar && !ditolak) throw e;
          gagal.push({ no: p.no, nickname: p.nickname, alasan: kembar ? 'Nickname sudah ada di tim ini.' : 'Ditolak oleh aturan database MySQL.' });
        }
      }
      return { masuk, gagal };
    }));
    ditambah = hasil.masuk;
    dilewati.push(...hasil.gagal);
  }
  dilewati.sort((a, b) => a.no - b.no);
  return { ditambah, dilewati };
}

async function ubahPemain(id, body) {
  const p = await cariId('player', id);
  if (!p) throw new AppError(404, 'Pemain tidak ditemukan.');
  const set = {}, unset = {};
  if (body.nickname !== undefined) {
    set.nickname = teksWajib(body.nickname, 'Nickname', MAKS_NICKNAME);
    await cekKembar('player', 'nickname', set.nickname, 'Nickname "' + set.nickname + '" sudah ada di tim ini.', { kecuali: id, filter: p.id_tim ? { id_tim: p.id_tim } : { _id: id } });
  }
  if (body.lane_utama !== undefined) {
    const l = laneOpsional(body.lane_utama);
    if (l) set.lane_utama = l; else unset.lane_utama = '';
  }
  if (body.aktif !== undefined) set.aktif = benar(body.aktif);
  await ubah('player', id, set, unset);
  return cariId('player', id);
}

async function hapusPemain(id) {
  if (!await cariId('player', id)) throw new AppError(404, 'Pemain tidak ditemukan.');
  if (await pemainDipakai([id])) {
    await nonaktifkan('player', id);
    return { dinonaktifkan: true, pesan: 'Pemain ini sudah tercatat di draft atau statistik, jadi dinonaktifkan (tidak dihapus).' };
  }
  await db.exec('DELETE FROM player WHERE _id = ?', [id]);
  return { dihapus: true };
}

// ---------------------------------------------------------------------
// Skin milik pemain (punya_skin). Pick hanya boleh memakai skin yang dimiliki pemainnya (F13, dicek
// di draftService); fungsi ini satu-satunya jalan mengisi dan mengurangi kepemilikan itu.
// Pasangan pemain-skin dijaga unik oleh uq_punya_skin; pemeriksaan di sini untuk pesan yang ramah.
// ---------------------------------------------------------------------
async function tambahSkinPemain(idPemain, idSkin) {
  if (!idSkin) throw new AppError(400, 'Pilih skin yang akan ditambahkan.');
  const [pemain, skin] = await Promise.all([cariId('player', idPemain), cariId('hero_skin', idSkin)]);
  if (!pemain) throw new AppError(404, 'Pemain tidak ditemukan.');
  if (!skin) throw new AppError(404, 'Skin tidak ditemukan.');
  if (await ada(db, 'SELECT 1 AS x FROM punya_skin WHERE id_player = ? AND id_skin = ?', [idPemain, skin._id])) throw new AppError(409, pemain.nickname + ' sudah memiliki skin ' + skin.nama_skin + '.');
  await simpanBaru('punya_skin', 'PS', 4, { id_player: idPemain, id_skin: skin._id });
  return { id_player: idPemain, id_skin: skin._id, nama_skin: skin.nama_skin };
}

// Mencabut kepemilikan tidak mengubah draft lama: draft_action menyimpan id_skin yang dipakai saat itu.
async function cabutSkinPemain(idPemain, idSkin) {
  const r = await db.exec('DELETE FROM punya_skin WHERE id_player = ? AND id_skin = ?', [idPemain, String(idSkin)]);
  if (!r.affectedRows) throw new AppError(404, 'Pemain tidak memiliki skin tersebut.');
  return { dicabut: true };
}

// ---------------------------------------------------------------------
// Turnamen
// ---------------------------------------------------------------------
// Tanggal "YYYY-MM-DD" (zona Asia/Jakarta). Tanggal yang tidak ada (mis. 31 Februari) ditolak.
function tanggalOpsional(v, nama) {
  if (v === undefined || v === null || v === '') return null;
  return parseTanggal(v, nama);
}

async function formatOpsional(v) {
  if (v === undefined || v === null || v === '') return null;
  const f = await cariId('draft_format', v);
  if (!f) throw new AppError(400, 'Format pertandingan tidak ditemukan.');
  return f._id;
}

function cekUrutanTanggal(t) {
  if (t.tanggal_mulai && t.tanggal_selesai && t.tanggal_selesai < t.tanggal_mulai) {
    throw new AppError(400, 'Tanggal selesai tidak boleh sebelum tanggal mulai.');
  }
}

async function turnamenAda(id) {
  const t = await cariId('turnamen', id);
  if (!t) throw new AppError(404, 'Turnamen tidak ditemukan.');
  return t;
}

async function daftarTurnamen(pemilik) {
  const [daftar, hitung] = await Promise.all([
    semua('turnamen', saringPemilik(pemilik)),
    db.q('SELECT id_turnamen, COUNT(*) AS n FROM `match` WHERE id_turnamen IS NOT NULL GROUP BY id_turnamen'),
  ]);
  const n = new Map(hitung.map((x) => [x.id_turnamen, Number(x.n)]));
  return urut(daftar.map((t) => Object.assign({}, t, { jumlah_match: n.get(t._id) || 0 })), 'nama_turnamen');
}

async function buatTurnamen(body, pemilik) {
  const nama = teksWajib(body.nama_turnamen, 'Nama turnamen', 80);
  const doc = { nama_turnamen: nama, aktif: true };
  if (pemilik) doc.id_pemilik = pemilik;
  const idFormat = await formatOpsional(body.id_format);
  if (idFormat) doc.id_format = idFormat;
  const mulai = tanggalOpsional(body.tanggal_mulai, 'Tanggal mulai');
  const selesai = tanggalOpsional(body.tanggal_selesai, 'Tanggal selesai');
  if (mulai) doc.tanggal_mulai = mulai;
  if (selesai) doc.tanggal_selesai = selesai;
  cekUrutanTanggal(doc);
  await cekKembar('turnamen', 'nama_turnamen', nama, 'Turnamen "' + nama + '" sudah ada.', { filter: saringPemilik(pemilik) });
  return simpanBaru('turnamen', 'TRN', 3, doc);
}

async function ubahTurnamen(id, body) {
  const lama = await turnamenAda(id);
  const set = {}, unset = {};
  const atur = (field, nilai) => { if (nilai === null) unset[field] = ''; else set[field] = nilai; };
  if (body.nama_turnamen !== undefined) {
    set.nama_turnamen = teksWajib(body.nama_turnamen, 'Nama turnamen', 80);
    await cekKembar('turnamen', 'nama_turnamen', set.nama_turnamen, 'Turnamen "' + set.nama_turnamen + '" sudah ada.', { kecuali: id, filter: saringPemilik(lama.id_pemilik) });
  }
  if (body.id_format !== undefined) atur('id_format', await formatOpsional(body.id_format));
  if (body.tanggal_mulai !== undefined) atur('tanggal_mulai', tanggalOpsional(body.tanggal_mulai, 'Tanggal mulai'));
  if (body.tanggal_selesai !== undefined) atur('tanggal_selesai', tanggalOpsional(body.tanggal_selesai, 'Tanggal selesai'));
  if (body.aktif !== undefined) set.aktif = benar(body.aktif);

  const akhir = Object.assign({}, lama, set);
  Object.keys(unset).forEach((f) => delete akhir[f]);
  cekUrutanTanggal(akhir);
  await ubah('turnamen', id, set, unset);
  return cariId('turnamen', id);
}

async function hapusTurnamen(id) {
  await turnamenAda(id);
  if (await ada(db, 'SELECT 1 AS x FROM `match` WHERE id_turnamen = ? LIMIT 1', [id])) {
    await nonaktifkan('turnamen', id);
    return { dinonaktifkan: true, pesan: 'Turnamen ini sudah punya match, jadi dinonaktifkan (tidak dihapus).' };
  }
  await db.exec('DELETE FROM turnamen WHERE _id = ?', [id]);
  return { dihapus: true };
}

module.exports = {
  init, parseRoster, kenaliLane,
  daftarTim, ambilTim, buatTim, ubahTim, hapusTim,
  tambahPemain, tempelPemain, ubahPemain, hapusPemain, tambahSkinPemain, cabutSkinPemain,
  daftarTurnamen, buatTurnamen, ubahTurnamen, hapusTurnamen,
};
