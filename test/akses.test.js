'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const draft = require('../server/draftService');
const tim = require('../server/timService');
const auth = require('../server/authService');
const akses = require('../server/akses');
const an = require('../server/analisisService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

const urutan = [
  { turn: 1, sisi: 'BLUE', tipe: 'BAN', fase: 'Ban' }, { turn: 2, sisi: 'RED', tipe: 'BAN', fase: 'Ban' },
  { turn: 3, sisi: 'BLUE', tipe: 'PICK', fase: 'Pick' }, { turn: 4, sisi: 'RED', tipe: 'PICK', fase: 'Pick' },
];
const ADMIN = { _id: 'U001', peran: 'admin' };
const RINA = { _id: 'U002', peran: 'analis' };
const BUDI = { _id: 'U003', peran: 'analis' };

// Rina dan Budi sama-sama punya tim "ONIC" dan "RRQ" (nama unik per pemilik, bukan global).
async function siapkan() {
  await kosongkan();
  for (const [id, username] of [['U001', 'admin'], ['U002', 'rina'], ['U003', 'budi']]) {
    await sql.sisip(sql, 'pengguna', {
      _id: id,
      username,
      nama: username,
      sandi_hash: 'scrypt$16384$8$1$salt$hash',
      peran: id === 'U001' ? 'admin' : 'analis',
      aktif: true,
      dibuat: new Date(),
    });
  }
  for (let i = 1; i <= 5; i++) await sql.sisip(sql, 'hero', { _id: 'H00' + i, nama_hero: 'Hero' + i, aktif: true });
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30, urutan });

  const t = {};
  for (const [u, nama] of [[RINA, 'rina'], [BUDI, 'budi']]) {
    t[nama] = {
      onic: await tim.buatTim({ nama_tim: 'ONIC' }, u._id),
      rrq: await tim.buatTim({ nama_tim: 'RRQ' }, u._id),
      trn: await tim.buatTurnamen({ nama_turnamen: 'Liga' }, u._id),
    };
    await tim.tempelPemain(t[nama].onic._id, 'Kairi');
    await tim.tempelPemain(t[nama].rrq._id, 'Zoro');
  }
  return { t };
}
const galat = async (p, status, pola) => {
  await assert.rejects(p, (e) => { assert.equal(e.status, status); if (pola) assert.match(e.message, pola); return true; });
};
const matchRina = (s, tambah) => draft.buatMatch(Object.assign({ id_format: 'F01', id_tim_biru: s.t.rina.onic._id, id_tim_merah: s.t.rina.rrq._id }, tambah), RINA._id);

test('nama tim dan turnamen unik per pemilik: dua analis boleh sama-sama punya "ONIC"', async () => {
  const s = await siapkan();
  assert.notEqual(s.t.rina.onic._id, s.t.budi.onic._id);
  assert.equal(s.t.rina.onic.id_pemilik, 'U002');
  await galat(tim.buatTim({ nama_tim: 'onic' }, RINA._id), 409, /sudah ada/); // kembar di pemilik yang sama tetap ditolak
  await galat(tim.buatTurnamen({ nama_turnamen: 'LIGA' }, BUDI._id), 409, /sudah ada/);
  await galat(tim.ubahTim(s.t.budi.rrq._id, { nama_tim: 'Onic' }), 409, /sudah ada/);
  assert.equal((await tim.ubahTim(s.t.budi.rrq._id, { nama_tim: 'Alter' })).nama_tim, 'Alter');
  // Rina mengganti namanya menjadi nama yang dipakai Budi: boleh
  assert.equal((await tim.ubahTim(s.t.rina.rrq._id, { nama_tim: 'Alter' })).nama_tim, 'Alter');
});

test('daftarTim dan daftarTurnamen: analis hanya melihat miliknya, admin (tanpa pemilik) melihat semua', async () => {
  const s = await siapkan();
  assert.deepEqual((await tim.daftarTim('U002')).map((x) => x._id), [s.t.rina.onic._id, s.t.rina.rrq._id]);
  assert.deepEqual((await tim.daftarTim('U003')).map((x) => x.id_pemilik), ['U003', 'U003']);
  assert.equal((await tim.daftarTim()).length, 4);
  assert.deepEqual((await tim.daftarTurnamen('U003')).map((x) => x._id), [s.t.budi.trn._id]);
  assert.equal((await tim.daftarTurnamen()).length, 2);
});

