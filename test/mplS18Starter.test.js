'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { buatApp } = require('../server/server');
const auth = require('../server/authService');
const { bangun } = require('../db/data_master');
const { siapkanSkema, kosongkan, tutupTes, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

const URUTAN_MASTER = [
  'server', 'role', 'hero', 'hero_role', 'spell', 'emblem', 'emblem_atribut', 'draft_format', 'draft_format_langkah',
];

async function siapkanMasterDanAdmin() {
  await kosongkan();
  auth.resetPercobaan();
  const data = bangun();
  for (const tabel of URUTAN_MASTER) {
    const baris = data[tabel];
    if (!baris.length) continue;
    const kolom = Object.keys(baris[0]);
    const nilai = baris.map((b) => kolom.map((c) => b[c]));
    await sql.exec('INSERT INTO ' + sql.nama(tabel) + ' (' + kolom.map(sql.nama).join(', ') + ') VALUES ?', [nilai]);
  }
  await auth.setupAdmin({ username: 'admin', nama: 'Admin', sandi: 'sandi-admin-1' });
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

test('daftar akun baru otomatis mendapat tim, roster MPL ID S18, turnamen, dan seluruh data Playoff + Grand Final', async (t) => {
  await siapkanMasterDanAdmin();
  const app = buatApp(sql, { secure: false, trustProxy: false });
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => new Promise((ok) => srv.close(ok)));
  const base = 'http://127.0.0.1:' + srv.address().port;

  // 1. Daftar akun baru lewat /api/auth/register
  const reg = await req(base, 'POST', '/api/auth/register', {
    body: { username: 'analis_baru', nama: 'Analis Baru', sandi: 'sandi-analis-1' },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.pengguna.peran, 'analis');
  const cookie = reg.cookie;
  assert.ok(cookie);

  // 2. Cek 9 tim dan 64 pemain roster MPL ID S18
  const timRes = await req(base, 'GET', '/api/tim', { cookie });
  assert.equal(timRes.status, 200);
  assert.equal(timRes.data.length, 9);
  assert.equal(timRes.data.reduce((s, x) => s + x.jumlah_pemain, 0), 64);

  const onic = timRes.data.find((x) => x.nama_tim === 'ONIC');
  const dewa = timRes.data.find((x) => x.nama_tim === 'Dewa United Esports');
  const btr = timRes.data.find((x) => x.nama_tim === 'Bigetron by Vitality');
  const rrq = timRes.data.find((x) => x.nama_tim === 'RRQ Hoshi');
  assert.ok(onic && dewa && btr && rrq);

  const detailDewa = await req(base, 'GET', '/api/tim/' + dewa._id, { cookie });
  assert.equal(detailDewa.status, 200);
  assert.equal(detailDewa.data.pemain.length, 7);
  assert.equal(detailDewa.data.pemain.find((p) => p.nickname === 'RuL Good').lane_utama, undefined);
  assert.equal(detailDewa.data.pemain.find((p) => p.nickname === 'QINN').lane_utama, 'EXP Lane');

  // 3. Cek turnamen MPL Indonesia Season 18
  const trnRes = await req(base, 'GET', '/api/turnamen', { cookie });
  assert.equal(trnRes.status, 200);
  assert.equal(trnRes.data.length, 1);
  assert.equal(trnRes.data[0].nama_turnamen, 'MPL Indonesia Season 18');
  assert.equal(trnRes.data[0].id_format, 'F03');
  assert.equal(trnRes.data[0].jumlah_match, 41);
  const idTurnamen = trnRes.data[0]._id;

  // 4. Cek 8 seri Playoff (34 game Playoff + 7 game Grand Final = 41 game)
  const matchRes = await req(base, 'GET', '/api/matches?limit=50', { cookie });
  assert.equal(matchRes.status, 200);
  assert.equal(matchRes.data.total, 8);
  assert.equal(matchRes.data.data.length, 8);

  const grandFinal = matchRes.data.data.find((m) => m.tahap === 'Grand Final');
  assert.ok(grandFinal);
  assert.equal(grandFinal.seri.bo, 7);
  assert.equal(grandFinal.seri.jumlah_game, 7);
  assert.equal(grandFinal.seri.selesai, true);
  assert.equal(grandFinal.seri.pemenang_seri.nama_tim, 'Bigetron by Vitality');
  assert.deepEqual(
    grandFinal.seri.tim.map((x) => [x.nama_tim, x.skor]),
    [['Bigetron by Vitality', 4], ['NAVI', 3]],
  );

  // Verifikasi detail game 1 Grand Final dan papan draft (v_draft_board)
  const detailGf = await req(base, 'GET', '/api/matches/' + grandFinal._id, { cookie });
  assert.equal(detailGf.status, 200);
  assert.equal(detailGf.data.board.length, 20);
  assert.equal(detailGf.data.board.filter((a) => a.tipe_aksi === 'BAN').length, 10);
  assert.equal(detailGf.data.board.filter((a) => a.tipe_aksi === 'PICK').length, 10);
  assert.ok(detailGf.data.board.filter((a) => a.tipe_aksi === 'PICK').every((a) => a.pemain && a.lane && a.hero));

  // 5. Cek statistik dan analisis berjalan normal untuk akun baru
  const ringRes = await req(base, 'GET', '/api/stats/ringkasan', { cookie });
  assert.equal(ringRes.status, 200);
  assert.equal(ringRes.data.total_match, 41);
  assert.equal(ringRes.data.total_ban, 410);
  assert.equal(ringRes.data.total_pick, 410);
  assert.equal(ringRes.data.total_timeout, 0);

  const wrRes = await req(base, 'GET', '/api/stats/winrate?min=1&limit=10', { cookie });
  assert.equal(wrRes.status, 200);
  assert.ok(wrRes.data.length > 0);

  const anTrn = await req(base, 'GET', '/api/analisis/turnamen/' + idTurnamen, { cookie });
  assert.equal(anTrn.status, 200);
  assert.deepEqual(anTrn.data.ringkasan, { total: 41, selesai: 41, berlangsung: 0, terjadwal: 0 });
  assert.equal(anTrn.data.klasemen.length, 6);

  const anBtr = await req(base, 'GET', '/api/analisis/tim/' + btr._id, { cookie });
  assert.equal(anBtr.status, 200);
  assert.equal(anBtr.data.ringkasan.main, 28); // 5 + 4 + 5 + 7 + 7 = 28 game
  assert.equal(anBtr.data.ringkasan.menang, 15); // 3 + 1 + 3 + 4 + 4 = 15 menang

  const anRrq = await req(base, 'GET', '/api/analisis/tim/' + rrq._id, { cookie });
  assert.equal(anRrq.status, 200);
  assert.equal(anRrq.data.ringkasan.main, 0);

  const bulananRes = await req(base, 'GET', '/api/stats/bulanan', { cookie });
  assert.equal(bulananRes.status, 200);
  assert.deepEqual(bulananRes.data, [{ _id: '2026-11', jumlah: 41 }]);

  const heroBanRes = await req(base, 'GET', '/api/stats/hero?tipe=BAN&limit=5', { cookie });
  assert.equal(heroBanRes.status, 200);
  assert.equal(heroBanRes.data.length, 5);

  // 6. Cek konsistensi player_hero_stat serta ubah pemenang / hapus riwayat pada match bawaan
  const nnael = (await req(base, 'GET', '/api/tim/' + btr._id, { cookie })).data.pemain.find((p) => p.nickname === 'Nnael');
  const profilNnael = await req(base, 'GET', '/api/players/' + nnael._id, { cookie });
  assert.equal(profilNnael.status, 200);
  assert.equal(profilNnael.data.stat.reduce((s, x) => s + x.total_match_hero, 0), 28);

  const anNnael = await req(base, 'GET', '/api/analisis/pemain/' + nnael._id, { cookie });
  assert.equal(anNnael.status, 200);
  assert.equal(anNnael.data.ringkasan.main, 28);
  assert.equal(anNnael.data.ringkasan.menang, 15);

  // Ubah pemenang game 1 Grand Final (BTR -> NAVI), pastikan stat ikut bergeser lalu kembalikan lagi
  assert.equal((await req(base, 'PUT', '/api/matches/' + grandFinal._id + '/pemenang', { cookie, body: { pemenang: 'RED' } })).status, 200);
  const nnaelSetelahUbah = await req(base, 'GET', '/api/players/' + nnael._id, { cookie });
  assert.equal(
    nnaelSetelahUbah.data.stat.reduce((s, x) => s + x.total_menang, 0),
    profilNnael.data.stat.reduce((s, x) => s + x.total_menang, 0) - 1,
  );
  assert.equal((await req(base, 'PUT', '/api/matches/' + grandFinal._id + '/pemenang', { cookie, body: { pemenang: 'BLUE' } })).status, 200);

  // Pendaftaran ulang dengan username sama tetap ditolak 409 tanpa menggandakan data
  const regKembar = await req(base, 'POST', '/api/auth/register', {
    body: { username: 'ANALIS_BARU', sandi: 'sandi-analis-1' },
  });
  assert.equal(regKembar.status, 409);
  assert.equal((await req(base, 'GET', '/api/tim', { cookie })).data.length, 9);
  assert.equal((await req(base, 'GET', '/api/matches?limit=50', { cookie })).data.total, 8);
});

test('pendaftaran bersamaan, daftar setelah match kustom, isolasi data, serta buatPengguna admin tidak mengisi data awal', async (t) => {
  await siapkanMasterDanAdmin();
  const app = buatApp(sql, { secure: false, trustProxy: false });
  const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  t.after(() => new Promise((ok) => srv.close(ok)));
  const base = 'http://127.0.0.1:' + srv.address().port;

  // Daftar 2 akun bersamaan (menguji concurrency & retry transaksi)
  const [r1, r2] = await Promise.all([
    req(base, 'POST', '/api/auth/register', { body: { username: 'analis_a', sandi: 'sandi-user-a' } }),
    req(base, 'POST', '/api/auth/register', { body: { username: 'analis_b', sandi: 'sandi-user-b' } }),
  ]);
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);

  const [timA, timB, matchA, matchB] = await Promise.all([
    req(base, 'GET', '/api/tim', { cookie: r1.cookie }),
    req(base, 'GET', '/api/tim', { cookie: r2.cookie }),
    req(base, 'GET', '/api/matches?limit=50', { cookie: r1.cookie }),
    req(base, 'GET', '/api/matches?limit=50', { cookie: r2.cookie }),
  ]);
  assert.equal(timA.data.length, 9);
  assert.equal(timB.data.length, 9);
  assert.equal(matchA.data.total, 8);
  assert.equal(matchB.data.total, 8);

  // User A membuat tim dan match baru, lalu User C mendaftar belakangan tanpa bentrok _id
  const timKustom = await req(base, 'POST', '/api/tim', { cookie: r1.cookie, body: { nama_tim: 'Kustom FC' } });
  assert.equal(timKustom.status, 201);
  const matchKustom = await req(base, 'POST', '/api/matches', {
    cookie: r1.cookie,
    body: { id_format: 'F01', id_tim_biru: timA.data[0]._id, id_tim_merah: timKustom.data._id },
  });
  assert.equal(matchKustom.status, 201);

  const r3 = await req(base, 'POST', '/api/auth/register', { body: { username: 'analis_c', sandi: 'sandi-user-c' } });
  assert.equal(r3.status, 201);
  assert.equal((await req(base, 'GET', '/api/tim', { cookie: r3.cookie })).data.length, 9);
  assert.equal((await req(base, 'GET', '/api/matches?limit=50', { cookie: r3.cookie })).data.total, 8);

  // Isolasi kepemilikan: user A tidak bisa melihat tim atau match milik user B
  assert.equal((await req(base, 'GET', '/api/tim/' + timB.data[0]._id, { cookie: r1.cookie })).status, 404);
  assert.equal((await req(base, 'GET', '/api/matches/' + matchB.data.data[0]._id, { cookie: r1.cookie })).status, 404);

  // Hapus seri Grand Final milik user A tidak memengaruhi data user B
  const gfA = matchA.data.data.find((m) => m.tahap === 'Grand Final');
  assert.equal((await req(base, 'DELETE', '/api/matches/' + gfA._id + '/riwayat?seri=1', { cookie: r1.cookie })).status, 200);
  assert.equal((await req(base, 'GET', '/api/matches?limit=50', { cookie: r1.cookie })).data.total, 8); // 7 seri Playoff + 1 match kustom
  assert.equal((await req(base, 'GET', '/api/matches?limit=50', { cookie: r2.cookie })).data.total, 8);

  // Akun yang dibuat admin lewat POST /api/pengguna tidak diberi data awal otomatis
  const adminLogin = await req(base, 'POST', '/api/auth/login', { body: { username: 'admin', sandi: 'sandi-admin-1' } });
  const buatManual = await req(base, 'POST', '/api/pengguna', {
    cookie: adminLogin.cookie,
    body: { username: 'analis_manual', sandi: 'sandi-manual-1', peran: 'analis' },
  });
  assert.equal(buatManual.status, 201);
  const loginManual = await req(base, 'POST', '/api/auth/login', { body: { username: 'analis_manual', sandi: 'sandi-manual-1' } });
  assert.equal((await req(base, 'GET', '/api/tim', { cookie: loginManual.cookie })).data.length, 0);
  assert.equal((await req(base, 'GET', '/api/matches', { cookie: loginManual.cookie })).data.total, 0);
  assert.equal((await req(base, 'DELETE', '/api/pengguna/' + buatManual.data._id, { cookie: adminLogin.cookie })).status, 200);
});
