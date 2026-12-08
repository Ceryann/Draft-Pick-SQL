'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const draft = require('../server/draftService');
const tim = require('../server/timService');
const { siapkanSkema, kosongkan, tutupTes, sisipFormat, sql } = require('./dbTest');

before(siapkanSkema);
after(tutupTes);

const urutan = [
  { turn: 1, sisi: 'BLUE', tipe: 'BAN', fase: 'Ban' }, { turn: 2, sisi: 'RED', tipe: 'BAN', fase: 'Ban' },
  { turn: 3, sisi: 'BLUE', tipe: 'PICK', fase: 'Pick' }, { turn: 4, sisi: 'RED', tipe: 'PICK', fase: 'Pick' },
  { turn: 5, sisi: 'BLUE', tipe: 'PICK', fase: 'Pick' }, { turn: 6, sisi: 'RED', tipe: 'PICK', fase: 'Pick' },
];

// Basis data kecil: 2 tim beranggota, 10 hero, 1 format, spell, dan emblem.
async function siapkan() {
  await kosongkan();
  for (let i = 1; i <= 10; i++) {
    await sql.sisip(sql, 'hero', { _id: 'H' + String(i).padStart(3, '0'), nama_hero: 'Hero' + i, aktif: true });
  }
  await sisipFormat('F01', { nama: 'Mini', kategori: 'Tournament', durasi: 30, aktif: true, urutan });
  await sisipFormat('F02', { nama: 'Lain', kategori: 'Tournament', durasi: 30, aktif: false, urutan });
  await sql.sisip(sql, 'spell', { _id: 'SP01', nama_spell: 'Retribution', cooldown_detik: 35, level_unlock: 1 });
  await sql.sisip(sql, 'emblem', { _id: 'EM01', nama_emblem: 'Assassin' });

  const a = await tim.buatTim({ nama_tim: 'ONIC' });
  const b = await tim.buatTim({ nama_tim: 'RRQ' });
  await tim.tempelPemain(a._id, 'Kairi, Jungle\nRexy\nDhika'); // P0001..P0003
  await tim.tempelPemain(b._id, 'Zoro\nLuffy');                // P0004, P0005
  return { a: a._id, b: b._id };
}
const galat = async (p, status, pola) => {
  await assert.rejects(p, (e) => { assert.equal(e.status, status); if (pola) assert.match(e.message, pola); return true; });
};
const dasar = (s, tambah) => Object.assign({ id_format: 'F01', id_tim_biru: s.a, id_tim_merah: s.b }, tambah);
const dekat = (d, detik = 5) => Math.abs(new Date(d).getTime() - Date.now()) < detik * 1000;
const langkah = (id, turn, hero, tambah) => draft.lakukanAksi(id, Object.assign({ turn, id_hero: hero, durasi_detik: 4 }, tambah));

// Draft cepat sampai selesai: dua ban lalu empat pick (hanya hero)
async function drafCepat(s, tambah) {
  const m = (await draft.buatMatch(dasar(s, tambah))).match._id;
  for (let i = 1; i <= 6; i++) await langkah(m, i, 'H00' + i);
  return m;
}

// ---------------- buatMatch ----------------
test('buatMatch: tim dari daftar, roster otomatis, status Berlangsung, nama_match opsional', async () => {
  const s = await siapkan();
  const st = await draft.buatMatch(dasar(s, { nama_match: '  Sparing SMA 1 Vs SMA 2  ' }));
  assert.equal(st.match._id, 'M001');
  assert.equal(st.match.status, 'Berlangsung');
  assert.equal(st.match.mode, undefined);
  assert.equal(st.match.nama_match, 'Sparing SMA 1 Vs SMA 2');
  assert.ok(dekat(st.match.tanggal_match));
  assert.deepEqual([st.teams.BLUE.nama_tim, st.teams.BLUE.id_tim_master, st.teams.RED.nama_tim], ['ONIC', s.a, 'RRQ']);
  assert.deepEqual(st.roster.BLUE.map((p) => p.nickname), ['Dhika', 'Kairi', 'Rexy']);
  assert.deepEqual(st.roster.RED.map((p) => p.nickname), ['Luffy', 'Zoro']);
  assert.equal(st.langkah_berikut.turn, 1);
});

