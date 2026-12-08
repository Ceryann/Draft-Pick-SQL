'use strict';
/* Draft Pick Simulator - frontend (HTML + Bootstrap + JavaScript biasa). Semua data berasal dari API. */

const app = document.getElementById('app');
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const warna = (s) => (s === 'BLUE' ? 'blue' : 'red');
const fmtTgl = (d) => new Date(d).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDurasi = (s) => (s == null ? '-' : Math.floor(s / 60) + 'm ' + (s % 60) + 'd');
// Warna avatar hero: pasangan gradien yang selaras dengan tema aurora ungu
const PALET = [
  'linear-gradient(145deg,#818cf8,#4338ca)', 'linear-gradient(145deg,#38bdf8,#6366f1)', 'linear-gradient(145deg,#2dd4bf,#0f766e)', 'linear-gradient(145deg,#fbbf24,#c2410c)',
  'linear-gradient(145deg,#f472b6,#a21caf)', 'linear-gradient(145deg,#a78bfa,#6d28d9)', 'linear-gradient(145deg,#4ade80,#047857)', 'linear-gradient(145deg,#fb923c,#be123c)',
];
const warnaHero = (nama) => PALET[[...String(nama)].reduce((a, c) => a + c.charCodeAt(0), 0) % PALET.length];
// Keterangan tambahan satu pick: pemain, lane, skin, battle spell, emblem
const infoPick = (a) => [a.pemain, a.lane, a.skin, a.spell, a.emblem && a.emblem + ' emblem'].filter(Boolean).map(esc).join(' · ');

let pengguna = null; // akun yang sedang masuk: { _id, username, nama, peran }
const admin_ = () => Boolean(pengguna) && pengguna.peran === 'admin';

async function api(url, opt = {}) {
  const r = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt, opt.body ? { body: JSON.stringify(opt.body) } : {}));
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Sesi habis di tengah pemakaian: kembali ke layar masuk. Rute /api/auth/* menangani 401-nya sendiri (salah sandi, dsb.).
    if (r.status === 401 && !url.startsWith('/api/auth/')) { pengguna = null; perbaruiNav(); layarMasuk(false, 'Sesi Anda berakhir. Silakan masuk lagi.'); const e = new Error(''); e.status = 401; throw e; }
    const e = new Error(data.galat || 'Permintaan gagal (' + r.status + ')'); e.status = r.status; throw e;
  }
  return data;
}
// Pengumuman untuk pembaca layar (elemen #pengumuman ada di index.html)
const umumkan = (teks) => { const el = $('#pengumuman'); if (el) el.textContent = teks; };
function toast(pesan, jenis = 'danger') {
  if (!pesan) return; // galat sesi berakhir sudah ditangani layar masuk
  const el = document.createElement('div');
  el.className = 'toast align-items-center text-bg-' + jenis + ' border-0';
  el.innerHTML = '<div class="d-flex"><div class="toast-body">' + esc(pesan) + '</div><button class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>';
  $('#toasts').appendChild(el);
  const t = new bootstrap.Toast(el, { delay: jenis === 'danger' ? 6000 : 3000 });
  el.addEventListener('hidden.bs.toast', () => el.remove());
  t.show();
}

// Visual urutan langkah satu format
function urutanHtml(urutan) {
  let out = '<div class="urutan">', fase = null;
  urutan.forEach((u) => {
    const baru = fase !== null && u.fase !== fase;
    fase = u.fase;
    out += '<span class="chip ' + (u.sisi === 'BLUE' ? 'b' : 'r') + (u.tipe === 'BAN' ? ' ban' : '') + (baru ? ' sep' : '') + '" title="' + esc(u.turn + '. ' + u.fase + ' - ' + u.sisi) + '">' + (u.tipe === 'BAN' ? 'B' : 'P') + '</span>';
  });
  return out + '</div>';
}
const legendaUrutan = '<div class="small text-secondary mt-1"><span class="chip b d-inline-flex" style="width:14px;height:14px"></span> Blue &nbsp;<span class="chip r d-inline-flex" style="width:14px;height:14px"></span> Red &nbsp;· <b>B</b> (dicoret) = Ban, <b>P</b> = Pick</div>';

// ===================== ROUTER =====================
let bersihkan = null; // dipanggil saat pindah halaman (hentikan timer)
const rute = [
  [/^#\/?$/, beranda], [/^#\/setup$/, setup], [/^#\/draft\/([\w-]+)$/, draft],
  [/^#\/ringkasan\/([\w-]+)$/, ringkasan], [/^#\/lengkapi\/([\w-]+)$/, lengkapi], [/^#\/riwayat$/, riwayat], [/^#\/match\/([\w-]+)$/, detailMatch],
  [/^#\/pemain$/, daftarPemain], [/^#\/pemain\/([\w-]+)$/, profilPemain], [/^#\/admin$/, admin],
  [/^#\/akun$/, halamanAkun], [/^#\/pengguna$/, halamanPengguna],
  [/^#\/tim$/, daftarTim], [/^#\/tim\/([\w-]+)$/, rosterTim], [/^#\/turnamen$/, halamanTurnamen],
  [/^#\/analisis(?:\/(tim|turnamen|pemain)(?:\/([\w-]+))?)?$/, halamanAnalisis],
];
const RUTE_ADMIN = new Set(['admin', 'pengguna']);
const RUTE_ANALIS = new Set(['setup', 'draft', 'ringkasan', 'lengkapi', 'riwayat', 'match', 'pemain', 'tim', 'turnamen', 'analisis']);
async function navigasi() {
  if (bersihkan) { bersihkan(); bersihkan = null; }
  const hash = location.hash || '#/';
  const nav = hash.split('/')[1] || 'beranda';
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (nav === 'draft' || nav === 'ringkasan' ? 'setup' : nav === 'match' || nav === 'lengkapi' ? 'riwayat' : nav || 'beranda')));
  for (const [re, fn] of rute) {
    const m = hash.match(re);
    if (m) {
      if (admin_() && RUTE_ANALIS.has(nav)) {
        app.innerHTML = `<div class="alert alert-warning"><b>Akses dibatasi.</b> Akun <b>admin</b> hanya mengelola data master dan pengguna, serta tidak dapat menjalankan simulasi atau rekap pertandingan. Gunakan akun <b>analis</b> untuk fitur ini.</div>
          <a class="btn btn-info" href="#/admin">Buka Data Master</a> <a class="btn btn-outline-secondary ms-2" href="#/">Beranda</a>`;
        return;
      }
      if (!admin_() && RUTE_ADMIN.has(nav)) {
        app.innerHTML = '<div class="alert alert-danger">Halaman ini khusus admin.</div><a class="btn btn-outline-secondary" href="#/">Kembali</a>';
        return;
      }
      app.innerHTML = '<div class="text-center text-secondary py-5"><div class="spinner-border"></div></div>';
      try { await fn(...m.slice(1)); } catch (e) { if (e.status === 401) return; app.innerHTML = '<div class="alert alert-danger">' + esc(e.message) + '</div><a class="btn btn-outline-secondary" href="#/">Kembali</a>'; }
      return;
    }
  }
  app.innerHTML = '<div class="alert alert-warning">Halaman tidak ditemukan.</div>';
}
window.addEventListener('hashchange', () => { if (pengguna) navigasi(); });
window.addEventListener('load', mulaiAplikasi);

// ===================== AUTENTIKASI (tahap 5) =====================
// Navbar: sembunyikan menu saat belum masuk; admin hanya melihat menu master & pengguna, analis melihat simulasi & rekap.
function perbaruiNav() {
  $('#menu').classList.toggle('d-none', !pengguna);
  document.body.classList.toggle('belum-masuk', !pengguna);
  $$('[data-admin]').forEach((el) => { el.hidden = !admin_(); });
  $$('[data-analis]').forEach((el) => { el.hidden = !pengguna || admin_(); });
  if (pengguna) { $('#akun-nama').textContent = pengguna.nama; $('#akun-peran').textContent = pengguna.peran; }
}
async function mulaiAplikasi() {
  $('#btn-keluar').addEventListener('click', keluar);
  perbaruiNav(); // keadaan awal: belum masuk
  try {
    const st = await api('/api/auth/status');
    if (st.perlu_setup) return layarMasuk(true);
    const r = await api('/api/auth/saya');
    pengguna = r.pengguna;
    perbaruiNav();
    navigasi();
  } catch (e) {
    if (e.status === 401) layarMasuk(false);
    else app.innerHTML = '<div class="alert alert-danger">' + esc(e.message) + '</div>';
  }
}
async function keluar() {
  try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch (e) { /* tetap keluar di sisi layar */ }
  pengguna = null;
  location.replace('index.html');
}

// Layar masuk / daftar akun analis, atau setup akun admin pertama bila database belum punya pengguna.
function layarMasuk(setup, pesan, mode = 'login') {
  if (bersihkan) { bersihkan(); bersihkan = null; }
  const daftar = !setup && mode === 'register';
  const tampilFormPanjang = setup || daftar;
  document.title = (setup ? 'Setup' : daftar ? 'Daftar akun' : 'Masuk') + ' · Draft Pick Simulator';
  app.innerHTML = `
    <div class="kartu-masuk">
      ${setup ? '' : `<ul class="nav nav-tabs nav-fill mb-3" role="tablist">
        <li class="nav-item"><button type="button" class="nav-link${daftar ? '' : ' active'}" data-mode="login">Masuk</button></li>
        <li class="nav-item"><button type="button" class="nav-link${daftar ? ' active' : ''}" data-mode="register">Daftar akun</button></li>
      </ul>`}
      <h1 class="mb-1">${setup ? 'Buat akun admin' : daftar ? 'Daftar akun analis' : 'Masuk'}</h1>
      <p class="text-secondary small mb-3">${setup
        ? 'Belum ada akun. Akun pertama ini menjadi <b>admin</b>: mengelola data master (hero, spell, skin, format) dan akun analis. Simulasi serta rekap pertandingan dijalankan dengan akun <b>analis</b>.'
        : daftar
          ? 'Buat akun <b>analis</b> untuk mencatat tim, turnamen, simulasi draft, dan analisis pertandingan.'
          : 'Masuk untuk membuka aplikasi sesuai peran akun Anda.'}</p>
      ${pesan ? '<div class="alert alert-warning py-2 small" role="alert">' + esc(pesan) + '</div>' : ''}
      <div id="galat-masuk" class="alert alert-danger py-2 small d-none" role="alert"></div>
      <form id="form-masuk" novalidate>
        <div class="mb-3"><label class="form-label small mb-1" for="f-user">Username</label>
          <input class="form-control" id="f-user" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="30" autofocus>
          ${tampilFormPanjang ? '<div class="form-text">3-30 karakter: huruf kecil, angka, titik, garis bawah, atau strip.</div>' : ''}</div>
        ${tampilFormPanjang ? '<div class="mb-3"><label class="form-label small mb-1" for="f-nama">Nama tampilan <span class="text-secondary">(opsional)</span></label><input class="form-control" id="f-nama" name="nama" autocomplete="name" maxlength="60"></div>' : ''}
        <div class="mb-3"><label class="form-label small mb-1" for="f-sandi">Sandi</label>
          <input class="form-control" id="f-sandi" name="sandi" type="password" autocomplete="${tampilFormPanjang ? 'new-password' : 'current-password'}" required maxlength="128">
          ${tampilFormPanjang ? '<div class="form-text">Minimal 8 karakter.</div>' : ''}</div>
        ${tampilFormPanjang ? '<div class="mb-3"><label class="form-label small mb-1" for="f-ulang">Ulangi sandi</label><input class="form-control" id="f-ulang" name="ulang" type="password" autocomplete="new-password" required maxlength="128"></div>' : ''}
        <button class="btn btn-info w-100" type="submit">${setup ? 'Buat akun dan masuk' : daftar ? 'Daftar dan masuk' : 'Masuk'}</button>
      </form>
    </div>`;
  $$('[data-mode]', app).forEach((b) => b.addEventListener('click', () => layarMasuk(false, null, b.dataset.mode)));
  const f = $('#form-masuk'), galat = $('#galat-masuk');
  const tampilGalat = (t) => { galat.textContent = t; galat.classList.remove('d-none'); };
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    galat.classList.add('d-none');
    if (tampilFormPanjang && f.sandi.value !== f.ulang.value) return tampilGalat('Kedua sandi tidak sama.');
    const tombol = $('button[type=submit]', f); tombol.disabled = true;
    try {
      const body = { username: f.username.value, sandi: f.sandi.value };
      if (tampilFormPanjang) body.nama = f.nama.value;
      const endpoint = setup ? '/api/auth/setup' : daftar ? '/api/auth/register' : '/api/auth/login';
      const r = await api(endpoint, { method: 'POST', body });
      pengguna = r.pengguna; perbaruiNav();
      document.title = 'Draft Pick Simulator';
      if (setup && r.diserahkan) toast(r.diserahkan + ' data lama diserahkan ke akun ini.', 'success');
      if (daftar) toast('Akun analis berhasil dibuat.', 'success');
      navigasi();
    } catch (e) {
      tombol.disabled = false;
      if (setup && e.status === 409) return layarMasuk(false, e.message); // setup sudah dilakukan orang lain
      tampilGalat(e.message);
      f.sandi.value = ''; if (f.ulang) f.ulang.value = ''; f.sandi.focus();
    }
  });
}

// Akun saya: info dan ganti sandi
async function halamanAkun() {
  app.innerHTML = `
    <h2 class="h4">Akun saya</h2>
    <p class="text-secondary">Masuk sebagai <b>${esc(pengguna.nama)}</b> (${esc(pengguna.username)}), peran <b>${esc(pengguna.peran)}</b>.
      ${admin_() ? 'Sebagai admin Anda mengelola data master dan akun pengguna, serta tidak menjalankan simulasi atau rekap pertandingan.' : 'Anda hanya melihat tim, turnamen, match, dan statistik milik Anda sendiri.'}</p>
    <div class="card" style="max-width:460px"><div class="card-body">
      <h5 class="card-title">Ganti sandi</h5>
      <form id="form-sandi" class="vstack gap-2">
        <input class="visually-hidden" name="username" autocomplete="username" value="${esc(pengguna.username)}" tabindex="-1" aria-hidden="true">
        <div><label class="form-label small mb-0" for="s-lama">Sandi lama</label><input class="form-control" id="s-lama" name="lama" type="password" autocomplete="current-password" required maxlength="128"></div>
        <div><label class="form-label small mb-0" for="s-baru">Sandi baru</label><input class="form-control" id="s-baru" name="baru" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></div>
        <div><label class="form-label small mb-0" for="s-ulang">Ulangi sandi baru</label><input class="form-control" id="s-ulang" name="ulang" type="password" autocomplete="new-password" required maxlength="128"></div>
        <div class="form-text">Setelah diganti, perangkat lain yang sedang masuk dengan akun ini otomatis keluar.</div>
        <button class="btn btn-info align-self-start">Simpan sandi</button>
      </form></div></div>`;
  $('#form-sandi').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    if (f.baru.value !== f.ulang.value) return toast('Kedua sandi baru tidak sama.');
    try {
      const r = await api('/api/auth/sandi', { method: 'POST', body: { sandi_lama: f.lama.value, sandi_baru: f.baru.value } });
      f.reset();
      toast('Sandi diganti.' + (r.sesi_lain_dicabut ? ' ' + r.sesi_lain_dicabut + ' perangkat lain dikeluarkan.' : ''), 'success');
    } catch (e) { toast(e.message); }
  });
}

