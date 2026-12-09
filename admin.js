(function () {
  "use strict";

  const ENV_CFG = window.__JM_ENV__ || {};
  const APP_ENV = ENV_CFG.env === "production" ? "production" : (ENV_CFG.env === "local" ? "local" : "");
  const SB_URL = String(ENV_CFG.supabaseUrl || "").replace(/\/+$/, "");
  const SB_KEY = String(ENV_CFG.supabaseKey || "");
  const AUTH_KEY = "jmhub.auth";

  function isLocalHostUrl(url) {
    try {
      const u = new URL(String(url || ""), location.origin);
      return (u.protocol === "http:" || u.protocol === "https:") && ["127.0.0.1", "localhost", "::1"].includes(u.hostname.toLowerCase());
    } catch (e) { return false; }
  }
  function envError() {
    if (!APP_ENV || !SB_URL || !SB_KEY) {
      return "Konfigurasi environment belum dibuat. Jalankan `python build.py` terlebih dahulu.";
    }
    if (APP_ENV === "local" && (!isLocalHostUrl(SB_URL) || SB_URL.toLowerCase().includes("supabase.co"))) {
      return "Pelanggaran isolasi environment: mode LOCAL tidak boleh terhubung ke URL produksi.";
    }
    if (APP_ENV === "production" && (isLocalHostUrl(SB_URL) || SB_KEY.toLowerCase().includes("local-dev"))) {
      return "Pelanggaran isolasi environment: mode PRODUCTION tidak boleh memakai konfigurasi local/mock.";
    }
    return "";
  }

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const roleLabel = (r) => r === "owner" ? "Owner" : r === "admin" ? "Admin" : r === "maintainer" ? "Maintainer" : r === "viewer" ? "Viewer" : (r || "-");
  const ALL_ROLES = ["owner", "admin", "maintainer", "viewer"];
  const APPS = [
    { key: "knowledge_hub", name: "Jetro Knowledge Hub", desc: "Materi, learning path, quiz, dan sertifikat." },
    { key: "jetro_hub", name: "Jetro Hub", desc: "Pengenalan angkatan, struktur, dan games." },
    { key: "admin_app", name: "Admin", desc: "Akun, role, analitik, dan audit. Selalu tersedia untuk owner/admin.", locked: true }
  ];
  function defaultFlag(key) {
    if (key === "knowledge_hub") return { enabled: true, wip: false, roles: ALL_ROLES };
    if (key === "jetro_hub") return { enabled: true, wip: true, roles: ["owner", "admin"] };
    return { enabled: true, wip: false, roles: ["owner", "admin"] };
  }
  const statusChip = (s) => s === "approved" ? '<span class="chip ok">Disetujui</span>' : s === "rejected" ? '<span class="chip danger">Ditolak</span>' : '<span class="chip warn">Menunggu</span>';
  const fmt = (iso) => { try { return new Date(iso).toLocaleString("id-ID"); } catch (e) { return "-"; } };
  const n = (v) => Number(v || 0).toLocaleString("id-ID");

  const state = {
    sess: null, profile: null,
    stats: null, live: [], recent: [], users: [], hub: null, hubUpdated: null, flags: null,
    tab: "overview", loading: true
  };

  function deviceLabel(ua) {
    ua = ua || "";
    const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
    const o = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "?";
    return b + " · " + o;
  }

  function readAuth() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch (e) { return null; }
  }
  function saveAuth(sess) {
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(sess)); } catch (e) {}
  }
  function clearAuth() {
    try { localStorage.removeItem(AUTH_KEY); } catch (e) {}
  }

  function api(path, opts = {}, token) {
    const err = envError();
    if (err) return Promise.reject(new Error(err));
    const headers = { apikey: SB_KEY, ...(opts.headers || {}) };
    if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    return fetch(SB_URL + path, { ...opts, headers });
  }

  async function refreshSession(sess) {
    if (!sess || !sess.refresh_token) return false;
    const r = await api("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: sess.refresh_token })
    });
    if (!r.ok) return false;
    const j = await r.json();
    sess.access_token = j.access_token;
    sess.refresh_token = j.refresh_token || sess.refresh_token;
    sess.expires_at = Date.now() + (Number(j.expires_in) || 3600) * 1000;
    saveAuth(sess);
    return true;
  }

  async function ensureSession(sess) {
    if (!sess || !sess.access_token) return false;
    let r = await api("/auth/v1/user", {}, sess.access_token);
    if (r.status === 401 && await refreshSession(sess)) {
      r = await api("/auth/v1/user", {}, sess.access_token);
    }
    if (!r.ok) return false;
    const user = await r.json();
    sess.uid = user.id || sess.uid;
    sess.email = user.email || sess.email;
    saveAuth(sess);
    return true;
  }

  async function authFetch(path, opts = {}) {
    let r = await api(path, opts, state.sess.access_token);
    if (r.status === 401 && await refreshSession(state.sess)) {
      r = await api(path, opts, state.sess.access_token);
    }
    return r;
  }

  async function rpc(name, payload) {
    const r = await authFetch("/rest/v1/rpc/" + name, {
      method: "POST",
      body: JSON.stringify(payload || {})
    });
    if (!r.ok) throw new Error((await r.text()) || ("RPC " + name + " gagal (" + r.status + ")"));
    return r.json();
  }

  async function loadProfile(sess) {
    const r = await api("/rest/v1/profiles?id=eq." + encodeURIComponent(sess.uid) + "&select=email,role,display_name,nickname,bidang,status,active", {}, sess.access_token);
    if (r.status === 401 && await refreshSession(sess)) {
      return loadProfile(sess);
    }
    if (!r.ok) return null;
    const rows = await r.json();
    return rows[0] || null;
  }

  function showLogin(msg) {
    document.body.classList.add("locked");
    document.body.classList.remove("ready");
    $("#loginCard").hidden = false;
    $("#deniedCard").hidden = true;
    const m = $("#loginMsg"); if (m) m.textContent = msg || "";
    setTimeout(() => $("#loginEmail")?.focus(), 50);
  }

  function showDenied(msg) {
    document.body.classList.add("locked");
    document.body.classList.remove("ready");
    $("#loginCard").hidden = true;
    $("#deniedCard").hidden = false;
    const t = $("#deniedTitle"), p = $("#deniedText");
    if (t) t.textContent = "Akses admin";
    if (p) p.textContent = msg || "Halaman ini hanya untuk owner/admin.";
  }

  function showApp() {
    document.body.classList.remove("locked");
    document.body.classList.add("ready");
    const p = state.profile;
    $("#whoName").textContent = p.display_name || p.nickname || p.email || "-";
    $("#whoRole").textContent = roleLabel(p.role) + " · " + (p.email || "");
  }

  async function login(email, password) {
    const r = await api("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description || j.msg || "Email atau password salah.");
    const sess = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || "",
      expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000,
      started_at: Date.now(),
      email: email,
      uid: j.user?.id || ""
    };
    saveAuth(sess);
    return sess;
  }

  function logout() {
    clearAuth();
    location.href = "index.html?apps=1";
  }

  async function boot() {
    const badge = $("#envBadge");
    if (badge) badge.hidden = APP_ENV !== "local";
    const cfgErr = envError();
    if (cfgErr) { showLogin(cfgErr); return; }
    const sess = readAuth();
    if (!sess) { showLogin(""); return; }
    if (!await ensureSession(sess)) { showLogin("Sesi berakhir. Masuk lagi."); return; }
    const profile = await loadProfile(sess);
    if (!profile || profile.status !== "approved" || profile.active === false) {
      showDenied("Akun ini belum disetujui atau sedang dinonaktifkan.");
      return;
    }
    if (!["owner", "admin"].includes(profile.role)) {
      showDenied("Halaman ini hanya untuk owner/admin. Role kamu: " + roleLabel(profile.role) + ".");
      return;
    }
    state.sess = sess;
    state.profile = profile;
    const flags = await rpc("get_app_flags", {}).catch(() => ({}));
    const adminFlag = flags.admin_app || { enabled: true, roles: ["owner", "admin"] };
    if (!Array.isArray(adminFlag.roles) || !adminFlag.roles.includes(profile.role)) {
      showDenied("Admin app dibatasi untuk: " + (adminFlag.roles || []).map(roleLabel).join(", ") + ".");
      return;
    }
    state.flags = flags;
    showApp();
    await loadAll();
    renderAll();
  }

  async function loadAll() {
    state.loading = true;
    try {
      const [stats, live, recent, users, flags, hubRes] = await Promise.all([
        rpc("get_hub_stats", {}).catch(() => null),
        rpc("get_hub_live_users", {}).catch(() => []),
        rpc("get_hub_recent_users", {}).catch(() => []),
        rpc("admin_list_users", {}).catch(() => []),
        rpc("get_app_flags", {}).catch(() => null),
        authFetch("/rest/v1/hub_state?id=eq.main&select=data,updated_at").catch(() => null)
      ]);
      state.stats = stats;
      state.live = Array.isArray(live) ? live : [];
      state.recent = Array.isArray(recent) ? recent : [];
      state.users = Array.isArray(users) ? users : [];
      state.flags = flags || {};
      if (hubRes && hubRes.ok) {
        const rows = await hubRes.json();
        state.hub = rows[0]?.data || null;
        state.hubUpdated = rows[0]?.updated_at || null;
      }
    } finally {
      state.loading = false;
    }
  }

  function renderAll() {
    renderOverview();
    renderUsers();
    renderChanges();
    renderAnalytics();
    renderData();
    renderApps();
    switchTab(state.tab, false);
  }

  function switchTab(tab, render = true) {
    state.tab = tab;
    $$("#adminNav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $$(".tab-panel").forEach((p) => { p.hidden = p.id !== "tab-" + tab; });
    const titles = { overview: "Ringkasan", users: "Pengguna", changes: "Modul berubah", analytics: "Analitik", data: "Data", apps: "Apps" };
    $("#pageTitle").textContent = titles[tab] || "Admin";
    if (render) renderAll();
  }

  function notice(msg, kind) {
    const el = $("#notice");
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
    el.style.background = kind === "ok" ? "var(--ok-soft)" : kind === "danger" ? "var(--danger-soft)" : "";
  }

  function renderOverview() {
    const s = state.stats || {};
    const live = state.live || [];
    $("#tab-overview").innerHTML = `
      <div class="cards">
        <div class="card stat"><div class="n">${n(s.active_now)}</div><div class="l">Aktif sekarang</div></div>
        <div class="card stat"><div class="n">${n(s.unique_visitors)}</div><div class="l">Pengunjung unik</div></div>
        <div class="card stat"><div class="n">${n(s.unique_ips)}</div><div class="l">IP unik</div></div>
        <div class="card stat"><div class="n">${n(s.visits_24h)}</div><div class="l">Kunjungan 24 jam</div></div>
        <div class="card stat"><div class="n">${n(s.total_visits)}</div><div class="l">Total kunjungan</div></div>
      </div>
      <div class="card"><h2>Aktif sekarang <span class="chip ok">live</span></h2>
        <div class="table-wrap" style="box-shadow:none"><table><thead><tr><th>Nama</th><th>Akun</th><th>Role</th><th>Halaman</th><th>Terakhir</th></tr></thead><tbody>
        ${live.length ? live.map((u) => `<tr><td><b>${esc(u.display_name || u.email || "-")}</b>${u.nickname ? `<div class="small muted">${esc(u.nickname)}</div>` : ""}</td><td>${esc(u.email || "-")}</td><td>${esc(roleLabel(u.role))}</td><td class="mono">${esc(u.path || "-")}</td><td>${fmt(u.last_seen)}</td></tr>`).join("") : '<tr><td colspan="5" class="muted">Tidak ada pengguna aktif dalam 2 menit terakhir.</td></tr>'}
        </tbody></table></div>
      </div>
      <div class="card"><h2>Status</h2><div class="small muted">Data terakhir: ${state.hubUpdated ? fmt(state.hubUpdated) : "-"} · ${state.loading ? "Memuat…" : "Siap"}</div>
        <div class="actions" style="margin-top:10px"><button class="btn ghost sm" data-act="refresh">Refresh</button><a class="btn ghost sm" href="index.html">Buka Knowledge Hub</a></div>
      </div>`;
  }

  function renderUsers() {
    const rows = state.users || [];
    const pending = rows.filter((u) => u.status === "pending").length;
    const owner = state.profile?.role === "owner";
    const roleOpts = ["viewer", "maintainer", "admin", "owner"].map((r) => `<option value="${r}" ${(!owner && (r === "admin" || r === "owner")) ? "disabled" : ""}>${roleLabel(r)}</option>`).join("");
    $("#tab-users").innerHTML = `
      <div class="card"><h2>Tambah akun</h2>
        <div class="form-grid">
          <div class="field"><label for="nuName">Nama lengkap</label><input id="nuName" type="text" maxlength="120" placeholder="Nama pengguna"></div>
          <div class="field"><label for="nuEmail">Email</label><input id="nuEmail" type="email" placeholder="nama@email.com"></div>
          <div class="field"><label for="nuPass">Password sementara</label><input id="nuPass" type="password" minlength="8" placeholder="minimal 8 karakter"></div>
          <div class="field"><label for="nuRole">Role</label><select id="nuRole">${roleOpts}</select></div>
        </div>
        <div class="actions" style="margin-top:10px"><button class="btn primary" data-act="create-user">Buat akun</button><span class="small muted" style="align-self:center">Akun langsung disetujui. Tanpa email jika Confirm email OFF.</span></div>
      </div>
      <div class="card"><h2>Pengguna ${pending ? `<span class="chip warn">${pending} menunggu</span>` : ""}</h2>
        <div class="table-wrap" style="box-shadow:none"><table><thead><tr><th>Nama / email</th><th>Role</th><th>Status</th><th>Aktif</th><th>Aksi</th></tr></thead><tbody>
        ${rows.length ? rows.map((u) => {
          const self = state.sess && state.sess.uid === u.id;
          const locked = self || (u.role === "owner" && !owner) || (u.role === "admin" && !owner);
          const sub = [u.email || "", u.nickname || "", u.bidang || ""].filter(Boolean).map(esc).join(" · ");
          const opts = ["viewer", "maintainer", "admin", "owner"].map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""} ${(!owner && (r === "admin" || r === "owner")) ? "disabled" : ""}>${roleLabel(r)}</option>`).join("");
          return `<tr>
            <td><b>${esc(u.display_name || u.email || "-")}</b><div class="small muted">${sub}</div></td>
            <td>${locked ? `<b>${esc(roleLabel(u.role))}</b>` : `<select data-user-role data-uid="${esc(u.id)}">${opts}</select>`}</td>
            <td>${statusChip(u.status)}</td>
            <td>${u.active ? '<span class="chip ok">Aktif</span>' : '<span class="chip warn">Nonaktif</span>'}</td>
            <td><div class="actions">
              ${u.status === "pending" ? `<button class="btn sm primary" data-act="user-approve" data-uid="${esc(u.id)}" ${locked ? "disabled" : ""}>Setujui</button><button class="btn sm danger" data-act="user-reject" data-uid="${esc(u.id)}" ${locked ? "disabled" : ""}>Tolak</button>` : ""}
              ${u.status === "rejected" ? `<button class="btn sm" data-act="user-approve" data-uid="${esc(u.id)}" ${locked ? "disabled" : ""}>Setujui</button>` : ""}
              ${u.status === "approved" ? `<button class="btn sm ghost" data-act="user-toggle-active" data-uid="${esc(u.id)}" data-active="${u.active ? "1" : "0"}" ${locked ? "disabled" : ""}>${u.active ? "Nonaktifkan" : "Aktifkan"}</button>` : ""}
              ${u.email ? `<button class="btn sm ghost" data-act="user-reset" data-email="${esc(u.email)}">Reset password</button>` : ""}
            </div></td>
          </tr>`;
        }).join("") : '<tr><td colspan="5" class="muted">Belum ada pengguna.</td></tr>'}
        </tbody></table></div>
        <p class="small muted" style="margin:10px 0 0">Admin tidak dapat mengubah owner/admin lain. Hanya owner yang dapat memberi role admin/owner. Reset password mengirim email dari Supabase.</p>
      </div>`;
  }

  function renderChanges() {
    const sessions = Array.isArray(state.hub?.sessions) ? state.hub.sessions : [];
    const changed = [...sessions].filter((s) => s.updatedAt).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 30);
    const topics = (s) => (s.topics || []).reduce((count, t) => count + 1 + (Array.isArray(t.children) ? t.children.length : 0), 0);
    $("#tab-changes").innerHTML = `<div class="card"><h2>Modul terbaru diubah</h2>
      <div class="table-wrap" style="box-shadow:none"><table><thead><tr><th>Modul</th><th>Diubah</th><th>Oleh</th><th>Topik</th></tr></thead><tbody>
      ${changed.length ? changed.map((s) => `<tr><td><b>${esc(s.title)}</b><div class="small muted">Day ${esc(s.day)}${s.category ? " · " + esc(s.category) : ""}</div></td><td>${fmt(s.updatedAt)}</td><td>${esc(s.updatedBy || "-")}</td><td>${topics(s)}</td></tr>`).join("") : '<tr><td colspan="4" class="muted">Belum ada modul yang diubah.</td></tr>'}
      </tbody></table></div></div>`;
  }

  function renderAnalytics() {
    const rows = state.recent || [];
    $("#tab-analytics").innerHTML = `<div class="card"><h2>Riwayat kunjungan</h2>
      <div class="table-wrap" style="box-shadow:none"><table><thead><tr><th>Waktu</th><th>Nama</th><th>Akun</th><th>Role</th><th>Halaman</th><th>Perangkat</th><th>IP</th></tr></thead><tbody>
      ${rows.length ? rows.map((r) => `<tr><td>${fmt(r.created_at)}</td><td><b>${esc(r.display_name || r.email || "-")}</b>${r.nickname ? `<div class="small muted">${esc(r.nickname)}</div>` : ""}</td><td>${esc(r.email || "-")}</td><td>${esc(roleLabel(r.role))}</td><td class="mono">${esc(r.path || "-")}</td><td>${esc(deviceLabel(r.ua))}</td><td class="mono">${esc(r.ip_masked || "-")}</td></tr>`).join("") : '<tr><td colspan="7" class="muted">Belum ada kunjungan.</td></tr>'}
      </tbody></table></div></div>`;
  }

  function renderData() {
    const hub = state.hub;
    const sessions = Array.isArray(hub?.sessions) ? hub.sessions : [];
    const size = hub ? JSON.stringify(hub).length : 0;
    $("#tab-data").innerHTML = `<div class="cards">
      <div class="card stat"><div class="n">${n(sessions.length)}</div><div class="l">Modul</div></div>
      <div class="card stat"><div class="n">${n(sessions.reduce((c, s) => c + (s.topics || []).length, 0))}</div><div class="l">Topik</div></div>
      <div class="card stat"><div class="n">${(size / 1024).toFixed(1)}</div><div class="l">KB data</div></div>
    </div>
    <div class="card"><h2>Data & backup</h2>
      <p class="small muted">Konten utama ada di Supabase dan dilindungi RLS. Ekspor hanya untuk backup; jangan simpan di tempat publik.</p>
      <div class="small muted">Versi: ${esc(hub?.meta?.version || "-")} · Dibangun: ${esc(hub?.meta?.builtAt || "-")} · Remote update: ${state.hubUpdated ? fmt(state.hubUpdated) : "-"}</div>
      <div class="actions" style="margin-top:12px"><button class="btn primary" data-act="export">Export JSON</button><button class="btn ghost" data-act="refresh">Refresh</button></div>
    </div>`;
  }

  function renderApps() {
    $("#tab-apps").innerHTML = APPS.map((app) => {
      const f = { ...defaultFlag(app.key), ...(state.flags?.[app.key] || {}) };
      const selected = Array.isArray(f.roles) ? f.roles : [];
      const roleList = app.key === "admin_app" ? ["owner", "admin"] : ALL_ROLES;
      const all = roleList.every((r) => selected.includes(r));
      return `<div class="card" data-app-card="${app.key}" style="margin-bottom:12px">
        <h2>${esc(app.name)} ${app.locked ? '<span class="chip">selalu tersedia</span>' : ""}</h2>
        <p class="small muted">${esc(app.desc)}</p>
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-weight:700"><input type="checkbox" data-app-enabled ${f.enabled !== false ? "checked" : ""} ${app.locked ? "disabled" : ""}> Aktif di app picker</label>
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-weight:700"><input type="checkbox" data-app-wip ${f.wip ? "checked" : ""}> Tandai sebagai WIP</label>
        <div style="border-top:1px solid var(--line);margin:8px 0 10px"></div>
        <label style="display:flex;align-items:center;gap:8px;font-weight:700"><input type="checkbox" data-app-all ${all ? "checked" : ""}> Semua role</label>
        <div style="display:flex;flex-wrap:wrap;gap:14px;margin:10px 0 14px">
          ${roleList.map((r) => `<label style="display:flex;align-items:center;gap:7px"><input type="checkbox" data-app-role data-role="${r}" ${selected.includes(r) || (app.key === "admin_app" && r === "owner") ? "checked" : ""} ${app.key === "admin_app" && r === "owner" ? "disabled" : ""}> ${roleLabel(r)}</label>`).join("")}
        </div>
        <div class="actions"><button class="btn primary" data-act="save-app" data-key="${app.key}">Simpan ${esc(app.name)}</button></div>
        <p class="small muted" style="margin-top:10px">Role yang dicentang adalah daftar yang boleh masuk. WIP hanya label status. Minimal satu role harus dipilih. Admin tidak bisa dimatikan.</p>
      </div>`;
    }).join("");
  }

  async function saveApp(key) {
    const card = document.querySelector('[data-app-card="' + key + '"]');
    if (!card) return;
    const locked = key === "admin_app";
    const enabled = locked ? true : !!card.querySelector("[data-app-enabled]")?.checked;
    const wip = !!card.querySelector("[data-app-wip]")?.checked;
    let roles = [...card.querySelectorAll("[data-app-role]:checked")].map((x) => x.dataset.role);
    if (card.querySelector("[data-app-all]")?.checked) roles = ALL_ROLES;
    roles = [...new Set(roles)];
    if (!roles.length) { notice("Pilih minimal satu role.", "danger"); return; }
    try {
      await rpc("set_app_flag", { p_key: key, p_value: { enabled, wip, roles } });
      notice("Pengaturan " + key + " disimpan.", "ok");
      await loadAll();
      renderAll();
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  async function updateUser(uid, changes) {
    try {
      await rpc("admin_update_user", { p_user_id: uid, ...changes });
      notice("Pengguna diperbarui.", "ok");
      await loadAll();
      renderAll();
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  async function sendReset(email) {
    if (!email) return;
    try {
      const r = await api("/auth/v1/recover", { method: "POST", body: JSON.stringify({ email, options: { redirect_to: location.origin + "/index.html" } }) });
      if (!r.ok) { const j = await r.json(); throw new Error(j.msg || j.error_description || "Gagal mengirim."); }
      notice("Email reset dikirim ke " + email + ".", "ok");
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  async function createUser() {
    const name = $("#nuName")?.value.trim() || "";
    const email = $("#nuEmail")?.value.trim() || "";
    const pass = $("#nuPass")?.value || "";
    const role = $("#nuRole")?.value || "viewer";
    if (!name || !email) { notice("Nama dan email wajib diisi.", "danger"); return; }
    if (pass.length < 8) { notice("Password minimal 8 karakter.", "danger"); return; }
    if ((role === "admin" || role === "owner") && state.profile?.role !== "owner") { notice("Hanya owner yang dapat membuat admin/owner.", "danger"); return; }
    try {
      const r = await api("/auth/v1/signup", {
        method: "POST",
        body: JSON.stringify({ email, password: pass, data: { full_name: name } })
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.msg || j.error_description || "Gagal membuat akun.");
      const uid = j.user?.id || j.id;
      if (!uid) throw new Error("Supabase tidak mengembalikan user id. Email mungkin sudah terdaftar.");
      let lastErr = null;
      for (let i = 0; i < 4; i++) {
        try { await rpc("admin_update_user", { p_user_id: uid, p_status: "approved", p_role: role, p_active: true }); lastErr = null; break; }
        catch (e) { lastErr = e; await new Promise((res) => setTimeout(res, 350)); }
      }
      if (lastErr) throw lastErr;
      notice("Akun dibuat: " + email + ".", "ok");
      await loadAll();
      renderAll();
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  function exportData() {
    if (!state.hub) { notice("Data belum dimuat.", "danger"); return; }
    const blob = new Blob([JSON.stringify(state.hub, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "jm-knowledge-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  document.addEventListener("click", (e) => {
    const tab = e.target.closest("#adminNav button[data-tab]");
    if (tab) { switchTab(tab.dataset.tab); return; }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const a = b.dataset.act;
    if (a === "refresh") { loadAll().then(renderAll); return; }
    if (a === "user-approve") { updateUser(b.dataset.uid, { p_status: "approved" }); return; }
    if (a === "user-reject") { updateUser(b.dataset.uid, { p_status: "rejected" }); return; }
    if (a === "user-toggle-active") { updateUser(b.dataset.uid, { p_active: b.dataset.active !== "1" }); return; }
    if (a === "user-reset") { sendReset(b.dataset.email); return; }
    if (a === "create-user") { createUser(); return; }
    if (a === "export") { exportData(); return; }
    if (a === "save-app") { saveApp(b.dataset.key); return; }
  });

  document.addEventListener("change", (e) => {
    if (e.target.matches("[data-app-all]")) {
      const card = e.target.closest("[data-app-card]");
      if (card) card.querySelectorAll("[data-app-role]").forEach((x) => { x.checked = e.target.checked; });
      return;
    }
    const s = e.target.closest("select[data-user-role]");
    if (s) updateUser(s.dataset.uid, { p_role: s.value });
  });

  $("#loginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#loginEmail")?.value.trim() || "";
    const pass = $("#loginPass")?.value || "";
    const msg = $("#loginMsg"), btn = $("#loginBtn");
    if (!email || !pass) { if (msg) msg.textContent = "Isi email dan password."; return; }
    if (msg) msg.textContent = "";
    if (btn) { btn.disabled = true; btn.textContent = "Masuk…"; }
    try {
      const sess = await login(email, pass);
      const profile = await loadProfile(sess);
      if (!profile || profile.status !== "approved" || profile.active === false) {
        clearAuth(); showDenied("Akun ini belum disetujui atau sedang dinonaktifkan."); return;
      }
      if (!["owner", "admin"].includes(profile.role)) {
        clearAuth(); showDenied("Halaman ini hanya untuk owner/admin. Role kamu: " + roleLabel(profile.role) + "."); return;
      }
      location.reload();
    } catch (err) {
      if (msg) msg.textContent = err.message || "Login gagal.";
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Masuk"; }
    }
  });

  $("#logoutBtn")?.addEventListener("click", logout);
  $("#deniedLogout")?.addEventListener("click", logout);
  document.addEventListener("DOMContentLoaded", boot);
})();
