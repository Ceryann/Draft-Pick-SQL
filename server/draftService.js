'use strict';
/*
 * Logika draft di sisi backend.
 * Backend sengaja tipis: urutan langkah dibaca dari draft_format_langkah, dan aturan hero/giliran ganda
 * ditegakkan oleh unique index (uq_match_hero, uq_match_turn) serta CHECK dan FOREIGN KEY di MySQL.
 * Pemeriksaan di file ini hanya untuk pesan galat yang ramah dan aturan tambahan (pemain/lane/skin/spell/emblem).
 *
 * Dua mode pencatatan digabung menjadi satu alur terpadu: match dapat langsung dimulai
 * atau dijadwalkan (status Terjadwal), dengan tanggal pertandingan opsional (bawaan hari ini).
 * Timer dan durasi giliran opsional, serta detail pick (pemain, lane, skin, spell, emblem)
 * boleh diisi langsung saat draft maupun dilengkapi setelah draft selesai.
 */

const LANES = ['EXP Lane', 'Jungle', 'Mid Lane', 'Gold Lane', 'Roam'];
const SISI = ['BLUE', 'RED'];
const BO_PILIHAN = [1, 3, 5, 7];
const DETAIL_PICK = ['id_player', 'lane', 'id_skin', 'id_spell', 'id_emblem'];

class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const sql = require('./sql');
const { satu, ada, sisip, ubahBaris, ulang, nama } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

const isi = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const rapikan = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const adaIsi = (o) => Object.keys(o).length > 0;
const teks = (v) => String(v);
const benar = (v) => v === true || v === 'true';

// _id berurutan, mis. "A00136". Angka dibandingkan sebagai bilangan supaya A99999 < A100000.
// `r` = transaksi yang sedang berjalan; `kunci` = true memakai SELECT ... FOR UPDATE.
async function nomorBerikut(r, tabel, kolom, awalan, kunci) {
  const [b] = await r.q(
    'SELECT MAX(CAST(SUBSTRING(' + nama(kolom) + ', ' + (awalan.length + 1) + ') AS UNSIGNED)) AS n FROM ' + nama(tabel)
    + (kunci ? ' FOR UPDATE' : ''),
  );
  return (Number(b && b.n) || 0) + 1;
}
const formatId = (awalan, n, lebar) => awalan + String(n).padStart(lebar, '0');
async function idBerikut(tabel, awalan, lebar, r = db) {
  return formatId(awalan, await nomorBerikut(r, tabel, '_id', awalan), lebar);
}
// Satu transaksi: ambil _id berikutnya lalu jalankan `isiData(id, t)`. Diulang bila _id keburu dipakai.
const denganId = (tabel, awalan, lebar, isiData) =>
  ulang(() => db.tx(async (t) => isiData(await idBerikut(tabel, awalan, lebar, t), t)));

// ---------------------------------------------------------------------
// Format draft: array `urutan` disusun ulang dari tabel anak draft_format_langkah
// ---------------------------------------------------------------------
async function lengkapiFormat(daftar, r = db) {
  if (!daftar.length) return daftar;
  const langkah = await r.q('SELECT id_format, turn, sisi, tipe, fase FROM draft_format_langkah WHERE id_format IN (?) ORDER BY id_format, turn', [daftar.map((f) => f._id)]);
  return daftar.map((f) => Object.assign({}, f, {
    urutan: langkah.filter((l) => l.id_format === f._id).map(({ turn, sisi, tipe, fase }) => ({ turn, sisi, tipe, fase })),
  }));
}
async function ambilFormat(id, { aktif = false } = {}, r = db) {
  const f = await satu(r, 'SELECT * FROM draft_format WHERE _id = ?' + (aktif ? ' AND aktif = TRUE' : ''), [teks(id)]);
  return f ? (await lengkapiFormat([f], r))[0] : null;
}

// ---------------------------------------------------------------------
// Tanggal dan waktu (zona Asia/Jakarta). Tanggal yang tidak ada (mis. 31 Februari) ditolak.
// ---------------------------------------------------------------------
function parseTanggal(v, nama) {
  const s = String(v ?? '');
  const d = new Date(s + 'T00:00:00+07:00');
  const sama = /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime())
    && d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }) === s;
  if (!sama) throw new AppError(400, nama + ' harus berupa tanggal yang valid (YYYY-MM-DD).');
  return d;
}
function parseWaktu(v, nama) { // "YYYY-MM-DDTHH:mm" dari input datetime-local
  const s = String(v ?? '');
  const d = new Date(s + ':00+07:00');
  const sama = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && !Number.isNaN(d.getTime())
    && d.toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }) === s.replace('T', ' ') + ':00';
  if (!sama) throw new AppError(400, nama + ' harus berupa tanggal dan jam yang valid.');
  return d;
}

