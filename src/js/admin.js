(function () {
  "use strict";

  const ENV_CFG = window.__JM_ENV__ || {};
  const APP_ENV = ENV_CFG.env === "production" ? "production" : (ENV_CFG.env === "local" ? "local" : "");
  const SB_URL = String(ENV_CFG.supabaseUrl || "").replace(/\/+$/, "");
  const SB_KEY = String(ENV_CFG.supabaseKey || "");
  const AUTH_KEY = "jmhub.auth";
  const TAB_KEY = "jmhub.admin.tab";
  const TABS = ["overview", "users", "announcements", "points", "changes", "analytics", "whistle", "capsule", "rpg", "data", "links", "apps"];
  const USERS_LIVE_MS = 5000;
  const DASHBOARD_POLL_MS = 15000;
  const POINTS_LIVE_MS = 10000;
  const GAMES = [
    { key: "bingo_perkenalan", name: "Bingo Perkenalan" },
  ];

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
    { key: "jetro_runner", name: "Jetro Runner", desc: "GPS run tracker, rute, event, tantangan, dan komunitas." },
    { key: "whistle_app", name: "Jetro Whistle", desc: "Pesan anonim, moderasi, kampanye penerima, dan foto Supabase." },
    { key: "time_capsule", name: "Jetro Time Capsule", desc: "Arsip kenangan, surat, foto, segel, dan pembukaan terjadwal." },
    { key: "jetro_rpg", name: "JETRO RPG", desc: "Roadster Chronicles ? ekonomi fiktif, karier, guild, event, moderasi." },
    { key: "admin_app", name: "Jetro Admin", desc: "Akun, role, analitik, audit, dan semua tautan aplikasi. Selalu tersedia untuk owner/admin.", locked: true }
  ];
  function defaultFlag(key) {
    if (key === "knowledge_hub") return { enabled: true, wip: false, roles: ALL_ROLES };
    if (key === "jetro_hub") return { enabled: true, wip: true, roles: ["owner", "admin"] };
    if (key === "jetro_runner") return { enabled: true, wip: false, roles: ALL_ROLES };
    if (key === "whistle_app") return { enabled: true, wip: false, roles: ALL_ROLES };
    if (key === "time_capsule") return { enabled: true, wip: false, roles: ALL_ROLES };
    if (key === "jetro_rpg") return { enabled: true, wip: false, roles: ALL_ROLES };
    return { enabled: true, wip: false, roles: ["owner", "admin"] };
  }
  const statusChip = (s) => s === "approved" ? '<span class="chip ok">Disetujui</span>' : s === "rejected" ? '<span class="chip danger">Ditolak</span>' : '<span class="chip warn">Menunggu</span>';
  const fmt = (iso) => { try { return new Date(iso).toLocaleString("id-ID"); } catch (e) { return "-"; } };
  const n = (v) => Number(v || 0).toLocaleString("id-ID");

  const state = {
    sess: null, profile: null,
    stats: null, dashboard: null, live: [], recent: [], users: [], hub: null, hubUpdated: null, flags: null,
    gameKey: "bingo_perkenalan", gameScores: [], gameUpdated: null, pointsFilter: "", pointsTarget: null,
    whistle: null, whistlePhoto: null,
    announcements: [], annStats: {}, annEditingId: "", annUpdated: null, annBusy: false,
    tab: "overview", loading: true, capsuleOnly: false
  };

  let usersTimer = 0;
  let usersBusy = false;
  let usersSig = "";
  let usersUpdated = null;
  let overviewTimer = 0;
  let overviewBusy = false;
  let dashboardSig = "";
  let liveSig = "";
  let overviewUpdated = null;
  let pointsTimer = 0;
  let pointsBusy = false;
  let pointsSig = "";
  let whistleTimer = 0;

  function deviceLabel(ua) {
    ua = ua || "";
    const b = /Edg(e)?\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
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

  function validTab(tab) {
    return TABS.includes(tab) ? tab : "";
  }
  function tabFromHash() {
    const raw = String(location.hash || "").replace(/^#\/?/, "").trim().toLowerCase();
    return validTab(raw);
  }
  function preferredTab() {
    const fromHash = tabFromHash();
    if (fromHash) return fromHash;
    try {
      const saved = validTab(localStorage.getItem(TAB_KEY) || "");
      if (saved) return saved;
    } catch (e) {}
    return "overview";
  }
  function persistTab(tab) {
    try { localStorage.setItem(TAB_KEY, tab); } catch (e) {}
    const hash = "#" + tab;
    if (location.hash !== hash) {
      try { history.replaceState(null, "", hash); }
      catch (e) { location.hash = tab; }
    }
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
    state.sess = sess;
    state.profile = profile;

    const fullAdmin = ["owner", "admin"].includes(profile.role);
    let capsuleOnly = false;
    if (!fullAdmin) {
      capsuleOnly = await rpc("capsule_has_admin_access", {}).catch(() => false);
      if (!capsuleOnly) {
        showDenied("Halaman ini hanya untuk owner/admin atau pengelola Time Capsule. Role kamu: " + roleLabel(profile.role) + ".");
        return;
      }
    }
    state.capsuleOnly = capsuleOnly;
    state.tab = capsuleOnly ? "capsule" : preferredTab();
    const flags = await rpc("get_app_flags", {}).catch(() => ({}));
    if (!capsuleOnly) {
      const adminFlag = flags.admin_app || { enabled: true, roles: ["owner", "admin"] };
      if (!Array.isArray(adminFlag.roles) || !adminFlag.roles.includes(profile.role)) {
        showDenied("Akses Jetro Admin dibatasi untuk: " + (adminFlag.roles || []).map(roleLabel).join(", ") + ".");
        return;
      }
    }
    state.flags = flags;
    initCapsuleAdmin();
    showApp();
    if (capsuleOnly) {
      $$("#adminNav button").forEach((button) => {
        if (button.dataset.tab !== "capsule") button.hidden = true;
      });
      $("#pageTitle").textContent = "Time Capsule";
      switchTab("capsule", false);
      renderAll();
      return;
    }
    await loadAll();
    renderAll();
  }

  function initCapsuleAdmin() {
    if (!window.JetroCapsuleAdmin || !state.profile) return;
    window.JetroCapsuleAdmin.init({
      rpc,
      authFetch,
      session: state.sess,
      profile: state.profile,
      isOwner: state.profile.role === "owner",
      isAdmin: ["owner", "admin"].includes(state.profile.role),
      esc,
      fmt,
      n,
      roleLabel,
      notice,
      env: window.__JM_ENV__ || {},
    });
  }

  async function loadAll() {
    if (state.capsuleOnly) { state.loading = false; return; }
    state.loading = true;
    try {
      const [stats, dashboard, live, recent, users, flags, hubRes, gameScores, whistle, annRes, annStats] = await Promise.all([
        rpc("get_hub_stats", {}).catch(() => null),
        rpc("admin_get_dashboard", {}).catch(() => null),
        rpc("get_hub_live_users", {}).catch(() => []),
        rpc("get_hub_recent_users", {}).catch(() => []),
        rpc("admin_list_users", {}).catch(() => []),
        rpc("get_app_flags", {}).catch(() => null),
        authFetch("/rest/v1/hub_state?id=eq.main&select=data,updated_at").catch(() => null),
        rpc("admin_list_game_scores", { p_game_key: state.gameKey }).catch(() => []),
        rpc("get_whistle_inbox", {}).catch(() => null),
        authFetch("/rest/v1/announcements?select=*&order=pinned.desc,created_at.desc").catch(() => null),
        rpc("admin_announcement_stats", {}).catch(() => [])
      ]);
      state.stats = stats;
      state.dashboard = dashboard || null;
      state.live = Array.isArray(live) ? live : [];
      state.recent = Array.isArray(recent) ? recent : [];
      state.users = Array.isArray(users) ? users : [];
      state.gameScores = Array.isArray(gameScores) ? gameScores : [];
      state.whistle = whistle || null;
      usersSig = JSON.stringify(state.users);
      usersUpdated = new Date();
      dashboardSig = JSON.stringify(state.dashboard);
      liveSig = JSON.stringify(state.live);
      overviewUpdated = new Date();
      pointsSig = JSON.stringify(state.gameScores);
      state.gameUpdated = new Date();
      state.flags = flags || {};
      if (hubRes && hubRes.ok) {
        const rows = await hubRes.json();
        state.hub = rows[0]?.data || null;
        state.hubUpdated = rows[0]?.updated_at || null;
      }
      if (annRes && annRes.ok) {
        const rows = await annRes.json();
        state.announcements = Array.isArray(rows) ? rows : [];
      } else {
        state.announcements = [];
      }
      state.annStats = {};
      if (Array.isArray(annStats)) {
        annStats.forEach((row) => {
          if (row && row.announcement_id) state.annStats[row.announcement_id] = row;
        });
      }
      state.annUpdated = new Date();
    } finally {
      state.loading = false;
    }
  }

  function renderAll() {
    if (state.capsuleOnly) {
      window.JetroCapsuleAdmin?.render?.();
      switchTab("capsule", false);
      return;
    }
    renderOverview();
    renderUsers();
    renderAnnouncements();
    renderPoints();
    renderChanges();
    renderAnalytics();
    renderWhistle();
    renderData();
    renderLinks();
    renderApps();
    window.JetroCapsuleAdmin?.render?.();
    window.JetroRpgAdmin?.render?.();
    switchTab(state.tab, false);
  }

  function switchTab(tab, render = true) {
    if (state.capsuleOnly) tab = "capsule";
    if (!validTab(tab)) tab = "overview";
    state.tab = tab;
    persistTab(tab);
    $$("#adminNav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $$(".tab-panel").forEach((p) => { p.hidden = p.id !== "tab-" + tab; });
    const titles = { overview: "Ringkasan", users: "Pengguna", announcements: "Pengumuman", points: "Poin Game", changes: "Modul berubah", analytics: "Analitik", whistle: "Jetro Whistle", capsule: "Time Capsule", rpg: "JETRO RPG", data: "Data", links: "Tautan", apps: "Apps" };
    $("#pageTitle").textContent = titles[tab] || "Jetro Admin";
    if (render) renderAll();
    if (tab === "overview") startOverviewLive(); else stopOverviewLive();
    if (tab === "users") startUsersLive(); else stopUsersLive();
    if (tab === "points") startPointsLive(); else stopPointsLive();
    if (tab === "whistle") startWhistleLive(); else stopWhistleLive();
  }

  function startWhistleLive() {
    if (whistleTimer) return;
    whistleTimer = setInterval(() => {
      if (!document.hidden && state.tab === "whistle" && !$("#whistleDialog")?.open) loadWhistle();
    }, 20000);
  }
  function stopWhistleLive() {
    if (whistleTimer) clearInterval(whistleTimer);
    whistleTimer = 0;
  }

  function notice(msg, kind) {
    const el = $("#notice");
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
    el.style.background = kind === "ok" ? "var(--ok-soft)" : kind === "danger" ? "var(--danger-soft)" : "";
  }

  function localDayKey(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function lastDays(count) {
    const out = [];
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      out.push(localDayKey(d));
    }
    return out;
  }

  function pct(part, total) {
    const p = Number(part) || 0;
    const t = Number(total) || 0;
    return t > 0 ? Math.round((p / t) * 100) : 0;
  }

  function sumBy(list, key) {
    return (list || []).reduce((total, item) => total + (Number(item[key]) || 0), 0);
  }

  function barRows(items, total) {
    return `<div class="bar-list">${items.map((it) => `
      <div class="bar-row">
        <span class="bar-label">${esc(it.label)}</span>
        <span class="track"><span class="fill ${it.cls || ""}" style="width:${pct(it.value, total)}%"></span></span>
        <span class="val">${n(it.value)}</span>
      </div>`).join("")}</div>`;
  }

  function listRows(items) {
    if (!items || !items.length) return '<p class="empty">Belum ada data.</p>';
    return `<div class="list-rows">${items.map((it) => `
      <div class="list-row"><span>${esc(it.label)}</span><span class="count">${n(it.count)}</span></div>`).join("")}</div>`;
  }

  function trafficChart(daily) {
    const max = Math.max(1, ...daily.map((d) => Math.max(Number(d.visits) || 0, Number(d.visitors) || 0)));
    return `<div class="chart">${daily.map((d) => {
      const label = new Date(d.date + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short" });
      const v = Number(d.visits) || 0;
      const u = Number(d.visitors) || 0;
      return `<div class="col" title="${esc(d.date)} · ${n(v)} kunjungan · ${n(u)} pengunjung unik">
        <div class="bars">
          <span class="bar" style="height:${Math.max(2, Math.round((v / max) * 100))}%"></span>
          <span class="bar alt" style="height:${Math.max(2, Math.round((u / max) * 100))}%"></span>
        </div>
        <span class="day">${esc(label)}</span>
      </div>`;
    }).join("")}</div>`;
  }

  function signupChart(signups) {
    const max = Math.max(1, ...signups.map((d) => Number(d.count) || 0));
    return `<div class="chart">${signups.map((d) => {
      const label = new Date(d.date + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short" });
      const count = Number(d.count) || 0;
      return `<div class="col" title="${esc(d.date)} · ${n(count)} akun baru">
        <div class="bars"><span class="bar alt" style="height:${Math.max(2, Math.round((count / max) * 100))}%"></span></div>
        <span class="day">${esc(label)}</span>
      </div>`;
    }).join("")}</div>`;
  }

  function fallbackSignups(users) {
    const counts = {};
    for (const u of users) {
      const key = String(u.created_at || "").slice(0, 10);
      if (key) counts[key] = (counts[key] || 0) + 1;
    }
    return lastDays(14).map((date) => ({ date, count: counts[date] || 0 }));
  }

  function fallbackDaily(recent) {
    const counts = {};
    for (const v of recent || []) {
      const key = String(v.created_at || "").slice(0, 10);
      if (key) counts[key] = (counts[key] || 0) + 1;
    }
    return lastDays(14).map((date) => ({ date, visits: counts[date] || 0, visitors: 0 }));
  }

  function fallbackBreakdown(recent, keyFn) {
    const counts = {};
    for (const row of recent || []) {
      const key = keyFn(row) || "?";
      counts[key] = (counts[key] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, count]) => ({ label, count }));
  }

  function updateDashStamp() {
    const el = $("#dashUpdatedAt");
    if (el && overviewUpdated) el.textContent = overviewUpdated.toLocaleTimeString("id-ID");
  }

  function renderOverview() {
    const d = state.dashboard || {};
    const users = state.users || [];
    const stats = state.stats || {};
    const live = state.live || [];

    const userStats = d.users || {
      total: users.length,
      approved: users.filter((u) => u.status === "approved").length,
      pending: users.filter((u) => u.status === "pending").length,
      rejected: users.filter((u) => u.status === "rejected").length,
      active: users.filter((u) => u.active).length,
      inactive: users.filter((u) => !u.active).length,
      new_7d: users.filter((u) => Date.now() - new Date(u.created_at || 0).getTime() < 7 * 86400000).length,
      new_30d: users.filter((u) => Date.now() - new Date(u.created_at || 0).getTime() < 30 * 86400000).length,
    };
    const roles = d.roles || users.reduce((acc, u) => {
      acc[u.role] = (acc[u.role] || 0) + 1;
      return acc;
    }, {});
    const traffic = { ...stats, ...(d.traffic || {}) };
    const daily = Array.isArray(d.daily) && d.daily.length ? d.daily : fallbackDaily(state.recent);
    const signups = Array.isArray(d.signups) && d.signups.length ? d.signups : fallbackSignups(users);
    const devices = Array.isArray(d.devices) && d.devices.length ? d.devices : fallbackBreakdown(state.recent, (r) => deviceLabel(r.ua));
    const pages = Array.isArray(d.pages) && d.pages.length ? d.pages : fallbackBreakdown(state.recent, (r) => r.path || "(tidak diketahui)");
    const recentUsers = [...users].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 6);
    const hub = state.hub || {};
    const sessions = Array.isArray(hub.sessions) ? hub.sessions : [];
    const topicCount = sessions.reduce((count, s) => count + 1 + (Array.isArray(s.children) ? s.children.length : 0), 0);
    const new14 = sumBy(signups, "count");
    const visits14 = sumBy(daily, "visits");

    const kpis = [
      { label: "Total pengguna", value: userStats.total, sub: `${n(userStats.approved)} disetujui · ${n(userStats.pending)} menunggu · ${n(userStats.rejected)} ditolak`, accent: true },
      { label: "Pengguna aktif", value: userStats.active, sub: `${n(userStats.inactive)} nonaktif · ${n(userStats.new_7d)} baru 7 hari` },
      { label: "Online sekarang", value: traffic.active_now, sub: "presence 2 menit terakhir", badge: '<span class="chip ok">live</span>' },
      { label: "Menunggu persetujuan", value: userStats.pending, sub: "perlu ditinjau admin", badge: userStats.pending > 0 ? '<span class="chip warn">pending</span>' : "" },
      { label: "Kunjungan 24 jam", value: traffic.visits_24h, sub: `${n(traffic.visits_7d)} dalam 7 hari` },
      { label: "Total kunjungan", value: traffic.total_visits, sub: `${n(traffic.visits_30d)} dalam 30 hari` },
      { label: "Pengunjung unik", value: traffic.unique_visitors, sub: "sepanjang waktu" },
      { label: "IP unik", value: traffic.unique_ips, sub: "alamat IP tercatat" },
    ];

    const appStatus = APPS.map((app) => {
      const f = { ...defaultFlag(app.key), ...(state.flags?.[app.key] || {}) };
      const label = f.enabled === false ? "off" : f.wip ? "WIP" : "aktif";
      const cls = f.enabled === false ? "danger" : f.wip ? "warn" : "ok";
      return `<span class="chip ${cls}">${esc(app.name)}: ${label}</span>`;
    }).join("");

    $("#tab-overview").innerHTML = `
      <div class="dash-toolbar">
        <div class="meta">Diperbarui <b id="dashUpdatedAt">${overviewUpdated ? overviewUpdated.toLocaleTimeString("id-ID") : "-"}</b> · otomatis tiap ${DASHBOARD_POLL_MS / 1000} detik</div>
        <div class="actions">
          <button class="btn ghost sm" type="button" data-act="refresh">Refresh data</button>
          <button class="btn ghost sm" type="button" data-tab="users">Kelola pengguna</button>
          <a class="btn ghost sm" href="index.html">Buka Knowledge Hub</a>
        </div>
      </div>

      <div class="kpi-grid">
        ${kpis.map((kpi) => `<article class="card stat kpi ${kpi.accent ? "accent" : ""}">
          <div class="top"><span class="label">${esc(kpi.label)}</span>${kpi.badge || ""}</div>
          <div class="n">${n(kpi.value)}</div>
          <div class="sub">${esc(kpi.sub)}</div>
        </article>`).join("")}
      </div>

      <div class="dash-grid wide-left">
        <article class="card">
          <h2>Kunjungan 14 hari</h2>
          ${trafficChart(daily)}
          <div class="chart-legend"><span><i class="legend-navy"></i>Kunjungan</span><span><i class="legend-yellow"></i>Pengunjung unik</span></div>
          <p class="dash-note">Total ${n(visits14)} kunjungan dalam 14 hari terakhir.</p>
        </article>
        <article class="card">
          <h2>Status akun</h2>
          ${barRows([
            { label: "Disetujui", value: userStats.approved, cls: "ok" },
            { label: "Menunggu", value: userStats.pending, cls: "warn" },
            { label: "Ditolak", value: userStats.rejected, cls: "danger" },
            { label: "Nonaktif", value: userStats.inactive, cls: "danger" },
          ], userStats.total)}
          <p class="dash-note">${n(userStats.total)} akun terdaftar · ${n(userStats.active)} aktif.</p>
        </article>
      </div>

      <div class="dash-grid">
        <article class="card">
          <h2>Pendaftaran pengguna</h2>
          ${signupChart(signups)}
          <p class="dash-note">${n(new14)} akun baru dalam 14 hari terakhir.</p>
        </article>
        <article class="card">
          <h2>Role pengguna</h2>
          ${barRows(["owner", "admin", "maintainer", "viewer"].map((role) => ({
            label: roleLabel(role),
            value: roles[role] || 0,
          })), userStats.total)}
          <p class="dash-note">Hanya owner yang dapat mengangkat admin/owner lain.</p>
        </article>
      </div>

      <div class="dash-grid">
        <article class="card"><h2>Perangkat</h2>${listRows(devices)}</article>
        <article class="card"><h2>Halaman teratas</h2>${listRows(pages)}</article>
      </div>

      <div class="dash-grid">
        <article class="card">
          <h2>Aktif sekarang <span class="chip ok">live</span></h2>
          ${live.length ? `<div class="table-wrap" style="box-shadow:none"><table><thead><tr><th>Nama</th><th>Role</th><th>Halaman</th><th>Terakhir</th></tr></thead><tbody>
            ${live.slice(0, 8).map((u) => `<tr><td><b>${esc(u.display_name || u.email || "-")}</b>${u.nickname ? `<div class="small muted">${esc(u.nickname)}</div>` : ""}</td><td>${esc(roleLabel(u.role))}</td><td class="mono">${esc(u.path || "-")}</td><td>${fmt(u.last_seen)}</td></tr>`).join("")}
          </tbody></table></div>` : '<p class="empty">Tidak ada pengguna aktif dalam 2 menit terakhir.</p>'}
        </article>
        <article class="card">
          <h2>Pendaftar terbaru</h2>
          ${recentUsers.length ? `<div class="table-wrap" style="box-shadow:none"><table><thead><tr><th>Nama / email</th><th>Role</th><th>Status</th><th>Bergabung</th></tr></thead><tbody>
            ${recentUsers.map((u) => `<tr><td><b>${esc(u.display_name || u.email || "-")}</b><div class="small muted">${esc(u.email || "")}</div></td><td>${esc(roleLabel(u.role))}</td><td>${statusChip(u.status)}</td><td>${u.created_at ? fmt(u.created_at) : "-"}</td></tr>`).join("")}
          </tbody></table></div>` : '<p class="empty">Belum ada pengguna.</p>'}
        </article>
      </div>

      <article class="card">
        <h2>Status sistem</h2>
        <div class="sys-grid">
          <div><span class="sys-label">Versi konten</span><b>${esc(hub?.meta?.version || "-")}</b></div>
          <div><span class="sys-label">Remote update</span><b>${state.hubUpdated ? fmt(state.hubUpdated) : "-"}</b></div>
          <div><span class="sys-label">Modul</span><b>${n(sessions.length)}</b></div>
          <div><span class="sys-label">Topik</span><b>${n(topicCount)}</b></div>
          <div><span class="sys-label">Total pengguna</span><b>${n(userStats.total)}</b></div>
          <div><span class="sys-label">Total kunjungan</span><b>${n(traffic.total_visits)}</b></div>
        </div>
        <div class="app-flags">${appStatus}</div>
      </article>`;
  }

  async function refreshOverviewLive(showError) {
    if (overviewBusy || document.hidden || !state.profile) return;
    overviewBusy = true;
    try {
      const [dashboard, live] = await Promise.all([
        rpc("admin_get_dashboard", {}).catch(() => null),
        rpc("get_hub_live_users", {}).catch(() => null),
      ]);
      const nextDashSig = JSON.stringify(dashboard || null);
      const nextLiveSig = JSON.stringify(Array.isArray(live) ? live : null);
      let changed = false;
      if (dashboard && nextDashSig !== dashboardSig) {
        state.dashboard = dashboard;
        dashboardSig = nextDashSig;
        changed = true;
      }
      if (Array.isArray(live) && nextLiveSig !== liveSig) {
        state.live = live;
        liveSig = nextLiveSig;
        changed = true;
      }
      overviewUpdated = new Date();
      if (changed) renderOverview();
      else updateDashStamp();
    } catch (e) {
      if (showError) notice("Gagal memperbarui dashboard: " + e.message, "danger");
    } finally {
      overviewBusy = false;
    }
  }

  function startOverviewLive() {
    if (overviewTimer) return;
    refreshOverviewLive();
    overviewTimer = setInterval(refreshOverviewLive, DASHBOARD_POLL_MS);
  }

  function stopOverviewLive() {
    if (!overviewTimer) return;
    clearInterval(overviewTimer);
    overviewTimer = 0;
  }

  function renderUsers() {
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
      <div id="usersCardHost"></div>`;
    renderUserTable();
  }

  function renderUserTable() {
    const host = $("#usersCardHost");
    if (!host) return;
    const rows = state.users || [];
    const pending = rows.filter((u) => u.status === "pending").length;
    const owner = state.profile?.role === "owner";
    host.innerHTML = `
      <div class="card"><h2>Pengguna ${pending ? `<span class="chip warn">${pending} menunggu</span>` : ""} <span class="chip ok" title="Diperbarui otomatis setiap ${USERS_LIVE_MS / 1000} detik">live</span></h2>
        <p class="small muted" id="usersLiveTime" style="margin:0 0 10px">${usersUpdated ? "Diperbarui " + usersUpdated.toLocaleTimeString("id-ID") : "Menunggu pembaruan otomatis…"}</p>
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

  function updateUsersLiveStamp() {
    const el = $("#usersLiveTime");
    if (el && usersUpdated) el.textContent = "Diperbarui " + usersUpdated.toLocaleTimeString("id-ID");
  }

  async function refreshUsersLive() {
    if (usersBusy || document.hidden || !state.profile) return;
    const host = $("#usersCardHost");
    if (!host || host.contains(document.activeElement)) return;
    usersBusy = true;
    try {
      const users = await rpc("admin_list_users", {});
      if (!Array.isArray(users)) return;
      usersUpdated = new Date();
      const sig = JSON.stringify(users);
      if (sig !== usersSig) {
        usersSig = sig;
        state.users = users;
        renderUserTable();
      } else {
        updateUsersLiveStamp();
      }
    } catch (e) {
      // Keep the last good list; the next tick retries.
    } finally {
      usersBusy = false;
    }
  }

  function startUsersLive() {
    if (usersTimer) return;
    refreshUsersLive();
    usersTimer = setInterval(refreshUsersLive, USERS_LIVE_MS);
  }

  function stopUsersLive() {
    if (!usersTimer) return;
    clearInterval(usersTimer);
    usersTimer = 0;
  }

  function gameLabel(key) {
    const game = GAMES.find((item) => item.key === key);
    return game ? game.name : key;
  }

  function updatePointsStamp() {
    const el = $("#pointsUpdatedAt");
    if (el && state.gameUpdated) {
      el.textContent = "Diperbarui " + state.gameUpdated.toLocaleTimeString("id-ID") + " · otomatis tiap " + (POINTS_LIVE_MS / 1000) + " detik";
    }
  }

  function announcementLevelChip(level) {
    if (level === "urgent") return '<span class="chip danger">Mendesak</span>';
    if (level === "important") return '<span class="chip warn">Penting</span>';
    return '<span class="chip">Informasi</span>';
  }

  function announcementStatus(row) {
    if (row.active === false) return '<span class="chip warn">Draf</span>';
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return '<span class="chip">Kedaluwarsa</span>';
    return '<span class="chip ok">Tayang</span>';
  }

  function localInputValue(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (value) => String(value).padStart(2, "0");
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate())
      + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
  }

  function updateAnnBodyCount() {
    const body = $("#annBody");
    const count = $("#annBodyCount");
    if (body && count) count.textContent = body.value.length + " / 4000";
  }

  function renderAnnouncements() {
    const panel = $("#tab-announcements");
    if (!panel) return;
    const rows = Array.isArray(state.announcements) ? state.announcements : [];
    const now = Date.now();
    const live = rows.filter((row) => row.active !== false
      && !(row.expires_at && new Date(row.expires_at).getTime() <= now)).length;
    const drafts = rows.filter((row) => row.active === false).length;
    const urgent = rows.filter((row) => row.level === "urgent" && row.active !== false).length;
    const readTotal = rows.reduce((total, row) => total + Number((state.annStats[row.id] || {}).read_count || 0), 0);
    panel.innerHTML = `
      <div class="card">
        <div class="ann-admin-head">
          <div>
            <h2>Pengumuman</h2>
            <p class="small muted">Tayangkan kabar resmi ke Knowledge Hub dan Jetro Hub. Anggota bisa menandai dibaca, menghapus dari kotak masuk, dan membuka riwayat.</p>
          </div>
          <div class="actions">
            <button class="btn ghost sm" type="button" data-act="ann-refresh">Refresh</button>
            <button class="btn primary" type="button" data-act="ann-new">+ Pengumuman baru</button>
          </div>
        </div>
        <div class="kpi-grid ann-kpis">
          <div class="card kpi"><div class="top"><span class="label">Tayang</span><span class="chip ok">live</span></div><div class="n">${n(live)}</div><div class="sub">Terlihat oleh anggota</div></div>
          <div class="card kpi"><div class="top"><span class="label">Draf</span><span class="chip warn">privat</span></div><div class="n">${n(drafts)}</div><div class="sub">Hanya owner/admin</div></div>
          <div class="card kpi"><div class="top"><span class="label">Mendesak</span><span class="chip danger">urgent</span></div><div class="n">${n(urgent)}</div><div class="sub">Prioritas tampil atas</div></div>
          <div class="card kpi"><div class="top"><span class="label">Total dibaca</span><span class="chip">anggota</span></div><div class="n">${n(readTotal)}</div><div class="sub">Klik baca dari semua pengumuman</div></div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Judul</th><th>Level</th><th>Status</th><th>Dibaca</th><th>Dibuat</th><th>Aksi</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map((row) => {
              const stat = state.annStats[row.id] || {};
              const preview = String(row.body || "");
              return `<tr>
                <td><b>${esc(row.title)}</b>${row.pinned ? ' <span class="chip ok">Disematkan</span>' : ""}<div class="small muted">${esc(preview.length > 120 ? preview.slice(0, 120) + "…" : preview)}</div></td>
                <td>${announcementLevelChip(row.level)}</td>
                <td>${announcementStatus(row)}${row.expires_at ? `<div class="small muted">${fmt(row.expires_at)}</div>` : ""}</td>
                <td><b>${n(stat.read_count || 0)}</b><div class="small muted">${n(stat.dismissed_count || 0)} dihapus</div></td>
                <td>${fmt(row.created_at)}<div class="small muted">${esc(row.author_name || "-")}</div></td>
                <td>
                  <div class="actions">
                    <button class="btn sm primary" type="button" data-act="ann-edit" data-id="${esc(row.id)}">Edit</button>
                    <button class="btn sm ghost" type="button" data-act="ann-toggle-pin" data-id="${esc(row.id)}">${row.pinned ? "Lepas sematan" : "Sematkan"}</button>
                    <button class="btn sm ghost" type="button" data-act="ann-toggle-active" data-id="${esc(row.id)}">${row.active === false ? "Terbitkan" : "Tarik"}</button>
                    <button class="btn sm danger" type="button" data-act="ann-delete" data-id="${esc(row.id)}">Hapus</button>
                  </div>
                </td>
              </tr>`;
            }).join("") : '<tr><td colspan="6" class="muted">Belum ada pengumuman. Buat yang pertama untuk menyapa anggota.</td></tr>'}
          </tbody>
        </table>
      </div>
      <p class="small muted">${state.annUpdated ? "Diperbarui " + state.annUpdated.toLocaleTimeString("id-ID") : "Memuat…"} · Statistik dibaca dihitung dari anggota yang menandai pengumuman.</p>`;
  }

  function openAnnEditor(id) {
    const row = id ? (state.announcements || []).find((item) => item.id === id) : null;
    if (id && !row) { notice("Pengumuman tidak ditemukan.", "danger"); return; }
    state.annEditingId = row ? row.id : "";
    $("#annDialogTitle").textContent = row ? "Edit pengumuman" : "Tulis pengumuman";
    $("#annSubmit").textContent = row ? "Simpan perubahan" : "Terbitkan";
    $("#annTitle").value = row ? row.title : "";
    $("#annBody").value = row ? row.body : "";
    $("#annLevel").value = row ? row.level : "info";
    $("#annExpiry").value = row ? localInputValue(row.expires_at) : "";
    $("#annPinned").checked = !!(row && row.pinned);
    $("#annActive").checked = row ? row.active !== false : true;
    $("#annFormHint").textContent = row
      ? "Perubahan langsung terlihat oleh anggota. Menarik pengumuman menyembunyikannya dari anggota tanpa menghapus riwayat."
      : "Pengumuman yang diterbitkan langsung muncul di Knowledge Hub dan Jetro Hub. Draf hanya terlihat oleh owner/admin.";
    updateAnnBodyCount();
    $("#annDialog").showModal();
    setTimeout(() => $("#annTitle")?.focus(), 40);
  }

  function closeAnnEditor() {
    state.annEditingId = "";
    $("#annDialog")?.close();
  }

  async function saveAnnouncement(event) {
    event.preventDefault();
    const title = $("#annTitle")?.value.trim() || "";
    const body = $("#annBody")?.value.trim() || "";
    const level = $("#annLevel")?.value || "info";
    const expiry = $("#annExpiry")?.value || "";
    if (!title) { notice("Judul pengumuman wajib diisi.", "danger"); return; }
    if (!body) { notice("Isi pengumuman wajib diisi.", "danger"); return; }
    let expiresAt = null;
    if (expiry) {
      const parsed = new Date(expiry);
      if (Number.isNaN(parsed.getTime())) { notice("Tanggal berlaku tidak valid.", "danger"); return; }
      expiresAt = parsed.toISOString();
    }
    const payload = {
      title,
      body,
      level,
      pinned: !!$("#annPinned")?.checked,
      active: !!$("#annActive")?.checked,
      expires_at: expiresAt
    };
    const id = state.annEditingId;
    const button = $("#annSubmit");
    if (button) { button.disabled = true; button.textContent = "Menyimpan…"; }
    try {
      const response = await authFetch(id ? "/rest/v1/announcements?id=eq." + encodeURIComponent(id) : "/rest/v1/announcements", {
        method: id ? "PATCH" : "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error((await response.text()) || ("HTTP " + response.status));
      closeAnnEditor();
      await refreshAnnouncements();
      notice(id ? "Pengumuman diperbarui." : "Pengumuman diterbitkan.", "ok");
    } catch (error) {
      notice("Gagal menyimpan pengumuman: " + error.message, "danger");
    } finally {
      if (button) { button.disabled = false; button.textContent = id ? "Simpan perubahan" : "Terbitkan"; }
    }
  }

  async function refreshAnnouncements() {
    if (state.annBusy) return;
    state.annBusy = true;
    try {
      const [response, stats] = await Promise.all([
        authFetch("/rest/v1/announcements?select=*&order=pinned.desc,created_at.desc").catch(() => null),
        rpc("admin_announcement_stats", {}).catch(() => [])
      ]);
      if (response && response.ok) {
        const rows = await response.json();
        state.announcements = Array.isArray(rows) ? rows : [];
      }
      state.annStats = {};
      if (Array.isArray(stats)) {
        stats.forEach((row) => {
          if (row && row.announcement_id) state.annStats[row.announcement_id] = row;
        });
      }
      state.annUpdated = new Date();
      renderAnnouncements();
    } finally {
      state.annBusy = false;
    }
  }

  async function updateAnnouncement(id, changes) {
    try {
      const response = await authFetch("/rest/v1/announcements?id=eq." + encodeURIComponent(id), {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(changes)
      });
      if (!response.ok) throw new Error((await response.text()) || ("HTTP " + response.status));
      await refreshAnnouncements();
      notice("Pengumuman diperbarui.", "ok");
    } catch (error) {
      notice("Gagal memperbarui pengumuman: " + error.message, "danger");
    }
  }

  async function deleteAnnouncement(id) {
    const row = (state.announcements || []).find((item) => item.id === id);
    if (!row) return;
    if (!confirm('Hapus pengumuman "' + row.title + '"? Tindakan ini tidak bisa dibatalkan.')) return;
    try {
      const response = await authFetch("/rest/v1/announcements?id=eq." + encodeURIComponent(id), { method: "DELETE" });
      if (!response.ok) throw new Error((await response.text()) || ("HTTP " + response.status));
      await refreshAnnouncements();
      notice("Pengumuman dihapus.", "ok");
    } catch (error) {
      notice("Gagal menghapus pengumuman: " + error.message, "danger");
    }
  }

  function renderPoints() {
    const options = GAMES.map((game) => `<option value="${esc(game.key)}" ${game.key === state.gameKey ? "selected" : ""}>${esc(game.name)}</option>`).join("");
    $("#tab-points").innerHTML = `
      <div class="points-toolbar">
        <div class="left">
          <label for="gameSelect">Game</label>
          <select id="gameSelect">${options}</select>
        </div>
        <div class="left">
          <input id="pointsSearch" class="points-search" type="search" placeholder="Cari nama / email..." value="${esc(state.pointsFilter)}">
          <button class="btn ghost sm" type="button" data-act="points-refresh">Refresh</button>
          <button class="btn danger sm" type="button" data-act="points-reset-all">Reset semua</button>
        </div>
      </div>
      <div class="points-summary" id="pointsSummary"></div>
      <div class="card">
        <h2>Poin pemain <span class="chip ok" title="Diperbarui otomatis setiap ${POINTS_LIVE_MS / 1000} detik">live</span></h2>
        <p class="small muted" id="pointsUpdatedAt">${state.gameUpdated ? "Diperbarui " + state.gameUpdated.toLocaleTimeString("id-ID") : "Memuat…"}</p>
        <div class="table-wrap" style="box-shadow:none"><table>
          <thead><tr><th>Pemain</th><th>Role</th><th>Poin</th><th>Benar</th><th>Bingo</th><th>Game</th><th>Terakhir</th><th>Aksi</th></tr></thead>
          <tbody id="pointsTableBody"></tbody>
        </table></div>
      </div>`;
    renderPointsTable();
  }

  function renderPointsTable() {
    const summary = $("#pointsSummary");
    const body = $("#pointsTableBody");
    if (!summary || !body) return;
    const all = state.gameScores || [];
    const query = state.pointsFilter.trim().toLowerCase();
    const rows = query
      ? all.filter((row) => `${row.display_name || ""} ${row.email || ""}`.toLowerCase().includes(query))
      : all;
    const totalPoints = all.reduce((total, row) => total + Number(row.points || 0), 0);
    const totalCorrect = all.reduce((total, row) => total + Number(row.correct || 0), 0);
    const totalBingos = all.reduce((total, row) => total + Number(row.bingos || 0), 0);
    const players = all.filter((row) => Number(row.points || 0) > 0).length;

    summary.innerHTML = `
      <div class="card"><div class="label">Pemain dengan poin</div><div class="value">${n(players)}</div></div>
      <div class="card"><div class="label">Total poin</div><div class="value">${n(totalPoints)}</div></div>
      <div class="card"><div class="label">Jawaban benar</div><div class="value">${n(totalCorrect)}</div></div>
      <div class="card"><div class="label">Bingo</div><div class="value">${n(totalBingos)}</div></div>`;

    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="8" class="muted">${query ? "Tidak ada pemain yang cocok." : "Belum ada pemain."}</td></tr>`;
      updatePointsStamp();
      return;
    }

    body.innerHTML = rows.map((row) => {
      const points = Number(row.points || 0);
      const name = row.display_name || row.email || "-";
      return `<tr>
        <td><b>${esc(name)}</b><div class="small muted">${esc(row.email || "")}</div></td>
        <td>${esc(roleLabel(row.role))}<div class="small muted" style="margin-top:3px">${statusChip(row.status)} ${row.active === false ? '<span class="chip warn">Nonaktif</span>' : ""}</div></td>
        <td><span class="points-value ${points === 0 ? "zero" : ""}">${n(points)}</span></td>
        <td>${n(row.correct)}</td>
        <td>${n(row.bingos)}</td>
        <td>${n(row.games)}</td>
        <td>${row.updated_at ? fmt(row.updated_at) : "-"}</td>
        <td><div class="actions">
          <button class="btn sm primary" type="button" data-act="points-add" data-uid="${esc(row.user_id)}" data-name="${esc(name)}">Tambah poin</button>
          <button class="btn sm ghost" type="button" data-act="points-reset" data-uid="${esc(row.user_id)}" data-name="${esc(name)}">Reset</button>
        </div></td>
      </tr>`;
    }).join("");
    updatePointsStamp();
  }

  async function loadGameScores(showError) {
    if (pointsBusy) return false;
    pointsBusy = true;
    try {
      const rows = await rpc("admin_list_game_scores", { p_game_key: state.gameKey });
      const list = Array.isArray(rows) ? rows : [];
      const signature = JSON.stringify(list);
      state.gameScores = list;
      state.gameUpdated = new Date();
      if (signature !== pointsSig) {
        pointsSig = signature;
        renderPointsTable();
      } else {
        updatePointsStamp();
      }
      return true;
    } catch (error) {
      if (showError) notice("Gagal memuat poin: " + error.message, "danger");
      return false;
    } finally {
      pointsBusy = false;
    }
  }

  function startPointsLive() {
    if (pointsTimer) return;
    loadGameScores();
    pointsTimer = setInterval(() => {
      if (!document.hidden) loadGameScores();
    }, POINTS_LIVE_MS);
  }

  function stopPointsLive() {
    if (!pointsTimer) return;
    clearInterval(pointsTimer);
    pointsTimer = 0;
  }

  function openPointsDialog(uid, name) {
    state.pointsTarget = { uid, name };
    const dialog = $("#pointsDialog");
    if (!dialog) return;
    const user = $("#pointsDialogUser");
    if (user) user.textContent = `${name} · ${gameLabel(state.gameKey)}`;
    $("#pointsAmount").value = "10";
    $("#pointsReason").value = "";
    $("#pointsDialogHint").textContent = "Nominal bebas, tanpa batas 100.000. Total tidak akan turun di bawah 0.";
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    setTimeout(() => $("#pointsAmount")?.focus(), 50);
  }

  function closePointsDialog() {
    const dialog = $("#pointsDialog");
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    state.pointsTarget = null;
  }

  async function resetGamePoints(uid, name) {
    if (!globalThis.confirm(`Reset poin ${name} ke 0?`)) return;
    try {
      const result = await rpc("admin_reset_game_points", { p_user_id: uid, p_game_key: state.gameKey });
      await loadGameScores(true);
      notice(`Poin ${name} direset dari ${n(result.before)} ke 0.`, "ok");
    } catch (error) {
      notice("Gagal mereset poin: " + error.message, "danger");
    }
  }

  async function resetAllGamePoints() {
    const label = gameLabel(state.gameKey);
    if (!globalThis.confirm(`Reset semua poin ${label}? Tindakan ini tidak bisa dibatalkan.`)) return;
    try {
      const result = await rpc("admin_reset_all_game_points", { p_game_key: state.gameKey });
      await loadGameScores(true);
      notice(`${n(result.reset)} pemain direset.`, "ok");
    } catch (error) {
      notice("Gagal mereset semua poin: " + error.message, "danger");
    }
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

  function whistlePhotoUrl(path) {
    if (!path) return "";
    return SB_URL + "/storage/v1/object/public/jetro-whistle/" +
      String(path).replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
  }

  function renderWhistle() {
    const panel = $("#tab-whistle");
    if (!panel) return;
    const w = state.whistle;
    if (!w) {
      panel.innerHTML = `<div class="card"><h2>Jetro Whistle</h2>
        <p class="small muted">Data Whistle belum termuat. Pastikan migration <code>27_whistle.sql</code> sudah diterapkan, lalu muat ulang halaman.</p>
        <button class="btn primary" data-act="whistle-reload">Muat ulang</button></div>`;
      return;
    }
    const campaigns = w.campaigns || [];
    const active = w.active || campaigns.find((c) => c.active) || null;
    const activeRow = campaigns.find((c) => c.id === active?.id) || active;
    const messages = w.messages || [];
    const pending = messages.filter((m) => m.status === "pending");
    const recent = messages.slice(0, 10);
    const anon = messages.filter((m) => m.anonymous).length;
    const pctAnon = messages.length ? Math.round((anon / messages.length) * 100) : 0;
    panel.innerHTML = `
      <div class="wh-hero">
        <div class="wh-hero-photo">
          <img data-wh-hero-photo alt="Foto penerima aktif">
          <div class="wh-hero-empty">◎</div>
        </div>
        <div class="wh-hero-copy">
          <div class="eyebrow">WHISTLE · PENERIMA AKTIF</div>
          <h2>${esc(active?.recipient_name || "Belum ada kampanye aktif")}</h2>
          <p>${esc(active?.event_name || "Buat atau aktifkan kampanye untuk menampilkan penerima di dinding publik.")}</p>
          <div class="wh-hero-meta">
            <span class="chip ${active?.is_open ? "ok" : "warn"}">${active?.is_open ? "Menerima pesan" : "Ditutup"}</span>
            <span class="chip">${active?.public_wall ? "Dinding publik" : "Inbox privat"}</span>
            <span class="chip ${active?.moderate ? "warn" : ""}">${active?.moderate ? "Moderasi aktif" : "Tanpa moderasi"}</span>
            ${active ? `<span class="chip">${n(activeRow?.message_count || 0)} pesan</span>` : ""}
          </div>
        </div>
        <div class="wh-hero-actions">
          ${active ? `<button class="btn primary" data-act="whistle-edit" data-id="${esc(active.id)}">Kelola kampanye</button>` : `<button class="btn primary" data-act="whistle-new">Buat kampanye</button>`}
          <button class="btn ghost" data-act="whistle-reload">Muat ulang</button>
          <a class="btn ghost" href="whistle-app.html" target="_blank" rel="noopener">Buka inbox ↗</a>
          <a class="btn ghost" href="whistle.html" target="_blank" rel="noopener">Dinding publik ↗</a>
        </div>
      </div>

      <div class="cards wh-kpis">
        <div class="card stat"><div class="n">${n(messages.length)}</div><div class="l">Pesan termuat</div></div>
        <div class="card stat"><div class="n">${n(pending.length)}</div><div class="l">Perlu tinjauan</div></div>
        <div class="card stat"><div class="n">${n(campaigns.length)}</div><div class="l">Kampanye</div></div>
        <div class="card stat"><div class="n">${pctAnon}%</div><div class="l">Anonim</div></div>
      </div>

      <div class="card">
        <div class="wh-card-head">
          <div><h2>Kampanye &amp; penerima</h2><p class="small muted">Satu kampanye aktif pada satu waktu. Foto penerima diunggah ke Supabase Storage bucket <code>jetro-whistle</code>.</p></div>
          <button class="btn primary" data-act="whistle-new">+ Kampanye baru</button>
        </div>
        ${campaigns.length ? `<div class="wh-camp-list">${campaigns.map((c) => `
          <article class="wh-camp-row${c.active ? " active" : ""}">
            <div class="wh-camp-thumb"><img data-wh-camp-photo="${esc(c.id)}" alt=""><span>◎</span></div>
            <div class="wh-camp-main">
              <div class="wh-camp-name">${esc(c.recipient_name)} ${c.active ? '<span class="chip ok">Aktif</span>' : ""}</div>
              <div class="small muted">${esc(c.recipient_title || "Penerima")}</div>
              <div class="wh-camp-event">${esc(c.event_name || c.title)}</div>
              <div class="small muted">${n(c.message_count || 0)} pesan${c.pending_count ? ` · <b>${n(c.pending_count)} menunggu</b>` : ""} · ${c.public_wall ? "dinding publik" : "inbox privat"}</div>
            </div>
            <div class="actions wh-camp-actions">
              ${c.active ? "" : `<button class="btn sm primary" data-act="whistle-activate" data-id="${esc(c.id)}">Aktifkan</button>`}
              <button class="btn sm ghost" data-act="whistle-edit" data-id="${esc(c.id)}">Edit</button>
              <button class="btn sm danger" data-act="whistle-delete" data-id="${esc(c.id)}">Hapus</button>
            </div>
          </article>`).join("")}</div>` : '<p class="empty">Belum ada kampanye. Buat yang pertama untuk mengaktifkan dinding publik.</p>'}
      </div>

      <div class="card">
        <div class="wh-card-head">
          <div><h2>Pesan terbaru</h2><p class="small muted">Tinjau pesan yang menunggu, tayangkan, sembunyikan, atau hapus. Detail lengkap ada di Jetro Whistle.</p></div>
          <a class="btn ghost sm" href="whistle-app.html" target="_blank" rel="noopener">Semua pesan ↗</a>
        </div>
        ${recent.length ? `<div class="wh-msg-list">${recent.map((m) => `
          <div class="wh-msg-row">
            <span class="wh-cat" data-cat="${esc(m.category)}">${esc(m.category)}</span>
            <div class="wh-msg-copy">
              <b>${esc(m.body.length > 180 ? m.body.slice(0, 180) + "…" : m.body)}</b>
              <small>${esc(m.anonymous ? "Anonim" : (m.submitter_name || "Tanpa nama"))} · ${esc(m.campaign_title || "Kampanye")} · ${fmt(m.created_at)}</small>
            </div>
            <span class="chip ${m.status === "published" ? "ok" : m.status === "pending" ? "warn" : "danger"}">${m.status === "published" ? "Tayang" : m.status === "pending" ? "Menunggu" : "Disembunyikan"}</span>
            <div class="actions wh-msg-actions">
              ${m.status === "published"
                ? `<button class="btn sm ghost" data-act="whistle-hide" data-id="${esc(m.id)}">Sembunyikan</button>`
                : `<button class="btn sm primary" data-act="whistle-publish" data-id="${esc(m.id)}">Tayangkan</button>`}
              <button class="btn sm danger" data-act="whistle-delete-msg" data-id="${esc(m.id)}">Hapus</button>
            </div>
          </div>`).join("")}</div>` : '<p class="empty">Belum ada pesan masuk.</p>'}
      </div>`;

    const heroImg = panel.querySelector("[data-wh-hero-photo]");
    if (heroImg && active) {
      if (active.photo_path) {
        heroImg.src = whistlePhotoUrl(active.photo_path);
        heroImg.onerror = () => heroImg.classList.add("is-missing");
        heroImg.classList.remove("is-missing");
      } else {
        heroImg.classList.add("is-missing");
      }
    } else if (heroImg) {
      heroImg.classList.add("is-missing");
    }
    campaigns.forEach((c) => {
      const img = panel.querySelector(`[data-wh-camp-photo="${c.id}"]`);
      if (!img) return;
      if (c.photo_path) {
        img.src = whistlePhotoUrl(c.photo_path);
        img.onerror = () => img.classList.add("is-missing");
      } else {
        img.classList.add("is-missing");
      }
    });
  }

  async function loadWhistle() {
    try {
      state.whistle = await rpc("get_whistle_inbox", {});
      renderWhistle();
    } catch (e) {
      notice("Gagal memuat Whistle: " + e.message, "danger");
    }
  }

  async function trimTransparentImage(file) {
    if (!file || !/^image\//.test(file.type || "")) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let left = bitmap.width, top = bitmap.height, right = -1, bottom = -1;
      for (let y = 0; y < bitmap.height; y++) {
        for (let x = 0; x < bitmap.width; x++) {
          if (data[(y * bitmap.width + x) * 4 + 3] > 8) {
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
          }
        }
      }
      if (right < left || bottom < top) return file;
      if (left === 0 && top === 0 && right === bitmap.width - 1 && bottom === bitmap.height - 1) return file;
      const pad = Math.round(Math.max(right - left, bottom - top) * 0.035);
      left = Math.max(0, left - pad);
      top = Math.max(0, top - pad);
      right = Math.min(bitmap.width - 1, right + pad);
      bottom = Math.min(bitmap.height - 1, bottom + pad);
      const w = right - left + 1;
      const h = bottom - top + 1;
      canvas.width = w;
      canvas.height = h;
      const out = canvas.getContext("2d");
      out.clearRect(0, 0, w, h);
      out.drawImage(bitmap, left, top, w, h, 0, 0, w, h);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      return blob || file;
    } catch (e) {
      return file;
    }
  }

  async function uploadWhistlePhoto(file) {
    const clean = await trimTransparentImage(file);
    const ext = clean.type === "image/png" ? "png" : clean.type === "image/webp" ? "webp" : clean.type === "image/avif" ? "avif" : "jpg";
    const path = `campaigns/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const r = await authFetch("/storage/v1/object/jetro-whistle/" + path, {
      method: "POST",
      headers: { "Content-Type": clean.type || "image/png", "cache-control": "max-age=31536000", "x-upsert": "true" },
      body: clean
    });
    if (!r.ok) throw new Error("Upload foto gagal (" + r.status + ").");
    return path;
  }

  function openWhistleEditor(id) {
    const w = state.whistle;
    if (!w) return;
    const c = id ? (w.campaigns || []).find((x) => x.id === id) : null;
    state.whistlePhoto = { file: null, url: null, remove: false };
    const body = $("#whistleDialogBody");
    body.innerHTML = `
      <button type="button" class="link-dialog-close" data-whistle-close aria-label="Tutup">×</button>
      <div class="eyebrow">${c ? "EDIT KAMPANYE" : "KAMPANYE BARU"}</div>
      <h2 id="whistleDialogTitle">${c ? "Perbarui penerima" : "Penerima baru"}</h2>
      <form id="whForm" class="wh-form">
        <div class="wh-photo-picker">
          <div class="wh-photo-preview"><img id="whPreview" alt=""><span>◎</span></div>
          <div class="wh-photo-copy">
            <b>Foto penerima</b>
            <small>PNG/JPG/WebP/AVIF, maks 5 MB. Otomatis diunggah ke bucket <code>jetro-whistle</code>; margin transparan dirapikan.</small>
            <div class="actions" style="margin-top:6px">
              <button class="btn sm ghost" type="button" id="whPick">Pilih foto</button>
              <button class="btn sm ghost" type="button" id="whClear" ${c?.photo_path ? "" : "hidden"}>Hapus foto</button>
            </div>
            <input type="file" id="whFile" accept="image/png,image/jpeg,image/webp,image/avif" hidden>
          </div>
        </div>
        <div class="form-grid wh-form-grid">
          <div class="field"><label for="whTitle">Judul kampanye</label><input id="whTitle" type="text" maxlength="140" value="${esc(c?.title || "")}" placeholder="Pesan untuk Jemmy Darusman"></div>
          <div class="field"><label for="whRecipient">Nama penerima</label><input id="whRecipient" type="text" maxlength="120" value="${esc(c?.recipient_name || "")}" placeholder="Jemmy Darusman"></div>
          <div class="field"><label for="whRole">Jabatan / peran</label><input id="whRole" type="text" maxlength="140" value="${esc(c?.recipient_title || "")}" placeholder="Trainer & Fasilitator"></div>
          <div class="field"><label for="whOrg">Organisasi</label><input id="whOrg" type="text" maxlength="160" value="${esc(c?.organization || "")}" placeholder="PT Jasamarga (Persero) Tbk"></div>
          <div class="field full"><label for="whEvent">Nama acara / pelatihan</label><input id="whEvent" type="text" maxlength="220" value="${esc(c?.event_name || "")}" placeholder="Persuasive Communicative Training for Jet Roadster 2026 Batch 2"></div>
          <div class="field full"><label for="whDesc">Deskripsi untuk dinding</label><textarea id="whDesc" maxlength="1200" rows="3">${esc(c?.description || "")}</textarea></div>
          <div class="field full wh-checks">
            <label class="wh-check"><input type="checkbox" id="whPublic" ${c?.public_wall !== false ? "checked" : ""}> Tampilkan pesan di dinding publik</label>
            <label class="wh-check"><input type="checkbox" id="whAnon" ${c?.allow_anonymous !== false ? "checked" : ""}> Izinkan pengirim anonim</label>
            <label class="wh-check"><input type="checkbox" id="whModerate" ${c?.moderate ? "checked" : ""}> Moderasi sebelum tayang</label>
            <label class="wh-check"><input type="checkbox" id="whOpen" ${c?.is_open !== false ? "checked" : ""}> Buka pengiriman pesan</label>
            <label class="wh-check"><input type="checkbox" id="whActive" ${c?.active ? "checked disabled" : ""}> ${c?.active ? "Kampanye ini aktif" : "Jadikan kampanye aktif"}</label>
          </div>
        </div>
        <div class="msg" id="whError"></div>
        <div class="actions wh-form-foot">
          ${c ? `<button class="btn danger" type="button" id="whDelete">Hapus kampanye</button>` : ""}
          <button class="btn ghost" type="button" data-whistle-close>Batal</button>
          <button class="btn primary" type="submit" id="whSave">${c ? "Simpan perubahan" : "Buat kampanye"}</button>
        </div>
      </form>`;

    const img = $("#whPreview"), holder = img?.parentElement;
    const setPreview = (url) => {
      if (!img || !holder) return;
      if (!url) { img.removeAttribute("src"); img.classList.add("is-missing"); return; }
      img.src = url;
      img.classList.remove("is-missing");
      img.onerror = () => img.classList.add("is-missing");
    };
    setPreview(c?.photo_path ? whistlePhotoUrl(c.photo_path) : "");
    if (c?.photo_path) $("#whClear").hidden = false;

    $("#whPick")?.addEventListener("click", () => $("#whFile")?.click());
    $("#whClear")?.addEventListener("click", () => {
      state.whistlePhoto = { file: null, url: null, remove: true };
      setPreview("");
      $("#whClear").hidden = true;
    });
    $("#whFile")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!["image/png", "image/jpeg", "image/webp", "image/avif"].includes(file.type)) {
        $("#whError").textContent = "Format foto harus PNG, JPG, WebP, atau AVIF."; return;
      }
      if (file.size > 5 * 1024 * 1024) { $("#whError").textContent = "Ukuran foto maksimal 5 MB."; return; }
      if (state.whistlePhoto?.url) URL.revokeObjectURL(state.whistlePhoto.url);
      const url = URL.createObjectURL(file);
      state.whistlePhoto = { file, url, remove: false };
      setPreview(url);
      $("#whClear").hidden = false;
      $("#whError").textContent = "";
    });
    $("#whForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await saveWhistleCampaign(c?.id || null);
    });
    $("#whDelete")?.addEventListener("click", () => { if (c) deleteWhistleCampaign(c.id); });

    $("#whistleDialog").showModal();
  }

  async function saveWhistleCampaign(id) {
    const err = $("#whError"), btn = $("#whSave");
    const title = ($("#whTitle")?.value || "").trim();
    const recipient = ($("#whRecipient")?.value || "").trim();
    if (err) err.textContent = "";
    if (!title) { if (err) err.textContent = "Judul kampanye wajib diisi."; return; }
    if (!recipient) { if (err) err.textContent = "Nama penerima wajib diisi."; return; }
    if (btn) { btn.disabled = true; btn.textContent = "Menyimpan…"; }
    try {
      let photoPath = id ? (state.whistle?.campaigns || []).find((c) => c.id === id)?.photo_path || null : null;
      if (state.whistlePhoto?.remove) photoPath = null;
      if (state.whistlePhoto?.file) photoPath = await uploadWhistlePhoto(state.whistlePhoto.file);

      const savedId = await rpc("whistle_save_campaign", {
        p_id: id,
        p_title: title,
        p_recipient_name: recipient,
        p_recipient_title: ($("#whRole")?.value || "").trim() || null,
        p_event_name: ($("#whEvent")?.value || "").trim() || null,
        p_organization: ($("#whOrg")?.value || "").trim() || null,
        p_description: ($("#whDesc")?.value || "").trim() || null,
        p_photo_path: photoPath,
        p_public_wall: !!$("#whPublic")?.checked,
        p_allow_anonymous: !!$("#whAnon")?.checked,
        p_is_open: !!$("#whOpen")?.checked,
        p_moderate: !!$("#whModerate")?.checked,
        p_closes_at: null
      });
      if ($("#whActive")?.checked && savedId) {
        await rpc("whistle_set_active", { p_id: savedId });
      }
      if (state.whistlePhoto?.url) URL.revokeObjectURL(state.whistlePhoto.url);
      state.whistlePhoto = null;
      $("#whistleDialog").close();
      await loadWhistle();
      notice("Kampanye Whistle disimpan.", "ok");
    } catch (e) {
      if (err) err.textContent = e.message || "Gagal menyimpan kampanye.";
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = id ? "Simpan perubahan" : "Buat kampanye"; }
    }
  }

  async function activateWhistle(id) {
    try {
      await rpc("whistle_set_active", { p_id: id });
      await loadWhistle();
      notice("Kampanye Whistle diaktifkan.", "ok");
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  async function deleteWhistleCampaign(id) {
    const c = (state.whistle?.campaigns || []).find((x) => x.id === id);
    if (!confirm(`Hapus kampanye “${c?.recipient_name || "ini"}” beserta semua pesannya?`)) return;
    try {
      await rpc("whistle_delete_campaign", { p_id: id });
      if ($("#whistleDialog")?.open) $("#whistleDialog").close();
      await loadWhistle();
      notice("Kampanye Whistle dihapus.", "ok");
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  async function setWhistleStatus(id, status) {
    try {
      await rpc("whistle_set_message_status", { p_id: id, p_status: status });
      await loadWhistle();
      notice(status === "published" ? "Pesan ditayangkan." : "Pesan disembunyikan.", "ok");
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  async function deleteWhistleMessage(id) {
    if (!confirm("Hapus pesan Whistle ini permanen?")) return;
    try {
      await rpc("whistle_delete_message", { p_id: id });
      await loadWhistle();
      notice("Pesan dihapus.", "ok");
    } catch (e) { notice("Gagal: " + e.message, "danger"); }
  }

  function appBaseUrl() {
    return new URL(".", location.href).href;
  }

  function renderLinks() {
    const base = appBaseUrl();
    const links = [
      { icon: "▦", name: "App picker", desc: "Pemilihan aplikasi setelah login.", file: "index.html?apps=1", tag: "Login", tone: "" },
      { icon: "JK", name: "Jetro Knowledge Hub", desc: "Materi, quiz, sertifikat, dan profil.", file: "index.html", tag: "Login", tone: "" },
      { icon: "JH", name: "Jetro Hub", desc: "Arsip angkatan, struktur organisasi, agenda, dan games.", file: "jh.html", tag: "Login", tone: "" },
      { icon: "RN", name: "Jetro Runner", desc: "GPS run tracker, rute, event, tantangan, dan feed komunitas.", file: "runner.html", tag: "Login", tone: "" },
      { icon: "W", name: "Jetro Whistle", desc: "Inbox pesan, moderasi, dan pengaturan kampanye.", file: "whistle-app.html", tag: "Login", tone: "" },
      { icon: "AD", name: "Jetro Admin", desc: "Halaman ini — akun, role, analitik, audit, dan tautan.", file: "admin.html", tag: "Owner/Admin", tone: "" },
      { icon: "◎", name: "Jetro Admin — Whistle", desc: "Pengaturan penerima aktif, foto, kampanye, dan moderasi pesan.", file: "admin.html#whistle", tag: "Owner/Admin", tone: "" },
      { icon: "AD", name: "Jetro Admin — Tautan", desc: "Daftar seluruh tautan aplikasi dan QR code publik.", file: "admin.html#links", tag: "Owner/Admin", tone: "" },
      { icon: "◎", name: "Jetro Whistle — Dinding publik", desc: "Halaman publik tanpa login. Hanya bagikan lewat tautan; tidak muncul di UI aplikasi lain.", file: "whistle.html", tag: "Publik · tautan saja", tone: "warn" },
      { icon: "✓", name: "Verifikasi sertifikat", desc: "Halaman publik untuk memeriksa keaslian sertifikat.", file: "index.html#/verify", tag: "Publik", tone: "ok" }
    ];
    $("#tab-links").innerHTML = `
      <div class="card">
        <h2>Tautan aplikasi</h2>
        <p class="small muted" style="margin:0">Semua pintu masuk yang mungkin dipakai — termasuk aplikasi yang sudah ada. Tautan publik Jetro Whistle <b>tidak ditampilkan</b> di app picker atau aplikasi lain; bagikan hanya dari halaman admin ini.</p>
      </div>
      <div class="link-grid">
        ${links.map((l) => {
          const url = base + l.file;
          return `<article class="link-card">
            <div class="link-card-top">
              <span class="link-ico">${esc(l.icon)}</span>
              <span class="link-tag ${l.tone}">${esc(l.tag)}</span>
            </div>
            <h3>${esc(l.name)}</h3>
            <p>${esc(l.desc)}</p>
            <code class="link-url" title="${esc(url)}">${esc(url)}</code>
            <div class="link-actions">
              <a class="btn sm primary" href="${esc(url)}" target="_blank" rel="noopener">Buka ↗</a>
              <button type="button" class="btn sm ghost" data-act="copy-link" data-url="${esc(url)}">Salin tautan</button>
              ${l.file === "whistle.html" ? `<button type="button" class="btn sm ghost" data-act="qr-link" data-url="${esc(url)}" data-label="${esc(l.name)}">QR code</button>` : ""}
            </div>
          </article>`;
        }).join("")}
      </div>
      <div class="card" style="margin-top:12px">
        <h2 style="font-size:14px">Catatan keamanan</h2>
        <p class="small muted" style="margin:0">Halaman publik Jetro Whistle bersifat terbuka bagi siapa pun yang memiliki tautan. Jangan pernah membagikan tautan admin, inbox, atau akun ke peserta. Dinding publik hanya menampilkan pesan berstatus tayang dan tidak pernah menampilkan kontak pengirim.</p>
      </div>`;
  }

  async function copyLink(url) {
    try {
      await navigator.clipboard.writeText(url);
      notice("Tautan disalin: " + url, "ok");
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); notice("Tautan disalin: " + url, "ok"); }
      catch (x) { notice("Gagal menyalin. Salin manual dari kotak tautan.", "danger"); }
      ta.remove();
    }
  }

  function showLinkQr(url, label) {
    const body = $("#linkDialogBody");
    const dialog = $("#linkDialog");
    if (!body || !dialog) return;
    let svg = "";
    try {
      const bytes = new TextEncoder().encode(url).length;
      const type = bytes <= 80 ? 6 : bytes <= 120 ? 8 : bytes <= 180 ? 10 : 12;
      const qr = qrcode(type, "M");
      qr.addData(url);
      qr.make();
      svg = qr.createSvgTag(5, 2, "QR " + label, "QR " + label);
    } catch (e) {
      svg = '<p class="small muted">QR tidak dapat dibuat. Salin tautan manual.</p>';
    }
    body.innerHTML = `<button type="button" class="link-dialog-close" data-close-link aria-label="Tutup">×</button>
      <div class="eyebrow">BAGIKAN TAUTAN</div>
      <h2 id="linkDialogTitle">${esc(label)}</h2>
      <div class="link-qr">${svg}</div>
      <code class="link-url">${esc(url)}</code>
      <div class="actions" style="justify-content:center;margin-top:14px">
        <button type="button" class="btn primary" data-act="copy-link" data-url="${esc(url)}">Salin tautan</button>
        <button type="button" class="btn ghost" data-close-link>Tutup</button>
      </div>
      <p class="small muted" style="text-align:center;margin:12px 0 0">Tautan publik ini tidak memerlukan login.</p>`;
    dialog.showModal();
  }

  function renderApps() {
    $("#tab-apps").innerHTML = APPS.map((app) => {
      const f = { ...defaultFlag(app.key), ...(state.flags?.[app.key] || {}) };
      const selected = Array.isArray(f.roles) ? f.roles : [];
      const roleList = app.key === "admin_app" ? ["owner", "admin"] : ALL_ROLES;
      const ownerLocked = app.key === "admin_app" || app.key === "whistle_app";
      const all = roleList.every((r) => selected.includes(r));
      return `<div class="card" data-app-card="${app.key}" style="margin-bottom:12px">
        <h2>${esc(app.name)} ${app.locked ? '<span class="chip">selalu tersedia</span>' : ""}</h2>
        <p class="small muted">${esc(app.desc)}</p>
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-weight:700"><input type="checkbox" data-app-enabled ${f.enabled !== false ? "checked" : ""} ${app.locked ? "disabled" : ""}> Aktif di app picker</label>
        <label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-weight:700"><input type="checkbox" data-app-wip ${f.wip ? "checked" : ""}> Tandai sebagai WIP</label>
        <div style="border-top:1px solid var(--line);margin:8px 0 10px"></div>
        <label style="display:flex;align-items:center;gap:8px;font-weight:700"><input type="checkbox" data-app-all ${all ? "checked" : ""}> Semua role</label>
        <div style="display:flex;flex-wrap:wrap;gap:14px;margin:10px 0 14px">
          ${roleList.map((r) => `<label style="display:flex;align-items:center;gap:7px"><input type="checkbox" data-app-role data-role="${r}" ${selected.includes(r) || (ownerLocked && r === "owner") ? "checked" : ""} ${ownerLocked && r === "owner" ? "disabled" : ""}> ${roleLabel(r)}</label>`).join("")}
        </div>
        <div class="actions"><button class="btn primary" data-act="save-app" data-key="${app.key}">Simpan ${esc(app.name)}</button></div>
        <p class="small muted" style="margin-top:10px">Role yang dicentang adalah daftar yang boleh masuk. WIP hanya label status. Minimal satu role harus dipilih. Admin tidak bisa dimatikan. Owner selalu punya akses ke Jetro Whistle.</p>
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
    if (key === "whistle_app" && !roles.includes("owner")) roles.push("owner");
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
    const tab = e.target.closest("[data-tab]");
    if (tab) { switchTab(tab.dataset.tab); return; }
    const preset = e.target.closest("[data-points-preset]");
    if (preset) {
      const amount = $("#pointsAmount");
      if (amount) amount.value = preset.dataset.pointsPreset;
      return;
    }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const a = b.dataset.act;
    if (a === "refresh") { loadAll().then(renderAll); return; }
    if (a === "user-approve") { updateUser(b.dataset.uid, { p_status: "approved" }); return; }
    if (a === "user-reject") { updateUser(b.dataset.uid, { p_status: "rejected" }); return; }
    if (a === "user-toggle-active") { updateUser(b.dataset.uid, { p_active: b.dataset.active !== "1" }); return; }
    if (a === "user-reset") { sendReset(b.dataset.email); return; }
    if (a === "create-user") { createUser(); return; }
    if (a === "ann-refresh") { refreshAnnouncements(); return; }
    if (a === "ann-new") { openAnnEditor(null); return; }
    if (a === "ann-edit") { openAnnEditor(b.dataset.id); return; }
    if (a === "ann-delete") { deleteAnnouncement(b.dataset.id); return; }
    if (a === "ann-toggle-pin") {
      const row = (state.announcements || []).find((item) => item.id === b.dataset.id);
      if (row) updateAnnouncement(row.id, { pinned: !row.pinned });
      return;
    }
    if (a === "ann-toggle-active") {
      const row = (state.announcements || []).find((item) => item.id === b.dataset.id);
      if (row) updateAnnouncement(row.id, { active: row.active === false });
      return;
    }
    if (a === "export") { exportData(); return; }
    if (a === "copy-link") { copyLink(b.dataset.url); return; }
    if (a === "qr-link") { showLinkQr(b.dataset.url, b.dataset.label); return; }
    if (a === "close-link") { $("#linkDialog")?.close(); return; }
    if (a === "whistle-reload") { loadWhistle(); return; }
    if (a === "whistle-new") { openWhistleEditor(null); return; }
    if (a === "whistle-edit") { openWhistleEditor(b.dataset.id); return; }
    if (a === "whistle-activate") { activateWhistle(b.dataset.id); return; }
    if (a === "whistle-delete") { deleteWhistleCampaign(b.dataset.id); return; }
    if (a === "whistle-publish") { setWhistleStatus(b.dataset.id, "published"); return; }
    if (a === "whistle-hide") { setWhistleStatus(b.dataset.id, "hidden"); return; }
    if (a === "whistle-delete-msg") { deleteWhistleMessage(b.dataset.id); return; }
    if (a === "save-app") { saveApp(b.dataset.key); return; }
    if (a === "points-add") { openPointsDialog(b.dataset.uid, b.dataset.name); return; }
    if (a === "points-reset") { resetGamePoints(b.dataset.uid, b.dataset.name); return; }
    if (a === "points-reset-all") { resetAllGamePoints(); return; }
    if (a === "points-refresh") { loadGameScores(true); return; }
  });

  document.addEventListener("change", (e) => {
    if (e.target.id === "gameSelect") {
      state.gameKey = e.target.value;
      state.pointsFilter = "";
      const search = $("#pointsSearch");
      if (search) search.value = "";
      loadGameScores(true);
      return;
    }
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
  $("#testBirthdayBtn")?.addEventListener("click", () => {
    if (window.JetroBirthday?.preview) {
      window.JetroBirthday.preview();
    } else {
      $("#notice").hidden = false;
      $("#notice").textContent = "Birthday celebration script belum termuat. Muat ulang halaman.";
    }
  });

  $("#linkDialog")?.addEventListener("click", (e) => {
    if (e.target.id === "linkDialog") $("#linkDialog").close();
  });

  $("#whistleDialog")?.addEventListener("click", (e) => {
    if (e.target.id === "whistleDialog" || e.target.closest("[data-whistle-close]")) {
      $("#whistleDialog").close();
    }
  });
  $("#whistleDialog")?.addEventListener("close", () => {
    if (state.whistlePhoto?.url) URL.revokeObjectURL(state.whistlePhoto.url);
    state.whistlePhoto = null;
  });

  $("#pointsDialogClose")?.addEventListener("click", closePointsDialog);
  $("#pointsCancel")?.addEventListener("click", closePointsDialog);
  $("#annDialogClose")?.addEventListener("click", closeAnnEditor);
  $("#annCancel")?.addEventListener("click", closeAnnEditor);
  $("#annDialog")?.addEventListener("click", (e) => {
    if (e.target.id === "annDialog") closeAnnEditor();
  });
  $("#annForm")?.addEventListener("submit", saveAnnouncement);
  $("#annBody")?.addEventListener("input", updateAnnBodyCount);
  $("#pointsForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const target = state.pointsTarget;
    if (!target) return;
    const amount = Math.trunc(Number($("#pointsAmount")?.value));
    if (!Number.isSafeInteger(amount) || amount === 0) {
      notice("Jumlah poin harus bilangan bulat selain 0.", "danger");
      return;
    }
    const reason = $("#pointsReason")?.value.trim() || "";
    const button = $("#pointsSubmit");
    if (button) { button.disabled = true; button.textContent = "Menyimpan…"; }
    try {
      const result = await rpc("admin_adjust_game_points", {
        p_user_id: target.uid,
        p_game_key: state.gameKey,
        p_delta: amount,
        p_reason: reason,
      });
      closePointsDialog();
      await loadGameScores(true);
      notice(`Poin ${target.name} sekarang ${n(result.points)} (${amount > 0 ? "+" : ""}${n(amount)}).`, "ok");
    } catch (error) {
      notice("Gagal menyimpan poin: " + error.message, "danger");
    } finally {
      if (button) { button.disabled = false; button.textContent = "Simpan poin"; }
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "pointsSearch") {
      state.pointsFilter = e.target.value;
      renderPointsTable();
    }
  });

  window.addEventListener("hashchange", () => {
    if (!state.profile) return;
    const tab = tabFromHash();
    if (tab && tab !== state.tab) switchTab(tab);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !state.profile) return;
    if (state.tab === "users") refreshUsersLive();
    if (state.tab === "overview") refreshOverviewLive();
    if (state.tab === "points") loadGameScores();
    if (state.tab === "announcements") refreshAnnouncements();
    if (state.tab === "whistle" && !$("#whistleDialog")?.open) loadWhistle();
  });
  window.addEventListener("focus", () => {
    if (!state.profile) return;
    if (state.tab === "users") refreshUsersLive();
    if (state.tab === "overview") refreshOverviewLive();
    if (state.tab === "points") loadGameScores();
    if (state.tab === "announcements") refreshAnnouncements();
    if (state.tab === "whistle" && !$("#whistleDialog")?.open) loadWhistle();
  });

  document.addEventListener("DOMContentLoaded", boot);
})();
