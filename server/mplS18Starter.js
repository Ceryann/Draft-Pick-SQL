'use strict';
/*
 * Pengisi data awal otomatis saat akun analis baru mendaftar mandiri:
 *  - 9 tim dan 64 pemain roster MPL Indonesia Season 18
 *  - Turnamen MPL Indonesia Season 18 (format F03)
 *  - Seluruh seri Playoff MPL ID S18 hingga Grand Final (8 seri, 41 game) beserta statistik pemain-hero
 *
 * Seluruh sisipan dijalankan dalam satu transaksi pemanggil (t) menggunakan bulk INSERT
 * agar atomik, cepat, dan aman saat ada pendaftaran bersamaan.
 */

const sql = require('./sql');
const { parseTanggal } = require('./draftService');
const {
  TURNAMEN_MPL_S18,
  ROSTER_MPL_S18,
  PEMAIN_PLAYOFF_S18,
  SERI_PLAYOFF_S18,
} = require('./mplS18Data');

const { satu, sisip, nama } = sql;

const rapikan = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const formatId = (awalan, n, lebar) => awalan + String(n).padStart(lebar, '0');

// Kumpulan nama hero yang dipakai di data Playoff (dihitung sekali saat modul dimuat).
const HERO_DIBUTUHKAN = (() => {
  const set = new Set();
  for (const seri of SERI_PLAYOFF_S18) {
    for (const g of seri.games) {
      for (const sisi of ['BLUE', 'RED']) {
        for (const h of g.bans[sisi]) if (h) set.add(rapikan(h));
        for (const p of g.picks[sisi]) if (p && p.hero) set.add(rapikan(p.hero));
      }
    }
  }
  return [...set];
})();

async function nomorBerikut(t, tabel, kolom, awalan) {
  const [b] = await t.q(
    'SELECT MAX(CAST(SUBSTRING(' + nama(kolom) + ', ' + (awalan.length + 1) + ') AS UNSIGNED)) AS n FROM ' + nama(tabel) + ' FOR UPDATE',
  );
  return (Number(b && b.n) || 0) + 1;
}

async function sisipBanyak(t, tabel, kolom, baris) {
  if (!baris.length) return;
  const nilai = baris.map((b) => kolom.map((k) => (b[k] === undefined ? null : b[k])));
  await t.exec(
    'INSERT INTO ' + nama(tabel) + ' (' + kolom.map(nama).join(', ') + ') VALUES ?',
    [nilai],
  );
}

/**
 * Menyisipkan 9 tim MPL ID S18 beserta seluruh rosternya untuk `idPengguna`.
 */
async function isiTimDanRoster(t, idPengguna) {
  const awalTim = await nomorBerikut(t, 'tim_master', '_id', 'TIM');
  const awalPemain = await nomorBerikut(t, 'player', '_id', 'P');

  const timRows = [];
  const pemainRows = [];
  const timMap = new Map();
  const pemainTimMap = new Map();

  let noPemain = awalPemain;
  ROSTER_MPL_S18.forEach((entri, idx) => {
    const idTim = formatId('TIM', awalTim + idx, 3);
    const timDoc = {
      _id: idTim,
      nama_tim: entri.nama_tim,
      id_pemilik: idPengguna,
      singkatan: entri.singkatan,
      aktif: true,
    };
    timRows.push(timDoc);
    timMap.set(rapikan(entri.nama_tim), timDoc);

    const petaNick = new Map();
    for (const p of entri.pemain) {
      const idPlayer = formatId('P', noPemain++, 4);
      pemainRows.push({
        _id: idPlayer,
        nickname: p.nickname,
        id_tim: idTim,
        lane_utama: p.lane_utama || null,
        aktif: true,
      });
      petaNick.set(rapikan(p.nickname), idPlayer);
    }
    pemainTimMap.set(rapikan(entri.nama_tim), petaNick);
  });

  await sisipBanyak(t, 'tim_master', ['_id', 'nama_tim', 'id_pemilik', 'singkatan', 'aktif'], timRows);
  await sisipBanyak(t, 'player', ['_id', 'nickname', 'id_tim', 'lane_utama', 'aktif'], pemainRows);
  return { timMap, pemainTimMap };
}

