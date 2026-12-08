'use strict';
const { sql, kosongkan, sisipFormat } = require('./dbTest');

/*
 * Skenario (sama persis dengan versi MongoDB, semua angka dihitung tangan dari data ini):
 *   Alpha (TIM001, pemain P0001 dan P0002) vs Beta (TIM002, pemain P0003), turnamen TRN001.
 *   M001 Selesai, pemenang BLUE. Alpha BLUE, Beta RED.
 *   M002 Selesai, pemenang RED.  Alpha BLUE, Beta RED.
 *   M003 Selesai, pemenang belum dicatat. Beta BLUE, Alpha RED.
 *   M004 Berlangsung (tidak boleh ikut hitungan).
 *   M005 Selesai, di luar turnamen: Alpha BLUE vs Gamma RED, pemenang BLUE.
 */
const tgl = (h) => new Date('2026-11-' + h + 'T10:00:00+07:00');
let nomor = 0;
const aksi = (id_match, id_team, turn, tipe, id_hero, ekstra = {}) => Object.assign({
  _id: 'A' + String(++nomor).padStart(5, '0'),
  id_match,
  id_team,
  turn_number: turn,
  tipe_aksi: tipe,
  status: id_hero ? 'Selesai' : 'Timeout',
  waktu_aksi: tgl('01'),
}, id_hero ? { id_hero } : {}, ekstra);

async function isiDb() {
  nomor = 0;
  await kosongkan();

  for (const [i, id] of ['H1', 'H2', 'H3', 'H4', 'H5'].entries()) {
    await sql.sisip(sql, 'hero', { _id: id, nama_hero: 'Hero' + (i + 1), aktif: true });
  }
  await sql.sisip(sql, 'spell', { _id: 'SP1', nama_spell: 'Retribution', cooldown_detik: 35, level_unlock: 1 });
  await sql.sisip(sql, 'spell', { _id: 'SP2', nama_spell: 'Flicker', cooldown_detik: 120, level_unlock: 19 });
  await sql.sisip(sql, 'emblem', { _id: 'E1', nama_emblem: 'Assassin' });
  await sisipFormat('F01', { nama: 'Format Uji', kategori: 'Tournament', durasi: 30 });

  for (const tm of [
    { _id: 'TIM001', nama_tim: 'Alpha', aktif: true },
    { _id: 'TIM002', nama_tim: 'Beta', aktif: true },
    { _id: 'TIM003', nama_tim: 'Gamma', aktif: true },
  ]) await sql.sisip(sql, 'tim_master', tm);

  for (const p of [
    { _id: 'P0001', nickname: 'Kairi', id_tim: 'TIM001', lane_utama: 'Jungle', aktif: true },
    { _id: 'P0002', nickname: 'Rexy', id_tim: 'TIM001', aktif: true },
    { _id: 'P0003', nickname: 'Dhika', id_tim: 'TIM002', aktif: true },
    { _id: 'P0004', nickname: 'Tanpa Riwayat', id_tim: 'TIM003', aktif: true },
  ]) await sql.sisip(sql, 'player', p);

  await sql.sisip(sql, 'turnamen', { _id: 'TRN001', nama_turnamen: 'Liga Uji', aktif: true });

  const m = (id, hari, status, pemenang, id_turnamen, tahap) => Object.assign(
    { _id: id, id_format: 'F01', tanggal_match: tgl(hari), status },
    pemenang ? { pemenang } : {},
    id_turnamen ? { id_turnamen } : {},
    tahap ? { tahap } : {},
  );
  for (const item of [
    m('M001', '01', 'Selesai', 'BLUE', 'TRN001', 'Group Stage'),
    m('M002', '02', 'Selesai', 'RED', 'TRN001', 'Group Stage'),
    m('M003', '03', 'Selesai', null, 'TRN001', 'Playoff'),
    m('M004', '04', 'Berlangsung', null, 'TRN001', 'Playoff'),
    m('M005', '05', 'Selesai', 'BLUE'),
  ]) await sql.sisip(sql, 'match', item);

  const t = (id, id_match, tim, namaTim, warna) => ({ _id: id, id_match, id_tim_master: tim, nama_tim: namaTim, warna_aksi: warna });
  for (const item of [
    t('T1', 'M001', 'TIM001', 'Alpha', 'BLUE'), t('T2', 'M001', 'TIM002', 'Beta', 'RED'),
    t('T3', 'M002', 'TIM001', 'Alpha', 'BLUE'), t('T4', 'M002', 'TIM002', 'Beta', 'RED'),
    t('T5', 'M003', 'TIM002', 'Beta', 'BLUE'), t('T6', 'M003', 'TIM001', 'Alpha', 'RED'),
    t('T7', 'M004', 'TIM001', 'Alpha', 'BLUE'), t('T8', 'M004', 'TIM002', 'Beta', 'RED'),
    t('T9', 'M005', 'TIM001', 'Alpha', 'BLUE'), t('T10', 'M005', 'TIM003', 'Gamma', 'RED'),
  ]) await sql.sisip(sql, 'team', item);

  for (const item of [
    // M001: Alpha ban H1, Beta ban H2, Alpha pick H3 (Kairi, Jungle, Retribution), Beta pick H4 (Dhika, Mid Lane)
    aksi('M001', 'T1', 1, 'BAN', 'H1'), aksi('M001', 'T2', 2, 'BAN', 'H2'),
    aksi('M001', 'T1', 3, 'PICK', 'H3', { id_player: 'P0001', lane: 'Jungle', id_spell: 'SP1', id_emblem: 'E1' }),
    aksi('M001', 'T2', 4, 'PICK', 'H4', { id_player: 'P0003', lane: 'Mid Lane', id_spell: 'SP2' }),
    // M002: Alpha ban H1 lagi, Beta timeout (tidak boleh dihitung), Alpha pick H3 (Kairi, Jungle), Beta pick H4
    aksi('M002', 'T3', 1, 'BAN', 'H1'), aksi('M002', 'T4', 2, 'BAN', null),
    aksi('M002', 'T3', 3, 'PICK', 'H3', { id_player: 'P0001', lane: 'Jungle', id_spell: 'SP1' }),
    aksi('M002', 'T4', 4, 'PICK', 'H4', { id_player: 'P0003', lane: 'Mid Lane' }),
    // M003 (tanpa pemenang): Beta ban H3, Alpha pick H5 tanpa pemain
    aksi('M003', 'T5', 1, 'BAN', 'H3'), aksi('M003', 'T6', 2, 'PICK', 'H5', { lane: 'Gold Lane' }),
    // M004 (berlangsung): harus diabaikan
    aksi('M004', 'T7', 1, 'BAN', 'H5'),
    // M005 (di luar turnamen): Alpha pick H3 (Rexy, EXP Lane)
    aksi('M005', 'T9', 1, 'PICK', 'H3', { id_player: 'P0002', lane: 'EXP Lane' }),
  ]) await sql.sisip(sql, 'draft_action', item);

  return sql;
}

module.exports = { isiDb, aksi };
