'use strict';
const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const an = require('../server/analisisService');
const { siapkanSkema, tutupTes, sql } = require('./dbTest');
const { isiDb, aksi } = require('./dataAnalisis');

before(siapkanSkema);
after(tutupTes);

const galat = async (p, status) => assert.rejects(p, (e) => { assert.equal(e.status, status); return true; });
const ringkas = (r) => [r.main, r.dicatat, r.menang, r.kalah, r.win_rate];

test('persen: dibulatkan satu desimal, null bila belum ada pemenang tercatat', () => {
  assert.equal(an.persen(1, 3), 33.3);
  assert.equal(an.persen(2, 3), 66.7);
  assert.equal(an.persen(0, 0), null);
});

test('analisisTim: ringkasan hanya match selesai, win rate memakai match yang pemenangnya dicatat', async () => {
  await isiDb();
  const r = await an.analisisTim('TIM001');
  // Alpha main M001, M002, M003, M005 (M004 berlangsung diabaikan); pemenang tercatat di 3; menang M001 dan M005
  assert.deepEqual(ringkas(r.ringkasan), [4, 3, 2, 1, 66.7]);
  assert.deepEqual(ringkas(r.per_sisi.BLUE), [3, 3, 2, 1, 66.7]);
  assert.deepEqual(ringkas(r.per_sisi.RED), [1, 0, 0, 0, null]);
  assert.deepEqual(r.lawan.map((x) => [x.nama_tim, x.main, x.dicatat, x.menang]), [['Beta', 3, 2, 1], ['Gamma', 1, 1, 1]]);
});

test('analisisTim: ban dan pick dipisah antara milik sendiri dan lawan, timeout tidak dihitung', async () => {
  await isiDb();
  const r = await an.analisisTim('TIM001');
  assert.deepEqual(r.ban_sendiri, [{ hero: 'Hero1', n: 2 }]);
  assert.deepEqual(r.ban_lawan, [{ hero: 'Hero2', n: 1 }, { hero: 'Hero3', n: 1 }]); // timeout Beta di M002 tidak muncul
  assert.deepEqual(r.pick_lawan, [{ hero: 'Hero4', n: 2 }]);
  // Hero3 dipick di M001 (menang), M002 (kalah), M005 (menang); Hero5 di M003 tanpa pemenang
  assert.deepEqual(r.pick_sendiri.map((x) => [x.hero, x.n, x.dicatat, x.menang, x.win_rate]), [['Hero3', 3, 3, 2, 66.7], ['Hero5', 1, 0, 0, null]]);
});

test('analisisTim: per lane dan per pemain hanya dari pick yang detailnya terisi', async () => {
  await isiDb();
  const r = await an.analisisTim('TIM001');
  assert.deepEqual(r.per_lane.map((x) => [x.lane, x.n, x.menang, x.win_rate]), [['Jungle', 2, 1, 50], ['EXP Lane', 1, 1, 100], ['Gold Lane', 1, 0, null]]);
  assert.deepEqual(r.per_pemain.map((x) => [x.nickname, x.n, x.dicatat, x.menang, x.win_rate]), [['Kairi', 2, 2, 1, 50], ['Rexy', 1, 1, 1, 100]]);
});

test('analisisTim: tim tanpa match mengembalikan nol, bukan galat; tim tak dikenal 404', async () => {
  await isiDb();
  await sql.sisip(sql, 'tim_master', { _id: 'TIM009', nama_tim: 'Baru', aktif: true });
  const r = await an.analisisTim('TIM009');
  assert.deepEqual(ringkas(r.ringkasan), [0, 0, 0, 0, null]);
  assert.deepEqual([r.lawan, r.ban_sendiri, r.pick_sendiri, r.per_lane, r.per_pemain], [[], [], [], [], []]);
  await galat(an.analisisTim('TIMXXX'), 404);
});

test('analisisTurnamen: ringkasan status, tahap, sisi pemenang, dan klasemen', async () => {
  await isiDb();
  const r = await an.analisisTurnamen('TRN001');
  assert.deepEqual(r.ringkasan, { total: 4, selesai: 3, berlangsung: 1, terjadwal: 0 });
  assert.deepEqual(r.per_tahap, [{ tahap: 'Group Stage', n: 2 }, { tahap: 'Playoff', n: 1 }]);
  assert.deepEqual(r.sisi, { BLUE: 1, RED: 1, dicatat: 2 });
  // M005 di luar turnamen tidak ikut. Alpha: M001 menang, M002 kalah, M003 belum dicatat
  assert.deepEqual(r.klasemen.map((x) => [x.nama_tim, x.main, x.dicatat, x.menang, x.kalah]), [['Alpha', 3, 2, 1, 1], ['Beta', 3, 2, 1, 1]]);
});

