'use strict';
/*
 * ux.js - perbaikan kenyamanan pemakaian (dimuat SETELAH app.js, lihat app.html).
 *
 * Isinya mengganti atau membungkus halaman di app.js lewat tabel `rute`, tanpa mengubah app.js:
 *   draft      : ubah langkah mana pun lewat modal (hero, pemain, lane, spell, emblem), isi langkah Timeout,
 *                timer yang bisa dijeda dan dilanjutkan dari waktu langkah sebelumnya, Timeout otomatis bisa dimatikan,
 *                Enter kedua mengonfirmasi, fokus kembali ke kotak cari, bar Konfirmasi menempel di ponsel.
 *   lengkapi   : tiap kartu disimpan sendiri tanpa menghapus isian kartu lain, "Simpan semua", langkah Timeout bisa diisi,
 *                pemain dan lane yang sudah dipakai kartu lain langsung dinonaktifkan, lane terisi dari lane utama pemain.
 *   ringkasan  : pemenang tidak terpilih sejak awal, harus memilih secara sadar.
 *   match      : pemenang bisa diisi atau diubah setelah match ditutup, "Game berikutnya", ekspor CSV, cetak.
 *   setup      : mengingat pilihan terakhir, tombol tukar sisi.
 *   riwayat    : filter turnamen dan tim, ukuran halaman.
 *   pemain     : analis bisa membuat skin baru.
 *   analisis   : ekspor CSV dan cetak.
 * Fungsi lama di app.js (draft, lengkapi, ringkasan, riwayat, profilPemain) tidak dipakai lagi dan boleh dihapus.
 * Semua nama di sini berada di dalam IIFE supaya tidak bentrok dengan deklarasi di app.js.
 */
