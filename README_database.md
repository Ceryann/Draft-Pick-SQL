# Database (MySQL)

Bagian ini dimiliki AI-A. Salin bagian "Database" ke `README.md`; sisanya (kamus data dan catatan serah-terima) untuk AI-B dan AI-C.

## Kebutuhan dan cara menjalankan

- MySQL **8.0.23 atau lebih baru** (CHECK, kolom `INVISIBLE`, collation `utf8mb4_0900_*`). Versi lama tidak didukung.
- Node.js 18+ dan paket `mysql2` (ditambahkan AI-B di `package.json`).

```bash
cp .env.example .env     # isi DB_USER dan DB_PASSWORD bila perlu
npm run seed             # membuat database draft_pick_sql, tabel, view, dan data master (bisa diulang dari nol)
npm run queries          # menjalankan db/queries.sql (padanan C, D, E, F versi Mongo)
npm run bersihkan        # mengosongkan data transaksi; master dan akun tetap
```

Skrip `package.json` yang dibutuhkan (ditambahkan AI-B):

```json
"seed": "node scripts/seed.js",
"queries": "node scripts/jalankan_sql.js db/queries.sql",
"bersihkan": "node scripts/jalankan_sql.js db/bersihkan_log.sql"
```

`npm run seed` ikut mengosongkan `pengguna` dan `sesi` (seperti versi Mongo). Hasil yang benar:
**133 hero, 6 role, 12 spell, 7 emblem, 4 format** (juga 4 server, 5 skin, 167 baris hero_role, 21 emblem_atribut, 72 langkah format).

## Keputusan desain

| Hal | Keputusan |
| --- | --- |
| Tabel | 19 tabel padanan koleksi + `draft_format_langkah` dan `emblem_atribut` (pecahan array) = 21 tabel, 3 view |
| PK | `_id VARCHAR(16)` `utf8mb4_bin` (huruf besar/kecil dibedakan). Semua `id_*` bertipe sama (syarat FK). `sesi._id` VARCHAR(64) |
| `punya_skin` | **Tanpa `_id`**: PK gabungan `(id_player, id_skin)` |
| Nama unik tanpa membedakan huruf | collation tabel `utf8mb4_0900_ai_ci`. Nama tim/turnamen unik per `id_pemilik`; nickname unik per tim |
| Pemilik NULL (data lama) | kolom turunan `INVISIBLE` `id_pemilik_kunci = IFNULL(id_pemilik,'')` agar `uq_tim_nama` dan `uq_turnamen_nama` tetap berlaku untuk data tanpa pemilik |
| Satu role Utama per hero | kolom turunan `INVISIBLE` `id_hero_utama` + `UNIQUE` (`uq_hero_role_utama`) |
| Hero unik per match | `UNIQUE (id_match, id_hero)`; Timeout (`id_hero` NULL) boleh banyak |
| Aturan `$or`/`$expr` | `CHECK`: `ck_match_pemenang`, `ck_action_hero_status`, `ck_action_detail_pick`, `ck_action_skin_pemain`, `ck_stat_menang`, `ck_turnamen_tanggal`, dll. |
| Jumlah langkah format = total_ban + total_pick | **Tidak dibuat trigger.** Lintas tabel tidak bisa `CHECK`, dan format hanya ditambah lewat seed. Seed memeriksanya, dan view `v_draft_format_tidak_konsisten` (harus kosong) bisa dicek kapan saja |
| FK | FK sungguhan menggantikan `cekReferensi()`. `RESTRICT` kecuali `ON DELETE CASCADE` untuk `match->team`, `match->draft_action`, `team->draft_action`, `draft_format->langkah`, `emblem->atribut`, `pengguna->sesi` |
| TTL sesi | `db/event_sesi.sql` (EVENT tiap jam, opsional, dipasang seed bila diizinkan). Tanpa itu `authService.sesiDari` sudah menolak dan menghapus sesi kedaluwarsa |
| Tanggal | `DATETIME(3)` berisi UTC. Koneksi harus `time_zone '+00:00'` |
| Boolean | `TINYINT(1)`: `aktif` di semua tabel dan `emblem_atribut.persen`. `aktif` NOT NULL DEFAULT 1 (di Mongo "tidak ada" berarti aktif; di sini selalu terisi) |
| Tambahan di luar Mongo | `uq_skin_hero_nama (id_hero, nama_skin)`; view `v_draft_format_tidak_konsisten` |

## Kamus data

Tipe `ID` = `VARCHAR(16) utf8mb4_bin`. `?` = boleh NULL (field opsional; dibuang dari JSON). Kolom di dalam tanda kurung siku tidak tampil di `SELECT *`.