test('buatMatch: validasi tim, format, nama_match, tahap, dan game ke-', async () => {
  const s = await siapkan();
  await galat(draft.buatMatch(dasar(s, { id_tim_biru: '' })), 400, /Pilih tim/);
  await galat(draft.buatMatch(dasar(s, { id_tim_merah: s.a })), 400, /tidak boleh sama/);
  await galat(draft.buatMatch(dasar(s, { id_tim_merah: 'TIM999' })), 400, /tidak ditemukan/);
  await galat(draft.buatMatch(dasar(s, { nama_match: 'x'.repeat(81) })), 400, /Nama match maksimal 80/);
  await galat(draft.buatMatch(dasar(s, { id_format: 'F02' })), 400, /Format/);
  await galat(draft.buatMatch(dasar(s, { id_format: '' })), 400, /Format/);
  await galat(draft.buatMatch(dasar(s, { tahap: 'Playoff' })), 400, /hanya untuk match yang masuk turnamen/);
  const t = await tim.buatTurnamen({ nama_turnamen: 'MPL', id_format: 'F01' });
  await galat(draft.buatMatch(dasar(s, { id_turnamen: t._id, game_ke: 0 })), 400, /Game ke-/);
  await galat(draft.buatMatch(dasar(s, { id_turnamen: t._id, game_ke: 1.5 })), 400, /Game ke-/);
  await galat(draft.buatMatch(dasar(s, { id_turnamen: 'TRN999' })), 400, /Turnamen/);
  await tim.ubahTim(s.b, { aktif: false });
  await galat(draft.buatMatch(dasar(s)), 409, /nonaktif/);
});

test('buatMatch: format bawaan turnamen dipakai, nama_match, tahap, dan game ke- tersimpan', async () => {
  const s = await siapkan();
  const t = await tim.buatTurnamen({ nama_turnamen: 'MPL', id_format: 'F01' });
  const st = await draft.buatMatch({ id_tim_biru: s.a, id_tim_merah: s.b, id_turnamen: t._id, nama_match: 'Laga Pembuka', tahap: '  Playoff ', game_ke: '3' });
  assert.deepEqual([st.match.id_format, st.match.id_turnamen, st.match.nama_match, st.match.tahap, st.match.game_ke], ['F01', t._id, 'Laga Pembuka', 'Playoff', 3]);
  assert.equal(st.turnamen.nama_turnamen, 'MPL');
  await tim.ubahTurnamen(t._id, { aktif: false });
  await galat(draft.buatMatch({ id_tim_biru: s.a, id_tim_merah: s.b, id_turnamen: t._id }), 409, /nonaktif/);
});

test('buatMatch tanggal_match: tanggal valid tersimpan, tanggal salah dan gabungan jadwal ditolak', async () => {
  const s = await siapkan();
  await galat(draft.buatMatch(dasar(s, { tanggal_match: '2026-02-31' })), 400, /tanggal yang valid/);
  await galat(draft.buatMatch(dasar(s, { tanggal_match: '2026-11-20', terjadwal: true, jadwal: '2030-12-05T19:00' })), 400, /bukan tanggal terpisah/);
  const st = await draft.buatMatch(dasar(s, { tanggal_match: '2026-11-20' }));
  assert.equal(st.match.status, 'Berlangsung');
  assert.equal(st.match.tanggal_match.toISOString(), '2026-11-19T17:00:00.000Z');
});

// ---------------- Terjadwal ----------------
test('match Terjadwal: jadwal wajib, belum bisa didraft, lalu dimulai dengan waktu sebenarnya', async () => {
  const s = await siapkan();
  await galat(draft.buatMatch(dasar(s, { terjadwal: true })), 400, /waktu jadwal/);
  await galat(draft.buatMatch(dasar(s, { terjadwal: true, jadwal: '05/12/2030 19:00' })), 400, /tanggal dan jam/);
  const st = await draft.buatMatch(dasar(s, { terjadwal: true, jadwal: '2030-12-05T19:00' }));
  const id = st.match._id;
  assert.equal(st.match.status, 'Terjadwal');
  assert.equal(st.match.tanggal_match.toISOString(), '2030-12-05T12:00:00.000Z');
  await galat(langkah(id, 1, 'H001'), 409, /belum dimulai/);
  await galat(draft.batalkanAksiTerakhir(id), 409);
  await galat(draft.tutupMatch(id, null), 409, /belum dimulai/);

  const mulai = await draft.mulaiMatch(id);
  assert.equal(mulai.match.status, 'Berlangsung');
  assert.ok(dekat(mulai.match.tanggal_match));
  await galat(draft.mulaiMatch(id), 409, /Terjadwal/);
  await galat(draft.mulaiMatch('M999'), 404);
  await langkah(id, 1, 'H001');
});

