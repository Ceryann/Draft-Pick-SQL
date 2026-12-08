'use strict';
/*
 * Tahap 5: autentikasi pengguna.
 *
 *  - Sandi disimpan sebagai hash scrypt (modul crypto bawaan Node, tanpa paket tambahan) dengan salt acak.
 *  - Login membuat sesi di tabel `sesi`. Yang disimpan hanya SHA-256 dari token, jadi bocornya isi database
 *    tidak membocorkan sesi yang aktif. Token asli hanya ada di cookie HttpOnly milik browser.
 *    Sesi kedaluwarsa ditolak oleh pemeriksaan di kode; barisnya dibersihkan berkala (bersihkanSesi,
 *    pengganti TTL index MongoDB).
 *  - Dua peran: `admin` (mengelola data master dan akun pengguna, melihat semua data) dan `analis`
 *    (hanya melihat dan mengubah data miliknya sendiri; lihat akses.js).
 *  - Akun admin pertama dibuat lewat setup awal (hanya bisa selama belum ada pengguna). Akun berikutnya
 *    dibuat admin; tidak ada pendaftaran terbuka.
 *  - Login dibatasi: 5 kali gagal berturut-turut untuk pasangan username dan alamat IP mengunci 5 menit.
 */

const crypto = require('crypto');
const draft = require('./draftService');
const mplS18 = require('./mplS18Starter');
const sql = require('./sql');

const { AppError } = draft;
const { satu, ada, sisip, ubahBaris, indexBentrok, nama: id_ } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

const PERAN = ['admin', 'analis'];
// Cookie tidak dibedakan per port: server.js memakai 'sid_sql' agar tidak menimpa sesi versi MongoDB di localhost.
const COOKIE = process.env.COOKIE_NAME || 'sid';
const SANDI_MIN = 8, SANDI_MAKS = 128;
const SESI_MS = (Number(process.env.SESI_HARI) > 0 ? Number(process.env.SESI_HARI) : 7) * 24 * 3600 * 1000;
const GAGAL_MAKS = 5, KUNCI_MS = 5 * 60 * 1000;

// Jam dipisah supaya tes bisa memajukan waktu tanpa menunggu.
let sekarang = () => Date.now();
const aturJam = (fn) => { sekarang = fn || (() => Date.now()); };

const rapikan = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const benar = (v) => v === true || v === 'true';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------------
// Hash sandi: "scrypt$N$r$p$salt$hash" (base64). Parameter ikut disimpan, jadi bisa dinaikkan nanti.
// ---------------------------------------------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;
const scrypt = (sandi, salt, o) => new Promise((ok, gagal) => {
  crypto.scrypt(sandi, salt, KEYLEN, { N: o.N, r: o.r, p: o.p, maxmem: 128 * o.N * o.r + 1024 * 1024 }, (e, k) => (e ? gagal(e) : ok(k)));
});

async function hashSandi(sandi) {
  const salt = crypto.randomBytes(16);
  const kunci = await scrypt(String(sandi), salt, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), kunci.toString('base64')].join('$');
}