| Tabel | Kolom | FK / catatan |
| --- | --- | --- |
| `pengguna` | `_id` ID, `username` VARCHAR(30), `nama` VARCHAR(60), `sandi_hash` VARCHAR(255), `peran` ENUM(admin,analis), `aktif`, `dibuat` DT, `terakhir_masuk`? DT | unik `uq_pengguna_username`; CHECK format username |
| `sesi` | `_id` VARCHAR(64), `id_pengguna`, `dibuat`, `kedaluwarsa` | FK pengguna (CASCADE) |
| `server` | `_id`, `nama_server` | unik `uq_server_nama` |
| `role` | `_id`, `nama_role` | unik `uq_role_nama` |
| `hero` | `_id`, `nama_hero`, `harga_bp`? INT, `aktif` | unik `uq_hero_nama` |
| `hero_role` | `_id`, `id_hero`, `id_role`, `jenis_role` ENUM(Utama,Sekunder), [`id_hero_utama`] | FK hero, role; unik `uq_hero_role`, `uq_hero_role_utama` |
| `hero_skin` | `_id`, `id_hero`, `nama_skin`, `tier` ENUM(Basic..Collector), `harga_diamond`? | FK hero; unik `uq_skin_hero_nama` |
| `spell` | `_id`, `nama_spell`, `cooldown_detik`, `level_unlock`, `deskripsi`? | unik `uq_spell_nama` |
| `emblem` | `_id`, `nama_emblem` | unik `uq_emblem_nama` |
| `emblem_atribut` | `id_emblem`, `urut` INT, `nama`, `nilai` DOUBLE, `persen` bool | PK `(id_emblem, urut)`; FK emblem (CASCADE) |
| `draft_format` | `_id`, `nama_format`, `kategori` ENUM(Ranked,Tournament,Scrim), `deskripsi`?, `durasi_giliran_detik` (5-300), `total_ban`, `total_pick`, `aktif` | unik `uq_format_nama` |
| `draft_format_langkah` | `id_format`, `turn` INT, `sisi` ENUM(BLUE,RED), `tipe` ENUM(BAN,PICK), `fase` | PK `(id_format, turn)`; FK draft_format (CASCADE) |
| `turnamen` | `_id`, `nama_turnamen`, `id_pemilik`?, `id_format`?, `tanggal_mulai`? DT, `tanggal_selesai`? DT, `aktif`, [`id_pemilik_kunci`] | FK pengguna, draft_format; unik `uq_turnamen_nama` |
| `tim_master` | `_id`, `nama_tim`, `id_pemilik`?, `singkatan`?, `aktif`, [`id_pemilik_kunci`] | FK pengguna; unik `uq_tim_nama` |
| `player` | `_id`, `nickname`, `id_tim`?, `id_server`?, `` `rank` ``? ENUM, `lane_utama`? ENUM, `aktif` | FK tim_master, server; unik `uq_player_tim_nickname` |
| `player_backup` | seperti `player` + `waktu_backup`? | tanpa FK, kosong |
| `player_hero_stat` | `_id`, `id_hero`, `id_player`, `total_match_hero`, `total_menang`, `mmr_hero` (0-5000) | FK hero, player; unik `uq_stat_hero_player` |
| `punya_skin` | `id_player`, `id_skin` | PK gabungan; FK player, hero_skin |
| `` `match` `` | `_id`, `id_format`, `id_pemilik`?, `id_turnamen`?, `nama_match`?, `id_seri`?, `bo`? (1/3/5/7), `tahap`?, `game_ke`?, `tanggal_match` DT, `status` ENUM(Terjadwal,Berlangsung,Selesai), `pemenang`? ENUM(BLUE,RED), `durasi_draft_detik`? | FK draft_format, pengguna, turnamen |
| `team` | `_id`, `id_match`, `id_tim_master`?, `nama_tim`, `warna_aksi` ENUM | FK match (CASCADE), tim_master; unik `uq_match_sisi` |
| `draft_action` | `_id`, `id_match`, `id_team`, `turn_number`, `tipe_aksi`, `status` ENUM(Selesai,Timeout), `id_hero`?, `id_player`?, `id_skin`?, `id_spell`?, `id_emblem`?, `lane`? ENUM, `durasi_detik`?, `waktu_aksi` DT | FK match, team (CASCADE), hero, player, hero_skin, spell, emblem; unik `uq_match_turn`, `uq_match_hero` |

View: `v_draft_board` (kolom persis seperti view Mongo: semua field langkah kecuali `id_team`/`waktu_aksi`, plus `hero, tim, sisi, pemain, skin, spell, emblem`), `v_hero_stats` (`_id, nama_hero, harga_bp, aktif, total_ban, total_pick, total_match, total_menang, avg_mmr, win_rate`; angka bertipe numerik), `v_draft_format_tidak_konsisten`. `v_match_lengkap` tidak dibuat; backend menyusunnya.

## Catatan untuk AI-B (backend)

