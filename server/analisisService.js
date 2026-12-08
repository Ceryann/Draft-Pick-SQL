'use strict';
/*
 * Tahap 3: analisis per tim, turnamen, dan pemain (versi MySQL).
 *
 * Seluruh agregasi dihitung di MySQL menggunakan JOIN, GROUP BY, CASE/IF,
 * CTE + ROW_NUMBER(), serta beberapa query paralel sebagai pengganti $facet.
 *
 * Aturan hitung (sama untuk ketiga analisis):
 *  - Hanya match berstatus Selesai. Langkah Timeout tidak ikut (tidak punya hero).
 *  - "dicatat" = match yang pemenangnya sudah dicatat. Win rate = menang / dicatat, bukan menang / main,
 *    supaya match tanpa pemenang tidak dihitung sebagai kekalahan.
 *  - Sisi tim (BLUE/RED) berasal dari tabel team (salinan per match), bukan dari tim permanen.
 */

const { AppError } = require('./draftService');
const sql = require('./sql');

const { satu } = sql;

let db = sql;
const init = (d) => { db = d || sql; };

// ---------------------------------------------------------------------
// Merapikan hasil
// ---------------------------------------------------------------------
// Win rate dalam persen satu desimal; null bila belum ada match yang pemenangnya tercatat.
const persen = (menang, dicatat) => (dicatat > 0 ? Math.round((menang / dicatat) * 1000) / 10 : null);
const num = (v) => Number(v || 0);
const hasilRingkas = (r) => {
  const main = num(r.n);
  const dicatat = num(r.dicatat);
  const menang = num(r.menang);
  return { main, dicatat, menang, kalah: dicatat - menang, win_rate: persen(menang, dicatat) };
};
const KOSONG = { n: 0, dicatat: 0, menang: 0 };

// ---------------------------------------------------------------------
// Win rate hero yang dibatasi pada data satu pemilik (tahap 5)
// ---------------------------------------------------------------------
async function winrateHero({ idPemain = [], idMatch = [], min = 1, limit = 15 } = {}) {
  if (!idPemain.length) return [];
  const minMatch = Math.max(0, Number(min) || 0);
  const batas = Math.max(1, Number(limit) || 15);

  const [stat, aksi] = await Promise.all([
    db.q(
      'SELECT st.id_hero AS _id, h.nama_hero, '
      + 'SUM(st.total_match_hero) AS total_match, '
      + 'SUM(st.total_menang) AS total_menang, '
      + 'SUM(st.mmr_hero) AS mmr, COUNT(*) AS n '
      + 'FROM player_hero_stat st '
      + 'JOIN hero h ON h._id = st.id_hero '
      + 'WHERE st.id_player IN (?) '
      + 'GROUP BY st.id_hero, h.nama_hero '
      + 'HAVING SUM(st.total_match_hero) >= ?',
      [idPemain, minMatch],
    ),
    idMatch.length
      ? db.q(
        'SELECT id_hero, '
        + "SUM(IF(tipe_aksi = 'BAN', 1, 0)) AS total_ban, "
        + "SUM(IF(tipe_aksi = 'PICK', 1, 0)) AS total_pick "
        + 'FROM draft_action '
        + 'WHERE id_match IN (?) AND id_hero IS NOT NULL '
        + 'GROUP BY id_hero',
        [idMatch],
      )
      : [],
  ]);

  const aksiMap = new Map(aksi.map((a) => [a.id_hero, { ban: num(a.total_ban), pick: num(a.total_pick) }]));
  return stat
    .map((x) => {
      const totalMatch = num(x.total_match);
      const totalMenang = num(x.total_menang);
      const a = aksiMap.get(x._id) || { ban: 0, pick: 0 };
      return {
        _id: x._id,
        nama_hero: x.nama_hero,
        total_match: totalMatch,
        total_menang: totalMenang,
        win_rate: persen(totalMenang, totalMatch),
        avg_mmr: Math.round(num(x.mmr) / Math.max(1, num(x.n))),
        total_ban: a.ban,
        total_pick: a.pick,
      };
    })
    .sort((a, b) => (b.win_rate ?? -1) - (a.win_rate ?? -1) || a.nama_hero.localeCompare(b.nama_hero))
    .slice(0, batas);
}

