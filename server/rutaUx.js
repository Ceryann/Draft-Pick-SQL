'use strict';
/* Rute tambahan perbaikan UX. Dipasang dari server.js sebelum penangan galat: require('./rutaUx').pasang(...) */
const ekstra = require('./ekstraService');

function pasang(app, { db, h, cekMatch, wajibAnalis }) {
  ekstra.init(db);
  const hanyaAnalis = wajibAnalis ? [wajibAnalis] : [];
  // Pemilik match (atau admin) saja yang lolos cekMatch; admin diblokir oleh wajibAnalis
  app.put('/api/matches/:id/pemenang', ...hanyaAnalis, cekMatch, h(async (req, res) => res.json(await ekstra.setPemenang(req.params.id, req.body.pemenang))));
}

module.exports = { pasang };
