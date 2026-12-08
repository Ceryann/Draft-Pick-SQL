# Catatan AI-B (Backend inti): serah terima ke AI-A dan AI-C

## Status verifikasi

**Belum pernah dijalankan di MySQL.** `express` dan `mysql2` asli juga belum dipakai: di lingkungan kerja tidak ada
MySQL dan paket tidak bisa dipasang.

Yang dijalankan, memakai **tiruan** `mysql2` (di atas SQLite) dan tiruan `express` dengan skema uji buatan sendiri:

| Uji | Hasil |
| --- | --- |
| Tes lama `draftService`, `timService`, `authService`, `ekstraService`, `akses` (diadaptasi, skema longgar) | 72 dari 75 lulus |
| Tes lama pemisahan peran HTTP (skema ketat: FK, CHECK, unique) | lulus |
| Alur HTTP: setup (data tanpa pemilik diserahkan), tim, match, draft, tutup, BO3, daftar/detail, CRUD master | lulus |
| `node server/server.js` hidup di port 3001 | ya (database tiruan) |

3 yang tidak lulus: 2 butuh `analisisService` (AI-C), 1 karena `akses.sebatas` sengaja berubah bentuk.
Tiruan dan tes adaptasi tidak disertakan (folder `test/` milik AI-C).

Yang **belum teruji** dan hanya bisa dibuktikan dengan MySQL asli: sintaks khas MySQL (`ON DUPLICATE KEY UPDATE`,
`FOR UPDATE`, window function), `typeCast` boolean, zona waktu `DATETIME`, nama kode galat, dan perilaku dua
permintaan bersamaan (deadlock, rebutan `_id`).

## Yang dibutuhkan dari AI-A (`schema.sql`, seed, `.env.example`)

- MySQL **8.0.16 atau lebih baru** (CHECK, CTE, window function).
- `match` dan `rank` adalah kata cadangan: pakai backtick.
- Semua tanggal `DATETIME(3)`, termasuk `turnamen.tanggal_mulai`/`tanggal_selesai` (bukan `DATE`).
- `TINYINT(1)`/`BOOLEAN` **hanya** untuk `aktif` dan `persen`, karena otomatis dibaca sebagai true/false.
- `sesi._id` butuh 64 karakter. Kolom id sebaiknya collation biner (`ascii_bin`), kolom nama `utf8mb4_0900_as_ci`.
- `punya_skin` punya `_id` `VARCHAR` (server mengisi `PS0001`, ...).
- `emblem_atribut(id_emblem, urut, nama, nilai, persen)`.
- **Jangan menambah kolom bantu** di tabel: banyak endpoint memakai `SELECT *` dan hasilnya langsung jadi JSON.
  Untuk `uq_hero_role_utama` pakai functional index.
- Wajib ada `UNIQUE (id_hero, id_player)` di `player_hero_stat` (upsert statistik bergantung padanya).
- Nama unique index (dipakai untuk pesan galat): `uq_match_hero`, `uq_match_turn`, `uq_match_sisi`, `uq_tim_nama`
  `(id_pemilik, nama_tim)`, `uq_turnamen_nama` `(id_pemilik, nama_turnamen)`, `uq_player_tim_nickname`,
  `uq_hero_nama`, `uq_role_nama`, `uq_server_nama`, `uq_spell_nama`, `uq_emblem_nama`, `uq_pengguna_username`,
  `uq_stat_hero_player`, `uq_punya_skin`.
- `v_draft_board` berkolom: `_id, id_match, turn_number, tipe_aksi, status, lane, durasi_detik, id_hero, id_player,
  id_skin, id_spell, id_emblem, hero, tim, sisi, pemain, skin, spell, emblem`.
- `turnamen.id_format`: pertimbangkan `ON DELETE SET NULL` (versi Mongo membolehkan menghapus format yang hanya
  dipakai turnamen).
- Variabel `.env`: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME=draft_pick_sql`, `PORT=3001`,
  `SESI_HARI`, `COOKIE_SECURE`, `TRUST_PROXY`, opsional `DB_POOL`, `COOKIE_NAME`.
- `package.json` baru berisi `seed` (`node scripts/seed.js`), `start`, `test`. Beri tahu bila perlu skrip lain.

## Antarmuka untuk AI-C

```js
const sql = require('./sql');
await sql.q(teksSql, params);              // array baris; NULL dibuang; boolean true/false; tanggal = Date
await sql.exec(teksSql, params);           // { affectedRows, insertId }; affectedRows = baris yang cocok
await sql.tx(async (t) => { await t.q(); await t.exec(); });
// Pembantu: sql.satu(r, ...), sql.ada(r, ...), sql.sisip(r, tabel, doc), sql.ubahBaris(r, tabel, id, set, kosongkan)
```

- `IN (?)` menerima array; array kosong tidak cocok dengan apa pun (juga pada `NOT IN`).
- `server/statistik.js` mengekspor `pasang(app, { db, h, angka, akses, wajibAnalis })`. Dipasang setelah
  `wajibAnalis` berlaku untuk `/api/stats`.
- `server/analisisService.js` mengekspor `analisisTim(id)`, `analisisTurnamen(id)`, `analisisPemain(id)`, dan
  boleh `init(db)`. Rutenya sudah ada di `server.js`.
- Selama kedua file itu belum ada, rute statistik dan analisis menjawab `501`.
- `akses.sebatas(ids, kolom)` kini mengembalikan `{ klausa, params }` untuk disisipkan ke `WHERE`.
  `idTimMilik`, `idPemainMilik`, `idMatchMilik`, `filterPemilik` tidak berubah.
- Untuk tes: setiap service menerima objek `{ q, exec, tx }` lewat `init()`; `buatApp(db, opsi)` juga.
  Galat data ganda sekarang `e.code === 'ER_DUP_ENTRY'` (dulu `11000`). `pastikanSkemaBo` sudah tidak ada.
- `draftService.ambilFormat(id)` dan `lengkapiFormat(daftar)` menyusun array `urutan`.

## Perbedaan yang disengaja dari versi Mongo

- Cookie sesi bernama `sid_sql` saat server dijalankan, karena cookie `localhost` dipakai bersama semua port.
- `tutupMatch` menolak penutupan ganda yang bersamaan, supaya statistik tidak terhitung dua kali.
- Operasi bertahap (hapus riwayat, ubah pemenang, ubah langkah beserta statistik) kini satu transaksi.
- `win_rate` di profil pemain tidak dikirim bila `total_match_hero` = 0 (versi Mongo membagi dengan nol).
- Sesi kedaluwarsa dibersihkan tiap jam (pengganti TTL index).

## Temuan di versi Mongo (dari membaca kode, tidak dijalankan, tidak diubah)

Memberi skin ke pemain tampaknya selalu ditolak: validator `punya_skin` mewajibkan `_id` bertipe string, sedangkan
`tambahSkinPemain` menyisipkan tanpa `_id` sehingga MongoDB mengisinya dengan ObjectId.