/**
 * Menyisipkan seluruh match seri Playoff (termasuk Grand Final), tim per match,
 * langkah draft_action, serta agregat player_hero_stat.
 */
async function isiPlayoff(t, idPengguna, idTurnamen, timMap, pemainTimMap, langkahFormat, heroMap) {
  let noMatch = await nomorBerikut(t, 'match', '_id', 'M');
  let noSeri = await nomorBerikut(t, 'match', 'id_seri', 'SR');
  let noTeam = await nomorBerikut(t, 'team', '_id', 'T');
  let noAksi = await nomorBerikut(t, 'draft_action', '_id', 'A');
  const awalStat = await nomorBerikut(t, 'player_hero_stat', '_id', 'PHS');

  const matchRows = [];
  const teamRows = [];
  const aksiRows = [];
  const statMap = new Map();

  for (const seri of SERI_PLAYOFF_S18) {
    const idSeri = formatId('SR', noSeri++, 3);
    const tanggalMatch = parseTanggal(seri.tanggal, 'Tanggal pertandingan');

    for (const g of seri.games) {
      const idMatch = formatId('M', noMatch++, 3);
      const timBlue = timMap.get(rapikan(g.blue));
      const timRed = timMap.get(rapikan(g.red));
      if (!timBlue || !timRed) throw new Error('Tim Playoff tidak ditemukan: ' + g.blue + ' / ' + g.red);

      matchRows.push({
        _id: idMatch,
        id_format: TURNAMEN_MPL_S18.id_format,
        id_pemilik: idPengguna,
        id_turnamen: idTurnamen,
        id_seri: idSeri,
        bo: seri.bo,
        tahap: seri.tahap,
        game_ke: g.game_ke,
        tanggal_match: tanggalMatch,
        status: 'Selesai',
        pemenang: g.pemenang,
      });

      const idTeamBlue = formatId('T', noTeam++, 4);
      const idTeamRed = formatId('T', noTeam++, 4);
      teamRows.push(
        { _id: idTeamBlue, id_match: idMatch, id_tim_master: timBlue._id, nama_tim: timBlue.nama_tim, warna_aksi: 'BLUE' },
        { _id: idTeamRed, id_match: idMatch, id_tim_master: timRed._id, nama_tim: timRed.nama_tim, warna_aksi: 'RED' },
      );

      const idTeamSisi = { BLUE: idTeamBlue, RED: idTeamRed };
      const namaTimSisi = { BLUE: g.blue, RED: g.red };
      const idxBan = { BLUE: 0, RED: 0 };
      const idxPick = { BLUE: 0, RED: 0 };

      for (const u of langkahFormat) {
        const idAksi = formatId('A', noAksi++, 5);
        const waktuAksi = new Date(tanggalMatch.getTime() + u.turn * 1000);

        if (u.tipe === 'BAN') {
          const heroNama = g.bans[u.sisi][idxBan[u.sisi]++];
          const idHero = heroNama ? heroMap.get(rapikan(heroNama)) : null;
          aksiRows.push({
            _id: idAksi,
            id_match: idMatch,
            id_team: idTeamSisi[u.sisi],
            turn_number: u.turn,
            tipe_aksi: 'BAN',
            status: idHero ? 'Selesai' : 'Timeout',
            id_hero: idHero || null,
            id_player: null,
            lane: null,
            waktu_aksi: waktuAksi,
          });
        } else {
          const pick = g.picks[u.sisi][idxPick[u.sisi]++];
          const idHero = heroMap.get(rapikan(pick.hero));
          const namaTim = namaTimSisi[u.sisi];
          const nick = PEMAIN_PLAYOFF_S18[namaTim] && PEMAIN_PLAYOFF_S18[namaTim][pick.lane];
          const idPlayer = nick ? pemainTimMap.get(rapikan(namaTim)).get(rapikan(nick)) : null;
          if (!idHero || !idPlayer) throw new Error('Data pick tidak valid: ' + pick.hero + ' / ' + nick);

          aksiRows.push({
            _id: idAksi,
            id_match: idMatch,
            id_team: idTeamSisi[u.sisi],
            turn_number: u.turn,
            tipe_aksi: 'PICK',
            status: 'Selesai',
            id_hero: idHero,
            id_player: idPlayer,
            lane: pick.lane,
            waktu_aksi: waktuAksi,
          });

          const kunciStat = idHero + '|' + idPlayer;
          let st = statMap.get(kunciStat);
          if (!st) {
            st = { id_hero: idHero, id_player: idPlayer, total_match_hero: 0, total_menang: 0 };
            statMap.set(kunciStat, st);
          }
          st.total_match_hero += 1;
          if (u.sisi === g.pemenang) st.total_menang += 1;
        }
      }
    }
  }

  let noStat = awalStat;
  const statRows = [];
  for (const st of statMap.values()) {
    statRows.push({
      _id: formatId('PHS', noStat++, 4),
      id_hero: st.id_hero,
      id_player: st.id_player,
      total_match_hero: st.total_match_hero,
      total_menang: st.total_menang,
      mmr_hero: 1000,
    });
  }

  await sisipBanyak(
    t,
    'match',
    ['_id', 'id_format', 'id_pemilik', 'id_turnamen', 'id_seri', 'bo', 'tahap', 'game_ke', 'tanggal_match', 'status', 'pemenang'],
    matchRows,
  );
  await sisipBanyak(t, 'team', ['_id', 'id_match', 'id_tim_master', 'nama_tim', 'warna_aksi'], teamRows);
  await sisipBanyak(
    t,
    'draft_action',
    ['_id', 'id_match', 'id_team', 'turn_number', 'tipe_aksi', 'status', 'id_hero', 'id_player', 'lane', 'waktu_aksi'],
    aksiRows,
  );
  await sisipBanyak(
    t,
    'player_hero_stat',
    ['_id', 'id_hero', 'id_player', 'total_match_hero', 'total_menang', 'mmr_hero'],
    statRows,
  );
}

