/* Jetro Runner page controller — auth gate, router, data loading, live GPS UI. */
(function () {
  "use strict";

  const Core = window.JetroRunnerCore;
  const Tracking = window.JetroRunnerTracking;
  const SessionLib = window.JetroRunnerSession;
  const StoreLib = window.JetroRunnerStore;
  const API = window.RunnerAPI;
  const Views = window.RunnerViews;
  const MapLib = window.RunnerMap;

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
  const esc = Core.esc;
  const DEFAULT_CENTER = { lat: -6.2, lng: 106.8166 };

  const S = {
    env: API.env,
    user: null,
    profileRow: null,
    flags: {},
    unlocked: false,
    appInitialized: false,
    store: null,
    session: null,
    tracking: null,
    recoveryPending: null,
    pendingCount: 0,
    pendingActivity: null,
    selection: null,
    providerProbes: {},
    providerLabel: "Mendeteksi GPS…",
    selectedProvider: "",
    prefs: { mockScenario: "monas", mockTimeScale: 1, unit: "km" },
    recordType: "run",
    home: null,
    homeLoadedAt: 0,
    dashboardFeed: [],
    activities: [],
    activitiesNext: null,
    activityFilter: "all",
    activityDetail: null,
    routes: [],
    routeQuery: "",
    events: [],
    eventScope: "upcoming",
    eventDetail: null,
    eventLive: { rows: [] },
    eventLiveUpdated: null,
    eventLiveStatus: "auto",
    eventSharing: false,
    eventShareWatch: null,
    eventShareLastSent: 0,
    eventPoll: null,
    eventRealtime: null,
    eventShareError: "",
    challenges: [],
    challengeScope: "active",
    leaderboard: null,
    lbMetric: "distance",
    lbPeriod: "week",
    feed: { rows: [], next_before: null },
    feedLoaded: false,
    profileView: null,
    profileUserId: null,
    builder: null,
    maps: { record: null, start: null, activity: null, builder: null, dialog: null, event: null },
    routeToken: 0,
    currentView: "",
    loading: false,
    error: "",
    offline: !navigator.onLine,
    storageAvailable: true,
    toastTimer: null,
    syncTimer: null,
    mapFollowAt: 0,
    mapFollowPauseUntil: 0,
    recordLocation: null,
    recordLocationStatus: "idle",
    recordLocationError: "",
    recordLocationPromise: null,
  };

  /* ---------------------------------------------------------------------------
   * Boot + auth
   * ------------------------------------------------------------------------- */

  async function boot() {
    bindGlobalEvents();
    const gateEnv = $("#rnGateEnv");
    if (gateEnv) gateEnv.hidden = S.env !== "local";
    const pendingEnv = $("#rnPendingEnv");
    if (pendingEnv) pendingEnv.hidden = S.env !== "local";
    const envBadge = $("#rnEnvBadge");
    if (envBadge) envBadge.hidden = S.env !== "local";

    const envError = API.envError();
    if (envError) {
      showLogin(envError);
      return;
    }
    const sess = API.auth.read();
    if (!sess || !sess.access_token) {
      showLogin("");
      return;
    }
    try {
      await unlockWithSession(sess);
    } catch (error) {
      showLogin(error.message || "Sesi tidak valid. Silakan masuk lagi.");
    }
  }

  async function unlockWithSession(sess) {
    const authUser = await API.auth.user();
    const uid = authUser && authUser.id ? authUser.id : sess.uid;
    if (!uid) throw new Error("Sesi tidak memiliki user id.");
    sess.uid = uid;
    sess.email = authUser.email || sess.email || "";
    API.auth.save(sess);

    let profileRow = null;
    try {
      profileRow = await API.account.profile(uid);
    } catch (error) {
      if (error.status === 401) throw new Error("Sesi berakhir. Silakan masuk lagi.");
      throw error;
    }
    if (!profileRow) {
      showPending("pending", "Profil belum tersedia.");
      return false;
    }
    if (profileRow.status !== "approved" || profileRow.active === false) {
      showPending(
        profileRow.status === "rejected" ? "rejected" : profileRow.active === false ? "disabled" : "pending",
        ""
      );
      return false;
    }

    let flags = {};
    try { flags = await API.flags(); } catch (error) { flags = {}; }
    const flag = { enabled: true, wip: false, roles: ["owner", "admin", "maintainer", "viewer"], ...(flags.jetro_runner || {}) };
    if (flag.enabled === false) {
      showDenied("Jetro Runner sedang dinonaktifkan admin.");
      return false;
    }
    if (profileRow.role !== "owner" && (!Array.isArray(flag.roles) || !flag.roles.includes(profileRow.role))) {
      showDenied(`Jetro Runner belum dibuka untuk role ${profileRow.role}.`);
      return false;
    }

    S.user = {
      id: uid,
      email: profileRow.email || sess.email || "",
      name: profileRow.display_name || profileRow.nickname || String(profileRow.email || "").split("@")[0] || "Jetro Runner",
      role: profileRow.role || "viewer",
      bidang: profileRow.bidang || "",
    };
    S.profileRow = profileRow;
    S.flags = flags;
    sess.role = profileRow.role;
    sess.status = profileRow.status;
    sess.name = S.user.name;
    API.auth.save(sess);

    unlockUI();
    loadAnnouncements(true);
    clearInterval(annTimer);
    annTimer = setInterval(() => {
      if (document.visibilityState === "visible" && S.unlocked) loadAnnouncements(true);
    }, 30000);
    if (!S.appInitialized) {
      S.appInitialized = true;
      try {
        await initApp();
      } catch (error) {
        console.error("[Runner] init failed", error);
        toast(error.message || "Gagal menyiapkan Runner.", "danger");
        renderRoute();
      }
    }
    return true;
  }

  function unlockUI() {
    S.unlocked = true;
    document.body.classList.remove("rn-locked");
    const app = $("#rnApp");
    if (app) app.setAttribute("aria-hidden", "false");
    const gate = $("#rnGate");
    if (gate) gate.hidden = true;
    const name = S.user.name;
    setText("#rnUserName", name);
    setText("#rnUserRole", roleLabel(S.user.role));
    setText("#rnAvatar", Core.initials(name));
    setText("#rnSideUser", `${name} · ${roleLabel(S.user.role)}`);
  }

  /* ---------------------------------------------------------------------------
   * Announcements
   * ------------------------------------------------------------------------- */

  const AnnCore = window.JetroAnnouncements || null;
  let annClient = null;
  let annUid = "";
  let annFilter = "inbox";
  let annTimer = 0;
  let annLoading = false;

  function annResponse(path, options = {}) {
    if (!API.requestFull) {
      return Promise.resolve({
        ok: false,
        status: 0,
        json: async () => null,
        text: async () => "Modul pengumuman tidak tersedia.",
      });
    }
    return API.requestFull(path, options).then(({ response, data, text }) => ({
      ok: response.ok,
      status: response.status,
      json: async () => data,
      text: async () => text,
    }));
  }

  function annSdk() {
    if (!AnnCore || !S.user || !S.user.id) return null;
    if (!annClient || annUid !== S.user.id) {
      annUid = S.user.id;
      annClient = AnnCore.createClient({ userId: S.user.id, api: annResponse });
    }
    return annClient;
  }

  function annSnapshot() {
    if (!AnnCore) return { all: [], inbox: [], history: [], unread: 0, counts: { inbox: 0, history: 0, unread: 0, pinned: 0 } };
    const sdk = annSdk();
    return sdk ? sdk.snapshot() : AnnCore.snapshot([], [], Date.now());
  }

  function updateAnnDot() {
    const dot = $("#rnAnnDot");
    if (!dot) return;
    const count = S.unlocked ? annSnapshot().unread : 0;
    dot.textContent = count > 99 ? "99+" : String(count);
    dot.hidden = count === 0;
  }

  function annLevelChip(level) {
    const l = AnnCore ? AnnCore.levelOf({ level }) : "info";
    const labels = { info: "Informasi", important: "Penting", urgent: "Mendesak" };
    const cls = l === "urgent" ? "danger" : l === "important" ? "warn" : "info";
    return `<span class="rn-ann-chip ${cls}">${labels[l]}</span>`;
  }

  function annCard(row, history) {
    const unread = !row.read;
    const level = row.level === "urgent" ? "is-urgent" : row.level === "important" ? "is-important" : "";
    const stamp = row.created_at ? new Date(row.created_at).toLocaleString("id-ID", {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    }) : "";
    return `<article class="rn-ann-card ${level} ${unread ? "is-unread" : ""}">
      <div class="rn-ann-card-top">
        <div class="rn-ann-badges">
          ${annLevelChip(row.level)}
          ${row.pinned ? '<span class="rn-ann-chip ok">Disematkan</span>' : ""}
          ${unread ? '<span class="rn-ann-unread" title="Belum dibaca"></span>' : ""}
          ${history && row.expired ? '<span class="rn-ann-chip">Kedaluwarsa</span>' : ""}
          ${history && row.dismissed ? '<span class="rn-ann-chip">Dihapus dari kotak masuk</span>' : ""}
        </div>
        <span class="rn-ann-meta">${esc(row.author_name || "")}${row.author_name && stamp ? " · " : ""}${esc(stamp)}</span>
      </div>
      <h3 class="rn-ann-title">${esc(row.title)}</h3>
      <p class="rn-ann-body">${esc(row.body)}</p>
      <div class="rn-ann-card-foot">
        <span class="rn-ann-meta">${row.expires_at ? "Berlaku hingga " + esc(new Date(row.expires_at).toLocaleString("id-ID")) : ""}</span>
        <div class="rn-ann-card-actions">
          <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-rn-ann-act="${row.read ? "unread" : "read"}" data-id="${esc(row.id)}">${row.read ? "Tandai belum dibaca" : "Tandai dibaca"}</button>
          ${row.dismissed
            ? `<button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-rn-ann-act="restore" data-id="${esc(row.id)}">Pulihkan</button>`
            : (history && row.expired ? "" : `<button type="button" class="rn-btn rn-btn-danger-soft rn-btn-sm" data-rn-ann-act="dismiss" data-id="${esc(row.id)}">Hapus</button>`)}
        </div>
      </div>
    </article>`;
  }

  function annPanelHTML() {
    const snap = annSnapshot();
    const items = annFilter === "history" ? snap.history : snap.inbox;
    const empty = annFilter === "history"
      ? '<div class="rn-empty"><div class="rn-empty-icon">◷</div><h3>Belum ada riwayat</h3><p>Pengumuman yang pernah diterbitkan akan muncul di sini.</p></div>'
      : '<div class="rn-empty"><div class="rn-empty-icon">✓</div><h3>Kotak masuk bersih</h3><p>Semua pengumuman sudah dibaca atau dihapus. Riwayat tetap tersimpan di tab Riwayat.</p></div>';
    return `<div class="rn-ann-toolbar">
      <div class="rn-ann-tabs" role="tablist" aria-label="Filter pengumuman">
        <button type="button" class="${annFilter === "inbox" ? "is-active" : ""}" data-rn-ann-filter="inbox" aria-selected="${annFilter === "inbox"}">Kotak masuk <span>${snap.counts.inbox}</span></button>
        <button type="button" class="${annFilter === "history" ? "is-active" : ""}" data-rn-ann-filter="history" aria-selected="${annFilter === "history"}">Riwayat <span>${snap.counts.history}</span></button>
      </div>
      <div class="rn-ann-toolbar-actions">
        <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-rn-ann-act="read-all" ${snap.unread ? "" : "disabled"}>Tandai semua dibaca</button>
        <button type="button" class="rn-btn rn-btn-danger-soft rn-btn-sm" data-rn-ann-act="dismiss-all" ${snap.inbox.length ? "" : "disabled"}>Hapus semua</button>
      </div>
    </div>
    ${annLoading ? '<div class="rn-ann-loading">Memuat pengumuman…</div>' : ""}
    ${!annLoading && items.length ? `<div class="rn-ann-list">${items.map((row) => annCard(row, annFilter === "history")).join("")}</div>` : ""}
    ${!annLoading && !items.length ? empty : ""}
    ${annFilter === "history" && items.length ? '<p class="rn-ann-note">Riwayat menyimpan semua pengumuman yang pernah diterbitkan, termasuk yang kedaluwarsa atau dihapus dari kotak masuk.</p>' : ""}`;
  }

  function annRenderPanel() {
    const panel = $("#rnAnnPanel");
    if (panel) panel.innerHTML = annPanelHTML();
  }

  async function loadAnnouncements(silent = true) {
    if (annLoading || !S.unlocked) return;
    const sdk = annSdk();
    if (!sdk) return;
    annLoading = true;
    try {
      await sdk.load();
      updateAnnDot();
      annRenderPanel();
      if (!silent) toast("Pengumuman diperbarui.", "ok");
    } catch (error) {
      if (!silent) toast(error.message || "Gagal memuat pengumuman.", "danger");
    } finally {
      annLoading = false;
    }
  }

  function annRun(work) {
    const sdk = annSdk();
    if (!sdk) return;
    work(sdk).then(() => {
      updateAnnDot();
      annRenderPanel();
    }).catch((error) => toast(error.message || "Gagal memperbarui pengumuman.", "danger"));
  }

  function openAnnouncements() {
    annFilter = "inbox";
    openDialog({
      title: "Pengumuman",
      eyebrow: "INFORMASI RESMI",
      wide: true,
      body: '<div id="rnAnnPanel" class="rn-ann-panel"></div>',
      onMount: (dialog) => {
        const panel = $("#rnAnnPanel", dialog);
        if (!panel) return;
        panel.addEventListener("click", (event) => {
          const filter = event.target.closest("[data-rn-ann-filter]");
          if (filter) {
            annFilter = filter.dataset.rnAnnFilter === "history" ? "history" : "inbox";
            annRenderPanel();
            return;
          }
          const action = event.target.closest("[data-rn-ann-act]");
          if (!action) return;
          const act = action.dataset.rnAnnAct;
          const id = action.dataset.id || "";
          if (act === "read") { annRun((sdk) => sdk.markRead(id, true).then(() => toast("Ditandai sudah dibaca.", "ok"))); return; }
          if (act === "unread") { annRun((sdk) => sdk.markRead(id, false).then(() => toast("Ditandai belum dibaca.", "ok"))); return; }
          if (act === "dismiss") { annRun((sdk) => sdk.dismiss(id).then(() => toast("Pengumuman dihapus dari kotak masuk.", "ok"))); return; }
          if (act === "restore") { annRun((sdk) => sdk.restore(id).then(() => toast("Pengumuman dikembalikan.", "ok"))); return; }
          if (act === "read-all") { annRun((sdk) => sdk.markAllRead().then((total) => toast(total ? total + " pengumuman ditandai dibaca." : "Tidak ada pengumuman baru.", "ok"))); return; }
          if (act === "dismiss-all") {
            if (!window.confirm("Hapus semua pengumuman dari kotak masuk? Riwayat tetap tersimpan.")) return;
            annRun((sdk) => sdk.dismissAll().then((total) => toast(total ? total + " pengumuman dihapus dari kotak masuk." : "Kotak masuk sudah kosong.", "ok")));
          }
        });
        panel.innerHTML = annPanelHTML();
        if (!annClient) loadAnnouncements(true);
      },
    });
  }

  function showLogin(message = "") {
    S.unlocked = false;
    document.body.classList.add("rn-locked");
    const gate = $("#rnGate");
    if (gate) gate.hidden = false;
    setHidden("#rnLoginCard", false);
    setHidden("#rnPendingCard", true);
    setText("#rnError", message || "");
    const app = $("#rnApp");
    if (app) app.setAttribute("aria-hidden", "true");
  }

  function showPending(kind, message) {
    S.unlocked = false;
    document.body.classList.add("rn-locked");
    const gate = $("#rnGate");
    if (gate) gate.hidden = false;
    setHidden("#rnLoginCard", true);
    setHidden("#rnPendingCard", false);
    const title = $("#rnPendingTitle");
    const text = $("#rnPendingText");
    const eyebrow = $("#rnPendingEyebrow");
    if (kind === "rejected") {
      if (eyebrow) eyebrow.textContent = "AKSES DITOLAK";
      if (title) title.textContent = "Akun belum disetujui";
      if (text) text.textContent = "Pendaftaranmu ditolak atau akses dicabut. Hubungi admin Jetro.";
    } else if (kind === "disabled") {
      if (eyebrow) eyebrow.textContent = "AKUN NONAKTIF";
      if (title) title.textContent = "Akun dinonaktifkan";
      if (text) text.textContent = "Akunmu sedang nonaktif. Hubungi admin Jetro untuk mengaktifkan kembali.";
    } else {
      if (eyebrow) eyebrow.textContent = "AKSES DIBATASI";
      if (title) title.textContent = message || "Menunggu persetujuan";
      if (text) text.textContent = "Akunmu sudah terdaftar. Admin perlu menyetujui sebelum data Runner bisa dibuka.";
    }
  }

  function showDenied(message) {
    S.unlocked = false;
    document.body.classList.add("rn-locked");
    const gate = $("#rnGate");
    if (gate) gate.hidden = false;
    setHidden("#rnLoginCard", true);
    setHidden("#rnPendingCard", false);
    setText("#rnPendingEyebrow", "AKSES DIBATASI");
    setText("#rnPendingTitle", "Akses terbatas");
    setText("#rnPendingText", message || "Jetro Runner belum dibuka untuk akun ini.");
  }

  function roleLabel(role) {
    return role === "owner" ? "Owner" : role === "admin" ? "Admin" : role === "maintainer" ? "Maintainer" : "Viewer";
  }

  async function login(email, password) {
    const sess = await API.auth.login(email, password);
    const ok = await unlockWithSession(sess);
    if (!ok) throw new Error("Tidak dapat membuka Runner.");
  }

  function logout(force = false) {
    if (!force && S.tracking) {
      confirmDialog({
        title: "Keluar dengan sesi aktif?",
        message: "Sesi browser akan berhenti merekam saat halaman ditutup. Snapshot browser terakhir tetap tersimpan untuk dilanjutkan setelah login lagi. Sesi native, jika ada, tetap dimiliki service native.",
        confirmLabel: "Keluar",
        danger: true,
        onConfirm: () => {
          closeDialog();
          try { S.session?.persistNow(); } catch (e) { /* noop */ }
          API.auth.clear();
          location.href = "index.html?apps=1";
        },
      });
      return;
    }
    API.auth.clear();
    location.href = "index.html?apps=1";
  }

  /* ---------------------------------------------------------------------------
   * App init
   * ------------------------------------------------------------------------- */

  async function initApp() {
    S.store = StoreLib.createStore(S.user.id);
    S.storageAvailable = S.store.storage.available;
    S.prefs = S.store.getPrefs();
    S.recordType = "run";
    S.session = SessionLib.createSessionManager(S.user.id, S.store);
    bindSessionEvents();
    await detectProviders();
    await restoreTracking();
    await recoverPending();
    await loadDashboard();
    if (!location.hash) location.hash = "#/dashboard";
    else renderRoute();
    startSyncLoop();
  }

  function bindSessionEvents() {
    S.session.on("snapshot", (snapshot) => {
      S.tracking = snapshot;
      updateProviderUI();
      updateSidebar();
      refreshLiveBar();
      if (S.currentView === "record") updateLiveUI(snapshot, false);
    });
    S.session.on("gps", (payload) => {
      if (payload && payload.state === "lost") toast("Sinyal GPS hilang. Jarak berhenti bertambah.", "warn");
      if (payload && payload.state === "denied") toast("Izin lokasi ditolak.", "danger");
    });
    S.session.on("error", (payload) => {
      if (payload && payload.message) toast(payload.message, payload.recoverable ? "warn" : "danger");
    });
    S.session.on("sync", (payload) => {
      if (payload && payload.status === "synced") {
        refreshPendingCount();
        const route = parseRoute();
        if (route.name === "activity" && route.param.startsWith("local:") && payload.clientId) {
          const clientId = route.param.slice("local:".length);
          if (clientId === payload.clientId) {
            const cloudId = payload.cloudId || S.store.cloudIdFor(clientId);
            if (cloudId) {
              S.pendingActivity = null;
              navigate(`activity/${cloudId}`);
            }
          }
        }
      }
    });
    S.session.on("finished", () => {
      S.tracking = null;
      refreshLiveBar();
      refreshPendingCount();
    });
    S.session.on("cancelled", () => {
      S.tracking = null;
      refreshLiveBar();
    });
  }

  async function detectProviders() {
    const providers = ["browser", "native"];
    if (S.env !== "production") providers.push("mock");
    const results = await Promise.all(providers.map((id) => Tracking.probe(id)));
    S.providerProbes = {};
    results.forEach((row) => { S.providerProbes[row.id] = row; });
    try {
      S.selection = await S.session.select(false);
    } catch (error) {
      S.selection = { providerId: null, mode: "unsupported", message: error.message, fallback: null };
    }
    const selected = S.selection && S.selection.providerId;
    S.selectedProvider = selected === "mock" ? "" : selected || "";
    S.providerLabel = selected
      ? Tracking.getProviderLabel(selected)
      : (S.selection && S.selection.fallback && S.selection.fallback.available
        ? "Browser GPS (fallback)"
        : "GPS belum siap");
    updateProviderUI();
    updateSidebar();
  }

  async function restoreTracking() {
    let result;
    try {
      result = await S.session.restore({ userId: S.user.id });
    } catch (error) {
      toast(error.message || "Gagal memulihkan sesi.", "warn");
      return;
    }
    if (result.kind === "native") {
      S.tracking = result.snapshot;
      S.selectedProvider = "native";
      S.providerLabel = Tracking.getProviderLabel("native");
      toast("Sesi native dipulihkan.", "ok");
    } else if (result.kind === "local") {
      S.recoveryPending = result.snapshot;
      S.tracking = null;
      showRecoveryPrompt(result.snapshot);
    } else {
      S.tracking = null;
    }
    updateProviderUI();
    updateSidebar();
    refreshLiveBar();
  }

  function showRecoveryPrompt(snapshot) {
    const points = Array.isArray(snapshot.points) ? snapshot.points.length : 0;
    openDialog({
      title: "Lanjutkan sesi yang tersimpan?",
      eyebrow: "PEMULIHAN SESI",
      body: `<p>Ada sesi <b>${esc(Tracking.getProviderLabel(snapshot.provider))}</b> yang belum selesai.</p>
        <div class="rn-dialog-stats">
          <div><span>Jarak</span><b>${esc(Core.formatDistanceLabel(snapshot.distanceM || 0, "km"))}</b></div>
          <div><span>Durasi aktif</span><b>${esc(Core.formatDuration((snapshot.activeMs || 0) / 1000))}</b></div>
          <div><span>Titik GPS</span><b>${points}</b></div>
        </div>
        <p class="rn-small rn-muted">Provider GPS akan disambungkan ulang. Waktu saat halaman benar-benar tertutup tidak dihitung sebagai waktu aktif. Titik selama halaman mati tidak bisa dipulihkan pada browser.</p>`,
      actions: `<button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Nanti</button>
        <button type="button" class="rn-btn rn-btn-danger-soft" id="rnRecoverDiscard">Buang</button>
        <button type="button" class="rn-btn rn-btn-primary" id="rnRecoverContinue">Lanjutkan sesi</button>`,
      onMount: (dialog) => {
        $("#rnRecoverDiscard", dialog)?.addEventListener("click", () => {
          closeDialog();
          S.session.discardLocal(snapshot).then(() => {
            S.recoveryPending = null;
            refreshLiveBar();
            toast("Sesi lokal dibuang.", "ok");
          });
        });
        $("#rnRecoverContinue", dialog)?.addEventListener("click", async () => {
          closeDialog();
          try {
            const restored = await S.session.resumeLocal(snapshot);
            S.tracking = restored;
            S.recoveryPending = null;
            updateProviderUI();
            refreshLiveBar();
            navigate("record");
            renderRoute();
            toast("Sesi dilanjutkan. GPS disambungkan ulang.", "ok");
          } catch (error) {
            toast(error.message || "Gagal melanjutkan sesi.", "danger");
          }
        });
      },
    });
  }

  async function recoverPending() {
    try {
      if (S.providerProbes.native && S.providerProbes.native.available) {
        await S.session.recoverNativePending();
      }
    } catch (error) { /* best effort */ }
    refreshPendingCount();
    if (navigator.onLine) await syncOutbox({ silent: true });
  }

  function refreshPendingCount() {
    S.pendingCount = S.store ? S.store.listOutbox().length : 0;
    if (S.currentView === "dashboard" || S.currentView === "activities" || S.currentView === "profile") {
      renderRoute({ skipLoad: true });
    }
  }

  /* ---------------------------------------------------------------------------
   * Data loading
   * ------------------------------------------------------------------------- */

  async function loadDashboard() {
    S.loading = true;
    const results = await Promise.allSettled([
      API.profile.get(),
      API.feed.list({ limit: 4 }),
      API.routes.list({ limit: 6 }),
      API.events.list("upcoming"),
      API.challenges.list("active"),
      API.leaderboard("distance", "week", 8),
    ]);
    const [home, feed, routes, events, challenges, leaderboard] = results;
    if (home.status === "fulfilled") {
      S.home = home.value;
      S.homeLoadedAt = Date.now();
      if (S.store) S.store.saveCache("home", home.value);
    } else if (!S.home && S.store) {
      S.home = S.store.getCache("home");
    }
    if (feed.status === "fulfilled") {
      S.dashboardFeed = feed.value.rows || [];
      if (S.store) S.store.saveCache("feed", feed.value);
    } else if (S.store) {
      const cached = S.store.getCache("feed");
      S.dashboardFeed = cached ? cached.rows || [] : [];
    }
    if (routes.status === "fulfilled") {
      S.routes = routes.value.rows || [];
      if (S.store) S.store.saveCache("routes", routes.value);
    } else if (!S.routes.length && S.store) {
      const cached = S.store.getCache("routes");
      S.routes = cached ? cached.rows || [] : [];
    }
    if (events.status === "fulfilled") {
      S.events = events.value.rows || [];
      if (S.store) S.store.saveCache("events", events.value);
    } else if (!S.events.length && S.store) {
      const cached = S.store.getCache("events");
      S.events = cached ? cached.rows || [] : [];
    }
    if (challenges.status === "fulfilled") {
      S.challenges = challenges.value.rows || [];
      if (S.store) S.store.saveCache("challenges", challenges.value);
    } else if (!S.challenges.length && S.store) {
      const cached = S.store.getCache("challenges");
      S.challenges = cached ? cached.rows || [] : [];
    }
    if (leaderboard.status === "fulfilled") {
      S.leaderboard = leaderboard.value;
      if (S.store) S.store.saveCache("leaderboard", leaderboard.value);
    } else if (!S.leaderboard && S.store) {
      S.leaderboard = S.store.getCache("leaderboard");
    }
    S.loading = false;
    const authError = results.find((r) => r.status === "rejected" && isAuthError(r.reason));
    if (authError) handleAuthError(authError.reason);
    updateSidebar();
    updateProviderUI();
  }

  async function loadActivities(reset = false) {
    const type = S.activityFilter === "all" ? null : S.activityFilter;
    if (reset) {
      S.activities = [];
      S.activitiesNext = null;
      S.loading = true;
      if (S.currentView === "activities") renderRoute({ skipLoad: true });
    }
    try {
      const result = await API.activities.list({
        limit: 30,
        before: reset ? null : S.activitiesNext,
        type,
      });
      const rows = result.rows || [];
      S.activities = reset ? rows : [...S.activities, ...rows];
      S.activitiesNext = result.next_before || null;
      if (reset) S.store?.saveCache("activities", { rows, next_before: result.next_before || null });
      const outbox = S.store ? S.store.listOutbox() : [];
      if (reset && outbox.length) {
        const cloudClients = new Set(rows.map((r) => r.client_id));
        const localRows = outbox
          .filter((row) => !cloudClients.has(row.clientId))
          .filter((row) => !type || row.activity.activity_type === type)
          .map((row) => ({
            ...row.activity,
            id: `local:${row.clientId}`,
            href: `#/activity/local:${row.clientId}`,
            pending: true,
            name: S.user.name,
          }));
        S.activities = [...localRows, ...S.activities];
      }
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      if (reset && S.store) {
        const cached = S.store.getCache("activities");
        if (cached) S.activities = cached.rows || [];
      }
      toast(error.message || "Gagal memuat aktivitas.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "activities") renderRoute({ skipLoad: true });
    }
  }

  async function loadActivityDetail(id) {
    S.loading = true;
    S.activityDetail = null;
    S.pendingActivity = null;
    let decodedId = id;
    try { decodedId = decodeURIComponent(id); } catch (e) { decodedId = id; }
    if (decodedId.startsWith("local:")) {
      const clientId = decodedId.slice("local:".length);
      const row = S.store ? S.store.findOutbox(clientId) : null;
      if (row) {
        S.pendingActivity = row;
        S.activityDetail = {
          activity: {
            ...row.activity,
            id: decodedId,
            name: S.user.name,
            splits: row.activity.splits || [],
            route_geojson: row.activity.route_geojson,
          },
          points: (row.points || []).map((p, i) => ({
            seq: p.seq != null ? p.seq : i,
            lat: p.lat,
            lng: p.lng,
            accuracyM: p.accuracy_m,
            altitudeM: p.altitude_m,
            recordedAt: p.recorded_at,
            t: p.t_ms,
          })),
          post_id: null,
          is_owner: true,
        };
      }
    } else {
      try {
        S.activityDetail = await API.activities.detail(id);
      } catch (error) {
        if (isAuthError(error)) return handleAuthError(error);
        toast(error.message || "Gagal memuat aktivitas.", "warn");
      }
    }
    S.loading = false;
    if (S.currentView === "activity") renderRoute({ skipLoad: true });
  }

  async function loadRoutes() {
    S.loading = true;
    try {
      const result = await API.routes.list({ q: S.routeQuery, limit: 40 });
      S.routes = result.rows || [];
      S.store?.saveCache("routes", result);
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      const cached = S.store?.getCache("routes");
      if (cached) S.routes = cached.rows || [];
      toast(error.message || "Gagal memuat rute.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "routes") renderRoute({ skipLoad: true });
    }
  }

  async function loadFeed(reset = false) {
    if (reset) {
      S.feed = { rows: [], next_before: null };
      S.feedLoaded = false;
      S.loading = true;
      if (S.currentView === "feed") renderRoute({ skipLoad: true });
    }
    try {
      const result = await API.feed.list({
        limit: 20,
        before: reset ? null : S.feed.next_before,
      });
      const rows = result.rows || [];
      S.feed = {
        rows: reset ? rows : [...S.feed.rows, ...rows],
        next_before: result.next_before || null,
      };
      S.feedLoaded = true;
      if (reset) S.store?.saveCache("feed", S.feed);
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      if (reset && S.store) {
        const cached = S.store.getCache("feed");
        if (cached) S.feed = cached;
      }
      toast(error.message || "Gagal memuat feed.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "feed") renderRoute({ skipLoad: true });
    }
  }

  async function loadEvents(scope = S.eventScope) {
    S.loading = true;
    try {
      const result = await API.events.list(scope);
      S.events = result.rows || [];
      S.store?.saveCache("events", result);
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      const cached = S.store?.getCache("events");
      if (cached) S.events = cached.rows || [];
      toast(error.message || "Gagal memuat event.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "events") renderRoute({ skipLoad: true });
    }
  }

  async function loadEventDetail(id) {
    S.loading = true;
    S.eventDetail = null;
    S.eventLive = { rows: [] };
    S.eventLiveUpdated = null;
    S.eventLiveStatus = "auto";
    S.eventSharing = false;
    S.eventShareError = "";
    try {
      const detail = await API.events.detail(id);
      S.eventDetail = detail;
      if (eventCanViewLive(detail)) {
        try {
          const live = await API.events.liveList(id);
          S.eventLive = { rows: live.rows || [] };
          S.eventLiveUpdated = live.server_time || new Date().toISOString();
        } catch (error) {
          if (isAuthError(error)) return handleAuthError(error);
          S.eventLive = { rows: [] };
        }
      }
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      S.eventDetail = null;
      toast(error.message || "Gagal memuat event.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "event") renderRoute({ skipLoad: true });
    }
  }

  function eventCanViewLive(detail = S.eventDetail) {
    if (!detail || !detail.event) return false;
    if (detail.event.is_host) return true;
    const mine = (detail.participants || []).find((p) => p.is_me);
    return !!mine && ["going", "interested"].includes(mine.status);
  }

  function eventCanShare(detail = S.eventDetail) {
    if (!detail || !detail.event) return false;
    if (detail.event.is_host) return true;
    const mine = (detail.participants || []).find((p) => p.is_me);
    return !!mine && mine.status === "going";
  }

  function initEventDetail() {
    const detail = S.eventDetail;
    if (!detail) return;
    const event = detail.event;
    const container = $("#rnEventMap");
    if (!container) return;
    const routePoints = detail.route
      ? (detail.route.path_geojson
        ? Core.geoJSONToPoints(detail.route.path_geojson)
        : (detail.route.waypoints || []))
      : [];
    const center = routePoints.length
      ? { lat: routePoints[0].lat, lng: routePoints[0].lng }
      : event.meet_lat != null && event.meet_lng != null
        ? { lat: event.meet_lat, lng: event.meet_lng }
        : DEFAULT_CENTER;
    S.maps.event = new MapLib.RunnerMap(container, { center, zoom: 14 });
    if (routePoints.length >= 2) S.maps.event.setRoute(routePoints, { fit: true });
    else if (event.meet_lat != null && event.meet_lng != null) {
      S.maps.event.setMarkers([{ lat: event.meet_lat, lng: event.meet_lng, kind: "me", label: event.meet_label || "Titik temu" }]);
    }
    updateEventLiveUI();
    if (eventCanViewLive()) startEventLive();
  }

  function startEventLive() {
    stopEventLive(false);
    const detail = S.eventDetail;
    if (!detail || !eventCanViewLive(detail)) return;
    const id = detail.event.id;
    if (typeof window.RunnerRealtime === "undefined") {
      S.eventLiveStatus = "auto";
    } else {
      S.eventRealtime = window.RunnerRealtime.createRealtime({
        table: "runner_event_locations",
        filter: `event_id=eq.${id}`,
        onChange: () => refreshEventLive(true),
        onStatus: (status) => {
          S.eventLiveStatus = status;
          updateEventLiveUI();
        },
      });
      S.eventRealtime.connect();
    }
    S.eventPoll = setInterval(() => refreshEventLive(true), 5000);
    refreshEventLive(false);
  }

  function stopEventLive(stopSharing = true) {
    if (S.eventPoll) clearInterval(S.eventPoll);
    S.eventPoll = null;
    if (S.eventRealtime) {
      try { S.eventRealtime.disconnect(); } catch (e) { /* noop */ }
    }
    S.eventRealtime = null;
    if (stopSharing) stopEventSharing(true);
    S.eventLiveStatus = "auto";
  }

  async function refreshEventLive(silent = true) {
    const detail = S.eventDetail;
    if (!detail || !eventCanViewLive(detail) || S.currentView !== "event") return;
    try {
      const result = await API.events.liveList(detail.event.id);
      S.eventLive = { rows: result.rows || [] };
      S.eventLiveUpdated = result.server_time || new Date().toISOString();
      updateEventLiveUI();
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      if (!silent) toast(error.message || "Gagal memuat lokasi peserta.", "warn");
    }
  }

  function updateEventLiveUI() {
    if (S.currentView !== "event" || !S.eventDetail) return;
    const detail = S.eventDetail;
    const rows = (S.eventLive && S.eventLive.rows) || [];
    const mode = S.eventLiveStatus || "auto";
    const modeNode = $(".rn-live-mode");
    if (modeNode) {
      modeNode.className = `rn-live-mode ${mode}`;
      modeNode.innerHTML = `<i></i>${mode === "live" ? "LIVE" : mode === "connecting" ? "Menyambung…" : "AUTO · 5 dtk"}`;
    }
    setText("#rnEventLiveCount", `${rows.length} peserta membagikan lokasi`);
    setText("#rnEventLiveUpdated", S.eventLiveUpdated ? `Diperbarui ${Core.relativeTime(S.eventLiveUpdated)}` : "Menunggu update…");
    const list = $("#rnEventLiveList");
    if (list) {
      list.innerHTML = rows.length
        ? rows.map((row) => `<div class="rn-event-live-row ${row.is_me ? "is-me" : ""}">
            ${avatarHtml(row.name, "rn-avatar-sm")}
            <div><b>${esc(row.name)}${row.is_me ? " (kamu)" : ""}</b><small>Diperbarui ${esc(Core.relativeTime(row.updated_at))}${row.accuracy_m != null ? ` · ±${Math.round(row.accuracy_m)} m` : ""}</small></div>
            <span class="rn-live-pill">LIVE</span>
          </div>`).join("")
        : `<div class="rn-event-live-empty">Belum ada peserta yang membagikan lokasi. ${eventCanShare() ? "Aktifkan tombol Bagikan lokasi untuk mulai." : ""}</div>`;
    }
    const shareStatus = $("#rnEventShareStatus");
    if (shareStatus) shareStatus.hidden = !S.eventSharing;
    if (S.maps.event) {
      S.maps.event.setLiveMarkers(rows.map((row) => ({
        lat: row.lat,
        lng: row.lng,
        name: row.name,
        isMe: row.is_me,
        initials: Core.initials(row.name),
        updatedAt: row.updated_at,
      })));
    }
    updateEventShareButton();
  }

  function updateEventShareButton() {
    const button = $('[data-action="event-share-toggle"]');
    if (!button) return;
    button.textContent = S.eventSharing ? "⏹ Stop lokasi" : "◉ Bagikan lokasi";
    button.className = `rn-btn ${S.eventSharing ? "rn-btn-danger-soft" : "rn-btn-soft"} rn-btn-sm`;
  }

  function toggleEventSharing() {
    if (!S.eventDetail) return;
    if (S.eventSharing) stopEventSharing(true);
    else startEventSharing();
  }

  function startEventSharing() {
    if (!eventCanShare()) {
      toast("Ikut event sebagai peserta hadir untuk membagikan lokasi.", "warn");
      return;
    }
    if (!navigator.geolocation) {
      S.eventShareError = "Geolocation tidak tersedia di browser ini.";
      toast(S.eventShareError, "danger");
      return;
    }
    if (S.eventShareWatch != null) return;
    S.eventShareError = "";
    S.eventShareLastSent = 0;
    S.eventSharing = true;
    updateEventShareButton();
    updateEventLiveUI();
    const eventId = S.eventDetail.event.id;
    const markLocal = (coords) => {
      if (!S.eventDetail || S.eventDetail.event.id !== eventId) return;
      const rows = (S.eventLive.rows || []).filter((row) => !row.is_me);
      rows.unshift({
        user_id: S.user.id,
        name: S.user.name,
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy_m: coords.accuracy,
        heading: coords.heading,
        updated_at: new Date().toISOString(),
        is_me: true,
      });
      S.eventLive = { rows };
      updateEventLiveUI();
    };
    S.eventShareWatch = navigator.geolocation.watchPosition(
      (position) => {
        const coords = position.coords;
        const now = Date.now();
        markLocal(coords);
        if (now - S.eventShareLastSent < 4500) return;
        S.eventShareLastSent = now;
        API.events.shareLocation(eventId, {
          lat: coords.latitude,
          lng: coords.longitude,
          accuracyM: coords.accuracy,
          heading: coords.heading,
        }).then(() => {
          S.eventShareError = "";
        }).catch((error) => {
          S.eventShareError = error.message || "Gagal membagikan lokasi.";
          toast(S.eventShareError, "warn");
          if (error.status === 401) handleAuthError(error);
          if (error.status === 403) stopEventSharing(false);
        });
      },
      (error) => {
        const message = error && Number(error.code) === 1
          ? "Izin lokasi ditolak. Aktifkan lewat pengaturan situs."
          : error && Number(error.code) === 2
            ? "Lokasi tidak tersedia di perangkat ini."
            : "Gagal mengambil lokasi. Coba lagi.";
        S.eventShareError = message;
        toast(message, "danger");
        stopEventSharing(false);
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 }
    );
  }

  function stopEventSharing(sendStop = true) {
    if (S.eventShareWatch != null && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(S.eventShareWatch); } catch (e) { /* noop */ }
    }
    S.eventShareWatch = null;
    S.eventShareLastSent = 0;
    const wasSharing = S.eventSharing;
    S.eventSharing = false;
    updateEventShareButton();
    if (S.eventDetail && (wasSharing || sendStop)) {
      S.eventLive = {
        rows: (S.eventLive.rows || []).filter((row) => !row.is_me),
      };
      updateEventLiveUI();
      if (sendStop && wasSharing) {
        API.events.stopSharing(S.eventDetail.event.id).catch(() => {});
      }
    }
  }

  async function loadChallenges(scope = S.challengeScope) {
    S.loading = true;
    try {
      const [result, lb] = await Promise.all([
        API.challenges.list(scope),
        API.leaderboard(S.lbMetric, S.lbPeriod, 20).catch(() => null),
      ]);
      S.challenges = result.rows || [];
      if (lb) S.leaderboard = lb;
      S.store?.saveCache("challenges", result);
      if (lb) S.store?.saveCache("leaderboard", lb);
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      const cached = S.store?.getCache("challenges");
      if (cached) S.challenges = cached.rows || [];
      toast(error.message || "Gagal memuat tantangan.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "challenges") renderRoute({ skipLoad: true });
    }
  }

  async function loadLeaderboard() {
    try {
      S.leaderboard = await API.leaderboard(S.lbMetric, S.lbPeriod, 20);
      S.store?.saveCache("leaderboard", S.leaderboard);
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      toast(error.message || "Gagal memuat leaderboard.", "warn");
    }
    if (S.currentView === "challenges") renderRoute({ skipLoad: true });
  }

  async function loadProfile(userId) {
    S.loading = true;
    S.profileUserId = userId || null;
    try {
      S.profileView = await API.profile.get(userId || undefined);
    } catch (error) {
      if (isAuthError(error)) return handleAuthError(error);
      S.profileView = null;
      toast(error.message || "Gagal memuat profil.", "warn");
    } finally {
      S.loading = false;
      if (S.currentView === "profile") renderRoute({ skipLoad: true });
    }
  }

  /* ---------------------------------------------------------------------------
   * Routing and rendering
   * ------------------------------------------------------------------------- */

  function parseRoute() {
    const raw = location.hash.replace(/^#\/?/, "").trim();
    if (!raw) return { name: "dashboard", param: "" };
    const parts = raw.split("/").filter(Boolean);
    if (parts[0] === "activity") return { name: "activity", param: parts.slice(1).join("/") };
    if (parts[0] === "event") return { name: "event", param: parts.slice(1).join("/") };
    if (parts[0] === "routes" && parts[1] === "new") return { name: "route-builder", param: "" };
    if (parts[0] === "profile") return { name: "profile", param: parts[1] || "" };
    const known = ["dashboard", "record", "activities", "routes", "feed", "events", "challenges", "profile"];
    return known.includes(parts[0]) ? { name: parts[0], param: "" } : { name: "notfound", param: "" };
  }

  function navigate(hash) {
    const next = hash.startsWith("#") ? hash : `#/${hash}`;
    if (location.hash === next) {
      renderRoute();
      return;
    }
    location.hash = next;
  }

  async function renderRoute(options = {}) {
    if (!S.unlocked) return;
    if (S.currentView === "event") stopEventLive(true);
    const route = parseRoute();
    const token = ++S.routeToken;
    S.currentView = route.name === "notfound" ? "notfound" : route.name;
    destroyMaps();
    updateNav(route);
    updateCrumb(route);
    updateDocumentTitle(route);
    refreshLiveBar();
    if (!options.skipLoad) {
      window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
      const needsLoad = await ensureRouteData(route);
      if (!needsLoad || token !== S.routeToken) return;
    }
    renderView(route);
    afterRender(route);
  }

  async function ensureRouteData(route) {
    if (route.name === "dashboard") {
      if (!S.home || Date.now() - S.homeLoadedAt > 60000) await loadDashboard();
      else updateSidebar();
      return true;
    }
    if (route.name === "activities") {
      await loadActivities(true);
      return true;
    }
    if (route.name === "activity") {
      await loadActivityDetail(route.param);
      return true;
    }
    if (route.name === "routes") {
      await loadRoutes();
      return true;
    }
    if (route.name === "route-builder") {
      if (!S.builder) resetBuilder();
      return true;
    }
    if (route.name === "feed") {
      if (!S.feedLoaded) await loadFeed(true);
      if (!S.leaderboard) {
        try { S.leaderboard = await API.leaderboard("distance", "week", 8); } catch (e) { /* ignore */ }
      }
      return true;
    }
    if (route.name === "events") {
      await loadEvents(S.eventScope);
      return true;
    }
    if (route.name === "event") {
      await loadEventDetail(route.param);
      return true;
    }
    if (route.name === "challenges") {
      await loadChallenges(S.challengeScope);
      return true;
    }
    if (route.name === "profile") {
      if (route.param) {
        if (route.param !== S.user.id) await loadProfile(route.param);
        else {
          S.profileView = null;
          if (!S.home) await loadProfile(S.user.id);
        }
      } else {
        S.profileView = null;
        if (!S.home) await loadProfile(S.user.id);
      }
      return true;
    }
    return true;
  }

  function renderView(route) {
    const view = $("#rnView");
    if (!view) return;
    let html = "";
    S.loading = S.loading || false;
    if (S.loading && !hasRouteData(route)) html = Views.loadingState();
    else if (route.name === "dashboard") html = Views.dashboard(stateForView());
    else if (route.name === "record") html = Views.record(stateForView());
    else if (route.name === "activities") html = Views.activities(stateForView());
    else if (route.name === "activity") html = Views.activityDetail(stateForView());
    else if (route.name === "routes") html = Views.routes(stateForView());
    else if (route.name === "route-builder") html = Views.routeBuilder(stateForView());
    else if (route.name === "feed") html = Views.feed(stateForView());
    else if (route.name === "events") html = Views.events(stateForView());
    else if (route.name === "event") html = Views.eventDetail(stateForView());
    else if (route.name === "challenges") html = Views.challenges(stateForView());
    else if (route.name === "profile") {
      const target = route.param && route.param !== S.user.id ? S.profileView : null;
      html = Views.profile(stateForView(), target);
    } else html = Views.notFound();
    view.innerHTML = html;
    if (!S.loading) view.focus({ preventScroll: true });
  }

  function hasRouteData(route) {
    if (route.name === "dashboard") return !!S.home;
    if (route.name === "activities") return S.activities.length > 0;
    if (route.name === "activity") return !!S.activityDetail;
    if (route.name === "routes") return S.routes.length > 0;
    if (route.name === "feed") return S.feed.rows.length > 0 || S.feedLoaded;
    if (route.name === "events") return S.events.length > 0;
    if (route.name === "event") return !!S.eventDetail;
    if (route.name === "challenges") return S.challenges.length > 0;
    if (route.name === "profile") return true;
    return true;
  }

  function stateForView() {
    return {
      ...S,
      feedPreview: S.dashboardFeed,
      pendingCount: S.pendingCount,
    };
  }

  function afterRender(route) {
    if (route.name === "record") {
      if (S.tracking && ["recording", "paused", "preparing"].includes(S.tracking.status)) {
        initRecordMap();
        updateLiveUI(S.tracking, true);
      } else {
        bindRecordSetup();
        initRecordPreview();
      }
    }
    if (route.name === "activity") initActivityMap();
    if (route.name === "event") initEventDetail();
    if (route.name === "route-builder") {
      initBuilderMap();
      bindRouteBuilder();
    }
    if (route.name === "routes") bindRouteSearch();
    updateSidebar();
    updateProviderUI();
    refreshLiveBar();
  }

  function updateNav(route) {
    const name = route.name === "activity" ? "activities" : route.name === "route-builder" ? "routes" : route.name === "event" ? "events" : route.name;
    $$("[data-route]").forEach((button) => {
      const active = button.dataset.route === name;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function updateCrumb(route) {
    const labels = {
      dashboard: "Dashboard",
      record: "Mulai lari",
      activities: "Aktivitas",
      activity: "Detail aktivitas",
      routes: "Rute",
      "route-builder": "Route builder",
      feed: "Komunitas",
      events: "Event",
      event: "Detail event",
      challenges: "Tantangan",
      profile: "Profil",
      notfound: "Tidak ditemukan",
    };
    setText("#rnCrumb", labels[route.name] || "Runner");
  }

  function updateDocumentTitle(route) {
    const labels = {
      dashboard: "Dashboard",
      record: "Mulai lari",
      activities: "Aktivitas",
      activity: "Detail aktivitas",
      routes: "Rute",
      "route-builder": "Route builder",
      feed: "Komunitas",
      events: "Event",
      event: "Detail event",
      challenges: "Tantangan",
      profile: "Profil",
    };
    document.title = `${labels[route.name] || "Runner"} · Jetro Runner`;
  }

  /* ---------------------------------------------------------------------------
   * Maps
   * ------------------------------------------------------------------------- */

  function destroyMaps() {
    for (const key of Object.keys(S.maps)) {
      if (S.maps[key]) {
        try { S.maps[key].destroy(); } catch (e) { /* noop */ }
        S.maps[key] = null;
      }
    }
  }

  function selectedRecordProvider() {
    const checked = $('#rnStartForm input[name="provider"]:checked');
    if (checked) return checked.value;
    return S.selectedProvider || (S.selection && S.selection.providerId) || "browser";
  }

  function recordProviderAvailable(id) {
    if (!id) return false;
    if (id === "mock") return S.env !== "production";
    const probe = S.providerProbes[id];
    return !probe || probe.available !== false;
  }

  function recordLocationFresh(maxAgeMs = 45000) {
    return !!S.recordLocation && Date.now() - Number(S.recordLocation.at || 0) <= maxAgeMs;
  }

  function recordLocationMessage() {
    const accuracy = S.recordLocation && S.recordLocation.accuracyM != null
      ? ` · ±${Math.round(S.recordLocation.accuracyM)} m`
      : "";
    if (S.recordLocationStatus === "ready") return `Lokasi awal siap${accuracy}`;
    if (S.recordLocationStatus === "acquiring") return "Mencari lokasi GPS…";
    if (S.recordLocationStatus === "denied") return "Izin lokasi ditolak. Aktifkan izin situs, lalu coba lagi.";
    if (S.recordLocationStatus === "unavailable") return "GPS browser tidak tersedia di perangkat ini.";
    if (S.recordLocationStatus === "timeout" || S.recordLocationStatus === "error") {
      return S.recordLocationError || "GPS belum menemukan lokasi. Coba lagi.";
    }
    if (S.recordLocationStatus === "not-needed") {
      const provider = selectedRecordProvider();
      if (provider === "native") return "Native GPS akan mengunci posisi saat sesi dimulai.";
      if (provider === "mock") return "Mock tidak memakai lokasi asli.";
    }
    return "Menyiapkan lokasi awal…";
  }

  function updateRecordLocationUI() {
    const status = S.recordLocationStatus;
    const tone = ["denied", "unavailable", "timeout", "error"].includes(status)
      ? "error"
      : status === "ready"
        ? "ready"
        : "busy";
    const wrap = $("#rnStartLoc");
    if (wrap) wrap.className = `rn-start-loc is-${tone}`;
    setText("#rnStartLocLine", recordLocationMessage());
    setText("#rnStartLocDetail", recordLocationMessage());
    const retry = $("#rnStartLocRetry");
    if (retry) retry.hidden = tone !== "error";
    const provider = selectedRecordProvider();
    const needsLocation = provider === "browser";
    const start = $("#rnStartBtn");
    if (start) {
      start.disabled = !recordProviderAvailable(provider) || (needsLocation && status !== "ready");
      start.setAttribute("aria-busy", needsLocation && status === "acquiring" ? "true" : "false");
    }
  }

  function applyRecordLocation(location, shouldCenter = true) {
    const map = S.maps.start;
    if (!map || !location) return;
    map.setLocationMarker({
      lat: location.lat,
      lng: location.lng,
      accuracyM: location.accuracyM,
      label: "Kamu",
    });
    if (shouldCenter) {
      map.setView({ lat: location.lat, lng: location.lng }, Math.max(Number(map.zoom) || 14, 16));
    }
  }

  function requestRecordLocation(options = {}) {
    const provider = selectedRecordProvider();
    if (provider !== "browser") {
      S.recordLocationStatus = "not-needed";
      S.recordLocationError = "";
      updateRecordLocationUI();
      return Promise.resolve(false);
    }
    if (!options.force && recordLocationFresh()) {
      S.recordLocationStatus = "ready";
      applyRecordLocation(S.recordLocation, true);
      updateRecordLocationUI();
      return Promise.resolve(true);
    }
    if (S.recordLocationPromise) return S.recordLocationPromise;
    const geolocation = typeof navigator !== "undefined" ? navigator.geolocation : null;
    if (!geolocation) {
      S.recordLocationStatus = "unavailable";
      S.recordLocationError = "GPS browser tidak tersedia di perangkat ini.";
      updateRecordLocationUI();
      return Promise.resolve(false);
    }
    S.recordLocationStatus = "acquiring";
    S.recordLocationError = "";
    updateRecordLocationUI();
    S.recordLocationPromise = new Promise((resolve) => {
      const fail = (status, message) => {
        S.recordLocationPromise = null;
        S.recordLocationStatus = status;
        S.recordLocationError = message;
        updateRecordLocationUI();
        resolve(false);
      };
      try {
        geolocation.getCurrentPosition(
          (position) => {
            const coords = position && position.coords ? position.coords : {};
            const lat = Number(coords.latitude);
            const lng = Number(coords.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
              fail("error", "Koordinat GPS tidak valid. Coba lagi.");
              return;
            }
            S.recordLocationPromise = null;
            S.recordLocation = {
              lat,
              lng,
              accuracyM: Number.isFinite(Number(coords.accuracy)) ? Number(coords.accuracy) : null,
              at: Date.now(),
            };
            S.recordLocationStatus = selectedRecordProvider() === "browser" ? "ready" : "not-needed";
            S.recordLocationError = "";
            applyRecordLocation(S.recordLocation, true);
            updateRecordLocationUI();
            resolve(true);
          },
          (error) => {
            if (selectedRecordProvider() !== "browser") {
              S.recordLocationPromise = null;
              S.recordLocationStatus = "not-needed";
              updateRecordLocationUI();
              resolve(false);
              return;
            }
            const code = Number(error && error.code);
            if (code === 1) fail("denied", "Izin lokasi ditolak. Aktifkan izin situs, lalu coba lagi.");
            else if (code === 2) fail("unavailable", "Lokasi tidak tersedia. Pastikan GPS perangkat aktif.");
            else fail("timeout", "GPS belum menemukan lokasi. Coba lagi di area terbuka.");
          },
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }
        );
      } catch (error) {
        fail("error", error.message || "Lokasi belum bisa diambil. Coba lagi.");
      }
    });
    return S.recordLocationPromise;
  }

  function syncRecordLocationForProvider() {
    const provider = selectedRecordProvider();
    if (provider === "browser") {
      if (recordLocationFresh()) {
        S.recordLocationStatus = "ready";
        applyRecordLocation(S.recordLocation, true);
        updateRecordLocationUI();
      } else {
        requestRecordLocation();
      }
      return;
    }
    S.recordLocationStatus = "not-needed";
    S.recordLocationError = "";
    updateRecordLocationUI();
  }

  function ensureRecordLocation() {
    if (selectedRecordProvider() !== "browser") return Promise.resolve(true);
    if (recordLocationFresh()) {
      S.recordLocationStatus = "ready";
      applyRecordLocation(S.recordLocation, true);
      updateRecordLocationUI();
      return Promise.resolve(true);
    }
    return requestRecordLocation();
  }

  function initRecordPreview() {
    const container = $("#rnStartMap");
    if (!container) return;
    const location = S.recordLocation;
    S.maps.start = new MapLib.RunnerMap(container, {
      center: location ? { lat: location.lat, lng: location.lng } : DEFAULT_CENTER,
      zoom: location ? 16 : 14,
      interactive: true,
      showLocate: false,
    });
    if (location) applyRecordLocation(location, true);
    syncRecordLocationForProvider();
  }

  function initRecordMap() {
    const container = $("#rnRecordMap");
    if (!container || !S.tracking) return;
    const points = S.tracking.points || [];
    const last = points[points.length - 1];
    const preflight = S.recordLocation;
    const center = last
      ? { lat: last.lat, lng: last.lng }
      : preflight
        ? { lat: preflight.lat, lng: preflight.lng }
        : DEFAULT_CENTER;
    S.maps.record = new MapLib.RunnerMap(container, {
      center,
      zoom: preflight || last ? 16 : 15,
      interactive: true,
    });
    if (points.length > 1) S.maps.record.setRoute(points, { fit: false, markers: liveMarkers(points) });
    else if (last) S.maps.record.setMarkers([{ lat: last.lat, lng: last.lng, kind: "me", label: "Kamu" }]);
    else if (preflight) {
      S.maps.record.setLocationMarker({
        lat: preflight.lat,
        lng: preflight.lng,
        accuracyM: preflight.accuracyM,
        label: "Kamu",
      });
    }
    S.mapFollowAt = Date.now();
    S.mapFollowPauseUntil = 0;
    const pauseFollow = () => { S.mapFollowPauseUntil = Date.now() + 15000; };
    S.maps.record.root.addEventListener("pointerdown", pauseFollow);
    S.maps.record.root.addEventListener("wheel", pauseFollow, { passive: true });
  }

  function liveMarkers(points) {
    if (!points.length) return [];
    return [
      { lat: points[0].lat, lng: points[0].lng, kind: "start", label: "Start" },
      { lat: points[points.length - 1].lat, lng: points[points.length - 1].lng, kind: "me", label: "Kamu" },
    ];
  }

  function updateRecordMap(force = false) {
    const map = S.maps.record;
    const points = S.tracking ? S.tracking.points || [] : [];
    if (!map || !points.length) return;
    const last = points[points.length - 1];
    const now = Date.now();
    if (!force && now - S.mapFollowAt < 2500) return;
    S.mapFollowAt = now;
    if (map.locationMarker) map.setLocationMarker(null);
    if (points.length > 1) map.setRoute(points, { fit: false, markers: liveMarkers(points) });
    else map.setMarkers([{ lat: last.lat, lng: last.lng, kind: "me", label: "Kamu" }]);
    if (now >= Number(S.mapFollowPauseUntil || 0)) {
      map.setView({ lat: last.lat, lng: last.lng }, Math.max(Number(map.zoom) || 15, 16));
    }
  }

  function initActivityMap() {
    const container = $("#rnActivityMap");
    const data = S.activityDetail;
    if (!container || !data) return;
    const points = data.points && data.points.length ? data.points : Core.geoJSONToPoints(data.activity.route_geojson);
    const last = points[points.length - 1];
    S.maps.activity = new MapLib.RunnerMap(container, {
      center: last ? { lat: last.lat, lng: last.lng } : DEFAULT_CENTER,
      zoom: 15,
    });
    if (points.length >= 2) S.maps.activity.setRoute(points, { fit: true });
    else if (last) S.maps.activity.setMarkers([{ lat: last.lat, lng: last.lng, kind: "start", label: "Start" }]);
  }

  function initBuilderMap() {
    const container = $("#rnRouteBuilderMap");
    if (!container || !S.builder) return;
    const last = S.builder.waypoints[S.builder.waypoints.length - 1];
    S.maps.builder = new MapLib.RunnerMap(container, {
      center: last ? { lat: last.lat, lng: last.lng } : DEFAULT_CENTER,
      zoom: 15,
      interactive: true,
    });
    S.maps.builder.setClickHandler((point) => {
      if (!S.builder) return;
      S.builder.waypoints.push({ lat: point.lat, lng: point.lng });
      refreshBuilderMap(true);
      updateBuilderUI();
    });
    refreshBuilderMap(false);
  }

  function refreshBuilderMap(fit = false) {
    const map = S.maps.builder;
    if (!map || !S.builder) return;
    const points = S.builder.waypoints;
    const markers = points.map((p, i) => ({
      lat: p.lat,
      lng: p.lng,
      kind: "waypoint",
      number: i + 1,
    }));
    if (points.length >= 2) map.setRoute(points, { fit: fit || false, markers });
    else if (points.length === 1) {
      map.setMarkers([{ ...points[0], kind: "waypoint", number: 1 }]);
      if (fit) map.setView(points[0], 16);
    } else {
      map.setRoute([], { fit: false });
    }
  }

  /* ---------------------------------------------------------------------------
   * Live tracking UI
   * ------------------------------------------------------------------------- */

  function updateLiveUI(snapshot, force) {
    if (!snapshot) {
      refreshLiveBar();
      return;
    }
    const isPaused = snapshot.status === "paused";
    const distance = Number(snapshot.distanceM) || 0;
    const activeMs = Number(snapshot.activeMs) || 0;
    const pace = distance >= 50 ? Core.paceFromMs(activeMs, distance) : null;
    const current = snapshot.currentPaceSPerKm != null ? snapshot.currentPaceSPerKm : Core.currentPace(snapshot.points || []);
    setText("#rnLiveDistance", Core.formatDistance(distance));
    setText("#rnLiveDuration", Core.formatDuration(activeMs / 1000));
    setText("#rnLivePace", Core.formatPace(pace));
    setText("#rnLiveCurrentPace", Core.formatPace(current));
    setText("#rnLiveCalories", String(Core.caloriesFor(snapshot.activityType || "run", activeMs)));
    setText("#rnLiveElevation", String(Math.round(snapshot.elevationGainM || 0)));
    setText("#rnLivePoints", `${(snapshot.points || []).length} titik GPS`);
    setText("#rnLiveStatus", isPaused ? "Sesi dijeda. Tekan lanjutkan untuk meneruskan GPS." : "Merekam…");
    const pauseBtn = $('[data-action="record-pause"]');
    const resumeBtn = $('[data-action="record-resume"]');
    if (pauseBtn) pauseBtn.hidden = isPaused;
    if (resumeBtn) resumeBtn.hidden = !isPaused;
    const live = $(".rn-live");
    if (live) live.classList.toggle("is-paused", isPaused);
    const gps = snapshot.gpsState || "acquiring";
    const badge = $(".rn-badge-gps");
    if (badge) {
      badge.className = `rn-badge rn-badge-gps ${gps}`;
      const gpsLabel = {
        acquiring: "Mencari sinyal",
        active: "GPS aktif",
        weak: "Akurasi lemah",
        lost: "Sinyal hilang",
        denied: "Izin ditolak",
        unavailable: "GPS tidak tersedia",
      }[gps] || gps;
      badge.innerHTML = `<i></i>${esc(gpsLabel)}${snapshot.accuracyM != null ? ` · ±${Math.round(snapshot.accuracyM)} m` : ""}`;
    }
    updateRecordMap(!!force);
  }

  function refreshLiveBar() {
    const bar = $("#rnLiveBar");
    if (!bar) return;
    const live = S.tracking && ["recording", "paused", "preparing", "finishing"].includes(S.tracking.status);
    if (live) {
      if (S.currentView === "record") {
        bar.hidden = true;
        return;
      }
      bar.hidden = false;
      const status = S.tracking.status === "paused" ? "Dijeda" : "Merekam";
      setText("#rnLiveMeta", `${status} · ${Core.formatDistanceLabel(S.tracking.distanceM || 0, "km")} · ${Core.formatDuration((S.tracking.activeMs || 0) / 1000)}`);
      return;
    }
    if (S.recoveryPending) {
      bar.hidden = false;
      setText("#rnLiveMeta", "Sesi browser tersimpan, belum dilanjutkan");
      const button = $("#rnLiveOpen");
      if (button) button.textContent = "Pulihkan";
      return;
    }
    bar.hidden = true;
    const button = $("#rnLiveOpen");
    if (button) button.textContent = "Buka sesi";
  }

  async function startRun(form) {
    const providerInput = form.querySelector('input[name="provider"]:checked');
    const providerId = providerInput ? providerInput.value : "";
    if (!providerId) {
      toast("Pilih provider GPS terlebih dahulu.", "warn");
      return;
    }
    if (providerId === "browser") {
      const located = await ensureRecordLocation();
      if (!located) {
        toast(S.recordLocationError || "Lokasi awal belum ditemukan. Coba lagi.", "warn");
        return;
      }
    }
    const title = form.querySelector('[name="title"]')?.value.trim() || Core.sessionTitle(S.recordType);
    const visibility = form.querySelector('[name="visibility"]')?.value || "public";
    const mockScenario = form.querySelector('[name="mockScenario"]')?.value || S.prefs.mockScenario || "monas";
    const mockTimeScale = Number(form.querySelector('[name="mockTimeScale"]')?.value || S.prefs.mockTimeScale || 1);
    const options = { providerId, userId: S.user.id, activityType: S.recordType, title, visibility, mockScenario, mockTimeScale };

    const launch = async () => {
      closeDialog();
      try {
        const snapshot = await S.session.start(options);
        S.tracking = snapshot;
        S.pendingLocal = null;
        S.selectedProvider = providerId;
        S.prefs = S.store.setPrefs({ mockScenario, mockTimeScale, lastProvider: providerId });
        updateProviderUI();
        refreshLiveBar();
        navigate("record");
        renderRoute();
        toast(providerId === "mock" ? "Sesi mock dimulai. Ini data simulasi." : "Sesi dimulai. Mencari sinyal GPS.", "ok");
      } catch (error) {
        if (error.code === Tracking.ERROR_CODES.SESSION_EXISTS) {
          const hasActive = error.detail && error.detail.activeSession;
          openDialog({
            title: "Sudah ada sesi aktif",
            eyebrow: "SESI GANDA DICEGAH",
            body: `<p>Jetro Runner tidak menjalankan dua sesi GPS sekaligus. ${hasActive ? "Sesi native masih aktif dan bisa disambungkan kembali." : "Selesaikan sesi berjalan terlebih dahulu."}</p>`,
            actions: `<button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Tutup</button>
              ${hasActive ? `<button type="button" class="rn-btn rn-btn-primary" id="rnAttachNative">Sambungkan sesi native</button>` : ""}`,
            onMount: (dialog) => {
              $("#rnAttachNative", dialog)?.addEventListener("click", async () => {
                closeDialog();
                try {
                  const restored = await S.session.restore({ userId: S.user.id });
                  if (restored.kind === "native") {
                    S.tracking = restored.snapshot;
                    updateProviderUI();
                    navigate("record");
                    renderRoute();
                    toast("Sesi native disambungkan.", "ok");
                  }
                } catch (e) {
                  toast(e.message || "Gagal menyambungkan sesi.", "danger");
                }
              });
            },
          });
        } else {
          toast(error.message || "Gagal memulai sesi.", "danger");
        }
      }
    };

    if (providerId === "browser") {
      openDialog({
        title: "Browser GPS tidak merekam di background",
        eyebrow: "BATASAN WEB",
        body: `<p>Jika layar dikunci, tab ditutup, atau aplikasi lain dibuka, browser dapat menghentikan GPS. Rekaman titik yang sudah diterima tetap tersimpan di perangkat ini.</p>
          <div class="rn-alert rn-alert-warn"><b>Untuk lari dengan layar mati</b><p>Gunakan build native dengan bridge <code>window.JetroNativeTracking</code> yang valid.</p></div>
          <p class="rn-small rn-muted">Dengan melanjutkan, kamu memahami batasan ini dan tetap ingin memakai GPS browser.</p>`,
        actions: `<button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button>
          <button type="button" class="rn-btn rn-btn-primary" id="rnStartConfirm">Saya mengerti, mulai</button>`,
        onMount: (dialog) => {
          $("#rnStartConfirm", dialog)?.addEventListener("click", launch);
        },
      });
    } else if (providerId === "mock") {
      openDialog({
        title: "Mulai sesi mock?",
        eyebrow: "SIMULASI LOKAL",
        body: `<p>Mock menghasilkan titik GPS sintetis untuk pengujian UI. Data ini hanya tersimpan di simulasi lokal dan tidak dapat dikirim ke database production.</p>`,
        actions: `<button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button>
          <button type="button" class="rn-btn rn-btn-primary" id="rnStartConfirm">Mulai mock</button>`,
        onMount: (dialog) => {
          $("#rnStartConfirm", dialog)?.addEventListener("click", launch);
        },
      });
    } else {
      await launch();
    }
  }

  function openFinishDialog() {
    if (!S.tracking) return;
    const t = S.tracking;
    const distance = Number(t.distanceM) || 0;
    const hasPoints = (t.points || []).length > 0;
    openDialog({
      title: "Selesaikan sesi?",
      eyebrow: "SIMPAN AKTIVITAS",
      body: `${!hasPoints ? `<div class="rn-alert rn-alert-warn"><b>Belum ada titik GPS.</b><p>Aktivitas tetap bisa disimpan sebagai catatan 0 km, tetapi tidak akan punya rute.</p></div>` : ""}
        <div class="rn-dialog-stats">
          <div><span>Jarak</span><b>${esc(Core.formatDistanceLabel(distance, "km"))}</b></div>
          <div><span>Durasi aktif</span><b>${esc(Core.formatDuration((t.activeMs || 0) / 1000))}</b></div>
          <div><span>Titik</span><b>${(t.points || []).length}</b></div>
        </div>
        <form id="rnFinishForm" class="rn-dialog-form">
          <div class="rn-field"><label for="rnFinishTitle">Judul</label><input id="rnFinishTitle" name="title" maxlength="120" value="${esc(t.title || "")}" required></div>
          <div class="rn-field"><label for="rnFinishCaption">Caption (opsional)</label><textarea id="rnFinishCaption" name="caption" maxlength="500" rows="2" placeholder="Bagaimana sesi ini?"></textarea></div>
          <div class="rn-field"><label for="rnFinishVisibility">Visibilitas</label><select id="rnFinishVisibility" name="visibility"><option value="public">Publik ke anggota Jetro</option><option value="private" ${t.visibility === "private" ? "selected" : ""}>Privat</option></select></div>
          <div class="rn-finish-actions">
            <button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Kembali</button>
            <button type="submit" class="rn-btn rn-btn-primary">Simpan &amp; sinkronkan</button>
          </div>
        </form>`,
      actions: "",
      onMount: (dialog) => {
        $("#rnFinishForm", dialog)?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const submit = form.querySelector('button[type="submit"]');
          if (submit) { submit.disabled = true; submit.textContent = "Menyimpan…"; }
          try {
            const item = await S.session.finish({
              title: form.querySelector('[name="title"]')?.value.trim() || t.title,
              caption: form.querySelector('[name="caption"]')?.value.trim() || "",
              visibility: form.querySelector('[name="visibility"]')?.value || "public",
            });
            closeDialog();
            S.tracking = null;
            S.pendingActivity = item;
            refreshPendingCount();
            refreshLiveBar();
            if (item.syncOwner === "web" && navigator.onLine) {
              await syncOutbox({ silent: true });
            }
            const cloudId = S.store.cloudIdFor(item.clientId);
            toast(item.syncOwner === "native" ? "Aktivitas disimpan. Native akan menyinkronkan." : "Aktivitas disimpan.", "ok");
            if (cloudId) {
              S.pendingActivity = null;
              navigate(`activity/${cloudId}`);
            } else {
              navigate(`activity/local:${item.clientId}`);
            }
            renderRoute();
          } catch (error) {
            if (submit) { submit.disabled = false; submit.textContent = "Simpan & sinkronkan"; }
            toast(error.message || "Gagal menyimpan aktivitas.", "danger");
          }
        });
      },
    });
  }

  async function cancelRun() {
    if (!S.tracking) return;
    confirmDialog({
      title: "Batalkan sesi?",
      message: "Semua titik GPS sesi ini akan dibuang dan tidak bisa dipulihkan.",
      confirmLabel: "Buang sesi",
      danger: true,
      onConfirm: async () => {
        closeDialog();
        try {
          await S.session.cancel();
          S.tracking = null;
          refreshLiveBar();
          toast("Sesi dibatalkan.", "ok");
          navigate("dashboard");
          renderRoute();
        } catch (error) {
          toast(error.message || "Gagal membatalkan sesi.", "danger");
        }
      },
    });
  }

  async function syncOutbox(options = {}) {
    if (!S.session) return { synced: 0, failed: 0, remaining: 0 };
    if (!navigator.onLine) {
      if (!options.silent) toast("Offline. Aktivitas tetap tersimpan lokal.", "warn");
      return { synced: 0, failed: 0, remaining: S.store.listOutbox().length };
    }
    const currentLocal = parseRoute().name === "activity" && parseRoute().param.startsWith("local:")
      ? parseRoute().param.slice("local:".length)
      : null;
    const result = await S.session.syncOutbox(API);
    S.pendingCount = S.store.listOutbox().length;
    if (result.synced > 0) {
      toast(`${result.synced} aktivitas tersinkron.`, "ok");
      if (currentLocal) {
        const cloudId = S.store.cloudIdFor(currentLocal);
        if (cloudId) {
          S.pendingActivity = null;
          navigate(`activity/${cloudId}`);
          return result;
        }
      }
      if (S.currentView === "dashboard" || S.currentView === "activities" || S.currentView === "feed") {
        renderRoute({ skipLoad: true });
      }
    } else if (result.failed > 0 && !options.silent) {
      toast("Sinkronisasi gagal. Akan dicoba lagi.", "warn");
    } else if (result.remaining === 0 && !options.silent) {
      toast("Semua aktivitas sudah tersinkron.", "ok");
    }
    refreshLiveBar();
    return result;
  }

  function startSyncLoop() {
    if (S.syncTimer) clearInterval(S.syncTimer);
    S.syncTimer = setInterval(() => {
      if (navigator.onLine && S.store && S.store.listOutbox().length && !S.session.syncing) {
        syncOutbox({ silent: true });
      }
    }, 45000);
  }

  /* ---------------------------------------------------------------------------
   * Dashboard/sidebar UI
   * ------------------------------------------------------------------------- */

  function updateSidebar() {
    if (!S.home) {
      setText("#rnSideGoal", "—");
      return;
    }
    const home = S.home;
    const goal = Number(home.profile.weekly_goal_km) || 20;
    const km = (Number(home.stats.week_distance_m) || 0) / 1000;
    const pct = Math.min(100, Math.round((km / goal) * 100));
    setText("#rnSideGoal", `${Core.formatDistance(home.stats.week_distance_m || 0)} / ${String(goal).replace(/\.0$/, "")} km`);
    const bar = $("#rnSideGoalBar");
    if (bar) bar.style.width = `${pct}%`;
    setText("#rnSideGoalCopy", pct >= 100 ? "Target minggu ini tercapai." : `${Core.formatDistance(Math.max(0, goal * 1000 - (home.stats.week_distance_m || 0)))} km lagi menuju target.`);
    const side = $("#rnSideProvider");
    if (side) {
      side.innerHTML = `<span class="rn-dot ${S.tracking ? "is-live" : ""}"></span><span>${esc(providerSummary())}</span>`;
    }
  }

  function providerSummary() {
    if (S.tracking) {
      return `${Tracking.getProviderLabel(S.tracking.provider)} · ${S.tracking.status}`;
    }
    if (S.selection && S.selection.mode === "native-missing") return "Native bridge belum tersedia";
    if (S.selection && S.selection.providerId) return Tracking.getProviderLabel(S.selection.providerId);
    return S.providerLabel || "GPS belum siap";
  }

  function updateProviderUI() {
    const active = S.tracking ? S.tracking.provider : (S.selection ? S.selection.providerId : null);
    const badge = $("#rnProviderBadge");
    const label = $("#rnProviderLabel");
    if (label) label.textContent = active ? Tracking.getProviderLabel(active).replace(" (lokal)", "") : "GPS belum siap";
    if (badge) {
      badge.classList.remove("is-browser", "is-native", "is-mock", "is-offline");
      if (active === "native") badge.classList.add("is-native");
      else if (active === "mock") badge.classList.add("is-mock");
      else if (active === "browser") badge.classList.add("is-browser");
      else badge.classList.add("is-offline");
    }
    const top = $("#rnTopStatus");
    if (top) {
      let text = "Siap";
      let cls = "";
      if (S.tracking) {
        text = S.tracking.status === "paused" ? "Sesi dijeda" : `Merekam · ${Core.formatDistance(S.tracking.distanceM || 0)} km`;
        cls = S.tracking.status === "paused" ? "is-warn" : "is-live";
      } else if (S.offline) {
        text = "Offline";
        cls = "is-warn";
      } else if (S.selection && S.selection.mode === "native-missing") {
        text = "Native GPS belum tersedia";
        cls = "is-warn";
      }
      top.className = `rn-top-status ${cls}`;
      top.innerHTML = `<span class="rn-dot"></span><span>${esc(text)}</span>`;
    }
    updateSidebarProvider();
  }

  function updateSidebarProvider() {
    const side = $("#rnSideProvider");
    if (!side) return;
    const live = !!S.tracking;
    side.innerHTML = `<span class="rn-dot ${live ? "is-live" : ""}"></span><span>${esc(providerSummary())}</span>`;
  }

  /* ---------------------------------------------------------------------------
   * Dialog helpers
   * ------------------------------------------------------------------------- */

  function openDialog({ title, eyebrow = "JETRO RUNNER", body = "", actions = "", onMount = null, wide = false }) {
    const dialog = $("#rnDialog");
    if (!dialog) return null;
    setText("#rnDialogTitle", title || "Jetro Runner");
    setText("#rnDialogEyebrow", eyebrow);
    const bodyEl = $("#rnDialogBody");
    const actionsEl = $("#rnDialogActions");
    if (bodyEl) bodyEl.innerHTML = body;
    if (actionsEl) actionsEl.innerHTML = actions;
    dialog.classList.toggle("is-wide", !!wide);
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    document.body.classList.add("rn-dialog-open");
    setTimeout(() => {
      const focusable = dialog.querySelector("input, textarea, select, button:not([data-dialog-close])");
      if (focusable) focusable.focus({ preventScroll: true });
    }, 30);
    if (onMount) onMount(dialog);
    return dialog;
  }

  function closeDialog() {
    const dialog = $("#rnDialog");
    if (!dialog) return;
    if (S.maps.dialog) {
      try { S.maps.dialog.destroy(); } catch (e) { /* noop */ }
      S.maps.dialog = null;
    }
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
    document.body.classList.remove("rn-dialog-open");
  }

  function confirmDialog({ title, message, confirmLabel = "Ya", danger = false, onConfirm }) {
    openDialog({
      title,
      eyebrow: "KONFIRMASI",
      body: `<p>${esc(message)}</p>`,
      actions: `<button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button>
        <button type="button" class="rn-btn ${danger ? "rn-btn-danger" : "rn-btn-primary"}" id="rnConfirmAction">${esc(confirmLabel)}</button>`,
      onMount: (dialog) => {
        $("#rnConfirmAction", dialog)?.addEventListener("click", async () => {
          const button = $("#rnConfirmAction", dialog);
          if (button) button.disabled = true;
          try { await onConfirm(); } catch (error) { toast(error.message || "Aksi gagal.", "danger"); }
        });
      },
    });
  }

  /* ---------------------------------------------------------------------------
   * Action dialogs/actions
   * ------------------------------------------------------------------------- */

  function copyText(text) {
    if (!text) return Promise.resolve(false);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    }
    try {
      const input = document.createElement("input");
      input.value = text;
      document.body.appendChild(input);
      input.select();
      const ok = document.execCommand("copy");
      input.remove();
      return Promise.resolve(ok);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function absoluteShareUrl(share) {
    if (!share || !share.path) return "";
    try { return new URL(share.path, location.href).href; }
    catch (e) { return ""; }
  }

  async function openShareCard(id) {
    const detail = S.activityDetail;
    if (!detail || !detail.is_owner) {
      toast("Hanya pemilik aktivitas yang bisa membuat link publik.", "warn");
      return;
    }
    if (!window.RunnerShareCard) {
      toast("Modul kartu belum termuat. Muat ulang halaman.", "danger");
      return;
    }
    let share;
    try {
      share = await API.activities.share(id, "status");
    } catch (error) {
      toast(error.message || "Gagal memeriksa link publik.", "danger");
      return;
    }
    const activity = { ...detail.activity, name: S.user.name };
    let format = "portrait";
    let shareState = share;
    let canvas = null;
    let busy = false;

    openDialog({
      title: "Kartu & link publik",
      eyebrow: "BAGIKAN AKTIVITAS",
      wide: true,
      body: `<div class="rn-share-dialog">
        <div class="rn-share-preview-wrap">
          <div class="rn-share-preview" id="rnSharePreview"></div>
        </div>
        <div class="rn-share-side">
          <div class="rn-share-status" id="rnShareStatus"></div>
          <div class="rn-share-link-box" id="rnShareLinkBox" hidden>
            <label for="rnShareLink">Link publik</label>
            <div class="rn-share-link-row">
              <input id="rnShareLink" type="text" readonly>
              <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" id="rnShareCopy">Salin</button>
            </div>
            <div class="rn-share-link-actions">
              <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" id="rnShareOpen">Buka link</button>
              <button type="button" class="rn-btn rn-btn-danger-soft rn-btn-sm" id="rnShareDisable">Nonaktifkan</button>
            </div>
          </div>
          <div class="rn-share-enable-box" id="rnShareEnableBox">
            <b>Bagikan ke siapa saja.</b>
            <p>Link publik dapat dibuka tanpa login, lengkap dengan rute dan replay. Hanya aktivitas ini yang terbuka; data lain tetap privat.</p>
            ${activity.visibility === "private" ? `<p><strong>Catatan:</strong> aktivitas ini privat di komunitas. Link publik tetap akan membuka detail, rute, dan replay untuk siapa pun yang memiliki link sampai kamu menonaktifkannya.</p>` : ""}
            <button type="button" class="rn-btn rn-btn-primary rn-btn-sm" id="rnShareEnable">Aktifkan link publik</button>
          </div>
          <div class="rn-share-format">
            <span>Format gambar</span>
            <div class="rn-segments rn-segments-small">
              <button type="button" class="is-active" data-share-format="portrait">4:5 Feed</button>
              <button type="button" data-share-format="square">1:1</button>
              <button type="button" data-share-format="story">9:16 Story</button>
            </div>
          </div>
          <div class="rn-share-downloads">
            <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" id="rnShareDownload">Unduh PNG</button>
            <button type="button" class="rn-btn rn-btn-primary rn-btn-sm" id="rnShareNative">Bagikan</button>
          </div>
          <p class="rn-small rn-muted">Di ponsel, tombol Bagikan membuka share sheet perangkat: pilih Instagram, WhatsApp, atau aplikasi lain. Di desktop, unduh PNG lalu unggah manual. Link publik tetap bisa disalin terpisah.</p>
        </div>
      </div>`,
      onMount: (dialog) => {
        const preview = $("#rnSharePreview", dialog);
        const status = $("#rnShareStatus", dialog);
        const linkBox = $("#rnShareLinkBox", dialog);
        const linkInput = $("#rnShareLink", dialog);
        const enableBox = $("#rnShareEnableBox", dialog);
        const publicUrl = () => absoluteShareUrl(shareState);

        const renderCard = () => {
          try {
            const next = window.RunnerShareCard.render({
              activity,
              format,
              url: publicUrl(),
            });
            next.id = "rnShareCanvas";
            next.className = "rn-share-canvas";
            const old = $("#rnShareCanvas", dialog);
            if (old) old.replaceWith(next);
            else preview.appendChild(next);
            canvas = next;
          } catch (error) {
            preview.innerHTML = `<div class="rn-alert rn-alert-warn"><b>Kartu gagal dibuat.</b><p>${esc(error.message)}</p></div>`;
          }
        };

        const updateShareUI = () => {
          const url = publicUrl();
          const active = !!shareState.enabled;
          if (status) {
            status.className = `rn-share-status ${active ? "is-on" : ""}`;
            status.innerHTML = active
              ? `<span class="rn-dot"></span><b>Link publik aktif</b><small>${esc(Core.formatDate(shareState.shared_at || new Date()))}</small>`
              : `<span class="rn-dot"></span><b>Link publik nonaktif</b><small>Hanya kamu yang bisa membuka aktivitas ini.</small>`;
          }
          if (linkBox) linkBox.hidden = !active;
          if (enableBox) enableBox.hidden = active;
          if (linkInput) linkInput.value = url;
          const native = $("#rnShareNative", dialog);
          if (native) native.textContent = active ? "Bagikan" : "Bagikan gambar";
        };

        const enable = async () => {
          if (busy) return;
          busy = true;
          try {
            shareState = await API.activities.share(id, "enable");
            updateShareUI();
            renderCard();
            toast("Link publik aktif. Siapa pun dengan link bisa melihat aktivitas.", "ok");
          } catch (error) {
            toast(error.message || "Gagal membuat link publik.", "danger");
          } finally { busy = false; }
        };

        const disable = () => {
          confirmDialog({
            title: "Nonaktifkan link publik?",
            message: "Link lama akan langsung berhenti bekerja. Kartu PNG yang sudah diunduh tetap ada di perangkat orang lain.",
            confirmLabel: "Nonaktifkan",
            danger: true,
            onConfirm: async () => {
              try {
                shareState = await API.activities.share(id, "disable");
                closeDialog();
                toast("Link publik dinonaktifkan.", "ok");
                openShareCard(id);
              } catch (error) {
                toast(error.message || "Gagal menonaktifkan link.", "danger");
              }
            },
          });
        };

        const download = async () => {
          try {
            await window.RunnerShareCard.download(canvas, activity, format);
            toast("PNG diunduh. Unggah ke Instagram atau aplikasi lain.", "ok");
          } catch (error) {
            toast(error.message || "Gagal mengunduh PNG.", "danger");
          }
        };

        const shareNative = async () => {
          const result = await window.RunnerShareCard.share(canvas, {
            activity,
            format,
            title: `${activity.title} · Jetro Runner`,
            text: publicUrl()
              ? "Lihat rute dan replay lari ini di Jetro Runner."
              : "Aktivitas lari saya di Jetro Runner.",
            url: publicUrl() || undefined,
          });
          if (result === "unsupported") {
            await download();
            toast("Share sheet tidak tersedia; PNG diunduh.", "warn");
          } else if (result === "failed") {
            toast("Gagal membuka share sheet. Coba unduh PNG.", "warn");
          }
        };

        $$("[data-share-format]", dialog).forEach((button) => {
          button.addEventListener("click", () => {
            format = button.dataset.shareFormat;
            $$("[data-share-format]", dialog).forEach((b) => b.classList.toggle("is-active", b === button));
            renderCard();
          });
        });
        $("#rnShareEnable", dialog)?.addEventListener("click", enable);
        $("#rnShareDisable", dialog)?.addEventListener("click", disable);
        $("#rnShareDownload", dialog)?.addEventListener("click", download);
        $("#rnShareNative", dialog)?.addEventListener("click", shareNative);
        $("#rnShareCopy", dialog)?.addEventListener("click", async () => {
          const ok = await copyText(publicUrl());
          toast(ok ? "Link publik disalin." : "Salin manual dari kolom link.", ok ? "ok" : "warn");
        });
        $("#rnShareOpen", dialog)?.addEventListener("click", () => {
          const url = publicUrl();
          if (url) window.open(url, "_blank", "noopener");
        });

        updateShareUI();
        renderCard();
      },
    });
  }

  async function shareActivity(id) {    const activity = S.activityDetail && S.activityDetail.activity;
    openDialog({
      title: "Bagikan ke komunitas",
      eyebrow: "POSTINGAN",
      body: `<form id="rnShareForm" class="rn-dialog-form">
        <p>Aktivitas <b>${esc(activity?.title || "ini")}</b> akan tampil di feed anggota Jetro yang disetujui.</p>
        <div class="rn-field"><label for="rnShareTitle">Judul (opsional)</label><input id="rnShareTitle" name="title" maxlength="120" value="${esc(activity?.title || "")}"></div>
        <div class="rn-field"><label for="rnShareCaption">Caption</label><textarea id="rnShareCaption" name="caption" maxlength="800" rows="3" placeholder="Ceritakan sesi ini…"></textarea></div>
        <div class="rn-field"><label for="rnShareVisibility">Visibilitas</label><select id="rnShareVisibility" name="visibility"><option value="public">Publik ke anggota Jetro</option><option value="private">Hanya saya &amp; feed pribadi</option></select></div>
        <div class="rn-finish-actions"><button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button><button type="submit" class="rn-btn rn-btn-primary">Bagikan</button></div>
      </form>`,
      onMount: (dialog) => {
        $("#rnShareForm", dialog)?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = true;
          try {
            await API.feed.post({
              activityId: id,
              title: form.querySelector('[name="title"]')?.value || "",
              body: form.querySelector('[name="caption"]')?.value || "",
              visibility: form.querySelector('[name="visibility"]')?.value || "public",
            });
            closeDialog();
            if (S.activityDetail) S.activityDetail.activity.post_id = "shared";
            toast("Aktivitas dibagikan ke feed.", "ok");
            S.feedLoaded = false;
            renderRoute({ skipLoad: true });
          } catch (error) {
            if (submit) submit.disabled = false;
            toast(error.message || "Gagal membagikan.", "danger");
          }
        });
      },
    });
  }

  function deleteActivity(id) {
    confirmDialog({
      title: "Hapus aktivitas?",
      message: "Aktivitas, titik GPS, dan postingan terkait akan dihapus permanen.",
      confirmLabel: "Hapus",
      danger: true,
      onConfirm: async () => {
        await API.activities.remove(id);
        closeDialog();
        toast("Aktivitas dihapus.", "ok");
        S.activities = S.activities.filter((a) => a.id !== id);
        S.home = null;
        navigate("activities");
        renderRoute();
      },
    });
  }

  async function openPostComposer() {
    let activities = S.activities;
    try {
      if (!activities.length) {
        const result = await API.activities.list({ limit: 20 });
        activities = result.rows || [];
      }
    } catch (error) { /* text post still works */ }
    const candidates = activities.filter((a) => !a.post_id && !String(a.id).startsWith("local:"));
    openDialog({
      title: "Buat postingan",
      eyebrow: "KOMUNITAS",
      body: `<form id="rnPostForm" class="rn-dialog-form">
        <div class="rn-field"><label for="rnPostBody">Cerita / caption</label><textarea id="rnPostBody" name="body" maxlength="800" rows="4" placeholder="Apa yang kamu lakukan hari ini?"></textarea></div>
        <div class="rn-field"><label for="rnPostActivity">Lampirkan aktivitas (opsional)</label>
          <select id="rnPostActivity" name="activityId"><option value="">Tanpa aktivitas</option>${candidates.map((a) => `<option value="${esc(a.id)}">${esc(a.title)} · ${esc(Core.formatDistance(a.distance_m))} km · ${esc(Core.formatDateTime(a.started_at))}</option>`).join("")}</select>
        </div>
        <div class="rn-field"><label for="rnPostVisibility">Visibilitas</label><select id="rnPostVisibility" name="visibility"><option value="public">Publik ke anggota Jetro</option><option value="private">Privat</option></select></div>
        <div class="rn-finish-actions"><button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button><button type="submit" class="rn-btn rn-btn-primary">Posting</button></div>
      </form>`,
      onMount: (dialog) => {
        $("#rnPostForm", dialog)?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const body = form.querySelector('[name="body"]')?.value.trim() || "";
          const activityId = form.querySelector('[name="activityId"]')?.value || null;
          if (!body && !activityId) {
            toast("Tulis cerita atau lampirkan aktivitas.", "warn");
            return;
          }
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = true;
          try {
            await API.feed.post({
              activityId,
              body,
              visibility: form.querySelector('[name="visibility"]')?.value || "public",
            });
            closeDialog();
            toast("Postingan dibuat.", "ok");
            S.activities = [];
            await loadFeed(true);
          } catch (error) {
            if (submit) submit.disabled = false;
            toast(error.message || "Gagal membuat postingan.", "danger");
          }
        });
      },
    });
  }

  async function openEventCreate(prefill = {}) {
    let routes = S.routes || [];
    if (!routes.length) {
      try {
        const result = await API.routes.list({ limit: 60 });
        routes = result.rows || [];
        S.routes = routes;
      } catch (error) { /* the form still works without a route */ }
    }
    const route = prefill.route || routes.find((r) => r.id === prefill.routeId) || null;
    const startPoint = route && Array.isArray(route.waypoints) ? route.waypoints[0] : null;
    const start = prefill.start || nextWeekdayDate(6, 6, 0);
    const end = new Date(start.getTime() + 90 * 60000);
    const title = prefill.title || (route ? `Event ${route.name}` : "");
    const description = prefill.description != null ? prefill.description : (route ? route.description || "" : "");
    const distanceKm = route ? (Number(route.distance_m || 0) / 1000).toFixed(1) : "5";
    const meetLabel = prefill.meetLabel || (route ? `${route.name} — Start` : "");
    const meetLat = prefill.meetLat != null ? prefill.meetLat : (startPoint ? startPoint.lat : -6.1754);
    const meetLng = prefill.meetLng != null ? prefill.meetLng : (startPoint ? startPoint.lng : 106.8272);
    const routeOptions = routes.map((r) => `<option value="${esc(r.id)}" ${route && route.id === r.id ? "selected" : ""}>${esc(r.name)} · ${esc(Core.formatDistanceLabel(r.distance_m || 0, "km"))}</option>`).join("");
    openDialog({
      title: "Buat event lari",
      eyebrow: "EVENT",
      body: `<form id="rnEventForm" class="rn-dialog-form">
        <div class="rn-field"><label for="rnEventTitle">Judul</label><input id="rnEventTitle" name="title" maxlength="140" required placeholder="Senin Morning Run" value="${esc(title)}"></div>
        <div class="rn-field"><label for="rnEventRoute">Rute (opsional)</label><select id="rnEventRoute" name="route_id"><option value="">Tanpa rute</option>${routeOptions}</select></div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnEventType">Jenis</label><select id="rnEventType" name="event_type"><option value="group_run">Group run</option><option value="training">Training</option><option value="race">Race</option><option value="meetup">Meetup</option></select></div>
          <div class="rn-field"><label for="rnEventDistance">Jarak (km)</label><input id="rnEventDistance" name="distance_km" type="number" min="0" step="0.1" value="${esc(distanceKm)}"></div>
        </div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnEventStart">Mulai</label><input id="rnEventStart" name="starts_at" type="datetime-local" value="${localDateTimeValue(start)}" required></div>
          <div class="rn-field"><label for="rnEventEnd">Selesai</label><input id="rnEventEnd" name="ends_at" type="datetime-local" value="${localDateTimeValue(end)}"></div>
        </div>
        <div class="rn-field"><label for="rnEventMeet">Titik temu</label><input id="rnEventMeet" name="meet_label" maxlength="200" placeholder="Monas, Jakarta Pusat" value="${esc(meetLabel)}"></div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnEventLat">Latitude</label><input id="rnEventLat" name="meet_lat" type="number" step="0.000001" value="${esc(String(meetLat))}"></div>
          <div class="rn-field"><label for="rnEventLng">Longitude</label><input id="rnEventLng" name="meet_lng" type="number" step="0.000001" value="${esc(String(meetLng))}"></div>
        </div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnEventCapacity">Kuota (0 = tanpa batas)</label><input id="rnEventCapacity" name="capacity" type="number" min="0" max="10000" value="30"></div>
          <div class="rn-field"><label for="rnEventVisibility">Visibilitas</label><select id="rnEventVisibility" name="visibility"><option value="public">Publik</option><option value="private">Privat</option></select></div>
        </div>
        <div class="rn-field"><label for="rnEventDesc">Deskripsi</label><textarea id="rnEventDesc" name="description" maxlength="1200" rows="3" placeholder="Pace, titik kumpul, perlengkapan…">${esc(description)}</textarea></div>
        <div class="rn-finish-actions"><button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button><button type="submit" class="rn-btn rn-btn-primary">Simpan event</button></div>
      </form>`,
      onMount: (dialog) => {
        const form = $("#rnEventForm", dialog);
        const routeMap = new Map(routes.map((r) => [r.id, r]));
        $("#rnEventRoute", dialog)?.addEventListener("change", (event) => {
          const r = routeMap.get(event.target.value);
          if (!r) return;
          const titleInput = $("#rnEventTitle", dialog);
          const distance = $("#rnEventDistance", dialog);
          const meet = $("#rnEventMeet", dialog);
          if (titleInput && !titleInput.value.trim()) titleInput.value = `Event ${r.name}`;
          if (distance) distance.value = (Number(r.distance_m || 0) / 1000).toFixed(1);
          if (meet && !meet.value.trim()) meet.value = `${r.name} — Start`;
          const wp = r.waypoints && r.waypoints[0];
          if (wp) {
            const lat = $("#rnEventLat", dialog);
            const lng = $("#rnEventLng", dialog);
            if (lat) lat.value = wp.lat;
            if (lng) lng.value = wp.lng;
          }
        });
        form?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = true;
          try {
            const startsAt = new Date(form.querySelector('[name="starts_at"]')?.value || "");
            const endsAt = form.querySelector('[name="ends_at"]')?.value
              ? new Date(form.querySelector('[name="ends_at"]')?.value)
              : null;
            if (Number.isNaN(startsAt.getTime())) throw new Error("Waktu mulai tidak valid.");
            const result = await API.events.save({
              title: form.querySelector('[name="title"]')?.value || "",
              description: form.querySelector('[name="description"]')?.value || "",
              event_type: form.querySelector('[name="event_type"]')?.value || "group_run",
              starts_at: startsAt.toISOString(),
              ends_at: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt.toISOString() : "",
              meet_label: form.querySelector('[name="meet_label"]')?.value || "",
              meet_lat: Number(form.querySelector('[name="meet_lat"]')?.value || 0) || null,
              meet_lng: Number(form.querySelector('[name="meet_lng"]')?.value || 0) || null,
              distance_m: Math.round(Number(form.querySelector('[name="distance_km"]')?.value || 0) * 1000),
              route_id: form.querySelector('[name="route_id"]')?.value || null,
              capacity: Number(form.querySelector('[name="capacity"]')?.value || 0),
              visibility: form.querySelector('[name="visibility"]')?.value || "public",
            });
            closeDialog();
            toast("Event dibuat.", "ok");
            S.events = [];
            const eventId = result && result.event ? result.event.id : null;
            if (eventId) {
              navigate(`event/${eventId}`);
              renderRoute();
            } else {
              await loadEvents(S.eventScope);
            }
          } catch (error) {
            if (submit) submit.disabled = false;
            toast(error.message || "Gagal membuat event.", "danger");
          }
        });
      },
    });
  }

  async function openChallengeCreate() {
    const now = new Date();
    const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, "0")}-${String(endDate.getDate()).padStart(2, "0")}`;
    openDialog({
      title: "Buat tantangan",
      eyebrow: "TANTANGAN",
      body: `<form id="rnChallengeForm" class="rn-dialog-form">
        <div class="rn-field"><label for="rnChTitle">Judul</label><input id="rnChTitle" name="title" maxlength="140" required placeholder="Road to 50K"></div>
        <div class="rn-field"><label for="rnChDesc">Deskripsi</label><textarea id="rnChDesc" name="description" maxlength="1000" rows="2" placeholder="Aturan, semangat, atau hadiah kecil…"></textarea></div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnChMetric">Metrik</label><select id="rnChMetric" name="metric"><option value="distance">Jarak (km)</option><option value="duration">Durasi (jam)</option><option value="activities">Jumlah aktivitas</option><option value="elevation">Elevasi (m)</option></select></div>
          <div class="rn-field"><label for="rnChTarget">Target</label><input id="rnChTarget" name="target" type="number" min="0.01" step="0.01" value="50" required></div>
        </div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnChStart">Mulai</label><input id="rnChStart" name="starts_on" type="date" value="${start}" required></div>
          <div class="rn-field"><label for="rnChEnd">Selesai</label><input id="rnChEnd" name="ends_on" type="date" value="${end}" required></div>
        </div>
        <div class="rn-field"><label for="rnChVisibility">Visibilitas</label><select id="rnChVisibility" name="visibility"><option value="public">Publik</option><option value="private">Privat</option></select></div>
        <div class="rn-finish-actions"><button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button><button type="submit" class="rn-btn rn-btn-primary">Simpan tantangan</button></div>
      </form>`,
      onMount: (dialog) => {
        $("#rnChallengeForm", dialog)?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = true;
          try {
            await API.challenges.save({
              title: form.querySelector('[name="title"]')?.value || "",
              description: form.querySelector('[name="description"]')?.value || "",
              metric: form.querySelector('[name="metric"]')?.value || "distance",
              target: Number(form.querySelector('[name="target"]')?.value || 0),
              starts_on: form.querySelector('[name="starts_on"]')?.value || "",
              ends_on: form.querySelector('[name="ends_on"]')?.value || "",
              visibility: form.querySelector('[name="visibility"]')?.value || "public",
            });
            closeDialog();
            toast("Tantangan dibuat.", "ok");
            await loadChallenges(S.challengeScope);
          } catch (error) {
            if (submit) submit.disabled = false;
            toast(error.message || "Gagal membuat tantangan.", "danger");
          }
        });
      },
    });
  }

  function openProfileEdit() {
    const home = S.home;
    const p = (home && home.profile) || (S.profileView && S.profileView.profile) || {};
    openDialog({
      title: "Edit profil Runner",
      eyebrow: "PROFIL",
      body: `<form id="rnProfileForm" class="rn-dialog-form">
        <div class="rn-field"><label for="rnProfileBio">Bio</label><textarea id="rnProfileBio" name="bio" maxlength="300" rows="3" placeholder="Ceritakan gaya larimu…">${esc(p.bio || "")}</textarea></div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnProfileCity">Kota</label><input id="rnProfileCity" name="city" maxlength="80" value="${esc(p.city || "")}" placeholder="Jakarta"></div>
          <div class="rn-field"><label for="rnProfileGoal">Target mingguan (km)</label><input id="rnProfileGoal" name="weekly_goal_km" type="number" min="0" max="500" step="0.5" value="${esc(String(p.weekly_goal_km ?? 20))}"></div>
        </div>
        <div class="rn-field-row">
          <div class="rn-field"><label for="rnProfileUnit">Unit</label><select id="rnProfileUnit" name="preferred_unit"><option value="km" ${p.preferred_unit !== "mi" ? "selected" : ""}>Kilometer</option><option value="mi" ${p.preferred_unit === "mi" ? "selected" : ""}>Mil</option></select></div>
          <div class="rn-field"><label for="rnProfileVisibility">Visibilitas profil</label><select id="rnProfileVisibility" name="visibility"><option value="members" ${p.visibility !== "private" ? "selected" : ""}>Anggota Jetro</option><option value="private" ${p.visibility === "private" ? "selected" : ""}>Privat</option></select></div>
        </div>
        <p class="rn-small rn-muted">Unit preferensi disimpan. Tampilan utama saat ini memakai kilometer.</p>
        <div class="rn-finish-actions"><button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Batal</button><button type="submit" class="rn-btn rn-btn-primary">Simpan</button></div>
      </form>`,
      onMount: (dialog) => {
        $("#rnProfileForm", dialog)?.addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.disabled = true;
          try {
            const result = await API.profile.save({
              bio: form.querySelector('[name="bio"]')?.value || "",
              city: form.querySelector('[name="city"]')?.value || "",
              weekly_goal_km: Number(form.querySelector('[name="weekly_goal_km"]')?.value || 20),
              preferred_unit: form.querySelector('[name="preferred_unit"]')?.value || "km",
              visibility: form.querySelector('[name="visibility"]')?.value || "members",
            });
            closeDialog();
            if (S.home) S.home.profile = result.profile;
            if (S.profileView) S.profileView.profile = result.profile;
            updateSidebar();
            toast("Profil disimpan.", "ok");
            renderRoute({ skipLoad: true });
          } catch (error) {
            if (submit) submit.disabled = false;
            toast(error.message || "Gagal menyimpan profil.", "danger");
          }
        });
      },
    });
  }

  async function openRouteDetail(id) {
    try {
      const result = await API.routes.detail(id);
      const route = result.route;
      openDialog({
        title: route.name,
        eyebrow: "DETAIL RUTE",
        wide: true,
        body: `<div class="rn-dialog-map" id="rnDialogMap"></div>
          <p>${esc(route.description || "Tidak ada deskripsi.")}</p>
          <div class="rn-dialog-stats">
            <div><span>Jarak</span><b>${esc(Core.formatDistanceLabel(route.distance_m, "km"))}</b></div>
            <div><span>Waypoint</span><b>${route.waypoints_count || 0}</b></div>
            <div><span>Elevasi</span><b>${esc(Core.formatElevation(route.elevation_gain_m || 0))}</b></div>
            <div><span>Pemilik</span><b>${esc(route.owner_name || "—")}</b></div>
          </div>
          <p class="rn-small rn-muted">Rute ini adalah referensi. Jetro Runner tidak melakukan navigasi turn-by-turn; ikuti waypoint di peta.</p>`,
        actions: `<button type="button" class="rn-btn rn-btn-ghost" data-dialog-close>Tutup</button>
          <button type="button" class="rn-btn rn-btn-soft" id="rnRouteEvent">Buat event dari rute</button>
          <button type="button" class="rn-btn rn-btn-primary" id="rnUseRoute">Mulai lari dengan nama rute</button>`,
        onMount: (dialog) => {
          setTimeout(() => {
            const container = $("#rnDialogMap", dialog);
            if (!container) return;
            const map = new MapLib.RunnerMap(container, { center: DEFAULT_CENTER, zoom: 14 });
            S.maps.dialog = map;
            const points = Core.geoJSONToPoints(route.path_geojson);
            if (points.length >= 2) map.setRoute(points, { fit: true });
            else if (route.waypoints && route.waypoints.length) map.setRoute(route.waypoints, { fit: true });
            const use = $("#rnUseRoute", dialog);
            if (use) use.addEventListener("click", () => {
              closeDialog();
              S.pendingRouteName = route.name;
              navigate("record");
              renderRoute();
            });
            const createEvent = $("#rnRouteEvent", dialog);
            if (createEvent) createEvent.addEventListener("click", () => {
              closeDialog();
              openEventCreate({ route });
            });
          }, 60);
        },
      });
    } catch (error) {
      toast(error.message || "Gagal memuat rute.", "danger");
    }
  }

  function openEventDetail(id) {
    navigate(`event/${id}`);
  }

  async function joinEvent(id, status) {
    try {
      await API.events.join(id, status);
      toast(status === "cancelled" ? "Kehadiran dibatalkan." : status === "interested" ? "Ditandai tertarik." : "Kamu terdaftar di event.", "ok");
      if (S.currentView === "event" && S.eventDetail && S.eventDetail.event.id === id) {
        if (status === "cancelled") stopEventSharing(true);
        await loadEventDetail(id);
      } else {
        await loadEvents(S.eventScope);
      }
    } catch (error) {
      toast(error.message || "Gagal memperbarui event.", "danger");
    }
  }

  async function joinChallenge(id, leave = false) {
    try {
      if (leave) await API.challenges.leave(id);
      else await API.challenges.join(id);
      toast(leave ? "Keluar dari tantangan." : "Ikut tantangan. Semangat!", "ok");
      await loadChallenges(S.challengeScope);
    } catch (error) {
      toast(error.message || "Gagal memperbarui tantangan.", "danger");
    }
  }

  async function toggleLike(postId) {
    const post = S.feed.rows.find((p) => p.id === postId);
    if (!post) return;
    const button = document.querySelector(`[data-action="like"][data-id="${CSS.escape(postId)}"]`);
    const oldLiked = post.liked;
    const oldLikes = post.likes;
    post.liked = !post.liked;
    post.likes = Math.max(0, (post.likes || 0) + (post.liked ? 1 : -1));
    if (button) {
      button.classList.toggle("is-liked", post.liked);
      button.setAttribute("aria-pressed", post.liked ? "true" : "false");
      button.innerHTML = `<span aria-hidden="true">${post.liked ? "♥" : "♡"}</span> <b data-like-count>${post.likes}</b>`;
    }
    try {
      const result = await API.feed.like(postId);
      post.liked = result.liked;
      post.likes = result.likes;
      if (button) {
        button.classList.toggle("is-liked", post.liked);
        button.setAttribute("aria-pressed", post.liked ? "true" : "false");
        button.innerHTML = `<span aria-hidden="true">${post.liked ? "♥" : "♡"}</span> <b data-like-count>${post.likes}</b>`;
      }
    } catch (error) {
      post.liked = oldLiked;
      post.likes = oldLikes;
      toast(error.message || "Gagal menyukai post.", "danger");
      if (button) {
        button.classList.toggle("is-liked", post.liked);
        button.setAttribute("aria-pressed", post.liked ? "true" : "false");
        button.innerHTML = `<span aria-hidden="true">${post.liked ? "♥" : "♡"}</span> <b data-like-count>${post.likes}</b>`;
      }
    }
  }

  async function submitComment(postId, body) {
    if (!body.trim()) return;
    try {
      const result = await API.feed.comment(postId, body.trim());
      const post = S.feed.rows.find((p) => p.id === postId);
      if (post) {
        post.comments = result.comments;
        post.comments_preview = [...(post.comments_preview || []), result.comment].slice(-3);
        const element = document.querySelector(`[data-post-id="${CSS.escape(postId)}"]`);
        if (element) element.outerHTML = Views.postCard(post);
      }
      toast("Komentar dikirim.", "ok");
    } catch (error) {
      toast(error.message || "Gagal mengirim komentar.", "danger");
    }
  }

  function deletePost(postId) {
    confirmDialog({
      title: "Hapus postingan?",
      message: "Postingan dan komentarnya akan dihapus.",
      confirmLabel: "Hapus",
      danger: true,
      onConfirm: async () => {
        await API.feed.deletePost(postId);
        closeDialog();
        S.feed.rows = S.feed.rows.filter((p) => p.id !== postId);
        refreshPendingCount();
        renderRoute({ skipLoad: true });
        toast("Postingan dihapus.", "ok");
      },
    });
  }

  function resetBuilder() {
    S.builder = { waypoints: [], name: "", description: "", visibility: "public" };
  }

  function updateBuilderUI() {
    if (!S.builder) return;
    const points = S.builder.waypoints;
    setText("#rnBuilderDistance", Core.formatDistanceLabel(Core.routeDistanceM(points), "km"));
    setText("#rnBuilderCount", String(points.length));
    const list = $(".rn-waypoints");
    if (list) {
      list.innerHTML = `<div class="rn-waypoints-head"><b>Waypoint</b><span>${points.length}</span></div>
        ${points.length ? `<ol>${points.map((p, i) => `<li><span>${i + 1}</span><b>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</b><button type="button" data-action="route-remove-waypoint" data-index="${i}" aria-label="Hapus waypoint ${i + 1}">×</button></li>`).join("")}</ol>` : `<p class="rn-muted rn-small">Klik peta untuk mulai menggambar.</p>`}`;
    }
    const submit = $("#rnRouteForm button[type=submit]");
    if (submit) submit.disabled = points.length < 2;
    const undo = $('[data-action="route-undo"]');
    const clear = $('[data-action="route-clear"]');
    if (undo) undo.disabled = !points.length;
    if (clear) clear.disabled = !points.length;
  }

  async function saveRoute(form) {
    if (!S.builder || S.builder.waypoints.length < 2) {
      toast("Tambahkan minimal dua waypoint.", "warn");
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const result = await API.routes.save({
        name: form.querySelector('[name="name"]')?.value.trim() || "Rute tanpa nama",
        description: form.querySelector('[name="description"]')?.value || "",
        visibility: form.querySelector('[name="visibility"]')?.value || "public",
        waypoints: S.builder.waypoints.map((p, i) => ({
          lat: Number(p.lat.toFixed(6)),
          lng: Number(p.lng.toFixed(6)),
          label: i === 0 ? "Start" : i === S.builder.waypoints.length - 1 ? "Finish" : `Titik ${i + 1}`,
          kind: i === 0 ? "start" : i === S.builder.waypoints.length - 1 ? "finish" : "waypoint",
        })),
        path_geojson: Core.waypointsToGeoJSON(S.builder.waypoints),
        distance_m: Core.routeDistanceM(S.builder.waypoints),
        elevation_gain_m: 0,
      });
      toast("Rute disimpan.", "ok");
      S.builder = null;
      S.routes = [];
      navigate("routes");
      renderRoute();
    } catch (error) {
      if (submit) submit.disabled = false;
      toast(error.message || "Gagal menyimpan rute.", "danger");
    }
  }

  function locateRoutePoint() {
    if (!navigator.geolocation) {
      toast("Geolocation tidak tersedia.", "warn");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!S.builder) return;
        S.builder.waypoints.push({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        refreshBuilderMap(true);
        updateBuilderUI();
      },
      (error) => toast(error.message || "Gagal mengambil lokasi.", "warn"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }

  /* ---------------------------------------------------------------------------
   * Event bindings
   * ------------------------------------------------------------------------- */

  function bindGlobalEvents() {
    window.addEventListener("hashchange", () => renderRoute());
    window.addEventListener("online", () => {
      S.offline = false;
      updateProviderUI();
      if (S.currentView === "dashboard" || S.currentView === "activities") renderRoute({ skipLoad: true });
      syncOutbox({ silent: true });
    });
    window.addEventListener("offline", () => {
      S.offline = true;
      updateProviderUI();
      toast("Offline. Rekaman tetap tersimpan lokal.", "warn");
      if (S.currentView === "dashboard" || S.currentView === "activities") renderRoute({ skipLoad: true });
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && S.session) S.session.persistNow();
      if (document.visibilityState === "visible" && S.tracking && S.currentView === "record") {
        updateLiveUI(S.tracking, true);
      }
      if (document.visibilityState === "visible" && S.unlocked) loadAnnouncements(true);
    });
    window.addEventListener("pagehide", () => { if (S.session) S.session.persistNow(); });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) location.reload();
    });

    $("#rnLoginForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const email = $("#rnEmail")?.value.trim();
      const password = $("#rnPass")?.value || "";
      const error = $("#rnError");
      const submit = $("#rnSubmit");
      if (error) error.textContent = "";
      if (!email || !password) {
        if (error) error.textContent = "Isi email dan password.";
        return;
      }
      if (submit) { submit.disabled = true; submit.textContent = "Masuk…"; }
      try {
        await login(email, password);
      } catch (e) {
        if (error) error.textContent = e.message || "Login gagal.";
      } finally {
        if (submit) { submit.disabled = false; submit.textContent = "Masuk"; }
      }
    });
    $("#rnPendingRetry")?.addEventListener("click", async () => {
      const sess = API.auth.read();
      if (!sess) { showLogin(""); return; }
      try { await unlockWithSession(sess); }
      catch (e) { showLogin(e.message || "Sesi berakhir."); }
    });
    $("#rnPendingLogout")?.addEventListener("click", () => logout(true));
    $("#rnLogoutTop")?.addEventListener("click", () => logout(false));
    $("#rnAnnBell")?.addEventListener("click", openAnnouncements);
    $("#rnMenuBtn")?.addEventListener("click", () => toggleSidebar());
    $("#rnDialogClose")?.addEventListener("click", closeDialog);
    $("#rnDialog")?.addEventListener("click", (event) => {
      if (event.target === $("#rnDialog")) closeDialog();
      const close = event.target.closest("[data-dialog-close]");
      if (close) { event.preventDefault(); closeDialog(); }
    });
    $("#rnDialog")?.addEventListener("cancel", () => document.body.classList.remove("rn-dialog-open"));
    $("#rnLiveOpen")?.addEventListener("click", () => {
      if (S.tracking) { navigate("record"); renderRoute(); }
      else if (S.recoveryPending) showRecoveryPrompt(S.recoveryPending);
    });

    document.addEventListener("click", onDocumentClick);
    document.addEventListener("submit", onDocumentSubmit);
    document.addEventListener("change", onDocumentChange);
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      if (event.target && event.target.id === "rnRouteSearch") {
        event.preventDefault();
        S.routeQuery = event.target.value.trim();
        loadRoutes();
      }
    });
    if (S.session) startSyncLoop();
  }

  function toggleSidebar() {
    const sidebar = $("#rnSidebar");
    const menu = $("#rnMenuBtn");
    if (!sidebar) return;
    const open = !sidebar.classList.contains("open");
    sidebar.classList.toggle("open", open);
    document.body.classList.toggle("rn-nav-open", open);
    if (menu) menu.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function onDocumentClick(event) {
    const routeButton = event.target.closest("[data-route]");
    if (routeButton) {
      event.preventDefault();
      navigate(routeButton.dataset.route);
      closeSidebarIfMobile();
      return;
    }
    const routeLink = event.target.closest("[data-route-link]");
    if (routeLink) {
      event.preventDefault();
      navigate(routeLink.dataset.routeLink);
      return;
    }
    const typeButton = event.target.closest("[data-record-type]");
    if (typeButton) {
      event.preventDefault();
      S.recordType = typeButton.dataset.recordType;
      renderRoute({ skipLoad: true });
      return;
    }
    const activityFilter = event.target.closest("[data-activity-filter]");
    if (activityFilter) {
      event.preventDefault();
      S.activityFilter = activityFilter.dataset.activityFilter;
      loadActivities(true);
      return;
    }
    const eventScope = event.target.closest("[data-event-scope]");
    if (eventScope) {
      event.preventDefault();
      S.eventScope = eventScope.dataset.eventScope;
      loadEvents(S.eventScope);
      return;
    }
    const challengeScope = event.target.closest("[data-challenge-scope]");
    if (challengeScope) {
      event.preventDefault();
      S.challengeScope = challengeScope.dataset.challengeScope;
      loadChallenges(S.challengeScope);
      return;
    }
    const lbMetric = event.target.closest("[data-lb-metric]");
    if (lbMetric) {
      event.preventDefault();
      S.lbMetric = lbMetric.dataset.lbMetric;
      loadLeaderboard();
      return;
    }
    const lbPeriod = event.target.closest("[data-lb-period]");
    if (lbPeriod) {
      event.preventDefault();
      S.lbPeriod = lbPeriod.dataset.lbPeriod;
      loadLeaderboard();
      return;
    }
    const action = event.target.closest("[data-action]");
    if (!action) return;
    const actionName = action.dataset.action;
    const id = action.dataset.id;
    if (actionName === "open-start") {
      navigate("record");
      renderRoute();
    } else if (actionName === "quick-route") navigate("routes");
    else if (actionName === "route-create") {
      resetBuilder();
      navigate("routes/new");
      renderRoute();
    } else if (actionName === "route-detail") openRouteDetail(id);
    else if (actionName === "event-create") openEventCreate();
    else if (actionName === "event-detail") openEventDetail(id);
    else if (actionName === "event-share-toggle") toggleEventSharing();
    else if (actionName === "event-join") joinEvent(id, "going");
    else if (actionName === "event-interested") joinEvent(id, "interested");
    else if (actionName === "event-leave") joinEvent(id, "cancelled");
    else if (actionName === "challenge-create") openChallengeCreate();
    else if (actionName === "challenge-join") joinChallenge(id, false);
    else if (actionName === "challenge-leave") joinChallenge(id, true);
    else if (actionName === "profile-edit") openProfileEdit();
    else if (actionName === "open-start") navigate("record");
    else if (actionName === "share-activity") shareActivity(id);
    else if (actionName === "share-card") openShareCard(id);
    else if (actionName === "delete-activity") deleteActivity(id);
    else if (actionName === "post-compose") openPostComposer();
    else if (actionName === "post-delete") deletePost(id);
    else if (actionName === "like") toggleLike(id);
    else if (actionName === "focus-comment") {
      const form = document.querySelector(`[data-comment-form="${CSS.escape(id)}"] input`);
      if (form) form.focus();
    } else if (actionName === "load-feed") loadFeed(false);
    else if (actionName === "load-activities") loadActivities(false);
    else if (actionName === "sync-now") syncOutbox({ silent: false });
    else if (actionName === "provider-refresh") detectProviders().then(() => toast("Provider diperiksa ulang.", "ok"));
    else if (actionName === "clear-local") clearLocalData();
    else if (actionName === "record-locate") {
      requestRecordLocation({ force: true }).then((ok) => {
        if (ok) toast("Lokasi awal ditemukan.", "ok");
        else toast(S.recordLocationError || "Lokasi awal belum ditemukan.", "warn");
      });
    }
    else if (actionName === "record-pause") pauseRun();
    else if (actionName === "record-resume") resumeRun();
    else if (actionName === "record-finish") openFinishDialog();
    else if (actionName === "record-cancel") cancelRun();
    else if (actionName === "mock-loss") {
      if (S.session && S.session.provider && typeof S.session.provider.injectSignalLoss === "function") {
        S.session.provider.injectSignalLoss(8);
        toast("Mock: sinyal hilang 8 detik.", "warn");
      }
    } else if (actionName === "mock-error") {
      if (S.session && S.session.provider && typeof S.session.provider.injectError === "function") {
        S.session.provider.injectError(Tracking.ERROR_CODES.GPS_TIMEOUT, "Mock: error GPS simulasi.");
        toast("Mock: error GPS disimulasikan.", "warn");
      }
    } else if (actionName === "route-undo") {
      if (S.builder && S.builder.waypoints.length) {
        S.builder.waypoints.pop();
        refreshBuilderMap(false);
        updateBuilderUI();
      }
    } else if (actionName === "route-clear") {
      if (S.builder) {
        S.builder.waypoints = [];
        refreshBuilderMap(false);
        updateBuilderUI();
      }
    } else if (actionName === "route-locate") locateRoutePoint();
    else if (actionName === "route-remove-waypoint") {
      if (S.builder) {
        S.builder.waypoints.splice(Number(action.dataset.index), 1);
        refreshBuilderMap(false);
        updateBuilderUI();
      }
    }
  }

  function onDocumentSubmit(event) {
    const startForm = event.target.closest("#rnStartForm");
    if (startForm) {
      event.preventDefault();
      startRun(startForm);
      return;
    }
    const routeForm = event.target.closest("#rnRouteForm");
    if (routeForm) {
      event.preventDefault();
      saveRoute(routeForm);
      return;
    }
    const commentForm = event.target.closest("[data-comment-form]");
    if (commentForm) {
      event.preventDefault();
      const body = commentForm.querySelector('[name="body"]')?.value || "";
      commentForm.querySelector('[name="body"]').value = "";
      submitComment(commentForm.dataset.commentForm, body);
    }
  }

  function onDocumentChange(event) {
    const provider = event.target.closest('#rnStartForm input[name="provider"]');
    if (provider) {
      S.selectedProvider = provider.value;
      $$("#rnStartForm .rn-provider-option").forEach((label) => {
        label.classList.toggle("is-selected", !!label.querySelector("input:checked"));
      });
      const mock = $("#rnMockControls");
      if (mock) mock.hidden = provider.value !== "mock";
      syncRecordLocationForProvider();
    }
    const activity = event.target.closest("#rnStartForm [name=activityType]");
    if (activity) S.recordType = activity.value;
    const routeVisibility = event.target.closest('#rnRouteForm [name="visibility"]');
    if (routeVisibility && S.builder) S.builder.visibility = routeVisibility.value;
  }

  async function pauseRun() {
    try {
      const snapshot = await S.session.pause();
      S.tracking = snapshot;
      updateLiveUI(snapshot, true);
      toast("Sesi dijeda.", "ok");
    } catch (error) {
      toast(error.message || "Gagal menjeda.", "danger");
    }
  }

  async function resumeRun() {
    try {
      const snapshot = await S.session.resume();
      S.tracking = snapshot;
      updateLiveUI(snapshot, true);
      toast("Sesi dilanjutkan.", "ok");
    } catch (error) {
      toast(error.message || "Gagal melanjutkan.", "danger");
    }
  }

  function clearLocalData() {
    confirmDialog({
      title: "Hapus data lokal Runner?",
      message: "Snapshot sesi, outbox yang belum tersinkron, cache, dan preferensi akan dihapus dari perangkat ini. Aktivitas yang sudah ada di Supabase tidak terhapus.",
      confirmLabel: "Hapus data lokal",
      danger: true,
      onConfirm: async () => {
        closeDialog();
        if (S.tracking) {
          try { await S.session.cancel(); } catch (e) { /* noop */ }
        }
        S.store.clearAll();
        S.tracking = null;
        S.recoveryPending = null;
        S.home = null;
        S.activities = [];
        S.feed = { rows: [], next_before: null };
        S.feedLoaded = false;
        S.pendingCount = 0;
        refreshLiveBar();
        toast("Data lokal dihapus.", "ok");
        navigate("dashboard");
        renderRoute();
      },
    });
  }

  function closeSidebarIfMobile() {
    if (window.matchMedia("(max-width: 980px)").matches) {
      const sidebar = $("#rnSidebar");
      sidebar?.classList.remove("open");
      document.body.classList.remove("rn-nav-open");
      $("#rnMenuBtn")?.setAttribute("aria-expanded", "false");
    }
  }

  function bindRecordSetup() {
    const title = $("#rnRunTitle");
    if (title && !title.value) title.placeholder = Core.sessionTitle(S.recordType);
    const mock = $("#rnMockControls");
    const checked = $('#rnStartForm input[name="provider"]:checked');
    if (mock && checked) mock.hidden = checked.value !== "mock";
    if (S.pendingRouteName && title) {
      title.value = S.pendingRouteName;
      S.pendingRouteName = "";
    }
  }

  function bindRouteSearch() {
    const input = $("#rnRouteSearch");
    if (input) {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          S.routeQuery = input.value.trim();
          loadRoutes();
        }
      });
    }
  }

  function bindRouteBuilder() {
    const form = $("#rnRouteForm");
    if (!form) return;
    const name = form.querySelector('[name="name"]');
    const desc = form.querySelector('[name="description"]');
    if (name) name.addEventListener("input", () => { if (S.builder) S.builder.name = name.value; });
    if (desc) desc.addEventListener("input", () => { if (S.builder) S.builder.description = desc.value; });
  }

  /* ---------------------------------------------------------------------------
   * Utilities
   * ------------------------------------------------------------------------- */

  function setText(selector, text) {
    const node = $(selector);
    if (node) node.textContent = text == null ? "" : String(text);
  }

  function avatarHtml(name, extra = "") {
    return `<span class="rn-avatar ${extra}" aria-hidden="true">${esc(Core.initials(name))}</span>`;
  }

  function setHidden(selector, hidden) {
    const node = $(selector);
    if (node) node.hidden = !!hidden;
  }

  function toast(message, tone = "") {
    const node = $("#rnToast");
    if (!node) return;
    node.textContent = message;
    node.className = `rn-toast ${tone ? `is-${tone}` : ""} show`;
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => {
      node.classList.remove("show");
    }, 3200);
  }

  function isAuthError(error) {
    return !!error && (error.status === 401 || error.code === "AUTH_REQUIRED");
  }

  function handleAuthError(error) {
    if (!isAuthError(error)) return false;
    API.auth.clear();
    showLogin(error.message || "Sesi berakhir. Silakan masuk lagi.");
    return true;
  }

  function nextWeekdayDate(targetDay, hour, minute = 0) {
    const d = new Date();
    const delta = (targetDay - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + delta);
    d.setHours(hour, minute, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 7);
    return d;
  }

  function localDateTimeValue(date) {
    const d = new Date(date);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // Expose a tiny diagnostics surface for the native developer.
  window.JetroRunner = {
    state: S,
    version: Core.VERSION,
    providerContract: Tracking,
    api: API,
    refresh: () => renderRoute(),
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
