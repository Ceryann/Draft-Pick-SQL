'use strict';
/*
 * data_master.js
 * Data master untuk seed MySQL. Array HERO, SPELL, EMBLEM, SKIN_LEGEND, dan definisi FORMAT disalin dari
 * db/draft_pick_mongo.js (versi Mongo) tanpa diubah; ID dibentuk dengan aturan yang sama (H001, SP01, E01, SK0001, F01).
 *
 * Modul ini murni (tanpa koneksi database): bangun() mengembalikan baris siap-insert per tabel, dan
 * scripts/seed.js yang memasukkannya ke MySQL. Hitungan yang diharapkan ada di JUMLAH_MASTER.
 *
 * Catatan sumber data (sama dengan versi Mongo):
 * - Hero (133 hero sampai Hirara, Juni 2026) dan role Utama/Sekunder dari daftar hero yang beredar (Joytify,
 *   esports.gg, Playnews); bisa sedikit berbeda dengan tampilan di dalam game. Koreksi lewat halaman Admin.
 * - Battle Spell (12) dan Emblem (7 set) mengikuti data game (mlbbhub.com, patch 2.1.90).
 * - harga_bp dan harga_diamond sengaja tidak diisi (NULL): tidak ada sumber yang konsisten.
 * - Skin: hanya 5 skin Legend yang terverifikasi.
 */

const pad = (n, w) => String(n).padStart(w, '0');

const SERVER = [
  { _id: 'S01', nama_server: 'Indonesia' },
  { _id: 'S02', nama_server: 'Malaysia' },
  { _id: 'S03', nama_server: 'Filipina' },
  { _id: 'S04', nama_server: 'Singapura' },
];

const ROLES = ['Tank', 'Fighter', 'Assassin', 'Mage', 'Marksman', 'Support'];
const idRole = (nama) => 'R' + pad(ROLES.indexOf(nama) + 1, 2);

