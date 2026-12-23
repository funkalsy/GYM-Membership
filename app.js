const SUPABASE_URL = "https://nwktbjjrgnosxvpdtedh.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_4xmf_I7yeWDJsZo269W8kQ_r1sFG-cm";

const HARI_PER_BULAN = 30;
const MS_PER_HARI = 24 * 60 * 60 * 1000;

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// State cache di memori (mirip vector daftar & presensi di C++)
let state = {
  paketList: [],
  members: [],
  presensi: [],
  role: "staf",
  profil: null
};

// Elemen DOM utama
const loginView = document.getElementById("login-view");
const appView = document.getElementById("app-view");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const userEmailLabel = document.getElementById("user-email-label");
const logoutBtn = document.getElementById("logout-btn");
const toastEl = document.getElementById("toast");

// ---------- Helper Format & Aturan Bisnis C++ ----------
function formatRupiah(angka) {
  return "Rp " + Number(angka || 0).toLocaleString("id-ID");
}

function formatTanggal(isoOrDate) {
  const d = new Date(isoOrDate);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function formatJam(isoOrDate) {
  const d = new Date(isoOrDate);
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${min}`;
}

function tanggalKalenderLokal(d = new Date()) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function isAktif(member) {
  return new Date() <= new Date(member.berakhir);
}

function sisaHari(member) {
  const selisihMs = new Date(member.berakhir) - new Date();
  return selisihMs < 0 ? 0 : Math.floor(selisihMs / MS_PER_HARI);
}

function hitungKunjungan(memberId) {
  return state.presensi.filter((p) => p.member_id === Number(memberId)).length;
}

function cariPaket(paketId) {
  return state.paketList.find((p) => p.id === Number(paketId)) || {
    nama: "-",
    harga_per_bulan: 0
  };
}

function isSuperAdmin() {
  return state.role === "super_admin";
}

function showToast(pesan) {
  toastEl.textContent = pesan;
  toastEl.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toastEl.hidden = true;
  }, 3000);
}

async function ekstrakPesanErrorFunction(error, data) {
  let pesan = data?.error || error?.message || "Gagal memproses permintaan.";
  if (error?.context && typeof error.context.json === "function") {
    try {
      const detail = await error.context.json();
      if (detail?.error) {
        pesan = detail.error;
      }
    } catch (_) {}
  }
  return pesan;
}

// ---------- Role & Hak Akses Operasional vs Super Admin ----------
async function muatRoleDanAkses(user) {
  const { data } = await sb
    .from("staf_profil")
    .select("nama, email, role, aktif")
    .eq("user_id", user.id)
    .maybeSingle();

  if (data && data.aktif === false) {
    await sb.auth.signOut();
    tampilkanDashboard(null);
    loginError.textContent = "Akun staf ini sedang dinonaktifkan.";
    loginError.hidden = false;
    return;
  }

  state.profil = data || null;
  state.role = data?.role === "super_admin" ? "super_admin" : "staf";

  const labelRole = isSuperAdmin() ? "Super Admin" : "Staf Operasional";
  const namaTampil = data?.nama ? `${data.nama} • ` : "";
  userEmailLabel.textContent = `${namaTampil}${user.email} (${labelRole})`;

  // Menu khusus Super Admin: Kelola Staf, Laporan, dan Hapus Member
  const navKelolaStaf = document.getElementById("nav-kelola-staf");
  const navLaporan = document.querySelector('.nav-btn[data-tab="laporan"]');
  const navHapus = document.querySelector('.nav-btn[data-tab="hapus"]');

  if (navKelolaStaf) navKelolaStaf.hidden = !isSuperAdmin();
  if (navLaporan) navLaporan.hidden = !isSuperAdmin();
  if (navHapus) navHapus.hidden = !isSuperAdmin();

  // Jika akun staf sedang berada di tab terlarang, arahkan ke Check-in Member (operasional)
  const tabAktif = document.querySelector(".tab-panel.active");
  const idTabAktif = tabAktif ? tabAktif.id.replace("tab-", "") : "";
  if (!isSuperAdmin() && ["kelola-staf", "laporan", "hapus"].includes(idTabAktif)) {
    pindahTab("checkin");
  } else if (isSuperAdmin()) {
    await renderDaftarStaf();
  }
}

function pindahTab(namaTab) {
  const btn = document.querySelector(`.nav-btn[data-tab="${namaTab}"]`);
  const panel = document.getElementById("tab-" + namaTab);
  if (!btn || !panel || btn.hidden) return;

  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
  btn.classList.add("active");
  panel.classList.add("active");
}

// ---------- Autentikasi ----------
async function tampilkanDashboard(session) {
  if (session?.user) {
    loginView.hidden = true;
    loginView.style.display = "none";
    appView.hidden = false;
    appView.style.display = "flex";
    userEmailLabel.textContent = session.user.email;
    await muatRoleDanAkses(session.user);
  } else {
    state.role = "staf";
    state.profil = null;
    appView.hidden = true;
    appView.style.display = "none";
    loginView.hidden = false;
    loginView.style.display = "grid";
  }
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.hidden = true;

  const btn = document.getElementById("login-btn");
  btn.disabled = true;
  btn.textContent = "Memproses...";

  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;

  const { data, error } = await sb.auth.signInWithPassword({ email, password });

  btn.disabled = false;
  btn.textContent = "Masuk";

  if (error) {
    loginError.textContent = "Login gagal: " + error.message;
    loginError.hidden = false;
    return;
  }

  await tampilkanDashboard(data.session);
  await muatSemuaData();
  if (!isSuperAdmin()) {
    pindahTab("checkin");
  }
});

logoutBtn.addEventListener("click", async () => {
  await sb.auth.signOut();
  await tampilkanDashboard(null);
});

sb.auth.getSession().then(async ({ data }) => {
  await tampilkanDashboard(data.session);
  if (data.session?.user) {
    await muatSemuaData();
    if (!isSuperAdmin()) {
      pindahTab("checkin");
    }
  }
});

sb.auth.onAuthStateChange(async (_event, session) => {
  await tampilkanDashboard(session);
  if (session?.user) {
    await muatSemuaData();
    if (!isSuperAdmin()) {
      pindahTab("checkin");
    }
  }
});

// ---------- Navigasi Tab ----------
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    pindahTab(btn.dataset.tab);
  });
});

document.querySelectorAll("[data-refresh]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    await muatSemuaData();
    if (isSuperAdmin()) {
      await renderDaftarStaf();
    }
    showToast("Data diperbarui dari Supabase.");
  });
});

// ---------- Muat Data dari Supabase ----------
async function muatSemuaData() {
  const [resPaket, resMember, resPresensi] = await Promise.all([
    sb.from("paket").select("*").order("id", { ascending: true }),
    sb.from("member").select("*").order("id", { ascending: true }),
    sb.from("presensi").select("*").order("waktu_checkin", { ascending: false })
  ]);

  if (resPaket.error || resMember.error || resPresensi.error) {
    showToast("Gagal memuat data. Cek konfigurasi Supabase & RLS.");
    return;
  }

  state.paketList = resPaket.data || [];
  state.members = resMember.data || [];
  state.presensi = resPresensi.data || [];

  isiDropdownPaket();
  renderLaporan();
  renderTabelMember("table-semua-member", state.members);
  renderCariMember();
  renderKedaluwarsa();
  renderCheckInHariIni();
}

function isiDropdownPaket() {
  const optionsHtml = state.paketList
    .map((p) => `<option value="${p.id}">${p.nama} (${formatRupiah(p.harga_per_bulan)}/bln)</option>`)
    .join("");

  document.getElementById("daftar-paket").innerHTML = optionsHtml;
  document.getElementById("perpanjang-paket").innerHTML = optionsHtml;
  updatePreviewDaftar();
  updatePreviewPerpanjang();
}

// ---------- Render Tabel Member ----------
function renderTabelMember(containerId, list) {
  const el = document.getElementById(containerId);
  if (!list.length) {
    el.innerHTML = `<p class="muted">Tidak ada data member untuk ditampilkan.</p>`;
    return;
  }

  const rows = list
    .map((m) => {
      const aktif = isAktif(m);
      const paket = cariPaket(m.paket_id);
      return `
        <tr>
          <td><strong>#${m.id}</strong></td>
          <td>${escapeHtml(m.nama)}</td>
          <td>${escapeHtml(m.telepon)}</td>
          <td>${escapeHtml(paket.nama)}</td>
          <td>${formatTanggal(m.berakhir)}</td>
          <td><span class="${aktif ? "badge-aktif" : "badge-expired"}">${aktif ? "AKTIF" : "KEDALUWARSA"}</span></td>
          <td>${sisaHari(m)} hari</td>
          <td>${hitungKunjungan(m.id)}x</td>
        </tr>
      `;
    })
    .join("");

  el.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>ID</th>
          <th>Nama</th>
          <th>Telepon</th>
          <th>Paket</th>
          <th>Berakhir</th>
          <th>Status</th>
          <th>Sisa Hari</th>
          <th>Kunjungan</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="muted" style="margin-top:0.65rem">Total: ${list.length} member</p>
  `;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

// ---------- Menu 7: Laporan (Khusus Super Admin) ----------
function renderLaporan() {
  const totalMember = state.members.length;
  let aktifCount = 0;
  let pendapatan = 0;
  const perPaket = {};
  state.paketList.forEach((p) => (perPaket[p.id] = 0));

  for (const m of state.members) {
    if (isAktif(m)) {
      aktifCount++;
      if (perPaket[m.paket_id] !== undefined) perPaket[m.paket_id]++;
    }
    pendapatan += Number(m.total_bayar || 0);
  }

  const hariIniStr = tanggalKalenderLokal(new Date());
  const kunjunganHariIni = state.presensi.filter(
    (p) => p.tanggal_checkin === hariIniStr || tanggalKalenderLokal(new Date(p.waktu_checkin)) === hariIniStr
  ).length;

  let rajinNama = "-";
  let rajinMax = 0;
  for (const m of state.members) {
    const k = hitungKunjungan(m.id);
    if (k > rajinMax) {
      rajinMax = k;
      rajinNama = `${m.nama} (${k}x)`;
    }
  }

  document.getElementById("laporan-stats").innerHTML = `
    <div class="stat-box"><div class="stat-label">Total Member</div><div class="stat-value">${totalMember}</div></div>
    <div class="stat-box"><div class="stat-label">Member Aktif</div><div class="stat-value">${aktifCount}</div></div>
    <div class="stat-box"><div class="stat-label">Kedaluwarsa</div><div class="stat-value">${totalMember - aktifCount}</div></div>
    <div class="stat-box"><div class="stat-label">Total Pendapatan</div><div class="stat-value">${formatRupiah(pendapatan)}</div></div>
    <div class="stat-box"><div class="stat-label">Kunjungan Hari Ini</div><div class="stat-value">${kunjunganHariIni}</div></div>
    <div class="stat-box"><div class="stat-label">Paling Rajin</div><div class="stat-value" style="font-size:1.05rem">${escapeHtml(rajinNama)}</div></div>
  `;

  document.getElementById("laporan-paket").innerHTML = state.paketList
    .map((p) => `<div class="paket-chip"><strong>${escapeHtml(p.nama)}</strong>: ${perPaket[p.id] || 0} aktif</div>`)
    .join("");
}

// ---------- Menu 1: Daftar Member Baru ----------
function updatePreviewDaftar() {
  const paketId = Number(document.getElementById("daftar-paket").value);
  const bulan = Math.max(1, Math.min(24, Number(document.getElementById("daftar-bulan").value) || 1));
  const paket = cariPaket(paketId);
  document.getElementById("daftar-preview").textContent =
    `Estimasi Total Bayar (${bulan * HARI_PER_BULAN} hari): ${formatRupiah(paket.harga_per_bulan * bulan)}`;
}

document.getElementById("daftar-paket").addEventListener("change", updatePreviewDaftar);
document.getElementById("daftar-bulan").addEventListener("input", updatePreviewDaftar);

document.getElementById("daftar-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nama = document.getElementById("daftar-nama").value.trim().replace(/\|/g, "/");
  const telepon = document.getElementById("daftar-telepon").value.trim().replace(/\|/g, "/");
  const paketId = Number(document.getElementById("daftar-paket").value);
  const bulan = Number(document.getElementById("daftar-bulan").value);

  const paket = cariPaket(paketId);
  const mulaiDate = new Date();
  const berakhirDate = new Date(mulaiDate.getTime() + bulan * HARI_PER_BULAN * MS_PER_HARI);
  const totalBayar = paket.harga_per_bulan * bulan;

  const { data, error } = await sb
    .from("member")
    .insert({
      nama,
      telepon,
      paket_id: paketId,
      mulai: mulaiDate.toISOString(),
      berakhir: berakhirDate.toISOString(),
      total_bayar: totalBayar
    })
    .select()
    .single();

  const out = document.getElementById("daftar-result");
  out.hidden = false;

  if (error) {
    out.innerHTML = `<span class="error-text">Gagal mendaftar: ${escapeHtml(error.message)}</span>`;
    return;
  }

  out.innerHTML = `
    <strong>Member berhasil didaftarkan!</strong><br/>
    ID Member: <strong>#${data.id}</strong><br/>
    Paket: ${escapeHtml(paket.nama)} (${bulan} bulan)<br/>
    Berlaku s/d: ${formatTanggal(data.berakhir)}<br/>
    Total Bayar: ${formatRupiah(data.total_bayar)}
  `;
  e.target.reset();
  await muatSemuaData();
  showToast(`Member #${data.id} berhasil ditambahkan.`);
});

// ---------- Menu 3: Cari Member ----------
function renderCariMember() {
  const kunci = document.getElementById("cari-input").value.trim().toLowerCase();
  if (!kunci) {
    document.getElementById("table-cari-member").innerHTML = `<p class="muted">Masukkan ID atau nama untuk mencari.</p>`;
    return;
  }
  const hasil = state.members.filter(
    (m) => String(m.id) === kunci || m.nama.toLowerCase().includes(kunci)
  );
  renderTabelMember("table-cari-member", hasil);
}

document.getElementById("cari-input").addEventListener("input", renderCariMember);

// ---------- Menu 4: Perpanjang Membership ----------
function updatePreviewPerpanjang() {
  const paketId = Number(document.getElementById("perpanjang-paket").value);
  const bulan = Math.max(1, Math.min(24, Number(document.getElementById("perpanjang-bulan").value) || 1));
  const paket = cariPaket(paketId);
  document.getElementById("perpanjang-preview").textContent =
    `Biaya Perpanjangan: ${formatRupiah(paket.harga_per_bulan * bulan)}`;
}

document.getElementById("perpanjang-paket").addEventListener("change", updatePreviewPerpanjang);
document.getElementById("perpanjang-bulan").addEventListener("input", updatePreviewPerpanjang);

document.getElementById("perpanjang-id").addEventListener("input", () => {
  const id = Number(document.getElementById("perpanjang-id").value);
  const info = document.getElementById("perpanjang-info");
  const m = state.members.find((x) => x.id === id);
  if (!m) {
    info.hidden = true;
    return;
  }
  info.hidden = false;
  info.innerHTML = `Member: <strong>${escapeHtml(m.nama)}</strong> | Paket saat ini: ${escapeHtml(cariPaket(m.paket_id).nama)} | Berakhir: ${formatTanggal(m.berakhir)} (${isAktif(m) ? "AKTIF" : "KEDALUWARSA"})`;
});

document.getElementById("perpanjang-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number(document.getElementById("perpanjang-id").value);
  const paketId = Number(document.getElementById("perpanjang-paket").value);
  const bulan = Number(document.getElementById("perpanjang-bulan").value);

  const out = document.getElementById("perpanjang-result");
  out.hidden = false;

  const m = state.members.find((x) => x.id === id);
  if (!m) {
    out.innerHTML = `<span class="error-text">Member dengan ID #${id} tidak ditemukan.</span>`;
    return;
  }

  const paket = cariPaket(paketId);
  const dasar = isAktif(m) ? new Date(m.berakhir) : new Date();
  const berakhirBaru = new Date(dasar.getTime() + bulan * HARI_PER_BULAN * MS_PER_HARI);
  const biaya = paket.harga_per_bulan * bulan;
  const totalBayarBaru = Number(m.total_bayar || 0) + biaya;

  const { error } = await sb
    .from("member")
    .update({
      paket_id: paketId,
      berakhir: berakhirBaru.toISOString(),
      total_bayar: totalBayarBaru
    })
    .eq("id", id);

  if (error) {
    out.innerHTML = `<span class="error-text">Gagal memperpanjang: ${escapeHtml(error.message)}</span>`;
    return;
  }

  out.innerHTML = `
    <strong>Perpanjangan berhasil!</strong><br/>
    Member: ${escapeHtml(m.nama)} (#${m.id})<br/>
    Berlaku s/d baru: <strong>${formatTanggal(berakhirBaru)}</strong><br/>
    Biaya: ${formatRupiah(biaya)}
  `;
  await muatSemuaData();
  showToast(`Membership #${id} diperpanjang.`);
});

