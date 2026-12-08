'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../server/authService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

async function baru() {
  await kosongkan();
  auth.resetPercobaan();
  auth.aturJam(null);
}
const galat = async (p, status, pola) => {
  await assert.rejects(p, (e) => { assert.equal(e.status, status); if (pola) assert.match(e.message, pola); return true; });
};
const ADMIN = { username: 'Admin', nama: 'Bu Dosen', sandi: 'sandi-admin-1' };
async function adminDanAnalis() {
  await baru();
  const { pengguna: admin } = await auth.setupAdmin(ADMIN);
  const analis = await auth.buatPengguna({ username: 'rina', nama: 'Rina', sandi: 'rahasia-rina', peran: 'analis' });
  return { admin, analis };
}

// ---------------- Hash sandi ----------------
test('hashSandi: salt acak, sandi asli tidak tersimpan, periksaSandi membedakan benar dan salah', async () => {
  const h1 = await auth.hashSandi('rahasia123'), h2 = await auth.hashSandi('rahasia123');
  assert.notEqual(h1, h2);
  assert.ok(h1.startsWith('scrypt$'));
  assert.ok(!h1.includes('rahasia123'));
  assert.equal(await auth.periksaSandi('rahasia123', h1), true);
  assert.equal(await auth.periksaSandi('rahasia124', h1), false);
  assert.equal(await auth.periksaSandi('rahasia123', 'bukan-hash'), false);
  assert.equal(await auth.periksaSandi('rahasia123', undefined), false);
});

test('validasi username dan sandi', () => {
  assert.equal(auth.usernameValid('  Rina.Putri '), 'rina.putri');
  ['ab', 'a b c', '-rina', 'Rina!', 'x'.repeat(31), ''].forEach((u) => assert.throws(() => auth.usernameValid(u), /Username/));
  assert.throws(() => auth.sandiValid('pendek'), /minimal 8/);
  assert.throws(() => auth.sandiValid('x'.repeat(129)), /maksimal 128/);
  assert.equal(auth.sandiValid('12345678'), '12345678');
});

// ---------------- Setup awal ----------------
test('setupAdmin: hanya sekali, admin pertama U001, hash tidak ikut di hasil, data lama tanpa pemilik diserahkan', async () => {
  await baru();
  await sql.sisip(sql, 'pengguna', { _id: 'U009', username: 'pemilik_lama', nama: 'Lama', sandi_hash: 'scrypt$16384$8$1$salt$hash', peran: 'analis', aktif: true, dibuat: new Date() });
  // Hapus U009 setelah? Tidak: di MySQL id_pemilik ber-FK ke pengguna, jadi uji data lama tanpa pemilik (NULL) + 1 yg punya pemilik saat belum ada admin:
  // tunggu, kalau ada U009 maka jumlahPengguna > 0! Di SQL FK mewajibkan pemiliknya ada, jadi skenario data tanpa pemilik = id_pemilik NULL.
  await sql.exec("DELETE FROM pengguna WHERE _id = 'U009'");
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30 });
  await sql.sisip(sql, 'tim_master', { _id: 'TIM001', nama_tim: 'Lama', aktif: true });
  await sql.sisip(sql, 'turnamen', { _id: 'TRN001', nama_turnamen: 'Lama', aktif: true });
  await sql.sisip(sql, 'match', { _id: 'M001', id_format: 'F01', tanggal_match: new Date(), status: 'Selesai' });
  await sql.sisip(sql, 'match', { _id: 'M002', id_format: 'F01', tanggal_match: new Date(), status: 'Selesai' });
  assert.deepEqual(await auth.status(), { perlu_setup: true });

  const r = await auth.setupAdmin(ADMIN);
  assert.equal(r.pengguna._id, 'U001');
  assert.equal(r.pengguna.username, 'admin');
  assert.equal(r.pengguna.peran, 'admin');
  assert.equal(r.pengguna.sandi_hash, undefined);
  assert.equal(r.diserahkan, 4);
  const timRows = await sql.q('SELECT id_pemilik FROM tim_master');
  assert.deepEqual(timRows.map((t) => t.id_pemilik), ['U001']);
  const matchRows = await sql.q('SELECT id_pemilik FROM `match`');
  assert.ok(matchRows.every((m) => m.id_pemilik === 'U001'));
  assert.ok(!JSON.stringify(await sql.q('SELECT * FROM pengguna')).includes('sandi-admin-1'));

  assert.deepEqual(await auth.status(), { perlu_setup: false });
  await galat(auth.setupAdmin({ username: 'lain', sandi: 'sandi-lain-12' }), 409, /sudah dilakukan/);
});