(function () {
  // ---------------------------------------------------------------------
  // Pembantu umum
  // ---------------------------------------------------------------------
  const LS = {
    ambil(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    simpan(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* penyimpanan penuh atau diblokir: abaikan */ } },
  };
  const kunciLS = (nama) => 'dps.' + (pengguna ? pengguna._id : '-') + '.' + nama;
  const cariHero = (daftar, teks) => {
    const k = String(teks || '').trim().toLowerCase();
    return k ? daftar.find((h) => h.nama_hero.toLowerCase() === k) || null : null;
  };

  // Modal Bootstrap yang dibersihkan sendiri (juga saat pindah halaman)
  let modalAktif = null;
  function tutupModal() {
    if (modalAktif) { try { modalAktif.modal.dispose(); } catch (e) { /* sudah dibuang */ } modalAktif.el.remove(); modalAktif = null; }
    document.querySelectorAll('.modal-backdrop').forEach((x) => x.remove());
    document.body.classList.remove('modal-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('padding-right');
  }
  function bukaModal(judul, isi, { simpan = 'Simpan', onSimpan } = {}) {
    tutupModal();
    const el = document.createElement('div');
    el.className = 'modal fade';
    el.tabIndex = -1;
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="modal-dialog modal-dialog-scrollable"><div class="modal-content">'
      + '<div class="modal-header"><h5 class="modal-title h6 mb-0">' + judul + '</h5><button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Tutup"></button></div>'
      + '<div class="modal-body">' + isi + '</div>'
      + '<div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Batal</button><button type="button" class="btn btn-info" data-simpan>' + simpan + '</button></div>'
      + '</div></div>';
    document.body.appendChild(el);
    const modal = new bootstrap.Modal(el);
    el.addEventListener('hidden.bs.modal', () => {
      try { modal.dispose(); } catch (e) { /* abaikan */ }
      el.remove();
      if (modalAktif && modalAktif.el === el) modalAktif = null;
    });
    const tombol = $('[data-simpan]', el);
    tombol.addEventListener('click', async () => {
      tombol.disabled = true;
      try { await onSimpan(); } catch (e) { toast(e.message); }
      tombol.disabled = false;
    });
    modalAktif = { el, modal };
    modal.show();
    return { el, tutup: () => modal.hide() };
  }
  const modalTerbuka = () => Boolean(document.querySelector('.modal.show'));

  // CSV: BOM supaya Excel membaca UTF-8; sel berawalan = + - @ diberi tanda kutip agar tidak dibaca sebagai rumus
  const csvSel = (v) => {
    if (typeof v === 'number') return String(v);
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  function unduhCsv(nama, baris) {
    const teks = '\ufeff' + baris.map((r) => r.map(csvSel).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([teks], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = nama;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const rapat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  // ---------------------------------------------------------------------
  // Isian detail pick (pemain, lane, skin, spell, emblem)
  // Beda dari versi app.js: pemain membawa lane utamanya (data-lane); memilih pemain mengisi lane bila masih kosong.
  // ---------------------------------------------------------------------
  function formDetailUx(idp, o) {
    const n = o.nilai || {};
    const pemain = o.roster.map((p) => {
      const dipakai = o.sudahPick.has(p._id) && n.id_player !== p._id;
      return '<option value="' + esc(p._id) + '" data-nama="' + esc(p.nickname) + '" data-lane="' + esc(p.lane_utama || '') + '"'
        + (n.id_player === p._id ? ' selected' : '') + (dipakai ? ' disabled' : '') + '>' + esc(p.nickname) + (dipakai ? ' (sudah pick)' : '') + '</option>';
    }).join('');
    const lane = o.lanes.map((x) => '<option' + (n.lane === x ? ' selected' : '') + (o.laneDipakai.has(x) && n.lane !== x ? ' disabled' : '') + '>' + esc(x) + '</option>').join('');
    const spell = o.spells.map((s) => '<option value="' + esc(s._id) + '"' + (n.id_spell === s._id ? ' selected' : '') + '>' + esc(s.nama_spell) + '</option>').join('');
    const emblem = o.emblems.map((e) => '<option value="' + esc(e._id) + '"' + (n.id_emblem === e._id ? ' selected' : '') + '>' + esc(e.nama_emblem) + '</option>').join('');
    return `
    <div class="row g-2">
      <div class="col-6"><label class="form-label small mb-1" for="${idp}-pemain">Pemain</label>
        <select id="${idp}-pemain" class="form-select form-select-sm"><option value="">- belum diisi -</option>${pemain}</select></div>
      <div class="col-6"><label class="form-label small mb-1" for="${idp}-lane">Lane</label>
        <select id="${idp}-lane" class="form-select form-select-sm"><option value="">- belum diisi -</option>${lane}</select></div>
      <div class="col-12"><label class="form-label small mb-1" for="${idp}-skin">Skin (milik pemain)</label>
        <select id="${idp}-skin" class="form-select form-select-sm"><option value="">Tanpa skin</option></select></div>
      <div class="col-6"><label class="form-label small mb-1" for="${idp}-spell">Battle spell</label>
        <select id="${idp}-spell" class="form-select form-select-sm"><option value="">- opsional -</option>${spell}</select></div>
      <div class="col-6"><label class="form-label small mb-1" for="${idp}-emblem">Emblem</label>
        <select id="${idp}-emblem" class="form-select form-select-sm"><option value="">- opsional -</option>${emblem}</select></div>
    </div>`;
  }
  // Mengembalikan { segarkan, siap }: siap = janji yang selesai setelah daftar skin awal terisi.
  function pasangDetailUx(idp, ambilHero, spells, skinAwal) {
    const sel = (k) => $('#' + idp + '-' + k);
    const segarkan = async (pilih) => {
      const skin = sel('skin'), p = sel('pemain').value, h = ambilHero();
      skin.innerHTML = '<option value="">Tanpa skin</option>';
      if (!p || !h) return;
      (await api('/api/players/' + p + '/skins?id_hero=' + h)).forEach((s) => skin.insertAdjacentHTML('beforeend', '<option value="' + esc(s._id) + '">' + esc(s.nama_skin) + ' (' + esc(s.tier) + ')</option>'));
      if (pilih) skin.value = pilih;
    };
    sel('pemain').addEventListener('change', () => {
      const o = sel('pemain').selectedOptions[0], lane = o && o.dataset.lane, ls = sel('lane');
      if (lane && !ls.value) {
        const opt = [...ls.options].find((x) => x.value === lane && !x.disabled);
        if (opt) { ls.value = lane; ls.dispatchEvent(new Event('change', { bubbles: true })); }
      }
      segarkan().catch((e) => toast(e.message));
    });
    sel('lane').addEventListener('change', (e) => {
      const r = spells.find((s) => s.nama_spell === 'Retribution'), sp = sel('spell');
      if (e.target.value === 'Jungle' && r && !sp.value) sp.value = r._id;
    });
    const siap = segarkan(skinAwal).catch((e) => toast(e.message));
    return { segarkan, siap };
  }

  // ---------------------------------------------------------------------
  // 1. LAYAR DRAFT
  // ---------------------------------------------------------------------
  async function draftUx(id) {
    let st = await api('/api/matches/' + id + '/state');
    if (st.match.status === 'Selesai' || st.match.status === 'Terjadwal') { location.hash = '#/match/' + id; return; }
    const [heroes, roles, lanes, spells, emblems] = await Promise.all([
      api('/api/heroes'), api('/api/roles'), api('/api/lanes'), api('/api/spells'), api('/api/emblems'),
    ]);
    let dipilih = null, filterRole = '', cari = '', timer = null, kirim = false, jeda = false, tickTerakhir = Date.now();
    const kunciAuto = kunciLS('timeoutAuto');
    const otomatis = () => LS.ambil(kunciAuto, true) !== false;

    // Waktu yang sudah terpakai di giliran ini. Dihitung dari saat langkah sebelumnya dicatat (server), jadi muat ulang
    // halaman tidak mengembalikan timer ke penuh. Bila sudah lewat batas (mis. setelah undo lama), mulai dari nol.
    function elapsedAwal() {
      const e = Date.now() - new Date(st.mulai_giliran).getTime();
      return Number.isFinite(e) && e > 0 && e < st.format.durasi_giliran_detik * 1000 ? e : 0;
    }
    let terpakaiMs = elapsedAwal();
    bersihkan = () => { clearInterval(timer); document.body.classList.remove('draft-aktif'); tutupModal(); };

    function render() {
      const l = st.langkah_berikut, f = st.format, kolomMax = f.urutan.length;
      if (!l) { clearInterval(timer); return renderSelesai(); }
      document.body.classList.add('draft-aktif');
      const gulir = $('#grid') ? $('#grid').scrollTop : 0;
      const sisi = l.sisi, tim = st.teams[sisi].nama_tim, pick = l.tipe === 'PICK';
      const aksiPick = st.aksi.filter((a) => a.tipe_aksi === 'PICK');
      const sudahPick = new Set(aksiPick.filter((a) => a.id_player).map((a) => a.id_player));
      const laneDipakai = new Set(aksiPick.filter((a) => a.sisi === sisi && a.lane).map((a) => a.lane));
      const terpakai = new Set(st.terpakai);
      const sisaAwal = Math.max(0, f.durasi_giliran_detik - Math.floor(terpakaiMs / 1000));
      const namaPilihan = dipilih ? esc((heroes.find((h) => h._id === dipilih) || {}).nama_hero || '-') : '-';

      const konteksMatch = [st.match.nama_match, labelMatch({ turnamen: (st.turnamen || {}).nama_turnamen, tahap: st.match.tahap, game_ke: st.match.game_ke })].filter(Boolean).join(' · ');

      app.innerHTML = `
      <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
        <div><span class="badge text-bg-info">${esc(f.nama_format)}</span>
          <span class="text-secondary small">${esc(konteksMatch)} · Langkah ${l.turn} dari ${kolomMax} · fase ${esc(l.fase)}</span></div>
        <div class="progress flex-grow-1" style="max-width:320px;height:8px"><div class="progress-bar" style="width:${(st.aksi.length / kolomMax) * 100}%"></div></div>
      </div>
      ${panelSeri(st.seri, id)}
      <div class="banner-giliran ${warna(sisi)} p-3 mb-3 d-flex justify-content-between align-items-center gap-2">
        <div><div class="small text-secondary">Giliran</div>
          <div class="h4 mb-0 sisi-${warna(sisi)}">${esc(tim)} <span class="small">(${sisi})</span></div>
          <div class="fw-semibold">${pick ? 'PICK hero' : 'BAN hero'}</div></div>
        <div class="text-end"><div class="timer" id="timer" role="timer" aria-label="Sisa waktu giliran">${sisaAwal}</div>
          <div class="small text-secondary" id="ket-timer">${jeda ? 'dijeda' : 'detik'}</div>
          <div class="d-flex gap-2 justify-content-end align-items-center mt-1">
            <button class="btn btn-outline-secondary btn-sm py-0" id="jeda" type="button">${jeda ? 'Lanjut' : 'Jeda'}</button>
            <div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" id="auto-timeout"${otomatis() ? ' checked' : ''}><label class="form-check-label small" for="auto-timeout">Timeout otomatis</label></div>
          </div></div>
      </div>
      <div class="row g-3">
        <div class="col-lg-8">
          <div class="d-flex gap-2 mb-2">
            <input id="cari" class="form-control" placeholder="Cari hero... (Enter memilih, Enter lagi mengonfirmasi)" aria-label="Cari hero" autocomplete="off" value="${esc(cari)}">
            <select id="filter-role" class="form-select" style="max-width:160px" aria-label="Filter role hero"><option value="">Semua role</option>${roles.map((r) => `<option value="${esc(r._id)}"${filterRole === r._id ? ' selected' : ''}>${esc(r.nama_role)}</option>`).join('')}</select>
          </div>
          <div class="hero-grid" id="grid"></div>
        </div>
        <div class="col-lg-4">
          <div class="card mb-3"><div class="card-body">
            <div class="small text-secondary">Hero dipilih</div>
            <div class="h5" id="pilihan">${namaPilihan}</div>
            ${pick ? `<div class="small text-secondary mb-2">Detail pick opsional — boleh dikosongkan dan dilengkapi nanti.</div>${formDetailUx('d', { roster: st.roster[sisi], lanes, spells, emblems, sudahPick, laneDipakai })}<div class="mb-2"></div>` : ''}
            <div class="d-grid gap-2">
              <button class="btn btn-${pick ? 'success' : 'danger'}" id="konfirmasi" type="button">${pick ? 'Konfirmasi Pick' : 'Konfirmasi Ban'}</button>
              <button class="btn btn-outline-warning btn-sm" id="timeout" type="button">Catat Timeout</button>
            </div>
          </div></div>
          <div class="d-flex flex-wrap gap-2 mb-3">
            <button class="btn btn-outline-secondary btn-sm" id="undo" type="button" ${st.aksi.length ? '' : 'disabled'}>Batalkan langkah terakhir</button>
            <button class="btn btn-outline-danger btn-sm" data-batal-match="${esc(id)}" type="button">Batalkan match</button>
          </div>
        </div>
      </div>
      <hr>${papanHtml()}
      <div class="bar-konfirmasi d-lg-none" id="bar-konfirmasi">
        <div class="bar-hero"><div class="small text-secondary">${pick ? 'Pick' : 'Ban'} · ${esc(tim)}</div><div class="fw-semibold text-truncate" id="pilihan-bar">${namaPilihan}</div></div>
        <button class="btn btn-${pick ? 'success' : 'danger'}" id="konfirmasi-bar" type="button">${pick ? 'Konfirmasi Pick' : 'Konfirmasi Ban'}</button>
      </div>`;

      gambarGrid(terpakai);
      $('#grid').scrollTop = gulir;
      umumkan('Giliran ' + tim + ', ' + sisi + ': ' + (pick ? 'pick' : 'ban') + ' hero. Langkah ' + l.turn + ' dari ' + kolomMax + '.');

      const cariEl = $('#cari');
      cariEl.addEventListener('input', (e) => { cari = e.target.value; gambarGrid(terpakai); });
      // Enter pertama memilih hero bila hasil tinggal satu; Enter berikutnya mengonfirmasi hero yang terpilih.
      cariEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { cari = ''; cariEl.value = ''; gambarGrid(terpakai); return; }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const sisa = $$('.hero-card:not(.terpakai)', $('#grid'));
        const terpilihTampak = Boolean(dipilih) && sisa.some((k) => k.dataset.id === dipilih);
        if (sisa.length === 1 && !terpilihTampak) sisa[0].click();
        else if (dipilih && (terpilihTampak || !cari.trim())) konfirmasi(false);
        else toast('Ketik nama hero sampai tinggal satu hasil, lalu tekan Enter.', 'secondary');
      });
      $('#filter-role').addEventListener('change', (e) => { filterRole = e.target.value; gambarGrid(terpakai); });
      $('#konfirmasi').addEventListener('click', () => konfirmasi(false));
      $('#konfirmasi-bar').addEventListener('click', () => konfirmasi(false));
      $('#timeout').addEventListener('click', () => konfirmasi(true));
      $('#undo').addEventListener('click', undo);
      pasangUbah();
      app._segarkanSkin = pick ? pasangDetailUx('d', () => dipilih, spells).segarkan : null;
      $('#jeda').addEventListener('click', () => {
        jeda = !jeda;
        $('#jeda').textContent = jeda ? 'Lanjut' : 'Jeda';
        $('#ket-timer').textContent = jeda ? 'dijeda' : 'detik';
      });
      $('#auto-timeout').addEventListener('change', (e) => LS.simpan(kunciAuto, e.target.checked));
      mulaiTimer(f.durasi_giliran_detik);
      // Fokus kembali ke kotak cari supaya giliran berikutnya bisa langsung mengetik (tidak di ponsel: papan ketik akan muncul)
      if (window.matchMedia && window.matchMedia('(pointer: fine)').matches && !modalTerbuka()) cariEl.focus({ preventScroll: true });
    }

    function gambarGrid(terpakai) {
      const q = cari.trim().toLowerCase();
      const daftar = heroes.filter((h) => (!q || h.nama_hero.toLowerCase().includes(q)) && (!filterRole || h.roles.some((r) => r.id_role === filterRole)));
      $('#grid').innerHTML = daftar.length ? daftar.map((h) => {
        const pakai = terpakai.has(h._id), pilih = dipilih === h._id;
        return `
        <div class="hero-card${pakai ? ' terpakai' : ''}${pilih ? ' dipilih' : ''}" data-id="${esc(h._id)}" role="button" ${pakai ? 'aria-disabled="true"' : 'tabindex="0"'} aria-pressed="${pilih}"
          aria-label="${esc(h.nama_hero)}${pakai ? ', sudah dipakai di match ini' : ''}" title="${pakai ? 'Sudah dipakai di match ini' : ''}">
          <div class="avatar" style="background:${warnaHero(h.nama_hero)}" aria-hidden="true"><img src="/img/hero/${esc(h._id)}.webp" alt="" loading="lazy" onerror="this.remove()">${esc(h.nama_hero[0])}</div>
          <div class="nama">${esc(h.nama_hero)}</div><div class="role">${esc((h.roles[0] || {}).nama_role || '')}</div></div>`;
      }).join('') : '<div class="text-secondary p-3">Hero tidak ditemukan.</div>';
      const pilihKartu = (k) => {
        dipilih = k.dataset.id;
        $$('.hero-card').forEach((x) => { const aktif = x === k; x.classList.toggle('dipilih', aktif); x.setAttribute('aria-pressed', aktif); });
        const hero = heroes.find((h) => h._id === dipilih);
        $('#pilihan').textContent = hero.nama_hero;
        $('#pilihan-bar').textContent = hero.nama_hero;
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

    // Papan tim. Tiap langkah yang sudah terisi (atau Timeout) punya tombol Ubah.
    function papanHtml() {
      const f = st.format;
      const tombol = (turn, teks, geser) => '<button type="button" class="btn btn-sm btn-outline-secondary tombol-ubah no-print' + (geser ? ' ms-auto' : '') + '" data-ubah="' + turn + '" aria-label="' + esc(teks) + ' langkah ' + turn + '">' + esc(teks) + '</button>';
      const kolom = (sisi) => {
        const baris = f.urutan.filter((u) => u.sisi === sisi);
        return `<div class="col-md-6"><div class="papan bg-sisi-${warna(sisi)}"><h6 class="sisi-${warna(sisi)}">${esc(st.teams[sisi].nama_tim)} <span class="small">(${sisi})</span></h6>
          ${['BAN', 'PICK'].map((tipe) => `<div class="small text-secondary mt-2 mb-1">${tipe === 'BAN' ? 'Ban' : 'Pick'}</div>` + baris.filter((u) => u.tipe === tipe).map((u) => {
            const a = st.aksi.find((x) => x.turn_number === u.turn);
            if (!a) { const sekarang = st.langkah_berikut && st.langkah_berikut.turn === u.turn; return `<div class="slot${sekarang ? ' aktif' : ''}"><span class="no">#${u.turn}</span><span>${sekarang ? 'giliran sekarang' : 'menunggu'}</span></div>`; }
            if (a.status === 'Timeout') return `<div class="slot terisi timeout"><span class="no">#${u.turn}</span>Timeout${tombol(u.turn, 'Isi hero', true)}</div>`;
            const extra = tipe === 'PICK' ? `<span class="ms-auto small text-secondary">${infoPick(a)}</span>` : '';
            return `<div class="slot terisi ${tipe === 'BAN' ? 'ban' : ''}"><span class="no">#${u.turn}</span><b>${esc(a.hero)}</b>${extra}${tombol(u.turn, 'Ubah', tipe === 'BAN')}</div>`;
          }).join('')).join('')}</div></div>`;
      };
      return `<div class="row g-3">${kolom('BLUE')}${kolom('RED')}</div>`;
    }
    const pasangUbah = () => $$('[data-ubah]').forEach((b) => b.addEventListener('click', () => ubahLangkah(Number(b.dataset.ubah))));

    // Koreksi satu langkah: ganti hero (selama match berlangsung), isi langkah Timeout, lengkapi detail pick
    function ubahLangkah(turn) {
      const a = st.aksi.find((x) => x.turn_number === turn);
      if (!a) return;
      const pick = a.tipe_aksi === 'PICK';
      const pakai = new Set(st.terpakai);
      if (a.id_hero) pakai.delete(a.id_hero);
      const bebas = heroes.filter((h) => !pakai.has(h._id));
      const lain = st.aksi.filter((x) => x.tipe_aksi === 'PICK' && x.turn_number !== turn);
      const sudahPick = new Set(lain.filter((x) => x.id_player).map((x) => x.id_player));
      const laneDipakai = new Set(lain.filter((x) => x.sisi === a.sisi && x.lane).map((x) => x.lane));
      const isi = `
        <label class="form-label small mb-1" for="m-hero">Hero</label>
        <input id="m-hero" class="form-control mb-1" list="m-hero-daftar" autocomplete="off" value="${esc(a.hero || '')}" placeholder="Ketik nama hero">
        <datalist id="m-hero-daftar">${bebas.map((h) => `<option value="${esc(h.nama_hero)}">`).join('')}</datalist>
        <div class="form-text mb-3">${a.status === 'Timeout' ? 'Langkah ini tercatat Timeout. Mengisi hero mengubahnya menjadi Selesai.' : 'Hero hanya terdaftar sekali per match; hero yang sudah dipakai tidak muncul di daftar.'}</div>
        ${pick ? formDetailUx('m', { roster: st.roster[a.sisi] || [], lanes, spells, emblems, nilai: a, sudahPick, laneDipakai }) : ''}`;
      const m = bukaModal('Ubah langkah #' + turn + ' · ' + esc(a.tim) + ' (' + esc(a.sisi) + ') · ' + (pick ? 'PICK' : 'BAN'), isi, {
        onSimpan: async () => {
          const teks = $('#m-hero').value;
          const h = cariHero(bebas, teks);
          if (!h) {
            if (cariHero(heroes, teks)) throw new Error('Hero ini sudah dipakai di match ini.');
            throw new Error('Hero tidak dikenali. Pilih dari daftar.');
          }
          const body = {};
          if (h._id !== a.id_hero) body.id_hero = h._id;
          if (pick) Object.assign(body, bacaDetail('m', true));
          st = await api('/api/matches/' + id + '/actions/' + turn, { method: 'PUT', body });
          if (dipilih && st.terpakai.includes(dipilih)) dipilih = null;
          m.tutup();
          toast('Langkah #' + turn + ' diperbarui.', 'success');
          render();
        },
      });
      if (pick) {
        const idHeroModal = () => { const h = cariHero(heroes, $('#m-hero').value); return h ? h._id : null; };
        const { segarkan } = pasangDetailUx('m', idHeroModal, spells, a.id_skin);
        $('#m-hero').addEventListener('change', () => segarkan().catch((e) => toast(e.message)));
      }
    }

    // Timer: waktu hanya bertambah saat tab terlihat, timer tidak dijeda-paksa; modal terbuka dan Jeda menghentikannya.
    function mulaiTimer(detik) {
      clearInterval(timer); tickTerakhir = Date.now();
      timer = setInterval(() => {
        const sekarang = Date.now(), d = Math.min(sekarang - tickTerakhir, 1000); // tab di latar belakang tidak menambah waktu berlebih
        tickTerakhir = sekarang;
        const el = $('#timer'); if (!el) return clearInterval(timer);
        if (!jeda && !modalTerbuka()) terpakaiMs += d;
        const sisa = detik - Math.floor(terpakaiMs / 1000);
        el.textContent = Math.max(0, sisa); el.classList.toggle('habis', sisa <= 5);
        if (sisa <= 0 && !jeda && !modalTerbuka()) {
          if (otomatis()) { clearInterval(timer); toast('Waktu habis, giliran dicatat sebagai Timeout.', 'warning'); konfirmasi(true); }
          else { const k = $('#ket-timer'); if (k) k.textContent = 'waktu habis (Timeout otomatis mati)'; }
        }
      }, 250);
    }

    async function konfirmasi(timeout) {
      if (kirim) return; // cegah klik ganda
      const l = st.langkah_berikut;
      if (!l) return;
      const body = { turn: l.turn, timeout, durasi_detik: Math.round(terpakaiMs / 1000) };
      if (!timeout) {
        if (!dipilih) return toast('Pilih hero terlebih dahulu.');
        body.id_hero = dipilih;
        if (l.tipe === 'PICK') Object.assign(body, bacaDetail('d', false));
      }
      kirim = true;
      try { st = await api('/api/matches/' + id + '/actions', { method: 'POST', body }); dipilih = null; cari = ''; terpakaiMs = 0; jeda = false; }
      catch (e) {
        if (e.status === 401) { kirim = false; clearInterval(timer); return; } // layar masuk sudah tampil
        toast(e.message);
        if (e.status === 409) { st = await api('/api/matches/' + id + '/state'); terpakaiMs = elapsedAwal(); }
      }
      kirim = false; render();
    }

    async function undo() {
      try {
        st = await api('/api/matches/' + id + '/actions/last', { method: 'DELETE' });
        dipilih = null; terpakaiMs = 0; jeda = false;
        render(); toast('Langkah terakhir dibatalkan.', 'secondary');
      } catch (e) { toast(e.message); }
    }

    function renderSelesai() {
      document.body.classList.remove('draft-aktif');
      app.innerHTML = `<div class="text-center py-4"><h3>Draft selesai</h3><p class="text-secondary">Semua ${st.format.urutan.length} langkah sudah tercatat.</p>
        ${st.pick_belum_lengkap ? `<div class="alert alert-info d-inline-block">${st.pick_belum_lengkap} pick belum lengkap (pemain atau lane). <a class="alert-link" href="#/lengkapi/${esc(id)}">Lengkapi pick</a></div><br>` : ''}
        <a class="btn btn-info" href="#/ringkasan/${esc(id)}">Lanjut ke Ringkasan</a>
        <button class="btn btn-outline-secondary ms-2" id="undo2" type="button">Batalkan langkah terakhir</button>
        <button class="btn btn-outline-danger ms-2" data-batal-match="${esc(id)}" type="button">Batalkan match</button></div><hr>${papanHtml()}`;
      $('#undo2').addEventListener('click', undo);
      pasangUbah();
    }

    render();
  }

  // ---------------------------------------------------------------------
  // 2. LENGKAPI PICK
  // ---------------------------------------------------------------------
  async function lengkapiUx(id) {
    let st = await api('/api/matches/' + id + '/state');
    if (st.match.status === 'Terjadwal') { location.hash = '#/match/' + id; return; }
    const [lanes, spells, emblems, heroes] = await Promise.all([api('/api/lanes'), api('/api/spells'), api('/api/emblems'), api('/api/heroes')]);
    const tutup = st.match.status === 'Selesai';
    const tersimpan = {}; // nomor langkah -> cuplikan isian terakhir yang tersimpan di server
    bersihkan = () => { window.onbeforeunload = null; };

    const langkahKartu = () => st.aksi.filter((a) => a.tipe_aksi === 'PICK' && (a.id_hero || (!tutup && a.status === 'Timeout')));
    const timeoutTertutup = st.aksi.filter((a) => a.tipe_aksi === 'PICK' && !a.id_hero && a.status === 'Timeout').length;

    function kartuHtml(a) {
      const n = a.turn_number, belumHero = !a.id_hero;
      return `<div class="col-md-6" data-kolom="${n}"><div class="papan bg-sisi-${warna(a.sisi)}" data-turn="${n}" data-sisi="${esc(a.sisi)}">
        <div class="d-flex justify-content-between align-items-center mb-2 gap-2">
          <div>${belumHero ? '<span class="badge text-bg-warning">Timeout</span>' : '<b>' + esc(a.hero) + '</b>'} <span class="small sisi-${warna(a.sisi)}">${esc(a.tim)} (${esc(a.sisi)}) · langkah #${n}</span></div>
          <span id="l${n}-status"></span></div>
        ${belumHero ? `<div class="mb-2"><label class="form-label small mb-1" for="l${n}-hero">Hero (langkah ini Timeout)</label>
          <input id="l${n}-hero" class="form-control form-control-sm" list="daftar-hero-l" autocomplete="off" placeholder="Ketik nama hero"></div>` : ''}
        ${formDetailUx('l' + n, { roster: st.roster[a.sisi] || [], lanes, spells, emblems, nilai: a, sudahPick: new Set(), laneDipakai: new Set() })}
        <button class="btn btn-sm btn-info mt-2" data-simpan="${n}" type="button">Simpan</button>
      </div></div>`;
    }

    const snapshot = (n) => JSON.stringify([bacaDetail('l' + n, true), ($('#l' + n + '-hero') || {}).value || '']);
    const kartuKotor = () => $$('[data-turn]').map((k) => Number(k.dataset.turn)).filter((n) => tersimpan[n] !== undefined && tersimpan[n] !== snapshot(n));

    function perbaruiTombolSemua() {
      const jumlah = kartuKotor().length, t = $('#simpan-semua');
      if (t) { t.disabled = !jumlah; t.textContent = jumlah ? 'Simpan semua (' + jumlah + ')' : 'Simpan semua'; }
      window.onbeforeunload = jumlah ? (e) => { e.preventDefault(); e.returnValue = ''; return ''; } : null;
    }
    function tandai(n) {
      const el = $('#l' + n + '-status'), a = st.aksi.find((x) => x.turn_number === n);
      if (!el || !a) return;
      const kotor = tersimpan[n] !== undefined && tersimpan[n] !== snapshot(n);
      el.innerHTML = kotor ? '<span class="badge text-bg-warning">Belum disimpan</span>'
        : (a.id_player && a.lane ? '<span class="badge text-bg-success">Lengkap</span>' : '<span class="badge text-bg-secondary">Belum lengkap</span>');
      perbaruiTombolSemua();
    }
    function ringkas() {
      const picks = st.aksi.filter((x) => x.tipe_aksi === 'PICK' && x.id_hero);
      const el = $('#ringkas-lengkap');
      if (el) el.textContent = (picks.length - st.pick_belum_lengkap) + ' dari ' + picks.length + ' pick sudah punya pemain dan lane. Pemain dipilih dari roster tim; statistik pemain-hero ikut diperbarui bila match sudah ditutup dengan pemenang.';
    }
    function segarkanDaftarHero() {
      const dl = $('#daftar-hero-l');
      if (dl) dl.innerHTML = heroes.filter((h) => !st.terpakai.includes(h._id)).map((h) => '<option value="' + esc(h.nama_hero) + '">').join('');
    }
    // Pemain dan lane yang sudah dipilih kartu lain (tersimpan atau belum) langsung dinonaktifkan di kartu ini.
    function sinkronOpsi() {
      const info = $$('[data-turn]').map((k) => { const t = k.dataset.turn; return { t, sisi: k.dataset.sisi, pemain: $('#l' + t + '-pemain').value, lane: $('#l' + t + '-lane').value }; });
      info.forEach((i) => {
        [...$('#l' + i.t + '-pemain').options].forEach((o) => {
          if (!o.value) return;
          const pakai = info.some((j) => j.t !== i.t && j.pemain === o.value);
          o.disabled = pakai; o.textContent = o.dataset.nama + (pakai ? ' (sudah pick)' : '');
        });
        [...$('#l' + i.t + '-lane').options].forEach((o) => {
          if (!o.value) return;
          o.disabled = info.some((j) => j.t !== i.t && j.sisi === i.sisi && j.lane === o.value);
        });
      });
    }

    function pasangKartu(n) {
      const idp = 'l' + n, kartu = $('[data-turn="' + n + '"]'), a = st.aksi.find((x) => x.turn_number === n);
      const heroId = () => {
        const inp = $('#' + idp + '-hero');
        if (inp) { const h = cariHero(heroes, inp.value); return h ? h._id : null; }
        const x = st.aksi.find((y) => y.turn_number === n); return x && x.id_hero;
      };
      const { segarkan, siap } = pasangDetailUx(idp, heroId, spells, a.id_skin);
      const inp = $('#' + idp + '-hero');
      if (inp) inp.addEventListener('change', () => segarkan().catch((e) => toast(e.message)));
      const sentuh = () => { sinkronOpsi(); tandai(n); };
      kartu.addEventListener('input', sentuh);
      kartu.addEventListener('change', sentuh);
      $('[data-simpan]', kartu).addEventListener('click', async (ev) => {
        const b = ev.currentTarget; b.disabled = true;
        try { await simpanSatu(n, false); } catch (e) { toast(e.message); b.disabled = false; }
      });
      siap.then(() => { tersimpan[n] = snapshot(n); tandai(n); sinkronOpsi(); });
    }
    function gambarKartu(n) {
      const lama = $('[data-kolom="' + n + '"]'), a = st.aksi.find((x) => x.turn_number === n);
      if (!lama || !a) return;
      delete tersimpan[n]; // belum dianggap berubah sampai daftar skin selesai dimuat
      lama.outerHTML = kartuHtml(a);
      pasangKartu(n); segarkanDaftarHero(); ringkas();
    }

    // Menyimpan satu kartu saja; kartu lain tidak disentuh sehingga isiannya tetap.
    async function simpanSatu(n, diam) {
      const idp = 'l' + n, body = bacaDetail(idp, true), inp = $('#' + idp + '-hero');
      if (inp && inp.value.trim()) {
        const h = cariHero(heroes.filter((x) => !st.terpakai.includes(x._id)), inp.value);
        if (!h) throw new Error('Hero "' + inp.value.trim() + '" tidak ditemukan atau sudah dipakai di match ini.');
        body.id_hero = h._id;
      }
      st = await api('/api/matches/' + id + '/actions/' + n, { method: 'PUT', body });
      if (!diam) toast('Pick #' + n + ' disimpan.', 'success');
      gambarKartu(n);
    }
    async function simpanSemua() {
      const tombol = $('#simpan-semua'); tombol.disabled = true;
      let antre = kartuKotor(), gagal = [], sukses = 0;
      for (let putaran = 0; putaran < 2 && antre.length; putaran++) { // putaran kedua: urutan simpan bisa saling mengunci (mis. pemain dipindah)
        const sisa = [];
        for (const n of antre) {
          try { await simpanSatu(n, true); sukses++; } catch (e) { if (e.status === 401) return; sisa.push([n, e.message]); }
        }
        antre = sisa.map((x) => x[0]); gagal = sisa;
      }
      if (sukses) toast(sukses + ' pick disimpan.' + (gagal.length ? ' ' + gagal.length + ' gagal.' : ''), gagal.length ? 'warning' : 'success');
      if (gagal.length) toast(gagal.map(([n, pesan]) => '#' + n + ': ' + pesan).join(' | '));
      perbaruiTombolSemua();
    }

    const kartu = langkahKartu();
    app.innerHTML = `
      <a href="#/match/${esc(id)}" class="small">‹ Detail match</a>
      <h2 class="h4 my-2">Lengkapi pick: <span class="sisi-blue">${esc(st.teams.BLUE.nama_tim)}</span> vs <span class="sisi-red">${esc(st.teams.RED.nama_tim)}</span></h2>
      <p class="text-secondary" id="ringkas-lengkap"></p>
      ${tutup && timeoutTertutup ? `<div class="alert alert-secondary small">${timeoutTertutup} langkah pick Timeout tidak bisa diisi hero karena match sudah ditutup.</div>` : ''}
      ${kartu.length ? '' : '<div class="alert alert-secondary">Belum ada pick yang tercatat.</div>'}
      <datalist id="daftar-hero-l"></datalist>
      <div class="row g-3" id="daftar-kartu">${kartu.map(kartuHtml).join('')}</div>
      <div class="bar-simpan card mt-3"><div class="card-body py-2 d-flex flex-wrap gap-2 align-items-center">
        <button class="btn btn-info" id="simpan-semua" type="button" disabled>Simpan semua</button>
        <a class="btn btn-outline-secondary" href="#/${tutup ? 'match' : 'ringkasan'}/${esc(id)}">Selesai</a>
        <span class="small text-secondary">Menyimpan satu kartu tidak menghapus isian kartu lain yang belum disimpan.</span>
      </div></div>`;
    ringkas(); segarkanDaftarHero();
    kartu.forEach((a) => pasangKartu(a.turn_number));
    $('#simpan-semua').addEventListener('click', simpanSemua);
  }

  // ---------------------------------------------------------------------
  // 3. RINGKASAN: pemenang dipilih secara sadar
  // ---------------------------------------------------------------------
  async function ringkasanUx(id) {
    const st = await api('/api/matches/' + id + '/state');
    if (st.match.status === 'Selesai' || st.match.status === 'Terjadwal') { location.hash = '#/match/' + id; return; }
    const total = st.aksi.reduce((s, a) => s + (a.durasi_detik || 0), 0);
    app.innerHTML = `
      <h2 class="h4">Ringkasan draft</h2>
      <p class="text-secondary">${[st.match.nama_match, st.format.nama_format].filter(Boolean).map(esc).join(' · ')}${st.match.bo > 1 ? ' · BO' + st.match.bo + (st.match.game_ke ? ' Game ' + st.match.game_ke : '') : ''} · ${st.aksi.length} dari ${st.format.urutan.length} langkah${total > 0 ? ' · total waktu ' + fmtDurasi(total) : ''}</p>
      ${panelSeri(st.seri, id)}
      ${papanStatik(st.aksi, st.teams)}
      ${st.pick_belum_lengkap ? `<div class="alert alert-info mt-3">${st.pick_belum_lengkap} pick belum lengkap. <a class="alert-link" href="#/lengkapi/${esc(id)}">Lengkapi pick</a> (boleh juga setelah match ditutup).</div>` : ''}
      ${!st.selesai_draft ? `<div class="alert alert-warning mt-3">Draft belum selesai. <a class="alert-link" href="#/draft/${esc(id)}">Kembali ke draft</a></div>` : `
      <div class="card mt-3"><div class="card-body">
        <h6>Tim pemenang</h6>
        <div class="btn-group mb-2" role="group" aria-label="Tim pemenang">
          <input type="radio" class="btn-check" name="menang" id="m1" value="BLUE"><label class="btn btn-outline-primary" for="m1">${esc(st.teams.BLUE.nama_tim)}</label>
          <input type="radio" class="btn-check" name="menang" id="m2" value="RED"><label class="btn btn-outline-danger" for="m2">${esc(st.teams.RED.nama_tim)}</label>
          <input type="radio" class="btn-check" name="menang" id="m0" value=""><label class="btn btn-outline-secondary" for="m0">Belum diketahui</label>
        </div>
        <div class="form-text mb-3">Pilih salah satu. "Belum diketahui" boleh, dan pemenang bisa diisi atau diubah nanti di halaman detail match.</div>
        <div><button class="btn btn-info" id="tutup" type="button">Tutup Match</button>
        <a class="btn btn-outline-secondary ms-2" href="#/draft/${esc(id)}">Kembali ke draft</a></div>
        <div class="form-text mt-2">Jika pemenang dicatat, statistik pemain-hero (total match dan menang) diperbarui untuk pick yang pemainnya sudah terisi.</div>
      </div></div>`}`;
    const tb = $('#tutup');
    if (tb) tb.addEventListener('click', async () => {
      const pilih = $('input[name=menang]:checked');
      if (!pilih) return toast('Pilih tim pemenang, atau "Belum diketahui" bila memang belum ada.', 'warning');
      try {
        tb.disabled = true;
        await api('/api/matches/' + id + '/finish', { method: 'POST', body: { pemenang: pilih.value || null } });
        toast('Match ditutup.', 'success'); location.hash = '#/match/' + id;
      } catch (e) { tb.disabled = false; toast(e.message); }
    });
  }

  // ---------------------------------------------------------------------
  // 4. DETAIL MATCH: pemenang, game berikutnya, ekspor, cetak
  // ---------------------------------------------------------------------
  const detailAsli = detailMatch;
  async function detailUx(id) {
    await detailAsli(id);
    const { match: m, board, seri } = await api('/api/matches/' + id);
    const jangkar = $('.d-flex.flex-wrap.gap-2.mb-3', app);
    if (!jangkar) return;
    const tim = {}; m.tim.forEach((t) => { tim[t.warna_aksi] = t; });
    const nama = (s) => (tim[s] || {}).nama_tim || s;
    let html = '<div class="d-flex flex-wrap gap-2 mb-3 no-print"><button class="btn btn-outline-secondary btn-sm" id="ux-csv" type="button">Ekspor CSV</button><button class="btn btn-outline-secondary btn-sm" id="ux-cetak" type="button">Cetak</button></div>';
    if (m.status === 'Selesai') {
      const sekarang = m.pemenang || '';
      html += `<div class="card mb-3 no-print"><div class="card-body py-2"><div class="d-flex flex-wrap align-items-center gap-2">
        <span class="small text-secondary me-1">Pemenang</span>
        <div class="btn-group btn-group-sm" role="group" aria-label="Pemenang match">
          <input type="radio" class="btn-check" name="ux-menang" id="ux-m1" value="BLUE"${sekarang === 'BLUE' ? ' checked' : ''}><label class="btn btn-outline-primary" for="ux-m1">${esc(nama('BLUE'))}</label>
          <input type="radio" class="btn-check" name="ux-menang" id="ux-m2" value="RED"${sekarang === 'RED' ? ' checked' : ''}><label class="btn btn-outline-danger" for="ux-m2">${esc(nama('RED'))}</label>
          <input type="radio" class="btn-check" name="ux-menang" id="ux-m0" value=""${sekarang === '' ? ' checked' : ''}><label class="btn btn-outline-secondary" for="ux-m0">Belum dicatat</label>
        </div>
        <button class="btn btn-info btn-sm" id="ux-simpan-menang" type="button" disabled>Simpan pemenang</button>
        <span class="small text-secondary">Statistik pemain-hero ikut disesuaikan.</span>
      </div></div></div>`;
      if (seri) {
        const aktif = seri.games.find((g) => g.status !== 'Selesai');
        if (seri.bisa_lanjut) {
          html += `<div class="card mb-3 no-print"><div class="card-body py-2"><div class="d-flex flex-wrap align-items-center gap-3">
            <button class="btn btn-info btn-sm" id="ux-game-berikut" type="button">Mulai Game ${seri.jumlah_game + 1} (BO${seri.bo})</button>
            <div class="form-check mb-0"><input class="form-check-input" type="checkbox" id="ux-tukar" checked><label class="form-check-label small" for="ux-tukar">Tukar sisi tim</label></div>
            <span class="small text-secondary">Melanjutkan seri BO${seri.bo} (${seri.tim.map((t) => esc(t.nama_tim) + ' ' + t.skor).join(' - ')}).</span>
          </div></div></div>`;
        } else if (aktif) {
          html += `<div class="alert alert-info py-2 no-print">Game ${aktif.game_ke} sedang ${esc(aktif.status.toLowerCase())}. <a class="alert-link" href="#/${aktif.status === 'Berlangsung' ? 'draft' : 'match'}/${esc(aktif._id)}">Buka Game ${aktif.game_ke}</a></div>`;
        }
      } else {
        html += `<div class="card mb-3 no-print"><div class="card-body py-2"><div class="d-flex flex-wrap align-items-center gap-3">
          <button class="btn btn-outline-info btn-sm" id="ux-game-berikut" type="button">Buat game berikutnya${m.game_ke ? ' (Game ' + (m.game_ke + 1) + ')' : ''}</button>
          <div class="form-check mb-0"><input class="form-check-input" type="checkbox" id="ux-tukar" checked><label class="form-check-label small" for="ux-tukar">Tukar sisi tim</label></div>
          <span class="small text-secondary">Menyalin format, nama match, turnamen, dan tahap${m.game_ke ? '; nomor game bertambah satu' : ''}.</span>
        </div></div></div>`;
      }
    }
    jangkar.insertAdjacentHTML('afterend', html);

    $('#ux-cetak').addEventListener('click', () => window.print());
    $('#ux-csv').addEventListener('click', () => {
      const kepala = ['Match', 'Nama Match', 'Tim Blue', 'Tim Red', 'Turnamen', 'Tahap', 'Game ke', 'Status', 'Pemenang', 'Langkah', 'Sisi', 'Tim', 'Aksi', 'Status langkah', 'Hero', 'Pemain', 'Lane', 'Skin', 'Spell', 'Emblem', 'Durasi (dtk)'];
      const dasar = [m._id, m.nama_match || '', nama('BLUE'), nama('RED'), (m.turnamen || {}).nama_turnamen || '', m.tahap || '', m.game_ke || '', m.status, m.pemenang ? nama(m.pemenang) : ''];
      unduhCsv('match-' + m._id + '.csv', [kepala].concat(board.map((a) => dasar.concat([a.turn_number, a.sisi, a.tim, a.tipe_aksi, a.status, a.hero || '', a.pemain || '', a.lane || '', a.skin || '', a.spell || '', a.emblem || '', a.durasi_detik == null ? '' : a.durasi_detik]))));
    });
    if (m.status !== 'Selesai') return;

    const simpanMenang = $('#ux-simpan-menang');
    $$('input[name=ux-menang]').forEach((r) => r.addEventListener('change', () => {
      simpanMenang.disabled = ($('input[name=ux-menang]:checked').value || '') === (m.pemenang || '');
    }));
    simpanMenang.addEventListener('click', async () => {
      simpanMenang.disabled = true;
      try {
        await api('/api/matches/' + id + '/pemenang', { method: 'PUT', body: { pemenang: $('input[name=ux-menang]:checked').value || null } });
        toast('Pemenang disimpan.', 'success'); await navigasi();
      } catch (e) { simpanMenang.disabled = false; toast(e.message); }
    });

    const tombolNext = $('#ux-game-berikut');
    if (tombolNext) tombolNext.addEventListener('click', async (ev) => {
      const b = ev.currentTarget, tukar = $('#ux-tukar').checked;
      b.disabled = true;
      try {
        let st;
        if (seri) {
          st = await api('/api/matches/' + id + '/next', { method: 'POST', body: { tukar } });
        } else {
          if (!tim.BLUE || !tim.RED || !tim.BLUE.id_tim_master || !tim.RED.id_tim_master) {
            b.disabled = false;
            return toast('Match ini tidak terhubung ke tim permanen, jadi tidak bisa disalin.');
          }
          const biru = tukar ? tim.RED : tim.BLUE, merah = tukar ? tim.BLUE : tim.RED;
          const body = { id_format: m.id_format, id_tim_biru: biru.id_tim_master, id_tim_merah: merah.id_tim_master };
          if (m.nama_match) body.nama_match = m.nama_match;
          if (m.id_turnamen) { body.id_turnamen = m.id_turnamen; if (m.tahap) body.tahap = m.tahap; if (m.game_ke) body.game_ke = m.game_ke + 1; }
          if (m.tanggal_match && tglInput(m.tanggal_match) !== tglInput(new Date())) body.tanggal_match = tglInput(m.tanggal_match);
          st = await api('/api/matches', { method: 'POST', body });
        }
        toast('Game berikutnya dibuat.', 'success'); location.hash = '#/draft/' + st.match._id;
      } catch (e) { b.disabled = false; toast(e.message); }
    });
  }

  // ---------------------------------------------------------------------
  // 5. MATCH BARU: ingat pilihan terakhir, tukar sisi
  // ---------------------------------------------------------------------
  const setupAsli = setup;
  async function setupUx() {
    await setupAsli();
    if (!$('#mulai')) return; // kurang dari dua tim: halaman peringatan
    const kunci = kunciLS('setup'), s = LS.ambil(kunci, null);
    const ubahNilai = (sel, nilai) => {
      const el = $(sel);
      if (!el || nilai == null || ![...el.options].some((o) => o.value === nilai)) return false;
      el.value = nilai; el.dispatchEvent(new Event('change', { bubbles: true })); return true;
    };
    if (s) {
      if (ubahNilai('#turnamen', s.turnamen) && s.tahap && !$('#tahap').disabled) $('#tahap').value = s.tahap;
      const kartuFormat = s.format && $('.format-card[data-id="' + s.format + '"]'); // format terakhir mengalahkan format bawaan turnamen
      if (kartuFormat) kartuFormat.click();
      if (s.bo) {
        const boEl = $('#bo-' + s.bo);
        if (boEl && !boEl.disabled) { boEl.checked = true; boEl.dispatchEvent(new Event('change', { bubbles: true })); }
      }
      ubahNilai('#tim-BLUE', s.biru); ubahNilai('#tim-RED', s.merah);
    }
    const simpan = () => {
      const f = $('.format-card.aktif');
      if (!f) return;
      const boSel = $('input[name=bo]:checked');
      LS.simpan(kunci, {
        format: f.dataset.id, bo: boSel ? boSel.value : '1',
        turnamen: $('#turnamen').value, tahap: $('#tahap').value,
        biru: $('#tim-BLUE').value, merah: $('#tim-RED').value,
      });
    };
    $('#mulai').addEventListener('click', simpan, true);
    $('#simpan-jadwal').addEventListener('click', simpan, true);

    const baris = $('#tim-BLUE').closest('.row');
    baris.insertAdjacentHTML('afterend', '<div class="mb-3"><button class="btn btn-outline-secondary btn-sm" id="tukar-sisi" type="button">⇄ Tukar tim Blue dan Red</button></div>');
    $('#tukar-sisi').addEventListener('click', () => {
      const b = $('#tim-BLUE'), r = $('#tim-RED'), x = b.value;
      b.value = r.value; r.value = x;
      b.dispatchEvent(new Event('change', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  // ---------------------------------------------------------------------
  // 6. RIWAYAT: filter turnamen dan tim, ukuran halaman
  // ---------------------------------------------------------------------
  async function riwayatUx() {
    const [formats, turnamen, tim] = await Promise.all([api('/api/formats?semua=1'), api('/api/turnamen'), api('/api/tim')]);
    const q = { dari: '', sampai: '', id_format: '', status: '', id_turnamen: '', id_tim: '', limit: 20, halaman: 1 };
    const opsi = (daftar, nama) => daftar.map((x) => '<option value="' + esc(x._id) + '">' + esc(nama(x)) + '</option>').join('');
    app.innerHTML = `
      <ul class="nav nav-tabs mb-3"><li class="nav-item"><button class="nav-link active" data-tab="riwayat">Riwayat match</button></li><li class="nav-item"><button class="nav-link" data-tab="statistik">Statistik</button></li></ul>
      <div id="tab-riwayat">
        <div class="row g-2 mb-3">
          <div class="col-6 col-md-3"><label class="form-label small mb-0" for="f-dari">Dari tanggal</label><input type="date" id="f-dari" class="form-control form-control-sm"></div>
          <div class="col-6 col-md-3"><label class="form-label small mb-0" for="f-sampai">Sampai tanggal</label><input type="date" id="f-sampai" class="form-control form-control-sm"></div>
          <div class="col-6 col-md-3"><label class="form-label small mb-0" for="f-status">Status</label><select id="f-status" class="form-select form-select-sm"><option value="">Semua</option><option>Terjadwal</option><option>Berlangsung</option><option>Selesai</option></select></div>
          <div class="col-6 col-md-3"><label class="form-label small mb-0" for="f-turnamen">Turnamen</label><select id="f-turnamen" class="form-select form-select-sm"><option value="">Semua turnamen</option>${opsi(turnamen, (t) => t.nama_turnamen + (t.pemilik ? ' · ' + t.pemilik : ''))}</select></div>
          <div class="col-md-4"><label class="form-label small mb-0" for="f-tim">Tim</label><select id="f-tim" class="form-select form-select-sm"><option value="">Semua tim</option>${opsi(tim, (t) => t.nama_tim + (t.pemilik ? ' · ' + t.pemilik : ''))}</select></div>
          <div class="col-md-4"><label class="form-label small mb-0" for="f-format">Format</label><select id="f-format" class="form-select form-select-sm"><option value="">Semua format</option>${opsi(formats, (f) => f.nama_format)}</select></div>
          <div class="col-6 col-md-2"><label class="form-label small mb-0" for="f-limit">Per halaman</label><select id="f-limit" class="form-select form-select-sm"><option>8</option><option selected>20</option><option>50</option></select></div>
          <div class="col-6 col-md-2 d-flex align-items-end"><button class="btn btn-sm btn-outline-secondary w-100" id="f-reset" type="button">Reset</button></div>
        </div>
        <div id="hasil"></div>
      </div>
      <div id="tab-statistik" class="d-none"></div>`;

    async function muat() {
      const p = new URLSearchParams({ limit: q.limit, halaman: q.halaman });
      ['dari', 'sampai', 'id_format', 'status', 'id_turnamen', 'id_tim'].forEach((k) => q[k] && p.set(k, q[k]));
      const r = await api('/api/matches?' + p);
      const hal = Math.max(1, Math.ceil(r.total / r.limit));
      $('#hasil').innerHTML = tabelMatch(r.data) + `<div class="d-flex justify-content-between align-items-center"><span class="small text-secondary">${r.total} match</span>
        <div><button class="btn btn-sm btn-outline-secondary" id="prev" type="button" ${q.halaman <= 1 ? 'disabled' : ''}>‹</button> <span class="mx-2 small">Halaman ${q.halaman} / ${hal}</span> <button class="btn btn-sm btn-outline-secondary" id="next" type="button" ${q.halaman >= hal ? 'disabled' : ''}>›</button></div></div>`;
      $('#prev').addEventListener('click', () => { q.halaman--; muat().catch((e) => toast(e.message)); });
      $('#next').addEventListener('click', () => { q.halaman++; muat().catch((e) => toast(e.message)); });
    }
    const ubah = () => {
      q.dari = $('#f-dari').value; q.sampai = $('#f-sampai').value; q.id_format = $('#f-format').value; q.status = $('#f-status').value;
      q.id_turnamen = $('#f-turnamen').value; q.id_tim = $('#f-tim').value; q.limit = Number($('#f-limit').value) || 20; q.halaman = 1;
      muat().catch((e) => toast(e.message));
    };
    ['#f-dari', '#f-sampai', '#f-format', '#f-status', '#f-turnamen', '#f-tim', '#f-limit'].forEach((s) => $(s).addEventListener('change', ubah));
    $('#f-reset').addEventListener('click', () => { ['#f-dari', '#f-sampai', '#f-format', '#f-status', '#f-turnamen', '#f-tim'].forEach((s) => { $(s).value = ''; }); ubah(); });

    let statDimuat = false;
    $$('[data-tab]').forEach((b) => b.addEventListener('click', async () => {
      $$('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
      $('#tab-riwayat').classList.toggle('d-none', b.dataset.tab !== 'riwayat');
      $('#tab-statistik').classList.toggle('d-none', b.dataset.tab !== 'statistik');
      if (b.dataset.tab === 'statistik' && !statDimuat) { statDimuat = true; await statistik().catch((e) => toast(e.message)); }
    }));
    await muat();
  }

  // ---------------------------------------------------------------------
  // 7. PROFIL PEMAIN: analis bisa membuat skin baru
  // ---------------------------------------------------------------------
  async function profilPemainUx(id) {
    const [{ player: p, skin, stat }, semuaSkin, heroes] = await Promise.all([api('/api/players/' + id), api('/api/master/hero_skin'), api('/api/heroes')]);
    const TIER = ['Basic', 'Elite', 'Epic', 'Special', 'Legend', 'Collector'];
    const dimiliki = new Set(skin.map((s) => s.id_skin));
    const perHero = new Map();
    semuaSkin.filter((s) => !dimiliki.has(s._id)).forEach((s) => perHero.set(s.nama_hero, (perHero.get(s.nama_hero) || []).concat(s)));
    const opsiSkin = [...perHero].map(([h, daftar]) => `<optgroup label="${esc(h)}">${daftar.map((s) => `<option value="${esc(s._id)}">${esc(s.nama_skin)} (${esc(s.tier)})</option>`).join('')}</optgroup>`).join('');
    const formPilih = !semuaSkin.length ? '<div class="small text-secondary mt-2">Belum ada skin di data master. Buat skin baru di bawah.</div>'
      : opsiSkin ? `<div class="input-group input-group-sm mt-3"><select class="form-select" id="skin-baru" aria-label="Skin yang akan ditambahkan"><option value="">- tambah skin -</option>${opsiSkin}</select><button class="btn btn-outline-info" id="skin-tambah" type="button">Tambah</button></div>`
        : '<div class="small text-secondary mt-2">Semua skin di data master sudah dimiliki.</div>';
    const formBuat = `<details class="mt-3"><summary class="small">Skin belum ada di daftar? Buat skin baru</summary>
      <form id="form-skin-baru" class="row g-2 mt-1">
        <div class="col-12"><select class="form-select form-select-sm" name="id_hero" required aria-label="Hero"><option value="">- hero -</option>${heroes.map((h) => `<option value="${esc(h._id)}">${esc(h.nama_hero)}</option>`).join('')}</select></div>
        <div class="col-12"><input class="form-control form-control-sm" name="nama_skin" required maxlength="60" placeholder="Nama skin" aria-label="Nama skin"></div>
        <div class="col-6"><select class="form-select form-select-sm" name="tier" aria-label="Tier">${TIER.map((t) => `<option${t === 'Epic' ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="col-6"><input class="form-control form-control-sm" name="harga_diamond" type="number" min="0" placeholder="Diamond (opsional)" aria-label="Harga diamond"></div>
        <div class="col-12"><button class="btn btn-sm btn-outline-info">Buat dan berikan ke ${esc(p.nickname)}</button>
          <div class="form-text">Skin yang dibuat masuk ke data master dan bisa dipakai pemain lain juga.</div></div>
      </form></details>`;
    app.innerHTML = `
      <a href="#/pemain" class="small">‹ Pemain</a> · <a href="#/analisis/pemain/${esc(p._id)}" class="small">Analisis pemain</a>
      <h2 class="h4 mt-2">${esc(p.nickname)}</h2>
      <p class="text-secondary">${[p.nama_tim, p.nama_server, p.rank, p.lane_utama && 'lane utama ' + p.lane_utama].filter(Boolean).map(esc).join(' · ') || 'Belum ada keterangan.'}</p>
      <div class="row g-3"><div class="col-lg-7"><div class="card"><div class="card-body"><h6>Statistik per hero</h6>
        <div class="table-responsive"><table class="table table-sm tabel-rapat mb-0"><thead><tr><th>Hero</th><th>Match</th><th>Menang</th><th>Win rate</th><th>MMR</th></tr></thead><tbody>
        ${stat.map((s) => `<tr><td>${esc(s.hero)}</td><td>${s.total_match_hero}</td><td>${s.total_menang}</td><td>${s.win_rate}%</td><td>${s.mmr_hero}</td></tr>`).join('') || '<tr><td colspan="5" class="text-secondary">Belum ada data.</td></tr>'}</tbody></table></div></div></div></div>
      <div class="col-lg-5"><div class="card"><div class="card-body"><h6>Skin yang dimiliki (${skin.length})</h6>
        ${skin.map((s) => `<div class="d-flex justify-content-between align-items-center small border-bottom py-1"><span>${esc(s.nama_skin)}</span><span class="text-secondary">${esc(s.hero)} · ${esc(s.tier)}
          <button class="btn btn-sm btn-outline-danger py-0 ms-2" data-lepas="${esc(s.id_skin)}" aria-label="Lepas skin ${esc(s.nama_skin)}" type="button">Lepas</button></span></div>`).join('') || '<div class="text-secondary small">Belum punya skin.</div>'}
        ${formPilih}${formBuat}</div></div></div></div>`;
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
    $('#form-skin-baru').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target, b = $('button', f); b.disabled = true;
      try {
        const s = await api('/api/skins', { method: 'POST', body: { id_hero: f.id_hero.value, nama_skin: f.nama_skin.value, tier: f.tier.value, harga_diamond: f.harga_diamond.value || undefined } });
        await api('/api/players/' + id + '/skins', { method: 'POST', body: { id_skin: s._id } });
        toast('Skin dibuat dan diberikan ke ' + p.nickname + '.', 'success'); await navigasi();
      } catch (e) { b.disabled = false; toast(e.message); }
    });
  }

  // ---------------------------------------------------------------------
  // 8. ANALISIS: ekspor CSV dan cetak
  // ---------------------------------------------------------------------
  const analisisAsli = halamanAnalisis;
  function dataAnalisis() {
    const akar = $('#hasil-analisis'), baris = [];
    const judul = akar.querySelector('h3');
    baris.push([judul ? rapat(judul.textContent) : 'Analisis']);
    baris.push([]);
    const ringkasan = $$('.stat-angka', akar).map((el) => {
      const lab = el.parentElement.querySelector('.small');
      return [lab ? rapat(lab.textContent) : '', rapat(el.textContent)];
    });
    if (ringkasan.length) { baris.push(['Ringkasan']); ringkasan.forEach((r) => baris.push(r)); baris.push([]); }
    $$('.card-body, .papan', akar).forEach((blok) => {
      const h = blok.querySelector('h6');
      if (!h || blok.querySelector('.stat-angka')) return;
      baris.push([rapat(h.textContent)]);
      const tabel = blok.querySelector('table');
      if (tabel) {
        $$('tr', tabel).forEach((tr) => baris.push($$('th, td', tr).map((x) => rapat(x.textContent))));
      } else {
        const bar = $$('.d-flex.align-items-center.gap-2.mb-1', blok);
        if (bar.length) bar.forEach((r) => baris.push([rapat(r.firstElementChild.textContent), rapat(r.lastElementChild.textContent)]));
        else {
          const lencana = $$('.badge', blok);
          if (lencana.length) lencana.forEach((x) => baris.push([rapat(x.textContent)]));
          else baris.push([rapat(blok.textContent.replace(h.textContent, ''))]);
        }
      }
      baris.push([]);
    });
    return baris;
  }
  async function analisisUx(jenis, id) {
    await analisisAsli(jenis, id);
    const akar = $('#hasil-analisis');
    if (!akar || !id || !akar.querySelector('h3')) return;
    akar.insertAdjacentHTML('beforebegin', '<div class="d-flex flex-wrap gap-2 mb-3 no-print"><button class="btn btn-outline-secondary btn-sm" id="ux-csv" type="button">Ekspor CSV</button><button class="btn btn-outline-secondary btn-sm" id="ux-cetak" type="button">Cetak</button></div>');
    $('#ux-cetak').addEventListener('click', () => window.print());
    $('#ux-csv').addEventListener('click', () => unduhCsv('analisis-' + (jenis || 'tim') + '-' + id + '.csv', dataAnalisis()));
  }

  // ---------------------------------------------------------------------
  // Pasang ke tabel rute app.js
  // ---------------------------------------------------------------------
  const ganti = (contoh, fn) => { const r = rute.find(([re]) => re.test(contoh)); if (r) r[1] = fn; };
  ganti('#/setup', setupUx);
  ganti('#/draft/M001', draftUx);
  ganti('#/lengkapi/M001', lengkapiUx);
  ganti('#/ringkasan/M001', ringkasanUx);
  ganti('#/riwayat', riwayatUx);
  ganti('#/match/M001', detailUx);
  ganti('#/pemain/P0001', profilPemainUx);
  ganti('#/analisis', analisisUx);
})();