// ---------------------------------------------------------------------
// Membuat dan memulai match
// ---------------------------------------------------------------------
async function timUntuk(id, sisi) {
  const t = await satu(db, 'SELECT * FROM tim_master WHERE _id = ?', [teks(id)]);
  if (!t) throw new AppError(400, 'Tim ' + sisi + ' tidak ditemukan.');
  if (t.aktif === false) throw new AppError(409, 'Tim ' + t.nama_tim + ' nonaktif. Aktifkan dulu di halaman Tim & Roster.');
  return t;
}

// `pemilik` (tahap 5): id pengguna yang membuat match. Tim Blue, tim Red, dan turnamen harus satu pemilik;
// match mengikuti pemilik itu. Tanpa `pemilik` (admin atau data lama) pemiliknya diambil dari tim Blue.
async function buatMatch(body, pemilik) {
  if (!isi(body.id_tim_biru) || !isi(body.id_tim_merah)) throw new AppError(400, 'Pilih tim Blue dan tim Red.');
  if (teks(body.id_tim_biru) === teks(body.id_tim_merah)) throw new AppError(400, 'Tim Blue dan Red tidak boleh sama.');
  const [biru, merah] = await Promise.all([timUntuk(body.id_tim_biru, 'Blue'), timUntuk(body.id_tim_merah, 'Red')]);
  const pemilikMatch = pemilik !== undefined ? pemilik : biru.id_pemilik;
  if (biru.id_pemilik !== pemilikMatch) throw new AppError(400, 'Tim Blue tidak ditemukan.');
  if (merah.id_pemilik !== pemilikMatch) throw new AppError(400, pemilik !== undefined ? 'Tim Red tidak ditemukan.' : 'Tim Blue dan Red harus milik pengguna yang sama.');

  let turnamen = null;
  if (isi(body.id_turnamen)) {
    turnamen = await satu(db, 'SELECT * FROM turnamen WHERE _id = ?', [teks(body.id_turnamen)]);
    if (!turnamen || turnamen.id_pemilik !== pemilikMatch) throw new AppError(400, 'Turnamen tidak ditemukan.');
    if (turnamen.aktif === false) throw new AppError(409, 'Turnamen ' + turnamen.nama_turnamen + ' nonaktif.');
  }
  const namaMatch = rapikan(body.nama_match);
  if ([...namaMatch].length > 80) throw new AppError(400, 'Nama match maksimal 80 karakter.');
  const tahap = rapikan(body.tahap);
  if ([...tahap].length > 40) throw new AppError(400, 'Tahap maksimal 40 karakter.');
  let bo = 1;
  if (isi(body.bo)) {
    bo = Number(body.bo);
    if (!BO_PILIHAN.includes(bo)) throw new AppError(400, 'BO harus 1, 3, 5, atau 7.');
  }
  let gameKe;
  if (isi(body.game_ke)) {
    gameKe = Number(body.game_ke);
    if (!Number.isInteger(gameKe) || gameKe < 1 || gameKe > 99) throw new AppError(400, 'Game ke- harus bilangan bulat 1 sampai 99.');
  }
  if ((tahap || gameKe) && !turnamen && bo === 1) throw new AppError(400, 'Tahap dan game ke- hanya untuk match yang masuk turnamen.');
  if (tahap && !turnamen) throw new AppError(400, 'Tahap hanya untuk match yang masuk turnamen.');

  // Format: pilihan sendiri, atau format bawaan turnamen
  const idFormat = isi(body.id_format) ? body.id_format : (turnamen && turnamen.id_format);
  const format = idFormat ? await ambilFormat(idFormat, { aktif: true }) : null;
  if (!format) throw new AppError(400, 'Format pertandingan tidak ditemukan atau tidak aktif.');
  if (format.kategori === 'Ranked' && bo > 1) throw new AppError(400, 'Format Ranked hanya 1 game (tidak menggunakan BO).');
  if (bo > 1 && !gameKe) gameKe = 1;

  // Waktu dan status awal
  const terjadwal = benar(body.terjadwal);
  let status = 'Berlangsung', tanggalMatch = new Date();
  if (terjadwal) {
    if (isi(body.tanggal_match)) throw new AppError(400, 'Match terjadwal memakai waktu jadwal, bukan tanggal terpisah.');
    if (!isi(body.jadwal)) throw new AppError(400, 'Isi waktu jadwal pertandingan.');
    status = 'Terjadwal';
    tanggalMatch = parseWaktu(body.jadwal, 'Jadwal');
  } else if (isi(body.tanggal_match)) {
    tanggalMatch = parseTanggal(body.tanggal_match, 'Tanggal pertandingan');
  }

  const doc = { id_format: format._id, tanggal_match: tanggalMatch, status };
  if (pemilikMatch) doc.id_pemilik = pemilikMatch;
  if (turnamen) doc.id_turnamen = turnamen._id;
  if (namaMatch) doc.nama_match = namaMatch;
  if (bo > 1) doc.bo = bo;
  if (tahap) doc.tahap = tahap;
  if (gameKe) doc.game_ke = gameKe;
  return getState(await simpanMatch(doc, biru, merah, { seriBaru: bo > 1 }));
}