test('pastikanTim/Turnamen/Match/Pemain: milik sendiri lolos, milik orang lain 404 (bukan 403), admin lolos', async () => {
  const s = await siapkan();
  const m = (await matchRina(s)).match;
  const pRina = (await sql.satu(sql, 'SELECT _id FROM player WHERE nickname = ? AND id_tim = ?', ['Kairi', s.t.rina.onic._id]))._id;

  assert.equal((await akses.pastikanTim(RINA, s.t.rina.onic._id))._id, s.t.rina.onic._id);
  assert.equal((await akses.pastikanTurnamen(RINA, s.t.rina.trn._id))._id, s.t.rina.trn._id);
  assert.equal((await akses.pastikanMatch(RINA, m._id))._id, m._id);
  assert.equal((await akses.pastikanPemain(RINA, pRina))._id, pRina);

  await galat(akses.pastikanTim(BUDI, s.t.rina.onic._id), 404, /Tim tidak ditemukan/);
  await galat(akses.pastikanTurnamen(BUDI, s.t.rina.trn._id), 404);
  await galat(akses.pastikanMatch(BUDI, m._id), 404, /Match tidak ditemukan/);
  await galat(akses.pastikanPemain(BUDI, pRina), 404, /Pemain tidak ditemukan/);
  await galat(akses.pastikanTim(BUDI, 'TIM999'), 404, /Tim tidak ditemukan/); // pesan sama dengan "bukan milikmu"

  for (const f of [() => akses.pastikanTim(ADMIN, s.t.rina.onic._id), () => akses.pastikanMatch(ADMIN, m._id), () => akses.pastikanPemain(ADMIN, pRina)]) await f();
});

test('data lama tanpa pemilik: hanya admin yang bisa membukanya', async () => {
  await siapkan();
  await sql.sisip(sql, 'tim_master', { _id: 'TIMX', nama_tim: 'Yatim', aktif: true });
  await sql.sisip(sql, 'match', { _id: 'MX', id_format: 'F01', tanggal_match: new Date(), status: 'Selesai' });
  await galat(akses.pastikanTim(RINA, 'TIMX'), 404);
  await galat(akses.pastikanMatch(RINA, 'MX'), 404);
  assert.equal((await akses.pastikanTim(ADMIN, 'TIMX'))._id, 'TIMX');
});

test('buatMatch oleh analis: pemilik match = dia; tim atau turnamen milik orang lain ditolak', async () => {
  const s = await siapkan();
  const st = await matchRina(s, { id_turnamen: s.t.rina.trn._id });
  assert.equal(st.match.id_pemilik, 'U002');
  await galat(matchRina(s, { id_tim_biru: s.t.budi.onic._id }), 400, /Tim Blue tidak ditemukan/);
  await galat(matchRina(s, { id_tim_merah: s.t.budi.rrq._id }), 400, /Tim Red tidak ditemukan/);
  await galat(matchRina(s, { id_turnamen: s.t.budi.trn._id }), 400, /Turnamen tidak ditemukan/);
});

test('buatMatch oleh admin: pemilik mengikuti tim, lintas pemilik ditolak', async () => {
  const s = await siapkan();
  const dasar = { id_format: 'F01', id_tim_biru: s.t.budi.onic._id, id_tim_merah: s.t.budi.rrq._id };
  const st = await draft.buatMatch(Object.assign({ id_turnamen: s.t.budi.trn._id }, dasar)); // tanpa argumen pemilik = admin
  assert.equal(st.match.id_pemilik, 'U003');
  await galat(draft.buatMatch(Object.assign({}, dasar, { id_tim_merah: s.t.rina.rrq._id })), 400, /pengguna yang sama/);
  await galat(draft.buatMatch(Object.assign({}, dasar, { id_turnamen: s.t.rina.trn._id })), 400, /Turnamen/);
});

test('idMatchMilik, idPemainMilik, sebatas, filterPemilik, lingkup', async () => {
  const s = await siapkan();
  const mR = (await matchRina(s)).match._id;
  const mB = (await draft.buatMatch({ id_format: 'F01', id_tim_biru: s.t.budi.onic._id, id_tim_merah: s.t.budi.rrq._id }, BUDI._id)).match._id;
  assert.deepEqual(await akses.idMatchMilik(RINA), [mR]);
  assert.deepEqual(await akses.idMatchMilik(BUDI), [mB]);
  assert.equal(await akses.idMatchMilik(ADMIN), null);
  assert.equal((await akses.idPemainMilik(RINA)).length, 2);
  assert.equal(await akses.idPemainMilik(ADMIN), null);
  assert.deepEqual(akses.sebatas(['M1'], 'id_match'), { klausa: '`id_match` IN (?)', params: [['M1']] });
  assert.deepEqual(akses.sebatas([], 'id_match'), { klausa: '1=0', params: [] });
  assert.deepEqual(akses.sebatas(null, 'id_match'), { klausa: '1=1', params: [] });
  assert.deepEqual(akses.filterPemilik(RINA), { id_pemilik: 'U002' });
  assert.deepEqual(akses.filterPemilik(ADMIN), {});
  assert.equal(akses.lingkup(RINA), 'U002');
  assert.equal(akses.lingkup(ADMIN), undefined);
  assert.ok(auth);
});