test('setupAdmin: validasi input ditolak sebelum menyimpan apa pun', async () => {
  await baru();
  await galat(auth.setupAdmin({ username: 'a', sandi: 'sandi-admin-1' }), 400, /Username/);
  await galat(auth.setupAdmin({ username: 'admin', sandi: 'pendek' }), 400, /Sandi/);
  assert.equal((await sql.q('SELECT * FROM pengguna')).length, 0);
});

// ---------------- Login dan sesi ----------------
test('login: token acak, sesi disimpan sebagai hash SHA-256 (bukan token), sesiDari mengembalikan pengguna', async () => {
  await adminDanAnalis();
  const r = await auth.login({ username: 'RINA', sandi: 'rahasia-rina' }, '1.1.1.1');
  assert.ok(r.token.length >= 40);
  assert.equal(r.pengguna.username, 'rina');
  assert.equal(r.pengguna.sandi_hash, undefined);
  const sesiRows = await sql.q('SELECT * FROM sesi');
  assert.ok(!sesiRows.some((s) => s._id === r.token)); // token asli tidak ada di database
  assert.equal(sesiRows[0]._id.length, 64);
  const s = await auth.sesiDari(r.token);
  assert.equal(s.pengguna._id, 'U002');
  assert.equal(await auth.sesiDari('token-ngawur'), null);
  assert.equal(await auth.sesiDari(undefined), null);
  const lain = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, '1.1.1.1');
  assert.notEqual(lain.token, r.token);
});

test('login: pesan galat sama untuk username tidak ada, sandi salah, dan akun nonaktif', async () => {
  const { admin, analis } = await adminDanAnalis();
  const pesan = [];
  for (const [u, p] of [['hantu', 'rahasia-rina'], ['rina', 'salah-salah'], ['rina', 'rahasia-rina']]) {
    if (u === 'rina' && p === 'rahasia-rina') await auth.ubahPengguna(admin, analis._id, { aktif: false });
    await assert.rejects(auth.login({ username: u, sandi: p }, 'ip'), (e) => { assert.equal(e.status, 401); pesan.push(e.message); return true; });
  }
  assert.equal(new Set(pesan).size, 1);
  await galat(auth.login({ username: '', sandi: '' }, 'ip'), 400, /Isi username/);
});

