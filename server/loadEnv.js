'use strict';
/*
 * Pemuat file .env tanpa dependensi (jalan di Node 18 ke atas).
 * Aturan: variabel yang sudah ada di lingkungan (mis. dari terminal) TIDAK ditimpa oleh .env.
 * Baris kosong dan baris berawalan # diabaikan; nilai boleh diberi tanda kutip; "export " di depan diabaikan.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function parse(teks) {
  const out = {};
  teks.split(/\r?\n/).forEach((baris) => {
    const m = baris.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) return;
    let v = m[2];
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1); // nilai berkutip: ambil apa adanya
    else v = v.replace(/\s+#.*$/, ''); // komentar di akhir baris, hanya untuk nilai tanpa kutip
    out[m[1]] = v;
  });
  return out;
}

function loadEnv(file) {
  const target = file || path.join(ROOT, '.env');
  let teks;
  try { teks = fs.readFileSync(target, 'utf8'); } catch (e) { return { dimuat: false, file: target }; }
  const nilai = parse(teks);
  Object.keys(nilai).forEach((k) => { if (process.env[k] === undefined) process.env[k] = nilai[k]; });
  return { dimuat: true, file: target, jumlah: Object.keys(nilai).length };
}

// Sembunyikan kata sandi saat URI ditampilkan di log
const samarkanUri = (uri) => String(uri).replace(/\/\/([^:@/]+):([^@/]*)@/, '//$1:***@');

module.exports = { loadEnv, parse, samarkanUri, ROOT };