- **Pengenal terlarang tanpa backtick:** `` `match` `` dan `` `rank` `` (kata kunci MySQL). `` `server` `` sebaiknya juga.
- **Driver `mysql2`:** `timezone: 'Z'`, `charset: 'utf8mb4'`, `decimalNumbers: true`, `SET time_zone='+00:00'` per koneksi. Jangan `SELECT *` pada tabel dengan kolom turunan (kolomnya disembunyikan, tetapi nama kolom eksplisit lebih aman).
- **Boolean:** ubah `aktif` dan `emblem_atribut.persen` menjadi `true/false`; buang semua `NULL` dari objek.
- **Error code:** `ER_DUP_ENTRY` (1062) -> 409; nama index ada di pesan (`for key 'tabel.uq_xxx'`; ambil bagian setelah titik). `PESAN_UNIK` perlu tambahan: `uq_match_hero`, `uq_match_turn`, `uq_match_sisi`, `uq_tim_nama`, `uq_turnamen_nama`, `uq_player_tim_nickname`, `uq_hero_nama`, `uq_role_nama`, `uq_server_nama`, `uq_spell_nama`, `uq_emblem_nama`, `uq_format_nama`, `uq_skin_hero_nama`, `uq_hero_role`, `uq_hero_role_utama`, `uq_stat_hero_player`, `uq_pengguna_username`. CHECK dilanggar = errno 3819 -> 422. FK: 1451 (masih dirujuk) -> 409, 1452 (rujukan tidak ada) -> 422.
- **`setupAdmin`:** sebelum admin pertama, `id_pemilik` NULL boleh; `updateMany ... WHERE id_pemilik IS NULL` menggantikan `$exists:false`.
- **`idBerikut`:** `SELECT _id FROM tabel ORDER BY CAST(SUBSTRING(_id, n+1) AS UNSIGNED) DESC LIMIT 1` (n = panjang awalan). Tabrakan PK ditangani dengan mengulang.
- **Urutan hapus:** FK `RESTRICT` pada `hero`, `hero_skin`, `player`, `tim_master`, `turnamen`, `pengguna` menolak hapus bila masih dirujuk, jadi urutan hapus anak-dulu di kode lama tetap perlu. `batalkanJadwal` di kode lama menghapus `match` dulu lalu `team`; sekarang aman karena `team` ikut terhapus lewat CASCADE.
- **`punya_skin`:** `INSERT INTO punya_skin (id_player, id_skin)` tanpa `_id`.
- **Array yang disusun ulang:** `draft_format.urutan` dari `draft_format_langkah ORDER BY turn` (field `turn, sisi, tipe, fase`); `emblem.atribut` dari `emblem_atribut ORDER BY urut` (field `nama, nilai, persen`, `persen` boolean).
- **Bug di versi Mongo (bukan di SQL):** `timService.tambahSkinPemain` memasukkan dokumen `punya_skin` tanpa `_id`, padahal validator mewajibkan `_id` bertipe string. Di MongoDB sungguhan driver akan membuat ObjectId dan insert ditolak validator (kode 121). Tes lolos karena `fakeDb` tidak memeriksa validator. Versi SQL tidak terkena karena PK-nya gabungan.

## Catatan untuk AI-C (analisis dan tes)

- `db/queries.sql` memuat padanan SQL semua pipeline di `analisisService.js` (F1a-F3c) yang bisa dijadikan acuan hasil. Win rate = menang / match yang pemenangnya dicatat; hanya match `Selesai`; langkah Timeout tidak dihitung.
- `v_hero_stats` mengembalikan angka numerik; `win_rate` dan `avg_mmr` NULL (dibuang dari JSON) bila belum ada statistik.
- Tes yang memakai `fakeDb`/`miniAggregate` tidak berlaku pada MySQL. Perlu pengganti (database uji MySQL atau tiruan `sql.js`).
- `db/data_master.js` murni (tanpa koneksi) dan bisa diuji langsung: `bangun()` mengembalikan baris per tabel.

## Yang diperiksa dan yang belum

Diperiksa (tanpa MySQL): `data_master.js` dijalankan di Node (133 hero, 6 role, 12 spell, 7 emblem, 4 format, 5 skin; tiap hero tepat satu role Utama; jumlah langkah tiap format = total_ban + total_pick); sintaks JS `seed.js` dan `jalankan_sql.js`; pemecah pernyataan SQL; kurung dan tanda kutip SQL seimbang.

**Belum dijalankan:** `schema.sql`, `seed.js`, `queries.sql`, `bersihkan_log.sql`, dan `event_sesi.sql` belum pernah dieksekusi pada MySQL (tidak ada server MySQL maupun paket `mysql2` di lingkungan pengembangan). Jalankan `npm run seed` lebih dulu dan perhatikan galat pertama; titik yang paling mungkin perlu penyesuaian: `REGEXP_LIKE` di CHECK `ck_pengguna_username`, kolom turunan `INVISIBLE`, dan `EXPLAIN` pada variabel `@id_*`.

Skrip migrasi data Mongo ke SQL (opsional di brief) tidak dikerjakan.