test('login: 5 kali gagal mengunci pasangan username+IP selama 5 menit, IP lain tidak terpengaruh', async () => {
  await adminDanAnalis();
  let t = 1_000_000;
  auth.aturJam(() => t);
  for (let i = 0; i < auth.GAGAL_MAKS; i++) await galat(auth.login({ username: 'rina', sandi: 'salah-salah' }, 'ip-a'), 401);
  await galat(auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip-a'), 429, /5 menit/); // sandi benar pun ditolak
  assert.ok((await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip-b')).token);     // IP lain bebas
  t += 5 * 60 * 1000 + 1;
  assert.ok((await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip-a')).token);     // kunci habis
  auth.aturJam(null);
});

test('login berhasil mereset hitungan gagal', async () => {
  await adminDanAnalis();
  for (let i = 0; i < 4; i++) await galat(auth.login({ username: 'rina', sandi: 'salah-salah' }, 'ip'), 401);
  await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');
  for (let i = 0; i < 4; i++) await galat(auth.login({ username: 'rina', sandi: 'salah-salah' }, 'ip'), 401); // tidak terkunci
});

test('sesi: kedaluwarsa ditolak dan dihapus; sisa umur separuh memperpanjang sesi', async () => {
  await adminDanAnalis();
  let t = Date.now();
  auth.aturJam(() => t);
  const { token } = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');
  t += auth.SESI_MS * 0.4;
  assert.equal((await auth.sesiDari(token)).maxAgeMs, undefined);    // masih lebih dari separuh: tidak diperpanjang
  t += auth.SESI_MS * 0.3;                                           // sisa 30%
  assert.equal((await auth.sesiDari(token)).maxAgeMs, auth.SESI_MS); // diperpanjang
  t += auth.SESI_MS * 0.9;
  assert.ok(await auth.sesiDari(token));                             // karena sudah diperpanjang
  t += auth.SESI_MS * 2;
  assert.equal(await auth.sesiDari(token), null);
  assert.equal((await sql.q('SELECT * FROM sesi')).length, 0);
  auth.aturJam(null);
});

test('logout mencabut sesi', async () => {
  await adminDanAnalis();
  const { token } = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');
  await auth.logout(token);
  assert.equal(await auth.sesiDari(token), null);
  await auth.logout(undefined); // tanpa cookie tidak error
});

// ---------------- Ganti sandi dan kelola pengguna ----------------
test('gantiSandi: sandi lama wajib benar, sesi perangkat lain dicabut, sandi lama tidak berlaku lagi', async () => {
  const { analis } = await adminDanAnalis();
  const a = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');
  const b = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');
  const sa = await auth.sesiDari(a.token);
  await galat(auth.gantiSandi(analis, sa.idSesi, { sandi_lama: 'salah-salah', sandi_baru: 'baru-baru-12' }), 403, /Sandi lama salah/);
  await galat(auth.gantiSandi(analis, sa.idSesi, { sandi_lama: 'rahasia-rina', sandi_baru: 'pendek' }), 400, /minimal/);
  await galat(auth.gantiSandi(analis, sa.idSesi, { sandi_lama: 'rahasia-rina', sandi_baru: 'rahasia-rina' }), 400, /berbeda/);
  const r = await auth.gantiSandi(analis, sa.idSesi, { sandi_lama: 'rahasia-rina', sandi_baru: 'baru-baru-12' });
  assert.equal(r.sesi_lain_dicabut, 1);
  assert.ok(await auth.sesiDari(a.token));
  assert.equal(await auth.sesiDari(b.token), null);
  await galat(auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip'), 401);
  assert.ok((await auth.login({ username: 'rina', sandi: 'baru-baru-12' }, 'ip')).token);
});

test('daftarAkun: ditolak sebelum setup admin, selalu membuat peran analis walau peran lain dikirim, username kembar ditolak', async () => {
  await baru();
  await galat(auth.daftarAkun({ username: 'analis1', sandi: 'sandi-analis-1' }), 409, /Belum ada admin/);

  await adminDanAnalis();
  const d = await auth.daftarAkun({ username: 'baru1', nama: 'Analis Baru', sandi: 'sandi-baru-1', peran: 'admin' });
  assert.equal(d.peran, 'analis'); // tidak bisa mendaftar sebagai admin
  assert.equal(d.nama, 'Analis Baru');
  assert.equal(d.sandi_hash, undefined);
  await galat(auth.daftarAkun({ username: 'BARU1', sandi: 'sandi-baru-1' }), 409, /sudah dipakai/);
});

test('buatPengguna: username kembar ditolak, peran harus admin atau analis, bawaan analis', async () => {
  const { analis } = await adminDanAnalis();
  assert.equal(analis.peran, 'analis');
  assert.equal((await auth.buatPengguna({ username: 'budi', sandi: 'sandi-budi-1' })).peran, 'analis');
  assert.equal((await auth.buatPengguna({ username: 'budi2', sandi: 'sandi-budi-1' })).nama, 'budi2'); // nama bawaan = username
  await galat(auth.buatPengguna({ username: 'RINA', sandi: 'sandi-budi-1' }), 409, /sudah dipakai/);
  await galat(auth.buatPengguna({ username: 'cici', sandi: 'sandi-cici-1', peran: 'raja' }), 400, /Peran/);
  const daftar = await auth.daftarPengguna();
  assert.deepEqual(daftar.map((u) => u.username), ['admin', 'budi', 'budi2', 'rina']);
  assert.ok(daftar.every((u) => u.sandi_hash === undefined));
});

test('ubahPengguna: nonaktifkan atau reset sandi mencabut sesi; admin terakhir dan diri sendiri dilindungi', async () => {
  const { admin, analis } = await adminDanAnalis();
  const { token } = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');

  await auth.ubahPengguna(admin, analis._id, { sandi: 'sandi-reset-9' });
  assert.equal(await auth.sesiDari(token), null);
  const t2 = (await auth.login({ username: 'rina', sandi: 'sandi-reset-9' }, 'ip')).token;
  await auth.ubahPengguna(admin, analis._id, { nama: 'Rina Baru' }); // ganti nama saja: sesi tetap
  assert.ok(await auth.sesiDari(t2));
  const off = await auth.ubahPengguna(admin, analis._id, { aktif: false });
  assert.equal(off.aktif, false);
  assert.equal(await auth.sesiDari(t2), null);
  await galat(auth.login({ username: 'rina', sandi: 'sandi-reset-9' }, 'ip'), 401);

  await galat(auth.ubahPengguna(admin, admin._id, { aktif: false }), 409, /sendiri/);
  await galat(auth.ubahPengguna(admin, admin._id, { peran: 'analis' }), 409, /sendiri/);
  const admin2 = await auth.buatPengguna({ username: 'admin2', sandi: 'sandi-admin-2', peran: 'admin' });
  await auth.ubahPengguna(admin2, admin._id, { aktif: false }); // admin lain boleh, masih ada admin2
  await galat(auth.ubahPengguna(admin, admin2._id, { peran: 'analis' }), 409, /minimal satu admin/); // admin2 satu-satunya aktif
  await galat(auth.ubahPengguna(admin, 'U999', {}), 404);
});

test('hapusPengguna: menghapus akun dan sesinya; diri sendiri, admin terakhir, dan pemilik data dilindungi', async () => {
  const { admin, analis } = await adminDanAnalis();
  const { token } = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');

  await galat(auth.hapusPengguna(admin, admin._id), 409, /sendiri/);
  await galat(auth.hapusPengguna(admin, 'U999'), 404);

  // Analis yang sudah punya data tidak bisa dihapus
  await sql.sisip(sql, 'tim_master', { _id: 'TM001', nama_tim: 'ONIC', id_pemilik: analis._id, aktif: true });
  await galat(auth.hapusPengguna(admin, analis._id), 409, /memiliki data/);

  // Analis tanpa data bisa dihapus beserta sesinya
  const baruUser = await auth.buatPengguna({ username: 'budi', sandi: 'sandi-budi-1' });
  const tb = (await auth.login({ username: 'budi', sandi: 'sandi-budi-1' }, 'ip')).token;
  assert.deepEqual(await auth.hapusPengguna(admin, baruUser._id), { dihapus: true });
  assert.equal(await auth.sesiDari(tb), null);
  assert.ok(await auth.sesiDari(token)); // sesi analis lain tidak ikut terhapus
  await galat(auth.hapusPengguna(admin, baruUser._id), 404);
});

// ---------------- Cookie dan middleware ----------------
function balasan() {
  const r = { kode: 200, header: {}, badan: null };
  r.status = (k) => { r.kode = k; return r; };
  r.json = (b) => { r.badan = b; return r; };
  r.setHeader = (k, v) => { r.header[k] = v; };
  return r;
}
const jalankan = async (mw, req) => { const res = balasan(); let lanjut = false; await mw(req, res, (e) => { if (e) throw e; lanjut = true; }); return { res, lanjut }; };

test('bacaCookie dan atribut cookie: HttpOnly, SameSite=Lax, Secure opsional', () => {
  assert.deepEqual(auth.bacaCookie('a=1; sid=abc%3D; b=2'), { a: '1', sid: 'abc=', b: '2' });
  assert.deepEqual(auth.bacaCookie(undefined), {});
  assert.deepEqual(auth.bacaCookie('sid=%E0%A4%A; x=1'), { x: '1' }); // cookie rusak diabaikan, tidak melempar galat
  const c = auth.cookieMasuk('tok', 604800000, false);
  assert.match(c, /^sid=tok; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800$/);
  assert.match(auth.cookieMasuk('tok', 1000, true), /; Secure;/);
  assert.match(auth.cookieHapus(false), /Max-Age=0$/);
});

test('wajibMasuk: 401 tanpa sesi, memasang req.pelaku dengan sesi valid; wajibAdmin dan wajibAnalis memisahkan peran', async () => {
  await adminDanAnalis();
  const mw = auth.wajibMasuk();
  const tanpa = await jalankan(mw, { headers: {} });
  assert.equal(tanpa.res.kode, 401); assert.equal(tanpa.lanjut, false);

  const { token } = await auth.login({ username: 'rina', sandi: 'rahasia-rina' }, 'ip');
  const req = { headers: { cookie: 'sid=' + encodeURIComponent(token) } };
  const ok = await jalankan(mw, req);
  assert.equal(ok.lanjut, true);
  assert.equal(req.pelaku.username, 'rina');
  assert.equal(req.pelaku.sandi_hash, undefined);

  assert.equal((await jalankan(auth.wajibAdmin, req)).res.kode, 403);
  assert.equal((await jalankan(auth.wajibAdmin, { pelaku: { peran: 'admin' } })).lanjut, true);
  assert.equal((await jalankan(auth.wajibAdmin, {})).res.kode, 403);

  assert.equal((await jalankan(auth.wajibAnalis, req)).lanjut, true);
  assert.equal((await jalankan(auth.wajibAnalis, { pelaku: { peran: 'admin' } })).res.kode, 403);
  assert.equal((await jalankan(auth.wajibAnalis, {})).res.kode, 403);
});

test('periksaAsal: permintaan pengubah dari asal lain ditolak, GET dan asal sama lolos', async () => {
  const h = { host: 'localhost:3001' };
  assert.equal((await jalankan(auth.periksaAsal, { method: 'POST', headers: Object.assign({ origin: 'https://jahat.example' }, h) })).res.kode, 403);
  assert.equal((await jalankan(auth.periksaAsal, { method: 'POST', headers: Object.assign({ origin: 'null' }, h) })).res.kode, 403);
  assert.equal((await jalankan(auth.periksaAsal, { method: 'DELETE', headers: Object.assign({ origin: 'http://localhost:3001' }, h) })).lanjut, true);
  assert.equal((await jalankan(auth.periksaAsal, { method: 'POST', headers: h })).lanjut, true);
  assert.equal((await jalankan(auth.periksaAsal, { method: 'GET', headers: Object.assign({ origin: 'https://jahat.example' }, h) })).lanjut, true);
});