test('batalkanJadwal: hanya Terjadwal, ikut menghapus kedua tim di match', async () => {
  const s = await siapkan();
  const jadwal = (await draft.buatMatch(dasar(s, { terjadwal: true, jadwal: '2030-12-05T19:00' }))).match._id;
  const jalan = (await draft.buatMatch(dasar(s))).match._id;
  await galat(draft.batalkanJadwal(jalan), 409, /Terjadwal/);
  assert.deepEqual(await draft.batalkanJadwal(jadwal), { dihapus: true });
  assert.deepEqual((await sql.q('SELECT _id FROM `match`')).map((m) => m._id), [jalan]);
  assert.equal((await sql.q('SELECT _id FROM team WHERE id_match = ?', [jadwal])).length, 0);
  assert.equal((await sql.q('SELECT _id FROM team')).length, 2);
  await galat(draft.batalkanJadwal(jadwal), 404);
});

test('batalkanMatch: hanya Berlangsung, ikut menghapus tim dan langkah draft', async () => {
  const s = await siapkan();
  const jadwal = (await draft.buatMatch(dasar(s, { terjadwal: true, jadwal: '2030-12-05T19:00' }))).match._id;
  const jalan = (await draft.buatMatch(dasar(s))).match._id;
  await draft.lakukanAksi(jalan, { turn: 1, id_hero: 'H001', durasi_detik: 4 });

  await galat(draft.batalkanMatch(jadwal), 409, /berlangsung/i);
  assert.deepEqual(await draft.batalkanMatch(jalan), { dihapus: true });
  assert.deepEqual((await sql.q('SELECT _id FROM `match`')).map((m) => m._id), [jadwal]);
  assert.equal((await sql.q('SELECT _id FROM team WHERE id_match = ?', [jalan])).length, 0);
  assert.equal((await sql.q('SELECT _id FROM draft_action WHERE id_match = ?', [jalan])).length, 0);
  await galat(draft.batalkanMatch(jalan), 404);

  // Match Selesai juga tidak bisa dibatalkan lewat batalkanMatch
  const selesai = (await draft.buatMatch(dasar(s, { tanggal_match: '2026-01-01' }))).match._id;
  const hero = ['H001', 'H002', 'H003', 'H004', 'H005', 'H006'];
  for (let i = 0; i < 6; i++) await draft.lakukanAksi(selesai, { turn: i + 1, id_hero: hero[i] });
  await draft.tutupMatch(selesai, 'BLUE');
  await galat(draft.batalkanMatch(selesai), 409, /berlangsung/i);
});

