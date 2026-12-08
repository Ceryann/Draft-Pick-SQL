# Draft Pick Simulator (Versi MySQL)

Migrasi aplikasi web **Draft Pick Simulator (Mobile Legends)** dari MongoDB ke **MySQL 8**, dengan fitur, antarmuka (`public/`), dan kontrak JSON API yang sama. Berjalan di port bawaan `3001` agar dapat berdampingan dengan versi MongoDB.

---

## Database (MySQL)

### Kebutuhan dan cara menjalankan

- MySQL **8.0.23 atau lebih baru** (CHECK, kolom `INVISIBLE`, collation `utf8mb4_0900_*`). Versi lama tidak didukung.
- Node.js 18+ dan paket `mysql2` (dan `express`).

```bash
cp env.example .env      # isi DB_USER dan DB_PASSWORD bila perlu
npm run seed             # membuat database draft_pick_sql, tabel, view, dan data master (bisa diulang dari nol)
npm start                # menjalankan server pada http://localhost:3001
```

> Catatan: skrip database milik AI-A (`db/schema.sql`, `db/data_master.js`, `scripts/seed.js`, `db/bersihkan_log.sql`) belum terpasang di repositori ini; lihat [README_database.md](file:///C:/wamp64/www/draft-pick-sql/README_database.md) dan [queries.sql](file:///C:/wamp64/www/draft-pick-sql/queries.sql) untuk rincian desain skema dan padanan query.

---

## Tes

Seluruh pengujian menggunakan `node:test` bawaan Node.js 18+ dan dijalankan terhadap **MySQL sungguhan** pada database terpisah (`draft_pick_sql_test`) agar tidak menyentuh database aplikasi (`draft_pick_sql`).

### Cara menjalankan

1. Pastikan server MySQL 8.0.23+ berjalan dan file `.env` (atau variabel lingkungan) sudah dikonfigurasi.
2. Jalankan seluruh suite tes:

```bash
npm test
```

3. Atau jalankan file tes tertentu secara terpisah:

```bash
node --test test/analisisService.test.js
node --test test/statistik.test.js
```

Mekanisme isolasi tes (`test/dbTest.js`):
- `TEST_DB_NAME` (bawaan `draft_pick_sql_test`) diset ke `DB_NAME` sebelum `.env` dimuat, sehingga database utama `draft_pick_sql` tidak tersentuh.
- Mengambil kunci MySQL (`GET_LOCK`) per file tes agar eksekusi paralel bawaan `node --test` tidak saling menimpa isi tabel.
- Jika `db/schema.sql` tersedia, skema database tes dibuat langsung dari file tersebut; jika belum tersedia, `test/dbTest.js` memakai DDL cadangan yang disusun sesuai spesifikasi di `README_database.md` dan `CATATAN_AI-B.md`.
- Seluruh tabel dikosongkan (`DELETE FROM ...` berurutan dari anak ke induk) di antara setiap kasus uji.

### Tabel konfigurasi tes

| Variabel | Bawaan | Fungsi |
| :--- | :--- | :--- |
| `DB_HOST` | `127.0.0.1` | Host server MySQL |
| `DB_PORT` | `3006` | Port server MySQL |
| `DB_USER` | `root` | Pengguna MySQL (harus punya hak `CREATE`/`DROP DATABASE` untuk `TEST_DB_NAME`) |
| `DB_PASSWORD` | _(kosong)_ | Kata sandi pengguna MySQL |
| `TEST_DB_NAME` | `draft_pick_sql_test` | Nama database khusus pengujian (dibuat ulang per file tes) |

### Daftar file tes (`test/`)

| File | Cakupan |
| :--- | :--- |
| `test/dbTest.js` | Pengelola koneksi, `GET_LOCK`, pembuatan ulang `draft_pick_sql_test`, pembersihan tabel |
| `test/dataAnalisis.js` | Data skenario analisis & angka hitungan tangan (setara versi MongoDB) |
| `test/analisisService.test.js` | `persen`, `analisisTim`, `analisisTurnamen`, `analisisPemain`, dan guard SQL injection |
| `test/statistik.test.js` | Endpoint HTTP `/api/stats/*` (`ringkasan`, `hero`, `spell`, `emblem`, `winrate`, `bulanan` UTC+7, `durasi`), isolasi pemilik, `v_hero_stats` |
| `test/draftService.test.js` | Pembuatan match, jadwal, batal match/jadwal, hapus riwayat, aksi draft, koreksi, tutup match, statistik pemain-hero, seri BO |
| `test/timService.test.js` | `parseRoster`, CRUD tim, tempel pemain massal (termasuk simulasi balapan `ER_DUP_ENTRY`), CRUD pemain & turnamen |
| `test/akses.test.js` | Keunikan nama tim/turnamen per pemilik, isolasi akses 404, data yatim tanpa pemilik, `sebatas`, `winrateHero` |
| `test/authService.test.js` | Hash scrypt, validasi username/sandi, `setupAdmin`, login & lockout 5 menit, sesi & perpanjangan, ganti sandi, CRUD pengguna, cookie & middleware |
| `test/ekstraService.test.js` | `setPemenang` dan sinkronisasi ulang `player_hero_stat` |
| `test/roleAccess.test.js` | Pemisahan peran HTTP (`admin` vs `analis` vs `register`), referensi (`/api/formats`, `/api/emblems`, `/api/heroes`), dan detail match (`v_draft_board`) |

### Catatan apa yang sudah dan belum diuji

- **Sudah diuji di MySQL 8.4.7 sungguhan (`draft_pick_sql_test`)**:
  - Seluruh 85 kasus uji di 8 file `test/*.test.js` (logika service, query SQL di `analisisService.js`, `statistik.js`, `draftService.js`, `timService.js`, `authService.js`, `ekstraService.js`, `akses.js`, `server.js`, `rutaUx.js`, constraint `UNIQUE`/`CHECK`/`FK`, serta view `v_draft_board` dan `v_hero_stats`).
- **Belum teruji**:
  - `db/schema.sql`, `scripts/seed.js`, dan `db/queries.sql` asli milik AI-A belum berada di repositori saat pengujian dijalankan (pengujian memakai DDL cadangan di `test/dbTest.js` yang disusun dari `README_database.md` dan `CATATAN_AI-B.md`).
  - Rendering visual frontend di browser langsung dengan backend SQL.

---

## Pengecekan Frontend (`public/*.js`) & Temuan Lintas AI

Hasil penelusuran seluruh pemanggilan `api(...)` dan pembacaan field pada `public/app.js`, `public/ux.js`, dan `public/polish.js`:

1. **Keselarasan endpoint dan field**:
   - Seluruh endpoint `/api/auth/*`, `/api/pengguna*`, `/api/master/*`, `/api/heroes*`, `/api/roles`, `/api/servers`, `/api/spells`, `/api/emblems`, `/api/lanes`, `/api/formats`, `/api/players*`, `/api/tim*`, `/api/turnamen*`, `/api/matches*`, `/api/skins`, `/api/stats/*`, dan `/api/analisis/*` cocok antara `public/*.js` dan `server/*.js` (termasuk field `_id` & `n` di `/api/stats/ringkasan -> per_lane`, `_id` & `jumlah` di `/api/stats/bulanan`, dan seluruh properti `analisisTim`, `analisisTurnamen`, `analisisPemain`).
2. **Selisih / temuan untuk AI-B dan AI-A**:
   - **Konflik skema `punya_skin._id` (AI-A vs AI-B)**: `server/timService.js` (`tambahSkinPemain`) menyisipkan kolom `_id` (`PS0001`, ...) sesuai `CATATAN_AI-B.md`, sedangkan `README_database.md` (AI-A) mendefinisikan `punya_skin` tanpa kolom `_id` dengan PK gabungan `(id_player, id_skin)`. Jika `schema.sql` mengikuti `README_database.md`, `POST /api/players/:id/skins` akan gagal (`Unknown column '_id'`). Perlu disepakati salah satu sebelum menjalankan aplikasi penuh.
   - **Tampilan `win_rate` di profil pemain saat `total_match_hero = 0`**: `server/server.js` (`GET /api/players/:id`) sengaja tidak mengirim field `win_rate` ketika `total_match_hero === 0` (terjadi setelah riwayat match dihapus / pemenang dikosongkan), sedangkan `public/app.js` dan `public/ux.js` tetap merender `${s.win_rate}%`, yang akan tampil sebagai `undefined%` di layar.
   - **Penghapusan `harga_bp` / `harga_diamond` di Admin**: `ambilField` di `server/server.js` mengabaikan nilai kosong (`''` / `null`), sehingga mengosongkan harga hero/skin yang sebelumnya sudah terisi tidak mengubah nilainya menjadi `NULL` (perilaku sama dengan versi MongoDB).