/**
 * Mengisi data awal MPL ID S18 (tim, roster, turnamen, dan match Playoff)
 * untuk akun analis baru di dalam transaksi `t`.
 * Jika data master (format F03 atau hero MLBB) belum ada (mis. pada skenario uji minimal),
 * tim dan roster tetap dibuat sedangkan match Playoff dilewati dengan aman.
 */
async function isiDataAwal(t, idPengguna) {
  const { timMap, pemainTimMap } = await isiTimDanRoster(t, idPengguna);

  const [formatF03, langkahFormat, heroes] = await Promise.all([
    satu(t, 'SELECT _id FROM draft_format WHERE _id = ?', [TURNAMEN_MPL_S18.id_format]),
    t.q('SELECT turn, sisi, tipe FROM draft_format_langkah WHERE id_format = ? ORDER BY turn', [TURNAMEN_MPL_S18.id_format]),
    t.q('SELECT _id, nama_hero FROM hero'),
  ]);

  const idTurnamen = formatId('TRN', await nomorBerikut(t, 'turnamen', '_id', 'TRN'), 3);
  const trnDoc = {
    _id: idTurnamen,
    nama_turnamen: TURNAMEN_MPL_S18.nama_turnamen,
    id_pemilik: idPengguna,
    tanggal_mulai: parseTanggal(TURNAMEN_MPL_S18.tanggal_mulai, 'Tanggal mulai'),
    tanggal_selesai: parseTanggal(TURNAMEN_MPL_S18.tanggal_selesai, 'Tanggal selesai'),
    aktif: true,
  };
  if (formatF03) trnDoc.id_format = formatF03._id;
  await sisip(t, 'turnamen', trnDoc);

  const heroMap = new Map(heroes.map((h) => [rapikan(h.nama_hero), h._id]));
  const semuaHeroAda = HERO_DIBUTUHKAN.every((h) => heroMap.has(h));
  if (formatF03 && langkahFormat.length >= 20 && semuaHeroAda) {
    await isiPlayoff(t, idPengguna, idTurnamen, timMap, pemainTimMap, langkahFormat, heroMap);
  }
}

module.exports = { isiDataAwal };