test('hapusRiwayat: menghapus match selesai beserta tim, draft_action, statistik, dan seri BO bila diminta', async () => {
  const s = await siapkan();
  const idM = (await draft.buatMatch(dasar(s, { tanggal_match: '2026-01-01' }))).match._id;
  const hero = ['H001', 'H002', 'H003', 'H004', 'H005', 'H006'];
  for (let i = 0; i < 6; i++) {
    const body = { turn: i + 1, id_hero: hero[i] };
    if (i === 2) { body.id_player = 'P0001'; body.lane = 'EXP Lane'; } // pick pertama BLUE
    await draft.lakukanAksi(idM, body);
  }
  await draft.tutupMatch(idM, 'BLUE');
  let stats = await sql.q('SELECT * FROM player_hero_stat');
  assert.equal(stats[0].total_match_hero, 1);
  assert.equal(stats[0].total_menang, 1);

  assert.deepEqual(await draft.hapusRiwayat(idM), { dihapus: 1 });
  assert.equal((await sql.q('SELECT * FROM `match`')).length, 0);
  assert.equal((await sql.q('SELECT * FROM team')).length, 0);
  assert.equal((await sql.q('SELECT * FROM draft_action')).length, 0);
  stats = await sql.q('SELECT * FROM player_hero_stat');
  assert.equal(stats[0].total_match_hero, 0);
  assert.equal(stats[0].total_menang, 0);
  await galat(draft.hapusRiwayat(idM), 404);

  // Seri BO: hapus dengan seri=true menghapus semua game dalam seri
  const g1 = (await draft.buatMatch(dasar(s, { bo: 3 }))).match._id;
  for (let i = 0; i < 6; i++) await draft.lakukanAksi(g1, { turn: i + 1, id_hero: hero[i] });
  await draft.tutupMatch(g1, 'BLUE');
  await draft.buatGameBerikutnya(g1, { tukar: true });
  assert.equal((await sql.q('SELECT * FROM `match`')).length, 2);

  assert.deepEqual(await draft.hapusRiwayat(g1, { seri: true }), { dihapus: 2 });
  assert.equal((await sql.q('SELECT * FROM `match`')).length, 0);
  assert.equal((await sql.q('SELECT * FROM team')).length, 0);
  assert.equal((await sql.q('SELECT * FROM draft_action')).length, 0);
});

// ---------------- Langkah draft ----------------
test('lakukanAksi: durasi opsional dicatat, pick cukup hero, detail menyusul', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s))).match._id;
  await langkah(id, 1, 'H001'); await langkah(id, 2, 'H002');
  const st = await langkah(id, 3, 'H003');
  const pick = st.aksi[2];
  assert.deepEqual([pick.status, pick.durasi_detik, pick.id_player, pick.lane], ['Selesai', 4, undefined, undefined]);
  assert.equal(st.pick_belum_lengkap, 1);
  assert.deepEqual(st.terpakai, ['H001', 'H002', 'H003']);
  assert.equal((await draft.lakukanAksi(id, { turn: 4, timeout: true, durasi_detik: 30 })).aksi[3].status, 'Timeout');
});

test('lakukanAksi: tanpa durasi, pick boleh langsung lengkap saat draft', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s, { tanggal_match: '2026-11-20' }))).match._id;
  await draft.lakukanAksi(id, { turn: 1, id_hero: 'H001' });
  await draft.lakukanAksi(id, { turn: 2, id_hero: 'H002' });
  const st = await draft.lakukanAksi(id, { turn: 3, id_hero: 'H003', id_player: 'P0001', lane: 'Jungle', id_spell: 'SP01', id_emblem: 'EM01' });
  assert.equal('durasi_detik' in st.aksi[0], false);
  assert.deepEqual(['id_player', 'lane', 'id_spell', 'id_emblem'].map((k) => st.aksi[2][k]), ['P0001', 'Jungle', 'SP01', 'EM01']);
  assert.equal(st.pick_belum_lengkap, 0);
});

test('lakukanAksi: giliran harus sesuai, hero valid, hero ganda ditolak unique index', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s))).match._id;
  await galat(langkah(id, 2, 'H001'), 409, /Giliran sudah berubah/);
  await galat(langkah(id, 1, ''), 400, /Pilih hero/);
  await galat(langkah(id, 1, 'H999'), 400, /Hero/);
  await langkah(id, 1, 'H001');
  await assert.rejects(langkah(id, 2, 'H001'), (e) => e.code === 'ER_DUP_ENTRY');
});

test('detail pick: pemain harus dari roster timnya, tidak ganda, lane tidak ganda per sisi', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s))).match._id;
  await langkah(id, 1, 'H001'); await langkah(id, 2, 'H002');
  await galat(langkah(id, 3, 'H003', { id_player: 'P0004' }), 409, /bukan anggota roster ONIC/);
  await galat(langkah(id, 3, 'H003', { id_player: 'P9999' }), 400, /Pemain/);
  await galat(langkah(id, 3, 'H003', { lane: 'Top' }), 400, /Lane/);
  await galat(langkah(id, 3, 'H003', { id_spell: 'SP99' }), 422, /spell/);
  await langkah(id, 3, 'H003', { id_player: 'P0001', lane: 'Jungle' });
  await langkah(id, 4, 'H004', { id_player: 'P0004', lane: 'Jungle' }); // lane yang sama di sisi lain: boleh
  await galat(langkah(id, 5, 'H005', { id_player: 'P0001' }), 409, /sudah memilih hero/);
  await galat(langkah(id, 5, 'H005', { lane: 'Jungle' }), 409, /sudah dipakai tim BLUE/);
});