// Kelola pengguna (admin)
async function halamanPengguna() {
  if (!admin_()) throw new Error('Halaman ini khusus admin.');
  const daftar = await api('/api/pengguna');
  const tgl = (d) => (d ? fmtTgl(d) : '-');
  app.innerHTML = `
    <h2 class="h4">Pengguna</h2>
    <p class="text-secondary small">Setiap analis hanya melihat data miliknya sendiri. Tidak ada pendaftaran terbuka: akun dibuat di sini. Menonaktifkan akun, mengubah peran, atau mereset sandi langsung mengeluarkan akun itu dari semua perangkat.</p>
    <form id="form-pengguna" class="row g-2 mb-4 align-items-end">
      <div class="col-md-2"><label class="form-label small mb-0">Username</label><input class="form-control form-control-sm" name="username" required maxlength="30" autocomplete="off" autocapitalize="none"></div>
      <div class="col-md-3"><label class="form-label small mb-0">Nama</label><input class="form-control form-control-sm" name="nama" maxlength="60" autocomplete="off"></div>
      <div class="col-md-3"><label class="form-label small mb-0">Sandi awal</label><input class="form-control form-control-sm" name="sandi" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></div>
      <div class="col-md-2"><label class="form-label small mb-0">Peran</label><select class="form-select form-select-sm" name="peran"><option value="analis">analis</option><option value="admin">admin</option></select></div>
      <div class="col-md-2"><button class="btn btn-info btn-sm w-100">Tambah akun</button></div>
    </form>
    <div class="table-responsive"><table class="table align-middle tabel-rapat"><thead><tr><th>Username</th><th>Nama</th><th>Peran</th><th>Aktif</th><th>Terakhir masuk</th><th>Reset sandi</th><th></th></tr></thead><tbody>
      ${daftar.map((u) => `<tr data-id="${esc(u._id)}">
        <td>${esc(u.username)}${u._id === pengguna._id ? ' <span class="badge text-bg-info">Anda</span>' : ''}</td>
        <td>${esc(u.nama)}</td>
        <td><select class="form-select form-select-sm" data-f="peran" aria-label="Peran ${esc(u.username)}" style="width:auto"><option${u.peran === 'analis' ? ' selected' : ''}>analis</option><option${u.peran === 'admin' ? ' selected' : ''}>admin</option></select></td>
        <td><div class="form-check form-switch"><input class="form-check-input" type="checkbox" data-f="aktif" aria-label="Aktif ${esc(u.username)}"${u.aktif !== false ? ' checked' : ''}></div></td>
        <td class="small text-secondary">${tgl(u.terakhir_masuk)}</td>
        <td><div class="input-group input-group-sm" style="max-width:240px"><input class="form-control" type="password" data-f="sandi" placeholder="sandi baru" minlength="8" maxlength="128" autocomplete="new-password" aria-label="Sandi baru ${esc(u.username)}"><button class="btn btn-outline-info" data-aksi="reset">Reset</button></div></td>
        <td class="text-end">${u._id === pengguna._id ? '' : `<button class="btn btn-sm btn-outline-danger" data-aksi="hapus" data-username="${esc(u.username)}">Hapus</button>`}</td>
      </tr>`).join('')}
    </tbody></table></div>`;

  $('#form-pengguna').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api('/api/pengguna', { method: 'POST', body: { username: f.username.value, nama: f.nama.value, sandi: f.sandi.value, peran: f.peran.value } });
      toast('Akun ditambahkan.', 'success');
      await halamanPengguna();
    } catch (e) { toast(e.message); }
  });
  const ubah = async (tr, body, ok) => {
    try { await api('/api/pengguna/' + tr.dataset.id, { method: 'PUT', body }); toast(ok, 'success'); }
    catch (e) { toast(e.message); }
    await halamanPengguna(); // muat ulang supaya tampilan kembali sesuai data
  };
  $$('tr[data-id]').forEach((tr) => {
    $('[data-f=peran]', tr).addEventListener('change', (ev) => ubah(tr, { peran: ev.target.value }, 'Peran diubah.'));
    $('[data-f=aktif]', tr).addEventListener('change', (ev) => ubah(tr, { aktif: ev.target.checked }, ev.target.checked ? 'Akun diaktifkan.' : 'Akun dinonaktifkan.'));
    $('[data-aksi=reset]', tr).addEventListener('click', () => {
      const sandi = $('[data-f=sandi]', tr).value;
      if (!sandi) return toast('Isi sandi baru lebih dulu.');
      ubah(tr, { sandi }, 'Sandi direset.');
    });
    const hapusBtn = $('[data-aksi=hapus]', tr);
    if (hapusBtn) hapusBtn.addEventListener('click', async () => {
      if (!confirm('Hapus akun "' + hapusBtn.dataset.username + '"? Tindakan ini tidak bisa dibatalkan.')) return;
      try { await api('/api/pengguna/' + tr.dataset.id, { method: 'DELETE' }); toast('Akun dihapus.', 'secondary'); }
      catch (e) { toast(e.message); }
      await halamanPengguna();
    });
  });
}

// ===================== 1. BERANDA =====================
async function berandaAdmin() {
  const [heroes, roles, servers, skins, spells, emblems, formats, penggunaDaftar] = await Promise.all([
    api('/api/heroes?semua=1'), api('/api/roles'), api('/api/servers'),
    api('/api/master/hero_skin'), api('/api/spells'), api('/api/emblems'),
    api('/api/formats?semua=1'), api('/api/pengguna'),
  ]);
  const stat = [
    ['Hero', heroes.length], ['Skin hero', skins.length],
    ['Spell & Emblem', spells.length + emblems.length], ['Pengguna', penggunaDaftar.length],
  ];
  const rincian = [
    ['Hero aktif', heroes.filter((h) => h.aktif !== false).length + ' dari ' + heroes.length],
    ['Role', roles.length], ['Server', servers.length],
    ['Battle spell', spells.length], ['Emblem', emblems.length],
    ['Format draft aktif', formats.filter((f) => f.aktif !== false).length + ' dari ' + formats.length],
    ['Akun analis aktif', penggunaDaftar.filter((u) => u.peran === 'analis' && u.aktif !== false).length],
  ];
  app.innerHTML = `
    <div class="row g-4 align-items-center beranda-hero">
      <div class="col-lg-7">
        <h1 class="judul-utama">Kelola data master dan akun analis.</h1>
        <p class="beranda-lead">Sebagai <b>admin</b>, Anda mengelola data referensi (hero, role, server, skin, battle spell, emblem, dan format draft) serta akun pengguna. Simulasi draft dan rekap pertandingan hanya dapat dijalankan oleh akun <b>analis</b>.</p>
        <div class="beranda-aksi">
          <a class="btn btn-info" href="#/admin">Kelola Data Master</a>
          <a class="btn btn-outline-secondary" href="#/pengguna">Kelola Pengguna</a>
        </div>
      </div>
      <div class="col-lg-5">
        <dl class="stat-panel" aria-label="Ringkasan data master">
          ${stat.map(([label, nilai]) => `<div><dt>${esc(label)}</dt><dd>${esc(nilai)}</dd></div>`).join('')}
        </dl>
      </div>
    </div>
    <div class="card"><div class="card-body">
      <h6>Ringkasan Data Master</h6>
      <div class="d-flex flex-wrap gap-2">${rincian.map(([k, v]) => `<span class="badge text-bg-secondary">${esc(k)}: ${esc(v)}</span>`).join('')}</div>
    </div></div>`;
}

async function beranda() {
  if (admin_()) return berandaAdmin();
  const [r, ring, jalan, jadwal] = await Promise.all([
    api('/api/matches?limit=5'), api('/api/stats/ringkasan'),
    api('/api/matches?status=Berlangsung&limit=5'), api('/api/matches?status=Terjadwal&limit=5'),
  ]);
  const namaMatch = (m) => m.nama_match || m.tim.map((t) => t.nama).join(' vs ');
  app.innerHTML = `
    <div class="row g-4 align-items-center mb-4">
      <div class="col-lg-7">
        <h1 class="display-6 fw-bold">Catat dan analisis draft pick turnamen Mobile Legends.</h1>
        <p class="text-secondary">Siapkan tim dan roster sekali, lalu pilih tim Blue dan Red untuk setiap match. Anda bisa langsung memilih hero dan melengkapi pemain, lane, spell, emblem, dan skin saat draft maupun belakangan.</p>
        <a class="btn btn-info btn-lg" href="#/setup">Match Baru</a>
        <a class="btn btn-outline-secondary btn-lg ms-2" href="#/tim">Tim &amp; Roster</a>
        <a class="btn btn-outline-secondary btn-lg ms-2" href="#/riwayat">Riwayat</a>
      </div>
      <div class="col-lg-5"><div class="row g-2 text-center">
        ${[['Match selesai', ring.total_match], ['Total ban', ring.total_ban], ['Total pick', ring.total_pick], ['Timeout', ring.total_timeout]]
          .map(([l, v]) => `<div class="col-6"><div class="card"><div class="card-body py-3"><div class="stat-angka">${v}</div><div class="small text-secondary">${l}</div></div></div></div>`).join('')}
      </div></div>
    </div>
    ${jalan.data.length ? `<div class="alert alert-warning"><b>Ada draft yang belum selesai.</b> ${jalan.data.map((m) => `<a class="alert-link ms-2" href="#/draft/${esc(m._id)}">${esc(namaMatch(m))}</a>`).join('')}</div>` : ''}
    ${jadwal.data.length ? `<div class="alert alert-info"><b>Match terjadwal.</b> ${jadwal.data.map((m) => `<a class="alert-link ms-2" href="#/match/${esc(m._id)}">${esc(namaMatch(m))} (${fmtTgl(m.tanggal_match)})</a>`).join('')}</div>` : ''}
    <h5>Match terbaru</h5>
    ${tabelMatch(r.data)}`;
}

const badgeStatus = (s) => '<span class="badge text-bg-' + (s === 'Selesai' ? 'secondary' : s === 'Terjadwal' ? 'info' : 'warning') + '">' + esc(s) + '</span>';
const labelMatch = (m) => [m.turnamen, m.tahap, m.bo > 1 ? 'BO' + m.bo : '', m.game_ke ? 'Game ' + m.game_ke : ''].filter(Boolean).map(esc).join(' · ');

function panelSeri(seri, aktifId) {
  if (!seri || !(seri.bo > 1)) return '';
  const [a, b] = seri.tim;
  const skor = a && b ? `<span class="fw-semibold">${esc(a.nama_tim)}</span> <span class="badge text-bg-info mx-1">${a.skor} - ${b.skor}</span> <span class="fw-semibold">${esc(b.nama_tim)}</span>` : '';
  const status = seri.pemenang_seri
    ? `<span class="badge text-bg-success">Juara Seri: ${esc(seri.pemenang_seri.nama_tim)}</span>`
    : `<span class="small text-secondary">Target ${seri.butuh_menang} kemenangan · Game ${seri.jumlah_game}/${seri.bo}</span>`;
  const games = seri.games.map((g) => {
    const aktif = g._id === aktifId;
    const tujuan = g.status === 'Berlangsung' ? '#/draft/' + g._id : '#/match/' + g._id;
    const ket = g.pemenang_nama ? ' · ' + esc(g.pemenang_nama) : g.status !== 'Selesai' ? ' · ' + esc(g.status) : '';
    return `<a class="btn btn-sm ${aktif ? 'btn-info' : 'btn-outline-secondary'}" href="${tujuan}">Game ${g.game_ke}${ket}</a>`;
  }).join('');
  return `<div class="card mb-3 no-print"><div class="card-body py-2">
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
      <div class="d-flex flex-wrap align-items-center gap-2"><span class="badge text-bg-secondary">BO${seri.bo}</span>${skor}</div>
      <div>${status}</div>
    </div>
    <div class="d-flex flex-wrap gap-1 mt-2">${games}</div>
  </div></div>`;
}