test('analisis tim: lawan dan statistik tidak bocor antar pemilik walau nama tim sama', async () => {
  const s = await siapkan();
  for (const [u, p] of [[RINA, s.t.rina], [BUDI, s.t.budi]]) {
    const st = await draft.buatMatch({ id_format: 'F01', id_tim_biru: p.onic._id, id_tim_merah: p.rrq._id }, u._id);
    for (let i = 1; i <= 4; i++) await draft.lakukanAksi(st.match._id, { turn: i, id_hero: 'H00' + i, durasi_detik: 1 });
    await draft.tutupMatch(st.match._id, u === RINA ? 'BLUE' : 'RED');
  }
  const r = await an.analisisTim(s.t.rina.onic._id);
  assert.deepEqual([r.ringkasan.main, r.ringkasan.menang], [1, 1]); // hanya match Rina
  assert.deepEqual(r.lawan.map((x) => x.nama_tim), ['RRQ']);
  assert.equal(r.lawan[0].main, 1);
});

test('winrateHero (versi analis): hanya pemain dan match miliknya, bentuk sama dengan v_hero_stats', async () => {
  const s = await siapkan();
  const pR = (await sql.satu(sql, 'SELECT _id FROM player WHERE nickname = ? AND id_tim = ?', ['Kairi', s.t.rina.onic._id]))._id;
  const pB = (await sql.satu(sql, 'SELECT _id FROM player WHERE nickname = ? AND id_tim = ?', ['Kairi', s.t.budi.onic._id]))._id;
  const mR = (await matchRina(s)).match._id;
  const mB = (await draft.buatMatch({ id_format: 'F01', id_tim_biru: s.t.budi.onic._id, id_tim_merah: s.t.budi.rrq._id }, BUDI._id)).match._id;
  const tR = (await sql.satu(sql, 'SELECT _id FROM team WHERE id_match = ? AND warna_aksi = ?', [mR, 'BLUE']))._id;
  const tB = (await sql.satu(sql, 'SELECT _id FROM team WHERE id_match = ? AND warna_aksi = ?', [mB, 'BLUE']))._id;

  const now = new Date();
  for (const [m, tid] of [[mR, tR], [mB, tB]]) {
    for (let i = 1; i <= 4; i++) {
      await sql.sisip(sql, 'draft_action', {
        _id: 'A' + m + i, id_match: m, id_team: tid, turn_number: i,
        tipe_aksi: i < 3 ? 'BAN' : 'PICK', status: 'Selesai', id_hero: 'H00' + i, waktu_aksi: now,
      });
    }
  }
  await sql.sisip(sql, 'player_hero_stat', { _id: 'S1', id_hero: 'H003', id_player: pR, total_match_hero: 4, total_menang: 3, mmr_hero: 1100 });
  await sql.sisip(sql, 'player_hero_stat', { _id: 'S2', id_hero: 'H003', id_player: pB, total_match_hero: 10, total_menang: 1, mmr_hero: 900 });
  await sql.sisip(sql, 'player_hero_stat', { _id: 'S3', id_hero: 'H004', id_player: pR, total_match_hero: 1, total_menang: 0, mmr_hero: 1000 });

  const r = await an.winrateHero({ idPemain: await akses.idPemainMilik(RINA), idMatch: await akses.idMatchMilik(RINA), min: 1, limit: 15 });
  assert.deepEqual(r.map((x) => x.nama_hero), ['Hero3', 'Hero4']);
  assert.deepEqual(r[0], { _id: 'H003', nama_hero: 'Hero3', total_match: 4, total_menang: 3, win_rate: 75, avg_mmr: 1100, total_ban: 0, total_pick: 1 });
  assert.deepEqual([r[1].win_rate, r[1].total_pick], [0, 1]);
  assert.equal((await an.winrateHero({ idPemain: await akses.idPemainMilik(RINA), idMatch: await akses.idMatchMilik(RINA), min: 3 })).length, 1); // filter minimal match
  assert.deepEqual(await an.winrateHero({ idPemain: [], idMatch: [] }), []);
});
