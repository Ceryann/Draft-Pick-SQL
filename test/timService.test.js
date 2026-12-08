'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const tim = require('../server/timService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

async function baru() {
  await kosongkan();
}
const galat = async (p, status, pola) => {
  await assert.rejects(p, (e) => { assert.equal(e.status, status); if (pola) assert.match(e.message, pola); return true; });
};

// ---------------- parseRoster ----------------
test('parseRoster: nickname saja, dengan lane, dan berbagai pemisah', () => {
  const r = tim.parseRoster('Kairi, Jungle\nRexy;gold\nDhika\t exp lane\r\n\nSolo | Roam\nTanpaLane');
  assert.deepEqual(r.galat, []);
  assert.deepEqual(r.pemain.map((p) => [p.nickname, p.lane_utama]), [
    ['Kairi', 'Jungle'], ['Rexy', 'Gold Lane'], ['Dhika', 'EXP Lane'], ['Solo', 'Roam'], ['TanpaLane', undefined],
  ]);
});

test('parseRoster: baris judul spreadsheet dilewati, kolom kosong di ujung diabaikan', () => {
  const r = tim.parseRoster('Nickname,Lane\nKairi,Jungle,\nRexy,');
  assert.deepEqual(r.galat, []);
  assert.deepEqual(r.pemain.map((p) => p.nickname), ['Kairi', 'Rexy']);
});

test('parseRoster: lane tidak dikenal, kolom berlebih, kembar, dan terlalu panjang ditolak dengan nomor baris', () => {
  const r = tim.parseRoster(['A, Tengah', 'B, Jungle, Diamond', 'C', 'c', ' , Jungle', 'X'.repeat(31)].join('\n'));
  assert.deepEqual(r.pemain.map((p) => p.nickname), ['C']);
  assert.deepEqual(r.galat.map((g) => g.no), [1, 2, 4, 5, 6]);
  assert.match(r.galat[0].alasan, /Lane "Tengah" tidak dikenal/);
  assert.match(r.galat[1].alasan, /Terlalu banyak kolom/);
  assert.match(r.galat[2].alasan, /kembar/);
});

test('parseRoster: batas 50 pemain sekali tempel', () => {
  const teks = Array.from({ length: 52 }, (_, i) => 'P' + i).join('\n');
  const r = tim.parseRoster(teks);
  assert.equal(r.pemain.length, 50);
  assert.equal(r.galat.length, 2);
});

// ---------------- Tim ----------------
test('buatTim: id berurutan, nama kembar tanpa membedakan huruf ditolak', async () => {
  await baru();
  const a = await tim.buatTim({ nama_tim: '  ONIC   Esports ', singkatan: 'ONIC' });
  assert.equal(a._id, 'TIM001'); assert.equal(a.nama_tim, 'ONIC Esports'); assert.equal(a.aktif, true);
  assert.equal((await tim.buatTim({ nama_tim: 'RRQ' }))._id, 'TIM002');
  await galat(tim.buatTim({ nama_tim: 'onic esports' }), 409, /sudah ada/);
  await galat(tim.buatTim({ nama_tim: '   ' }), 400, /wajib/);
  await galat(tim.buatTim({ nama_tim: 'X'.repeat(41) }), 400, /maksimal 40/);
});

test('daftarTim menghitung pemain aktif saja dan urut tanpa membedakan huruf', async () => {
  await baru();
  const b = await tim.buatTim({ nama_tim: 'bigetron' });
  const a = await tim.buatTim({ nama_tim: 'Alter Ego' });
  await tim.tempelPemain(b._id, 'p1\np2\np3');
  const p = (await tim.ambilTim(b._id)).pemain[0];
  await tim.ubahPemain(p._id, { aktif: false });
  const d = await tim.daftarTim();
  assert.deepEqual(d.map((t) => [t.nama_tim, t.jumlah_pemain]), [['Alter Ego', 0], ['bigetron', 2]]);
  assert.ok(a);
});