test('batalkanAksiTerakhir: menghapus langkah terakhir saja', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s))).match._id;
  await galat(draft.batalkanAksiTerakhir(id), 409, /Belum ada langkah/);
  await langkah(id, 1, 'H001'); await langkah(id, 2, 'H002');
  const st = await draft.batalkanAksiTerakhir(id);
  assert.deepEqual(st.aksi.map((a) => a.turn_number), [1]);
  assert.equal(st.langkah_berikut.turn, 2);
});

// ---------------- ubahAksi (lengkapi pick dan koreksi) ----------------
test('ubahAksi: melengkapi pick setelah draft, kosongkan isian dengan nilai kosong', async () => {
  const s = await siapkan();
  const id = await drafCepat(s);
  assert.equal((await draft.getState(id)).pick_belum_lengkap, 4);
  let st = await draft.ubahAksi(id, 3, { id_player: 'P0001', lane: 'Jungle', id_spell: 'SP01', id_emblem: 'EM01' });
  assert.deepEqual([st.aksi[2].pemain, st.aksi[2].lane, st.aksi[2].id_spell], ['Kairi', 'Jungle', 'SP01']);
  assert.equal(st.pick_belum_lengkap, 3);
  st = await draft.ubahAksi(id, 3, { id_spell: null });
  assert.deepEqual([st.aksi[2].id_spell, st.aksi[2].id_emblem, st.aksi[2].lane], [undefined, 'EM01', 'Jungle']);
  await galat(draft.ubahAksi(id, 5, { id_player: 'P0001' }), 409, /sudah memilih hero/);
  await galat(draft.ubahAksi(id, 5, { lane: 'Jungle' }), 409, /sudah dipakai/);
  await galat(draft.ubahAksi(id, 5, { id_player: 'P0004' }), 409, /bukan anggota roster/);
  assert.equal((await draft.ubahAksi(id, 5, { id_player: 'P0002', lane: 'Roam' })).aksi[4].pemain, 'Rexy');
  await galat(draft.ubahAksi(id, 99, { lane: 'Roam' }), 404, /Langkah/);
  // memindahkan pemain yang sama dari langkahnya sendiri tidak dianggap ganda
  assert.equal((await draft.ubahAksi(id, 3, { id_player: 'P0001', lane: 'Mid Lane' })).aksi[2].lane, 'Mid Lane');
});

test('ubahAksi: mengganti hero, hero ganda ditolak, ban tidak punya detail', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s, { tanggal_match: '2026-11-20' }))).match._id;
  await langkah(id, 1, 'H001'); await langkah(id, 2, 'H002');
  await langkah(id, 3, 'H003', { id_player: 'P0001', lane: 'Jungle' });
  const st = await draft.ubahAksi(id, 3, { id_hero: 'H009' });
  assert.deepEqual([st.aksi[2].hero, st.aksi[2].pemain], ['Hero9', 'Kairi']);
  await assert.rejects(draft.ubahAksi(id, 3, { id_hero: 'H001' }), (e) => e.code === 'ER_DUP_ENTRY');
  await galat(draft.ubahAksi(id, 3, { id_hero: '' }), 400, /tidak boleh dikosongkan/);
  await galat(draft.ubahAksi(id, 3, { id_hero: 'H999' }), 400, /Hero/);
  assert.equal((await draft.ubahAksi(id, 1, { id_hero: 'H010', lane: 'Roam' })).aksi[0].hero, 'Hero10'); // detail diabaikan untuk BAN
  const da0 = await sql.satu(sql, 'SELECT * FROM draft_action WHERE id_match = ? AND turn_number = 1', [id]);
  assert.equal('lane' in da0, false);
});

