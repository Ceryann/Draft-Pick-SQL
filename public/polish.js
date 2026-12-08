'use strict';
/*
 * polish.js - merapikan Beranda dan kartu akun (dimuat SETELAH app.js dan ux.js, lihat app.html).
 *
 * Seperti ux.js, file ini mengganti halaman lewat tabel `rute` tanpa mengubah app.js.
 * Fungsi beranda() lama di app.js tidak dipakai lagi dan boleh dihapus.
 */
(function () {
  // ---------------------------------------------------------------------
  // Beranda
  // ---------------------------------------------------------------------
  async function berandaPolish() {
    if (admin_()) return berandaAdmin();
    const [r, ring, jalan, jadwal] = await Promise.all([
      api('/api/matches?limit=5'), api('/api/stats/ringkasan'),
      api('/api/matches?status=Berlangsung&limit=5'), api('/api/matches?status=Terjadwal&limit=5'),
    ]);
    const kosong = r.total === 0;
    // Jumlah tim hanya dibutuhkan untuk menandai langkah awal, jadi hanya diambil saat belum ada match.
    const tim = kosong ? await api('/api/tim').catch(() => []) : [];
    const timAktif = tim.filter((t) => t.aktif !== false).length;
    const namaMatch = (m) => m.nama_match || m.tim.map((t) => t.nama).join(' vs ');

    const statistik = [
      ['Match selesai', ring.total_match], ['Total ban', ring.total_ban],
      ['Total pick', ring.total_pick], ['Timeout', ring.total_timeout],
    ];
    const langkah = [
      {
        href: '#/tim', judul: 'Buat tim dan isi roster', selesai: timAktif >= 2,
        ket: timAktif >= 2 ? timAktif + ' tim aktif sudah siap.' : 'Dibutuhkan minimal dua tim aktif. Roster bisa ditempel sekaligus dari spreadsheet.',
      },
      { href: '#/setup', judul: 'Buat match pertama', ket: 'Pilih format, tim Blue dan Red, lalu beri nama match atau turnamen bila perlu.' },
      { href: '#/riwayat', judul: 'Lengkapi pick dan catat pemenang', ket: 'Pemain, lane, spell, dan emblem boleh menyusul setelah draft selesai.' },
    ];
    const sekarang = langkah.findIndex((l) => !l.selesai);

    app.innerHTML = `
      <div class="row g-4 align-items-center beranda-hero">
        <div class="col-lg-7">
          <h1 class="judul-utama">Catat dan analisis draft pick turnamen Mobile Legends.</h1>
          <p class="beranda-lead">Siapkan tim dan roster sekali, lalu pakai di setiap match. Pilih hero lalu lengkapi detail pemain, lane, spell, emblem, dan skin langsung saat draft maupun belakangan.</p>
          <div class="beranda-aksi">
            <a class="btn btn-info" href="#/setup">Match Baru</a>
            <a class="btn btn-outline-secondary" href="#/tim">Tim &amp; Roster</a>
            <a class="btn btn-outline-secondary" href="#/riwayat">Riwayat</a>
          </div>
        </div>
        <div class="col-lg-5">
          <dl class="stat-panel" aria-label="Ringkasan data">
            ${statistik.map(([label, nilai]) => `<div><dt>${esc(label)}</dt><dd>${esc(nilai)}</dd></div>`).join('')}
          </dl>
        </div>
      </div>

      ${jalan.data.length ? `<div class="alert alert-warning"><b>Ada draft yang belum selesai.</b> ${jalan.data.map((m) => `<a class="alert-link ms-2" href="#/draft/${esc(m._id)}">${esc(namaMatch(m))}</a>`).join('')}</div>` : ''}
      ${jadwal.data.length ? `<div class="alert alert-info"><b>Match terjadwal.</b> ${jadwal.data.map((m) => `<a class="alert-link ms-2" href="#/match/${esc(m._id)}">${esc(namaMatch(m))} (${fmtTgl(m.tanggal_match)})</a>`).join('')}</div>` : ''}

      ${kosong ? `
      <div class="row"><div class="col-lg-7">
        <div class="card langkah-awal"><div class="card-body">
          <h2 class="h6">Langkah awal</h2>
          <ol>
            ${langkah.map((l, i) => `
            <li class="${l.selesai ? 'selesai' : i === sekarang ? 'sekarang' : ''}">
              <a href="${l.href}"${i === sekarang ? ' aria-current="step"' : ''}>
                <span class="langkah-no" aria-hidden="true">${l.selesai ? '✓' : i + 1}</span>
                <span><span class="langkah-judul">${esc(l.judul)}${l.selesai ? '<span class="visually-hidden"> (selesai)</span>' : ''}</span>
                <span class="langkah-ket">${esc(l.ket)}</span></span>
              </a>
            </li>`).join('')}
          </ol>
        </div></div>
      </div></div>` : `
      <div class="bagian-kepala">
        <h2>Match terbaru</h2>
        <a class="small" href="#/riwayat">Lihat semua riwayat</a>
      </div>
      ${tabelMatch(r.data)}`}`;
  }

  // ---------------------------------------------------------------------
  // Kartu akun: inisial nama di avatar (app.js hanya mengisi nama dan peran)
  // ---------------------------------------------------------------------
  const nama = document.getElementById('akun-nama'), inisial = document.getElementById('akun-inisial');
  if (nama && inisial) {
    const isi = () => { inisial.textContent = (nama.textContent.trim()[0] || '').toUpperCase(); };
    new MutationObserver(isi).observe(nama, { childList: true, characterData: true, subtree: true });
    isi();
  }

  // ---------------------------------------------------------------------
  // Pasang ke tabel rute app.js
  // ---------------------------------------------------------------------
  const rBeranda = rute.find(([re]) => re.test('#/'));
  if (rBeranda) rBeranda[1] = berandaPolish;
})();