function tabelMatch(data) {
  if (!data.length) return '<div class="text-secondary">Belum ada match.</div>';
  return `<div class="table-responsive"><table class="table table-hover align-middle tabel-rapat"><thead><tr><th>Tanggal</th><th>Match</th><th>Blue</th><th>Red</th><th>Status</th><th></th></tr></thead><tbody>
    ${data.map((m) => {
      const s = m.seri && m.seri.bo > 1 ? m.seri : null;
      const t = (w) => (m.tim.find((x) => x.warna === w) || {}).nama || '-';
      const timSeri = (w) => {
        if (!s) return null;
        const nama = t(w);
        return s.tim.find((x) => x.nama_tim === nama) || null;
      };
      const menang = (w) => {
        if (s) {
          const ts = timSeri(w);
          const skor = ts ? ` <span class="badge text-bg-secondary">${ts.skor}</span>` : '';
          const juara = s.pemenang_seri && ts && s.pemenang_seri.nama_tim === ts.nama_tim ? ' <span class="badge text-bg-success">Menang</span>' : '';
          return skor + juara;
        }
        return m.pemenang === w ? ' <span class="badge text-bg-success">Menang</span>' : '';
      };
      const targetId = m.id_lanjut || m._id;
      const btnHapus = `<button class="btn btn-sm btn-outline-danger" data-hapus-riwayat="${esc(m._id)}"${s ? ' data-seri="1"' : ''}>Hapus</button>`;
      const aksi = m.status === 'Selesai' ? `<a class="btn btn-sm btn-outline-info" href="#/match/${esc(m._id)}">Detail</a> ${btnHapus}`
        : m.status === 'Terjadwal' ? `<button class="btn btn-sm btn-info" data-mulai="${esc(targetId)}">Mulai</button> <a class="btn btn-sm btn-outline-secondary" href="#/match/${esc(m._id)}">Detail</a> ${btnHapus}`
        : `<a class="btn btn-sm btn-outline-info" href="#/draft/${esc(targetId)}">Lanjutkan</a>${s ? ` <a class="btn btn-sm btn-outline-secondary" href="#/match/${esc(m._id)}">Detail</a>` : ''} ${btnHapus}`;
      const lbl = s ? labelMatch({ turnamen: m.turnamen, tahap: m.tahap, bo: m.bo }) : labelMatch(m);
      const judul = m.nama_match ? `<div class="fw-semibold">${esc(m.nama_match)}</div>` : '';
      const ket = lbl || esc(m.format);
      const sub = [lbl ? esc(m.format) : '', s ? s.jumlah_game + ' game' : ''].filter(Boolean).join(' · ');
      return `<tr><td>${fmtTgl(m.tanggal_match)}</td>
        <td>${judul}<span class="small">${ket}</span>${sub ? `<div class="small text-secondary">${sub}</div>` : ''}</td>
        <td class="sisi-blue">${esc(t('BLUE'))}${menang('BLUE')}</td><td class="sisi-red">${esc(t('RED'))}${menang('RED')}</td>
        <td>${badgeStatus(m.status)}</td><td class="text-end text-nowrap">${aksi}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

// Tombol Mulai, Batalkan jadwal, Batalkan match, dan Hapus riwayat dipakai di beberapa halaman, jadi ditangani satu kali di sini
document.addEventListener('click', async (e) => {
  const mulai = e.target.closest('[data-mulai]'), batal = e.target.closest('[data-batal-jadwal]'), batalMatch = e.target.closest('[data-batal-match]'), hapus = e.target.closest('[data-hapus-riwayat]');
  try {
    if (mulai) {
      mulai.disabled = true;
      await api('/api/matches/' + mulai.dataset.mulai + '/start', { method: 'POST' });
      location.hash = '#/draft/' + mulai.dataset.mulai;
    } else if (batal && confirm('Batalkan jadwal match ini? Match akan dihapus.')) {
      await api('/api/matches/' + batal.dataset.batalJadwal, { method: 'DELETE' });
      toast('Jadwal dibatalkan.', 'secondary');
      if (location.hash === '#/riwayat' || location.hash === '#/') navigasi(); else location.hash = '#/riwayat';
    } else if (batalMatch && confirm('Batalkan match ini? Match dan seluruh langkah draft akan dihapus.')) {
      batalMatch.disabled = true;
      await api('/api/matches/' + batalMatch.dataset.batalMatch + '/cancel', { method: 'POST' });
      toast('Match dibatalkan.', 'secondary');
      if (location.hash === '#/riwayat' || location.hash === '#/') navigasi(); else location.hash = '#/riwayat';
    } else if (hapus) {
      const seri = hapus.dataset.seri === '1';
      if (!confirm(seri ? 'Hapus seluruh riwayat seri BO ini? Semua game dan statistik terkait akan dihapus.' : 'Hapus riwayat match ini? Data draft dan statistik terkait akan dihapus.')) return;
      hapus.disabled = true;
      await api('/api/matches/' + hapus.dataset.hapusRiwayat + '/riwayat' + (seri ? '?seri=1' : ''), { method: 'DELETE' });
      toast('Riwayat dihapus.', 'secondary');
      if (location.hash === '#/riwayat' || location.hash === '#/') navigasi(); else location.hash = '#/riwayat';
    }
  } catch (er) { if (mulai) mulai.disabled = false; if (batalMatch) batalMatch.disabled = false; if (hapus) hapus.disabled = false; toast(er.message); }
});

// ----- Isian detail pick (pemain, lane, skin, spell, emblem), dipakai saat draft dan halaman Lengkapi pick -----
function formDetail(idp, o) {
  const n = o.nilai || {};
  return `
    <div class="row g-2">
      <div class="col-6"><label class="form-label small mb-1">Pemain</label>
        <select id="${idp}-pemain" class="form-select form-select-sm"><option value="">- belum diisi -</option>
          ${o.roster.map((p) => `<option value="${esc(p._id)}"${n.id_player === p._id ? ' selected' : ''}${o.sudahPick.has(p._id) && n.id_player !== p._id ? ' disabled' : ''}>${esc(p.nickname)}${o.sudahPick.has(p._id) && n.id_player !== p._id ? ' (sudah pick)' : ''}</option>`).join('')}</select></div>
      <div class="col-6"><label class="form-label small mb-1">Lane</label>
        <select id="${idp}-lane" class="form-select form-select-sm"><option value="">- belum diisi -</option>
          ${o.lanes.map((x) => `<option${n.lane === x ? ' selected' : ''}${o.laneDipakai.has(x) && n.lane !== x ? ' disabled' : ''}>${esc(x)}</option>`).join('')}</select></div>
      <div class="col-12"><label class="form-label small mb-1">Skin (milik pemain)</label>
        <select id="${idp}-skin" class="form-select form-select-sm"><option value="">Tanpa skin</option></select></div>
      <div class="col-6"><label class="form-label small mb-1">Battle spell</label>
        <select id="${idp}-spell" class="form-select form-select-sm"><option value="">- opsional -</option>
          ${o.spells.map((s) => `<option value="${esc(s._id)}"${n.id_spell === s._id ? ' selected' : ''}>${esc(s.nama_spell)}</option>`).join('')}</select></div>
      <div class="col-6"><label class="form-label small mb-1">Emblem</label>
        <select id="${idp}-emblem" class="form-select form-select-sm"><option value="">- opsional -</option>
          ${o.emblems.map((e) => `<option value="${esc(e._id)}"${n.id_emblem === e._id ? ' selected' : ''}>${esc(e.nama_emblem)}</option>`).join('')}</select></div>
    </div>`;
}
// Menghubungkan isian: skin mengikuti pemain dan hero; jungler disarankan memakai Retribution
function pasangDetail(idp, ambilHero, spells, skinAwal) {
  const segarkan = async (pilih) => {
    const sel = $('#' + idp + '-skin'), p = $('#' + idp + '-pemain').value, h = ambilHero();
    sel.innerHTML = '<option value="">Tanpa skin</option>';
    if (!p || !h) return;
    (await api('/api/players/' + p + '/skins?id_hero=' + h)).forEach((s) => sel.insertAdjacentHTML('beforeend', `<option value="${esc(s._id)}">${esc(s.nama_skin)} (${esc(s.tier)})</option>`));
    if (pilih) sel.value = pilih;
  };
  $('#' + idp + '-pemain').addEventListener('change', () => segarkan().catch((e) => toast(e.message)));
  $('#' + idp + '-lane').addEventListener('change', (e) => {
    const r = spells.find((s) => s.nama_spell === 'Retribution'), sp = $('#' + idp + '-spell');
    if (e.target.value === 'Jungle' && r && !sp.value) sp.value = r._id;
  });
  segarkan(skinAwal).catch((e) => toast(e.message));
  return segarkan;
}
// kosong = '' agar server menghapus isian lama (halaman Lengkapi); tanpa kosong = undefined (draft baru)
function bacaDetail(idp, kosong) {
  const v = (k) => { const x = $('#' + idp + '-' + k).value; return x || (kosong ? '' : undefined); };
  return { id_player: v('pemain'), lane: v('lane'), id_skin: v('skin'), id_spell: v('spell'), id_emblem: v('emblem') };
}

// ===================== 2. SETUP MATCH =====================
const TAHAP_UMUM = ['Group Stage', 'Regular Season', 'Playoff', 'Upper Bracket', 'Lower Bracket', 'Semifinal', 'Grand Final'];
async function setup() {
  const [formats, tim, turnamen] = await Promise.all([api('/api/formats'), api('/api/tim'), api('/api/turnamen')]);
  const timAktif = tim.filter((t) => t.aktif !== false);
  const turnamenAktif = turnamen.filter((t) => t.aktif !== false);
  if (timAktif.length < 2) {
    app.innerHTML = `<h2 class="h4">Match Baru</h2><div class="alert alert-info">Butuh minimal dua tim aktif untuk membuat match. Tim dan roster cukup dibuat sekali, lalu dipakai di semua match.
      <a class="alert-link" href="#/tim">Buka Tim &amp; Roster</a></div>`;
    return;
  }
  let idFormat = null, bo = 1;
  const opsiTim = (sel) => '<option value="">- pilih tim -</option>' + timAktif.map((t) => `<option value="${esc(t._id)}"${sel === t._id ? ' selected' : ''}>${esc(t.nama_tim)} (${t.jumlah_pemain} pemain)${t.pemilik ? ' · ' + esc(t.pemilik) : ''}</option>`).join('');
  const kolomSisi = (sisi, awal) => `
    <div class="col-md-6"><div class="papan bg-sisi-${warna(sisi)}">
      <h6 class="sisi-${warna(sisi)}">${sisi === 'BLUE' ? 'Blue Side' : 'Red Side'}</h6>
      <select class="form-select" id="tim-${sisi}">${opsiTim(awal)}</select>
      <div class="small text-warning mt-1" id="peringatan-${sisi}"></div>
    </div></div>`;

  app.innerHTML = `
    <h2 class="h4">Match Baru</h2>
    <div class="card mb-3"><div class="card-body">
      <div class="row g-3">
        <div class="col-12"><div class="row g-2">
          <div class="col-md-4"><label class="form-label small mb-1" for="nama-match">Nama match (opsional)</label>
            <input class="form-control" id="nama-match" maxlength="80" placeholder="mis. Sparing SMA 1 Vs SMA 2"></div>
          <div class="col-md-4"><label class="form-label small mb-1" for="turnamen">Turnamen (opsional)</label>
            <select class="form-select" id="turnamen"><option value="">- tanpa turnamen -</option>${turnamenAktif.map((t) => `<option value="${esc(t._id)}">${esc(t.nama_turnamen)}${t.pemilik ? ' · ' + esc(t.pemilik) : ''}</option>`).join('')}</select></div>
          <div class="col-6 col-md-2"><label class="form-label small mb-1" for="tahap">Tahap</label>
            <input class="form-control" id="tahap" list="daftar-tahap" maxlength="40" placeholder="mis. Playoff" disabled>
            <datalist id="daftar-tahap">${TAHAP_UMUM.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
          <div class="col-6 col-md-2"><label class="form-label small mb-1" for="game">Game ke-</label>
            <input type="number" class="form-control" id="game" min="1" max="99" disabled></div>
        </div></div>
        <div class="col-12" id="blok-bo">
          <label class="form-label small mb-1">Seri Pertandingan (Best Of)</label>
          <div class="d-flex flex-wrap align-items-center gap-2">
            <div class="btn-group" role="group" aria-label="Pilih Best Of">
              <input type="radio" class="btn-check" name="bo" id="bo-1" value="1" checked><label class="btn btn-outline-info" for="bo-1">BO1</label>
              <input type="radio" class="btn-check" name="bo" id="bo-3" value="3"><label class="btn btn-outline-info" for="bo-3">BO3</label>
              <input type="radio" class="btn-check" name="bo" id="bo-5" value="5"><label class="btn btn-outline-info" for="bo-5">BO5</label>
              <input type="radio" class="btn-check" name="bo" id="bo-7" value="7"><label class="btn btn-outline-info" for="bo-7">BO7</label>
            </div>
            <span class="form-text m-0" id="ket-bo">1 game (pertandingan tunggal).</span>
          </div>
        </div>
        <div class="col-12"><div class="row g-2">
          <div class="col-auto"><label class="form-label small mb-1" for="tgl-match">Tanggal pertandingan (opsional)</label>
            <input type="date" class="form-control" id="tgl-match" style="max-width:210px">
            <div class="form-text">Kosongkan untuk memakai tanggal hari ini.</div></div>
          <div class="col-auto"><label class="form-label small mb-1" for="jadwal">Jadwal (opsional, untuk menjadwalkan)</label>
            <input type="datetime-local" class="form-control" id="jadwal" style="max-width:240px"></div>
        </div></div>
      </div>
    </div></div>
    <p class="text-secondary mb-2">Format pertandingan: urutan ban dan pick mengikuti format yang dipilih.</p>
    <div class="row g-3 mb-3" id="format-list">
      ${formats.map((f) => `
        <div class="col-md-6 col-xl-3"><div class="card format-card h-100" data-id="${esc(f._id)}"><div class="card-body">
          <div class="d-flex justify-content-between"><h6 class="mb-1">${esc(f.nama_format)}</h6><span class="badge text-bg-secondary">${esc(f.kategori)}</span></div>
          <p class="small text-secondary">${esc(f.deskripsi || '')}</p>
          <div class="small mb-2">${f.total_ban} ban · ${f.total_pick} pick · ${f.durasi_giliran_detik} dtk/giliran</div>
          ${urutanHtml(f.urutan)}
        </div></div></div>`).join('')}
    </div>
    ${legendaUrutan}
    <div class="row g-3 my-3">${kolomSisi('BLUE', '')}${kolomSisi('RED', '')}</div>
    <div class="d-flex flex-wrap gap-2 align-items-center">
      <button class="btn btn-info" id="mulai">Mulai Draft</button>
      <button class="btn btn-outline-info" id="simpan-jadwal">Simpan sebagai terjadwal</button>
    </div>`;

  function perbaruiBo() {
    const f = formats.find((x) => x._id === idFormat);
    const ranked = f && f.kategori === 'Ranked';
    [3, 5, 7].forEach((n) => { $('#bo-' + n).disabled = !!ranked; });
    if (ranked) {
      bo = 1;
      $('#bo-1').checked = true;
      $('#ket-bo').textContent = 'Format Ranked hanya 1 game (tidak menggunakan BO).';
      return;
    }
    const butuh = Math.ceil(bo / 2);
    $('#ket-bo').textContent = bo === 1
      ? '1 game (pertandingan tunggal).'
      : `Maksimal ${bo} game; tim yang lebih dulu menang ${butuh} game memenangkan seri.`;
  }
  function pilihFormat(id) {
    idFormat = id;
    $$('.format-card').forEach((x) => x.classList.toggle('aktif', x.dataset.id === id));
    perbaruiBo();
  }
  function cekTim() {
    ['BLUE', 'RED'].forEach((s) => {
      const t = timAktif.find((x) => x._id === $('#tim-' + s).value);
      $('#peringatan-' + s).textContent = t && t.jumlah_pemain < 5 ? 'Roster baru ' + t.jumlah_pemain + ' pemain. Lengkapi lewat Tim & Roster.' : '';
    });
  }
  $$('input[name=bo]').forEach((r) => r.addEventListener('change', () => { bo = Number(r.value) || 1; perbaruiBo(); }));
  $('#turnamen').addEventListener('change', (e) => {
    const t = turnamenAktif.find((x) => x._id === e.target.value);
    $('#tahap').disabled = $('#game').disabled = !t;
    if (!t) { $('#tahap').value = ''; $('#game').value = ''; } else if (t.id_format && formats.some((f) => f._id === t.id_format)) pilihFormat(t.id_format);
  });
  $$('.format-card').forEach((k) => k.addEventListener('click', () => pilihFormat(k.dataset.id)));
  ['BLUE', 'RED'].forEach((s) => $('#tim-' + s).addEventListener('change', cekTim));

  async function kirim(terjadwal) {
    if (!idFormat) return toast('Pilih format pertandingan.');
    const body = { id_format: idFormat, id_tim_biru: $('#tim-BLUE').value, id_tim_merah: $('#tim-RED').value };
    const namaMatch = $('#nama-match').value.trim();
    if (namaMatch) body.nama_match = namaMatch;
    if (bo > 1) body.bo = bo;
    if (!body.id_tim_biru || !body.id_tim_merah) return toast('Pilih tim Blue dan tim Red.');
    if (body.id_tim_biru === body.id_tim_merah) return toast('Tim Blue dan Red tidak boleh sama.');
    if ($('#turnamen').value) { body.id_turnamen = $('#turnamen').value; body.tahap = $('#tahap').value || undefined; body.game_ke = $('#game').value || undefined; }
    if (terjadwal) { body.terjadwal = true; body.jadwal = $('#jadwal').value; if (!body.jadwal) return toast('Isi jadwal pertandingan.'); }
    else if ($('#tgl-match').value) body.tanggal_match = $('#tgl-match').value;
    $('#mulai').disabled = $('#simpan-jadwal').disabled = true;
    try {
      const st = await api('/api/matches', { method: 'POST', body });
      if (terjadwal) { toast('Match dijadwalkan.', 'success'); location.hash = '#/match/' + st.match._id; } else location.hash = '#/draft/' + st.match._id;
    } catch (e) { $('#mulai').disabled = $('#simpan-jadwal').disabled = false; toast(e.message); }
  }
  $('#mulai').addEventListener('click', () => kirim(false));
  $('#simpan-jadwal').addEventListener('click', () => kirim(true));
}

// ===================== 3. GILIRAN DRAFT =====================
async function draft(id) {
  let st = await api('/api/matches/' + id + '/state');
  if (st.match.status === 'Selesai' || st.match.status === 'Terjadwal') { location.hash = '#/match/' + id; return; }
  const [heroes, roles, lanes, spells, emblems] = await Promise.all([
    api('/api/heroes'), api('/api/roles'), api('/api/lanes'), api('/api/spells'), api('/api/emblems'),
  ]);
  let dipilih = null, filterRole = '', cari = '', timer = null, mulaiGiliran = Date.now(), kirim = false;
  bersihkan = () => clearInterval(timer);

  function render() {
    const l = st.langkah_berikut, f = st.format, kolomMax = f.urutan.length;
    if (!l) { clearInterval(timer); return renderSelesai(); }
    const sisi = l.sisi, tim = st.teams[sisi].nama_tim, pick = l.tipe === 'PICK';
    const pick_aksi = st.aksi.filter((a) => a.tipe_aksi === 'PICK');
    const sudahPick = new Set(pick_aksi.filter((a) => a.id_player).map((a) => a.id_player));
    const laneDipakai = new Set(pick_aksi.filter((a) => a.sisi === sisi && a.lane).map((a) => a.lane));
    const terpakai = new Set(st.terpakai);

    app.innerHTML = `
      <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
        <div><span class="badge text-bg-info">${esc(f.nama_format)}</span>
          <span class="text-secondary small">${esc([st.match.nama_match, labelMatch({ turnamen: (st.turnamen || {}).nama_turnamen, tahap: st.match.tahap, game_ke: st.match.game_ke })].filter(Boolean).join(' · '))} · Langkah ${l.turn} dari ${kolomMax} · fase ${esc(l.fase)}</span></div>
        <div class="progress flex-grow-1" style="max-width:320px;height:8px"><div class="progress-bar" style="width:${(st.aksi.length / kolomMax) * 100}%"></div></div>
      </div>
      ${panelSeri(st.seri, id)}
      <div class="banner-giliran ${warna(sisi)} p-3 mb-3 d-flex justify-content-between align-items-center">
        <div><div class="small text-secondary">Giliran</div>
          <div class="h4 mb-0 sisi-${warna(sisi)}">${esc(tim)} <span class="small">(${sisi})</span></div>
          <div class="fw-semibold">${pick ? 'PICK hero' : 'BAN hero'}</div></div>
        <div class="text-end"><div class="timer" id="timer" role="timer" aria-label="Sisa waktu giliran">${f.durasi_giliran_detik}</div><div class="small text-secondary">detik</div></div>
      </div>
      <div class="row g-3">
        <div class="col-lg-8">
          <div class="d-flex gap-2 mb-2">
            <input id="cari" class="form-control" placeholder="Cari hero..." aria-label="Cari hero" title="Enter memilih hero jika hasil tinggal satu" autocomplete="off" value="${esc(cari)}">
            <select id="filter-role" class="form-select" style="max-width:160px" aria-label="Filter role hero"><option value="">Semua role</option>${roles.map((r) => `<option value="${esc(r._id)}"${filterRole === r._id ? ' selected' : ''}>${esc(r.nama_role)}</option>`).join('')}</select>
          </div>
          <div class="hero-grid" id="grid"></div>
        </div>
        <div class="col-lg-4">
          <div class="card mb-3"><div class="card-body">
            <div class="small text-secondary">Hero dipilih</div>
            <div class="h5" id="pilihan">${dipilih ? esc(heroes.find((h) => h._id === dipilih).nama_hero) : '-'}</div>
            ${pick ? `<div class="small text-secondary mb-2">Detail pick boleh dikosongkan dan dilengkapi nanti.</div>${formDetail('d', { roster: st.roster[sisi], lanes, spells, emblems, sudahPick, laneDipakai })}<div class="mb-2"></div>` : ''}
            <div class="d-grid gap-2">
              <button class="btn btn-${pick ? 'success' : 'danger'}" id="konfirmasi">${pick ? 'Konfirmasi Pick' : 'Konfirmasi Ban'}</button>
              <button class="btn btn-outline-warning btn-sm" id="timeout">Catat Timeout</button>
            </div>
          </div></div>
          <div class="d-flex flex-wrap gap-2 mb-3">
            <button class="btn btn-outline-secondary btn-sm" id="undo" ${st.aksi.length ? '' : 'disabled'}>Batalkan langkah terakhir</button>
            <button class="btn btn-outline-danger btn-sm" data-batal-match="${esc(id)}">Batalkan match</button>
          </div>
        </div>
      </div>
      <hr>${papanHtml()}`;

    gambarGrid(terpakai);
    umumkan('Giliran ' + tim + ', ' + sisi + ': ' + (pick ? 'pick' : 'ban') + ' hero. Langkah ' + l.turn + ' dari ' + kolomMax + '.');
    $('#cari').addEventListener('input', (e) => { cari = e.target.value; gambarGrid(terpakai); });
    // Enter di kotak cari memilih hero jika hasil pencarian tinggal satu (lebih cepat daripada mengetuk kartunya)
    $('#cari').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const sisaKartu = $$('.hero-card:not(.terpakai)', $('#grid'));
      if (sisaKartu.length === 1) { e.preventDefault(); sisaKartu[0].click(); }
    });
    $('#filter-role').addEventListener('change', (e) => { filterRole = e.target.value; gambarGrid(terpakai); });
    $('#konfirmasi').addEventListener('click', () => konfirmasi(false));
    $('#timeout').addEventListener('click', () => konfirmasi(true));
    $('#undo').addEventListener('click', undo);
    app._segarkanSkin = pick ? pasangDetail('d', () => dipilih, spells) : null;
    mulaiTimer(f.durasi_giliran_detik);
  }

  function gambarGrid(terpakai) {
    const q = cari.trim().toLowerCase();
    const daftar = heroes.filter((h) => (!q || h.nama_hero.toLowerCase().includes(q)) && (!filterRole || h.roles.some((r) => r.id_role === filterRole)));
    // Kartu hero berperan sebagai tombol: bisa difokus dengan Tab dan dipilih dengan Enter atau Spasi
    $('#grid').innerHTML = daftar.length ? daftar.map((h) => {
      const pakai = terpakai.has(h._id), pilih = dipilih === h._id;
      return `
      <div class="hero-card${pakai ? ' terpakai' : ''}${pilih ? ' dipilih' : ''}" data-id="${esc(h._id)}" role="button" ${pakai ? 'aria-disabled="true"' : 'tabindex="0"'} aria-pressed="${pilih}"
        aria-label="${esc(h.nama_hero)}${pakai ? ', sudah dipakai di match ini' : ''}" title="${pakai ? 'Sudah dipakai di match ini' : ''}">
        <div class="avatar" style="background:${warnaHero(h.nama_hero)}" aria-hidden="true">${esc(h.nama_hero[0])}</div>
        <div class="nama">${esc(h.nama_hero)}</div><div class="role">${esc((h.roles[0] || {}).nama_role || '')}</div></div>`;
    }).join('')
      : '<div class="text-secondary p-3">Hero tidak ditemukan.</div>';
    const pilihKartu = (k) => {
      dipilih = k.dataset.id;
      $$('.hero-card').forEach((x) => { const aktif = x === k; x.classList.toggle('dipilih', aktif); x.setAttribute('aria-pressed', aktif); });
      const hero = heroes.find((h) => h._id === dipilih);
      $('#pilihan').textContent = hero.nama_hero;
      if (app._segarkanSkin) app._segarkanSkin();
      const selEmblem = $('#d-emblem');
      if (selEmblem && !selEmblem.value) {
        const e = emblems.find((x) => x.nama_emblem === (hero.roles[0] || {}).nama_role);
        if (e) selEmblem.value = e._id;
      }
    };
    $$('.hero-card:not(.terpakai)', $('#grid')).forEach((k) => {
      k.addEventListener('click', () => pilihKartu(k));
      k.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pilihKartu(k); } });
    });
  }

  function papanHtml() {
    const f = st.format;
    const kolom = (sisi) => {
      const baris = f.urutan.filter((u) => u.sisi === sisi);
      return `<div class="col-md-6"><div class="papan bg-sisi-${warna(sisi)}"><h6 class="sisi-${warna(sisi)}">${esc(st.teams[sisi].nama_tim)} <span class="small">(${sisi})</span></h6>
        ${['BAN', 'PICK'].map((tipe) => `<div class="small text-secondary mt-2 mb-1">${tipe === 'BAN' ? 'Ban' : 'Pick'}</div>` + baris.filter((u) => u.tipe === tipe).map((u) => {
          const a = st.aksi.find((x) => x.turn_number === u.turn);
          if (!a) { const sekarang = st.langkah_berikut && st.langkah_berikut.turn === u.turn; return `<div class="slot${sekarang ? ' aktif' : ''}"><span class="no">#${u.turn}</span><span>${sekarang ? 'giliran sekarang' : 'menunggu'}</span></div>`; }
          if (a.status === 'Timeout') return `<div class="slot terisi timeout"><span class="no">#${u.turn}</span>Timeout</div>`;
          const extra = tipe === 'PICK' ? `<span class="ms-auto small text-secondary">${infoPick(a)}</span>` : '';
          return `<div class="slot terisi ${tipe === 'BAN' ? 'ban' : ''}"><span class="no">#${u.turn}</span><b>${esc(a.hero)}</b>${extra}</div>`;
        }).join('')).join('')}</div></div>`;
    };
    return `<div class="row g-3">${kolom('BLUE')}${kolom('RED')}</div>`;
  }

  function mulaiTimer(detik) {
    clearInterval(timer); mulaiGiliran = Date.now();
    timer = setInterval(() => {
      const sisa = detik - Math.floor((Date.now() - mulaiGiliran) / 1000);
      const el = $('#timer'); if (!el) return clearInterval(timer);
      el.textContent = Math.max(0, sisa); el.classList.toggle('habis', sisa <= 5);
      if (sisa <= 0) { clearInterval(timer); toast('Waktu habis, giliran dicatat sebagai Timeout.', 'warning'); konfirmasi(true); }
    }, 250);
  }

  async function konfirmasi(timeout) {
    if (kirim) return; // cegah klik ganda
    const l = st.langkah_berikut;
    const body = { turn: l.turn, timeout, durasi_detik: Math.round((Date.now() - mulaiGiliran) / 1000) };
    if (!timeout) {
      if (!dipilih) return toast('Pilih hero terlebih dahulu.');
      body.id_hero = dipilih;
      if (l.tipe === 'PICK') Object.assign(body, bacaDetail('d', false));
    }
    kirim = true;
    try { st = await api('/api/matches/' + id + '/actions', { method: 'POST', body }); dipilih = null; }
    catch (e) { toast(e.message); if (e.status === 409) st = await api('/api/matches/' + id + '/state'); }
    kirim = false; render();
  }

  async function undo() {
    try { st = await api('/api/matches/' + id + '/actions/last', { method: 'DELETE' }); dipilih = null; render(); toast('Langkah terakhir dibatalkan.', 'secondary'); }
    catch (e) { toast(e.message); }
  }

  function renderSelesai() {
    app.innerHTML = `<div class="text-center py-4"><h3>Draft selesai</h3><p class="text-secondary">Semua ${st.format.urutan.length} langkah sudah tercatat.</p>
      ${st.pick_belum_lengkap ? `<div class="alert alert-info d-inline-block">${st.pick_belum_lengkap} pick belum lengkap (pemain atau lane). <a class="alert-link" href="#/lengkapi/${esc(id)}">Lengkapi pick</a></div><br>` : ''}
      <a class="btn btn-info" href="#/ringkasan/${esc(id)}">Lanjut ke Ringkasan</a>
      <button class="btn btn-outline-secondary ms-2" id="undo2">Batalkan langkah terakhir</button>
      <button class="btn btn-outline-danger ms-2" data-batal-match="${esc(id)}">Batalkan match</button></div><hr>${papanHtml()}`;
    $('#undo2').addEventListener('click', undo);
  }

  render();
}

// ===================== 3b. LENGKAPI PICK =====================
async function lengkapi(id) {
  let st = await api('/api/matches/' + id + '/state');
  if (st.match.status === 'Terjadwal') { location.hash = '#/match/' + id; return; }
  const [lanes, spells, emblems] = await Promise.all([api('/api/lanes'), api('/api/spells'), api('/api/emblems')]);
  const heroId = (a) => a.id_hero;

  function render() {
    const picks = st.aksi.filter((a) => a.tipe_aksi === 'PICK' && a.id_hero);
    const lengkap = picks.length - st.pick_belum_lengkap;
    app.innerHTML = `
      <a href="#/match/${esc(id)}" class="small">‹ Detail match</a>
      <h2 class="h4 my-2">Lengkapi pick: <span class="sisi-blue">${esc(st.teams.BLUE.nama_tim)}</span> vs <span class="sisi-red">${esc(st.teams.RED.nama_tim)}</span></h2>
      <p class="text-secondary">${lengkap} dari ${picks.length} pick sudah punya pemain dan lane. Pemain dipilih dari roster tim; statistik pemain-hero ikut diperbarui bila match sudah ditutup dengan pemenang.</p>
      ${picks.length ? '' : '<div class="alert alert-secondary">Belum ada pick yang tercatat.</div>'}
      <div class="row g-3">
        ${picks.map((a) => `
          <div class="col-md-6"><div class="papan bg-sisi-${warna(a.sisi)}" data-turn="${a.turn_number}">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <div><b>${esc(a.hero)}</b> <span class="small sisi-${warna(a.sisi)}">${esc(a.tim)} (${esc(a.sisi)}) · langkah #${a.turn_number}</span></div>
              ${a.id_player && a.lane ? '<span class="badge text-bg-success">Lengkap</span>' : '<span class="badge text-bg-warning">Belum lengkap</span>'}
            </div>
            ${formDetail('l' + a.turn_number, {
              roster: st.roster[a.sisi] || [], lanes, spells, emblems, nilai: a,
              sudahPick: new Set(picks.filter((x) => x !== a && x.id_player).map((x) => x.id_player)),
              laneDipakai: new Set(picks.filter((x) => x !== a && x.sisi === a.sisi && x.lane).map((x) => x.lane)),
            })}
            <button class="btn btn-sm btn-info mt-2" data-simpan="${a.turn_number}">Simpan</button>
          </div></div>`).join('')}
      </div>
      <div class="mt-3"><a class="btn btn-outline-secondary" href="#/${st.match.status === 'Selesai' ? 'match' : 'ringkasan'}/${esc(id)}">Selesai</a></div>`;

    picks.forEach((a) => pasangDetail('l' + a.turn_number, () => heroId(a), spells, a.id_skin));
    $$('[data-simpan]').forEach((b) => b.addEventListener('click', async () => {
      const turn = b.dataset.simpan;
      b.disabled = true;
      try {
        st = await api('/api/matches/' + id + '/actions/' + turn, { method: 'PUT', body: bacaDetail('l' + turn, true) });
        toast('Pick #' + turn + ' disimpan.', 'success'); render();
      } catch (e) { b.disabled = false; toast(e.message); }
    }));
  }
  render();
}

// ===================== 4. RINGKASAN =====================
async function ringkasan(id) {
  const st = await api('/api/matches/' + id + '/state');
  if (st.match.status === 'Selesai' || st.match.status === 'Terjadwal') { location.hash = '#/match/' + id; return; }
  const total = st.aksi.reduce((s, a) => s + (a.durasi_detik || 0), 0);
  app.innerHTML = `
    <h2 class="h4">Ringkasan draft</h2>
    <p class="text-secondary">${[st.match.nama_match, st.format.nama_format].filter(Boolean).map(esc).join(' · ')} · ${st.aksi.length} dari ${st.format.urutan.length} langkah${total > 0 ? ' · total waktu ' + fmtDurasi(total) : ''}</p>
    ${papanStatik(st.aksi, st.teams)}
    ${st.pick_belum_lengkap ? `<div class="alert alert-info mt-3">${st.pick_belum_lengkap} pick belum lengkap. <a class="alert-link" href="#/lengkapi/${esc(id)}">Lengkapi pick</a> (boleh juga setelah match ditutup).</div>` : ''}
    ${!st.selesai_draft ? `<div class="alert alert-warning mt-3">Draft belum selesai. <a class="alert-link" href="#/draft/${esc(id)}">Kembali ke draft</a></div>` : `
    <div class="card mt-3"><div class="card-body">
      <h6>Tim pemenang (opsional)</h6>
      <div class="btn-group mb-3" role="group">
        <input type="radio" class="btn-check" name="menang" id="m0" value="" checked><label class="btn btn-outline-secondary" for="m0">Belum dicatat</label>
        <input type="radio" class="btn-check" name="menang" id="m1" value="BLUE"><label class="btn btn-outline-primary" for="m1">${esc(st.teams.BLUE.nama_tim)}</label>
        <input type="radio" class="btn-check" name="menang" id="m2" value="RED"><label class="btn btn-outline-danger" for="m2">${esc(st.teams.RED.nama_tim)}</label>
      </div>
      <div><button class="btn btn-info" id="tutup">Tutup Match</button>
      <a class="btn btn-outline-secondary ms-2" href="#/draft/${esc(id)}">Kembali ke draft</a></div>
      <div class="form-text mt-2">Jika pemenang dicatat, statistik pemain-hero (total match dan menang) diperbarui untuk pick yang pemainnya sudah terisi.</div>
    </div></div>`}`;
  const tb = $('#tutup');
  if (tb) tb.addEventListener('click', async () => {
    try { tb.disabled = true; await api('/api/matches/' + id + '/finish', { method: 'POST', body: { pemenang: ($('input[name=menang]:checked') || {}).value || null } }); toast('Match ditutup.', 'success'); location.hash = '#/match/' + id; }
    catch (e) { tb.disabled = false; toast(e.message); }
  });
}

function papanStatik(aksi, teams) {
  const kolom = (sisi) => {
    const a = aksi.filter((x) => x.sisi === sisi);
    const baris = (tipe) => a.filter((x) => x.tipe_aksi === tipe).map((x) => {
      if (x.status === 'Timeout') return `<div class="slot terisi timeout"><span class="no">#${x.turn_number}</span>Timeout</div>`;
      const extra = tipe === 'PICK' ? `<span class="ms-auto small text-secondary">${infoPick(x)}</span>` : '';
      return `<div class="slot terisi ${tipe === 'BAN' ? 'ban' : ''}"><span class="no">#${x.turn_number}</span><b>${esc(x.hero)}</b>${extra}</div>`;
    }).join('') || '<div class="text-secondary small">-</div>';
    return `<div class="col-md-6"><div class="papan bg-sisi-${warna(sisi)}"><h6 class="sisi-${warna(sisi)}">${esc((teams[sisi] || {}).nama_tim || sisi)} <span class="small">(${sisi})</span></h6>
      <div class="small text-secondary mb-1">Ban</div>${baris('BAN')}<div class="small text-secondary mt-2 mb-1">Pick</div>${baris('PICK')}</div></div>`;
  };
  return `<div class="row g-3">${kolom('BLUE')}${kolom('RED')}</div>`;
}

