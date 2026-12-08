'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ekstra = require('../server/ekstraService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

const galat = async (p, status, pola) => {
  await assert.rejects(p, (e) => { assert.equal(e.status, status); if (pola) assert.match(e.message, pola); return true; });
};
const statDari = async (h, p) => {
  const x = await sql.satu(sql, 'SELECT total_match_hero, total_menang, mmr_hero FROM player_hero_stat WHERE id_hero = ? AND id_player = ?', [h, p]);
  return x && [x.total_match_hero, x.total_menang];
};

// M001 Selesai, pemenang BLUE. H1 dipick P1 (Blue), H2 dipick P2 (Red), H3 dipick Blue tanpa pemain (tidak masuk statistik).
async function siapkan(pemenang) {
  await kosongkan();
  for (let i = 1; i <= 3; i++) await sql.sisip(sql, 'hero', { _id: 'H' + i, nama_hero: 'Hero' + i, aktif: true });
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30 });
  await sql.sisip(sql, 'player', { _id: 'P1', nickname: 'P1', aktif: true });
  await sql.sisip(sql, 'player', { _id: 'P2', nickname: 'P2', aktif: true });

  const now = new Date();
  await sql.sisip(sql, 'match', Object.assign({ _id: 'M001', id_format: 'F01', tanggal_match: now, status: 'Selesai' }, pemenang ? { pemenang } : {}));
  await sql.sisip(sql, 'match', { _id: 'M002', id_format: 'F01', tanggal_match: now, status: 'Berlangsung' });
  await sql.sisip(sql, 'team', { _id: 'T1', id_match: 'M001', warna_aksi: 'BLUE', nama_tim: 'A' });
  await sql.sisip(sql, 'team', { _id: 'T2', id_match: 'M001', warna_aksi: 'RED', nama_tim: 'B' });

  const aksi = (id, id_team, turn, tipe, id_hero, ekstraField) => Object.assign(
    { _id: id, id_match: 'M001', id_team, turn_number: turn, tipe_aksi: tipe, status: 'Selesai', id_hero, waktu_aksi: now },
    ekstraField,
  );
  await sql.sisip(sql, 'draft_action', aksi('A00001', 'T1', 1, 'PICK', 'H1', { id_player: 'P1' }));
  await sql.sisip(sql, 'draft_action', aksi('A00002', 'T2', 2, 'PICK', 'H2', { id_player: 'P2' }));
  await sql.sisip(sql, 'draft_action', aksi('A00003', 'T1', 3, 'PICK', 'H3'));

  if (pemenang) {
    const win = pemenang === 'BLUE';
    await sql.sisip(sql, 'player_hero_stat', { _id: 'PHS0001', id_hero: 'H1', id_player: 'P1', total_match_hero: 1, total_menang: win ? 1 : 0, mmr_hero: 1000 });
    await sql.sisip(sql, 'player_hero_stat', { _id: 'PHS0002', id_hero: 'H2', id_player: 'P2', total_match_hero: 1, total_menang: win ? 0 : 1, mmr_hero: 1000 });
  }
}

test('setPemenang: mengganti pemenang menukar menang dan kalah di statistik pemain-hero', async () => {
  await siapkan('BLUE');
  const r = await ekstra.setPemenang('M001', 'RED');
  assert.deepEqual(r, { pemenang: 'RED', statistik_diperbarui: 2 });
  assert.equal((await sql.satu(sql, 'SELECT pemenang FROM `match` WHERE _id = ?', ['M001'])).pemenang, 'RED');
  assert.deepEqual(await statDari('H1', 'P1'), [1, 0]);
  assert.deepEqual(await statDari('H2', 'P2'), [1, 1]);
});

test('setPemenang: dikosongkan menarik statistik kembali, lalu diisi lagi dari nol (pemenang awalnya belum dicatat)', async () => {
  await siapkan('BLUE');
  await ekstra.setPemenang('M001', null);
  const m = await sql.satu(sql, 'SELECT * FROM `match` WHERE _id = ?', ['M001']);
  assert.equal('pemenang' in m, false);
  assert.deepEqual(await statDari('H1', 'P1'), [0, 0]);
  assert.deepEqual(await statDari('H2', 'P2'), [0, 0]);
  await ekstra.setPemenang('M001', 'BLUE');
  assert.deepEqual(await statDari('H1', 'P1'), [1, 1]);
  assert.deepEqual(await statDari('H2', 'P2'), [1, 0]);
});

test('setPemenang: match tanpa pemenang diisi membuat baris statistik baru dengan MMR awal', async () => {
  await siapkan(null);
  await ekstra.setPemenang('M001', 'RED');
  const rows = await sql.q('SELECT * FROM player_hero_stat');
  assert.equal(rows.length, 2);
  assert.deepEqual(await statDari('H2', 'P2'), [1, 1]);
  assert.deepEqual(await statDari('H1', 'P1'), [1, 0]);
  assert.equal(rows[0].mmr_hero, 1000);
});

test('setPemenang: nilai sama tidak mengubah apa pun; validasi dan status ditolak', async () => {
  await siapkan('BLUE');
  assert.deepEqual(await ekstra.setPemenang('M001', 'BLUE'), { pemenang: 'BLUE', statistik_diperbarui: 0 });
  assert.deepEqual(await statDari('H1', 'P1'), [1, 1]);
  await galat(ekstra.setPemenang('M001', 'GREEN'), 400, /BLUE atau RED/);
  await galat(ekstra.setPemenang('M002', 'BLUE'), 409, /setelah match ditutup/);
  await galat(ekstra.setPemenang('M999', 'BLUE'), 404);
});
