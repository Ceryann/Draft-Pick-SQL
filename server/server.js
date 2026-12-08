'use strict';
const path = require('path');
const express = require('express');
const { loadEnv } = require('./loadEnv');
const envInfo = loadEnv(); // harus dipanggil sebelum membaca process.env
// Cookie tidak dibedakan per port; nama lain supaya login di sini tidak menimpa sesi versi MongoDB.
if (require.main === module && !process.env.COOKIE_NAME) process.env.COOKIE_NAME = 'sid_sql';
const sql = require('./sql');
const svc = require('./draftService');
const timSvc = require('./timService');
const authSvc = require('./authService');
const akses = require('./akses');

const { satu, ada, sisip, ubahBaris, ulang, indexBentrok, nama } = sql;
const { AppError } = svc;
const DB_NAME = process.env.DB_NAME || 'draft_pick_sql';
const PORT = parseInt(process.env.PORT, 10) || 3001;
const SECURE = process.env.COOKIE_SECURE === 'true'; // true bila diakses lewat HTTPS

// Modul milik AI-C. Server tetap bisa dijalankan sebelum filenya ada.
function opsional(modul) {
  try { return require(modul); } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND' && String(e.message).includes("'" + modul + "'")) return null;
    throw e;
  }
}

const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const angka = (v, def, min, max) => Math.min(max, Math.max(min, parseInt(v, 10) || def));
const tanggal = (s, akhir) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null;
  const d = new Date(s + (akhir ? 'T23:59:59.999+07:00' : 'T00:00:00+07:00'));
  return Number.isNaN(d.getTime()) ? null : d;
};
// Urutan biner seperti sort() MongoDB (huruf besar lebih dulu).
const banding = (a, b) => (String(a ?? '') < String(b ?? '') ? -1 : String(a ?? '') > String(b ?? '') ? 1 : 0);

// Konfigurasi CRUD data master (F1, F2)
const MASTER = {
  hero: { prefix: 'H', lebar: 3, field: ['nama_hero', 'harga_bp', 'aktif'], anak: [['draft_action', 'id_hero'], ['player_hero_stat', 'id_hero']] },
  role: { prefix: 'R', lebar: 2, field: ['nama_role'], anak: [['hero_role', 'id_role']] },
  server: { prefix: 'S', lebar: 2, field: ['nama_server'], anak: [['player', 'id_server']] },
  hero_skin: { prefix: 'SK', lebar: 4, field: ['id_hero', 'nama_skin', 'tier', 'harga_diamond'], anak: [['punya_skin', 'id_skin'], ['draft_action', 'id_skin']] },
  spell: { prefix: 'SP', lebar: 2, field: ['nama_spell', 'cooldown_detik', 'level_unlock', 'deskripsi'], anak: [['draft_action', 'id_spell']] },
  emblem: { prefix: 'E', lebar: 2, field: ['nama_emblem'], anak: [['draft_action', 'id_emblem']] },
  draft_format: { prefix: 'F', lebar: 2, field: ['aktif'], anak: [['match', 'id_format']] },
};
const ANGKA = ['harga_bp', 'harga_diamond', 'cooldown_detik', 'level_unlock'];

function ambilField(cfg, body) {
  const out = {};
  cfg.field.forEach((f) => {
    if (body[f] === undefined) return;
    if (ANGKA.includes(f)) {
      if (body[f] === '' || body[f] === null) return; // kosong = tidak diisi (harga bersifat opsional)
      out[f] = Number(body[f]);
    } else if (f === 'aktif') out[f] = body[f] === true || body[f] === 'true';
    else out[f] = typeof body[f] === 'string' ? body[f].trim() : body[f];
  });
  return out;
}