// ===================== 5. RIWAYAT DAN STATISTIK =====================
async function riwayat() {
  const formats = await api('/api/formats?semua=1');
  const q = { dari: '', sampai: '', id_format: '', status: '', halaman: 1 };
  app.innerHTML = `
    <ul class="nav nav-tabs mb-3"><li class="nav-item"><button class="nav-link active" data-tab="riwayat">Riwayat match</button></li><li class="nav-item"><button class="nav-link" data-tab="statistik">Statistik</button></li></ul>
    <div id="tab-riwayat">
      <div class="row g-2 mb-3">
        <div class="col-6 col-md-3"><label class="form-label small mb-0">Dari tanggal</label><input type="date" id="f-dari" class="form-control form-control-sm"></div>
        <div class="col-6 col-md-3"><label class="form-label small mb-0">Sampai tanggal</label><input type="date" id="f-sampai" class="form-control form-control-sm"></div>
        <div class="col-6 col-md-2"><label class="form-label small mb-0">Status</label><select id="f-status" class="form-select form-select-sm"><option value="">Semua</option><option>Terjadwal</option><option>Berlangsung</option><option>Selesai</option></select></div>
        <div class="col-6 col-md-2"><label class="form-label small mb-0">Format</label><select id="f-format" class="form-select form-select-sm"><option value="">Semua format</option>${formats.map((f) => `<option value="${esc(f._id)}">${esc(f.nama_format)}</option>`).join('')}</select></div>
        <div class="col-md-2 d-flex align-items-end"><button class="btn btn-sm btn-outline-secondary w-100" id="f-reset">Reset</button></div>
      </div>
      <div id="hasil"></div>
    </div>
    <div id="tab-statistik" class="d-none"></div>`;

  async function muat() {
    const p = new URLSearchParams({ limit: 8, halaman: q.halaman });
    ['dari', 'sampai', 'id_format', 'status'].forEach((k) => q[k] && p.set(k, q[k]));
    const r = await api('/api/matches?' + p);
    const hal = Math.max(1, Math.ceil(r.total / r.limit));
    $('#hasil').innerHTML = tabelMatch(r.data) + `<div class="d-flex justify-content-between align-items-center"><span class="small text-secondary">${r.total} match</span>
      <div><button class="btn btn-sm btn-outline-secondary" id="prev" ${q.halaman <= 1 ? 'disabled' : ''}>‹</button> <span class="mx-2 small">Halaman ${q.halaman} / ${hal}</span> <button class="btn btn-sm btn-outline-secondary" id="next" ${q.halaman >= hal ? 'disabled' : ''}>›</button></div></div>`;
    $('#prev').addEventListener('click', () => { q.halaman--; muat(); });
    $('#next').addEventListener('click', () => { q.halaman++; muat(); });
  }
  const ubah = () => { q.dari = $('#f-dari').value; q.sampai = $('#f-sampai').value; q.id_format = $('#f-format').value; q.status = $('#f-status').value; q.halaman = 1; muat().catch((e) => toast(e.message)); };
  ['#f-dari', '#f-sampai', '#f-format', '#f-status'].forEach((s) => $(s).addEventListener('change', ubah));
  $('#f-reset').addEventListener('click', () => { $('#f-dari').value = $('#f-sampai').value = $('#f-format').value = $('#f-status').value = ''; ubah(); });

  let statDimuat = false;
  $$('[data-tab]').forEach((b) => b.addEventListener('click', async () => {
    $$('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
    $('#tab-riwayat').classList.toggle('d-none', b.dataset.tab !== 'riwayat');
    $('#tab-statistik').classList.toggle('d-none', b.dataset.tab !== 'statistik');
    if (b.dataset.tab === 'statistik' && !statDimuat) { statDimuat = true; await statistik().catch((e) => toast(e.message)); }
  }));
  await muat();
}

async function statistik() {
  const MIN_AWAL = 3; // win rate dari 1 atau 2 match menyesatkan, tetapi 10 membuat tabel kosong di data kecil; bisa diubah di layar
  const [ring, ban, pick, wr, bln, dur, spl, emb] = await Promise.all([
    api('/api/stats/ringkasan'), api('/api/stats/hero?tipe=BAN&limit=10'), api('/api/stats/hero?tipe=PICK&limit=10'),
    api('/api/stats/winrate?min=' + MIN_AWAL + '&limit=10'), api('/api/stats/bulanan'), api('/api/stats/durasi'),
    api('/api/stats/spell'), api('/api/stats/emblem'),
  ]);
  const tabelWr = (rows, min) => `<div class="table-responsive"><table class="table table-sm tabel-rapat mb-0"><thead><tr><th>Hero</th><th>Match</th><th>Win rate</th><th>MMR rata-rata</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td>${esc(x.nama_hero)}</td><td>${x.total_match}</td><td><b>${x.win_rate}%</b></td><td>${x.avg_mmr}</td></tr>`).join('') || `<tr><td colspan="4" class="text-secondary">Belum ada hero dengan minimal ${min} match.</td></tr>`}</tbody></table></div>`;
  const bar = (rows, f, maks, kunci = 'hero') => rows.map((r) => `<div class="d-flex align-items-center gap-2 mb-1"><div style="width:90px" class="small text-truncate">${esc(r[kunci])}</div>
    <div class="flex-grow-1 bg-body-secondary rounded" style="height:16px"><div class="rounded" style="height:16px;width:${(r.total / maks) * 100}%;background:${f}"></div></div><div class="small" style="width:28px">${r.total}</div></div>`).join('') || '<div class="text-secondary small">Belum ada data.</div>';
  const maksLane = Math.max(1, ...ring.per_lane.map((x) => x.n));
  $('#tab-statistik').innerHTML = `
    <div class="row g-3">
      <div class="col-md-6"><div class="card h-100"><div class="card-body"><h6>10 hero paling sering di-ban</h6>${bar(ban, 'linear-gradient(90deg,#be123c,#ff5470)', ban.length ? ban[0].total : 1)}</div></div></div>
      <div class="col-md-6"><div class="card h-100"><div class="card-body"><h6>10 hero paling sering di-pick</h6>${bar(pick, 'linear-gradient(90deg,#7c3aed,#c026d3)', pick.length ? pick[0].total : 1)}</div></div></div>
      <div class="col-md-6"><div class="card h-100"><div class="card-body"><h6>Battle spell paling sering dipakai</h6>${bar(spl, 'linear-gradient(90deg,#4f46e5,#4cc2ff)', spl.length ? spl[0].total : 1, 'nama')}</div></div></div>
      <div class="col-md-6"><div class="card h-100"><div class="card-body"><h6>Emblem paling sering dipakai</h6>${bar(emb, 'linear-gradient(90deg,#c2410c,#fbbf24)', emb.length ? emb[0].total : 1, 'nama')}</div></div></div>
      <div class="col-md-6"><div class="card h-100"><div class="card-body"><h6 class="d-flex justify-content-between align-items-center gap-2">Win rate hero
          <select id="wr-min" class="form-select form-select-sm w-auto" aria-label="Minimal match untuk win rate">${[1, 3, 5, 10].map((n) => `<option value="${n}"${n === MIN_AWAL ? ' selected' : ''}>min. ${n} match</option>`).join('')}</select></h6>
        <div id="wr-isi">${tabelWr(wr, MIN_AWAL)}</div></div></div></div>
      <div class="col-md-6"><div class="card h-100"><div class="card-body"><h6>Pick per lane</h6>
        ${ring.per_lane.map((x) => `<div class="d-flex align-items-center gap-2 mb-1"><div style="width:90px" class="small">${esc(x._id)}</div><div class="flex-grow-1 bg-body-secondary rounded" style="height:16px"><div class="rounded bg-info" style="height:16px;width:${(x.n / maksLane) * 100}%"></div></div><div class="small" style="width:28px">${x.n}</div></div>`).join('') || '<div class="text-secondary small">Belum ada data.</div>'}
        <h6 class="mt-3">Match per bulan</h6><div class="small">${bln.map((x) => `<span class="badge text-bg-secondary me-1">${esc(x._id)}: ${x.jumlah}</span>`).join('')}</div></div></div></div>
      <div class="col-12"><div class="card"><div class="card-body"><h6>Durasi giliran per format (detik)</h6>
        <div class="table-responsive"><table class="table table-sm tabel-rapat mb-0"><thead><tr><th>Format</th><th>Rata-rata</th><th>Tercepat</th><th>Terlama</th></tr></thead><tbody>
        ${dur.map((x) => `<tr><td>${esc(x.format)}</td><td>${x.rata2}</td><td>${x.tercepat}</td><td>${x.terlama}</td></tr>`).join('')}</tbody></table></div></div></div></div>
    </div>`;
  $('#wr-min').addEventListener('change', async (e) => {
    const min = Number(e.target.value);
    try { $('#wr-isi').innerHTML = tabelWr(await api('/api/stats/winrate?min=' + min + '&limit=10'), min); } catch (er) { toast(er.message); }
  });
}

// ===================== 6. DETAIL MATCH =====================
async function detailMatch(id) {
  const { match: m, board, seri } = await api('/api/matches/' + id);
  const teams = {}; m.tim.forEach((t) => { teams[t.warna_aksi] = t; });
  const adaDurasi = board.some((a) => a.durasi_detik != null);
  const label = labelMatch({ turnamen: (m.turnamen || {}).nama_turnamen, tahap: m.tahap, bo: m.bo, game_ke: m.game_ke });
  const belumLengkap = board.filter((a) => a.tipe_aksi === 'PICK' && a.id_hero && (!a.id_player || !a.lane)).length;
  const judulTim = `<span class="sisi-blue">${esc((teams.BLUE || {}).nama_tim)}</span> vs <span class="sisi-red">${esc((teams.RED || {}).nama_tim)}</span>`;
  app.innerHTML = `
    <a href="#/riwayat" class="small">‹ Riwayat</a>
    ${seri && seri.bo > 1 ? `<div class="mt-2">${panelSeri(seri, id)}</div>` : ''}
    <div class="d-flex flex-wrap justify-content-between align-items-center my-2">
      <div>${m.nama_match ? `<h2 class="h4 mb-0">${esc(m.nama_match)}</h2><div class="small mt-1">${judulTim}</div>` : `<h2 class="h4 mb-0">${judulTim}</h2>`}</div>
      <div>${badgeStatus(m.status)}${m.pemenang ? ` <span class="badge text-bg-success">Menang: ${esc((teams[m.pemenang] || {}).nama_tim)}</span>` : ''}</div>
    </div>
    <p class="text-secondary">${label ? label + ' · ' : ''}${esc(m.format.nama_format)} · ${fmtTgl(m.tanggal_match)}${m.durasi_draft_detik != null ? ' · durasi draft ' + fmtDurasi(m.durasi_draft_detik) : ''} · ${board.length} langkah</p>
    <div class="d-flex flex-wrap gap-2 mb-3">
      ${m.status === 'Berlangsung' ? `<a class="btn btn-warning btn-sm" href="#/draft/${esc(id)}">Lanjutkan draft</a><button class="btn btn-outline-danger btn-sm" data-batal-match="${esc(id)}">Batalkan match</button>` : ''}
      ${m.status === 'Terjadwal' ? `<button class="btn btn-info btn-sm" data-mulai="${esc(id)}">Mulai sekarang</button><button class="btn btn-outline-danger btn-sm" data-batal-jadwal="${esc(id)}">Batalkan jadwal</button>` : ''}
      ${m.status !== 'Terjadwal' && board.some((a) => a.tipe_aksi === 'PICK' && a.id_hero) ? `<a class="btn btn-outline-info btn-sm" href="#/lengkapi/${esc(id)}">Lengkapi pick${belumLengkap ? ' (' + belumLengkap + ' belum lengkap)' : ''}</a>` : ''}
      ${m.status === 'Selesai' ? `<button class="btn btn-outline-danger btn-sm" data-hapus-riwayat="${esc(id)}">Hapus riwayat</button>` : ''}
    </div>
    ${m.status === 'Terjadwal' ? '<div class="alert alert-info">Match ini belum dimulai. Draft bisa diisi setelah dimulai.</div>' : papanStatik(board, teams)}
    ${board.length ? `<h6 class="mt-4">Urutan langkah</h6>
    <div class="table-responsive"><table class="table table-sm tabel-rapat"><thead><tr><th>#</th><th>Sisi</th><th>Aksi</th><th>Hero</th><th>Pemain</th><th>Lane</th><th>Skin</th><th>Spell</th><th>Emblem</th>${adaDurasi ? '<th>Durasi</th>' : ''}</tr></thead><tbody>
      ${board.map((a) => `<tr class="${a.status === 'Timeout' ? 'table-warning' : ''}"><td>${a.turn_number}</td><td class="sisi-${warna(a.sisi)}">${esc(a.sisi)}</td><td>${esc(a.tipe_aksi)}</td><td>${a.status === 'Timeout' ? '<i>Timeout</i>' : esc(a.hero)}</td><td>${esc(a.pemain || '-')}</td><td>${esc(a.lane || '-')}</td><td>${esc(a.skin || '-')}</td><td>${esc(a.spell || '-')}</td><td>${esc(a.emblem || '-')}</td>${adaDurasi ? `<td>${a.durasi_detik == null ? '-' : a.durasi_detik + ' dtk'}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>` : ''}`;
}

// ===================== PEMAIN (F10) =====================
async function daftarPemain() {
  const p = await api('/api/players');
  const baris = (x) => `<tr><td>${esc(x.nickname)}</td><td>${esc(x.nama_tim || '-')}</td><td>${esc(x.nama_server || '-')}</td><td>${esc(x.rank || '-')}</td><td>${esc(x.lane_utama || '-')}</td><td class="text-end"><a class="btn btn-sm btn-outline-info" href="#/pemain/${esc(x._id)}">Profil</a></td></tr>`;
  const isiTabel = (daftar, kosong) => daftar.map(baris).join('') || `<tr><td colspan="6" class="text-secondary">${kosong}</td></tr>`;
  app.innerHTML = `<div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2"><h2 class="h4 mb-0">Pemain</h2>
    ${p.length ? '<input id="cari-pemain" type="search" class="form-control form-control-sm" style="max-width:260px" placeholder="Cari nickname atau tim..." aria-label="Cari pemain" autocomplete="off">' : ''}</div>
    <div class="table-responsive"><table class="table table-hover align-middle tabel-rapat"><thead><tr><th>Nickname</th><th>Tim</th><th>Server</th><th>Rank</th><th>Lane utama</th><th></th></tr></thead><tbody id="isi-pemain">
    ${isiTabel(p, 'Belum ada pemain. Tambahkan lewat halaman <a href="#/tim">Tim &amp; Roster</a>.')}</tbody></table></div>`;
  const cari = $('#cari-pemain');
  if (cari) cari.addEventListener('input', () => {
    const q = cari.value.trim().toLowerCase();
    $('#isi-pemain').innerHTML = isiTabel(p.filter((x) => !q || (x.nickname + ' ' + (x.nama_tim || '')).toLowerCase().includes(q)), 'Tidak ada pemain yang cocok.');
  });
}

async function profilPemain(id) {
  const [{ player: p, skin, stat }, semuaSkin] = await Promise.all([api('/api/players/' + id), api('/api/master/hero_skin')]);
  // Skin yang belum dimiliki, dikelompokkan per hero. Pick hanya boleh memakai skin yang dimiliki pemain (F13).
  const dimiliki = new Set(skin.map((s) => s.id_skin));
  const perHero = new Map();
  semuaSkin.filter((s) => !dimiliki.has(s._id)).forEach((s) => perHero.set(s.nama_hero, (perHero.get(s.nama_hero) || []).concat(s)));
  const opsiSkin = [...perHero].map(([h, daftar]) => `<optgroup label="${esc(h)}">${daftar.map((s) => `<option value="${esc(s._id)}">${esc(s.nama_skin)} (${esc(s.tier)})</option>`).join('')}</optgroup>`).join('');
  const formSkin = !semuaSkin.length ? '<div class="small text-secondary mt-2">Belum ada skin di data master. ' + (admin_() ? 'Tambahkan lewat <a href="#/admin">Data Master › Skin hero</a>.' : 'Minta admin menambahkannya di data master.') + '</div>'
    : opsiSkin ? `<div class="input-group input-group-sm mt-3"><select class="form-select" id="skin-baru" aria-label="Skin yang akan ditambahkan"><option value="">- tambah skin -</option>${opsiSkin}</select><button class="btn btn-outline-info" id="skin-tambah">Tambah</button></div>`
      : '<div class="small text-secondary mt-2">Semua skin di data master sudah dimiliki.</div>';
  app.innerHTML = `
    <a href="#/pemain" class="small">‹ Pemain</a> · <a href="#/analisis/pemain/${esc(p._id)}" class="small">Analisis pemain</a>
    <h2 class="h4 mt-2">${esc(p.nickname)}</h2>
    <p class="text-secondary">${[p.nama_tim, p.nama_server, p.rank, p.lane_utama && 'lane utama ' + p.lane_utama].filter(Boolean).map(esc).join(' · ') || 'Belum ada keterangan.'}</p>
    <div class="row g-3"><div class="col-lg-7"><div class="card"><div class="card-body"><h6>Statistik per hero</h6>
      <div class="table-responsive"><table class="table table-sm tabel-rapat mb-0"><thead><tr><th>Hero</th><th>Match</th><th>Menang</th><th>Win rate</th><th>MMR</th></tr></thead><tbody>
      ${stat.map((s) => `<tr><td>${esc(s.hero)}</td><td>${s.total_match_hero}</td><td>${s.total_menang}</td><td>${s.win_rate}%</td><td>${s.mmr_hero}</td></tr>`).join('') || '<tr><td colspan="5" class="text-secondary">Belum ada data.</td></tr>'}</tbody></table></div></div></div></div>
    <div class="col-lg-5"><div class="card"><div class="card-body"><h6>Skin yang dimiliki (${skin.length})</h6>
      ${skin.map((s) => `<div class="d-flex justify-content-between align-items-center small border-bottom py-1"><span>${esc(s.nama_skin)}</span><span class="text-secondary">${esc(s.hero)} · ${esc(s.tier)}
        <button class="btn btn-sm btn-outline-danger py-0 ms-2" data-lepas="${esc(s.id_skin)}" aria-label="Lepas skin ${esc(s.nama_skin)}">Lepas</button></span></div>`).join('') || '<div class="text-secondary small">Belum punya skin.</div>'}
      ${formSkin}</div></div></div></div>`;
  const ubahSkin = async (aksi) => { try { await aksi(); await navigasi(); } catch (e) { toast(e.message); } };
  const tambah = $('#skin-tambah');
  if (tambah) tambah.addEventListener('click', () => {
    const v = $('#skin-baru').value;
    if (!v) return toast('Pilih skin dulu.', 'warning');
    tambah.disabled = true;
    ubahSkin(() => api('/api/players/' + id + '/skins', { method: 'POST', body: { id_skin: v } })).then(() => { tambah.disabled = false; });
  });
  $$('[data-lepas]').forEach((b) => b.addEventListener('click', () => {
    if (confirm('Lepas skin ini dari ' + p.nickname + '? Draft lama yang sudah memakainya tidak berubah.')) ubahSkin(() => api('/api/players/' + id + '/skins/' + encodeURIComponent(b.dataset.lepas), { method: 'DELETE' }));
  }));
}

// ===================== TIM & ROSTER =====================
const optLane = (lanes, sel, kosong) => `<option value="">${kosong}</option>` + lanes.map((l) => `<option${sel === l ? ' selected' : ''}>${esc(l)}</option>`).join('');
// Tanggal untuk <input type="date"> (zona Asia/Jakarta)
const tglInput = (d) => (d ? new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }) : '');
const tombolBaris = '<td class="text-nowrap"><button class="btn btn-sm btn-outline-info" data-aksi="simpan">Simpan</button> <button class="btn btn-sm btn-outline-danger" data-aksi="hapus">Hapus</button></td>';

async function daftarTim() {
  const tim = await api('/api/tim');
  app.innerHTML = `
    <h2 class="h4 mb-1">Tim &amp; Roster</h2>
    <p class="text-secondary small">Tim dibuat sekali dan rosternya dipakai di setiap match, jadi pemain tidak perlu dimasukkan satu per satu lagi.</p>
    <form id="form-tim" class="row g-2 mb-4 align-items-end">
      <div class="col-md-5"><label class="form-label small mb-0">Nama tim</label><input class="form-control" name="nama_tim" required maxlength="40" placeholder="mis. ONIC Esports"></div>
      <div class="col-md-3"><label class="form-label small mb-0">Singkatan (opsional)</label><input class="form-control" name="singkatan" maxlength="10" placeholder="mis. ONIC"></div>
      <div class="col-md-2"><button class="btn btn-info w-100">Tambah tim</button></div>
    </form>
    <div class="row g-3">
      ${tim.map((t) => `
        <div class="col-sm-6 col-lg-4"><a class="card format-card h-100 text-reset text-decoration-none${t.aktif === false ? ' opacity-50' : ''}" href="#/tim/${esc(t._id)}"><div class="card-body">
          <div class="d-flex justify-content-between align-items-start gap-2">
            <h6 class="mb-1">${esc(t.nama_tim)}${t.pemilik ? ` <span class="badge text-bg-dark border fw-normal">${esc(t.pemilik)}</span>` : ''}</h6>
            ${t.singkatan ? `<span class="badge text-bg-secondary">${esc(t.singkatan)}</span>` : ''}
          </div>
          <div class="small text-secondary">${t.jumlah_pemain} pemain aktif${t.aktif === false ? ' · <span class="text-warning">nonaktif</span>' : ''}</div>
        </div></a></div>`).join('') || '<div class="text-secondary">Belum ada tim. Tambahkan tim pertama di atas.</div>'}
    </div>`;

  $('#form-tim').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const t = await api('/api/tim', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      location.hash = '#/tim/' + t._id; // langsung ke roster tim baru
    } catch (er) { toast(er.message); }
  });
}

async function rosterTim(id) {
  const lanes = await api('/api/lanes');
  let hasil = null; // hasil tempel terakhir, tetap tampil setelah roster dimuat ulang

  async function render() {
    const { tim, pemain } = await api('/api/tim/' + id);
    const nAktif = pemain.filter((p) => p.aktif !== false).length;
    const panelHasil = !hasil ? '' : `
      <div class="alert alert-${hasil.ditambah.length ? 'success' : 'secondary'} small mt-3 mb-0">${hasil.ditambah.length} pemain ditambahkan.</div>
      ${hasil.dilewati.length ? `<div class="alert alert-warning small mt-2 mb-0"><b>${hasil.dilewati.length} baris dilewati:</b><ul class="mb-0 mt-1">
        ${hasil.dilewati.map((d) => `<li>Baris ${d.no}: <code>${esc(d.nickname)}</code> · ${esc(d.alasan)}</li>`).join('')}</ul></div>` : ''}`;

    app.innerHTML = `
      <a href="#/tim" class="small">‹ Tim</a> · <a href="#/analisis/tim/${esc(id)}" class="small">Analisis tim</a>
      <form id="form-tim" class="row g-2 my-2 align-items-end">
        <div class="col-md-5"><label class="form-label small mb-0">Nama tim</label><input class="form-control" name="nama_tim" value="${esc(tim.nama_tim)}" required maxlength="40"></div>
        <div class="col-6 col-md-2"><label class="form-label small mb-0">Singkatan</label><input class="form-control" name="singkatan" value="${esc(tim.singkatan || '')}" maxlength="10"></div>
        <div class="col-6 col-md-2"><div class="form-check form-switch mb-2"><input class="form-check-input" type="checkbox" name="aktif" id="tim-aktif" ${tim.aktif === false ? '' : 'checked'}><label class="form-check-label small" for="tim-aktif">Tim aktif</label></div></div>
        <div class="col-md-3 d-flex gap-2"><button class="btn btn-info flex-fill">Simpan</button><button type="button" class="btn btn-outline-danger" id="hapus-tim">Hapus</button></div>
      </form>
      ${tim.aktif === false ? '<div class="alert alert-warning small">Tim ini nonaktif. Aktifkan dulu untuk mengubah roster.</div>' : ''}

      <div class="card mb-3"><div class="card-body">
        <h6>Roster (<span id="jml-aktif">${nAktif}</span> aktif)</h6>
        <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat mb-0"><thead><tr><th>Nickname</th><th>Lane utama (opsional)</th><th>Aktif</th><th></th></tr></thead><tbody>
          ${pemain.map((p) => `<tr data-id="${esc(p._id)}">
            <td><input class="form-control form-control-sm" data-f="nickname" value="${esc(p.nickname)}" maxlength="30"></td>
            <td style="min-width:150px"><select class="form-select form-select-sm" data-f="lane_utama">${optLane(lanes, p.lane_utama, '- belum ditentukan -')}</select></td>
            <td><div class="form-check form-switch"><input class="form-check-input" type="checkbox" data-f="aktif" ${p.aktif === false ? '' : 'checked'}></div></td>
            ${tombolBaris}</tr>`).join('') || '<tr><td colspan="4" class="text-secondary">Roster masih kosong. Tempel daftar pemain di bawah.</td></tr>'}
        </tbody></table></div>
        <div class="form-text">Lane utama hanya petunjuk. Lane yang dimainkan di tiap match tetap dipilih saat pick.</div>
      </div></div>

      <div class="row g-3">
        <div class="col-lg-7"><div class="card h-100"><div class="card-body">
          <h6>Tempel banyak pemain sekaligus</h6>
          <textarea id="tempel" class="form-control font-monospace" rows="6" placeholder="Kairi, Jungle&#10;Rexy, Gold Lane&#10;Dhika"></textarea>
          <div class="form-text">Satu pemain per baris. Lane (setelah koma, titik koma, atau tab) boleh dikosongkan. Bisa langsung ditempel dari spreadsheet.</div>
          <button class="btn btn-info mt-2" id="btn-tempel">Tambahkan ke roster</button>
          ${panelHasil}
        </div></div></div>
        <div class="col-lg-5"><div class="card h-100"><div class="card-body">
          <h6>Tambah satu pemain</h6>
          <form id="form-pemain" class="row g-2">
            <div class="col-12"><input class="form-control" name="nickname" required maxlength="30" placeholder="Nickname (mis. pemain pengganti)"></div>
            <div class="col-12"><select class="form-select" name="lane_utama">${optLane(lanes, '', '- lane utama (opsional) -')}</select></div>
            <div class="col-12"><button class="btn btn-outline-info">Tambah pemain</button></div>
          </form>
        </div></div></div>
      </div>`;

    // Simpan dan hapus tim
    $('#form-tim').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        await api('/api/tim/' + id, { method: 'PUT', body: { nama_tim: f.nama_tim.value, singkatan: f.singkatan.value, aktif: f.aktif.checked } });
        toast('Tim tersimpan.', 'success'); await render();
      } catch (er) { toast(er.message); }
    });
    $('#hapus-tim').addEventListener('click', async () => {
      if (!confirm('Hapus tim ini beserta rosternya?')) return;
      try {
        const r = await api('/api/tim/' + id, { method: 'DELETE' });
        toast(r.pesan || 'Tim dihapus.', r.dinonaktifkan ? 'warning' : 'success');
        if (r.dihapus) location.hash = '#/tim'; else await render();
      } catch (er) { toast(er.message); }
    });

    // Roster: simpan dan hapus per baris
    $$('tr[data-id]').forEach((tr) => {
      const pid = tr.dataset.id;
      $('[data-aksi=simpan]', tr).addEventListener('click', async () => {
        const body = {};
        $$('[data-f]', tr).forEach((el) => { body[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; });
        try {
          await api('/api/players/' + pid, { method: 'PUT', body });
          $('#jml-aktif').textContent = $$('input[data-f=aktif]:checked').length;
          toast('Tersimpan.', 'success');
        } catch (er) { toast(er.message); }
      });
      $('[data-aksi=hapus]', tr).addEventListener('click', async () => {
        if (!confirm('Hapus pemain ini dari roster?')) return;
        try {
          const r = await api('/api/players/' + pid, { method: 'DELETE' });
          toast(r.pesan || 'Pemain dihapus.', r.dinonaktifkan ? 'warning' : 'success'); await render();
        } catch (er) { toast(er.message); }
      });
    });

    // Tambah pemain: tempel massal dan satuan
    $('#btn-tempel').addEventListener('click', async () => {
      const teks = $('#tempel').value;
      try {
        hasil = await api('/api/tim/' + id + '/pemain/tempel', { method: 'POST', body: { teks } });
        toast(hasil.ditambah.length + ' pemain ditambahkan.', hasil.ditambah.length ? 'success' : 'secondary'); await render();
      } catch (er) { toast(er.message); }
    });
    $('#form-pemain').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/tim/' + id + '/pemain', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
        hasil = null; toast('Pemain ditambahkan.', 'success'); await render();
      } catch (er) { toast(er.message); }
    });
  }

  await render();
}

// ===================== TURNAMEN =====================
async function halamanTurnamen() {
  const [daftar, formats] = await Promise.all([api('/api/turnamen'), api('/api/formats?semua=1')]);
  const optFormat = (sel) => '<option value="">- belum ditentukan -</option>' + formats.map((f) => `<option value="${esc(f._id)}"${sel === f._id ? ' selected' : ''}>${esc(f.nama_format)}</option>`).join('');

  app.innerHTML = `
    <h2 class="h4 mb-1">Turnamen</h2>
    <p class="text-secondary small">Turnamen mengelompokkan match yang dicatat. Format bawaan dipakai sebagai pilihan awal saat membuat match.</p>
    <form id="form-turnamen" class="row g-2 mb-4 align-items-end">
      <div class="col-md-4"><label class="form-label small mb-0">Nama turnamen</label><input class="form-control form-control-sm" name="nama_turnamen" required maxlength="80"></div>
      <div class="col-md-3"><label class="form-label small mb-0">Format bawaan</label><select class="form-select form-select-sm" name="id_format">${optFormat('')}</select></div>
      <div class="col-6 col-md-2"><label class="form-label small mb-0">Mulai</label><input class="form-control form-control-sm" type="date" name="tanggal_mulai"></div>
      <div class="col-6 col-md-2"><label class="form-label small mb-0">Selesai</label><input class="form-control form-control-sm" type="date" name="tanggal_selesai"></div>
      <div class="col-md-1"><button class="btn btn-info btn-sm w-100">Tambah</button></div>
    </form>
    <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat"><thead><tr><th>Nama</th><th>Format bawaan</th><th>Mulai</th><th>Selesai</th><th>Match</th><th>Aktif</th><th></th></tr></thead><tbody>
      ${daftar.map((t) => `<tr data-id="${esc(t._id)}">
        <td style="min-width:180px"><input class="form-control form-control-sm" data-f="nama_turnamen" value="${esc(t.nama_turnamen)}" maxlength="80"></td>
        <td><select class="form-select form-select-sm" data-f="id_format">${optFormat(t.id_format)}</select></td>
        <td><input class="form-control form-control-sm" type="date" data-f="tanggal_mulai" value="${tglInput(t.tanggal_mulai)}"></td>
        <td><input class="form-control form-control-sm" type="date" data-f="tanggal_selesai" value="${tglInput(t.tanggal_selesai)}"></td>
        <td>${t.jumlah_match}${t.jumlah_match ? ` <a class="small ms-1" href="#/analisis/turnamen/${esc(t._id)}">analisis</a>` : ''}</td>
        <td><div class="form-check form-switch"><input class="form-check-input" type="checkbox" data-f="aktif" ${t.aktif === false ? '' : 'checked'}></div></td>
        ${tombolBaris}</tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Belum ada turnamen.</td></tr>'}
    </tbody></table></div>`;

  $('#form-turnamen').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/turnamen', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      toast('Turnamen ditambahkan.', 'success'); await halamanTurnamen();
    } catch (er) { toast(er.message); }
  });
  $$('tr[data-id]').forEach((tr) => {
    const tid = tr.dataset.id;
    $('[data-aksi=simpan]', tr).addEventListener('click', async () => {
      const body = {};
      $$('[data-f]', tr).forEach((el) => { body[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; });
      try { await api('/api/turnamen/' + tid, { method: 'PUT', body }); toast('Tersimpan.', 'success'); } catch (er) { toast(er.message); }
    });
    $('[data-aksi=hapus]', tr).addEventListener('click', async () => {
      if (!confirm('Hapus turnamen ini?')) return;
      try {
        const r = await api('/api/turnamen/' + tid, { method: 'DELETE' });
        toast(r.pesan || 'Turnamen dihapus.', r.dinonaktifkan ? 'warning' : 'success'); await halamanTurnamen();
      } catch (er) { toast(er.message); }
    });
  });
}

