(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const ENV_CFG = window.__JM_ENV__ || {};
  const APP_ENV = ENV_CFG.env === "production" ? "production" : (ENV_CFG.env === "local" ? "local" : "");
  const SB_URL = String(ENV_CFG.supabaseUrl || "").replace(/\/+$/, "");
  const SB_KEY = String(ENV_CFG.supabaseKey || "");
  const AUTH_KEY = "jmhub.auth";

  function isLocalHostUrl(url) {
    try {
      const u = new URL(String(url || ""), location.origin);
      return (u.protocol === "http:" || u.protocol === "https:") &&
        ["127.0.0.1", "localhost", "::1"].includes(u.hostname.toLowerCase());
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

  const roleLabel = (r) => r === "owner" ? "Owner" : r === "admin" ? "Admin" :
    r === "maintainer" ? "Maintainer" : r === "viewer" ? "Viewer" : "Akses terbatas";

  function api(path, opts = {}, token) {
    const err = envError();
    if (err) return Promise.reject(new Error(err));
    const headers = { apikey: SB_KEY, "Content-Type": "application/json", ...(opts.headers || {}) };
    if (token) headers.Authorization = "Bearer " + token;
    return fetch(SB_URL + path, { ...opts, headers });
  }

  function readAuth() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch (e) { return null; }
  }
  function saveAuth(a) {
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(a)); } catch (e) {}
  }

  function setAppLocked(locked) {
    const app = $(".tc-app");
    if (app) {
      app.inert = locked;
      if (locked) app.setAttribute("aria-hidden", "true");
      else app.removeAttribute("aria-hidden");
    }
    document.body.classList.toggle("tc-locked", locked);
    document.body.classList.toggle("tc-ready", !locked);
  }

  function showLogin(message) {
    $("#tcLoginCard").hidden = false;
    $("#tcPendingCard").hidden = true;
    const err = $("#tcError");
    if (err) err.textContent = message || "";
    setAppLocked(true);
  }

  function showPending(kind) {
    $("#tcLoginCard").hidden = true;
    $("#tcPendingCard").hidden = false;
    const title = $("#tcPendingTitle"), text = $("#tcPendingText");
    if (kind === "rejected") {
      if (title) title.textContent = "Pendaftaran ditolak";
      if (text) text.textContent = "Akun ini tidak disetujui admin. Hubungi admin bila menurutmu ini keliru.";
    } else if (kind === "disabled") {
      if (title) title.textContent = "Akun dinonaktifkan";
      if (text) text.textContent = "Akses akun ini sedang dinonaktifkan. Hubungi admin.";
    } else if (kind === "denied") {
      if (title) title.textContent = "Akses terbatas";
      if (text) text.textContent = "Time Capsule belum dibuka untuk role kamu.";
    } else {
      if (title) title.textContent = "Menunggu persetujuan";
      if (text) text.textContent = "Akunmu sudah terdaftar. Admin perlu menyetujui sebelum arsip bisa dibuka.";
    }
    setAppLocked(true);
  }

  async function refreshAuth(sess) {
    if (!sess || !sess.refresh_token) return false;
    const r = await api("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: sess.refresh_token }),
    });
    if (!r.ok) return false;
    const j = await r.json();
    sess.access_token = j.access_token;
    sess.refresh_token = j.refresh_token || sess.refresh_token;
    sess.expires_at = Date.now() + (Number(j.expires_in) || 3600) * 1000;
    saveAuth(sess);
    return true;
  }

  async function authFetch(path, opts = {}) {
    const sess = readAuth();
    if (!sess || !sess.access_token) throw new Error("Sesi berakhir. Silakan masuk lagi.");
    if (Number(sess.expires_at || 0) <= Date.now() + 30000 && !await refreshAuth(sess)) {
      throw new Error("Sesi berakhir. Silakan masuk lagi.");
    }
    let response = await api(path, opts, sess.access_token);
    if (response.status === 401) {
      if (!sess.refresh_token || !await refreshAuth(sess)) throw new Error("Sesi berakhir. Silakan masuk lagi.");
      response = await api(path, opts, sess.access_token);
    }
    return response;
  }

  async function rpc(name, payload = {}) {
    const response = await authFetch("/rest/v1/rpc/" + name, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) {}
    if (!response.ok) {
      const message = data?.message || data?.error || data?.msg || text || ("RPC " + name + " gagal (" + response.status + ")");
      throw new Error(message);
    }
    return data;
  }

  async function loadProfile(sess) {
    const r = await api(
      "/rest/v1/profiles?id=eq." + encodeURIComponent(sess.uid) +
      "&select=email,role,status,active,display_name,cohort_id,angkatan_member_id",
      {},
      sess.access_token
    );
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) ? rows[0] : null;
  }

  async function appFlags(sess) {
    try {
      const r = await api("/rest/v1/rpc/get_app_flags", { method: "POST", body: "{}" }, sess.access_token);
      if (!r.ok) return {};
      return await r.json();
    } catch (e) { return {}; }
  }

  async function unlockWithSession(sess) {
    if (!sess || !sess.access_token) return false;
    let r = await api("/auth/v1/user", {}, sess.access_token);
    if (r.status === 401 && sess.refresh_token) {
      if (!await refreshAuth(sess)) return false;
      r = await api("/auth/v1/user", {}, sess.access_token);
    }
    if (!r.ok) return false;
    const user = await r.json();
    sess.uid = user.id || sess.uid;
    sess.email = user.email || sess.email;
    const profile = await loadProfile(sess);
    if (!profile) { showPending("pending"); return false; }
    sess.role = profile.role;
    sess.status = profile.status;
    sess.active = profile.active !== false;
    sess.name = profile.display_name || "";
    saveAuth(sess);

    if (profile.status !== "approved" || profile.active === false) {
      showPending(profile.status === "rejected" ? "rejected" : (profile.active === false ? "disabled" : "pending"));
      return false;
    }

    const flags = await appFlags(sess);
    const tc = flags?.time_capsule || {
      enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"],
    };
    if (tc.enabled === false) {
      showPending("denied");
      const p = $("#tcPendingText");
      if (p) p.textContent = "Time Capsule sedang dinonaktifkan admin.";
      return false;
    }
    if (!Array.isArray(tc.roles) || !tc.roles.includes(profile.role)) {
      showPending("denied");
      return false;
    }

    setAppLocked(false);
    const name = sess.name || String(sess.email || "").split("@")[0] || "Jetro User";
    const un = $("#tcUserName"), ur = $("#tcUserRole"), av = $("#tcAvatar");
    if (un) un.textContent = name;
    if (ur) ur.textContent = roleLabel(profile.role);
    if (av) av.textContent = name.slice(0, 2).toUpperCase();

    document.dispatchEvent(new CustomEvent("tc:unlocked"));
    await window.JetroTimeCapsule?.start({
      rpc,
      authFetch,
      session: sess,
      profile,
      env: { url: SB_URL, key: SB_KEY, name: APP_ENV },
      logout,
      toast: window.JetroTimeCapsule?.toast || ((msg) => showToast(msg)),
      refreshProfile: async () => {
        const next = await loadProfile(sess);
        if (next) {
          sess.role = next.role;
          sess.status = next.status;
          sess.active = next.active !== false;
          sess.name = next.display_name || sess.name;
          saveAuth(sess);
        }
        return next;
      },
    });
    return true;
  }

  async function login(email, password) {
    const r = await api("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description || j.msg || "Email atau password salah.");
    const sess = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || "",
      expires_at: Date.now() + (Number(j.expires_in) || 3600) * 1000,
      started_at: Date.now(),
      email,
      uid: j.user?.id || "",
    };
    saveAuth(sess);
    if (!await unlockWithSession(sess) && $("#tcPendingCard").hidden) {
      throw new Error("Tidak dapat memuat profil akun.");
    }
  }

  function logout() {
    try { localStorage.removeItem(AUTH_KEY); } catch (e) {}
    location.href = "index.html?apps=1";
  }

  function showToast(message) {
    let toast = $("#tcToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "tcToast";
      toast.className = "tc-toast";
      toast.setAttribute("role", "status");
      toast.setAttribute("aria-live", "polite");
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.remove("show"), 3000);
  }
  window.JetroTimeCapsule = window.JetroTimeCapsule || {};
  window.JetroTimeCapsule.toast = showToast;
  window.JetroTimeCapsule.env = { url: SB_URL, key: SB_KEY, name: APP_ENV };

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });

  $("#tcLoginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#tcEmail")?.value.trim();
    const pass = $("#tcPass")?.value || "";
    const err = $("#tcError"), btn = $("#tcSubmit");
    if (!email || !pass) {
      if (err) err.textContent = "Isi email dan password.";
      return;
    }
    if (err) err.textContent = "";
    if (btn) { btn.disabled = true; btn.textContent = "Masuk…"; }
    try { await login(email, pass); }
    catch (x) { if (err) err.textContent = x.message || "Login gagal."; }
    finally { if (btn) { btn.disabled = false; btn.textContent = "Masuk"; } }
  });

  $("#tcLogout")?.addEventListener("click", logout);
  $("#tcLogoutTop")?.addEventListener("click", logout);

  const sidebar = $("#sidebar"), menu = $("#menuBtn");
  menu?.addEventListener("click", () => {
    const open = !sidebar.classList.contains("open");
    sidebar.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
  });

  document.addEventListener("click", (e) => {
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      e.preventDefault();
      window.JetroTimeCapsule?.showView?.(viewBtn.dataset.view);
      sidebar?.classList.remove("open");
      menu?.setAttribute("aria-expanded", "false");
      return;
    }
    if (!e.target.closest("#sidebar") && !e.target.closest("#menuBtn")) {
      sidebar?.classList.remove("open");
      menu?.setAttribute("aria-expanded", "false");
    }
  });

  async function bootAuth() {
    const badge = $("#tcEnvBadge");
    if (badge) badge.hidden = APP_ENV !== "local";
    const err = envError();
    if (err) { showLogin(err); return; }
    const sess = readAuth();
    if (sess) {
      try { if (await unlockWithSession(sess)) return; } catch (e) {}
    }
    showLogin("");
  }

  bootAuth();
})();