async function periksaSandi(sandi, tersimpan) {
  const bagian = String(tersimpan || '').split('$');
  if (bagian.length !== 6 || bagian[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = bagian;
  const asli = Buffer.from(hash, 'base64');
  const coba = await scrypt(String(sandi), Buffer.from(salt, 'base64'), { N: +N, r: +r, p: +p });
  return coba.length === asli.length && crypto.timingSafeEqual(coba, asli);
}

// Hash palsu untuk username yang tidak ada: waktu respons tidak membedakan "tidak ada" dan "sandi salah".
let hashPalsu;
async function sandiPalsu(sandi) {
  if (!hashPalsu) hashPalsu = await hashSandi('bukan-sandi-sungguhan');
  await periksaSandi(sandi, hashPalsu);
}

// ---------------------------------------------------------------------
// Validasi
// ---------------------------------------------------------------------
function usernameValid(v) {
  const u = rapikan(v).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{2,29}$/.test(u)) {
    throw new AppError(400, 'Username 3-30 karakter: huruf kecil, angka, titik, garis bawah, atau strip, dan diawali huruf atau angka.');
  }
  return u;
}
function namaValid(v, username) {
  const n = rapikan(v) || username;
  if ([...n].length > 60) throw new AppError(400, 'Nama maksimal 60 karakter.');
  return n;
}
function sandiValid(v) {
  const s = String(v ?? '');
  if (s.length < SANDI_MIN) throw new AppError(400, 'Sandi minimal ' + SANDI_MIN + ' karakter.');
  if (s.length > SANDI_MAKS) throw new AppError(400, 'Sandi maksimal ' + SANDI_MAKS + ' karakter.');
  return s;
}
function peranValid(v) {
  if (!PERAN.includes(v)) throw new AppError(400, 'Peran harus admin atau analis.');
  return v;
}

const publik = (u) => {
  if (!u) return null;
  const { sandi_hash, ...sisa } = u; // eslint-disable-line no-unused-vars
  return sisa;
};

// ---------------------------------------------------------------------
// Pembatas percobaan login (dalam memori; cukup untuk satu proses server)
// ---------------------------------------------------------------------
const percobaan = new Map();
const kunciPercobaan = (username, ip) => String(username).toLowerCase() + '|' + (ip || '-');
function cekKunci(k) {
  const x = percobaan.get(k);
  if (x && x.sampai > sekarang()) {
    const menit = Math.ceil((x.sampai - sekarang()) / 60000);
    throw new AppError(429, 'Terlalu banyak percobaan gagal. Coba lagi sekitar ' + menit + ' menit.');
  }
}
function catatGagal(k) {
  const t = sekarang();
  if (percobaan.size > 5000) for (const [kk, v] of percobaan) if (v.sampai <= t && v.terakhir + KUNCI_MS < t) percobaan.delete(kk);
  let x = percobaan.get(k);
  if (!x || (x.sampai && x.sampai <= t) || x.terakhir + KUNCI_MS < t) x = { gagal: 0, sampai: 0 };
  x.gagal += 1; x.terakhir = t;
  if (x.gagal >= GAGAL_MAKS) x.sampai = t + KUNCI_MS;
  percobaan.set(k, x);
}
const resetPercobaan = () => percobaan.clear();

// ---------------------------------------------------------------------
// Setup awal dan login
// ---------------------------------------------------------------------
const jumlahPengguna = async () => Number((await db.q('SELECT COUNT(*) AS n FROM pengguna'))[0].n);
const penggunaDari = (id) => satu(db, 'SELECT * FROM pengguna WHERE _id = ?', [String(id)]);
const jumlahAdminAktif = async () => Number((await db.q("SELECT COUNT(*) AS n FROM pengguna WHERE peran = 'admin' AND (aktif IS NULL OR aktif = TRUE)"))[0].n);
async function status() { return { perlu_setup: (await jumlahPengguna()) === 0 }; }

// Admin pertama. _id tetap "U001": dua setup bersamaan tidak bisa sama-sama lolos (_id harus unik).
// Data lama tanpa pemilik (dari tahap 1-4) diserahkan ke admin ini.
async function setupAdmin(body) {
  if ((await jumlahPengguna()) > 0) throw new AppError(409, 'Setup sudah dilakukan. Silakan masuk.');
  const username = usernameValid(body.username);
  const doc = {
    _id: 'U001', username, nama: namaValid(body.nama, username), sandi_hash: await hashSandi(sandiValid(body.sandi)),
    peran: 'admin', aktif: true, dibuat: new Date(sekarang()),
  };
  // Admin dan penyerahan data lama dalam satu transaksi.
  let diserahkan = 0;
  try {
    await db.tx(async (t) => {
      await sisip(t, 'pengguna', doc);
      diserahkan = 0;
      for (const tabel of ['tim_master', 'turnamen', 'match']) {
        const r = await t.exec('UPDATE ' + id_(tabel) + ' SET id_pemilik = ? WHERE id_pemilik IS NULL', [doc._id]);
        diserahkan += r.affectedRows || 0;
      }
    });
  } catch (e) {
    if (e && e.code === 'ER_DUP_ENTRY') throw new AppError(409, 'Setup sudah dilakukan. Silakan masuk.');
    throw e;
  }
  return { pengguna: publik(doc), diserahkan };
}

// Menghapus sesi yang sudah lewat (dipanggil berkala oleh server.js).
async function bersihkanSesi() {
  return (await db.exec('DELETE FROM sesi WHERE kedaluwarsa <= ?', [new Date(sekarang())])).affectedRows;
}

async function buatSesi(pengguna) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = sekarang();
  await sisip(db, 'sesi', { _id: sha256(token), id_pengguna: pengguna._id, dibuat: new Date(t), kedaluwarsa: new Date(t + SESI_MS) });
  return token;
}

