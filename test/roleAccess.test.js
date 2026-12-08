'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { buatApp } = require('../server/server');
const auth = require('../server/authService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

async function siapkanDb() {
  await kosongkan();
  await sql.sisip(sql, 'role', { _id: 'R01', nama_role: 'Tank' });
  await sql.sisip(sql, 'role', { _id: 'R02', nama_role: 'Fighter' });
  await sql.sisip(sql, 'server', { _id: 'S01', nama_server: 'Indonesia' });
  await sql.sisip(sql, 'spell', { _id: 'SP01', nama_spell: 'Execute', cooldown_detik: 90, level_unlock: 1 });
  await sql.sisip(sql, 'emblem', { _id: 'E01', nama_emblem: 'Common' });
  for (let i = 1; i <= 4; i++) {
    await sql.sisip(sql, 'hero', { _id: 'H00' + i, nama_hero: 'Hero' + i, aktif: true });
  }
  await sisipFormat('F01', {
    nama: 'Mini',
    kategori: 'Ranked',
    durasi: 30,
    aktif: true,
    urutan: [
      { turn: 1, sisi: 'BLUE', tipe: 'BAN', fase: 'Ban' },
      { turn: 2, sisi: 'RED', tipe: 'BAN', fase: 'Ban' },
      { turn: 3, sisi: 'BLUE', tipe: 'PICK', fase: 'Pick' },
      { turn: 4, sisi: 'RED', tipe: 'PICK', fase: 'Pick' },
    ],
  });
}

async function req(baseUrl, method, path, { cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(baseUrl + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  const setCookie = r.headers.get('set-cookie');
  return { status: r.status, data, cookie: setCookie ? setCookie.split(';')[0] : null };
}

test('pemisahan peran HTTP: admin hanya kelola data master & pengguna, tidak bisa simulasi/rekap', async (t) => {
  auth.resetPercobaan();
  await siapkanDb();
  const app = buatApp(sql, { secure: false, trustProxy: false });
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => new Promise((ok) => srv.close(ok)));
  const base = 'http://127.0.0.1:' + srv.address().port;

  // 1. Setup admin & buat akun analis
  const setup = await req(base, 'POST', '/api/auth/setup', {
    body: { username: 'admin1', nama: 'Admin', sandi: 'sandi-admin-1' },
  });
  assert.equal(setup.status, 201);
  const adminCookie = setup.cookie;

  const buatAnalis = await req(base, 'POST', '/api/pengguna', {
    cookie: adminCookie,
    body: { username: 'analis1', nama: 'Analis 1', sandi: 'sandi-analis-1', peran: 'analis' },
  });
  assert.equal(buatAnalis.status, 201);

  const loginAnalis = await req(base, 'POST', '/api/auth/login', {
    body: { username: 'analis1', sandi: 'sandi-analis-1' },
  });
  assert.equal(loginAnalis.status, 200);
  const analisCookie = loginAnalis.cookie;

  // 1b. Pendaftaran mandiri (/api/auth/register) selalu menjadi analis dan langsung mendapat sesi cookie
  const reg = await req(base, 'POST', '/api/auth/register', {
    body: { username: 'analis_mandiri', nama: 'Mandiri', sandi: 'sandi-mandiri-1', peran: 'admin' },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.pengguna.peran, 'analis');
  assert.ok(reg.cookie);
  assert.equal((await req(base, 'GET', '/api/auth/saya', { cookie: reg.cookie })).data.pengguna.username, 'analis_mandiri');
  assert.equal((await req(base, 'POST', '/api/master/hero', {
    cookie: reg.cookie,
    body: { nama_hero: 'IllegalHero' },
  })).status, 403);
  assert.equal((await req(base, 'POST', '/api/auth/register', {
    body: { username: 'analis_mandiri', sandi: 'sandi-mandiri-1' },
  })).status, 409);

  // 2. Admin BOLEH mengelola data master dan pengguna
  assert.equal((await req(base, 'GET', '/api/pengguna', { cookie: adminCookie })).status, 200);
  assert.equal((await req(base, 'GET', '/api/heroes?semua=1', { cookie: adminCookie })).status, 200);
  const heroBaru = await req(base, 'POST', '/api/master/hero', {
    cookie: adminCookie,
    body: { nama_hero: 'HeroBaru', utama: 'R01' },
  });
  assert.equal(heroBaru.status, 201);
  assert.equal((await req(base, 'PUT', '/api/heroes/' + heroBaru.data._id + '/roles', {
    cookie: adminCookie,
    body: { utama: 'R01', sekunder: 'R02' },
  })).status, 200);
  const spellBaru = await req(base, 'POST', '/api/master/spell', {
    cookie: adminCookie,
    body: { nama_spell: 'Flicker', cooldown_detik: 120, level_unlock: 21 },
  });
  assert.equal(spellBaru.status, 201);

  // 3. Analis BOLEH membuat tim, turnamen, dan menjalankan simulasi + rekap match
  const tBlue = await req(base, 'POST', '/api/tim', { cookie: analisCookie, body: { nama_tim: 'ONIC' } });
  const tRed = await req(base, 'POST', '/api/tim', { cookie: analisCookie, body: { nama_tim: 'RRQ' } });
  assert.equal(tBlue.status, 201);
  assert.equal(tRed.status, 201);

  const trn = await req(base, 'POST', '/api/turnamen', { cookie: analisCookie, body: { nama_turnamen: 'MPL S18' } });
  assert.equal(trn.status, 201);

  const rTemp = await req(base, 'POST', '/api/tim/' + tBlue.data._id + '/pemain/tempel', {
    cookie: analisCookie,
    body: { teks: 'Kairi, Jungle' },
  });
  assert.equal(rTemp.status, 200);
  const idPemain = rTemp.data.ditambah[0]._id;

  const m = await req(base, 'POST', '/api/matches', {
    cookie: analisCookie,
    body: {
      id_format: 'F01', id_tim_biru: tBlue.data._id, id_tim_merah: tRed.data._id,
      id_turnamen: trn.data._id, nama_match: 'Sparing SMA 1 Vs SMA 2',
    },
  });
  assert.equal(m.status, 201);
  assert.equal(m.data.match.nama_match, 'Sparing SMA 1 Vs SMA 2');
  assert.equal(m.data.match.mode, undefined);
  const idMatch = m.data.match._id;
  const daftarM = await req(base, 'GET', '/api/matches', { cookie: analisCookie });
  assert.equal(daftarM.status, 200);
  assert.equal(daftarM.data.data[0].nama_match, 'Sparing SMA 1 Vs SMA 2');

  for (let i = 1; i <= 4; i++) {
    const aksi = await req(base, 'POST', '/api/matches/' + idMatch + '/actions', {
      cookie: analisCookie,
      body: { turn: i, id_hero: 'H00' + i, durasi_detik: 5 },
    });
    assert.equal(aksi.status, 201);
  }
  assert.equal((await req(base, 'POST', '/api/matches/' + idMatch + '/finish', {
    cookie: analisCookie,
    body: { pemenang: 'BLUE' },
  })).status, 200);
  assert.equal((await req(base, 'PUT', '/api/matches/' + idMatch + '/pemenang', {
    cookie: analisCookie,
    body: { pemenang: 'RED' },
  })).status, 200);

  // Pastikan statistik, analisis, detail match (v_draft_board), dan referensi juga menjawab 200 untuk analis
  assert.equal((await req(base, 'GET', '/api/stats/ringkasan', { cookie: analisCookie })).status, 200);
  assert.equal((await req(base, 'GET', '/api/analisis/tim/' + tBlue.data._id, { cookie: analisCookie })).status, 200);
  const detailM = await req(base, 'GET', '/api/matches/' + idMatch, { cookie: analisCookie });
  assert.equal(detailM.status, 200);
  assert.equal(detailM.data.board.length, 4);
  assert.equal((await req(base, 'GET', '/api/formats', { cookie: analisCookie })).data[0].urutan.length, 4);
  assert.equal((await req(base, 'GET', '/api/emblems', { cookie: analisCookie })).status, 200);
  assert.equal((await req(base, 'GET', '/api/heroes', { cookie: analisCookie })).status, 200);

  // 4. Admin DILARANG (403) mengakses seluruh rute simulasi, tim, turnamen, pemain, match, statistik, dan analisis
  const terlarangUntukAdmin = [
    ['GET', '/api/tim'],
    ['POST', '/api/tim', { nama_tim: 'AdminTim' }],
    ['GET', '/api/tim/' + tBlue.data._id],
    ['PUT', '/api/tim/' + tBlue.data._id, { nama_tim: 'Ubah' }],
    ['DELETE', '/api/tim/' + tBlue.data._id],
    ['POST', '/api/tim/' + tBlue.data._id + '/pemain', { nickname: 'Tes' }],
    ['POST', '/api/tim/' + tBlue.data._id + '/pemain/tempel', { teks: 'Tes' }],
    ['GET', '/api/turnamen'],
    ['POST', '/api/turnamen', { nama_turnamen: 'AdminTurnamen' }],
    ['PUT', '/api/turnamen/' + trn.data._id, { nama_turnamen: 'Ubah' }],
    ['DELETE', '/api/turnamen/' + trn.data._id],
    ['GET', '/api/players'],
    ['GET', '/api/players/' + idPemain],
    ['PUT', '/api/players/' + idPemain, { nickname: 'Ubah' }],
    ['DELETE', '/api/players/' + idPemain],
    ['GET', '/api/matches'],
    ['POST', '/api/matches', { id_format: 'F01', id_tim_biru: tBlue.data._id, id_tim_merah: tRed.data._id }],
    ['GET', '/api/matches/' + idMatch],
    ['GET', '/api/matches/' + idMatch + '/state'],
    ['POST', '/api/matches/' + idMatch + '/actions', { turn: 1, id_hero: 'H001' }],
    ['PUT', '/api/matches/' + idMatch + '/actions/1', { id_hero: 'H002' }],
    ['POST', '/api/matches/' + idMatch + '/start'],
    ['POST', '/api/matches/' + idMatch + '/cancel'],
    ['DELETE', '/api/matches/' + idMatch + '/riwayat'],
    ['DELETE', '/api/matches/' + idMatch],
    ['DELETE', '/api/matches/' + idMatch + '/actions/last'],
    ['POST', '/api/matches/' + idMatch + '/finish', { pemenang: 'BLUE' }],
    ['PUT', '/api/matches/' + idMatch + '/pemenang', { pemenang: 'BLUE' }],
    ['GET', '/api/stats/ringkasan'],
    ['GET', '/api/stats/hero'],
    ['GET', '/api/stats/spell'],
    ['GET', '/api/stats/emblem'],
    ['GET', '/api/stats/winrate'],
    ['GET', '/api/stats/bulanan'],
    ['GET', '/api/stats/durasi'],
    ['GET', '/api/analisis/tim/' + tBlue.data._id],
    ['GET', '/api/analisis/turnamen/' + trn.data._id],
    ['GET', '/api/analisis/pemain/' + idPemain],
  ];
  for (const [method, path, body] of terlarangUntukAdmin) {
    const res = await req(base, method, path, { cookie: adminCookie, body });
    assert.equal(res.status, 403, 'Admin seharusnya 403 pada ' + method + ' ' + path);
  }

  // 5. Analis tetap DILARANG (403) mengelola pengguna dan data master admin
  const terlarangUntukAnalis = [
    ['GET', '/api/pengguna'],
    ['POST', '/api/pengguna', { username: 'x', sandi: '12345678' }],
    ['PUT', '/api/pengguna/U001', { nama: 'X' }],
    ['DELETE', '/api/pengguna/U001'],
    ['POST', '/api/master/hero', { nama_hero: 'X' }],
    ['PUT', '/api/master/hero/H001', { nama_hero: 'X' }],
    ['DELETE', '/api/master/hero/H001'],
    ['PUT', '/api/heroes/H001/roles', { utama: 'R01' }],
  ];
  for (const [method, path, body] of terlarangUntukAnalis) {
    const res = await req(base, method, path, { cookie: analisCookie, body });
    assert.equal(res.status, 403, 'Analis seharusnya 403 pada ' + method + ' ' + path);
  }
});