// [nama, role utama, role sekunder (opsional)], urut berdasarkan tanggal rilis.
const HERO = [
  // 2016
  ['Miya', 'Marksman'], ['Balmond', 'Fighter'], ['Saber', 'Assassin'], ['Alice', 'Mage', 'Tank'],
  ['Nana', 'Mage', 'Support'], ['Tigreal', 'Tank', 'Support'], ['Alucard', 'Fighter', 'Assassin'], ['Karina', 'Assassin'],
  ['Akai', 'Tank', 'Support'], ['Franco', 'Tank', 'Support'], ['Bane', 'Fighter'], ['Bruno', 'Marksman'],
  ['Clint', 'Marksman'], ['Rafaela', 'Support'], ['Eudora', 'Mage'], ['Zilong', 'Fighter', 'Assassin'],
  ['Fanny', 'Assassin'], ['Layla', 'Marksman'], ['Minotaur', 'Tank', 'Support'], ['Lolita', 'Support', 'Tank'],
  ['Hayabusa', 'Assassin'], ['Freya', 'Fighter'], ['Gord', 'Mage'], ['Natalia', 'Assassin'],
  ['Kagura', 'Mage'], ['Chou', 'Fighter'], ['Sun', 'Fighter'],
  // 2017
  ['Alpha', 'Fighter'], ['Ruby', 'Fighter', 'Tank'], ['Yi Sun-shin', 'Assassin', 'Marksman'], ['Moskov', 'Marksman'],
  ['Johnson', 'Tank'], ['Cyclops', 'Mage'], ['Estes', 'Support'], ['Hilda', 'Fighter', 'Tank'],
  ['Aurora', 'Mage'], ['Lapu-Lapu', 'Fighter'], ['Vexana', 'Mage'], ['Roger', 'Fighter', 'Marksman'],
  ['Karrie', 'Marksman'], ['Gatotkaca', 'Tank', 'Fighter'], ['Harley', 'Mage', 'Assassin'], ['Irithel', 'Marksman'],
  ['Grock', 'Tank'], ['Argus', 'Fighter'], ['Odette', 'Mage'], ['Lancelot', 'Assassin'],
  ['Diggie', 'Support'], ['Hylos', 'Tank'], ['Zhask', 'Mage'], ['Helcurt', 'Assassin'], ['Pharsa', 'Mage'],
  // 2018
  ['Lesley', 'Marksman', 'Assassin'], ['Jawhead', 'Fighter'], ['Angela', 'Support'], ['Gusion', 'Assassin'],
  ['Valir', 'Mage'], ['Martis', 'Fighter'], ['Uranus', 'Tank'], ['Hanabi', 'Marksman'],
  ["Chang'e", 'Mage'], ['Kaja', 'Fighter', 'Support'], ['Selena', 'Assassin', 'Mage'], ['Aldous', 'Fighter'],
  ['Claude', 'Marksman'], ['Vale', 'Mage'], ['Leomord', 'Fighter'], ['Lunox', 'Mage'],
  ['Hanzo', 'Assassin'], ['Belerick', 'Tank'], ['Kimmy', 'Marksman', 'Mage'], ['Thamuz', 'Fighter'],
  ['Harith', 'Mage'], ['Minsitthar', 'Fighter'], ['Kadita', 'Mage', 'Assassin'],
  // 2019
  ['Faramis', 'Support', 'Mage'], ['Badang', 'Fighter'], ['Khufra', 'Tank', 'Support'], ['Granger', 'Marksman'],
  ['Guinevere', 'Fighter'], ['Esmeralda', 'Mage', 'Tank'], ['Terizla', 'Fighter'], ['X.Borg', 'Fighter'],
  ['Ling', 'Assassin'], ['Dyrroth', 'Fighter'], ['Lylia', 'Mage'], ['Baxia', 'Tank'],
  ['Masha', 'Fighter'], ['Wanwan', 'Marksman'], ['Silvanna', 'Fighter'],
  // 2020
  ['Cecilion', 'Mage'], ['Carmilla', 'Support'], ['Atlas', 'Tank', 'Support'], ['Popol and Kupa', 'Marksman'],
  ['Yu Zhong', 'Fighter'], ['Luo Yi', 'Mage'], ['Khaleed', 'Fighter'], ['Benedetta', 'Assassin'],
  ['Barats', 'Tank', 'Fighter'], ['Brody', 'Marksman'], ['Mathilda', 'Support', 'Assassin'],
  // 2021
  ['Yve', 'Mage'], ['Paquito', 'Fighter'], ['Gloo', 'Tank'], ['Beatrix', 'Marksman'],
  ['Phoveus', 'Fighter'], ['Natan', 'Marksman'], ['Aulus', 'Fighter'], ['Aamon', 'Assassin'],
  ['Valentina', 'Mage'], ['Edith', 'Tank', 'Marksman'], ['Floryn', 'Support'],
  // 2022
  ['Yin', 'Fighter'], ['Melissa', 'Marksman'], ['Xavier', 'Mage'], ['Julian', 'Fighter', 'Mage'],
  ['Fredrinn', 'Tank', 'Fighter'], ['Joy', 'Assassin'],
  // 2023
  ['Novaria', 'Mage'], ['Arlott', 'Fighter', 'Assassin'], ['Ixia', 'Marksman'], ['Nolan', 'Assassin'], ['Cici', 'Fighter'],
  // 2024
  ['Chip', 'Support', 'Tank'], ['Zhuxin', 'Mage'], ['Suyou', 'Assassin', 'Fighter'], ['Lukas', 'Fighter'],
  // 2025
  ['Kalea', 'Support', 'Fighter'], ['Zetian', 'Mage'], ['Obsidia', 'Marksman'], ['Sora', 'Fighter', 'Assassin'],
  // 2026
  ['Marcel', 'Support'], ['Hirara', 'Assassin'],
];
const idHero = (nama) => 'H' + pad(HERO.findIndex((h) => h[0] === nama) + 1, 3);