test('ubahTim: ganti nama (kembar ditolak), kosongkan singkatan, nonaktifkan', async () => {
  await baru();
  const a = await tim.buatTim({ nama_tim: 'A', singkatan: 'AA' });
  await tim.buatTim({ nama_tim: 'B' });
  await galat(tim.ubahTim(a._id, { nama_tim: 'b' }), 409);
  const u = await tim.ubahTim(a._id, { nama_tim: 'A1', singkatan: '', aktif: false });
  assert.equal(u.nama_tim, 'A1'); assert.equal(u.singkatan, undefined); assert.equal(u.aktif, false);
  await galat(tim.ubahTim('TIM999', { nama_tim: 'Z' }), 404);
});

// ---------------- Roster ----------------
test('tempelPemain: menambah, melewati yang sudah ada dan yang salah, urutan id berlanjut', async () => {
  await baru();
  const t = await tim.buatTim({ nama_tim: 'ONIC' });
  const r1 = await tim.tempelPemain(t._id, 'Kairi, Jungle\nRexy, Gold Lane\nDhika');
  assert.deepEqual(r1.ditambah.map((p) => p._id), ['P0001', 'P0002', 'P0003']);
  assert.deepEqual(r1.dilewati, []);

  const r2 = await tim.tempelPemain(t._id, 'kairi\nBaru, Tengah\nEmpat, Roam');
  assert.deepEqual(r2.ditambah.map((p) => [p._id, p.nickname, p.lane_utama]), [['P0004', 'Empat', 'Roam']]);
  assert.deepEqual(r2.dilewati.map((d) => [d.no, d.alasan.slice(0, 14)]), [[1, 'Sudah ada di r'], [2, 'Lane "Tengah" ']]);
  assert.equal((await tim.ambilTim(t._id)).pemain.length, 4);
});

test('tempelPemain: pemain nonaktif dilaporkan, bukan ditambah ganda', async () => {
  await baru();
  const t = await tim.buatTim({ nama_tim: 'ONIC' });
  const { ditambah } = await tim.tempelPemain(t._id, 'Kairi');
  await tim.ubahPemain(ditambah[0]._id, { aktif: false });
  const r = await tim.tempelPemain(t._id, 'KAIRI');
  assert.equal(r.ditambah.length, 0);
  assert.match(r.dilewati[0].alasan, /nonaktif/);
});

test('tempelPemain: tabrakan unique index saat simpan hanya melewati baris yang bentrok', async () => {
  await baru();
  const t = await tim.buatTim({ nama_tim: 'ONIC' });
  // Simulasi balapan: pemain "Rexy" masuk setelah pemeriksaan awal tetapi sebelum transaksi INSERT berjalan.
  let disisipkan = false;
  tim.init(Object.assign({}, sql, {
    async tx(fn) {
      if (!disisipkan) {
        disisipkan = true;
        await sql.sisip(sql, 'player', { _id: 'P0099', nickname: 'Rexy', id_tim: t._id, aktif: true });
      }
      return sql.tx(fn);
    },
  }));
  try {
    const r = await tim.tempelPemain(t._id, 'Kairi\nRexy\nDhika');
    assert.deepEqual(r.ditambah.map((p) => p.nickname), ['Kairi', 'Dhika']);
    assert.deepEqual(r.dilewati.map((d) => [d.no, d.alasan]), [[2, 'Nickname sudah ada di tim ini.']]);
  } finally {
    tim.init(sql);
  }
});

test('tempelPemain: teks kosong 400, tim tidak ada 404, tim nonaktif 409', async () => {
  await baru();
  const t = await tim.buatTim({ nama_tim: 'ONIC' });
  await galat(tim.tempelPemain(t._id, '  \n '), 400, /Tempel dulu/);
  await galat(tim.tempelPemain('TIM999', 'A'), 404);
  await tim.ubahTim(t._id, { aktif: false });
  await galat(tim.tempelPemain(t._id, 'A'), 409, /nonaktif/);
  await galat(tim.tambahPemain(t._id, { nickname: 'A' }), 409);
});