const GALAT_LOGIN = 'Username atau sandi salah.';
async function login(body, ip) {
  const username = rapikan(body.username).toLowerCase();
  const sandi = String(body.sandi ?? '');
  if (!username || !sandi || sandi.length > SANDI_MAKS || username.length > 30) throw new AppError(400, 'Isi username dan sandi.');
  const k = kunciPercobaan(username, ip);
  cekKunci(k);

  const u = await satu(db, 'SELECT * FROM pengguna WHERE username = ?', [username]);
  let ok = false;
  if (u) ok = await periksaSandi(sandi, u.sandi_hash); else await sandiPalsu(sandi);
  if (!ok || u.aktif === false) {
    catatGagal(k);
    throw new AppError(401, GALAT_LOGIN);
  }
  percobaan.delete(k);
  const token = await buatSesi(u);
  await ubahBaris(db, 'pengguna', u._id, { terakhir_masuk: new Date(sekarang()) });
  return { token, maxAgeMs: SESI_MS, pengguna: publik(Object.assign({}, u, { terakhir_masuk: new Date(sekarang()) })) };
}

// Pengguna untuk sebuah token, atau null. Sesi diperpanjang bila sisa umurnya tinggal separuh.
async function sesiDari(token) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  const id = sha256(token);
  const s = await satu(db, 'SELECT * FROM sesi WHERE _id = ?', [id]);
  if (!s) return null;
  const t = sekarang();
  if (new Date(s.kedaluwarsa).getTime() <= t) { await db.exec('DELETE FROM sesi WHERE _id = ?', [id]); return null; }
  const u = await penggunaDari(s.id_pengguna);
  if (!u || u.aktif === false) return null;
  let maxAgeMs;
  if (new Date(s.kedaluwarsa).getTime() - t < SESI_MS / 2) {
    await ubahBaris(db, 'sesi', id, { kedaluwarsa: new Date(t + SESI_MS) });
    maxAgeMs = SESI_MS;
  }
  return { pengguna: publik(u), idSesi: id, maxAgeMs };
}

async function logout(token) {
  if (token && typeof token === 'string') await db.exec('DELETE FROM sesi WHERE _id = ?', [sha256(token)]);
  return { keluar: true };
}

// ---------------------------------------------------------------------
// Ganti sandi (diri sendiri) dan kelola pengguna (admin)
// ---------------------------------------------------------------------
async function gantiSandi(pelaku, idSesi, body) {
  const u = await penggunaDari(pelaku._id);
  if (!u || !(await periksaSandi(String(body.sandi_lama ?? ''), u.sandi_hash))) throw new AppError(403, 'Sandi lama salah.');
  const baru = sandiValid(body.sandi_baru);
  if (baru === String(body.sandi_lama)) throw new AppError(400, 'Sandi baru harus berbeda dari sandi lama.');
  await ubahBaris(db, 'pengguna', u._id, { sandi_hash: await hashSandi(baru) });
  const r = await db.exec('DELETE FROM sesi WHERE id_pengguna = ? AND _id <> ?', [u._id, idSesi]); // perangkat lain keluar
  return { diganti: true, sesi_lain_dicabut: r.affectedRows || 0 };
}