// Battle Spell (12): [nama, cooldown detik, level unlock, deskripsi] - data game, patch 2.1.90
const SPELL = [
  ['Execute', 90, 1, 'Damage true 100 (+10 x level hero) ditambah 13% HP yang hilang pada hero musuh. Cooldown berkurang 40% bila target mati.'],
  ['Retribution', 35, 1, 'Damage true 750 (+150 x level hero) ke creep atau minion. Wajib untuk jungler karena dibutuhkan untuk membeli item jungle.'],
  ['Inspire', 75, 5, 'Hingga 6 basic attack dalam 5 detik, attack speed dikali 1,5 dan batas attack speed naik menjadi 500%.'],
  ['Sprint', 75, 9, 'Movement speed +50% dan kebal slow selama 6 detik.'],
  ['Revitalize', 75, 11, 'Mata air penyembuh selama 4 detik, memulihkan 2,5% Max HP tiap 0,4 detik untuk sekutu di sekitarnya.'],
  ['Aegis', 75, 13, 'Perisai 750 (+90 x level hero) selama 5 detik.'],
  ['Petrify', 75, 15, 'Damage magic 100 (+15 x level hero) ke musuh sekitar, membatu 0,8 detik lalu slow 50% selama 0,8 detik.'],
  ['Purify', 90, 17, 'Hapus semua debuff (kecuali Suppression), kebal kontrol dan movement speed +15% selama 1,2 detik.'],
  ['Flameshot', 50, 19, 'Tembakan api ke arah target yang mendorong mundur musuh dan memberi damage magic sesuai jarak.'],
  ['Flicker', 120, 21, 'Blink sejauh jarak tetap lalu mendapat Physical dan Magic Defense tambahan 5 (+1 x level hero) selama 1 detik.'],
  ['Vengeance', 75, 23, 'Selama 3 detik, damage yang diterima berkurang 35% dan 25% dari damage yang diterima dipantulkan sebagai damage magic.'],
  ['Arrival', 75, 25, 'Setelah channel 3 detik, teleport ke turret, base, minion, atau trap sekutu dan mendapat movement speed +60% yang menurun dalam 3 detik.'],
];

// Emblem (7 set): atribut dasar tiap set - [nama atribut, nilai, persen?]
const EMBLEM = [
  ['Common', [['Hybrid Regen', 12], ['HP', 275], ['Adaptive Attack', 22]]],
  ['Tank', [['HP', 500], ['Hybrid Defense', 10], ['HP Regen', 4]]],
  ['Assassin', [['Adaptive Penetration', 14], ['Adaptive Attack', 10], ['Movement Speed', 3, true]]],
  ['Mage', [['Magic Power', 30], ['Cooldown Reduction', 5, true], ['Magic Penetration', 8]]],
  ['Fighter', [['Hybrid Lifesteal', 10, true], ['Adaptive Attack', 16], ['Hybrid Defense', 8]]],
  ['Support', [['Healing Effect', 12, true], ['Cooldown Reduction', 10, true], ['Movement Speed', 6, true]]],
  ['Marksman', [['Attack Speed', 15, true], ['Adaptive Attack', 16], ['Adaptive Penetration', 10, true]]],
];

// Format pertandingan: urutan langkah disimpan sebagai data (di MySQL: tabel draft_format_langkah)
function susun(...fase) {
  const out = [];
  fase.forEach(([nama, tipe, pola]) => {
    for (const c of pola) out.push({ turn: out.length + 1, sisi: c === 'B' ? 'BLUE' : 'RED', tipe, fase: nama });
  });
  return out;
}
const POLA_PICK = 'BRRBBRRBBR'; // 10 pick: B, R-R, B-B, R-R, B-B, R