test('tambahPemain: lane opsional, nickname kembar antar huruf ditolak, tim lain boleh nickname sama', async () => {
  await baru();
  const a = await tim.buatTim({ nama_tim: 'A' });
  const b = await tim.buatTim({ nama_tim: 'B' });
  const p = await tim.tambahPemain(a._id, { nickname: 'Kairi', lane_utama: 'jg' });
  assert.equal(p.lane_utama, 'Jungle');
  assert.equal((await tim.tambahPemain(a._id, { nickname: 'Tanpa', lane_utama: '' })).lane_utama, undefined);
  await galat(tim.tambahPemain(a._id, { nickname: 'KAIRI' }), 409, /sudah ada di tim ini/);
  await galat(tim.tambahPemain(a._id, { nickname: 'Z', lane_utama: 'Top' }), 400, /tidak dikenal/);
  assert.equal((await tim.tambahPemain(b._id, { nickname: 'Kairi' })).id_tim, b._id);
});

test('ubahPemain: ganti nickname, atur dan kosongkan lane, nonaktifkan', async () => {
  await baru();
  const t = await tim.buatTim({ nama_tim: 'A' });
  const x = await tim.tambahPemain(t._id, { nickname: 'X' });
  await tim.tambahPemain(t._id, { nickname: 'Y' });
  await galat(tim.ubahPemain(x._id, { nickname: 'y' }), 409);
  const u = await tim.ubahPemain(x._id, { nickname: 'X2', lane_utama: 'mid', aktif: false });
  assert.deepEqual([u.nickname, u.lane_utama, u.aktif], ['X2', 'Mid Lane', false]);
  assert.equal((await tim.ubahPemain(x._id, { lane_utama: '' })).lane_utama, undefined);
  await galat(tim.ubahPemain('P9999', { nickname: 'Q' }), 404);
});

test('hapusPemain: dihapus bila belum dipakai, dinonaktifkan bila sudah ada di draft', async () => {
  await baru();
  const t = await tim.buatTim({ nama_tim: 'A' });
  const a = await tim.tambahPemain(t._id, { nickname: 'A1' });
  const b = await tim.tambahPemain(t._id, { nickname: 'B1' });

  await sql.sisip(sql, 'hero', { _id: 'H001', nama_hero: 'Hero1', aktif: true });
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30 });
  await sql.sisip(sql, 'match', { _id: 'M001', id_format: 'F01', tanggal_match: new Date(), status: 'Berlangsung' });
  await sql.sisip(sql, 'team', { _id: 'T0001', id_match: 'M001', id_tim_master: t._id, nama_tim: 'A', warna_aksi: 'BLUE' });
  await sql.sisip(sql, 'draft_action', {
    _id: 'A00001', id_match: 'M001', id_team: 'T0001', turn_number: 1,
    tipe_aksi: 'PICK', status: 'Selesai', id_hero: 'H001', id_player: b._id, waktu_aksi: new Date(),
  });

  assert.deepEqual(await tim.hapusPemain(a._id), { dihapus: true });
  const r = await tim.hapusPemain(b._id);
  assert.equal(r.dinonaktifkan, true);
  assert.equal((await tim.ambilTim(t._id)).pemain.find((p) => p._id === b._id).aktif, false);
});