// ---------- Menu 6: Kedaluwarsa <= 7 Hari ----------
function renderKedaluwarsa() {
  const list = state.members.filter((m) => !isAktif(m) || sisaHari(m) <= 7);
  renderTabelMember("table-kedaluwarsa", list);
}

// ---------- Menu 8: Check-in Member ----------
document.getElementById("checkin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number(document.getElementById("checkin-id").value);
  const out = document.getElementById("checkin-result");
  out.hidden = false;

  const m = state.members.find((x) => x.id === id);
  if (!m) {
    out.innerHTML = `<span class="error-text">Member tidak ditemukan. Silakan daftar dulu.</span>`;
    return;
  }

  if (!isAktif(m)) {
    out.innerHTML = `
      <span class="error-text">[X] DITOLAK.</span> Membership <strong>${escapeHtml(m.nama)}</strong> kedaluwarsa sejak <strong>${formatTanggal(m.berakhir)}</strong>.<br/>
      Silakan perpanjang dulu pada menu Perpanjang.
    `;
    return;
  }

  const sekarang = new Date();
  const tglLokal = tanggalKalenderLokal(sekarang);

  const { data: inserted, error } = await sb
    .from("presensi")
    .insert({
      member_id: id,
      waktu_checkin: sekarang.toISOString(),
      tanggal_checkin: tglLokal
    })
    .select()
    .single();

  if (error) {
    if (error.code === "23505") {
      const existing = state.presensi.find(
        (p) => p.member_id === id && p.tanggal_checkin === tglLokal
      );
      const jamSudah = existing ? formatJam(existing.waktu_checkin) : "hari ini";
      out.innerHTML = `<strong>[OK] Sudah check-in hari ini</strong> pukul ${jamSudah}. Silakan masuk.`;
      return;
    }
    out.innerHTML = `<span class="error-text">Gagal check-in: ${escapeHtml(error.message)}</span>`;
    return;
  }

  await muatSemuaData();
  out.innerHTML = `
    <strong>[OK] Check-in berhasil</strong> pukul ${formatJam(inserted.waktu_checkin)}. Silakan masuk.<br/>
    Kunjungan ke-${hitungKunjungan(id)} | Sisa membership ${sisaHari(m)} hari
  `;
  showToast(`Check-in ${m.nama} berhasil.`);
});