// Match beserta dua baris team ditulis dalam satu transaksi: tidak mungkin ada match tanpa tim.
function simpanMatch(isiMatch, biru, merah, { seriBaru = false } = {}) {
  return denganId('match', 'M', 3, async (idM, t) => {
    const doc = Object.assign({ _id: idM }, isiMatch);
    if (seriBaru) doc.id_seri = formatId('SR', await nomorBerikut(t, 'match', 'id_seri', 'SR'), 3);
    await sisip(t, 'match', doc);
    const n = await nomorBerikut(t, 'team', '_id', 'T');
    let i = 0;
    for (const [tim, warna] of [[biru, 'BLUE'], [merah, 'RED']]) {
      await sisip(t, 'team', { _id: formatId('T', n + i++, 4), id_match: idM, id_tim_master: tim._id, nama_tim: tim.nama_tim, warna_aksi: warna });
    }
    return idM;
  });
}

// Terjadwal -> Berlangsung. Waktu match diganti dengan saat dimulai.
const matchDari = (id, r = db) => satu(r, 'SELECT * FROM `match` WHERE _id = ?', [teks(id)]);
async function matchAda(id) {
  const m = await matchDari(id);
  if (!m) throw new AppError(404, 'Match tidak ditemukan.');
  return m;
}
async function mulaiMatch(idMatch) {
  await matchAda(idMatch);
  const r = await db.exec("UPDATE `match` SET status = 'Berlangsung', tanggal_match = ? WHERE _id = ? AND status = 'Terjadwal'", [new Date(), idMatch]);
  if (!r.affectedRows) throw new AppError(409, 'Match ini tidak berstatus Terjadwal.');
  return getState(idMatch);
}

// Ringkasan seri BO3/BO5/BO7: jumlah kemenangan per tim, status selesai, dan daftar game.
async function infoSeri(idSeri) {
  if (!idSeri) return null;
  const games = await db.q('SELECT * FROM `match` WHERE id_seri = ? ORDER BY game_ke, tanggal_match', [idSeri]);
  if (!games.length) return null;
  const teams = await db.q('SELECT * FROM team WHERE id_match IN (?)', [games.map((g) => g._id)]);
  const byMatch = new Map();
  for (const t of teams) {
    if (!byMatch.has(t.id_match)) byMatch.set(t.id_match, {});
    byMatch.get(t.id_match)[t.warna_aksi] = t;
  }
  const g1 = byMatch.get(games[0]._id) || {};
  const timA = g1.BLUE ? { id_tim_master: g1.BLUE.id_tim_master, nama_tim: g1.BLUE.nama_tim, skor: 0 } : null;
  const timB = g1.RED ? { id_tim_master: g1.RED.id_tim_master, nama_tim: g1.RED.nama_tim, skor: 0 } : null;
  const samaTim = (a, b) => a && b && (a.id_tim_master && b.id_tim_master ? a.id_tim_master === b.id_tim_master : a.nama_tim === b.nama_tim);

  const daftarGame = games.map((g) => {
    const tm = byMatch.get(g._id) || {};
    const tMenang = g.status === 'Selesai' && g.pemenang ? tm[g.pemenang] : null;
    if (tMenang) {
      if (samaTim(tMenang, timA)) timA.skor += 1;
      else if (samaTim(tMenang, timB)) timB.skor += 1;
    }
    return {
      _id: g._id,
      game_ke: g.game_ke,
      status: g.status,
      pemenang: g.pemenang || null,
      pemenang_nama: tMenang ? tMenang.nama_tim : null,
      blue: tm.BLUE ? tm.BLUE.nama_tim : null,
      red: tm.RED ? tm.RED.nama_tim : null,
    };
  });

  const bo = games[0].bo || 1;
  const butuhMenang = Math.ceil(bo / 2);
  const pemenangSeri = timA && timA.skor >= butuhMenang ? timA : timB && timB.skor >= butuhMenang ? timB : null;
  const adaAktif = games.some((g) => g.status !== 'Selesai');
  return {
    id_seri: idSeri,
    bo,
    butuh_menang: butuhMenang,
    jumlah_game: games.length,
    selesai: !!pemenangSeri || (games.length >= bo && !adaAktif),
    bisa_lanjut: !pemenangSeri && !adaAktif && games.length < bo,
    pemenang_seri: pemenangSeri ? { id_tim_master: pemenangSeri.id_tim_master, nama_tim: pemenangSeri.nama_tim } : null,
    tim: [timA, timB].filter(Boolean),
    games: daftarGame,
  };
}

