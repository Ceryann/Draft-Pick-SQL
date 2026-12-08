'use strict';
/*
 * seed.js - membuat ulang skema dan mengisi data master di MySQL.
 *
 * Jalankan (dari folder proyek):  npm run seed
 *
 * Langkah:
 *   1. Membuat database (DB_NAME, bawaan draft_pick_sql) bila belum ada.
 *   2. Menjalankan db/schema.sql: semua view dan tabel dihapus lalu dibuat lagi (aman diulang dari nol).
 *      Akun pengguna dan sesi juga ikut kosong, seperti seed versi Mongo.
 *   3. Mengisi data master dari db/data_master.js dalam satu transaksi:
 *      server, role, hero, hero_role, hero_skin, spell, emblem, emblem_atribut, draft_format, draft_format_langkah.
 *      Data transaksi (turnamen, tim_master, player, match, dst.) TIDAK diisi.
 *   4. Memeriksa jumlah baris dan aturan format (jumlah langkah = total_ban + total_pick). Keluar dengan kode 1 bila ada yang tidak cocok.
 *   5. Mencoba memasang EVENT pembersih sesi (db/event_sesi.sql); gagal tidak menggagalkan seed.
 */
const fs = require('fs');
const path = require('path');
const { sambung, ROOT } = require('./jalankan_sql');
const { bangun, JUMLAH_MASTER } = require('../db/data_master');

const URUTAN_ISI = [
  'server', 'role', 'hero', 'hero_role', 'spell', 'emblem', 'emblem_atribut', 'draft_format', 'draft_format_langkah',
];
const TRANSAKSI = ['pengguna', 'sesi', 'turnamen', 'tim_master', 'player', 'player_backup', 'player_hero_stat', 'match', 'team', 'draft_action'];
const q = (nama) => '`' + nama + '`';

async function isi(k, tabel, baris) {
  if (!baris.length) return;
  const kolom = Object.keys(baris[0]);
  const nilai = baris.map((b) => kolom.map((c) => b[c]));
  await k.query('INSERT INTO ' + q(tabel) + ' (' + kolom.map(q).join(', ') + ') VALUES ?', [nilai]);
}

async function main() {
  // 1. Database
  const awal = await sambung({ denganDatabase: false });
  const { konfig } = awal;
  console.log((konfig.dimuatEnv ? 'Konfigurasi dari .env' : '.env tidak ditemukan, memakai nilai bawaan')
    + ' | server: ' + konfig.host + ':' + konfig.port + ' | database: ' + konfig.database);
  try {
    await awal.koneksi.query('CREATE DATABASE IF NOT EXISTS ' + q(konfig.database) + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
  } finally { await awal.koneksi.end(); }

  const { koneksi: k } = await sambung({ multi: true });
  try {
    const [[v]] = await k.query('SELECT VERSION() AS v');
    console.log('MySQL ' + v.v);

    // 2. Skema
    await k.query(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
    console.log('Skema dibuat: ' + (await k.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = \'BASE TABLE\''))[0][0].n + ' tabel, 3 view.');

    // 3. Data master (satu transaksi: gagal di tengah = tidak ada yang tersimpan)
    const data = bangun();
    await k.beginTransaction();
    try {
      for (const t of URUTAN_ISI) await isi(k, t, data[t]);
      await k.commit();
    } catch (e) { await k.rollback(); throw e; }

    // 4. Verifikasi
    console.log('\nData master:');
    let gagal = 0;
    for (const t of URUTAN_ISI) {
      const [[r]] = await k.query('SELECT COUNT(*) AS n FROM ' + q(t));
      const harapan = JUMLAH_MASTER[t] === null ? data[t].length : JUMLAH_MASTER[t];
      const ok = r.n === harapan;
      if (!ok) gagal += 1;
      console.log('  ' + t.padEnd(22) + String(r.n).padStart(4) + (ok ? '' : '   <- seharusnya ' + harapan));
    }
    const [tidakKonsisten] = await k.query('SELECT * FROM v_draft_format_tidak_konsisten');
    if (tidakKonsisten.length) { gagal += 1; console.log('  Format tidak konsisten (langkah != total_ban + total_pick):', tidakKonsisten); }
    const [[utama]] = await k.query("SELECT COUNT(DISTINCT id_hero) AS n FROM hero_role WHERE jenis_role = 'Utama'");
    if (utama.n !== 133) { gagal += 1; console.log('  Hero dengan role Utama: ' + utama.n + ' (seharusnya 133)'); }

    console.log('\nData transaksi (dibiarkan kosong):');
    for (const t of TRANSAKSI) {
      const [[r]] = await k.query('SELECT COUNT(*) AS n FROM ' + q(t));
      console.log('  ' + t.padEnd(22) + String(r.n).padStart(4));
    }

    // 5. Event pembersih sesi (opsional)
    try {
      const teks = fs.readFileSync(path.join(ROOT, 'db', 'event_sesi.sql'), 'utf8').replace(/^\s*--.*$/gm, '');
      for (const sql of teks.split(';').map((s) => s.trim()).filter(Boolean)) await k.query(sql);
      console.log('\nEVENT ev_bersihkan_sesi terpasang (butuh event_scheduler=ON agar berjalan).');
    } catch (e) {
      console.log('\nEVENT pembersih sesi dilewati (' + e.message + '). Tidak masalah: authService menolak dan menghapus sesi kedaluwarsa saat dibaca.');
    }

    if (gagal) { console.error('\nSeed selesai dengan ' + gagal + ' ketidakcocokan.'); process.exitCode = 1; }
    else console.log('\nSelesai. Berikutnya: npm start, lalu buka http://localhost:' + (process.env.PORT || 3001) + ' untuk membuat akun admin pertama.');
  } finally { await k.end(); }
}

main().catch((e) => {
  console.error(e.code === 'MODULE_NOT_FOUND' ? 'Paket mysql2 belum terpasang. Jalankan: npm install' : 'Seed gagal: ' + e.message);
  process.exit(1);
});
