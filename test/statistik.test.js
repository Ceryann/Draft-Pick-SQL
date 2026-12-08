'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { buatApp } = require('../server/server');
const auth = require('../server/authService');
const draft = require('../server/draftService');
const tim = require('../server/timService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

const urutan = [
  { turn: 1, sisi: 'BLUE', tipe: 'BAN', fase: 'Ban' },
  { turn: 2, sisi: 'RED', tipe: 'BAN', fase: 'Ban' },
  { turn: 3, sisi: 'BLUE', tipe: 'PICK', fase: 'Pick' },
  { turn: 4, sisi: 'RED', tipe: 'PICK', fase: 'Pick' },
];

async function req(base, method, url, { cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  const sc = r.headers.get('set-cookie');
  return { status: r.status, data, cookie: sc ? sc.split(';')[0] : null };
}

async function siapkanData(t) {
  await kosongkan();
  auth.resetPercobaan();
  for (let i = 1; i <= 5; i++) {
    await sql.sisip(sql, 'hero', { _id: 'H00' + i, nama_hero: 'Hero' + i, aktif: true });
  }
  await sql.sisip(sql, 'spell', { _id: 'SP01', nama_spell: 'Retribution', cooldown_detik: 35, level_unlock: 1 });
  await sql.sisip(sql, 'spell', { _id: 'SP02', nama_spell: 'Flicker', cooldown_detik: 120, level_unlock: 19 });
  await sql.sisip(sql, 'emblem', { _id: 'E01', nama_emblem: 'Assassin' });
  await sql.sisip(sql, 'emblem', { _id: 'E02', nama_emblem: 'Mage' });
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30, urutan });

  const app = buatApp(sql, { secure: false, trustProxy: false });
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => new Promise((ok) => srv.close(ok)));
  const base = 'http://127.0.0.1:' + srv.address().port;

  const setup = await req(base, 'POST', '/api/auth/setup', { body: { username: 'admin1', sandi: 'sandi-admin-1' } });
  const adminCookie = setup.cookie;
  await req(base, 'POST', '/api/pengguna', { cookie: adminCookie, body: { username: 'rina', sandi: 'sandi-rina-1', peran: 'analis' } });
  await req(base, 'POST', '/api/pengguna', { cookie: adminCookie, body: { username: 'budi', sandi: 'sandi-budi-1', peran: 'analis' } });
  const rinaCookie = (await req(base, 'POST', '/api/auth/login', { body: { username: 'rina', sandi: 'sandi-rina-1' } })).cookie;
  const budiCookie = (await req(base, 'POST', '/api/auth/login', { body: { username: 'budi', sandi: 'sandi-budi-1' } })).cookie;

  // Data Rina: 2 match (1 Selesai di 2026-11-30T18:00Z = 2026-12-01 01:00 WIB, 1 Berlangsung di 2026-11-15T10:00Z)
  const t1 = await tim.buatTim({ nama_tim: 'ONIC' }, 'U002');
  const t2 = await tim.buatTim({ nama_tim: 'RRQ' }, 'U002');
  const pR1 = await tim.tambahPemain(t1._id, { nickname: 'Kairi', lane_utama: 'Jungle' });
  const pR2 = await tim.tambahPemain(t2._id, { nickname: 'Zoro', lane_utama: 'Mid Lane' });

  const m1 = (await draft.buatMatch({ id_format: 'F01', id_tim_biru: t1._id, id_tim_merah: t2._id }, 'U002')).match._id;
  await draft.lakukanAksi(m1, { turn: 1, id_hero: 'H001', durasi_detik: 10 });
  await draft.lakukanAksi(m1, { turn: 2, timeout: true, durasi_detik: 30 });
  await draft.lakukanAksi(m1, { turn: 3, id_hero: 'H003', id_player: pR1._id, lane: 'Jungle', id_spell: 'SP01', id_emblem: 'E01', durasi_detik: 20 });
  await draft.lakukanAksi(m1, { turn: 4, id_hero: 'H004', id_player: pR2._id, lane: 'Mid Lane', id_spell: 'SP02', id_emblem: 'E02', durasi_detik: 15 });
  await draft.tutupMatch(m1, 'BLUE');
  // Atur tanggal_match ke 2026-11-30T18:00:00.000Z (1 Des 01:00 Asia/Jakarta) untuk uji zona waktu
  await sql.exec('UPDATE `match` SET tanggal_match = ? WHERE _id = ?', [new Date('2026-11-30T18:00:00.000Z'), m1]);

  const m2 = (await draft.buatMatch({ id_format: 'F01', id_tim_biru: t1._id, id_tim_merah: t2._id, tanggal_match: '2026-11-15' }, 'U002')).match._id;
  await draft.lakukanAksi(m2, { turn: 1, id_hero: 'H001', durasi_detik: 15 });

  // Data Budi (tidak boleh masuk statistik Rina)
  const b1 = await tim.buatTim({ nama_tim: 'B1' }, 'U003');
  const b2 = await tim.buatTim({ nama_tim: 'B2' }, 'U003');
  const pB1 = await tim.tambahPemain(b1._id, { nickname: 'BudiP1' });
  const mB = (await draft.buatMatch({ id_format: 'F01', id_tim_biru: b1._id, id_tim_merah: b2._id, tanggal_match: '2026-10-10' }, 'U003')).match._id;
  await draft.lakukanAksi(mB, { turn: 1, id_hero: 'H002', durasi_detik: 5 });
  await draft.lakukanAksi(mB, { turn: 2, id_hero: 'H005', durasi_detik: 5 });
  await draft.lakukanAksi(mB, { turn: 3, id_hero: 'H003', id_player: pB1._id, lane: 'Roam', id_spell: 'SP02', durasi_detik: 5 });
  await draft.lakukanAksi(mB, { turn: 4, id_hero: 'H004', durasi_detik: 5 });
  await draft.tutupMatch(mB, 'RED');

  return { base, rinaCookie, budiCookie };
}