// Membuat game berikutnya di dalam seri BO3/BO5/BO7 yang sama.
async function buatGameBerikutnya(idMatch, body = {}) {
  const match = await matchAda(idMatch);
  if (!match.id_seri || !(match.bo > 1)) throw new AppError(400, 'Match ini bukan seri BO (multi-game).');

  const seri = await infoSeri(match.id_seri);
  if (seri.games.some((g) => g.status !== 'Selesai')) {
    throw new AppError(409, 'Selesaikan game yang sedang berjalan lebih dulu.');
  }
  if (seri.pemenang_seri) {
    throw new AppError(409, 'Seri BO' + seri.bo + ' sudah selesai dimenangkan oleh ' + seri.pemenang_seri.nama_tim + '.');
  }
  if (seri.jumlah_game >= seri.bo) {
    throw new AppError(409, 'Semua game dalam seri BO' + seri.bo + ' sudah dimainkan.');
  }

  const lastGame = seri.games[seri.games.length - 1];
  const lastTeams = await db.q('SELECT * FROM team WHERE id_match = ?', [lastGame._id]);
  const lastBlue = lastTeams.find((t) => t.warna_aksi === 'BLUE');
  const lastRed = lastTeams.find((t) => t.warna_aksi === 'RED');
  if (!lastBlue || !lastRed || !lastBlue.id_tim_master || !lastRed.id_tim_master) {
    throw new AppError(400, 'Tim pada game sebelumnya tidak terhubung ke tim permanen.');
  }

  const tukar = body.tukar !== false;
  const [biru, merah] = await Promise.all([
    timUntuk((tukar ? lastRed : lastBlue).id_tim_master, 'Blue'),
    timUntuk((tukar ? lastBlue : lastRed).id_tim_master, 'Red'),
  ]);

  const tanggalMatch = isi(body.tanggal_match)
    ? parseTanggal(body.tanggal_match, 'Tanggal pertandingan')
    : (match.tanggal_match ? new Date(match.tanggal_match) : new Date());

  const doc = {
    id_format: match.id_format,
    id_seri: match.id_seri,
    bo: match.bo,
    game_ke: seri.jumlah_game + 1,
    tanggal_match: tanggalMatch,
    status: 'Berlangsung',
  };
  if (match.id_pemilik) doc.id_pemilik = match.id_pemilik;
  if (match.id_turnamen) doc.id_turnamen = match.id_turnamen;
  if (match.nama_match) doc.nama_match = match.nama_match;
  if (match.tahap) doc.tahap = match.tahap;
  return getState(await simpanMatch(doc, biru, merah));
}

// Urutan hapus mengikuti FOREIGN KEY: langkah draft, lalu tim, lalu match.
async function hapusBarisMatch(t, idMatch) {
  await t.exec('DELETE FROM draft_action WHERE id_match = ?', [idMatch]);
  await t.exec('DELETE FROM team WHERE id_match = ?', [idMatch]);
  await t.exec('DELETE FROM `match` WHERE _id = ?', [idMatch]);
}

// Hanya match Terjadwal (belum ada langkah draft) yang boleh dibatalkan.
async function batalkanJadwal(idMatch) {
  const m = await matchAda(idMatch);
  if (m.status !== 'Terjadwal') throw new AppError(409, 'Hanya match Terjadwal yang bisa dibatalkan.');
  await db.tx((t) => hapusBarisMatch(t, idMatch));
  return { dihapus: true };
}