test('ubahAksi: langkah Timeout diisi hero menjadi Selesai; detail tanpa hero ditolak', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s))).match._id;
  await langkah(id, 1, 'H001'); await langkah(id, 2, 'H002');
  await draft.lakukanAksi(id, { turn: 3, timeout: true, durasi_detik: 30 });
  await galat(draft.ubahAksi(id, 3, { lane: 'Jungle' }), 409, /Isi hero dulu/);
  const st = await draft.ubahAksi(id, 3, { id_hero: 'H003', id_player: 'P0001' });
  assert.deepEqual([st.aksi[2].status, st.aksi[2].hero, st.aksi[2].pemain], ['Selesai', 'Hero3', 'Kairi']);
});

// ---------------- tutupMatch dan statistik ----------------
test('tutupMatch: durasi dijumlahkan bila ada; draft belum selesai ditolak; pemenang divalidasi', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s))).match._id;
  await langkah(id, 1, 'H001');
  await galat(draft.tutupMatch(id, null), 409, /belum selesai/);
  for (let i = 2; i <= 6; i++) await langkah(id, i, 'H00' + i);
  await galat(draft.tutupMatch(id, 'GREEN'), 400, /BLUE atau RED/);
  const st = await draft.tutupMatch(id, 'BLUE');
  assert.deepEqual([st.match.status, st.match.durasi_draft_detik, st.match.pemenang], ['Selesai', 24, 'BLUE']);
  await galat(draft.tutupMatch(id, 'BLUE'), 409, /sudah ditutup/);
  await galat(langkah(id, 7, 'H007'), 409, /sudah ditutup/);
  await galat(draft.batalkanAksiTerakhir(id), 409);
});

test('tutupMatch: tanpa durasi langkah, durasi_draft_detik tidak diisi', async () => {
  const s = await siapkan();
  const id = (await draft.buatMatch(dasar(s, { tanggal_match: '2026-11-20' }))).match._id;
  for (let i = 1; i <= 6; i++) await draft.lakukanAksi(id, { turn: i, id_hero: 'H00' + i });
  const st = await draft.tutupMatch(id, null);
  assert.equal(st.match.status, 'Selesai');
  assert.equal('durasi_draft_detik' in st.match, false);
  assert.equal('pemenang' in st.match, false);
});

test('statistik pemain-hero: hanya pick berpemain, disesuaikan saat pick dilengkapi setelah match ditutup', async () => {
  const s = await siapkan();
  const id = await drafCepat(s);
  await draft.ubahAksi(id, 3, { id_player: 'P0001', lane: 'Jungle' });  // Blue: H003
  await draft.ubahAksi(id, 4, { id_player: 'P0004', lane: 'Roam' });    // Red: H004
  await draft.tutupMatch(id, 'BLUE');
  const stat = async (h, p) => {
    const x = await sql.satu(sql, 'SELECT * FROM player_hero_stat WHERE id_hero = ? AND id_player = ?', [h, p]);
    return x && [x.total_match_hero, x.total_menang, x.mmr_hero];
  };
  assert.deepEqual(await stat('H003', 'P0001'), [1, 1, 1000]);
  assert.deepEqual(await stat('H004', 'P0004'), [1, 0, 1000]);
  assert.equal((await sql.q('SELECT * FROM player_hero_stat')).length, 2); // pick tanpa pemain tidak dihitung

  await draft.ubahAksi(id, 5, { id_player: 'P0002', lane: 'Gold Lane' }); // dilengkapi setelah ditutup
  assert.deepEqual(await stat('H005', 'P0002'), [1, 1, 1000]);
  await draft.ubahAksi(id, 3, { id_player: 'P0003' });                    // pemain diganti
  assert.deepEqual(await stat('H003', 'P0001'), [0, 0, 1000]);
  assert.deepEqual(await stat('H003', 'P0003'), [1, 1, 1000]);
  await draft.ubahAksi(id, 5, { id_player: '' });                         // pemain dikosongkan
  assert.deepEqual(await stat('H005', 'P0002'), [0, 0, 1000]);
  await draft.ubahAksi(id, 6, { id_player: 'P0005' });                    // pemain Red kalah
  assert.deepEqual(await stat('H006', 'P0005'), [1, 0, 1000]);

  await galat(draft.ubahAksi(id, 3, { id_hero: 'H010' }), 409, /sudah ditutup/);
  assert.equal((await draft.ubahAksi(id, 3, { id_hero: 'H003', lane: 'EXP Lane' })).aksi[2].lane, 'EXP Lane'); // detail tetap bisa
});