// ===================== ANALISIS (tahap 3) =====================
// Angka dihitung oleh MongoDB (server/analisisService.js). Win rate = menang / match yang pemenangnya dicatat.
const fmtWr = (wr, dicatat) => (wr == null ? '<span class="text-secondary">-</span>' : `<b>${wr}%</b> <span class="small text-secondary">(${dicatat} dicatat)</span>`);
const kartuAngka = (label, nilai, ket) => `<div class="col-6 col-md-3"><div class="card h-100"><div class="card-body py-3 text-center">
  <div class="stat-angka">${nilai}</div><div class="small text-secondary">${esc(label)}</div>${ket ? `<div class="small text-secondary">${ket}</div>` : ''}</div></div></div>`;
const barDaftar = (rows, gradien, label = 'hero') => {
  const maks = Math.max(1, ...rows.map((r) => r.n));
  return rows.map((r) => `<div class="d-flex align-items-center gap-2 mb-1"><div style="width:96px" class="small text-truncate" title="${esc(r[label])}">${esc(r[label])}</div>
    <div class="flex-grow-1 bg-body-secondary rounded" style="height:16px"><div class="rounded" style="height:16px;width:${(r.n / maks) * 100}%;background:${gradien}"></div></div><div class="small" style="width:28px">${r.n}</div></div>`).join('') || '<div class="text-secondary small">Belum ada data.</div>';
};
const GRAD = { ban: 'linear-gradient(90deg,#be123c,#ff5470)', pick: 'linear-gradient(90deg,#7c3aed,#c026d3)', info: 'linear-gradient(90deg,#4f46e5,#4cc2ff)' };
const kartuIsi = (judul, isi, kolom = 'col-md-6') => `<div class="${kolom}"><div class="card h-100"><div class="card-body"><h6>${judul}</h6>${isi}</div></div></div>`;
const tabelAnalisis = (kepala, baris, kosong = 'Belum ada data.') => `<div class="table-responsive"><table class="table table-sm tabel-rapat mb-0"><thead><tr>${kepala.map((k) => `<th>${k}</th>`).join('')}</tr></thead><tbody>
  ${baris.map((b) => `<tr>${b.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${kepala.length}" class="text-secondary">${kosong}</td></tr>`}</tbody></table></div>`;
const menKal = (r) => `${r.menang} – ${r.kalah}`;
const belumAda = (teks) => `<div class="alert alert-secondary mt-3">${teks}</div>`;

async function halamanAnalisis(jenis, id) {
  const SUMBER = {
    tim: { label: 'Tim', url: '/api/tim', nama: (x) => x.nama_tim },
    turnamen: { label: 'Turnamen', url: '/api/turnamen', nama: (x) => x.nama_turnamen },
    pemain: { label: 'Pemain', url: '/api/players', nama: (x) => x.nickname + (x.nama_tim ? ' (' + x.nama_tim + ')' : '') },
  };
  jenis = SUMBER[jenis] ? jenis : 'tim';
  const s = SUMBER[jenis];
  const daftar = await api(s.url);
  app.innerHTML = `
    <h2 class="h4 mb-1">Analisis</h2>
    <p class="text-secondary small">Dihitung dari match yang sudah selesai. Win rate memakai match yang pemenangnya sudah dicatat, jadi match tanpa pemenang tidak dianggap kalah.</p>
    <ul class="nav nav-tabs mb-3">${Object.keys(SUMBER).map((k) => `<li class="nav-item"><a class="nav-link${k === jenis ? ' active' : ''}" href="#/analisis/${k}">${SUMBER[k].label}</a></li>`).join('')}</ul>
    <div class="row g-2 mb-3"><div class="col-md-5"><select class="form-select" id="pilih-analisis" aria-label="Pilih ${esc(s.label)}">
      <option value="">- pilih ${esc(s.label.toLowerCase())} -</option>
      ${daftar.map((x) => `<option value="${esc(x._id)}"${x._id === id ? ' selected' : ''}>${esc(s.nama(x))}</option>`).join('')}</select></div></div>
    <div id="hasil-analisis"></div>`;
  $('#pilih-analisis').addEventListener('change', (e) => { location.hash = '#/analisis/' + jenis + (e.target.value ? '/' + e.target.value : ''); });

  const isi = $('#hasil-analisis');
  if (!daftar.length) { isi.innerHTML = belumAda(`Belum ada ${esc(s.label.toLowerCase())}. Buat dulu lewat menu ${jenis === 'turnamen' ? '<a href="#/turnamen">Turnamen</a>' : '<a href="#/tim">Tim &amp; Roster</a>'}.`); return; }
  if (!id) { isi.innerHTML = belumAda('Pilih ' + esc(s.label.toLowerCase()) + ' untuk melihat analisisnya.'); return; }
  isi.innerHTML = '<div class="text-center text-secondary py-4"><div class="spinner-border"></div></div>';
  const r = await api('/api/analisis/' + jenis + '/' + encodeURIComponent(id));
  isi.innerHTML = { tim: analisisTimHtml, turnamen: analisisTurnamenHtml, pemain: analisisPemainHtml }[jenis](r);
}

function analisisTimHtml(r) {
  const k = r.ringkasan;
  if (!k.main) return belumAda(`<b>${esc(r.tim.nama_tim)}</b> belum punya match yang selesai. <a class="alert-link" href="#/setup">Buat match</a>.`);
  const sisi = (nama, cls, x) => `<div class="col-md-6"><div class="papan bg-sisi-${cls}"><h6 class="sisi-${cls}">${nama}</h6>
    <div>${x.main} match · menang–kalah ${menKal(x)}</div><div class="small">Win rate ${fmtWr(x.win_rate, x.dicatat)}</div></div></div>`;
  return `
    <h3 class="h5">${esc(r.tim.nama_tim)} ${r.tim.aktif ? '' : '<span class="badge text-bg-secondary">nonaktif</span>'}</h3>
    <div class="row g-3 mb-3">
      ${kartuAngka('Match selesai', k.main)}${kartuAngka('Menang – kalah', menKal(k))}
      ${kartuAngka('Win rate', k.win_rate == null ? '-' : k.win_rate + '%')}
      ${kartuAngka('Pemenang belum dicatat', k.main - k.dicatat)}
    </div>
    <div class="row g-3 mb-3">${sisi('Saat di Blue side', 'blue', r.per_sisi.BLUE)}${sisi('Saat di Red side', 'red', r.per_sisi.RED)}</div>
    <div class="row g-3">
      ${kartuIsi('Hero yang sering mereka ban', barDaftar(r.ban_sendiri, GRAD.ban))}
      ${kartuIsi('Hero yang sering di-ban lawan terhadap mereka', barDaftar(r.ban_lawan, GRAD.ban))}
      ${kartuIsi('Hero andalan (pick)', tabelAnalisis(['Hero', 'Pick', 'Win rate'], r.pick_sendiri.map((x) => [esc(x.hero), x.n, fmtWr(x.win_rate, x.dicatat)])))}
      ${kartuIsi('Hero yang sering dipick lawan', barDaftar(r.pick_lawan, GRAD.info))}
      ${kartuIsi('Per lane', tabelAnalisis(['Lane', 'Pick', 'Win rate'], r.per_lane.map((x) => [esc(x.lane), x.n, fmtWr(x.win_rate, x.dicatat)]), 'Isi lane lewat halaman Lengkapi pick.'))}
      ${kartuIsi('Per pemain', tabelAnalisis(['Pemain', 'Pick', 'Win rate'], r.per_pemain.map((x) => [`<a href="#/analisis/pemain/${esc(x._id)}">${esc(x.nickname)}</a>`, x.n, fmtWr(x.win_rate, x.dicatat)]), 'Isi pemain lewat halaman Lengkapi pick.'))}
      ${kartuIsi('Lawan yang pernah dihadapi', tabelAnalisis(['Lawan', 'Match', 'Menang – kalah', 'Win rate'], r.lawan.map((x) => [esc(x.nama_tim), x.main, menKal(x), fmtWr(x.win_rate, x.dicatat)])), 'col-12')}
    </div>`;
}

function analisisTurnamenHtml(r) {
  const k = r.ringkasan;
  if (!k.selesai) return belumAda(`<b>${esc(r.turnamen.nama_turnamen)}</b> belum punya match yang selesai${k.total ? ` (${k.total} match masih berjalan atau terjadwal)` : ''}.`);
  const pctSisi = (n) => (r.sisi.dicatat ? Math.round((n / r.sisi.dicatat) * 1000) / 10 + '%' : '-');
  return `
    <h3 class="h5">${esc(r.turnamen.nama_turnamen)} ${r.turnamen.aktif ? '' : '<span class="badge text-bg-secondary">nonaktif</span>'}</h3>
    <div class="row g-3 mb-3">
      ${kartuAngka('Match selesai', k.selesai, k.total > k.selesai ? (k.total - k.selesai) + ' belum selesai' : '')}
      ${kartuAngka('Blue menang', r.sisi.BLUE, pctSisi(r.sisi.BLUE))}${kartuAngka('Red menang', r.sisi.RED, pctSisi(r.sisi.RED))}
      ${kartuAngka('Pemenang dicatat', r.sisi.dicatat, 'dari ' + k.selesai + ' match')}
    </div>
    <div class="row g-3">
      ${kartuIsi('Klasemen (menang–kalah)', tabelAnalisis(['Tim', 'Match', 'Menang – kalah', 'Win rate'], r.klasemen.map((x) => [`<a href="#/analisis/tim/${esc(x._id)}">${esc(x.nama_tim)}</a>`, x.main, menKal(x), fmtWr(x.win_rate, x.dicatat)])), 'col-lg-7')}
      ${kartuIsi('Match per tahap', r.per_tahap.map((x) => `<span class="badge text-bg-secondary me-1 mb-1">${esc(x.tahap)}: ${x.n}</span>`).join('') || '<span class="text-secondary small">-</span>', 'col-lg-5')}
      ${kartuIsi('Hero paling sering di-ban', barDaftar(r.ban_teratas, GRAD.ban))}
      ${kartuIsi('Hero paling sering di-pick', tabelAnalisis(['Hero', 'Pick', 'Win rate'], r.pick_teratas.map((x) => [esc(x.hero), x.n, fmtWr(x.win_rate, x.dicatat)])))}
      ${kartuIsi('Presence (persen match yang memuat hero, ban atau pick)', tabelAnalisis(['Hero', 'Ban', 'Pick', 'Presence'], r.presence.map((x) => [esc(x.hero), x.ban, x.pick, '<b>' + x.presence + '%</b>'])), 'col-12')}
    </div>`;
}

function analisisPemainHtml(r) {
  const k = r.ringkasan, p = r.pemain;
  const tautan = `<a class="small" href="#/pemain/${esc(p._id)}">Profil &amp; skin</a>${p.id_tim ? ` · <a class="small" href="#/analisis/tim/${esc(p.id_tim)}">Analisis ${esc(p.nama_tim)}</a>` : ''}`;
  if (!k.main) return `<h3 class="h5">${esc(p.nickname)}</h3><div class="mb-2">${tautan}</div>${belumAda('Belum ada pick milik pemain ini di match yang selesai. Isi pemain lewat halaman <b>Lengkapi pick</b>.')}`;
  return `
    <h3 class="h5 mb-0">${esc(p.nickname)} ${p.aktif ? '' : '<span class="badge text-bg-secondary">nonaktif</span>'}</h3>
    <div class="text-secondary small mb-2">${[p.nama_tim, p.lane_utama && 'lane utama ' + p.lane_utama].filter(Boolean).map(esc).join(' · ')}</div><div class="mb-3">${tautan}</div>
    <div class="row g-3 mb-3">
      ${kartuAngka('Pick di match selesai', k.main)}${kartuAngka('Menang – kalah', menKal(k))}
      ${kartuAngka('Win rate', k.win_rate == null ? '-' : k.win_rate + '%')}${kartuAngka('Pemenang belum dicatat', k.main - k.dicatat)}
    </div>
    <div class="row g-3">
      ${kartuIsi('Hero pool', tabelAnalisis(['Hero', 'Pick', 'Win rate'], r.hero.map((x) => [esc(x.hero), x.n, fmtWr(x.win_rate, x.dicatat)])))}
      ${kartuIsi('Lane yang dimainkan', tabelAnalisis(['Lane', 'Pick', 'Win rate'], r.lane.map((x) => [esc(x.lane), x.n, fmtWr(x.win_rate, x.dicatat)]), 'Lane belum diisi di pick.'))}
      ${kartuIsi('Battle spell favorit', barDaftar(r.spell, GRAD.info, 'nama'))}
      ${kartuIsi('Emblem favorit', barDaftar(r.emblem, GRAD.pick, 'nama'))}
      ${kartuIsi('Pick terbaru', tabelAnalisis(['Tanggal', 'Hero', 'Lane', 'Sisi', 'Hasil'], r.terbaru.map((x) => [
        `<a href="#/match/${esc(x.id_match)}">${fmtTgl(x.tanggal)}</a>`, esc(x.hero), esc(x.lane || '-'), `<span class="sisi-${warna(x.sisi)}">${esc(x.sisi)}</span>`,
        x.hasil ? `<span class="badge text-bg-${x.hasil === 'Menang' ? 'success' : 'secondary'}">${x.hasil}</span>` : '<span class="text-secondary">belum dicatat</span>',
      ])), 'col-12')}
    </div>`;
}

// ===================== ADMIN (F1, F2) =====================
async function admin() {
  if (!admin_()) throw new Error('Halaman ini khusus admin.');
  const [heroes, roles, servers, formats, spells, emblems, skins] = await Promise.all([
    api('/api/heroes?semua=1'), api('/api/roles'), api('/api/servers'), api('/api/formats?semua=1'), api('/api/spells'), api('/api/emblems'), api('/api/master/hero_skin'),
  ]);
  const TIER = ['Basic', 'Elite', 'Epic', 'Special', 'Legend', 'Collector'];
  const optRole = (sel, kosong) => (kosong ? '<option value="">' + kosong + '</option>' : '') + roles.map((r) => `<option value="${esc(r._id)}"${sel === r._id ? ' selected' : ''}>${esc(r.nama_role)}</option>`).join('');
  const TAB = { hero: 'Hero', role: 'Role', server: 'Server', skin: 'Skin hero', spell: 'Battle spell', emblem: 'Emblem', format: 'Format draft' };
  app.innerHTML = `
    <h2 class="h4">Admin data master</h2>
    <ul class="nav nav-tabs mb-3" id="admin-tab">${Object.keys(TAB).map((t, i) => `<li class="nav-item"><button class="nav-link${i ? '' : ' active'}" data-a="${t}">${TAB[t]}</button></li>`).join('')}</ul>
    <div id="admin-isi"></div>`;

  const tombol = '<td class="text-nowrap"><button class="btn btn-sm btn-outline-info" data-aksi="simpan">Simpan</button> <button class="btn btn-sm btn-outline-danger" data-aksi="hapus">Hapus</button></td>';
  const panel = {
    hero() {
      return `<div class="alert alert-info small">Daftar hero dan role mengikuti data Mobile Legends. Harga BP bersifat opsional dan boleh dikosongkan.</div>
        <form id="form-hero" class="row g-2 mb-3 align-items-end">
          <div class="col-md-3"><label class="form-label small mb-0">Nama hero</label><input class="form-control form-control-sm" name="nama_hero" required maxlength="40"></div>
          <div class="col-md-2"><label class="form-label small mb-0">Harga BP (opsional)</label><input class="form-control form-control-sm" name="harga_bp" type="number" min="0"></div>
          <div class="col-md-2"><label class="form-label small mb-0">Role utama</label><select class="form-select form-select-sm" name="utama" required>${optRole('', '- pilih -')}</select></div>
          <div class="col-md-2"><label class="form-label small mb-0">Role sekunder</label><select class="form-select form-select-sm" name="sekunder">${optRole('', '(tidak ada)')}</select></div>
          <div class="col-md-3"><button class="btn btn-info btn-sm w-100">Tambah hero</button></div></form>
        <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat"><thead><tr><th>Hero</th><th>Harga BP</th><th>Role utama</th><th>Role sekunder</th><th>Status</th><th></th></tr></thead><tbody>
        ${heroes.map((h) => {
          const u = h.roles.find((r) => r.jenis_role === 'Utama'), s = h.roles.find((r) => r.jenis_role === 'Sekunder');
          return `<tr data-id="${esc(h._id)}"><td><input class="form-control form-control-sm" data-f="nama_hero" value="${esc(h.nama_hero)}"></td>
            <td style="width:110px"><input class="form-control form-control-sm" data-f="harga_bp" type="number" min="0" value="${h.harga_bp ?? ''}" placeholder="-"></td>
            <td><select class="form-select form-select-sm" data-f="utama">${optRole(u && u.id_role, '- pilih -')}</select></td>
            <td><select class="form-select form-select-sm" data-f="sekunder">${optRole(s && s.id_role, '(tidak ada)')}</select></td>
            <td><div class="form-check form-switch"><input class="form-check-input" type="checkbox" data-f="aktif" ${h.aktif ? 'checked' : ''}></div></td>
            ${tombol}</tr>`;
        }).join('')}</tbody></table></div>`;
    },
    role() { return sederhana('role', 'nama_role', roles); },
    server() { return sederhana('server', 'nama_server', servers); },
    skin() {
      const optTier = (sel) => TIER.map((t) => `<option${sel === t ? ' selected' : ''}>${t}</option>`).join('');
      const aktif = heroes.filter((h) => h.aktif).sort((a, b) => a.nama_hero.localeCompare(b.nama_hero, 'id'));
      return `<div class="alert alert-info small">Skin yang Anda tambahkan di sini tersedia bagi analis untuk diberikan ke pemain melalui profil pemain. Skin yang sudah dimiliki pemain tidak bisa dihapus sebelum dilepas oleh analis.</div>
        <form id="form-skin" class="row g-2 mb-3 align-items-end">
          <div class="col-md-3"><label class="form-label small mb-0">Hero</label><select class="form-select form-select-sm" name="id_hero" required><option value="">- pilih -</option>${aktif.map((h) => `<option value="${esc(h._id)}">${esc(h.nama_hero)}</option>`).join('')}</select></div>
          <div class="col-md-3"><label class="form-label small mb-0">Nama skin</label><input class="form-control form-control-sm" name="nama_skin" required maxlength="60"></div>
          <div class="col-md-2"><label class="form-label small mb-0">Tier</label><select class="form-select form-select-sm" name="tier" required>${optTier('Epic')}</select></div>
          <div class="col-md-2"><label class="form-label small mb-0">Harga diamond (opsional)</label><input class="form-control form-control-sm" name="harga_diamond" type="number" min="0"></div>
          <div class="col-md-2"><button class="btn btn-info btn-sm w-100">Tambah skin</button></div></form>
        <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat"><thead><tr><th>ID</th><th>Hero</th><th>Skin</th><th>Tier</th><th>Diamond</th><th></th></tr></thead><tbody>
        ${skins.map((s) => `<tr data-id="${esc(s._id)}"><td>${esc(s._id)}</td><td>${esc(s.nama_hero || s.id_hero)}</td>
          <td><input class="form-control form-control-sm" data-f="nama_skin" value="${esc(s.nama_skin)}" maxlength="60"></td>
          <td style="width:130px"><select class="form-select form-select-sm" data-f="tier">${optTier(s.tier)}</select></td>
          <td style="width:120px"><input class="form-control form-control-sm" data-f="harga_diamond" type="number" min="0" value="${s.harga_diamond ?? ''}" placeholder="-"></td>${tombol}</tr>`).join('') || '<tr><td colspan="6" class="text-secondary">Belum ada skin.</td></tr>'}</tbody></table></div>`;
    },
    spell() {
      return `<form id="form-spell" class="row g-2 mb-3 align-items-end">
          <div class="col-md-3"><label class="form-label small mb-0">Nama spell</label><input class="form-control form-control-sm" name="nama_spell" required maxlength="40"></div>
          <div class="col-md-2"><label class="form-label small mb-0">Cooldown (dtk)</label><input class="form-control form-control-sm" name="cooldown_detik" type="number" min="0" required></div>
          <div class="col-md-2"><label class="form-label small mb-0">Level unlock</label><input class="form-control form-control-sm" name="level_unlock" type="number" min="1" required></div>
          <div class="col-md-2"><button class="btn btn-info btn-sm w-100">Tambah</button></div></form>
        <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat"><thead><tr><th>ID</th><th>Spell</th><th>Cooldown (dtk)</th><th>Level unlock</th><th>Deskripsi</th><th></th></tr></thead><tbody>
        ${spells.map((s) => `<tr data-id="${esc(s._id)}"><td>${esc(s._id)}</td>
          <td><input class="form-control form-control-sm" data-f="nama_spell" value="${esc(s.nama_spell)}"></td>
          <td style="width:120px"><input class="form-control form-control-sm" data-f="cooldown_detik" type="number" min="0" value="${s.cooldown_detik}"></td>
          <td style="width:120px"><input class="form-control form-control-sm" data-f="level_unlock" type="number" min="1" value="${s.level_unlock}"></td>
          <td class="small text-secondary">${esc(s.deskripsi || '')}</td>${tombol}</tr>`).join('')}</tbody></table></div>`;
    },
    emblem() {
      const atr = (e) => (e.atribut || []).map((a) => esc(a.nama) + ' +' + a.nilai + (a.persen ? '%' : '')).join(', ') || '-';
      return `<div class="alert alert-info small">Emblem terdiri dari 7 set (Common dan 6 role). Atribut dasar tiap set ditampilkan di bawah; ubah atribut langsung di koleksi <code>emblem</code>.</div>
        <form id="form-emblem" class="row g-2 mb-3"><div class="col-md-5"><input class="form-control form-control-sm" name="nama_emblem" placeholder="Nama emblem baru" required maxlength="40"></div><div class="col-md-2"><button class="btn btn-info btn-sm w-100">Tambah</button></div></form>
        <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat"><thead><tr><th>ID</th><th>Emblem</th><th>Atribut dasar</th><th></th></tr></thead><tbody>
        ${emblems.map((e) => `<tr data-id="${esc(e._id)}"><td>${esc(e._id)}</td><td><input class="form-control form-control-sm" data-f="nama_emblem" value="${esc(e.nama_emblem)}"></td><td class="small text-secondary">${atr(e)}</td>${tombol}</tr>`).join('')}</tbody></table></div>`;
    },
    format() {
      return `<div class="alert alert-info small">Urutan ban dan pick setiap format disimpan di koleksi <code>draft_format</code>. Di sini kamu bisa mengaktifkan atau menonaktifkan format yang muncul di layar Setup.</div>
        <div class="table-responsive"><table class="table table-sm align-middle tabel-rapat"><thead><tr><th>Format</th><th>Kategori</th><th>Ban</th><th>Pick</th><th>Detik/giliran</th><th>Urutan</th><th>Aktif</th></tr></thead><tbody>
        ${formats.map((f) => `<tr><td>${esc(f.nama_format)}</td><td>${esc(f.kategori)}</td><td>${f.total_ban}</td><td>${f.total_pick}</td><td>${f.durasi_giliran_detik}</td><td>${urutanHtml(f.urutan)}</td>
          <td><div class="form-check form-switch"><input class="form-check-input" type="checkbox" data-format="${esc(f._id)}" ${f.aktif ? 'checked' : ''}></div></td></tr>`).join('')}</tbody></table></div>`;
    },
  };

  function sederhana(koleksi, field, data) {
    return `<form id="form-${koleksi}" class="row g-2 mb-3"><div class="col-md-5"><input class="form-control form-control-sm" name="${field}" placeholder="Nama baru" required maxlength="40"></div><div class="col-md-2"><button class="btn btn-info btn-sm w-100">Tambah</button></div></form>
      <table class="table table-sm align-middle tabel-rapat"><thead><tr><th>ID</th><th>Nama</th><th></th></tr></thead><tbody>
      ${data.map((d) => `<tr data-id="${esc(d._id)}"><td>${esc(d._id)}</td><td><input class="form-control form-control-sm" data-f="${field}" value="${esc(d[field])}"></td>${tombol}</tr>`).join('')}</tbody></table>`;
  }

  async function segarkan(tab) { await admin(); $(`[data-a=${tab}]`).click(); }

  function pasang(tab) {
    const isi = $('#admin-isi'); isi.innerHTML = panel[tab]();
    const koleksi = { hero: 'hero', role: 'role', server: 'server', skin: 'hero_skin', spell: 'spell', emblem: 'emblem' }[tab];
    const form = $('form', isi);
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      try { await api('/api/master/' + koleksi, { method: 'POST', body: d }); toast('Data ditambahkan.', 'success'); await segarkan(tab); } catch (er) { toast(er.message); }
    });
    $$('tr[data-id]', isi).forEach((tr) => {
      const id = tr.dataset.id;
      const simp = $('[data-aksi=simpan]', tr), hap = $('[data-aksi=hapus]', tr);
      simp.addEventListener('click', async () => {
        const body = {};
        $$('[data-f]', tr).forEach((el) => { body[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; });
        try {
          await api('/api/master/' + koleksi + '/' + id, { method: 'PUT', body });
          if (tab === 'hero' && body.utama) await api('/api/heroes/' + id + '/roles', { method: 'PUT', body: { utama: body.utama, sekunder: body.sekunder || null } });
          toast('Tersimpan.', 'success');
        } catch (er) { toast(er.message); }
      });
      hap.addEventListener('click', async () => {
        if (!confirm('Hapus data ini?')) return;
        try { const r = await api('/api/master/' + koleksi + '/' + id, { method: 'DELETE' }); toast(r.pesan || 'Data dihapus.', r.dinonaktifkan ? 'warning' : 'success'); await segarkan(tab); } catch (er) { toast(er.message); }
      });
    });
    $$('[data-format]', isi).forEach((el) => el.addEventListener('change', async () => {
      try { await api('/api/master/draft_format/' + el.dataset.format, { method: 'PUT', body: { aktif: el.checked } }); toast('Format diperbarui.', 'success'); } catch (er) { el.checked = !el.checked; toast(er.message); }
    }));
  }

  $$('[data-a]').forEach((b) => b.addEventListener('click', () => { $$('[data-a]').forEach((x) => x.classList.toggle('active', x === b)); pasang(b.dataset.a); }));
  pasang('hero');
}