async function daftarPengguna() {
  const semua = await db.q('SELECT * FROM pengguna');
  return semua.map(publik).sort((a, b) => a.username.localeCompare(b.username));
}

async function simpanPengguna(body, { isiDataAwal = false } = {}) {
  const username = usernameValid(body.username);
  const isiAkun = {
    username, nama: namaValid(body.nama, username),
    sandi_hash: await hashSandi(sandiValid(body.sandi)), peran: peranValid(body.peran || 'analis'), aktif: true, dibuat: new Date(sekarang()),
  };
  try {
    return publik(await draft.denganId('pengguna', 'U', 3, async (id, t) => {
      const doc = Object.assign({ _id: id }, isiAkun);
      await sisip(t, 'pengguna', doc);
      if (isiDataAwal) await mplS18.isiDataAwal(t, doc._id);
      return doc;
    }));
  } catch (e) {
    if (e && e.code === 'ER_DUP_ENTRY' && indexBentrok(e) === 'uq_pengguna_username') {
      throw new AppError(409, 'Username "' + username + '" sudah dipakai.');
    }
    throw e;
  }
}

// Pendaftaran mandiri: selalu membuat akun dengan peran "analis" setelah setup admin selesai,
// dan otomatis membekali akun baru dengan tim, roster, turnamen, dan data Playoff MPL ID S18.
async function daftarAkun(body) {
  if ((await jumlahPengguna()) === 0) throw new AppError(409, 'Belum ada admin. Lakukan setup admin lebih dulu.');
  return simpanPengguna({ username: body.username, nama: body.nama, sandi: body.sandi, peran: 'analis' }, { isiDataAwal: true });
}

const buatPengguna = (body) => simpanPengguna(body);

// Mengubah nama, peran, status aktif, atau mereset sandi. Perubahan peran, status, dan sandi mencabut sesi pengguna itu.
async function ubahPengguna(pelaku, id, body) {
  const u = await penggunaDari(id);
  if (!u) throw new AppError(404, 'Pengguna tidak ditemukan.');
  const set = {};
  let cabut = false;
  if (body.nama !== undefined) set.nama = namaValid(body.nama, u.username);
  if (body.peran !== undefined && body.peran !== u.peran) { set.peran = peranValid(body.peran); cabut = true; }
  if (body.aktif !== undefined && benar(body.aktif) !== (u.aktif !== false)) { set.aktif = benar(body.aktif); cabut = true; }
  if (body.sandi !== undefined && body.sandi !== '') { set.sandi_hash = await hashSandi(sandiValid(body.sandi)); cabut = true; }

  const adminAkhir = (set.peran || u.peran) === 'admin' && (set.aktif !== undefined ? set.aktif : u.aktif !== false);
  if (u.peran === 'admin' && u.aktif !== false && !adminAkhir) {
    if (u._id === pelaku._id) throw new AppError(409, 'Anda tidak bisa menurunkan atau menonaktifkan akun Anda sendiri.');
    if ((await jumlahAdminAktif()) <= 1) {
      throw new AppError(409, 'Harus ada minimal satu admin aktif.');
    }
  }
  await ubahBaris(db, 'pengguna', u._id, set);
  if (cabut) await db.exec('DELETE FROM sesi WHERE id_pengguna = ?', [u._id]);
  return publik(await penggunaDari(u._id));
}

