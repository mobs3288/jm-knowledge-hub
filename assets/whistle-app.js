(function () {
  "use strict";

  const C = window.WhistleCore;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = C.esc;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const state = {
    sess: null,
    profile: null,
    flags: null,
    data: null,
    view: "inbox",
    q: "",
    category: "",
    status: "",
    campaign: "",
    pendingPhoto: null,
    busy: false
  };

  let toastTimer = 0;
  let noticeTimer = 0;
  let pollTimer = 0;

  function toast(message, ms = 3000) {
    const el = $("#waToast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), ms);
  }

  function notice(message, kind) {
    const el = $("#waNotice");
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || "";
    el.style.background = kind === "danger" ? "rgba(255,158,181,.08)" : "rgba(242,201,76,.08)";
    el.style.borderColor = kind === "danger" ? "rgba(255,158,181,.28)" : "rgba(242,201,76,.25)";
    clearTimeout(noticeTimer);
    if (message) noticeTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  function isAdmin() {
    return !!state.profile && ["owner", "admin"].includes(state.profile.role);
  }

  function userLabel() {
    return state.profile?.display_name || state.profile?.nickname ||
      String(state.profile?.email || "").split("@")[0] || "Akun";
  }

  /* ---------- auth ---------- */
  function setLocked(locked) {
    document.body.classList.toggle("wa-locked", locked);
    const app = $("#waApp");
    if (app) {
      app.inert = locked;
      app.setAttribute("aria-hidden", String(locked));
    }
    const gate = $("#waGate");
    if (gate) gate.hidden = !locked;
  }

  function showLogin(message) {
    $("#waLoginCard").hidden = false;
    $("#waPendingCard").hidden = true;
    const err = $("#waLoginError");
    if (err) err.textContent = message || "";
    setLocked(true);
  }

  function showPending(title, text) {
    $("#waLoginCard").hidden = true;
    $("#waPendingCard").hidden = false;
    const t = $("#waPendingTitle"), p = $("#waPendingText");
    if (t) t.textContent = title || "Menunggu persetujuan";
    if (p) p.textContent = text || "Akunmu sudah terdaftar. Admin perlu menyetujui sebelum inbox bisa dibuka.";
    setLocked(true);
  }

  async function refreshSession(sess) {
    if (!sess || !sess.refresh_token) return false;
    return C.refreshAuth(sess);
  }

  async function ensureSession(sess) {
    let r = await C.api("/auth/v1/user", {}, sess.access_token);
    if (r.status === 401 && sess.refresh_token) {
      if (!await refreshSession(sess)) return false;
      r = await C.api("/auth/v1/user", {}, sess.access_token);
    }
    return r.ok;
  }

  async function fetchProfile(sess) {
    return C.loadProfile(sess);
  }

  async function fetchFlags(sess) {
    try {
      return await C.rpc("get_app_flags", {}, sess.access_token) || {};
    } catch (e) {
      return {};
    }
  }

  async function unlockWithSession(sess) {
    if (!sess || !sess.access_token) return false;
    if (!await ensureSession(sess)) return false;
    const profile = await fetchProfile(sess);
    if (!profile) {
      showPending("Profil tidak ditemukan", "Akun ini belum memiliki profil hub. Hubungi admin.");
      return false;
    }
    sess.role = profile.role;
    sess.status = profile.status;
    sess.active = profile.active !== false;
    sess.name = profile.display_name || profile.nickname || "";
    C.saveAuth(sess);
    state.sess = sess;
    state.profile = profile;

    if (profile.status !== "approved" || profile.active === false) {
      if (profile.status === "rejected") {
        showPending("Pendaftaran ditolak", "Akun ini tidak disetujui admin. Hubungi admin bila menurutmu ini keliru.");
      } else if (profile.active === false) {
        showPending("Akun dinonaktifkan", "Akses akun ini sedang dinonaktifkan. Hubungi admin.");
      } else {
        showPending("Menunggu persetujuan", "Akunmu sudah terdaftar. Admin perlu menyetujui sebelum inbox bisa dibuka.");
      }
      return false;
    }

    const flags = await fetchFlags(sess);
    const flag = { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"], ...(flags.whistle_app || {}) };
    if (flag.enabled === false) {
      showPending("Jetro Whistle dinonaktifkan", "Admin sedang menonaktifkan aplikasi Jetro Whistle. Coba lagi nanti.");
      return false;
    }
    if (profile.role !== "owner" && (!Array.isArray(flag.roles) || !flag.roles.includes(profile.role))) {
      showPending("Belum dibuka untuk role kamu", `${flag.wip ? "Whistle masih WIP. " : ""}Akses dibuka untuk: ${(flag.roles || []).map(C.roleLabel).join(", ") || "belum ada role"}.`);
      return false;
    }

    state.flags = flags;
    setLocked(false);
    const name = userLabel();
    const initials = C.initials(name);
    const setText = (sel, value) => { const el = $(sel); if (el) el.textContent = value; };
    setText("#waUserName", name);
    setText("#waUserRole", C.roleLabel(profile.role));
    setText("#waAvatar", initials);
    const adminLink = $("#waAdminLink");
    if (adminLink) adminLink.hidden = !isAdmin();
    document.title = "Jetro Whistle — Inbox";
    await loadInbox(false);
    switchView("inbox");
    loadAnnouncements(true);
    clearInterval(annTimer);
    annTimer = setInterval(() => {
      if (!document.hidden && state.profile) loadAnnouncements(true);
    }, 30000);
    return true;
  }

  async function login(email, password) {
    const r = await C.api("/auth/v1/token?grant_type=password", {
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
      email,
      uid: j.user?.id || ""
    };
    C.saveAuth(sess);
    const ok = await unlockWithSession(sess);
    if (!ok && $("#waPendingCard").hidden) throw new Error("Tidak dapat memuat profil akun.");
    return ok;
  }

  function logout() {
    C.clearAuth();
    location.href = "index.html?apps=1";
  }

  /* ---------- announcements ---------- */
  const AnnCore = window.JetroAnnouncements || null;
  let annClient = null;
  let annUid = "";
  let annFilter = "inbox";
  let annLoading = false;
  let annTimer = 0;

  function annSdk() {
    if (!AnnCore || !state.profile) return null;
    const sess = C.readAuth();
    if (!sess || !sess.uid) return null;
    if (!annClient || annUid !== sess.uid) {
      annUid = sess.uid;
      annClient = AnnCore.createClient({
        userId: sess.uid,
        api: (path, opts = {}) => C.memberFetch(path, opts),
      });
    }
    return annClient;
  }

  function annSnapshot() {
    if (!AnnCore) return { all: [], inbox: [], history: [], unread: 0, counts: { inbox: 0, history: 0, unread: 0, pinned: 0 } };
    const sdk = annSdk();
    return sdk ? sdk.snapshot() : AnnCore.snapshot([], [], Date.now());
  }

  function updateAnnDot() {
    const dot = $("#waAnnDot");
    if (!dot) return;
    const count = state.profile ? annSnapshot().unread : 0;
    dot.textContent = count > 99 ? "99+" : String(count);
    dot.hidden = count === 0;
  }

  function annLevelChip(level) {
    const l = AnnCore ? AnnCore.levelOf({ level }) : "info";
    const labels = { info: "Informasi", important: "Penting", urgent: "Mendesak" };
    const cls = l === "urgent" ? "danger" : l === "important" ? "warn" : "info";
    return `<span class="wa-ann-chip ${cls}">${labels[l]}</span>`;
  }

  function annCard(row, history) {
    const unread = !row.read;
    const level = row.level === "urgent" ? "is-urgent" : row.level === "important" ? "is-important" : "";
    const stamp = row.created_at ? new Date(row.created_at).toLocaleString("id-ID", {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    }) : "";
    return `<article class="wa-ann-card ${level} ${unread ? "is-unread" : ""}">
      <div class="wa-ann-card-top">
        <div class="wa-ann-badges">
          ${annLevelChip(row.level)}
          ${row.pinned ? '<span class="wa-ann-chip ok">Disematkan</span>' : ""}
          ${unread ? '<span class="wa-ann-unread" title="Belum dibaca"></span>' : ""}
          ${history && row.expired ? '<span class="wa-ann-chip">Kedaluwarsa</span>' : ""}
          ${history && row.dismissed ? '<span class="wa-ann-chip">Dihapus dari kotak masuk</span>' : ""}
        </div>
        <span class="wa-ann-meta">${esc(row.author_name || "")}${row.author_name && stamp ? " · " : ""}${esc(stamp)}</span>
      </div>
      <h3 class="wa-ann-title">${esc(row.title)}</h3>
      <p class="wa-ann-body">${esc(row.body)}</p>
      <div class="wa-ann-card-foot">
        <span class="wa-ann-meta">${row.expires_at ? "Berlaku hingga " + esc(new Date(row.expires_at).toLocaleString("id-ID")) : ""}</span>
        <div class="wa-ann-card-actions">
          <button type="button" class="wa-btn ghost sm" data-wa-ann-act="${row.read ? "unread" : "read"}" data-id="${esc(row.id)}">${row.read ? "Tandai belum dibaca" : "Tandai dibaca"}</button>
          ${row.dismissed
            ? `<button type="button" class="wa-btn ghost sm" data-wa-ann-act="restore" data-id="${esc(row.id)}">Pulihkan</button>`
            : (history && row.expired ? "" : `<button type="button" class="wa-btn danger sm" data-wa-ann-act="dismiss" data-id="${esc(row.id)}">Hapus</button>`)}
        </div>
      </div>
    </article>`;
  }

  function annRenderPanel() {
    const list = $("#waAnnList");
    if (!list) return;
    const snap = annSnapshot();
    const items = annFilter === "history" ? snap.history : snap.inbox;
    const empty = annFilter === "history"
      ? '<div class="wa-ann-empty"><b>Belum ada riwayat</b>Pengumuman yang pernah diterbitkan akan muncul di sini.</div>'
      : '<div class="wa-ann-empty"><b>Kotak masuk bersih</b>Semua pengumuman sudah dibaca atau dihapus. Riwayat tetap tersimpan.</div>';
    list.innerHTML = annLoading && !items.length
      ? '<div class="wa-ann-empty">Memuat pengumuman…</div>'
      : (items.length ? items.map((row) => annCard(row, annFilter === "history")).join("") : empty)
        + (annFilter === "history" && items.length ? '<p class="wa-ann-note">Riwayat menyimpan semua pengumuman yang pernah diterbitkan, termasuk yang kedaluwarsa atau dihapus dari kotak masuk.</p>' : "");
    const inboxCount = $("#waAnnInboxCount"), historyCount = $("#waAnnHistoryCount");
    if (inboxCount) inboxCount.textContent = String(snap.counts.inbox);
    if (historyCount) historyCount.textContent = String(snap.counts.history);
    $$("[data-wa-ann-filter]").forEach((btn) => {
      const active = btn.dataset.waAnnFilter === annFilter;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    const readAll = $("#waAnnReadAll"), dismissAll = $("#waAnnDismissAll");
    if (readAll) readAll.disabled = snap.unread === 0;
    if (dismissAll) dismissAll.disabled = snap.inbox.length === 0;
    updateAnnDot();
  }

  async function loadAnnouncements(silent = true) {
    if (annLoading || !state.profile) return;
    const sdk = annSdk();
    if (!sdk) return;
    annLoading = true;
    try {
      await sdk.load();
      annRenderPanel();
      if (!silent) toast("Pengumuman diperbarui.");
    } catch (error) {
      if (!silent) toast(error.message || "Gagal memuat pengumuman.");
    } finally {
      annLoading = false;
    }
  }

  function annRun(work) {
    const sdk = annSdk();
    if (!sdk) return;
    work(sdk).then(() => annRenderPanel())
      .catch((error) => toast(error.message || "Gagal memperbarui pengumuman."));
  }

  function openAnnDialog() {
    const dialog = $("#waAnnDialog");
    if (!dialog) return;
    annRenderPanel();
    if (typeof dialog.showModal === "function") { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute("open", "");
    document.body.classList.add("wa-dialog-open");
    if (!annClient) loadAnnouncements(true);
  }

  function closeAnnDialog() {
    const dialog = $("#waAnnDialog");
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    document.body.classList.remove("wa-dialog-open");
  }

  /* ---------- data ---------- */
  async function loadInbox(silent) {
    if (!state.sess) return;
    if (state.busy) return;
    state.busy = true;
    try {
      const data = await C.memberRpc("get_whistle_inbox");
      state.data = data;
      if (state.campaign && !(data.campaigns || []).some((c) => c.id === state.campaign)) {
        state.campaign = "";
      }
      renderAll();
      if (!silent) notice("");
    } catch (e) {
      if (e.status === 401) {
        C.clearAuth();
        showLogin("Sesi berakhir. Silakan masuk lagi.");
        return;
      }
      if (!silent) {
        notice("Gagal memuat inbox: " + (e.message || "Coba lagi."), "danger");
      }
      console.warn("Whistle inbox:", e);
    } finally {
      state.busy = false;
    }
  }

  function allMessages() {
    return Array.isArray(state.data?.messages) ? state.data.messages : [];
  }

  function allCampaigns() {
    return Array.isArray(state.data?.campaigns) ? state.data.campaigns : [];
  }

  function activeCampaign() {
    return state.data?.active || allCampaigns().find((c) => c.active) || null;
  }

  function campaignById(id) {
    return allCampaigns().find((c) => c.id === id) || null;
  }

  function filteredMessages() {
    const q = state.q.trim().toLowerCase();
    return allMessages().filter((m) => {
      if (state.category && m.category !== state.category) return false;
      if (state.status && m.status !== state.status) return false;
      if (state.campaign && m.campaign_id !== state.campaign) return false;
      if (!q) return true;
      return String(m.body || "").toLowerCase().includes(q) ||
        String(m.submitter_name || "").toLowerCase().includes(q) ||
        String(m.campaign_title || "").toLowerCase().includes(q) ||
        String(m.category || "").toLowerCase().includes(q);
    });
  }

  function setPhoto(img, mono, path, name) {
    if (!img || !mono) return;
    mono.textContent = "";
    mono.hidden = false;
    img.classList.remove("is-missing");
    if (!path) {
      img.removeAttribute("src");
      img.classList.add("is-missing");
      return;
    }
    img.onerror = () => { img.classList.add("is-missing"); mono.hidden = false; };
    img.onload = () => { img.classList.remove("is-missing"); mono.hidden = true; };
    img.src = C.objectUrl(path);
  }

  /* ---------- views ---------- */
  function switchView(view) {
    if (!["inbox", "campaigns", "guide"].includes(view)) view = "inbox";
    state.view = view;
    $$(".wa-nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    $$(".wa-view").forEach((p) => { p.hidden = p.id !== "view-" + view; });
    const titles = {
      inbox: { eyebrow: "INBOX", title: "Pesan masuk" },
      campaigns: { eyebrow: "KAMPANYE", title: "Penerima & kampanye" },
      guide: { eyebrow: "PANDUAN", title: "Cara pakai Jetro Whistle" }
    };
    const t = titles[view];
    const eyebrow = $("#waViewEyebrow"), title = $("#waViewTitle");
    if (eyebrow) eyebrow.textContent = t.eyebrow;
    if (title) title.textContent = t.title;
    if (view === "inbox") renderInbox();
    if (view === "campaigns") renderCampaigns();
    if (view === "guide") renderGuide();
    $("#waApp")?.classList.remove("wa-menu-open");
    $("#waMenu")?.setAttribute("aria-expanded", "false");
    startPolling(view === "inbox");
  }

  function renderAll() {
    renderInbox();
    renderCampaigns();
    renderGuide();
    updateActiveMini();
    const nav = $("#navInboxCount");
    if (nav) nav.textContent = String(state.data?.stats?.pending || allMessages().length || 0);
  }

  function updateActiveMini() {
    const c = activeCampaign();
    const name = $("#waActiveName"), event = $("#waActiveEvent");
    if (name) name.textContent = c?.recipient_name || "Belum ada kampanye";
    if (event) event.textContent = c?.event_name || "Buat kampanye baru dari tab Kampanye.";
  }

  function kpi(label, value, sub, accent) {
    return `<div class="wa-kpi${accent ? " accent" : ""}">
      <div class="wa-kpi-label">${esc(label)}</div>
      <div class="wa-kpi-val">${esc(value)}</div>
      <div class="wa-kpi-sub">${esc(sub || "")}</div>
    </div>`;
  }

  function renderInbox() {
    const view = $("#view-inbox");
    if (!view) return;
    const messages = allMessages();
    const stats = state.data?.stats || { total: 0, pending: 0, last24h: 0 };
    const anonymous = messages.filter((m) => m.anonymous).length;
    const active = activeCampaign();
    const campaigns = allCampaigns();
    const campaignOptions = campaigns.map((c) =>
      `<option value="${esc(c.id)}" ${state.campaign === c.id ? "selected" : ""}>${esc(c.recipient_name)}${c.active ? " · aktif" : ""}</option>`
    ).join("");

    view.innerHTML = `
      <div class="wa-kpis">
        ${kpi("Total pesan", C.relNumber(stats.total), "tersimpan di inbox", false)}
        ${kpi("Menunggu tinjauan", C.relNumber(stats.pending), "perlu dipublikasikan", stats.pending > 0)}
        ${kpi("24 jam terakhir", C.relNumber(stats.last24h), "pesan baru", false)}
        ${kpi("Anonim", C.relNumber(anonymous), "dari pesan yang dimuat", false)}
      </div>

      ${active ? `<div class="wa-active-strip">
        <div class="wa-active-photo">
          <img id="waActivePhoto" alt="">
          <div class="wa-monogram" id="waActiveMono"></div>
        </div>
        <div class="wa-active-copy">
          <div class="wa-eyebrow">KAMPANYE AKTIF</div>
          <h2>${esc(active.recipient_name)}</h2>
          <p>${esc(active.event_name || active.organization || "—")}</p>
        </div>
        <div class="wa-active-actions">
          <span class="wa-status ${active.is_open ? "published" : "hidden"}">${active.is_open ? "Menerima pesan" : "Ditutup"}</span>
          ${isAdmin() ? `<button class="wa-btn ghost sm" type="button" data-act="edit-campaign" data-id="${esc(active.id)}">Kelola</button>` : ""}
          <button class="wa-btn ghost sm" type="button" data-act="show-wall-messages">Lihat pesan</button>
        </div>
      </div>` : `<div class="wa-empty" style="padding:34px 20px">
        <div class="wa-empty-mark" aria-hidden="true">◎</div>
        <h3>Belum ada kampanye aktif.</h3>
        <p>${isAdmin() ? "Buat kampanye pertama supaya dinding publik punya penerima." : "Admin belum mengaktifkan kampanye. Cek lagi nanti."}</p>
        ${isAdmin() ? '<button class="wa-btn gold" type="button" data-act="new-campaign">Buat kampanye</button>' : ""}
      </div>`}

      <div class="wa-toolbar">
        <label class="wa-search" for="waSearch">
          <span aria-hidden="true">⌕</span>
          <input id="waSearch" type="search" placeholder="Cari pesan, nama, kampanye…" value="${esc(state.q)}" autocomplete="off">
        </label>
        <select class="wa-select" id="waFilterCategory" aria-label="Filter jenis pesan">
          <option value="">Semua jenis</option>
          ${["Apresiasi", "Saran", "Pertanyaan", "Ide", "Keluhan", "Lainnya"].map((c) =>
            `<option value="${c}" ${state.category === c ? "selected" : ""}>${c}</option>`).join("")}
        </select>
        <select class="wa-select" id="waFilterStatus" aria-label="Filter status">
          <option value="">Semua status</option>
          <option value="published" ${state.status === "published" ? "selected" : ""}>Tayang</option>
          <option value="pending" ${state.status === "pending" ? "selected" : ""}>Menunggu</option>
          <option value="hidden" ${state.status === "hidden" ? "selected" : ""}>Disembunyikan</option>
        </select>
        ${campaigns.length ? `<select class="wa-select" id="waFilterCampaign" aria-label="Filter kampanye">
          <option value="">Semua kampanye</option>
          ${campaignOptions}
        </select>` : ""}
        <div class="wa-toolbar-right">
          ${isAdmin() ? '<button class="wa-btn ghost sm" type="button" data-act="export-csv">CSV</button><button class="wa-btn ghost sm" type="button" data-act="export-json">JSON</button>' : ""}
        </div>
      </div>

      <div class="wa-msg-grid" id="waMsgGrid"></div>
      <div id="waMsgEmpty" hidden></div>
    `;

    const activeImg = $("#waActivePhoto");
    if (activeImg && active) setPhoto(activeImg, $("#waActiveMono"), active.photo_path, active.recipient_name);

    $("#waSearch")?.addEventListener("input", (e) => {
      state.q = e.target.value || "";
      renderMessageGrid();
    });
    $("#waFilterCategory")?.addEventListener("change", (e) => {
      state.category = e.target.value || "";
      renderMessageGrid();
    });
    $("#waFilterStatus")?.addEventListener("change", (e) => {
      state.status = e.target.value || "";
      renderMessageGrid();
    });
    $("#waFilterCampaign")?.addEventListener("change", (e) => {
      state.campaign = e.target.value || "";
      renderMessageGrid();
    });

    renderMessageGrid();
  }

  function messageCard(m) {
    const anonymous = m.anonymous !== false || !m.submitter_name;
    const name = anonymous ? "Anonim" : m.submitter_name;
    const avatar = anonymous ? "◎" : esc(C.initials(m.submitter_name));
    return `<button class="wa-msg-card${m.status === "pending" ? " wa-pending" : ""}" type="button" data-cat="${esc(m.category)}" data-message-id="${esc(m.id)}">
      <div class="wa-msg-head">
        <span class="wa-cat"><i aria-hidden="true"></i>${esc(m.category)}</span>
        <span class="wa-status ${esc(m.status)}">${m.status === "published" ? "Tayang" : m.status === "pending" ? "Menunggu" : "Disembunyikan"}</span>
      </div>
      <p class="wa-msg-body">${esc(m.body)}</p>
      <div class="wa-msg-foot">
        <span class="wa-msg-author"><span aria-hidden="true">${avatar}</span><b>${esc(name)}</b></span>
        <span class="wa-msg-campaign">${esc(C.timeAgo(m.created_at))}</span>
      </div>
    </button>`;
  }

  function renderMessageGrid() {
    const grid = $("#waMsgGrid");
    const empty = $("#waMsgEmpty");
    if (!grid) return;
    const rows = filteredMessages();
    const shown = rows.slice(0, 120);
    grid.innerHTML = shown.map(messageCard).join("");
    if (empty) {
      empty.hidden = rows.length !== 0;
      empty.innerHTML = rows.length ? "" : `<div class="wa-empty">
        <div class="wa-empty-mark" aria-hidden="true">◎</div>
        <h3>${allMessages().length ? "Tidak ada pesan yang cocok." : "Inbox masih tenang."}</h3>
        <p>${allMessages().length ? "Coba ubah filter atau kata kunci pencarian." : "Pesan dari dinding publik akan muncul otomatis di sini."}</p>
      </div>`;
    }
    const oldHint = $("#waMsgMore");
    if (oldHint) oldHint.remove();
    if (rows.length > shown.length) {
      const foot = document.createElement("p");
      foot.id = "waMsgMore";
      foot.className = "wa-hint";
      foot.style.textAlign = "center";
      foot.style.marginTop = "12px";
      foot.textContent = `${rows.length - shown.length} pesan lainnya tidak ditampilkan. Persempit filter untuk melihatnya.`;
      grid.insertAdjacentElement("afterend", foot);
    }
  }

  /* ---------- campaigns ---------- */
  function renderCampaigns() {
    const view = $("#view-campaigns");
    if (!view) return;
    const campaigns = allCampaigns();
    view.innerHTML = `
      <div class="wa-section-head">
        <div>
          <div class="wa-eyebrow">PENERIMA</div>
          <h2>Daftar kampanye</h2>
          <p>Satu kampanye dapat aktif pada satu waktu. Kampanye aktif yang tampil di halaman publik dan menerima pesan baru.</p>
        </div>
        ${isAdmin() ? '<button class="wa-btn gold" type="button" data-act="new-campaign">+ Kampanye baru</button>' : ""}
      </div>
      ${campaigns.length ? `<div class="wa-camp-grid">${campaigns.map(campaignCard).join("")}</div>` : `<div class="wa-empty">
        <div class="wa-empty-mark" aria-hidden="true">◎</div>
        <h3>Belum ada kampanye.</h3>
        <p>${isAdmin() ? "Buat kampanye pertama untuk menampilkan penerima di dinding publik." : "Admin belum membuat kampanye."}</p>
        ${isAdmin() ? '<button class="wa-btn gold" type="button" data-act="new-campaign">Buat kampanye</button>' : ""}
      </div>`}
    `;
    allCampaigns().forEach((c) => {
      const img = $(`[data-camp-photo="${c.id}"]`);
      const mono = $(`[data-camp-mono="${c.id}"]`);
      if (img) setPhoto(img, mono, c.photo_path, c.recipient_name);
    });
  }

  function campaignCard(c) {
    const count = Number(c.message_count || 0);
    const pending = Number(c.pending_count || 0);
    return `<article class="wa-camp${c.active ? " active" : ""}">
      <div class="wa-camp-photo">
        <img data-camp-photo="${esc(c.id)}" alt="">
        <div class="wa-monogram" data-camp-mono="${esc(c.id)}"></div>
        ${c.active ? '<span class="wa-camp-badge">AKTIF</span>' : ""}
      </div>
      <div class="wa-camp-body">
        <h3>${esc(c.recipient_name)}</h3>
        <p class="wa-camp-role">${esc(c.recipient_title || "Penerima pesan")}</p>
        <p class="wa-camp-event">${esc(c.event_name || c.title)}</p>
        <p class="wa-camp-org">${esc(c.organization || "")}</p>
        <div class="wa-camp-meta">
          <span><b>${C.relNumber(count)}</b> pesan</span>
          ${pending ? `<span><b>${C.relNumber(pending)}</b> menunggu</span>` : ""}
          <span>${c.public_wall ? "dinding publik" : "inbox privat"}</span>
        </div>
        <div class="wa-camp-actions">
          ${isAdmin() ? `
            ${c.active ? "" : `<button class="wa-btn ghost sm" type="button" data-act="activate-campaign" data-id="${esc(c.id)}">Aktifkan</button>`}
            <button class="wa-btn ghost sm" type="button" data-act="edit-campaign" data-id="${esc(c.id)}">Edit</button>
            <button class="wa-btn ghost sm" type="button" data-act="campaign-messages" data-id="${esc(c.id)}">Pesan</button>
            <button class="wa-btn danger sm" type="button" data-act="delete-campaign" data-id="${esc(c.id)}">Hapus</button>
          ` : `<button class="wa-btn ghost sm" type="button" data-act="campaign-messages" data-id="${esc(c.id)}">Lihat pesan</button>`}
        </div>
      </div>
    </article>`;
  }

  /* ---------- guide ---------- */
  function renderGuide() {
    const view = $("#view-guide");
    if (!view) return;
    view.innerHTML = `
      <div class="wa-section-head">
        <div>
          <div class="wa-eyebrow">PANDUAN</div>
          <h2>Alur kerja Jetro Whistle</h2>
          <p>Halaman publik hanya bisa dibuka lewat tautan yang dibagikan admin. Tautan semua aplikasi ada di Admin → Tautan.</p>
        </div>
      </div>
      <div class="wa-guide-grid">
        <article class="wa-guide-card">
          <div class="wa-guide-num">01</div>
          <h3>Atur penerima</h3>
          <p>Buka tab Kampanye, isi nama penerima, jabatan, acara, dan deskripsi. Unggah foto ke Supabase Storage lewat tombol foto — foto tidak disimpan di Git.</p>
        </article>
        <article class="wa-guide-card">
          <div class="wa-guide-num">02</div>
          <h3>Aktifkan satu kampanye</h3>
          <p>Hanya satu kampanye yang bisa aktif. Kampanye aktif tampil di dinding publik dan menerima pesan baru dari tautan publik.</p>
        </article>
        <article class="wa-guide-card">
          <div class="wa-guide-num">03</div>
          <h3>Baca & moderasi</h3>
          <p>Semua pesan masuk ke Inbox. Admin dapat menayangkan, menyembunyikan, atau menghapus pesan. Nama pengirim anonim tidak pernah ditampilkan.</p>
        </article>
      </div>
      <div class="wa-guide-note">
        <b>Privasi:</b> kontak pengirim hanya terlihat oleh owner/admin. Dinding publik tidak pernah menerima kontak atau alamat IP. Jika moderasi diaktifkan pada kampanye, pesan baru berstatus menunggu dan baru tampil setelah admin menayangkannya.
      </div>
      ${isAdmin() ? `<div class="wa-guide-note" style="border-color:rgba(154,168,255,.22);background:rgba(154,168,255,.05)">
        <b>Tautan publik:</b> buka <b>Admin → Tautan</b> untuk melihat dan menyalin semua tautan aplikasi, termasuk tautan publik Whistle, atau menampilkan QR code untuk dibagikan saat pelatihan.
      </div>` : ""}
    `;
  }

  /* ---------- message detail ---------- */
  function openModal(html) {
    const dlg = $("#waModal");
    const body = $("#waModalBody");
    if (!dlg || !body) return;
    body.innerHTML = html;
    if (!dlg.open) dlg.showModal();
    document.body.classList.add("wa-dialog-open");
  }

  function closeModal() {
    const dlg = $("#waModal");
    if (dlg?.open) dlg.close();
    document.body.classList.remove("wa-dialog-open");
  }

  function openMessage(id) {
    const m = allMessages().find((x) => x.id === id);
    if (!m) return;
    const anonymous = m.anonymous !== false || !m.submitter_name;
    const name = anonymous ? "Anonim" : m.submitter_name;
    const campaign = campaignById(m.campaign_id);
    const admin = isAdmin();
    openModal(`
      <button class="wa-modal-x" type="button" data-close-modal aria-label="Tutup">×</button>
      <div class="wa-modal-head">
        <div class="wa-eyebrow">PESAN · ${esc(m.category.toUpperCase())}</div>
        <h2 id="waModalTitle">${esc(anonymous ? "Pesan anonim" : "Pesan dari " + name)}</h2>
        <div class="wa-modal-meta">
          <span>${esc(C.fmtDate(m.created_at))}</span>
          <span>${esc(m.status === "published" ? "Tayang" : m.status === "pending" ? "Menunggu" : "Disembunyikan")}</span>
          <span>${esc(campaign?.recipient_name || m.campaign_title || "Kampanye")}</span>
        </div>
      </div>
      <div class="wa-modal-quote">${esc(m.body)}</div>
      <div class="wa-modal-info">
        <div class="wa-info-cell"><span>Pengirim</span><b>${esc(name)}</b></div>
        <div class="wa-info-cell"><span>Jenis</span><b>${esc(m.category)}</b></div>
        <div class="wa-info-cell"><span>Kampanye</span><b>${esc(m.campaign_title || campaign?.title || "—")}</b></div>
        <div class="wa-info-cell"><span>Kontak</span><b>${admin ? esc(m.contact || "Tidak diisi") : "Hanya admin"}</b></div>
      </div>
      <div class="wa-modal-actions">
        <button class="wa-btn ghost" type="button" data-close-modal>Tutup</button>
        ${admin ? `
          ${m.status === "published"
            ? `<button class="wa-btn ghost" type="button" data-act="message-hide" data-id="${esc(m.id)}">Sembunyikan</button>`
            : `<button class="wa-btn gold" type="button" data-act="message-publish" data-id="${esc(m.id)}">Tayangkan</button>`}
          <button class="wa-btn danger" type="button" data-act="message-delete" data-id="${esc(m.id)}">Hapus pesan</button>
        ` : ""}
      </div>
    `);
  }

  /* ---------- campaign editor ---------- */
  function openCampaignEditor(id) {
    if (!isAdmin()) return;
    const c = id ? campaignById(id) : null;
    state.pendingPhoto = null;
    openModal(`
      <button class="wa-modal-x" type="button" data-close-modal aria-label="Tutup">×</button>
      <div class="wa-modal-head">
        <div class="wa-eyebrow">${c ? "EDIT KAMPANYE" : "KAMPANYE BARU"}</div>
        <h2 id="waModalTitle">${c ? "Perbarui penerima" : "Penerima baru"}</h2>
      </div>
      <form class="wa-form" id="waCampaignForm">
        <div class="wa-photo-picker">
          <div class="wa-photo-preview">
            <img id="waCampaignPhoto" alt="">
            <div class="wa-monogram" id="waCampaignMono"></div>
          </div>
          <div class="wa-photo-copy">
            <b>Foto penerima</b>
            <small>PNG, JPG, WebP, atau AVIF. Maksimal 5 MB. Diunggah ke Supabase Storage bucket <span class="wa-mono">jetro-whistle</span>.</small>
            <button class="wa-btn ghost sm" type="button" id="waPhotoBtn">Pilih foto</button>
            <button class="wa-btn ghost sm" type="button" id="waPhotoClear" ${c?.photo_path ? "" : "hidden"}>Hapus foto</button>
            <input class="wa-file" id="waCampaignFile" type="file" accept="image/png,image/jpeg,image/webp,image/avif">
          </div>
        </div>
        <div class="wa-form-grid">
          <div class="wa-field"><label class="wa-label" for="wcTitle">Judul kampanye</label><input id="wcTitle" type="text" maxlength="140" required value="${esc(c?.title || "Pesan untuk ")}" placeholder="Pesan untuk Jemmy Darusman"></div>
          <div class="wa-field"><label class="wa-label" for="wcRecipient">Nama penerima</label><input id="wcRecipient" type="text" maxlength="120" required value="${esc(c?.recipient_name || "")}" placeholder="Jemmy Darusman"></div>
          <div class="wa-field"><label class="wa-label" for="wcRole">Jabatan / peran</label><input id="wcRole" type="text" maxlength="140" value="${esc(c?.recipient_title || "")}" placeholder="Trainer & Fasilitator"></div>
          <div class="wa-field"><label class="wa-label" for="wcOrg">Organisasi</label><input id="wcOrg" type="text" maxlength="160" value="${esc(c?.organization || "")}" placeholder="PT Jasamarga (Persero) Tbk"></div>
          <div class="wa-field full"><label class="wa-label" for="wcEvent">Nama acara / pelatihan</label><input id="wcEvent" type="text" maxlength="220" value="${esc(c?.event_name || "")}" placeholder="Persuasive Communicative Training for Jet Roadster 2026 Batch 2"></div>
          <div class="wa-field full"><label class="wa-label" for="wcDesc">Deskripsi untuk dinding</label><textarea id="wcDesc" maxlength="1200" rows="3" placeholder="Ruang aman untuk menyampaikan apresiasi, pertanyaan, ide, dan masukan…">${esc(c?.description || "")}</textarea></div>
          <div class="wa-field full" style="justify-content:flex-end">
            <label class="wa-check"><input type="checkbox" id="wcPublic" ${c?.public_wall !== false ? "checked" : ""}> Tampilkan pesan di dinding publik</label>
            <label class="wa-check"><input type="checkbox" id="wcAnon" ${c?.allow_anonymous !== false ? "checked" : ""}> Izinkan pengirim anonim</label>
            <label class="wa-check"><input type="checkbox" id="wcModerate" ${c?.moderate ? "checked" : ""}> Moderasi sebelum tayang</label>
            <label class="wa-check"><input type="checkbox" id="wcOpen" ${c?.is_open !== false ? "checked" : ""}> Buka pengiriman pesan</label>
            <label class="wa-check"><input type="checkbox" id="wcActive" ${c?.active ? "checked disabled" : ""}> ${c?.active ? "Kampanye ini aktif" : "Jadikan kampanye aktif"}</label>
          </div>
        </div>
        <div class="wa-form-error" id="waCampaignError" role="alert"></div>
        <div class="wa-form-foot">
          ${c ? `<button class="wa-btn danger" type="button" id="waCampaignDelete">Hapus kampanye</button>` : ""}
          <button class="wa-btn ghost" type="button" data-close-modal>Batal</button>
          <button class="wa-btn gold" type="submit" id="waCampaignSave">${c ? "Simpan perubahan" : "Buat kampanye"}</button>
        </div>
      </form>
    `);

    const img = $("#waCampaignPhoto"), mono = $("#waCampaignMono");
    setPhoto(img, mono, c?.photo_path, c?.recipient_name || "Whistle");
    if (c?.photo_path) img.dataset.remotePath = c.photo_path;

    $("#waPhotoBtn")?.addEventListener("click", () => $("#waCampaignFile")?.click());
    $("#waPhotoClear")?.addEventListener("click", () => {
      state.pendingPhoto = { file: null, url: null, remove: true };
      if (img) { img.removeAttribute("src"); img.classList.add("is-missing"); }
      $("#waPhotoClear").hidden = true;
    });
    $("#waCampaignFile")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const ok = ["image/png", "image/jpeg", "image/webp", "image/avif"].includes(file.type);
      if (!ok) { $("#waCampaignError").textContent = "Format foto harus PNG, JPG, WebP, atau AVIF."; return; }
      if (file.size > 5 * 1024 * 1024) { $("#waCampaignError").textContent = "Ukuran foto maksimal 5 MB."; return; }
      if (state.pendingPhoto?.url) URL.revokeObjectURL(state.pendingPhoto.url);
      const url = URL.createObjectURL(file);
      state.pendingPhoto = { file, url, remove: false };
      img.src = url;
      img.classList.remove("is-missing");
      $("#waPhotoClear").hidden = false;
      $("#waCampaignError").textContent = "";
    });
    $("#waCampaignForm")?.addEventListener("submit", (e) => { e.preventDefault(); saveCampaign(c?.id || null); });
    $("#waCampaignDelete")?.addEventListener("click", () => { if (c) deleteCampaign(c.id); });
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

  async function saveCampaign(id) {
    if (!isAdmin()) return;
    const err = $("#waCampaignError");
    const btn = $("#waCampaignSave");
    const title = ($("#wcTitle")?.value || "").trim();
    const recipient = ($("#wcRecipient")?.value || "").trim();
    if (err) err.textContent = "";
    if (!title) { if (err) err.textContent = "Judul kampanye wajib diisi."; return; }
    if (!recipient) { if (err) err.textContent = "Nama penerima wajib diisi."; return; }

    if (btn) { btn.disabled = true; btn.textContent = "Menyimpan…"; }
    try {
      let photoPath = $("#waCampaignPhoto")?.dataset.remotePath || null;
      if (state.pendingPhoto?.remove) {
        photoPath = null;
      } else if (state.pendingPhoto?.file) {
        const file = await trimTransparentImage(state.pendingPhoto.file);
        const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : file.type === "image/avif" ? "avif" : "jpg";
        const path = `campaigns/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        photoPath = await C.uploadObject(C.BUCKET, path, file, state.sess.access_token);
      }

      const payload = {
        p_id: id,
        p_title: title,
        p_recipient_name: recipient,
        p_recipient_title: ($("#wcRole")?.value || "").trim() || null,
        p_event_name: ($("#wcEvent")?.value || "").trim() || null,
        p_organization: ($("#wcOrg")?.value || "").trim() || null,
        p_description: ($("#wcDesc")?.value || "").trim() || null,
        p_photo_path: photoPath,
        p_public_wall: !!$("#wcPublic")?.checked,
        p_allow_anonymous: !!$("#wcAnon")?.checked,
        p_is_open: !!$("#wcOpen")?.checked,
        p_moderate: !!$("#wcModerate")?.checked,
        p_closes_at: null
      };
      const savedId = await C.memberRpc("whistle_save_campaign", payload);
      if ($("#wcActive")?.checked && savedId) {
        await C.memberRpc("whistle_set_active", { p_id: savedId });
      }
      if (state.pendingPhoto?.url) URL.revokeObjectURL(state.pendingPhoto.url);
      state.pendingPhoto = null;
      closeModal();
      notice("Kampanye disimpan.", "ok");
      await loadInbox(true);
      toast("Kampanye tersimpan");
    } catch (e) {
      if (err) err.textContent = e.message || "Gagal menyimpan kampanye.";
      if (btn) { btn.disabled = false; btn.textContent = id ? "Simpan perubahan" : "Buat kampanye"; }
    }
  }

  async function activateCampaign(id) {
    try {
      await C.memberRpc("whistle_set_active", { p_id: id });
      notice("Kampanye diaktifkan. Halaman publik sekarang menampilkan penerima ini.", "ok");
      await loadInbox(true);
      toast("Kampanye aktif diperbarui");
    } catch (e) { notice(e.message || "Gagal mengaktifkan kampanye.", "danger"); }
  }

  async function deleteCampaign(id) {
    const c = campaignById(id);
    if (!confirm(`Hapus kampanye “${c?.title || "ini"}” beserta semua pesannya? Tindakan ini tidak bisa dibatalkan.`)) return;
    try {
      await C.memberRpc("whistle_delete_campaign", { p_id: id });
      closeModal();
      notice("Kampanye dihapus.", "ok");
      await loadInbox(true);
    } catch (e) { notice(e.message || "Gagal menghapus kampanye.", "danger"); }
  }

  async function setMessageStatus(id, status) {
    try {
      await C.memberRpc("whistle_set_message_status", { p_id: id, p_status: status });
      closeModal();
      notice(status === "published" ? "Pesan ditayangkan di dinding." : "Pesan disembunyikan.", "ok");
      await loadInbox(true);
    } catch (e) { notice(e.message || "Gagal memperbarui pesan.", "danger"); }
  }

  async function deleteMessage(id) {
    if (!confirm("Hapus pesan ini permanen?")) return;
    try {
      await C.memberRpc("whistle_delete_message", { p_id: id });
      closeModal();
      notice("Pesan dihapus.", "ok");
      await loadInbox(true);
    } catch (e) { notice(e.message || "Gagal menghapus pesan.", "danger"); }
  }

  /* ---------- export ---------- */
  function exportMessages(kind) {
    const rows = filteredMessages();
    if (!rows.length) { notice("Tidak ada pesan untuk diekspor.", "danger"); return; }
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === "json") {
      C.download(`whistle-messages-${stamp}.json`, JSON.stringify({
        exported_at: new Date().toISOString(),
        exported_by: state.profile?.email || "",
        active_campaign: activeCampaign(),
        messages: rows
      }, null, 2));
      return;
    }
    const header = ["created_at", "campaign", "category", "status", "anonymous", "name", "contact", "message"];
    const csv = [header.map(C.csvCell).join(",")].concat(rows.map((m) => [
      m.created_at, m.campaign_title, m.category, m.status,
      m.anonymous ? "yes" : "no", m.anonymous ? "Anonim" : m.submitter_name,
      m.contact || "", m.body
    ].map(C.csvCell).join(","))).join("\r\n");
    C.download(`whistle-messages-${stamp}.csv`, "\ufeff" + csv, "text/csv;charset=utf-8");
  }

  /* ---------- events ---------- */
  function onViewClick(e) {
    const btn = e.target.closest("[data-act]");
    if (!btn) {
      const card = e.target.closest("[data-message-id]");
      if (card) openMessage(card.dataset.messageId);
      return;
    }
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    if (act === "new-campaign") openCampaignEditor(null);
    else if (act === "edit-campaign") openCampaignEditor(id);
    else if (act === "activate-campaign") activateCampaign(id);
    else if (act === "delete-campaign") deleteCampaign(id);
    else if (act === "campaign-messages") {
      state.campaign = id;
      switchView("inbox");
      const sel = $("#waFilterCampaign");
      if (sel) sel.value = id;
    } else if (act === "show-wall-messages") {
      state.campaign = activeCampaign()?.id || "";
      switchView("inbox");
    } else if (act === "export-csv") exportMessages("csv");
    else if (act === "export-json") exportMessages("json");
  }

  function onModalClick(e) {
    if (e.target === e.currentTarget) { closeModal(); return; }
    if (e.target.closest("[data-close-modal]")) { closeModal(); return; }
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act, id = btn.dataset.id;
    if (act === "message-hide") setMessageStatus(id, "hidden");
    else if (act === "message-publish") setMessageStatus(id, "published");
    else if (act === "message-delete") deleteMessage(id);
    else if (act === "edit-campaign") openCampaignEditor(id);
    else if (act === "delete-campaign") deleteCampaign(id);
  }

  /* ---------- polling ---------- */
  function startPolling(enabled) {
    clearInterval(pollTimer);
    pollTimer = 0;
    if (!enabled) return;
    pollTimer = setInterval(() => {
      const focused = document.activeElement;
      const typing = focused && focused.closest && focused.closest("#view-inbox");
      if (!document.hidden && !$("#waModal")?.open && !typing) loadInbox(true);
    }, 15000);
  }

  /* ---------- boot ---------- */
  function initEvents() {
    $$(".wa-nav button").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
    $("#view-inbox")?.addEventListener("click", onViewClick);
    $("#view-campaigns")?.addEventListener("click", onViewClick);
    $("#waModal")?.addEventListener("click", onModalClick);
    $("#waModal")?.addEventListener("close", () => document.body.classList.remove("wa-dialog-open"));
    $("#waRefresh")?.addEventListener("click", () => loadInbox(false));
    $("#waAnnBell")?.addEventListener("click", openAnnDialog);
    $("#waAnnClose")?.addEventListener("click", closeAnnDialog);
    $("#waAnnDialog")?.addEventListener("click", (e) => {
      if (e.target.id === "waAnnDialog") closeAnnDialog();
    });
    $("#waAnnDialog")?.addEventListener("close", () => document.body.classList.remove("wa-dialog-open"));
    $("#waAnnDialog")?.addEventListener("click", (e) => {
      const filter = e.target.closest("[data-wa-ann-filter]");
      if (filter) {
        annFilter = filter.dataset.waAnnFilter === "history" ? "history" : "inbox";
        annRenderPanel();
        return;
      }
      const action = e.target.closest("[data-wa-ann-act]");
      if (!action) return;
      const act = action.dataset.waAnnAct;
      const id = action.dataset.id || "";
      if (act === "read") { annRun((sdk) => sdk.markRead(id, true).then(() => toast("Ditandai sudah dibaca."))); return; }
      if (act === "unread") { annRun((sdk) => sdk.markRead(id, false).then(() => toast("Ditandai belum dibaca."))); return; }
      if (act === "dismiss") { annRun((sdk) => sdk.dismiss(id).then(() => toast("Pengumuman dihapus dari kotak masuk."))); return; }
      if (act === "restore") { annRun((sdk) => sdk.restore(id).then(() => toast("Pengumuman dikembalikan."))); return; }
    });
    $("#waAnnReadAll")?.addEventListener("click", () => annRun((sdk) => sdk.markAllRead().then((total) => toast(total ? total + " pengumuman ditandai dibaca." : "Tidak ada pengumuman baru."))));
    $("#waAnnDismissAll")?.addEventListener("click", () => {
      if (!window.confirm("Hapus semua pengumuman dari kotak masuk? Riwayat tetap tersimpan.")) return;
      annRun((sdk) => sdk.dismissAll().then((total) => toast(total ? total + " pengumuman dihapus dari kotak masuk." : "Kotak masuk sudah kosong.")));
    });
    $("#waLogout")?.addEventListener("click", logout);
    $("#waMenu")?.addEventListener("click", () => {
      const open = !$("#waApp")?.classList.contains("wa-menu-open");
      $("#waApp")?.classList.toggle("wa-menu-open", open);
      $("#waMenu")?.setAttribute("aria-expanded", String(open));
    });
    $("#waLoginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = ($("#waEmail")?.value || "").trim();
      const pass = $("#waPass")?.value || "";
      const err = $("#waLoginError");
      const btn = $("#waLoginBtn");
      if (err) err.textContent = "";
      if (!email || !pass) { if (err) err.textContent = "Isi email dan password."; return; }
      if (btn) { btn.disabled = true; btn.textContent = "Masuk…"; }
      try {
        const ok = await login(email, pass);
        if (ok) toast("Selamat datang di Jetro Whistle");
      } catch (x) {
        if (err) err.textContent = x.message || "Login gagal.";
      } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = 'Masuk <span aria-hidden="true">↗</span>'; }
      }
    });
    $("#waPendingRetry")?.addEventListener("click", async () => {
      const sess = C.readAuth();
      if (!sess) { showLogin("Sesi berakhir. Silakan masuk lagi."); return; }
      try { await unlockWithSession(sess); } catch (e) { showLogin(e.message || "Gagal memuat akun."); }
    });
    $("#waPendingLogout")?.addEventListener("click", logout);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.sess && state.view === "inbox") loadInbox(true);
      if (!document.hidden && state.profile) loadAnnouncements(true);
    });
  }

  async function boot() {
    initEvents();
    const err = C.envError();
    const env = $("#waEnv"), gateEnv = $("#waGateEnv"), pendingEnv = $("#waPendingEnv");
    if (env) env.hidden = C.APP_ENV !== "local";
    if (gateEnv) gateEnv.hidden = C.APP_ENV !== "local";
    if (pendingEnv) pendingEnv.hidden = C.APP_ENV !== "local";
    if (err) { showLogin(err); return; }
    const sess = C.readAuth();
    if (sess) {
      try {
        if (await unlockWithSession(sess)) return;
      } catch (e) {
        console.warn("Whistle session:", e);
      }
    }
    showLogin("");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