test('analisisTurnamen: ban, pick, win rate, dan presence hero', async () => {
  await isiDb();
  const r = await an.analisisTurnamen('TRN001');
  assert.deepEqual(r.ban_teratas, [{ hero: 'Hero1', n: 2 }, { hero: 'Hero2', n: 1 }, { hero: 'Hero3', n: 1 }]); // H5 di M004 diabaikan
  assert.deepEqual(r.pick_teratas.map((x) => [x.hero, x.n, x.dicatat, x.menang, x.win_rate]), [
    ['Hero3', 2, 2, 1, 50], ['Hero4', 2, 2, 1, 50], ['Hero5', 1, 0, 0, null], // seri n diurutkan menurut nama hero
  ]);
  const p = (h) => r.presence.find((x) => x.hero === h);
  assert.deepEqual([p('Hero1').ban, p('Hero1').pick, p('Hero1').presence], [2, 0, 66.7]); // 2 dari 3 match selesai
  assert.deepEqual([p('Hero3').ban, p('Hero3').pick, p('Hero3').presence], [1, 2, 100]); // M001, M002 pick; M003 ban
});

test('analisisTurnamen: turnamen kosong nol semua; tidak dikenal 404', async () => {
  await isiDb();
  await sql.sisip(sql, 'turnamen', { _id: 'TRN002', nama_turnamen: 'Kosong', aktif: true });
  const r = await an.analisisTurnamen('TRN002');
  assert.deepEqual(r.ringkasan, { total: 0, selesai: 0, berlangsung: 0, terjadwal: 0 });
  assert.deepEqual([r.klasemen, r.ban_teratas, r.pick_teratas, r.presence], [[], [], [], []]);
  await galat(an.analisisTurnamen('TRNXXX'), 404);
});

test('analisisPemain: ringkasan, hero pool, lane, spell, emblem, dan pick terbaru', async () => {
  await isiDb();
  const r = await an.analisisPemain('P0001');
  assert.equal(r.pemain.nama_tim, 'Alpha');
  assert.deepEqual(ringkas(r.ringkasan), [2, 2, 1, 1, 50]);
  assert.deepEqual(r.hero, [{ hero: 'Hero3', n: 2, dicatat: 2, menang: 1, win_rate: 50 }]);
  assert.deepEqual(r.lane, [{ lane: 'Jungle', n: 2, dicatat: 2, menang: 1, win_rate: 50 }]);
  assert.deepEqual(r.spell, [{ nama: 'Retribution', n: 2 }]);
  assert.deepEqual(r.emblem, [{ nama: 'Assassin', n: 1 }]);
  assert.deepEqual(r.terbaru.map((x) => [x.id_match, x.hasil]), [['M002', 'Kalah'], ['M001', 'Menang']]); // terbaru dulu
});

test('analisisPemain: pick di match tanpa pemenang tidak dihitung menang atau kalah; pemain tanpa riwayat nol', async () => {
  await isiDb();
  await sql.sisip(sql, 'draft_action', aksi('M003', 'T6', 9, 'PICK', 'H2', { id_player: 'P0002', lane: 'Roam' }));
  const r = await an.analisisPemain('P0002'); // M005 menang, M003 tanpa pemenang
  assert.deepEqual(ringkas(r.ringkasan), [2, 1, 1, 0, 100]);
  assert.equal(r.terbaru.find((x) => x.id_match === 'M003').hasil, null);

  const kosong = await an.analisisPemain('P0004');
  assert.deepEqual(ringkas(kosong.ringkasan), [0, 0, 0, 0, null]);
  assert.deepEqual([kosong.hero, kosong.lane, kosong.spell, kosong.terbaru], [[], [], [], []]);
  await galat(an.analisisPemain('PXXXX'), 404);
});

test('guard SQL injection: seluruh query memakai placeholder ?, tanpa konkatenasi input pengguna', async () => {
  // 1. Pemeriksaan statis kode analisisService.js dan statistik.js: tidak boleh menyisipkan ${...} di dalam string SQL
  for (const f of ['analisisService.js', 'statistik.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server', f), 'utf8');
    assert.doesNotMatch(src, /`[^`]*\$\{[^}]*req\./);
    assert.doesNotMatch(src, /SELECT[\s\S]{0,120}\+\s*(id|idTim|idTurnamen|idPemain|req\.)/i);
  }
  // 2. Uji runtime dengan muatan SQL injection di parameter id
  await isiDb();
  await galat(an.analisisTim("' OR '1'='1"), 404);
  await galat(an.analisisTurnamen("TRN001' UNION SELECT 1--"), 404);
  await galat(an.analisisPemain("P0001' OR 1=1--"), 404);
});