// Membatalkan match yang sedang dalam fase draft (Berlangsung), ikut menghapus tim dan langkah draftnya.
async function batalkanMatch(idMatch) {
  const m = await matchAda(idMatch);
  if (m.status !== 'Berlangsung') throw new AppError(409, 'Hanya match yang sedang berlangsung yang bisa dibatalkan.');
  await db.tx((t) => hapusBarisMatch(t, idMatch));
  return { dihapus: true };
}

async function hapusSatuMatch(m, t) {
  if (m.status === 'Selesai' && m.pemenang) {
    const sisi = new Map((await t.q('SELECT _id, warna_aksi FROM team WHERE id_match = ?', [m._id])).map((x) => [x._id, x.warna_aksi]));
    const picks = await t.q("SELECT * FROM draft_action WHERE id_match = ? AND tipe_aksi = 'PICK'", [m._id]);
    for (const a of picks) {
      if (a.id_hero && a.id_player) {
        await ubahStat(a.id_hero, a.id_player, sisi.get(a.id_team) === m.pemenang, -1, t);
      }
    }
  }
  await hapusBarisMatch(t, m._id);
}

// Menghapus riwayat match (atau seluruh seri BO bila seri=true) dan menarik statistik pemain-hero bila sudah selesai.
async function hapusRiwayat(idMatch, { seri = false } = {}) {
  const m = await matchAda(idMatch);
  const daftar = seri && m.id_seri
    ? await db.q('SELECT * FROM `match` WHERE id_seri = ?', [m.id_seri])
    : [m];
  await ulang(() => db.tx(async (t) => { for (const item of daftar) await hapusSatuMatch(item, t); }));
  return { dihapus: daftar.length };
}

// ---------------------------------------------------------------------
// Keadaan match
// ---------------------------------------------------------------------
async function getState(idMatch) {
  const match = await matchAda(idMatch);
  const format = await ambilFormat(match.id_format);
  const teamList = await db.q('SELECT * FROM team WHERE id_match = ? ORDER BY _id', [match._id]);
  const aksi = await db.q('SELECT * FROM v_draft_board WHERE id_match = ? ORDER BY turn_number', [match._id]);
  const turnamen = match.id_turnamen ? await satu(db, 'SELECT * FROM turnamen WHERE _id = ?', [match.id_turnamen]) : null;

  const teams = {}, roster = {};
  for (const t of teamList) {
    teams[t.warna_aksi] = { _id: t._id, nama_tim: t.nama_tim, id_tim_master: t.id_tim_master };
    // Roster otomatis mengikuti tim permanen; tidak ada input pemain per match
    const anggota = t.id_tim_master ? await db.q('SELECT * FROM player WHERE id_tim = ? AND (aktif IS NULL OR aktif = TRUE)', [t.id_tim_master]) : [];
    roster[t.warna_aksi] = anggota
      .map((p) => ({ _id: p._id, nickname: p.nickname, lane_utama: p.lane_utama }))
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'id', { sensitivity: 'base' }));
  }
  // Awal giliran berjalan: saat langkah sebelumnya dicatat (atau saat match dimulai). Dipakai timer agar tidak reset saat halaman dimuat ulang.
  const terakhir = await langkahTerakhir(match._id);
  const mulaiGiliran = terakhir ? terakhir.waktu_aksi : match.tanggal_match;
  const seri = match.id_seri ? await infoSeri(match.id_seri) : null;
  return {
    match, format, teams, roster, seri,
    turnamen: turnamen ? { _id: turnamen._id, nama_turnamen: turnamen.nama_turnamen } : null,
    aksi,
    terpakai: aksi.filter((a) => a.id_hero).map((a) => a.id_hero),
    langkah_berikut: format.urutan[aksi.length] || null,
    selesai_draft: aksi.length >= format.urutan.length,
    pick_belum_lengkap: aksi.filter((a) => a.tipe_aksi === 'PICK' && a.id_hero && (!a.id_player || !a.lane)).length,
    mulai_giliran: mulaiGiliran,
  };
}

const langkahTerakhir = (idMatch) => satu(db, 'SELECT * FROM draft_action WHERE id_match = ? ORDER BY turn_number DESC LIMIT 1', [idMatch]);