// ---------------------------------------------------------------------
// Analisis Tim
// ---------------------------------------------------------------------
async function analisisTim(id) {
  const idTim = String(id);
  const tim = await satu(db, 'SELECT _id, nama_tim, singkatan, aktif FROM tim_master WHERE _id = ?', [idTim]);
  if (!tim) throw new AppError(404, 'Tim tidak ditemukan.');

  const [perSisiRows, lawanRows, heroRows, laneRows, pemainRows] = await Promise.all([
    db.q(
      'SELECT t.warna_aksi AS sisi, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM team t '
      + 'JOIN `match` m ON m._id = t.id_match '
      + "WHERE t.id_tim_master = ? AND m.status = 'Selesai' "
      + 'GROUP BY t.warna_aksi ORDER BY t.warna_aksi ASC',
      [idTim],
    ),
    db.q(
      'SELECT lw._id, lw.nama_tim, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM team t '
      + 'JOIN `match` m ON m._id = t.id_match '
      + 'JOIN team l ON l.id_match = t.id_match AND l._id <> t._id '
      + 'JOIN tim_master lw ON lw._id = l.id_tim_master '
      + "WHERE t.id_tim_master = ? AND m.status = 'Selesai' "
      + 'GROUP BY lw._id, lw.nama_tim ORDER BY n DESC, lw.nama_tim ASC',
      [idTim],
    ),
    db.q(
      'WITH dasar AS ('
      + '  SELECT a.tipe_aksi, a.id_hero, (a.id_team = t._id) AS milik, '
      + "         IF(m.pemenang IN ('BLUE', 'RED'), 1, 0) AS dicatat, "
      + '         IF(m.pemenang = t.warna_aksi, 1, 0) AS menang '
      + '  FROM team t '
      + '  JOIN `match` m ON m._id = t.id_match '
      + "  JOIN draft_action a ON a.id_match = t.id_match AND a.status = 'Selesai' "
      + "  WHERE t.id_tim_master = ? AND m.status = 'Selesai' AND a.id_hero IS NOT NULL"
      + '), per_hero AS ('
      + '  SELECT d.milik, d.tipe_aksi, h.nama_hero AS hero, COUNT(*) AS n, SUM(d.dicatat) AS dicatat, SUM(d.menang) AS menang '
      + '  FROM dasar d JOIN hero h ON h._id = d.id_hero '
      + '  GROUP BY d.milik, d.tipe_aksi, h._id, h.nama_hero'
      + '), berperingkat AS ('
      + '  SELECT per_hero.*, ROW_NUMBER() OVER (PARTITION BY milik, tipe_aksi ORDER BY n DESC, hero ASC) AS urutan '
      + '  FROM per_hero'
      + ') '
      + 'SELECT milik, tipe_aksi, hero, n, dicatat, menang FROM berperingkat WHERE urutan <= 10 '
      + 'ORDER BY milik DESC, tipe_aksi ASC, urutan ASC',
      [idTim],
    ),
    db.q(
      'SELECT a.lane, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM team t '
      + 'JOIN `match` m ON m._id = t.id_match '
      + "JOIN draft_action a ON a.id_team = t._id AND a.status = 'Selesai' AND a.tipe_aksi = 'PICK' "
      + "WHERE t.id_tim_master = ? AND m.status = 'Selesai' AND a.lane IS NOT NULL "
      + 'GROUP BY a.lane ORDER BY n DESC, a.lane ASC',
      [idTim],
    ),
    db.q(
      'SELECT p._id, p.nickname, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM team t '
      + 'JOIN `match` m ON m._id = t.id_match '
      + "JOIN draft_action a ON a.id_team = t._id AND a.status = 'Selesai' AND a.tipe_aksi = 'PICK' "
      + 'JOIN player p ON p._id = a.id_player '
      + "WHERE t.id_tim_master = ? AND m.status = 'Selesai' "
      + 'GROUP BY p._id, p.nickname ORDER BY n DESC, p.nickname ASC',
      [idTim],
    ),
  ]);

  const totalRow = perSisiRows.reduce((acc, r) => ({
    n: acc.n + num(r.n),
    dicatat: acc.dicatat + num(r.dicatat),
    menang: acc.menang + num(r.menang),
  }), Object.assign({}, KOSONG));

  const sisi = (s) => hasilRingkas(perSisiRows.find((x) => x.sisi === s) || KOSONG);
  const heroGroup = (milik, tipe, dgHasil) => heroRows
    .filter((x) => num(x.milik) === milik && x.tipe_aksi === tipe)
    .map((x) => (dgHasil
      ? { hero: x.hero, n: num(x.n), dicatat: num(x.dicatat), menang: num(x.menang), win_rate: persen(num(x.menang), num(x.dicatat)) }
      : { hero: x.hero, n: num(x.n) }));

  const timOut = { _id: tim._id, nama_tim: tim.nama_tim, aktif: tim.aktif !== false };
  if (tim.singkatan !== undefined) timOut.singkatan = tim.singkatan;

  return {
    tim: timOut,
    ringkasan: hasilRingkas(totalRow),
    per_sisi: { BLUE: sisi('BLUE'), RED: sisi('RED') },
    lawan: lawanRows.map((x) => Object.assign({ nama_tim: x.nama_tim }, hasilRingkas(x))),
    ban_sendiri: heroGroup(1, 'BAN', false),
    ban_lawan: heroGroup(0, 'BAN', false),
    pick_sendiri: heroGroup(1, 'PICK', true),
    pick_lawan: heroGroup(0, 'PICK', false),
    per_lane: laneRows.map((x) => ({
      lane: x.lane, n: num(x.n), dicatat: num(x.dicatat), menang: num(x.menang), win_rate: persen(num(x.menang), num(x.dicatat)),
    })),
    per_pemain: pemainRows.map((x) => ({
      _id: x._id, nickname: x.nickname, n: num(x.n), dicatat: num(x.dicatat), menang: num(x.menang), win_rate: persen(num(x.menang), num(x.dicatat)),
    })),
  };
}