test('match ditutup tanpa pemenang: tidak ada statistik, melengkapi pick tidak mengubahnya', async () => {
  const s = await siapkan();
  const id = await drafCepat(s);
  await draft.ubahAksi(id, 3, { id_player: 'P0001' });
  await draft.tutupMatch(id, null);
  await draft.ubahAksi(id, 4, { id_player: 'P0004' });
  assert.equal((await sql.q('SELECT * FROM player_hero_stat')).length, 0);
});

// ---------------- Seri BO (BO1, BO3, BO5, BO7; kecuali Ranked) ----------------
test('seri BO: Ranked menolak BO > 1; non-Ranked mendukung BO3/BO5/BO7 dan berhenti saat menang mayoritas', async () => {
  const s = await siapkan();
  await sisipFormat('F03', { nama: 'Ranked Mythic', kategori: 'Ranked', durasi: 30, aktif: true, urutan });

  await galat(draft.buatMatch(dasar(s, { id_format: 'F03', bo: 3 })), 400, /Ranked hanya 1 game/);
  await galat(draft.buatMatch(dasar(s, { bo: 2 })), 400, /BO harus 1, 3, 5, atau 7/);

  // Ranked dengan BO1 (atau tanpa BO) tetap lolos tanpa id_seri
  const ranked = await draft.buatMatch(dasar(s, { id_format: 'F03', bo: 1 }));
  assert.equal(ranked.match.id_seri, undefined);
  assert.equal(ranked.match.bo, undefined);

  // BO3 tanpa turnamen (mis. Sparing SMA 1 Vs SMA 2): Game 1
  const g1 = await draft.buatMatch(dasar(s, { bo: 3, nama_match: 'Sparing SMA 1 Vs SMA 2' }));
  assert.equal(g1.match.id_seri, 'SR001');
  assert.equal(g1.match.bo, 3);
  assert.equal(g1.match.game_ke, 1);
  assert.equal(g1.match.nama_match, 'Sparing SMA 1 Vs SMA 2');
  assert.equal(g1.seri.butuh_menang, 2);

  // Belum selesai -> tidak bisa buat game berikutnya
  await galat(draft.buatGameBerikutnya(g1.match._id), 409, /Selesaikan game/);

  // Selesaikan Game 1 -> ONIC (BLUE) menang (skor ONIC 1 - 0 RRQ)
  for (let i = 1; i <= 6; i++) await langkah(g1.match._id, i, 'H00' + i);
  const g1Done = await draft.tutupMatch(g1.match._id, 'BLUE');
  assert.equal(g1Done.seri.bisa_lanjut, true);
  assert.equal(g1Done.seri.tim[0].skor, 1);
  assert.equal(g1Done.seri.tim[1].skor, 0);

  // Game 2: sisi ditukar secara default (RRQ = BLUE, ONIC = RED) dan nama_match ikut terbawa
  const g2 = await draft.buatGameBerikutnya(g1.match._id);
  assert.equal(g2.match.id_seri, 'SR001');
  assert.equal(g2.match.game_ke, 2);
  assert.equal(g2.match.nama_match, 'Sparing SMA 1 Vs SMA 2');
  assert.equal(g2.teams.BLUE.nama_tim, 'RRQ');
  assert.equal(g2.teams.RED.nama_tim, 'ONIC');

  // Selesaikan Game 2 -> ONIC (sekarang RED) menang lagi -> 2-0, seri BO3 selesai!
  for (let i = 1; i <= 6; i++) await langkah(g2.match._id, i, 'H00' + i);
  const g2Done = await draft.tutupMatch(g2.match._id, 'RED');
  assert.equal(g2Done.seri.selesai, true);
  assert.equal(g2Done.seri.bisa_lanjut, false);
  assert.equal(g2Done.seri.pemenang_seri.nama_tim, 'ONIC');
  assert.deepEqual(g2Done.seri.tim.map((t) => [t.nama_tim, t.skor]), [['ONIC', 2], ['RRQ', 0]]);

  // Tidak bisa buat Game 3 karena ONIC sudah menang 2-0 di BO3
  await galat(draft.buatGameBerikutnya(g2.match._id), 409, /sudah selesai dimenangkan oleh ONIC/);
});