// ---------- Menu 9: Check-in Hari Ini ----------
function renderCheckInHariIni() {
  const sekarang = new Date();
  const hariIniStr = tanggalKalenderLokal(sekarang);
  document.getElementById("judul-checkin-hari-ini").textContent =
    `Check-in Hari Ini (${formatTanggal(sekarang)})`;

  const listHariIni = state.presensi.filter((p) => p.tanggal_checkin === hariIniStr);
  const el = document.getElementById("table-checkin-hari-ini");

  if (!listHariIni.length) {
    el.innerHTML = `<p class="muted">Belum ada member yang check-in hari ini.</p>`;
    return;
  }

  const rows = listHariIni
    .map((p) => {
      const m = state.members.find((x) => x.id === p.member_id);
      if (!m) return "";
      return `
        <tr>
          <td>${formatJam(p.waktu_checkin)}</td>
          <td>#${m.id}</td>
          <td>${escapeHtml(m.nama)}</td>
          <td>${escapeHtml(cariPaket(m.paket_id).nama)}</td>
        </tr>
      `;
    })
    .join("");

  el.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Jam</th>
          <th>ID</th>
          <th>Nama</th>
          <th>Paket</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="muted" style="margin-top:0.65rem">Total: ${listHariIni.length} member</p>
  `;
}

// ---------- Menu 10: Riwayat Kehadiran ----------
document.getElementById("riwayat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const id = Number(document.getElementById("riwayat-id").value);
  const out = document.getElementById("riwayat-output");
  out.hidden = false;

  const m = state.members.find((x) => x.id === id);
  if (!m) {
    out.innerHTML = `<span class="error-text">Member tidak ditemukan.</span>`;
    return;
  }

  const logs = state.presensi
    .filter((p) => p.member_id === id)
    .sort((a, b) => new Date(a.waktu_checkin) - new Date(b.waktu_checkin));

  const listHtml = logs.length
    ? `<ol style="padding-left:1.25rem; margin-top:0.5rem">${logs
        .map((p) => `<li>${formatTanggal(p.waktu_checkin)} — ${formatJam(p.waktu_checkin)}</li>`)
        .join("")}</ol>`
    : `<p class="muted" style="margin-top:0.5rem">Belum ada riwayat kehadiran.</p>`;

  out.innerHTML = `
    <strong>Nama:</strong> ${escapeHtml(m.nama)} (#${m.id})<br/>
    <strong>Paket:</strong> ${escapeHtml(cariPaket(m.paket_id).nama)}<br/>
    <strong>Masa aktif:</strong> ${formatTanggal(m.mulai)} s/d ${formatTanggal(m.berakhir)} (${isAktif(m) ? "AKTIF" : "KEDALUWARSA"})<br/>
    <div style="margin-top:0.6rem"><strong>Riwayat check-in (${logs.length}x):</strong>${listHtml}</div>
  `;
});

// ---------- Menu 5: Hapus Member (Khusus Super Admin) ----------
document.getElementById("hapus-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isSuperAdmin()) {
    showToast("Akses ditolak: hanya Super Admin yang boleh menghapus member.");
    return;
  }

  const id = Number(document.getElementById("hapus-id").value);
  const out = document.getElementById("hapus-result");
  out.hidden = false;

  const m = state.members.find((x) => x.id === id);
  if (!m) {
    out.innerHTML = `<span class="error-text">Member tidak ditemukan.</span>`;
    return;
  }

  const yakin = confirm(`Hapus member "${m.nama}" (#${m.id}) beserta seluruh riwayat presensinya?`);
  if (!yakin) {
    out.textContent = "Dibatalkan.";
    return;
  }

  const { error } = await sb.from("member").delete().eq("id", id);
  if (error) {
    out.innerHTML = `<span class="error-text">Gagal menghapus: ${escapeHtml(error.message)}</span>`;
    return;
  }

  out.innerHTML = `Member <strong>${escapeHtml(m.nama)}</strong> (#${id}) berhasil dihapus.`;
  e.target.reset();
  await muatSemuaData();
  showToast(`Member #${id} dihapus.`);
});

// ---------- Kelola Staf (Khusus Super Admin) ----------
async function renderDaftarStaf() {
  const el = document.getElementById("table-daftar-staf");
  if (!el || !isSuperAdmin()) return;

  const { data, error } = await sb
    .from("staf_profil")
    .select("nama, email, role, aktif, dibuat_pada")
    .order("dibuat_pada", { ascending: true });

  if (error || !data) {
    el.innerHTML = `<p class="muted">Gagal memuat daftar staf.</p>`;
    return;
  }

  const rows = data
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(s.nama)}</td>
        <td>${escapeHtml(s.email)}</td>
        <td>${s.role === "super_admin" ? "Super Admin" : "Staf Operasional"}</td>
        <td>${s.aktif ? "Aktif" : "Nonaktif"}</td>
      </tr>
    `
    )
    .join("");

  el.innerHTML = `
    <h3 style="margin-bottom:0.75rem">Daftar Akun Staf & Admin</h3>
    <table>
      <thead>
        <tr>
          <th>Nama</th>
          <th>Email</th>
          <th>Role</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

document.getElementById("buat-staf-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isSuperAdmin()) {
    showToast("Akses ditolak: hanya Super Admin yang boleh membuat akun staf.");
    return;
  }

  const out = document.getElementById("buat-staf-result");
  out.hidden = false;
  out.innerHTML = `<span class="muted">Sedang membuat akun staf...</span>`;

  const nama = document.getElementById("staf-nama").value.trim();
  const email = document.getElementById("staf-email").value.trim();
  const password = document.getElementById("staf-password").value;
  const role = document.getElementById("staf-role").value;

  const { data, error } = await sb.functions.invoke("create-staff", {
    body: { nama, email, password, role }
  });

  if (error || data?.error) {
    const pesanDetail = await ekstrakPesanErrorFunction(error, data);
    out.innerHTML = `<span class="error-text">Gagal membuat akun: ${escapeHtml(pesanDetail)}</span>`;
    return;
  }

  out.innerHTML = `
    Akun <strong>${escapeHtml(nama)}</strong> (${escapeHtml(email)}) berhasil dibuat dengan hak akses
    <strong>${role === "super_admin" ? "Super Admin" : "Staf Operasional"}</strong>.
  `;
  e.target.reset();
  await renderDaftarStaf();
  showToast(`Akun staf ${nama} berhasil dibuat.`);
});

// ---------- Toggle Show / Hide Password ----------
document.querySelectorAll(".toggle-password").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;

    const sedangTutup = input.type === "password";
    input.type = sedangTutup ? "text" : "password";
    btn.textContent = sedangTutup ? "🙈" : "👁️";
    btn.setAttribute("aria-label", sedangTutup ? "Sembunyikan password" : "Tampilkan password");
  });
});