// ---------------------------------------------------------------------
// Analisis Turnamen
// ---------------------------------------------------------------------
async function analisisTurnamen(id) {
  const idTurnamen = String(id);
  const t = await satu(db, 'SELECT _id, nama_turnamen, tanggal_mulai, tanggal_selesai, aktif FROM turnamen WHERE _id = ?', [idTurnamen]);
  if (!t) throw new AppError(404, 'Turnamen tidak ditemukan.');

  const [statusRows, tahapRows, sisiRows, klasemenRows, heroRows] = await Promise.all([
    db.q('SELECT status, COUNT(*) AS n FROM `match` WHERE id_turnamen = ? GROUP BY status', [idTurnamen]),
    db.q(
      "SELECT COALESCE(NULLIF(tahap, ''), '(tanpa tahap)') AS tahap, COUNT(*) AS n "
      + "FROM `match` WHERE id_turnamen = ? AND status = 'Selesai' "
      + "GROUP BY COALESCE(NULLIF(tahap, ''), '(tanpa tahap)') ORDER BY n DESC, tahap ASC",
      [idTurnamen],
    ),
    db.q(
      'SELECT pemenang AS sisi, COUNT(*) AS n FROM `match` '
      + "WHERE id_turnamen = ? AND status = 'Selesai' AND pemenang IN ('BLUE', 'RED') "
      + 'GROUP BY pemenang ORDER BY pemenang ASC',
      [idTurnamen],
    ),
    db.q(
      'SELECT tm._id, tm.nama_tim, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM `match` m '
      + 'JOIN team t ON t.id_match = m._id '
      + 'JOIN tim_master tm ON tm._id = t.id_tim_master '
      + "WHERE m.id_turnamen = ? AND m.status = 'Selesai' "
      + 'GROUP BY tm._id, tm.nama_tim ORDER BY menang DESC, n DESC, tm.nama_tim ASC',
      [idTurnamen],
    ),
    db.q(
      'SELECT h.nama_hero AS hero, '
      + "SUM(IF(a.tipe_aksi = 'BAN', 1, 0)) AS ban, "
      + "SUM(IF(a.tipe_aksi = 'PICK', 1, 0)) AS pick, "
      + "SUM(IF(a.tipe_aksi = 'PICK' AND m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS pick_dicatat, "
      + "SUM(IF(a.tipe_aksi = 'PICK' AND m.pemenang = t.warna_aksi, 1, 0)) AS pick_menang, "
      + 'COUNT(*) AS total '
      + 'FROM `match` m '
      + "JOIN draft_action a ON a.id_match = m._id AND a.status = 'Selesai' "
      + 'JOIN team t ON t._id = a.id_team '
      + 'JOIN hero h ON h._id = a.id_hero '
      + "WHERE m.id_turnamen = ? AND m.status = 'Selesai' "
      + 'GROUP BY h._id, h.nama_hero ORDER BY total DESC, hero ASC LIMIT 200',
      [idTurnamen],
    ),
  ]);

  const status = (s) => num((statusRows.find((x) => x.status === s) || { n: 0 }).n);
  const selesai = status('Selesai');
  const sisiMenang = (s) => num((sisiRows.find((x) => x.sisi === s) || { n: 0 }).n);
  const kebanyakan = (kunci) => heroRows
    .filter((x) => num(x[kunci]) > 0)
    .sort((a, b) => num(b[kunci]) - num(a[kunci]) || a.hero.localeCompare(b.hero))
    .slice(0, 10);

  const turnamenOut = { _id: t._id, nama_turnamen: t.nama_turnamen, aktif: t.aktif !== false };
  if (t.tanggal_mulai !== undefined) turnamenOut.tanggal_mulai = t.tanggal_mulai;
  if (t.tanggal_selesai !== undefined) turnamenOut.tanggal_selesai = t.tanggal_selesai;

  return {
    turnamen: turnamenOut,
    ringkasan: { total: selesai + status('Berlangsung') + status('Terjadwal'), selesai, berlangsung: status('Berlangsung'), terjadwal: status('Terjadwal') },
    per_tahap: tahapRows.map((x) => ({ tahap: x.tahap, n: num(x.n) })),
    sisi: { BLUE: sisiMenang('BLUE'), RED: sisiMenang('RED'), dicatat: sisiMenang('BLUE') + sisiMenang('RED') },
    klasemen: klasemenRows.map((x) => Object.assign({ _id: x._id, nama_tim: x.nama_tim }, hasilRingkas(x))),
    ban_teratas: kebanyakan('ban').map((x) => ({ hero: x.hero, n: num(x.ban) })),
    pick_teratas: kebanyakan('pick').map((x) => ({
      hero: x.hero, n: num(x.pick), dicatat: num(x.pick_dicatat), menang: num(x.pick_menang),
      win_rate: persen(num(x.pick_menang), num(x.pick_dicatat)),
    })),
    presence: heroRows.slice(0, 10).map((x) => ({
      hero: x.hero,
      ban: num(x.ban),
      pick: num(x.pick),
      presence: selesai ? Math.round(((num(x.ban) + num(x.pick)) / selesai) * 1000) / 10 : null,
    })),
  };
}