// ---------------------------------------------------------------------
// Detail pick: pemain, lane, skin, battle spell, emblem
// ---------------------------------------------------------------------
// `nilai` adalah nilai akhir yang diinginkan (kosong = tidak diisi). `kecuali` = nomor giliran yang
// sedang diubah (tidak dihitung sebagai pemakaian ganda). `sebelumnya` = isi langkah itu sekarang.
async function periksaDetail(st, sisi, hero, nilai, kecuali, sebelumnya) {
  const hasil = {};
  const pickLain = st.aksi.filter((a) => a.tipe_aksi === 'PICK' && a.id_hero && a.turn_number !== kecuali);

  let pemain = null;
  if (isi(nilai.id_player)) {
    pemain = await satu(db, 'SELECT * FROM player WHERE _id = ?', [teks(nilai.id_player)]);
    if (!pemain) throw new AppError(400, 'Pemain tidak ditemukan.');
    const timMaster = st.teams[sisi].id_tim_master;
    if (timMaster && pemain.id_tim !== timMaster) throw new AppError(409, pemain.nickname + ' bukan anggota roster ' + st.teams[sisi].nama_tim + '.');
    if (pemain.aktif === false && pemain._id !== sebelumnya.id_player) throw new AppError(409, pemain.nickname + ' nonaktif di roster.');
    if (pickLain.some((a) => a.id_player === pemain._id)) throw new AppError(409, pemain.nickname + ' sudah memilih hero di match ini.');
    hasil.id_player = pemain._id;
  }

  if (isi(nilai.lane)) {
    if (!LANES.includes(nilai.lane)) throw new AppError(400, 'Lane tidak dikenal.');
    if (pickLain.some((a) => a.sisi === sisi && a.lane === nilai.lane)) throw new AppError(409, nilai.lane + ' sudah dipakai tim ' + sisi + '.');
    hasil.lane = nilai.lane;
  }

  if (isi(nilai.id_skin)) {
    if (!pemain) throw new AppError(422, 'Pilih pemain dulu sebelum memilih skin.');
    const skin = await satu(db, 'SELECT * FROM hero_skin WHERE _id = ?', [teks(nilai.id_skin)]);
    if (!skin || skin.id_hero !== hero) throw new AppError(422, 'Skin tidak cocok dengan hero yang dipilih.');
    if (!await ada(db, 'SELECT 1 AS x FROM punya_skin WHERE id_player = ? AND id_skin = ?', [pemain._id, skin._id])) throw new AppError(422, pemain.nickname + ' belum memiliki skin tersebut.');
    hasil.id_skin = skin._id;
  }

  // Battle setup: spell dan emblem opsional, tetapi kalau diisi harus ada di koleksinya.
  if (isi(nilai.id_spell)) {
    const spell = await satu(db, 'SELECT _id FROM spell WHERE _id = ?', [teks(nilai.id_spell)]);
    if (!spell) throw new AppError(422, 'Battle spell tidak ditemukan.');
    hasil.id_spell = spell._id;
  }
  if (isi(nilai.id_emblem)) {
    const emblem = await satu(db, 'SELECT _id FROM emblem WHERE _id = ?', [teks(nilai.id_emblem)]);
    if (!emblem) throw new AppError(422, 'Emblem tidak ditemukan.');
    hasil.id_emblem = emblem._id;
  }
  return hasil;
}

// ---------------------------------------------------------------------
// Langkah draft
// ---------------------------------------------------------------------
function pastikanBerlangsung(match) {
  if (match.status === 'Terjadwal') throw new AppError(409, 'Match belum dimulai.');
  if (match.status !== 'Berlangsung') throw new AppError(409, 'Match sudah ditutup.');
}

const heroDari = (id) => satu(db, 'SELECT * FROM hero WHERE _id = ?', [teks(id)]);

async function lakukanAksi(idMatch, body) {
  const st = await getState(idMatch);
  pastikanBerlangsung(st.match);
  const langkah = st.langkah_berikut;
  if (!langkah) throw new AppError(409, 'Semua langkah draft sudah selesai. Lanjut ke ringkasan.');
  if (body.turn !== undefined && Number(body.turn) !== langkah.turn) {
    throw new AppError(409, 'Giliran sudah berubah. Muat ulang halaman.');
  }

  const doc = {
    id_match: st.match._id,
    id_team: st.teams[langkah.sisi]._id,
    turn_number: langkah.turn,
    tipe_aksi: langkah.tipe,
    status: body.timeout ? 'Timeout' : 'Selesai',
    waktu_aksi: new Date(),
  };
  // Durasi giliran opsional: dicatat bila dikirim oleh timer klien.
  if (isi(body.durasi_detik)) doc.durasi_detik = Math.min(600, Math.max(0, Math.round(Number(body.durasi_detik) || 0)));

  if (!body.timeout) {
    if (!body.id_hero) throw new AppError(400, 'Pilih hero terlebih dahulu.');
    const hero = await heroDari(body.id_hero);
    if (!hero || hero.aktif === false) throw new AppError(400, 'Hero tidak ditemukan atau nonaktif.');
    doc.id_hero = hero._id;
    if (langkah.tipe === 'PICK') Object.assign(doc, await periksaDetail(st, langkah.sisi, hero._id, body, null, {}));
  }

  // ER_DUP_ENTRY (uq_match_hero, uq_match_turn) dan pelanggaran CHECK/FK ditangani oleh error handler
  await denganId('draft_action', 'A', 5, (id, t) => sisip(t, 'draft_action', Object.assign({ _id: id }, doc)));
  return getState(idMatch);
}