// Pesan ramah per nama unique index
const PESAN_UNIK = {
  uq_match_hero: 'Hero ini sudah dipakai (ban atau pick) di match ini. Ditolak oleh unique index uq_match_hero.',
  uq_match_turn: 'Nomor giliran ini sudah terisi. Ditolak oleh unique index uq_match_turn.',
  uq_match_sisi: 'Match ini sudah punya tim untuk sisi tersebut. Ditolak oleh unique index uq_match_sisi.',
  uq_tim_nama: 'Nama tim sudah ada. Ditolak oleh unique index uq_tim_nama.',
  uq_turnamen_nama: 'Nama turnamen sudah ada. Ditolak oleh unique index uq_turnamen_nama.',
  uq_player_tim_nickname: 'Nickname sudah ada di tim ini. Ditolak oleh unique index uq_player_tim_nickname.',
  uq_hero_nama: 'Nama hero sudah ada.',
  uq_role_nama: 'Nama role sudah ada.',
  uq_server_nama: 'Nama server sudah ada.',
  uq_spell_nama: 'Nama battle spell sudah ada.',
  uq_emblem_nama: 'Nama emblem sudah ada.',
};
// Pelanggaran CHECK, FOREIGN KEY, NOT NULL, ENUM, atau panjang/jenis nilai (padanan validator MongoDB).
const GALAT_ATURAN = new Set([
  'ER_CHECK_CONSTRAINT_VIOLATED', 'ER_CONSTRAINT_FAILED', 'ER_NO_REFERENCED_ROW', 'ER_NO_REFERENCED_ROW_2',
  'ER_ROW_IS_REFERENCED', 'ER_ROW_IS_REFERENCED_2', 'ER_BAD_NULL_ERROR', 'ER_NO_DEFAULT_FOR_FIELD', 'ER_DATA_TOO_LONG',
  'WARN_DATA_TRUNCATED', 'ER_TRUNCATED_WRONG_VALUE', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD', 'ER_WARN_DATA_OUT_OF_RANGE',
  'ER_SIGNAL_EXCEPTION',
]);

function petakanGalat(err) {
  if (err.code === 'ER_DUP_ENTRY') {
    const idx = indexBentrok(err);
    return { status: 409, galat: PESAN_UNIK[idx] || 'Data ganda ditolak oleh unique index' + (idx ? ' ' + idx : '') + '.' };
  }
  if (GALAT_ATURAN.has(err.code) || err.errno === 3819) {
    return { status: 422, galat: 'Ditolak oleh aturan database MySQL: data tidak memenuhi aturan tabel.' };
  }
  if (err.status) return { status: err.status, galat: err.message };
  return { status: 500, galat: 'Terjadi galat pada server.' };
}

// emblem.atribut disusun ulang dari tabel anak emblem_atribut (tanpa atribut = field tidak dikirim)
async function lengkapiEmblem(daftar, db) {
  if (!daftar.length) return daftar;
  const baris = await db.q('SELECT * FROM emblem_atribut WHERE id_emblem IN (?)', [daftar.map((e) => e._id)]);
  const posisi = (x) => x.urut ?? x.urutan ?? x._id ?? 0;
  return daftar.map((e) => {
    const atribut = baris.filter((a) => a.id_emblem === e._id)
      .sort((a, b) => (posisi(a) > posisi(b) ? 1 : posisi(a) < posisi(b) ? -1 : 0))
      .map((a) => (a.persen === undefined ? { nama: a.nama, nilai: a.nilai } : { nama: a.nama, nilai: a.nilai, persen: Boolean(a.persen) }));
    return atribut.length ? Object.assign({}, e, { atribut }) : e;
  });
}