test('statistik HTTP: ringkasan, hero, spell, emblem, winrate, bulanan (Asia/Jakarta), durasi dan isolasi pemilik', async (t) => {
  const { base, rinaCookie, budiCookie } = await siapkanData(t);

  // 1. Ringkasan Rina: 1 match selesai, 2 ban (H001 x2), 2 pick (H003, H004), 1 timeout, per_lane Jungle=1 & Mid Lane=1
  const ring = await req(base, 'GET', '/api/stats/ringkasan', { cookie: rinaCookie });
  assert.equal(ring.status, 200);
  assert.deepEqual(ring.data, {
    total_match: 1,
    total_ban: 2,
    total_pick: 2,
    total_timeout: 1,
    per_lane: [{ _id: 'Jungle', n: 1 }, { _id: 'Mid Lane', n: 1 }],
  });

  // 2. Hero BAN & PICK Rina
  const ban = await req(base, 'GET', '/api/stats/hero?tipe=BAN&limit=5', { cookie: rinaCookie });
  assert.equal(ban.status, 200);
  assert.deepEqual(ban.data, [{ _id: 'H001', hero: 'Hero1', total: 2 }]);
  const pick = await req(base, 'GET', '/api/stats/hero?tipe=PICK', { cookie: rinaCookie });
  assert.deepEqual(pick.data, [{ _id: 'H003', hero: 'Hero3', total: 1 }, { _id: 'H004', hero: 'Hero4', total: 1 }]);

  // 3. Spell & Emblem Rina
  const spell = await req(base, 'GET', '/api/stats/spell', { cookie: rinaCookie });
  assert.deepEqual(spell.data, [{ _id: 'SP02', nama: 'Flicker', total: 1 }, { _id: 'SP01', nama: 'Retribution', total: 1 }]);
  const emb = await req(base, 'GET', '/api/stats/emblem', { cookie: rinaCookie });
  assert.deepEqual(emb.data, [{ _id: 'E01', nama: 'Assassin', total: 1 }, { _id: 'E02', nama: 'Mage', total: 1 }]);

  // 4. Win rate Rina (H003 100%, H004 0%; tidak ikut stat Budi)
  const wr = await req(base, 'GET', '/api/stats/winrate?min=1&limit=10', { cookie: rinaCookie });
  assert.equal(wr.status, 200);
  assert.deepEqual(wr.data, [
    { _id: 'H003', nama_hero: 'Hero3', total_match: 1, total_menang: 1, win_rate: 100, avg_mmr: 1000, total_ban: 0, total_pick: 1 },
    { _id: 'H004', nama_hero: 'Hero4', total_match: 1, total_menang: 0, win_rate: 0, avg_mmr: 1000, total_ban: 0, total_pick: 1 },
  ]);

  // 5. Bulanan (zona waktu Asia/Jakarta UTC+7): 2026-11-30T18:00Z -> '2026-12'
  const bln = await req(base, 'GET', '/api/stats/bulanan', { cookie: rinaCookie });
  assert.deepEqual(bln.data, [{ _id: '2026-11', jumlah: 1 }, { _id: '2026-12', jumlah: 1 }]);
  const blnBudi = await req(base, 'GET', '/api/stats/bulanan', { cookie: budiCookie });
  assert.deepEqual(blnBudi.data, [{ _id: '2026-10', jumlah: 1 }]);

  // 6. Durasi Rina: hanya langkah Selesai (10, 20, 15, 15 -> avg 15, min 10, max 20; timeout 30 tidak ikut)
  const dur = await req(base, 'GET', '/api/stats/durasi', { cookie: rinaCookie });
  assert.deepEqual(dur.data, [{ _id: 'F01', format: 'Mini', rata2: 15, tercepat: 10, terlama: 20 }]);

  // 7. Pastikan v_hero_stats juga valid dan sinkron untuk agregat global
  const vRows = await sql.q('SELECT _id, nama_hero, total_match, total_menang, win_rate, avg_mmr, total_ban, total_pick FROM v_hero_stats WHERE total_match >= 1 ORDER BY win_rate DESC, nama_hero ASC');
  assert.equal(vRows.length, 2);
  assert.equal(vRows[0].nama_hero, 'Hero3');
  assert.equal(vRows[0].total_match, 2);
  assert.equal(vRows[0].total_menang, 1);
  assert.equal(vRows[0].win_rate, 50);

  // 8. Guard parameter pada endpoint statistik (query string tidak valid tidak memicu error SQL)
  const inj = await req(base, 'GET', "/api/stats/hero?tipe=BAN'OR'1=1&limit=abc", { cookie: rinaCookie });
  assert.equal(inj.status, 200);
  assert.deepEqual(inj.data, [{ _id: 'H001', hero: 'Hero1', total: 2 }]);
});
