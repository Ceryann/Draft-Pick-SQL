'use strict';
/*
 * Rute statistik (/api/stats/*) versi MySQL.
 * Dipasang dari server.js: statistik.pasang(app, { db, h, angka, akses, wajibAnalis }).
 */

const sql = require('./sql');
const analisis = require('./analisisService');

const { satu, nama } = sql;
const num = (v) => Number(v || 0);

function pasang(app, { db, h, angka, akses }) {
  analisis.init(db);

  app.get('/api/stats/ringkasan', h(async (req, res) => {
    const ids = await akses.idMatchMilik(req.pelaku);
    const batas = akses.sebatas(ids, 'id_match');
    const milik = akses.filterPemilik(req.pelaku);
    const whereMatch = milik.id_pemilik ? ' AND id_pemilik = ?' : '';
    const paramsMatch = milik.id_pemilik ? [milik.id_pemilik] : [];

    const [matchRow, aksiRow, laneRows] = await Promise.all([
      satu(db, "SELECT COUNT(*) AS n FROM `match` WHERE status = 'Selesai'" + whereMatch, paramsMatch),
      satu(
        db,
        'SELECT '
        + "SUM(IF(tipe_aksi = 'BAN' AND status = 'Selesai', 1, 0)) AS total_ban, "
        + "SUM(IF(tipe_aksi = 'PICK' AND status = 'Selesai', 1, 0)) AS total_pick, "
        + "SUM(IF(status = 'Timeout', 1, 0)) AS total_timeout "
        + 'FROM draft_action WHERE ' + batas.klausa,
        batas.params,
      ),
      db.q(
        'SELECT lane AS _id, COUNT(*) AS n FROM draft_action '
        + 'WHERE ' + batas.klausa + ' AND lane IS NOT NULL '
        + 'GROUP BY lane ORDER BY n DESC, lane ASC',
        batas.params,
      ),
    ]);

    res.json({
      total_match: num(matchRow && matchRow.n),
      total_ban: num(aksiRow && aksiRow.total_ban),
      total_pick: num(aksiRow && aksiRow.total_pick),
      total_timeout: num(aksiRow && aksiRow.total_timeout),
      per_lane: laneRows.map((x) => ({ _id: x._id, n: num(x.n) })),
    });
  }));

  app.get('/api/stats/hero', h(async (req, res) => {
    const tipe = req.query.tipe === 'PICK' ? 'PICK' : 'BAN';
    const limit = angka(req.query.limit, 10, 1, 50);
    const batas = akses.sebatas(await akses.idMatchMilik(req.pelaku), 'a.id_match');
    const rows = await db.q(
      'SELECT h._id, h.nama_hero AS hero, COUNT(*) AS total '
      + 'FROM draft_action a '
      + 'JOIN hero h ON h._id = a.id_hero '
      + 'WHERE ' + batas.klausa + ' AND a.tipe_aksi = ? AND a.id_hero IS NOT NULL '
      + 'GROUP BY h._id, h.nama_hero '
      + 'ORDER BY total DESC, hero ASC LIMIT ?',
      batas.params.concat([tipe, limit]),
    );
    res.json(rows.map((x) => ({ _id: x._id, hero: x.hero, total: num(x.total) })));
  }));

  // Pemakaian battle spell dan emblem pada pick
  const pemakaian = (tabel, kolomId, kolomNama) => h(async (req, res) => {
    const limit = angka(req.query.limit, 12, 1, 50);
    const batas = akses.sebatas(await akses.idMatchMilik(req.pelaku), 'a.id_match');
    const rows = await db.q(
      'SELECT x._id, x.' + nama(kolomNama) + ' AS nama, COUNT(*) AS total '
      + 'FROM draft_action a '
      + 'JOIN ' + nama(tabel) + ' x ON x._id = a.' + nama(kolomId) + ' '
      + 'WHERE ' + batas.klausa + ' AND a.' + nama(kolomId) + ' IS NOT NULL '
      + 'GROUP BY x._id, x.' + nama(kolomNama) + ' '
      + 'ORDER BY total DESC, nama ASC LIMIT ?',
      batas.params.concat([limit]),
    );
    res.json(rows.map((x) => ({ _id: x._id, nama: x.nama, total: num(x.total) })));
  });

  app.get('/api/stats/spell', pemakaian('spell', 'id_spell', 'nama_spell'));
  app.get('/api/stats/emblem', pemakaian('emblem', 'id_emblem', 'nama_emblem'));

  app.get('/api/stats/winrate', h(async (req, res) => {
    const min = Math.max(1, angka(req.query.min, 10, 0, 100000));
    const limit = angka(req.query.limit, 15, 1, 100);
    if (!akses.admin(req.pelaku)) {
      return res.json(await analisis.winrateHero({
        idPemain: await akses.idPemainMilik(req.pelaku),
        idMatch: await akses.idMatchMilik(req.pelaku),
        min,
        limit,
      }));
    }
    const rows = await db.q(
      'SELECT _id, nama_hero, total_match, total_menang, win_rate, avg_mmr, total_ban, total_pick '
      + 'FROM v_hero_stats WHERE total_match >= ? ORDER BY win_rate DESC, nama_hero ASC LIMIT ?',
      [min, limit],
    );
    res.json(rows.map((x) => ({
      _id: x._id,
      nama_hero: x.nama_hero,
      total_match: num(x.total_match),
      total_menang: num(x.total_menang),
      win_rate: num(x.win_rate),
      avg_mmr: num(x.avg_mmr),
      total_ban: num(x.total_ban),
      total_pick: num(x.total_pick),
    })));
  }));

  // Konversi UTC -> Asia/Jakarta (UTC+7; offset numerik agar tidak bergantung tabel zona waktu OS)
  // Subquery memakai alias `bulan` agar GROUP BY tidak bentrok dengan kolom `_id` milik tabel `match`.
  app.get('/api/stats/bulanan', h(async (req, res) => {
    const milik = akses.filterPemilik(req.pelaku);
    const where = milik.id_pemilik ? ' WHERE id_pemilik = ?' : '';
    const params = milik.id_pemilik ? [milik.id_pemilik] : [];
    const rows = await db.q(
      'SELECT bulan AS _id, COUNT(*) AS jumlah FROM ('
      + "SELECT DATE_FORMAT(CONVERT_TZ(tanggal_match, '+00:00', '+07:00'), '%Y-%m') AS bulan FROM `match`" + where
      + ') t GROUP BY bulan ORDER BY bulan ASC',
      params,
    );
    res.json(rows.map((x) => ({ _id: x._id, jumlah: num(x.jumlah) })));
  }));

  app.get('/api/stats/durasi', h(async (req, res) => {
    const batas = akses.sebatas(await akses.idMatchMilik(req.pelaku), 'a.id_match');
    const rows = await db.q(
      'SELECT m.id_format AS _id, f.nama_format AS format, '
      + 'ROUND(AVG(a.durasi_detik), 1) AS rata2, '
      + 'MIN(a.durasi_detik) AS tercepat, '
      + 'MAX(a.durasi_detik) AS terlama '
      + 'FROM draft_action a '
      + 'JOIN `match` m ON m._id = a.id_match '
      + 'LEFT JOIN draft_format f ON f._id = m.id_format '
      + 'WHERE ' + batas.klausa + " AND a.status = 'Selesai' AND a.durasi_detik IS NOT NULL "
      + 'GROUP BY m.id_format, f.nama_format ORDER BY m.id_format ASC',
      batas.params,
    );
    res.json(rows.map((x) => Object.assign(
      { _id: x._id, rata2: num(x.rata2), tercepat: num(x.tercepat), terlama: num(x.terlama) },
      x.format !== undefined ? { format: x.format } : {},
    )));
  }));
}

module.exports = { pasang };