test('hapusTim: tanpa riwayat dihapus beserta roster; dengan riwayat match dinonaktifkan', async () => {
  await baru();
  const a = await tim.buatTim({ nama_tim: 'A' });
  const b = await tim.buatTim({ nama_tim: 'B' });
  await tim.tempelPemain(a._id, 'p1\np2');
  await tim.tempelPemain(b._id, 'q1');

  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30 });
  await sql.sisip(sql, 'match', { _id: 'M001', id_format: 'F01', tanggal_match: new Date(), status: 'Berlangsung' });
  await sql.sisip(sql, 'team', { _id: 'T0001', id_match: 'M001', id_tim_master: b._id, nama_tim: 'B', warna_aksi: 'BLUE' });

  assert.deepEqual(await tim.hapusTim(a._id), { dihapus: true });
  assert.equal((await sql.q('SELECT * FROM player WHERE id_tim = ?', [a._id])).length, 0);
  assert.equal((await sql.q('SELECT * FROM tim_master')).length, 1);

  const r = await tim.hapusTim(b._id);
  assert.equal(r.dinonaktifkan, true);
  const tmB = await sql.satu(sql, 'SELECT * FROM tim_master WHERE _id = ?', [b._id]);
  assert.equal(tmB.aktif, false);
  assert.equal((await sql.q('SELECT * FROM player')).length, 1);
});

// ---------------- Turnamen ----------------
test('buatTurnamen: format bawaan dan tanggal divalidasi', async () => {
  await baru();
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30 });
  const t = await tim.buatTurnamen({ nama_turnamen: 'MPL ID S18', id_format: 'F01', tanggal_mulai: '2026-12-01', tanggal_selesai: '2026-12-20' });
  assert.equal(t._id, 'TRN001'); assert.equal(t.id_format, 'F01');
  assert.equal(t.tanggal_mulai.toISOString(), '2026-11-30T17:00:00.000Z');
  await galat(tim.buatTurnamen({ nama_turnamen: 'mpl id s18' }), 409);
  await galat(tim.buatTurnamen({ nama_turnamen: 'X', id_format: 'F99' }), 400, /Format/);
  await galat(tim.buatTurnamen({ nama_turnamen: 'X', tanggal_mulai: '2026-02-31' }), 400, /tanggal yang valid/);
  await galat(tim.buatTurnamen({ nama_turnamen: 'X', tanggal_mulai: '01/12/2026' }), 400, /tanggal yang valid/);
  await galat(tim.buatTurnamen({ nama_turnamen: 'X', tanggal_mulai: '2026-12-10', tanggal_selesai: '2026-12-09' }), 400, /sebelum tanggal mulai/);
});

test('ubahTurnamen: urutan tanggal dicek terhadap nilai tersimpan, tanggal bisa dikosongkan', async () => {
  await baru();
  const t = await tim.buatTurnamen({ nama_turnamen: 'T', tanggal_mulai: '2026-12-10', tanggal_selesai: '2026-12-20' });
  await galat(tim.ubahTurnamen(t._id, { tanggal_selesai: '2026-12-01' }), 400, /sebelum tanggal mulai/);
  const u = await tim.ubahTurnamen(t._id, { tanggal_selesai: '', nama_turnamen: 'T2', aktif: false });
  assert.equal(u.tanggal_selesai, undefined); assert.equal(u.nama_turnamen, 'T2'); assert.equal(u.aktif, false);
  const v = await tim.ubahTurnamen(t._id, { tanggal_mulai: '2026-12-30' });
  assert.ok(v.tanggal_mulai);
});

test('hapusTurnamen dan daftarTurnamen: yang punya match dinonaktifkan, jumlah match dihitung', async () => {
  await baru();
  const a = await tim.buatTurnamen({ nama_turnamen: 'A' });
  const b = await tim.buatTurnamen({ nama_turnamen: 'B' });
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30 });
  await sql.sisip(sql, 'match', { _id: 'M001', id_format: 'F01', id_turnamen: b._id, tanggal_match: new Date(), status: 'Berlangsung' });
  assert.deepEqual(await tim.hapusTurnamen(a._id), { dihapus: true });
  assert.equal((await tim.hapusTurnamen(b._id)).dinonaktifkan, true);
  const d = await tim.daftarTurnamen();
  assert.deepEqual(d.map((t) => [t.nama_turnamen, t.jumlah_match, t.aktif]), [['B', 1, false]]);
});