// ---------------------------------------------------------------------
// Analisis Pemain
// ---------------------------------------------------------------------
async function analisisPemain(id) {
  const idPemain = String(id);
  const p = await satu(
    db,
    'SELECT p._id, p.nickname, p.lane_utama, p.id_tim, p.aktif, tm.nama_tim '
    + 'FROM player p LEFT JOIN tim_master tm ON tm._id = p.id_tim WHERE p._id = ?',
    [idPemain],
  );
  if (!p) throw new AppError(404, 'Pemain tidak ditemukan.');

  const [totalRows, heroRows, laneRows, spellRows, emblemRows, terbaruRows] = await Promise.all([
    db.q(
      'SELECT COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM draft_action a '
      + "JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai' "
      + 'JOIN team t ON t._id = a.id_team '
      + "WHERE a.id_player = ? AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai'",
      [idPemain],
    ),
    db.q(
      'SELECT h.nama_hero AS hero, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM draft_action a '
      + "JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai' "
      + 'JOIN team t ON t._id = a.id_team '
      + 'JOIN hero h ON h._id = a.id_hero '
      + "WHERE a.id_player = ? AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai' "
      + 'GROUP BY h._id, h.nama_hero ORDER BY n DESC, hero ASC LIMIT 10',
      [idPemain],
    ),
    db.q(
      'SELECT a.lane, COUNT(*) AS n, '
      + "SUM(IF(m.pemenang IN ('BLUE', 'RED'), 1, 0)) AS dicatat, "
      + 'SUM(IF(m.pemenang = t.warna_aksi, 1, 0)) AS menang '
      + 'FROM draft_action a '
      + "JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai' "
      + 'JOIN team t ON t._id = a.id_team '
      + "WHERE a.id_player = ? AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai' AND a.lane IS NOT NULL "
      + 'GROUP BY a.lane ORDER BY n DESC, a.lane ASC',
      [idPemain],
    ),
    db.q(
      'SELECT s.nama_spell AS nama, COUNT(*) AS n '
      + 'FROM draft_action a '
      + "JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai' "
      + 'JOIN spell s ON s._id = a.id_spell '
      + "WHERE a.id_player = ? AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai' AND a.id_spell IS NOT NULL "
      + 'GROUP BY s._id, s.nama_spell ORDER BY n DESC, nama ASC LIMIT 3',
      [idPemain],
    ),
    db.q(
      'SELECT e.nama_emblem AS nama, COUNT(*) AS n '
      + 'FROM draft_action a '
      + "JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai' "
      + 'JOIN emblem e ON e._id = a.id_emblem '
      + "WHERE a.id_player = ? AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai' AND a.id_emblem IS NOT NULL "
      + 'GROUP BY e._id, e.nama_emblem ORDER BY n DESC, nama ASC LIMIT 3',
      [idPemain],
    ),
    db.q(
      'SELECT a.id_match, h.nama_hero AS hero, a.lane, t.warna_aksi AS sisi, t.nama_tim AS tim, '
      + 'm.tanggal_match AS tanggal, '
      + "IF(m.pemenang IN ('BLUE', 'RED'), 1, 0) AS dicatat, "
      + 'IF(m.pemenang = t.warna_aksi, 1, 0) AS menang '
      + 'FROM draft_action a '
      + "JOIN `match` m ON m._id = a.id_match AND m.status = 'Selesai' "
      + 'JOIN team t ON t._id = a.id_team '
      + 'JOIN hero h ON h._id = a.id_hero '
      + "WHERE a.id_player = ? AND a.tipe_aksi = 'PICK' AND a.status = 'Selesai' "
      + 'ORDER BY m.tanggal_match DESC, a.turn_number ASC LIMIT 8',
      [idPemain],
    ),
  ]);

  const dg = (x) => ({
    n: num(x.n), dicatat: num(x.dicatat), menang: num(x.menang), win_rate: persen(num(x.menang), num(x.dicatat)),
  });
  const pemainOut = { _id: p._id, nickname: p.nickname, nama_tim: p.nama_tim || null, aktif: p.aktif !== false };
  if (p.lane_utama !== undefined) pemainOut.lane_utama = p.lane_utama;
  if (p.id_tim !== undefined) pemainOut.id_tim = p.id_tim;

  return {
    pemain: pemainOut,
    ringkasan: hasilRingkas(totalRows[0] || KOSONG),
    hero: heroRows.map((x) => Object.assign({ hero: x.hero }, dg(x))),
    lane: laneRows.map((x) => Object.assign({ lane: x.lane }, dg(x))),
    spell: spellRows.map((x) => ({ nama: x.nama, n: num(x.n) })),
    emblem: emblemRows.map((x) => ({ nama: x.nama, n: num(x.n) })),
    terbaru: terbaruRows.map((x) => {
      const o = {
        id_match: x.id_match,
        hero: x.hero,
        sisi: x.sisi,
        tim: x.tim,
        tanggal: x.tanggal,
        hasil: num(x.dicatat) ? (num(x.menang) ? 'Menang' : 'Kalah') : null,
      };
      if (x.lane !== undefined) o.lane = x.lane;
      return o;
    }),
  };
}

module.exports = { init, analisisTim, analisisTurnamen, analisisPemain, winrateHero, persen };