const FORMAT = [
  {
    _id: 'F01', nama_format: 'Ranked Legend', kategori: 'Ranked',
    deskripsi: '3 ban per tim, lalu 5 pick per tim. Contoh urutan untuk rank Legend.',
    durasi_giliran_detik: 30,
    urutan: susun(['Ban', 'BAN', 'BRBRBR'], ['Pick', 'PICK', POLA_PICK]),
  },
  {
    _id: 'F02', nama_format: 'Ranked Mythic', kategori: 'Ranked',
    deskripsi: '5 ban per tim (bergantian), lalu 5 pick per tim. Contoh urutan untuk rank Mythic ke atas.',
    durasi_giliran_detik: 30,
    urutan: susun(['Ban', 'BAN', 'BRBRBRBRBR'], ['Pick', 'PICK', POLA_PICK]),
  },
  {
    _id: 'F03', nama_format: 'Tournament', kategori: 'Tournament',
    deskripsi: 'Dua fase ban dan dua fase pick: ban 1, pick 1, ban 2, pick 2. 5 ban dan 5 pick per tim.',
    durasi_giliran_detik: 30,
    urutan: susun(
      ['Ban 1', 'BAN', 'BRBRBR'], ['Pick 1', 'PICK', 'BRRBBR'],
      ['Ban 2', 'BAN', 'RBRB'], ['Pick 2', 'PICK', 'RBBR']
    ),
  },
  {
    _id: 'F04', nama_format: 'Scrim Latihan', kategori: 'Scrim',
    deskripsi: 'Format santai untuk latihan: 3 ban per tim dan waktu giliran lebih panjang.',
    durasi_giliran_detik: 60,
    urutan: susun(['Ban', 'BAN', 'BRBRBR'], ['Pick', 'PICK', POLA_PICK]),
  },
].map((f) => Object.assign(f, {
  total_ban: f.urutan.filter((u) => u.tipe === 'BAN').length,
  total_pick: f.urutan.filter((u) => u.tipe === 'PICK').length,
  aktif: true,
}));

// Jumlah baris master yang harus ada setelah seed (kriteria selesai AI-A)
const JUMLAH_MASTER = {
  server: 4, role: 6, hero: 133, hero_role: null, spell: 12, emblem: 7, emblem_atribut: 21,
  draft_format: 4, draft_format_langkah: null,
};

// Baris siap-insert per tabel. Boolean dikirim sebagai 1/0.
function bangun() {
  const hero = HERO.map((h, i) => ({ _id: 'H' + pad(i + 1, 3), nama_hero: h[0], aktif: 1 }));

  const hero_role = [];
  HERO.forEach((h, i) => {
    const id = 'H' + pad(i + 1, 3);
    hero_role.push({ _id: 'HR' + pad(hero_role.length + 1, 4), id_hero: id, id_role: idRole(h[1]), jenis_role: 'Utama' });
    if (h[2]) hero_role.push({ _id: 'HR' + pad(hero_role.length + 1, 4), id_hero: id, id_role: idRole(h[2]), jenis_role: 'Sekunder' });
  });

  const emblem = EMBLEM.map((e, i) => ({ _id: 'E' + pad(i + 1, 2), nama_emblem: e[0] }));
  const emblem_atribut = [];
  EMBLEM.forEach((e, i) => e[1].forEach((a, urut) => emblem_atribut.push({
    id_emblem: 'E' + pad(i + 1, 2), urut: urut + 1, nama: a[0], nilai: a[1], persen: a[2] ? 1 : 0,
  })));

  const draft_format_langkah = [];
  FORMAT.forEach((f) => f.urutan.forEach((u) => draft_format_langkah.push({ id_format: f._id, turn: u.turn, sisi: u.sisi, tipe: u.tipe, fase: u.fase })));

  return {
    server: SERVER.map((s) => Object.assign({}, s)),
    role: ROLES.map((r, i) => ({ _id: 'R' + pad(i + 1, 2), nama_role: r })),
    hero,
    hero_role,
    spell: SPELL.map((s, i) => ({ _id: 'SP' + pad(i + 1, 2), nama_spell: s[0], cooldown_detik: s[1], level_unlock: s[2], deskripsi: s[3] })),
    emblem,
    emblem_atribut,
    draft_format: FORMAT.map((f) => ({
      _id: f._id, nama_format: f.nama_format, kategori: f.kategori, deskripsi: f.deskripsi,
      durasi_giliran_detik: f.durasi_giliran_detik, total_ban: f.total_ban, total_pick: f.total_pick, aktif: 1,
    })),
    draft_format_langkah,
  };
}

module.exports = { bangun, JUMLAH_MASTER, HERO, ROLES, SPELL, EMBLEM, FORMAT };