// Koreksi satu langkah: ganti hero, atau lengkapi/ubah pemain, lane, skin, spell, dan emblem.
// Selama match berlangsung semua langkah boleh dikoreksi. Setelah ditutup hanya detail pick,
// karena hero menentukan statistik. Nilai kosong ('' atau null) menghapus isian.
async function ubahAksi(idMatch, turn, body) {
  const st = await getState(idMatch);
  if (st.match.status === 'Terjadwal') throw new AppError(409, 'Match belum dimulai.');
  const nomor = Number(turn);
  const a = Number.isFinite(nomor) ? await satu(db, 'SELECT * FROM draft_action WHERE id_match = ? AND turn_number = ?', [idMatch, nomor]) : null;
  const baris = st.aksi.find((x) => x.turn_number === nomor);
  if (!a || !baris) throw new AppError(404, 'Langkah tidak ditemukan.');
  const tutup = st.match.status === 'Selesai';
  const set = {}, unset = {};

  let heroAkhir = a.id_hero;
  if (body.id_hero !== undefined) {
    if (isi(body.id_hero) && body.id_hero !== a.id_hero) {
      if (tutup) throw new AppError(409, 'Match sudah ditutup, hero tidak bisa diubah. Detail pick masih bisa dilengkapi.');
      const hero = await heroDari(body.id_hero);
      if (!hero || hero.aktif === false) throw new AppError(400, 'Hero tidak ditemukan atau nonaktif.');
      heroAkhir = set.id_hero = hero._id;
      if (a.status === 'Timeout') set.status = 'Selesai';
    } else if (!isi(body.id_hero) && a.id_hero) {
      throw new AppError(400, 'Hero tidak boleh dikosongkan. Hapus langkah lewat "Batalkan langkah terakhir".');
    }
  }

  if (a.tipe_aksi === 'PICK') {
    const nilai = {};
    DETAIL_PICK.forEach((k) => { nilai[k] = body[k] !== undefined ? body[k] : a[k]; });
    if (set.id_hero && body.id_skin === undefined) nilai.id_skin = null; // skin milik hero lama tidak ikut
    if (!heroAkhir) {
      if (DETAIL_PICK.some((k) => isi(nilai[k]))) throw new AppError(409, 'Isi hero dulu sebelum mengisi detail pick.');
    } else {
      const hasil = await periksaDetail(st, baris.sisi, heroAkhir, nilai, nomor, a);
      DETAIL_PICK.forEach((k) => {
        if (hasil[k] === undefined) { if (a[k] !== undefined) unset[k] = ''; } else if (hasil[k] !== a[k]) set[k] = hasil[k];
      });
    }
  }

  const kosongkan = Object.keys(unset);
  if (!adaIsi(set) && !kosongkan.length) return getState(idMatch);

  // Langkah dan statistik berubah bersama dalam satu transaksi.
  await ulang(() => db.tx(async (t) => {
    await ubahBaris(t, 'draft_action', a._id, set, kosongkan);
    // Match sudah ditutup dengan pemenang: statistik pemain-hero ikut disesuaikan bila pemainnya berubah.
    if (tutup && st.match.pemenang && a.tipe_aksi === 'PICK' && a.id_hero) {
      const lama = a.id_player;
      const baru = set.id_player !== undefined ? set.id_player : (unset.id_player !== undefined ? undefined : a.id_player);
      if (lama !== baru) {
        const menang = baris.sisi === st.match.pemenang;
        if (lama) await ubahStat(a.id_hero, lama, menang, -1, t);
        if (baru) await ubahStat(a.id_hero, baru, menang, 1, t);
      }
    }
  }));
  return getState(idMatch);
}