async function hapusPengguna(pelaku, id) {
  const u = await penggunaDari(id);
  if (!u) throw new AppError(404, 'Pengguna tidak ditemukan.');
  if (u._id === pelaku._id) throw new AppError(409, 'Anda tidak bisa menghapus akun Anda sendiri.');
  if (u.peran === 'admin' && u.aktif !== false && (await jumlahAdminAktif()) <= 1) {
    throw new AppError(409, 'Harus ada minimal satu admin aktif.');
  }
  for (const tabel of ['tim_master', 'turnamen', 'match']) {
    if (await ada(db, 'SELECT 1 AS x FROM ' + id_(tabel) + ' WHERE id_pemilik = ? LIMIT 1', [u._id])) {
      throw new AppError(409, 'Akun tidak bisa dihapus karena masih memiliki data tim, turnamen, atau match. Nonaktifkan akun saja.');
    }
  }
  await db.tx(async (t) => {
    await t.exec('DELETE FROM sesi WHERE id_pengguna = ?', [u._id]);
    await t.exec('DELETE FROM pengguna WHERE _id = ?', [u._id]);
  });
  return { dihapus: true };
}

// ---------------------------------------------------------------------
// Cookie dan middleware (tanpa ketergantungan pada Express, supaya mudah diuji)
// ---------------------------------------------------------------------
function bacaCookie(header) {
  const hasil = {};
  String(header || '').split(';').forEach((b) => {
    const i = b.indexOf('=');
    if (i < 1) return;
    const k = b.slice(0, i).trim();
    if (!(k in hasil)) { try { hasil[k] = decodeURIComponent(b.slice(i + 1).trim()); } catch { /* abaikan cookie rusak */ } }
  });
  return hasil;
}
const atributCookie = (secure) => 'Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '');
const cookieMasuk = (token, maxAgeMs, secure) => COOKIE + '=' + encodeURIComponent(token) + '; ' + atributCookie(secure) + '; Max-Age=' + Math.floor(maxAgeMs / 1000);
const cookieHapus = (secure) => COOKIE + '=; ' + atributCookie(secure) + '; Max-Age=0';
const tokenDari = (req) => bacaCookie(req.headers && req.headers.cookie)[COOKIE];

// Memasang req.pelaku (pengguna) dan req.idSesi. 401 bila belum masuk.
function wajibMasuk({ secure = false } = {}) {
  return async (req, res, next) => {
    try {
      const s = await sesiDari(tokenDari(req));
      if (!s) return res.status(401).json({ galat: 'Belum masuk atau sesi berakhir. Silakan masuk lagi.' });
      req.pelaku = s.pengguna; req.idSesi = s.idSesi;
      if (s.maxAgeMs) res.setHeader('Set-Cookie', cookieMasuk(tokenDari(req), s.maxAgeMs, secure));
      return next();
    } catch (e) { return next(e); }
  };
}
const wajibAdmin = (req, res, next) => (req.pelaku && req.pelaku.peran === 'admin'
  ? next() : res.status(403).json({ galat: 'Hanya admin yang boleh melakukan ini.' }));
const wajibAnalis = (req, res, next) => (req.pelaku && req.pelaku.peran === 'analis'
  ? next() : res.status(403).json({ galat: 'Role admin tidak dapat menjalankan simulasi atau rekap pertandingan. Gunakan akun analis.' }));

// Pertahanan CSRF tambahan di atas SameSite=Lax: permintaan pengubah data dari asal lain ditolak.
function periksaAsal(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const asal = req.headers.origin;
  if (asal) {
    let host;
    try { host = new URL(asal).host; } catch { host = null; }
    if (host !== req.headers.host) return res.status(403).json({ galat: 'Permintaan dari asal lain ditolak.' });
  }
  return next();
}

module.exports = {
  init, aturJam, resetPercobaan, PERAN, COOKIE, SESI_MS, GAGAL_MAKS,
  hashSandi, periksaSandi, usernameValid, sandiValid,
  status, setupAdmin, bersihkanSesi, daftarAkun, login, sesiDari, logout, gantiSandi, daftarPengguna, buatPengguna, ubahPengguna, hapusPengguna,
  bacaCookie, cookieMasuk, cookieHapus, tokenDari, wajibMasuk, wajibAdmin, wajibAnalis, periksaAsal,
};