function buatApp(db = sql, { secure = SECURE, trustProxy = process.env.TRUST_PROXY === 'true' } = {}) {
  const analisis = opsional('./analisisService');
  const statistik = opsional('./statistik');
  svc.init(db);
  timSvc.init(db);
  if (analisis && analisis.init) analisis.init(db);
  authSvc.init(db);
  akses.init(db);

  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', 1); // di belakang proxy HTTPS: req.ip dan cookie Secure
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // ---------------- Autentikasi (tahap 5) ----------------
  // Urutan penting: rute publik (setup, login, logout) didaftarkan SEBELUM wajibMasuk; semua rute /api setelahnya
  // hanya bisa diakses setelah login. Halaman statis (layar login) tetap terbuka.
  const wajibAdmin = authSvc.wajibAdmin;
  const wajibAnalis = authSvc.wajibAnalis;
  app.use('/api', authSvc.periksaAsal);
  app.get('/api/auth/status', h(async (req, res) => res.json(await authSvc.status())));
  app.post('/api/auth/setup', h(async (req, res) => {
    const r = await authSvc.setupAdmin(req.body);
    const sesi = await authSvc.login({ username: r.pengguna.username, sandi: req.body.sandi }, req.ip);
    res.setHeader('Set-Cookie', authSvc.cookieMasuk(sesi.token, sesi.maxAgeMs, secure));
    res.status(201).json({ pengguna: sesi.pengguna, diserahkan: r.diserahkan });
  }));
  app.post('/api/auth/register', h(async (req, res) => {
    const p = await authSvc.daftarAkun(req.body);
    const sesi = await authSvc.login({ username: p.username, sandi: req.body.sandi }, req.ip);
    res.setHeader('Set-Cookie', authSvc.cookieMasuk(sesi.token, sesi.maxAgeMs, secure));
    res.status(201).json({ pengguna: sesi.pengguna });
  }));
  app.post('/api/auth/login', h(async (req, res) => {
    const sesi = await authSvc.login(req.body, req.ip);
    res.setHeader('Set-Cookie', authSvc.cookieMasuk(sesi.token, sesi.maxAgeMs, secure));
    res.json({ pengguna: sesi.pengguna });
  }));
  app.post('/api/auth/logout', h(async (req, res) => {
    await authSvc.logout(authSvc.tokenDari(req));
    res.setHeader('Set-Cookie', authSvc.cookieHapus(secure));
    res.json({ keluar: true });
  }));

  app.use('/api', authSvc.wajibMasuk({ secure }));
  app.get('/api/auth/saya', (req, res) => res.json({ pengguna: req.pelaku }));
  app.post('/api/auth/sandi', h(async (req, res) => res.json(await authSvc.gantiSandi(req.pelaku, req.idSesi, req.body))));
  app.get('/api/pengguna', wajibAdmin, h(async (req, res) => res.json(await authSvc.daftarPengguna())));
  app.post('/api/pengguna', wajibAdmin, h(async (req, res) => res.status(201).json(await authSvc.buatPengguna(req.body))));
  app.put('/api/pengguna/:id', wajibAdmin, h(async (req, res) => res.json(await authSvc.ubahPengguna(req.pelaku, req.params.id, req.body))));
  app.delete('/api/pengguna/:id', wajibAdmin, h(async (req, res) => res.json(await authSvc.hapusPengguna(req.pelaku, req.params.id))));

  // Pemeriksaan kepemilikan per rute: analis hanya boleh menyentuh data miliknya (lihat akses.js).
  const cek = (fn) => h(async (req, res, next) => { await fn(req.pelaku, req.params.id); next(); });
  const cekTim = cek(akses.pastikanTim), cekTurnamen = cek(akses.pastikanTurnamen);
  const cekMatch = cek(akses.pastikanMatch), cekPemain = cek(akses.pastikanPemain);

  // ---------------- Data referensi ----------------
  const semuaUrut = (tabel) => db.q('SELECT * FROM ' + nama(tabel) + ' ORDER BY _id');
  app.get('/api/formats', h(async (req, res) => {
    const daftar = await db.q('SELECT * FROM draft_format' + (req.query.semua ? '' : ' WHERE aktif = TRUE') + ' ORDER BY _id');
    res.json(await svc.lengkapiFormat(daftar, db));
  }));
  app.get('/api/roles', h(async (req, res) => res.json(await semuaUrut('role'))));
  app.get('/api/servers', h(async (req, res) => res.json(await semuaUrut('server'))));
  app.get('/api/spells', h(async (req, res) => res.json(await semuaUrut('spell'))));
  app.get('/api/emblems', h(async (req, res) => res.json(await lengkapiEmblem(await semuaUrut('emblem'), db))));
  app.get('/api/lanes', (req, res) => res.json(svc.LANES));

  // F8: cari dan filter hero berdasarkan nama dan role
  app.get('/api/heroes', h(async (req, res) => {
    const syarat = [], params = [];
    if (!req.query.semua) syarat.push('aktif = TRUE');
    if (req.query.q) { syarat.push('LOCATE(LOWER(?), LOWER(nama_hero)) > 0'); params.push(String(req.query.q)); }
    if (req.query.role) { syarat.push('_id IN (SELECT id_hero FROM hero_role WHERE id_role = ?)'); params.push(String(req.query.role)); }
    const hero = await db.q('SELECT _id, nama_hero, harga_bp, aktif FROM hero' + (syarat.length ? ' WHERE ' + syarat.join(' AND ') : ''), params);
    const peran = hero.length
      ? await db.q('SELECT hr.id_hero, hr.id_role, hr.jenis_role, r.nama_role FROM hero_role hr LEFT JOIN role r ON r._id = hr.id_role WHERE hr.id_hero IN (?) ORDER BY hr._id', [hero.map((x) => x._id)])
      : [];
    const per = new Map();
    for (const { id_hero, ...r } of peran) {
      if (!per.has(id_hero)) per.set(id_hero, []);
      per.get(id_hero).push(r);
    }
    res.json(hero.sort((a, b) => banding(a.nama_hero, b.nama_hero)).map((x) => Object.assign({}, x, {
      roles: (per.get(x._id) || []).sort((a, b) => (a.jenis_role === 'Utama' ? -1 : 1) - (b.jenis_role === 'Utama' ? -1 : 1)),
    })));
  }));

  // ---------------- Admin: CRUD data master ----------------
  app.get('/api/master/hero_skin', h(async (req, res) => {
    const idHero = req.query.id_hero ? String(req.query.id_hero) : null;
    const skin = await db.q('SELECT s.*, h.nama_hero FROM hero_skin s LEFT JOIN hero h ON h._id = s.id_hero' + (idHero ? ' WHERE s.id_hero = ?' : ''), idHero ? [idHero] : []);
    res.json(skin.sort((a, b) => banding(a.nama_hero, b.nama_hero) || banding(a.nama_skin, b.nama_skin)));
  }));

  // hasOwn: nama tabel dari URL hanya diterima bila terdaftar di MASTER
  const konfigurasi = (tabel) => {
    if (!Object.prototype.hasOwnProperty.call(MASTER, tabel)) throw new AppError(404, 'Koleksi tidak dikenal.');
    return MASTER[tabel];
  };
  const ANAK_RAKIT = { draft_format: (d) => svc.lengkapiFormat(d, db), emblem: (d) => lengkapiEmblem(d, db) };
  const TABEL_ANAK = { draft_format: ['draft_format_langkah', 'id_format'], emblem: ['emblem_atribut', 'id_emblem'] };
  async function ambilMaster(tabel, id) {
    const r = await satu(db, 'SELECT * FROM ' + nama(tabel) + ' WHERE _id = ?', [id]);
    if (!r || !ANAK_RAKIT[tabel]) return r;
    return (await ANAK_RAKIT[tabel]([r]))[0];
  }

  app.post('/api/master/:koleksi', wajibAdmin, h(async (req, res) => {
    const tabel = req.params.koleksi, cfg = konfigurasi(tabel);
    const isiBaris = ambilField(cfg, req.body);
    if (tabel === 'hero' && isiBaris.aktif === undefined) isiBaris.aktif = true;
    const doc = await svc.denganId(tabel, cfg.prefix, cfg.lebar, async (id, t) => {
      const d = Object.assign({ _id: id }, isiBaris);
      await sisip(t, tabel, d);
      return d;
    });
    if (tabel === 'hero' && req.body.utama) await setRoleHero(doc._id, req.body.utama, req.body.sekunder);
    res.status(201).json(doc);
  }));

  app.put('/api/master/:koleksi/:id', wajibAdmin, h(async (req, res) => {
    const tabel = req.params.koleksi, cfg = konfigurasi(tabel), id = req.params.id;
    await ubahBaris(db, tabel, id, ambilField(cfg, req.body));
    const r = await ambilMaster(tabel, id);
    if (!r) throw new AppError(404, 'Data tidak ditemukan.');
    if (tabel === 'hero' && req.body.utama) await setRoleHero(r._id, req.body.utama, req.body.sekunder);
    res.json(r);
  }));

  app.delete('/api/master/:koleksi/:id', wajibAdmin, h(async (req, res) => {
    const tabel = req.params.koleksi, id = req.params.id, cfg = konfigurasi(tabel);
    const nonaktifkanHero = async (pesan) => {
      await ubahBaris(db, 'hero', id, { aktif: false });
      res.json({ dinonaktifkan: true, pesan });
    };
    // Diperiksa dulu agar pesannya ramah; FOREIGN KEY tetap menjadi penjaga terakhir.
    for (const [anak, kolom] of cfg.anak) {
      if (await ada(db, 'SELECT 1 AS x FROM ' + nama(anak) + ' WHERE ' + nama(kolom) + ' = ? LIMIT 1', [id])) {
        if (tabel === 'hero') return nonaktifkanHero('Hero sudah dipakai di draft atau statistik, jadi dinonaktifkan (tidak dihapus).');
        throw new AppError(409, 'Tidak bisa dihapus: masih dipakai di koleksi ' + anak + '.');
      }
    }
    if (tabel === 'hero' && await ada(db, 'SELECT 1 AS x FROM punya_skin p JOIN hero_skin s ON s._id = p.id_skin WHERE s.id_hero = ? LIMIT 1', [id])) {
      return nonaktifkanHero('Skin hero ini dimiliki pemain, jadi hero dinonaktifkan (tidak dihapus).');
    }
    await db.tx(async (t) => {
      if (tabel === 'hero') {
        await t.exec('DELETE FROM hero_skin WHERE id_hero = ?', [id]);
        await t.exec('DELETE FROM hero_role WHERE id_hero = ?', [id]);
      }
      if (TABEL_ANAK[tabel]) await t.exec('DELETE FROM ' + nama(TABEL_ANAK[tabel][0]) + ' WHERE ' + nama(TABEL_ANAK[tabel][1]) + ' = ?', [id]);
      const r = await t.exec('DELETE FROM ' + nama(tabel) + ' WHERE _id = ?', [id]);
      if (!r.affectedRows) throw new AppError(404, 'Data tidak ditemukan.');
    });
    res.json({ dihapus: true });
  }));

  // F2: atur role Utama dan Sekunder hero
  async function setRoleHero(idHero, utama, sekunder) {
    const ids = [utama, sekunder].filter(Boolean).map(String);
    if (sekunder && sekunder === utama) throw new AppError(400, 'Role sekunder harus berbeda dari role utama.');
    const [jumlah] = await db.q('SELECT COUNT(*) AS n FROM role WHERE _id IN (?)', [ids]);
    if (Number(jumlah.n) !== ids.length) throw new AppError(400, 'Role tidak ditemukan.');
    await ulang(() => db.tx(async (t) => {
      const dasar = parseInt((await svc.idBerikut('hero_role', 'HR', 4, t)).slice(2), 10);
      await t.exec('DELETE FROM hero_role WHERE id_hero = ?', [idHero]);
      for (const [i, r] of ids.entries()) {
        await sisip(t, 'hero_role', { _id: 'HR' + String(dasar + i).padStart(4, '0'), id_hero: idHero, id_role: r, jenis_role: i === 0 ? 'Utama' : 'Sekunder' });
      }
    }));
  }
  app.put('/api/heroes/:id/roles', wajibAdmin, h(async (req, res) => {
    if (!req.body.utama) throw new AppError(400, 'Role utama wajib dipilih.');
    if (!await ada(db, 'SELECT 1 AS x FROM hero WHERE _id = ?', [req.params.id])) throw new AppError(404, 'Hero tidak ditemukan.');
    await setRoleHero(req.params.id, req.body.utama, req.body.sekunder);
    res.json({ ok: true });
  }));

  // Role admin hanya mengelola data master dan pengguna; simulasi & rekap pertandingan khusus analis.
  app.use(['/api/players', '/api/tim', '/api/turnamen', '/api/matches', '/api/stats', '/api/analisis'], wajibAnalis);

  // ---------------- Pemain ----------------
  // ?id_tim= untuk satu roster; pemain nonaktif hanya muncul dengan ?semua=1
  const PILIH_PEMAIN = 'SELECT p.*, s.nama_server, t.nama_tim FROM player p LEFT JOIN server s ON s._id = p.id_server LEFT JOIN tim_master t ON t._id = p.id_tim';
  app.get('/api/players', h(async (req, res) => {
    const syarat = [], params = [];
    if (req.query.id_tim) {
      const tim = String(req.query.id_tim);
      await akses.pastikanTim(req.pelaku, tim);
      syarat.push('p.id_tim = ?'); params.push(tim);
    } else {
      const milikku = await akses.idTimMilik(req.pelaku); // null untuk admin
      if (milikku) { syarat.push('p.id_tim IN (?)'); params.push(milikku); }
    }
    if (!req.query.semua) syarat.push('(p.aktif IS NULL OR p.aktif = TRUE)');
    const pemain = await db.q(PILIH_PEMAIN + (syarat.length ? ' WHERE ' + syarat.join(' AND ') : ''), params);
    res.json(pemain.sort((a, b) => banding(a.nickname, b.nickname)));
  }));

  // Ubah dan hapus pemain (roster)
  app.put('/api/players/:id', cekPemain, h(async (req, res) => res.json(await timSvc.ubahPemain(req.params.id, req.body))));
  app.delete('/api/players/:id', cekPemain, h(async (req, res) => res.json(await timSvc.hapusPemain(req.params.id))));

  // ---------------- Tim permanen dan roster ----------------
  // Admin melihat tim dan turnamen semua analis, jadi tiap baris diberi nama pemiliknya (analis tidak perlu: semuanya miliknya).
  const beriPemilik = async (req, daftar) => {
    if (!akses.admin(req.pelaku)) return daftar;
    const nama = new Map((await authSvc.daftarPengguna()).map((u) => [u._id, u.username]));
    return daftar.map((d) => Object.assign({}, d, { pemilik: nama.get(d.id_pemilik) }));
  };
  app.get('/api/tim', h(async (req, res) => res.json(await beriPemilik(req, await timSvc.daftarTim(akses.lingkup(req.pelaku))))));
  app.post('/api/tim', h(async (req, res) => res.status(201).json(await timSvc.buatTim(req.body, req.pelaku._id))));
  app.get('/api/tim/:id', cekTim, h(async (req, res) => res.json(await timSvc.ambilTim(req.params.id))));
  app.put('/api/tim/:id', cekTim, h(async (req, res) => res.json(await timSvc.ubahTim(req.params.id, req.body))));
  app.delete('/api/tim/:id', cekTim, h(async (req, res) => res.json(await timSvc.hapusTim(req.params.id))));
  app.post('/api/tim/:id/pemain', cekTim, h(async (req, res) => res.status(201).json(await timSvc.tambahPemain(req.params.id, req.body))));
  app.post('/api/tim/:id/pemain/tempel', cekTim, h(async (req, res) => res.json(await timSvc.tempelPemain(req.params.id, req.body.teks))));

  // ---------------- Turnamen ----------------
  app.get('/api/turnamen', h(async (req, res) => res.json(await beriPemilik(req, await timSvc.daftarTurnamen(akses.lingkup(req.pelaku))))));
  app.post('/api/turnamen', h(async (req, res) => res.status(201).json(await timSvc.buatTurnamen(req.body, req.pelaku._id))));
  app.put('/api/turnamen/:id', cekTurnamen, h(async (req, res) => res.json(await timSvc.ubahTurnamen(req.params.id, req.body))));
  app.delete('/api/turnamen/:id', cekTurnamen, h(async (req, res) => res.json(await timSvc.hapusTurnamen(req.params.id))));

  // F10: profil pemain
  app.get('/api/players/:id', cekPemain, h(async (req, res) => {
    const p = await satu(db, PILIH_PEMAIN + ' WHERE p._id = ?', [req.params.id]);
    if (!p) throw new AppError(404, 'Pemain tidak ditemukan.');
    const skin = await db.q('SELECT k._id AS id_skin, k.nama_skin, k.tier, h.nama_hero AS hero FROM punya_skin ps JOIN hero_skin k ON k._id = ps.id_skin LEFT JOIN hero h ON h._id = k.id_hero WHERE ps.id_player = ?', [p._id]);
    const stat = await db.q('SELECT st.*, h.nama_hero AS hero FROM player_hero_stat st LEFT JOIN hero h ON h._id = st.id_hero WHERE st.id_player = ? ORDER BY st.mmr_hero DESC', [p._id]);
    res.json({
      player: p,
      skin: skin.sort((a, b) => banding(a.hero, b.hero)),
      // total 0 bisa terjadi setelah riwayat match dihapus: win_rate tidak dikirim
      stat: stat.map((x) => (x.total_match_hero > 0 ? Object.assign({}, x, { win_rate: Math.round((x.total_menang / x.total_match_hero) * 1000) / 10 }) : x)),
    });
  }));

  // F13: skin yang dimiliki pemain untuk satu hero
  app.get('/api/players/:id/skins', cekPemain, h(async (req, res) => {
    const idHero = req.query.id_hero ? String(req.query.id_hero) : null;
    res.json(await db.q('SELECT k._id, k.nama_skin, k.tier FROM punya_skin ps JOIN hero_skin k ON k._id = ps.id_skin WHERE ps.id_player = ?' + (idHero ? ' AND k.id_hero = ?' : ''),
      idHero ? [req.params.id, idHero] : [req.params.id]));
  }));

  // Beri dan cabut skin milik pemain (punya_skin)
  app.post('/api/players/:id/skins', cekPemain, h(async (req, res) => res.status(201).json(await timSvc.tambahSkinPemain(req.params.id, req.body.id_skin))));
  app.delete('/api/players/:id/skins/:idSkin', cekPemain, h(async (req, res) => res.json(await timSvc.cabutSkinPemain(req.params.id, req.params.idSkin))));

  // ---------------- Match dan draft ----------------
  // analis: pemilik = dirinya; admin: pemilik mengikuti tim yang dipilih (lihat buatMatch)
  app.post('/api/matches', h(async (req, res) => res.status(201).json(await svc.buatMatch(req.body, akses.lingkup(req.pelaku)))));

  // F9: daftar match (filter tanggal, format, status, turnamen, tim; satu seri BO = satu baris)
  app.get('/api/matches', h(async (req, res) => {
    const syarat = [], params = [];
    const tambah = (klausa, nilai) => { syarat.push(klausa); params.push(nilai); };
    const milik = akses.filterPemilik(req.pelaku);
    if (milik.id_pemilik) tambah('m.id_pemilik = ?', milik.id_pemilik);
    const dari = tanggal(req.query.dari), sampai = tanggal(req.query.sampai, true);
    if (dari) tambah('m.tanggal_match >= ?', dari);
    if (sampai) tambah('m.tanggal_match <= ?', sampai);
    if (req.query.id_format) tambah('m.id_format = ?', String(req.query.id_format));
    if (['Terjadwal', 'Berlangsung', 'Selesai'].includes(req.query.status)) tambah('m.status = ?', req.query.status);
    if (req.query.id_turnamen) tambah('m.id_turnamen = ?', String(req.query.id_turnamen));
    if (req.query.id_tim) tambah('m._id IN (SELECT id_match FROM team WHERE id_tim_master = ?)', String(req.query.id_tim));
    const where = syarat.length ? ' WHERE ' + syarat.join(' AND ') : '';
    const limit = angka(req.query.limit, 10, 1, 50), halaman = angka(req.query.halaman, 1, 1, 100000);

    const [hitung] = await db.q('SELECT COUNT(DISTINCT COALESCE(m.id_seri, m._id)) AS n FROM `match` m' + where, params);
    const data = await db.q(
      'WITH f AS (SELECT m.*, '
      + 'ROW_NUMBER() OVER (PARTITION BY COALESCE(m.id_seri, m._id) ORDER BY m.game_ke, m.tanggal_match, m._id) AS rn, '
      + 'MAX(m.tanggal_match) OVER (PARTITION BY COALESCE(m.id_seri, m._id)) AS tgl_akhir, '
      + 'SUM(m.durasi_draft_detik) OVER (PARTITION BY COALESCE(m.id_seri, m._id)) AS durasi_total '
      + 'FROM `match` m' + where + ') '
      + 'SELECT f._id, f.id_format, f.tgl_akhir AS tanggal_match, f.status, f.pemenang, COALESCE(f.durasi_total, 0) AS durasi_draft_detik, '
      + 'f.nama_match, f.tahap, f.game_ke, f.id_seri, f.bo, f.id_turnamen, tr.nama_turnamen AS turnamen, df.nama_format AS format '
      + 'FROM f LEFT JOIN turnamen tr ON tr._id = f.id_turnamen LEFT JOIN draft_format df ON df._id = f.id_format '
      + 'WHERE f.rn = 1 ORDER BY f.tgl_akhir DESC, f._id DESC LIMIT ? OFFSET ?',
      params.concat(limit, (halaman - 1) * limit),
    );
    const tim = data.length ? await db.q('SELECT id_match, warna_aksi, nama_tim FROM team WHERE id_match IN (?) ORDER BY _id', [data.map((m) => m._id)]) : [];
    for (const m of data) {
      m.tim = tim.filter((t) => t.id_match === m._id).map((t) => ({ warna: t.warna_aksi, nama: t.nama_tim }));
      if (!m.id_seri) continue;
      const seri = await svc.infoSeri(m.id_seri);
      if (!seri) continue;
      m.seri = seri;
      const aktif = seri.games.find((g) => g.status === 'Berlangsung') || seri.games.find((g) => g.status === 'Terjadwal');
      m.status = aktif ? aktif.status : 'Selesai';
      if (aktif) m.id_lanjut = aktif._id;
    }
    res.json({ data, total: Number(hitung.n), halaman, limit });
  }));

  // Detail match: objek berbentuk v_match_lengkap dirakit dari beberapa query, + info seri BO bila ada
  async function matchLengkap(id) {
    const m = await satu(db, 'SELECT * FROM `match` WHERE _id = ?', [id]);
    if (!m) return null;
    const [format, tim, turnamen, langkah] = await Promise.all([
      satu(db, 'SELECT * FROM draft_format WHERE _id = ?', [m.id_format]),
      db.q('SELECT * FROM team WHERE id_match = ? ORDER BY _id', [m._id]),
      m.id_turnamen ? satu(db, 'SELECT * FROM turnamen WHERE _id = ?', [m.id_turnamen]) : null,
      db.q('SELECT a.*, h.nama_hero AS hero FROM draft_action a LEFT JOIN hero h ON h._id = a.id_hero WHERE a.id_match = ? ORDER BY a.turn_number', [m._id]),
    ]);
    const out = Object.assign({}, m, { tim, langkah });
    if (format) out.format = format;
    if (turnamen) out.turnamen = turnamen;
    return out;
  }
  app.get('/api/matches/:id', cekMatch, h(async (req, res) => {
    const m = await matchLengkap(req.params.id);
    if (!m) throw new AppError(404, 'Match tidak ditemukan.');
    const [board, seri] = await Promise.all([
      db.q('SELECT * FROM v_draft_board WHERE id_match = ? ORDER BY turn_number', [m._id]),
      m.id_seri ? svc.infoSeri(m.id_seri) : null,
    ]);
    res.json({ match: m, board, seri });
  }));

  app.get('/api/matches/:id/state', cekMatch, h(async (req, res) => res.json(await svc.getState(req.params.id))));
  app.post('/api/matches/:id/next', cekMatch, h(async (req, res) => res.status(201).json(await svc.buatGameBerikutnya(req.params.id, req.body))));
  app.post('/api/matches/:id/actions', cekMatch, h(async (req, res) => res.status(201).json(await svc.lakukanAksi(req.params.id, req.body))));
  app.put('/api/matches/:id/actions/:turn', cekMatch, h(async (req, res) => res.json(await svc.ubahAksi(req.params.id, req.params.turn, req.body))));
  app.post('/api/matches/:id/start', cekMatch, h(async (req, res) => res.json(await svc.mulaiMatch(req.params.id))));
  app.post('/api/matches/:id/cancel', cekMatch, h(async (req, res) => res.json(await svc.batalkanMatch(req.params.id))));
  app.delete('/api/matches/:id/riwayat', cekMatch, h(async (req, res) => res.json(await svc.hapusRiwayat(req.params.id, { seri: req.query.seri === '1' }))));
  app.delete('/api/matches/:id', cekMatch, h(async (req, res) => res.json(await svc.batalkanJadwal(req.params.id))));
  app.delete('/api/matches/:id/actions/last', cekMatch, h(async (req, res) => res.json(await svc.batalkanAksiTerakhir(req.params.id))));
  app.post('/api/matches/:id/finish', cekMatch, h(async (req, res) => res.json(await svc.tutupMatch(req.params.id, req.body.pemenang || null))));

  // ---------------- Statistik (AI-C: server/statistik.js) ----------------
  if (statistik) statistik.pasang(app, { db, h, angka, akses, wajibAnalis });
  else app.use('/api/stats', (req, res) => res.status(501).json({ galat: 'Modul statistik belum tersedia.' }));

  // ---------------- Analisis per tim, turnamen, dan pemain (AI-C: server/analisisService.js) ----------------
  const ruteAnalisis = (fungsi) => h(async (req, res) => {
    if (!analisis) throw new AppError(501, 'Modul analisis belum tersedia.');
    res.json(await analisis[fungsi](req.params.id));
  });
  app.get('/api/analisis/tim/:id', cekTim, ruteAnalisis('analisisTim'));
  app.get('/api/analisis/turnamen/:id', cekTurnamen, ruteAnalisis('analisisTurnamen'));
  app.get('/api/analisis/pemain/:id', cekPemain, ruteAnalisis('analisisPemain'));

  require('./rutaUx').pasang(app, { db, h, cekMatch, wajibAnalis });

  // ---------------- Galat ----------------
  app.use('/api', (req, res) => res.status(404).json({ galat: 'Endpoint tidak ditemukan.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const { status, galat } = petakanGalat(err);
    if (status === 500) console.error(err);
    res.status(status).json({ galat });
  });

  return app;
}

const TABEL_WAJIB = [
  'server', 'role', 'hero', 'hero_role', 'hero_skin', 'spell', 'emblem', 'emblem_atribut', 'draft_format', 'draft_format_langkah',
  'turnamen', 'tim_master', 'player', 'player_hero_stat', 'punya_skin', 'match', 'team', 'draft_action', 'pengguna', 'sesi', 'v_draft_board',
];

async function main() {
  const ada_ = new Set((await sql.q('SELECT table_name AS nama FROM information_schema.tables WHERE table_schema = DATABASE()')).map((x) => x.nama.toLowerCase()));
  const kurang = TABEL_WAJIB.filter((t) => !ada_.has(t));
  if (kurang.length) {
    console.error('Database "' + DB_NAME + '" belum lengkap (tidak ada: ' + kurang.join(', ') + '). Jalankan db/schema.sql, lalu: npm run seed');
    process.exit(1);
  }

  const app = buatApp(sql);
  // Pengganti TTL index sesi
  const bersihkan = () => authSvc.bersihkanSesi().catch((e) => console.error('Gagal membersihkan sesi:', e.message));
  bersihkan();
  setInterval(bersihkan, 60 * 60 * 1000).unref();

  const server = app.listen(PORT, () => {
    console.log(envInfo.dimuat ? 'Konfigurasi dimuat dari .env' : '.env tidak ditemukan, memakai nilai bawaan');
    console.log('MySQL   : ' + (process.env.DB_HOST || '127.0.0.1') + ':' + (process.env.DB_PORT || 3306) + ' (database: ' + DB_NAME + ')');
    console.log('Aplikasi: http://localhost:' + PORT);
  });
  server.on('error', (e) => { console.error('Gagal memulai server:', e.message); process.exit(1); });
}

if (require.main === module) {
  main().catch((e) => { console.error('Gagal memulai server:', e.message); process.exit(1); });
}

module.exports = { buatApp, petakanGalat, PESAN_UNIK };