async function batalkanAksiTerakhir(idMatch) {
  const match = await matchAda(idMatch);
  if (match.status !== 'Berlangsung') throw new AppError(409, 'Match belum dimulai atau sudah ditutup, langkah tidak bisa dibatalkan.');
  const t = await langkahTerakhir(match._id);
  if (!t) throw new AppError(409, 'Belum ada langkah yang bisa dibatalkan.');
  await db.exec('DELETE FROM draft_action WHERE _id = ?', [t._id]);
  return getState(idMatch);
}

// Statistik pemain-hero: tanda +1 menambah (upsert), -1 mengurangi. `r` = transaksi pemanggil bila ada.
async function ubahStat(idHero, idPlayer, menang, tanda, r) {
  if (!r) return ulang(() => db.tx((t) => ubahStat(idHero, idPlayer, menang, tanda, t)));
  const dMenang = menang ? tanda : 0;
  if (tanda <= 0) {
    await r.exec('UPDATE player_hero_stat SET total_match_hero = total_match_hero + ?, total_menang = total_menang + ? WHERE id_hero = ? AND id_player = ?',
      [tanda, dMenang, idHero, idPlayer]);
    return;
  }
  const id = formatId('PHS', await nomorBerikut(r, 'player_hero_stat', '_id', 'PHS', true), 4);
  // ON DUPLICATE KEY juga terpicu oleh bentrok PRIMARY KEY, jadi penambahan dijaga IF agar baris pasangan lain
  // tidak pernah ikut berubah. _id sudah diambil dengan FOR UPDATE sehingga bentrok itu praktis tidak terjadi.
  await r.exec(
    'INSERT INTO player_hero_stat (_id, id_hero, id_player, total_match_hero, total_menang, mmr_hero) VALUES (?, ?, ?, ?, ?, 1000) '
    + 'ON DUPLICATE KEY UPDATE total_match_hero = total_match_hero + IF(id_hero = ? AND id_player = ?, ?, 0), '
    + 'total_menang = total_menang + IF(id_hero = ? AND id_player = ?, ?, 0)',
    [id, idHero, idPlayer, tanda, dMenang, idHero, idPlayer, tanda, idHero, idPlayer, dMenang],
  );
}

async function tutupMatch(idMatch, pemenang) {
  const st = await getState(idMatch);
  pastikanBerlangsung(st.match);
  if (!st.selesai_draft) throw new AppError(409, 'Draft belum selesai (' + st.aksi.length + ' dari ' + st.format.urutan.length + ' langkah).');
  if (pemenang && !SISI.includes(pemenang)) throw new AppError(400, 'Pemenang harus BLUE atau RED.');

  await ulang(() => db.tx(async (t) => {
    const set = { status: 'Selesai' };
    const [total] = await t.q('SELECT SUM(durasi_detik) AS detik, COUNT(durasi_detik) AS n FROM draft_action WHERE id_match = ?', [st.match._id]);
    if (total && Number(total.n) > 0) set.durasi_draft_detik = Number(total.detik);
    if (pemenang) set.pemenang = pemenang;
    // Syarat status mencegah dua penutupan bersamaan menghitung statistik dua kali.
    const r = await t.exec(
      'UPDATE `match` SET ' + Object.keys(set).map((k) => nama(k) + ' = ?').join(', ') + " WHERE _id = ? AND status = 'Berlangsung'",
      Object.values(set).concat(st.match._id),
    );
    if (!r.affectedRows) throw new AppError(409, 'Match sudah ditutup.');

    // Jika pemenang dicatat, perbarui statistik pemain-hero (upsert per pick yang pemainnya sudah diisi).
    // Pick yang dilengkapi setelah match ditutup disesuaikan oleh ubahAksi.
    if (pemenang) {
      for (const a of st.aksi.filter((x) => x.tipe_aksi === 'PICK' && x.id_hero && x.id_player)) {
        await ubahStat(a.id_hero, a.id_player, a.sisi === pemenang, 1, t);
      }
    }
  }));
  return getState(idMatch);
}

module.exports = {
  init, AppError, LANES, BO_PILIHAN, idBerikut, denganId, parseTanggal, ubahStat, infoSeri, ambilFormat, lengkapiFormat,
  buatMatch, buatGameBerikutnya, mulaiMatch, batalkanJadwal, batalkanMatch, hapusRiwayat, getState, lakukanAksi, ubahAksi, batalkanAksiTerakhir, tutupMatch,
};