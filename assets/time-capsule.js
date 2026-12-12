/* Jetro Time Capsule — member experience.
   Vanilla ES2019+, no external dependencies. All data is reached through
   RPCs from migration/38_time_capsule.sql; sealed content is never rendered
   until the backend confirms access. */
(function () {
  "use strict";

  const API = window.JetroTimeCapsule = window.JetroTimeCapsule || {};
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const PAGE_SIZE = 9;

  const state = {
    ctx: null,
    profile: null,
    settings: {},
    capsules: [],
    notifications: null,
    view: "overview",
    filters: { status: "", type: "", search: "", sort: "recent", openingFrom: "", openingTo: "" },
    page: 1,
    detail: null,
    detailContents: null,
    detailLoaded: false,
    cohorts: [],
    serverOffset: 0,
    urlCache: new Map(),
    create: null,
    pendingConfirm: null,
    reportContribution: null,
    activeCapsuleId: null,
    restoreSearch: false,
  };

  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));

  function toast(message) {
    if (state.ctx?.toast) state.ctx.toast(message);
    else if (API.toast) API.toast(message);
  }

  function serverNow() {
    return Date.now() + state.serverOffset;
  }

  function fmtDate(value, options = {}) {
    if (!value) return "—";
    try {
      return new Date(value).toLocaleDateString("id-ID", {
        day: "numeric", month: "long", year: "numeric", ...options,
      });
    } catch (e) { return "—"; }
  }

  function fmtDateTime(value) {
    if (!value) return "—";
    try {
      return new Date(value).toLocaleString("id-ID", {
        day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
      });
    } catch (e) { return "—"; }
  }

  function fmtShort(value) {
    if (!value) return "—";
    try {
      return new Date(value).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
    } catch (e) { return "—"; }
  }

  function toLocalInput(value) {
    if (!value) return "";
    const d = new Date(value);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function countdown(value) {
    if (!value) return "";
    const diff = new Date(value).getTime() - serverNow();
    if (diff <= 0) return "Saatnya dibuka";
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const minutes = Math.floor((diff % 3600000) / 60000);
    if (days > 0) return `${days} hari ${hours} jam`;
    if (hours > 0) return `${hours} jam ${minutes} menit`;
    return `${minutes} menit`;
  }

  function plural(n, word) { return `${n} ${word}${n === 1 ? "" : ""}`; }

  function statusMeta(status) {
    const map = {
      draft: { label: "Draft", icon: "✎", tone: "draft" },
      accepting: { label: "Menerima kontribusi", icon: "＋", tone: "accepting" },
      sealed: { label: "Tersegel", icon: "✦", tone: "sealed" },
      ready: { label: "Siap dibuka", icon: "◈", tone: "ready" },
      opened: { label: "Terbuka", icon: "◉", tone: "opened" },
      archived: { label: "Diarsipkan", icon: "▣", tone: "archived" },
      cancelled: { label: "Dibatalkan", icon: "×", tone: "cancelled" },
      submitted: { label: "Tersimpan", icon: "✓", tone: "opened" },
      withdrawn: { label: "Ditarik", icon: "↩", tone: "draft" },
      hidden: { label: "Disembunyikan", icon: "◌", tone: "draft" },
      removed: { label: "Dihapus moderator", icon: "×", tone: "cancelled" },
    };
    return map[status] || { label: status || "—", icon: "·", tone: "draft" };
  }

  function typeLabel(type) {
    return type === "personal" ? "Personal" : type === "batch" ? "Batch" :
      type === "collaborative" ? "Kolaboratif" : type === "event" ? "Event" : type;
  }

  function openingLabel(capsule) {
    if (!capsule) return "";
    if (capsule.opening_type === "scheduled") return fmtDateTime(capsule.scheduled_opening_at);
    if (capsule.opening_type === "milestone") return capsule.milestone_name || "Milestone";
    return "Dibuka manual oleh pemilik/admin";
  }

  function statusChip(status, extra = "") {
    const meta = statusMeta(status);
    return `<span class="tc-chip ${meta.tone} ${extra}"><span aria-hidden="true">${meta.icon}</span>${esc(meta.label)}</span>`;
  }

  function initials(name) {
    return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  }

  function emptyState(title, copy, action = "") {
    return `<div class="tc-empty"><div class="tc-empty-art" aria-hidden="true"><span></span></div><h3>${esc(title)}</h3><p>${esc(copy)}</p>${action}</div>`;
  }

  function loadingBlock(label = "Memuat kenangan…") {
    return `<div class="tc-loading"><span class="tc-loader"></span><p>${esc(label)}</p></div>`;
  }

  /* ----------------------------------------------------------------------
     Storage signed URLs
     ---------------------------------------------------------------------- */

  async function signPaths(paths) {
    const unique = [...new Set(paths.filter(Boolean))];
    const result = new Map();
    const missing = [];
    for (const path of unique) {
      const cached = state.urlCache.get(path);
      if (cached && cached.expires > Date.now() + 60000) result.set(path, cached.url);
      else missing.push(path);
    }
    if (!missing.length || !state.ctx?.env?.url) return result;
    try {
      const response = await state.ctx.authFetch("/storage/v1/object/sign/jetro-capsule", {
        method: "POST",
        body: JSON.stringify({ expiresIn: 300, paths: missing }),
      });
      if (!response.ok) throw new Error("Storage sign failed (" + response.status + ")");
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("Storage sign returned an unexpected body");
      for (const row of rows) {
        if (!row || row.error || !row.signedURL || !row.path) continue;
        const signed = String(row.signedURL);
        const url = /^https?:\/\//i.test(signed)
          ? signed
          : state.ctx.env.url + "/storage/v1" + (signed.startsWith("/") ? "" : "/") + signed;
        state.urlCache.set(row.path, { url, expires: Date.now() + 260000 });
        result.set(row.path, url);
      }
    } catch (error) {
      console.warn("Time Capsule signed URL failed:", error);
    }
    return result;
  }

  async function hydrateStorage(root = document) {
    const nodes = $$("[data-storage-path]", root);
    if (!nodes.length) return;
    const paths = nodes.map((node) => node.dataset.storagePath).filter(Boolean);
    const urls = await signPaths(paths);
    for (const node of nodes) {
      const path = node.dataset.storagePath;
      const url = urls.get(path);
      if (!url) {
        node.classList.add("is-missing");
        continue;
      }
      node.src = url;
      node.classList.remove("is-missing");
    }
  }

  function signedPathAttr(path, cls = "", alt = "", loading = "lazy") {
    if (!path) return "";
    return `<img class="${cls}" data-storage-path="${esc(path)}" alt="${esc(alt)}" loading="${loading}" decoding="async">`;
  }

  /* ----------------------------------------------------------------------
     Data loading
     ---------------------------------------------------------------------- */

  async function loadAll(showLoading = true) {
    if (showLoading) {
      $("#tcView").innerHTML = loadingBlock();
    }
    const [payload, notifications] = await Promise.all([
      state.ctx.rpc("capsule_list", { p_scope: "all" }),
      state.ctx.rpc("capsule_notifications").catch(() => null),
    ]);
    state.capsules = Array.isArray(payload?.capsules) ? payload.capsules : [];
    state.settings = payload?.settings || state.settings || {};
    state.notifications = notifications;
    state.serverOffset = payload?.server_now ? new Date(payload.server_now).getTime() - Date.now() : 0;
    if (notifications?.unread) {
      const flag = $("#tcBellCount");
      if (flag) { flag.textContent = String(notifications.unread); flag.hidden = false; }
    } else {
      const flag = $("#tcBellCount");
      if (flag) flag.hidden = true;
    }
    render();
    renderNotifications();
  }

  function capsuleById(id) {
    return state.capsules.find((c) => c.id === id) || null;
  }

  async function loadCohorts() {
    let cohorts = [];
    try {
      const response = await state.ctx.authFetch("/rest/v1/angkatan_state?id=eq.main&select=data");
      if (response.ok) {
        const rows = await response.json();
        const data = rows?.[0]?.data;
        if (Array.isArray(data?.cohorts)) cohorts = data.cohorts;
      }
    } catch (error) {
      console.warn("Angkatan state could not be loaded:", error);
    }
    if (!cohorts.length) cohorts = window.JETRO_ANGKATAN_DATA?.cohorts || [];
    state.cohorts = cohorts;
    return cohorts;
  }

  function notifyBellCount() {
    const unread = state.notifications?.unread || 0;
    const flag = $("#tcBellCount");
    if (flag) {
      flag.textContent = String(unread);
      flag.hidden = !unread;
    }
  }

  /* ----------------------------------------------------------------------
     Views
     ---------------------------------------------------------------------- */

  function setView(view) {
    if (!["overview", "mine", "batch", "contributed", "opened", "timeline"].includes(view)) view = "overview";
    state.view = view;
    state.page = 1;
    const labels = {
      overview: "Time Capsule", mine: "Capsule Saya", batch: "Batch Capsules",
      contributed: "Kontribusi Saya", opened: "Kenangan Terbuka", timeline: "Timeline",
    };
    const crumb = $("#tcCrumb");
    if (crumb) crumb.textContent = labels[view];
    $$("[data-view]").forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const activeTab = document.querySelector(`#tcSectionTabs [data-view="${view}"]`);
    const scrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (activeTab) activeTab.scrollIntoView({ inline: "center", block: "nearest", behavior: scrollBehavior });
    render();
    $("#tcView")?.focus({ preventScroll: true });
  }

  function render() {
    const root = $("#tcView");
    if (!root) return;
    const view = state.view;
    if (view === "overview") renderOverview(root);
    else if (view === "mine") renderCollection(root, "mine");
    else if (view === "batch") renderCollection(root, "batch");
    else if (view === "contributed") renderCollection(root, "contributed");
    else if (view === "opened") renderCollection(root, "opened");
    else if (view === "timeline") renderTimeline(root);
    hydrateStorage(root);
    if (state.restoreSearch) {
      state.restoreSearch = false;
      const input = $("#tcFilterSearch");
      if (input) {
        input.focus({ preventScroll: true });
        const end = input.value.length;
        input.setSelectionRange(end, end);
      }
    }
  }

  function hero() {
    const total = state.capsules.length;
    const opened = state.capsules.filter((c) => ["opened", "archived"].includes(c.status)).length;
    const accepting = state.capsules.filter((c) => c.status === "accepting").length;
    return `<section class="tc-hero" aria-labelledby="tcHeroTitle">
      <div class="tc-hero-copy">
        <div class="tc-eyebrow">DIGITAL MEMORY ARCHIVE · 2026</div>
        <h1 id="tcHeroTitle">Kenangan yang menunggu <em>waktunya.</em></h1>
        <p>Tulis surat untuk dirimu di masa depan, simpan foto dari hari pertama, lalu segel semuanya. Jetro Time Capsule menjaga kenangan JETRO ROADSTER tetap utuh sampai momen yang tepat.</p>
        <div class="tc-hero-actions">
          <button type="button" class="tc-btn primary" id="tcCreateHero" ${state.settings.creation_enabled === false ? "disabled" : ""}>＋ Buat capsule</button>
          <button type="button" class="tc-btn ghost" data-view="opened">Lihat kenangan terbuka</button>
        </div>
        <div class="tc-hero-stats" aria-label="Ringkasan arsip">
          <span><b>${total}</b><small>capsule</small></span>
          <span><b>${accepting}</b><small>menerima kenangan</small></span>
          <span><b>${opened}</b><small>sudah terbuka</small></span>
        </div>
      </div>
      <div class="tc-capsule-art" aria-hidden="true">
        <div class="tc-capsule-glow"></div>
        <div class="tc-capsule-body"><span class="tc-capsule-band"></span><span class="tc-capsule-seal">✦</span><span class="tc-capsule-label">JETRO<br>2026</span></div>
        <span class="tc-art-ring ring-one"></span><span class="tc-art-ring ring-two"></span>
        <span class="tc-art-star star-one">✦</span><span class="tc-art-star star-two">✧</span>
      </div>
    </section>`;
  }

  function cardHtml(capsule) {
    const meta = statusMeta(capsule.status);
    const fallbackCover = `<div class="tc-card-cover-fallback tone-${meta.tone}" aria-hidden="true"><span>${esc(initials(capsule.title))}</span><i>${meta.icon}</i></div>`;
    const cover = capsule.cover_image_path
      ? `${fallbackCover}${signedPathAttr(capsule.cover_image_path, "tc-card-cover-img", capsule.title)}`
      : fallbackCover;
    const countdownText = capsule.status === "sealed" && capsule.scheduled_opening_at
      ? countdown(capsule.scheduled_opening_at)
      : capsule.status === "accepting" && capsule.contribution_deadline
        ? countdown(capsule.contribution_deadline) + " lagi untuk berkontribusi"
        : "";
    return `<button type="button" class="tc-card ${capsule.status === "cancelled" ? "is-cancelled" : ""}" data-open-capsule="${esc(capsule.id)}" aria-label="Buka ${esc(capsule.title)}">
      <span class="tc-card-cover">${cover}${statusChip(capsule.status, "tc-card-status")}</span>
      <span class="tc-card-body">
        <span class="tc-card-kicker">${esc(typeLabel(capsule.type))}${capsule.batch_label ? " · " + esc(capsule.batch_label) : ""}${capsule.event_title ? " · " + esc(capsule.event_title) : ""}</span>
        <strong class="tc-card-title">${esc(capsule.title)}</strong>
        <span class="tc-card-desc">${esc(capsule.description || "Belum ada deskripsi.")}</span>
        <span class="tc-card-meta">
          <span>oleh ${esc(capsule.creator_name || "Anggota")}</span>
          <span>${capsule.contribution_count || 0} kenangan</span>
        </span>
        <span class="tc-card-foot">
          ${capsule.my_contribution_status ? `<span class="tc-card-my">${statusChip(capsule.my_contribution_status)}</span>` : ""}
          <span class="tc-card-opening">${capsule.opened_at
            ? "Dibuka " + fmtShort(capsule.opened_at)
            : capsule.scheduled_opening_at
              ? "Dibuka " + fmtShort(capsule.scheduled_opening_at)
              : capsule.opening_type === "milestone"
                ? "Milestone: " + esc(capsule.milestone_name || "—")
                : "Dibuka manual"}</span>
          ${countdownText ? `<span class="tc-card-countdown">${esc(countdownText)}</span>` : ""}
        </span>
      </span>
    </button>`;
  }

  function grid(capsules) {
    return `<div class="tc-grid">${capsules.map(cardHtml).join("")}</div>`;
  }

  function sectionHead(kicker, title, action = "") {
    return `<div class="tc-section-head"><div><div class="tc-eyebrow">${esc(kicker)}</div><h2>${esc(title)}</h2></div>${action}</div>`;
  }

  function renderOverview(root) {
    const featured = state.capsules.filter((c) => c.featured && c.status !== "cancelled").slice(0, 3);
    const accepting = state.capsules.filter((c) => c.status === "accepting").slice(0, 6);
    const openingSoon = state.capsules.filter((c) =>
      ["sealed", "ready"].includes(c.status) && c.scheduled_opening_at &&
      new Date(c.scheduled_opening_at).getTime() > Date.now()
    ).sort((a, b) => new Date(a.scheduled_opening_at) - new Date(b.scheduled_opening_at)).slice(0, 3);
    const opened = state.capsules.filter((c) => ["opened", "archived"].includes(c.status)).slice(0, 3);
    const mine = state.capsules.filter((c) => c.is_owner || c.my_contribution_status).slice(0, 3);
    const participated = state.capsules.filter((c) => c.my_contribution_status).slice(0, 3);

    root.innerHTML = `${hero()}
      ${featured.length ? `<section class="tc-block">${sectionHead("Pilihan arsip", "Featured capsules", `<button type="button" class="tc-link" data-view="batch">Semua batch →</button>`)}${grid(featured)}</section>` : ""}
      <section class="tc-block">
        ${sectionHead("Masih terbuka", "Capsule yang menerima kenangan", `<button type="button" class="tc-link" data-view="mine">Capsule saya →</button>`)}
        ${accepting.length ? grid(accepting) : emptyState("Belum ada capsule yang menerima kontribusi", "Capsule batch atau kolaboratif yang dibuka akan muncul di sini.", `<button type="button" class="tc-btn ghost" id="tcCreateInline">Buat capsule pertama</button>`)}
      </section>
      <section class="tc-split">
        <div class="tc-block">
          ${sectionHead("Menghitung hari", "Segera dibuka")}
          ${openingSoon.length ? `<div class="tc-mini-list">${openingSoon.map((c) => `<button type="button" class="tc-mini" data-open-capsule="${esc(c.id)}"><span class="tc-mini-seal" aria-hidden="true">✦</span><span><b>${esc(c.title)}</b><small>${esc(openingLabel(c))} · ${esc(countdown(c.scheduled_opening_at))}</small></span><span class="tc-mini-arrow" aria-hidden="true">→</span></button>`).join("")}</div>` : `<p class="tc-muted tc-pad">Belum ada capsule yang mendekati waktu pembukaan.</p>`}
        </div>
        <div class="tc-block">
          ${sectionHead("Arsip", "Baru dibuka")}
          ${opened.length ? `<div class="tc-mini-list">${opened.map((c) => `<button type="button" class="tc-mini" data-open-capsule="${esc(c.id)}"><span class="tc-mini-seal opened" aria-hidden="true">◉</span><span><b>${esc(c.title)}</b><small>Dibuka ${esc(fmtDate(c.opened_at))} · ${c.contribution_count || 0} kenangan</small></span><span class="tc-mini-arrow" aria-hidden="true">→</span></button>`).join("")}</div>` : `<p class="tc-muted tc-pad">Kenangan yang sudah dibuka akan tersimpan di sini.</p>`}
        </div>
      </section>
      ${mine.length ? `<section class="tc-block">${sectionHead("Personal", "Capsule milikmu", `<button type="button" class="tc-link" data-view="mine">Lihat semua →</button>`)}${grid(mine)}</section>` : ""}
      ${participated.length ? `<section class="tc-block">${sectionHead("Jejakmu", "Capsule yang kamu isi", `<button type="button" class="tc-link" data-view="contributed">Lihat kontribusi →</button>`)}${grid(participated)}</section>` : ""}
      <section class="tc-quote">
        <p>“Yang paling dirindukan nanti bukan hari-hari besar, tapi suara biasa di ruang yang pernah kita tinggali bersama.”</p>
        <span>— arsip JETRO ROADSTER 2026</span>
      </section>`;
  }

  function filteredCollection(source) {
    const { status, type, search, sort, openingFrom, openingTo } = state.filters;
    const q = search.trim().toLowerCase();
    const from = openingFrom ? new Date(openingFrom + "T00:00:00").getTime() : null;
    const to = openingTo ? new Date(openingTo + "T23:59:59").getTime() : null;
    const rows = source.filter((c) => {
      if (status && c.status !== status) return false;
      if (type && c.type !== type) return false;
      if (q && ![c.title, c.description, c.creator_name, c.batch_label, c.event_title, c.category].join(" ").toLowerCase().includes(q)) return false;
      if (from !== null || to !== null) {
        const opening = c.opened_at || c.scheduled_opening_at;
        if (!opening) return false;
        const timestamp = new Date(opening).getTime();
        if (from !== null && timestamp < from) return false;
        if (to !== null && timestamp > to) return false;
      }
      return true;
    });
    return rows.sort((a, b) => {
      if (sort === "opening") {
        const av = a.scheduled_opening_at ? new Date(a.scheduled_opening_at).getTime() : Infinity;
        const bv = b.scheduled_opening_at ? new Date(b.scheduled_opening_at).getTime() : Infinity;
        return av - bv;
      }
      if (sort === "opened") {
        return String(b.opened_at || "").localeCompare(String(a.opened_at || ""));
      }
      if (sort === "contributions") {
        return Number(b.contribution_count || 0) - Number(a.contribution_count || 0);
      }
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
  }

  function collectionSource(kind) {
    if (kind === "mine") return state.capsules.filter((c) =>
      c.is_owner || c.is_member || c.my_contribution_status
    );
    if (kind === "batch") return state.capsules.filter((c) => c.type === "batch");
    if (kind === "contributed") return state.capsules.filter((c) => c.my_contribution_status);
    if (kind === "opened") return state.capsules.filter((c) => ["opened", "archived"].includes(c.status));
    return state.capsules;
  }

  function renderCollection(root, kind) {
    const titles = {
      mine: ["Ruang pribadi", "Capsule Saya", "Capsule personal, kolaboratif, dan batch yang terhubung dengan akunmu."],
      batch: ["Batch capsules", "JETRO ROADSTER 2026 Batch 2", "Kenangan bersama angkatan. Kontribusi tetap tersegel sampai waktu pembukaan."],
      contributed: ["Jejak kontribusi", "Kontribusi Saya", "Semua capsule yang pernah kamu isi, beserta status kenangannya."],
      opened: ["Arsip terbuka", "Kenangan Terbuka", "Capsule yang sudah melewati waktu pembukaan dan dapat dibaca kembali."],
    };
    const [kicker, title, copy] = titles[kind] || titles.mine;
    const all = collectionSource(kind);
    const filtered = filteredCollection(all);
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    const pageRows = filtered.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    let rosterCount = 0;
    try {
      const cohort = window.JETRO_ANGKATAN_DATA?.cohorts?.find((c) => c.id === "2026-b2");
      rosterCount = cohort?.members?.length || 0;
    } catch (e) {}
    const batchInfo = kind === "batch"
      ? `<div class="tc-batch-banner"><div><span class="tc-chip batch">Batch aktif</span><h2>JETRO ROADSTER 2026 — Batch 2</h2><p>${rosterCount ? rosterCount + " anggota · " : ""}angkatan 2026/2027. Roster batch dipakai sebagai dasar pelacakan partisipasi.</p></div><div class="tc-batch-mark" aria-hidden="true">B2</div></div>`
      : "";
    root.innerHTML = `${batchInfo}
      <header class="tc-page-head"><div><div class="tc-eyebrow">${esc(kicker)}</div><h1>${esc(title)}</h1><p>${esc(copy)}</p></div>
      <button type="button" class="tc-btn primary" id="tcCreateInline" ${state.settings.creation_enabled === false ? "disabled" : ""}>＋ Capsule baru</button></header>
      <div class="tc-toolbar">
        <label class="tc-search"><span aria-hidden="true">⌕</span><input id="tcFilterSearch" type="search" placeholder="Cari judul, pembuat, batch, event…" value="${esc(state.filters.search)}" autocomplete="off" aria-label="Cari capsule"></label>
        <select id="tcFilterStatus" aria-label="Filter status">
          <option value="">Semua status</option>
          ${["draft", "accepting", "sealed", "ready", "opened", "archived"].map((s) => `<option value="${s}" ${state.filters.status === s ? "selected" : ""}>${esc(statusMeta(s).label)}</option>`).join("")}
        </select>
        <select id="tcFilterType" aria-label="Filter jenis capsule">
          <option value="">Semua jenis</option>
          ${["personal", "batch", "collaborative", "event"].map((t) => `<option value="${t}" ${state.filters.type === t ? "selected" : ""}>${esc(typeLabel(t))}</option>`).join("")}
        </select>
        <select id="tcFilterSort" aria-label="Urutkan capsule">
          <option value="recent" ${state.filters.sort === "recent" ? "selected" : ""}>Terbaru</option>
          <option value="opening" ${state.filters.sort === "opening" ? "selected" : ""}>Segera dibuka</option>
          <option value="opened" ${state.filters.sort === "opened" ? "selected" : ""}>Baru dibuka</option>
          <option value="contributions" ${state.filters.sort === "contributions" ? "selected" : ""}>Kontribusi terbanyak</option>
        </select>
        <input id="tcFilterFrom" type="date" value="${esc(state.filters.openingFrom)}" aria-label="Pembukaan dari tanggal">
        <input id="tcFilterTo" type="date" value="${esc(state.filters.openingTo)}" aria-label="Pembukaan sampai tanggal">
      </div>
      ${pageRows.length ? grid(pageRows) : emptyState("Tidak ada capsule di sini", "Coba ubah filter atau buat capsule baru untuk mulai menyimpan kenangan.", `<button type="button" class="tc-btn ghost" id="tcEmptyCreate">＋ Buat capsule</button>`)}
      ${pages > 1 ? `<nav class="tc-pager" aria-label="Halaman capsule"><button type="button" class="tc-btn ghost sm" data-page="${state.page - 1}" ${state.page <= 1 ? "disabled" : ""}>← Sebelumnya</button><span>${state.page} / ${pages}</span><button type="button" class="tc-btn ghost sm" data-page="${state.page + 1}" ${state.page >= pages ? "disabled" : ""}>Berikutnya →</button></nav>` : ""}`;
  }

  function renderTimeline(root) {
    const events = [];
    for (const c of state.capsules) {
      events.push({ at: c.created_at, label: "Capsule dibuat", capsule: c, kind: "created" });
      if (c.published_at) events.push({ at: c.published_at, label: "Kontribusi dibuka", capsule: c, kind: "published" });
      if (c.contribution_deadline) events.push({ at: c.contribution_deadline, label: "Batas kontribusi", capsule: c, kind: "deadline" });
      if (c.sealed_at) events.push({ at: c.sealed_at, label: "Capsule disegel", capsule: c, kind: "sealed" });
      if (c.scheduled_opening_at) events.push({ at: c.scheduled_opening_at, label: "Jadwal pembukaan", capsule: c, kind: "scheduled" });
      if (c.opened_at) events.push({ at: c.opened_at, label: "Capsule dibuka", capsule: c, kind: "opened" });
      if (c.archived_at) events.push({ at: c.archived_at, label: "Diarsipkan", capsule: c, kind: "archived" });
    }
    events.sort((a, b) => new Date(a.at) - new Date(b.at));
    const now = serverNow();
    const upcoming = events.filter((e) => new Date(e.at).getTime() > now);
    const past = events.filter((e) => new Date(e.at).getTime() <= now).reverse();
    root.innerHTML = `<header class="tc-page-head"><div><div class="tc-eyebrow">MILESTONES</div><h1>Timeline arsip</h1><p>Perjalanan setiap capsule: dibuat, dibuka untuk kontribusi, disegel, lalu dibuka kembali.</p></div></header>
      <div class="tc-timeline">
        <section><h2>Yang akan datang</h2>${upcoming.length ? `<ol>${upcoming.map((e) => `<li class="${e.kind}"><time>${esc(fmtDateTime(e.at))}</time><span class="tc-timeline-dot" aria-hidden="true"></span><div><b>${esc(e.label)}</b><button type="button" class="tc-link" data-open-capsule="${esc(e.capsule.id)}">${esc(e.capsule.title)}</button></div></li>`).join("")}</ol>` : `<p class="tc-muted">Belum ada milestone mendatang.</p>`}</section>
        <section><h2>Sudah terjadi</h2>${past.length ? `<ol>${past.map((e) => `<li class="${e.kind}"><time>${esc(fmtDateTime(e.at))}</time><span class="tc-timeline-dot" aria-hidden="true"></span><div><b>${esc(e.label)}</b><button type="button" class="tc-link" data-open-capsule="${esc(e.capsule.id)}">${esc(e.capsule.title)}</button></div></li>`).join("")}</ol>` : `<p class="tc-muted">Belum ada milestone.</p>`}</section>
      </div>`;
  }

  /* ----------------------------------------------------------------------
     Detail + opening + contents
     ---------------------------------------------------------------------- */

  async function openDetail(id, reveal = false) {
    const capsule = capsuleById(id);
    if (!capsule) return;
    state.activeCapsuleId = id;
    state.detail = null;
    state.detailContents = null;
    state.detailLoaded = false;
    const detail = $("#tcDetail");
    const shell = $("#tcDetailShell");
    shell.innerHTML = `<div class="tc-detail-inner"><button type="button" class="tc-detail-close" data-detail-close aria-label="Tutup">×</button>${loadingBlock("Membuka capsule…")}</div>`;
    detail.hidden = false;
    document.body.classList.add("tc-detail-open");
    const app = document.querySelector(".tc-app");
    if (app) app.inert = true;
    try {
      const data = await state.ctx.rpc("capsule_get", { p_id: id });
      state.detail = data;
      state.serverOffset = new Date(data.server_now).getTime() - Date.now();
      renderDetail();
      if (reveal && data.can_read_contents) await loadContents();
    } catch (error) {
      shell.innerHTML = `<div class="tc-detail-inner"><button type="button" class="tc-detail-close" data-detail-close aria-label="Tutup">×</button>${emptyState("Capsule tidak dapat dibuka", error.message || "Coba lagi nanti.")}</div>`;
    }
  }

  function closeDetail() {
    $("#tcDetail").hidden = true;
    document.body.classList.remove("tc-detail-open");
    const app = document.querySelector(".tc-app");
    if (app) app.inert = false;
    state.detail = null;
    state.detailContents = null;
    state.activeCapsuleId = null;
  }

  function renderDetail() {
    const c = state.detail;
    if (!c) return;
    const shell = $("#tcDetailShell");
    const isOpen = ["opened", "archived"].includes(c.status) && c.opened_at;
    const lockCopy = c.opening_type === "scheduled"
      ? `Capsule akan terbuka ${fmtDateTime(c.scheduled_opening_at)}.`
      : c.opening_type === "milestone"
        ? `Menunggu milestone: ${c.milestone_name}${c.milestone_confirmed_at ? " (sudah dikonfirmasi)" : ""}.`
        : "Capsule dibuka secara manual oleh pemilik atau admin.";
    const fallbackDetailCover = `<div class="tc-detail-cover-fallback tone-${statusMeta(c.status).tone}"><span>${esc(initials(c.title))}</span><i aria-hidden="true">${statusMeta(c.status).icon}</i></div>`;
    const cover = c.cover_image_path
      ? `${fallbackDetailCover}${signedPathAttr(c.cover_image_path, "tc-detail-cover-img", c.title, "eager")}`
      : fallbackDetailCover;
    const participation = c.participation;
    const my = c.my_contribution;
    const canEditMemory = c.can_contribute;
    const canRead = c.can_read_contents;
    const sealed = ["sealed", "ready"].includes(c.status) && !isOpen;
    const isDraft = c.status === "draft";
    const actions = [];
    if (c.can_contribute) actions.push(`<button type="button" class="tc-btn primary" id="tcContributeBtn">${my?.status === "submitted" ? "Ubah kenanganku" : my?.status === "draft" ? "Lanjutkan draft" : "＋ Tambah kenangan"}</button>`);
    if (c.can_seal) actions.push(`<button type="button" class="tc-btn ghost" id="tcSealBtn">Segel sekarang</button>`);
    if (c.can_publish) actions.push(`<button type="button" class="tc-btn primary" id="tcPublishBtn">Aktifkan / segel</button>`);
    if (c.is_owner && c.opening_type === "manual" && ["sealed", "ready"].includes(c.status)) actions.push(`<button type="button" class="tc-btn primary" id="tcOwnerOpenBtn">Buka capsule</button>`);
    if (isOpen) actions.push(`<button type="button" class="tc-btn ${canRead ? "primary" : "ghost"}" id="tcOpenMemoryBtn" ${canRead ? "" : "disabled"}>Buka kenangan</button>`);
    const memberPanel = (c.members?.length || c.eligible_count) ? `<section class="tc-detail-section"><div class="tc-section-mini"><h3>Peserta</h3><span class="tc-badge">${Number(c.eligible_count || c.members.length)}</span></div>${c.members?.length ? `<div class="tc-people">${c.members.map((m) => `<span class="tc-person"><span class="tc-person-avatar">${esc(initials(m.display_name))}</span>${esc(m.display_name)}</span>`).join("")}</div>` : ""}${c.type === "batch" ? `<p class="tc-note">${Number(c.eligible_count || c.members.length)} anggota batch tercatat sebagai peserta. Anggota lain hanya melihat jumlah kontribusi, bukan identitas yang belum berkontribusi.</p>` : ""}</section>` : "";
    const invitePanel = (c.is_owner || c.can_manage) && ["collaborative", "event"].includes(c.type) && !["opened", "archived", "cancelled"].includes(c.status)
      ? `<section class="tc-detail-section tc-invite-panel"><div class="tc-section-mini"><h3>Kelola peserta</h3><span class="tc-badge">${c.members?.length || 0}</span></div>${c.members?.length ? `<div class="tc-people">${c.members.map((m) => `<span class="tc-person"><span class="tc-person-avatar">${esc(initials(m.display_name))}</span>${esc(m.display_name)}${m.role !== "owner" ? `<button type="button" class="tc-person-remove" data-remove-participant="${esc(m.member_id)}" aria-label="Hapus ${esc(m.display_name)}">×</button>` : ""}</span>`).join("")}</div>` : ""}<div class="tc-inline-search"><input id="tcInviteSearch" type="search" placeholder="Cari anggota untuk diundang…" autocomplete="off"><div id="tcInviteResults" class="tc-invite-results" hidden></div></div></section>`
      : "";
    const myPanel = my ? `<section class="tc-detail-section"><div class="tc-section-mini"><h3>Kontribusimu</h3>${statusChip(my.status === "withdrawn" ? "withdrawn" : my.status === "submitted" ? "submitted" : "draft")}</div>${my.locked ? `<p class="tc-note">Kenanganmu ikut tersegel. Kamu bisa membukanya kembali saat capsule dibuka.</p>` : `<div class="tc-my-memory">${my.content ? `<p>${esc(my.content).replace(/\n/g, "<br>")}</p>` : ""}${my.images?.length ? `<div class="tc-my-images">${my.images.map((img) => signedPathAttr(img.thumb_path || img.storage_path, "", "Foto kontribusiku")).join("")}</div>` : ""}</div>`}${c.can_withdraw && my.status !== "withdrawn" ? `<button type="button" class="tc-link danger" id="tcWithdrawBtn">Hapus kontribusi</button>` : ""}</section>` : "";
    shell.innerHTML = `<div class="tc-detail-inner">
      <div class="tc-detail-top">
        <button type="button" class="tc-detail-close" data-detail-close aria-label="Tutup detail">×</button>
        <div class="tc-detail-eyebrow">${esc(typeLabel(c.type))} ${c.batch_label ? "· " + esc(c.batch_label) : ""} ${c.event_title ? "· " + esc(c.event_title) : ""}</div>
      </div>
      <div class="tc-detail-cover">${cover}<div class="tc-detail-cover-shade"></div><div class="tc-detail-cover-badges">${statusChip(c.status)}${c.featured ? `<span class="tc-chip featured">★ Featured</span>` : ""}</div></div>
      <header class="tc-detail-head">
        <div>
          <h1 id="tcDetailTitle">${esc(c.title)}</h1>
          <p class="tc-detail-desc">${esc(c.description || "Belum ada deskripsi.")}</p>
          <div class="tc-detail-meta">
            <span>oleh <b>${esc(c.creator_name || "Anggota")}</b></span>
            <span>${esc(typeLabel(c.type))}</span>
            <span>${c.contribution_count || 0} kenangan</span>
            ${participation ? `<span>${participation.contributed} dari ${participation.eligible} anggota telah berkontribusi</span>` : ""}
          </div>
        </div>
        <div class="tc-detail-actions">${actions.join("")}</div>
      </header>
      <div class="tc-detail-grid">
        <div class="tc-detail-main">
          ${isOpen ? `<section class="tc-detail-section tc-opened-panel"><div class="tc-section-mini"><h3>Kenangan di dalam capsule</h3><span class="tc-chip opened">${statusMeta(c.status).label}</span></div><div id="tcDetailMemories">${canRead ? `<div class="tc-open-cta"><div class="tc-open-cta-art" aria-hidden="true">✦</div><div><h3>Capsule ini sudah terbuka.</h3><p>Buka perlahan dan baca kenangan yang disimpan untuk momen ini.</p></div><button type="button" class="tc-btn primary" id="tcRevealBtn">Buka kenangan</button></div>` : `<p class="tc-note">Capsule sudah terbuka, tetapi akunmu tidak termasuk audiens yang diizinkan membaca isinya.</p>`}</div></section>` : ""}
          ${sealed ? `<section class="tc-detail-section tc-locked-panel"><div class="tc-lock-art" aria-hidden="true"><span class="tc-lock-ring"></span><span class="tc-lock-star">✦</span></div><div><h3>Masih tersegel</h3><p>${esc(lockCopy)}</p>${c.opening_type === "scheduled" ? `<div class="tc-countdown" data-countdown="${esc(c.scheduled_opening_at)}">${esc(countdown(c.scheduled_opening_at))}</div>` : ""}<p class="tc-note">Countdown hanya tampilan. Pembukaan diverifikasi oleh server.</p></div></section>` : ""}
          ${isDraft ? `<section class="tc-detail-section tc-draft-panel"><h3>Draft belum diaktifkan</h3><p>Aktifkan capsule agar peserta dapat melihat metadata dan mulai berkontribusi. Isi tetap tersegel sampai waktu pembukaan.</p></section>` : ""}
          <section class="tc-detail-section" id="tcContributionHost" hidden></section>
          ${myPanel}
          ${participation ? `<section class="tc-detail-section"><div class="tc-section-mini"><h3>Partisipasi</h3><span class="tc-badge">${participation.percent}%</span></div><div class="tc-progress"><span style="width:${Math.min(100, Number(participation.percent) || 0)}%"></span></div><p class="tc-note">${participation.contributed} dari ${participation.eligible} anggota sudah menyimpan kenangan. Anggota yang belum berkontribusi tidak ditampilkan di sini.</p></section>` : ""}
          ${memberPanel}
          ${invitePanel}
        </div>
        <aside class="tc-detail-side">
          <section class="tc-detail-section"><h3>Waktu pembukaan</h3><p class="tc-side-strong">${esc(openingLabel(c))}</p>${c.opening_type === "scheduled" && !isOpen ? `<p class="tc-note">${esc(countdown(c.scheduled_opening_at))} lagi</p>` : ""}${c.contribution_deadline ? `<hr><h3>Batas kontribusi</h3><p class="tc-side-strong">${esc(fmtDateTime(c.contribution_deadline))}</p>` : ""}<hr><h3>Dibuat</h3><p class="tc-side-strong">${esc(fmtDate(c.created_at))}</p>${c.sealed_at ? `<p class="tc-note">Disegel ${esc(fmtDate(c.sealed_at))}</p>` : ""}${c.opened_at ? `<p class="tc-note">Dibuka ${esc(fmtDate(c.opened_at))}</p>` : ""}</section>
          <section class="tc-detail-section"><h3>Timeline</h3><ol class="tc-mini-timeline">${(c.timeline || []).map((t) => `<li class="${t.done ? "done" : ""}"><span aria-hidden="true"></span><div><b>${esc(t.label)}</b><small>${esc(fmtDate(t.at))}</small></div></li>`).join("")}</ol></section>
        </aside>
      </div>
    </div>`;
    hydrateStorage(shell);
    const closeButton = shell.querySelector("[data-detail-close]");
    setTimeout(() => closeButton?.focus(), 30);
  }

  async function loadContents() {
    const c = state.detail;
    if (!c || !c.can_read_contents) return;
    const target = $("#tcDetailMemories");
    if (target) target.innerHTML = loadingBlock("Membuka kenangan…");
    const data = await state.ctx.rpc("capsule_get_contents", { p_id: c.id });
    state.detailContents = data;
    state.detailLoaded = true;
    if (target) {
      target.innerHTML = renderContents(data, c.is_owner && c.type !== "personal");
      hydrateStorage(target);
    }
  }

  function renderContents(data, canModerate = false) {
    const contributions = data.contributions || [];
    if (!contributions.length) {
      return `<div class="tc-empty small"><h3>Belum ada kenangan di dalamnya</h3><p>Capsule ini dibuka tanpa kontribusi.</p></div>`;
    }
    return `<div class="tc-memory-list">${contributions.map((c) => {
      const images = (c.images || []).map((img, i) => `<button type="button" class="tc-memory-image" data-lightbox="${esc(c.id)}" data-image-index="${i}" aria-label="Perbesar foto ${i + 1}">${signedPathAttr(img.thumb_path || img.storage_path, "", img.caption || "Kenangan")}</button>`).join("");
      return `<article class="tc-memory" data-contribution-id="${esc(c.id)}">
        <header><span class="tc-memory-avatar">${esc(initials(c.contributor_name))}</span><div><b>${esc(c.contributor_name || "Anonim")}</b><small>${esc(fmtDateTime(c.submitted_at))}</small></div>${canModerate ? `<button type="button" class="tc-icon-btn tc-report-btn" data-owner-hide="${esc(c.id)}" aria-label="Sembunyikan kenangan ini" title="Sembunyikan sebagai pemilik capsule">◌</button>` : ""}<button type="button" class="tc-icon-btn tc-report-btn" data-report-contribution="${esc(c.id)}" aria-label="Laporkan kenangan ini">!</button></header>
        ${c.content ? `<p class="tc-memory-copy">${esc(c.content).replace(/\n/g, "<br>")}</p>` : ""}
        ${images ? `<div class="tc-memory-images">${images}</div>` : ""}
      </article>`;
    }).join("")}</div>`;
  }

  async function openReveal() {
    const c = state.detail;
    if (!c) return;
    const dialog = $("#tcRevealDialog");
    const body = $("#tcRevealBody");
    body.innerHTML = `<div class="tc-reveal-stage"><div class="tc-reveal-vignette"></div><div class="tc-reveal-capsule" aria-hidden="true"><span>✦</span></div><div class="tc-reveal-copy"><div class="tc-eyebrow">CAPSULE TERBUKA</div><h2 id="tcRevealTitle">${esc(c.title)}</h2><p>Disimpan ${esc(fmtDate(c.sealed_at || c.created_at))} · dibuka ${esc(fmtDate(c.opened_at))}</p><button type="button" class="tc-btn primary" id="tcRevealContinue">Baca kenangan</button></div></div>`;
    dialog.showModal();
    const continueBtn = $("#tcRevealContinue");
    continueBtn?.addEventListener("click", async () => {
      dialog.close();
      await loadContents();
      $("#tcDetailMemories")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, { once: true });
  }

  /* ----------------------------------------------------------------------
     Notifications
     ---------------------------------------------------------------------- */

  async function loadNotifications() {
    state.notifications = await state.ctx.rpc("capsule_notifications");
    notifyBellCount();
    renderNotifications();
  }

  function renderNotifications() {
    const list = $("#tcNotificationList");
    if (!list) return;
    const items = state.notifications?.items || [];
    if (!items.length) {
      list.innerHTML = emptyState("Belum ada notifikasi", "Kabar tentang undangan, batas kontribusi, dan capsule yang dibuka akan muncul di sini.");
      return;
    }
    list.innerHTML = items.map((n) => `<button type="button" class="tc-notification ${n.read_at ? "" : "unread"}" ${n.capsule_id ? `data-open-capsule="${esc(n.capsule_id)}"` : ""}><span class="tc-notification-icon">${n.kind === "invitation" ? "✉" : n.kind === "capsule_opened" ? "◉" : n.kind === "contribution_reminder" ? "⌁" : "◇"}</span><span><b>${esc(n.title)}</b><small>${esc(n.body || "")}</small><time>${esc(fmtShort(n.created_at))}</time></span></button>`).join("");
  }

  function toggleNotifications(open) {
    const panel = $("#tcNotifications");
    if (!panel) return;
    const next = open == null ? panel.hidden : open;
    panel.hidden = !next;
    $("#tcBellBtn")?.setAttribute("aria-expanded", String(next));
    if (next) {
      loadNotifications().catch((error) => toast(error.message));
      setTimeout(() => $("#tcNotificationsClose")?.focus(), 30);
    }
  }

  async function markAllRead() {
    await state.ctx.rpc("capsule_mark_notifications_read", { p_ids: null });
    await loadNotifications();
  }

  /* ----------------------------------------------------------------------
     Image validation / optimization / upload
     ---------------------------------------------------------------------- */

  const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

  async function fileBytes(file) {
    return new Uint8Array(await file.arrayBuffer());
  }

  function sniffImage(bytes) {
    if (!bytes || bytes.length < 12) return "";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
    if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
        String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
    return "";
  }

  async function validateImage(file) {
    const allowed = state.settings.allowed_image_types || IMAGE_TYPES;
    const maxBytes = Number(state.settings.max_image_bytes) || 5242880;
    if (file.size > Math.max(maxBytes, 10485760)) throw new Error("Ukuran foto melebihi batas.");
    const bytes = await fileBytes(file);
    const mime = sniffImage(bytes);
    if (!mime || !allowed.includes(mime)) throw new Error("Isi file bukan foto JPEG, PNG, atau WebP yang valid.");
    return { mime };
  }

  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => decodeImage(file));
    }
    return decodeImage(file);
  }

  function decodeImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Foto tidak dapat dibaca.")); };
      image.src = url;
    });
  }

  function drawScaled(bitmap, maxSize) {
    const width = bitmap.width || bitmap.naturalWidth;
    const height = bitmap.height || bitmap.naturalHeight;
    const scale = Math.min(1, maxSize / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
  }

  async function optimizeImage(file) {
    const { mime } = await validateImage(file);
    const bitmap = await loadBitmap(file);
    try {
      const full = drawScaled(bitmap, 2200);
      const thumb = drawScaled(bitmap, 640);
      let outputMime = "image/webp";
      let fullBlob = await canvasToBlob(full, outputMime, 0.84);
      let thumbBlob = await canvasToBlob(thumb, outputMime, 0.78);
      if (!fullBlob || !thumbBlob) {
        outputMime = "image/jpeg";
        fullBlob = await canvasToBlob(full, outputMime, 0.86);
        thumbBlob = await canvasToBlob(thumb, outputMime, 0.8);
      }
      if (!fullBlob || !thumbBlob) throw new Error("Foto tidak dapat dioptimalkan.");
      const maxBytes = Number(state.settings.max_image_bytes) || 5242880;
      if (fullBlob.size > maxBytes) {
        throw new Error("Foto masih melebihi batas setelah dioptimalkan. Pilih foto yang lebih kecil.");
      }
      return {
        fullBlob, thumbBlob, mime: outputMime,
        width: full.width, height: full.height,
        original: file.name, originalMime: mime,
      };
    } finally {
      if (bitmap.close) bitmap.close();
    }
  }

  function uploadObject(path, blob, mime, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", state.ctx.env.url + "/storage/v1/object/jetro-capsule/" + path.split("/").map(encodeURIComponent).join("/"));
      xhr.setRequestHeader("apikey", state.ctx.env.key);
      xhr.setRequestHeader("Authorization", "Bearer " + state.ctx.session.access_token);
      xhr.setRequestHeader("Content-Type", mime);
      xhr.setRequestHeader("x-upsert", "false");
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
        else {
          let message = "Unggah foto gagal.";
          try { message = JSON.parse(xhr.responseText).message || message; } catch (e) {}
          reject(new Error(message));
        }
      };
      xhr.onerror = () => reject(new Error("Koneksi unggah terputus."));
      xhr.ontimeout = () => reject(new Error("Unggah foto melewati batas waktu."));
      xhr.send(blob);
    });
  }

  function extensionFor(mime) {
    return mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  }

  async function uploadMemoryImages(capsuleId, contributionId, files, listEl) {
    const out = [];
    let index = 0;
    for (const file of files) {
      index += 1;
      const row = document.createElement("div");
      row.className = "tc-upload-row";
      row.innerHTML = `<span class="tc-upload-name">${esc(file.name)}</span><span class="tc-upload-state">Menyiapkan…</span><span class="tc-upload-track"><i></i></span>`;
      listEl?.appendChild(row);
      const bar = row.querySelector(".tc-upload-track i");
      const status = row.querySelector(".tc-upload-state");
      try {
        const optimized = await optimizeImage(file);
        const stem = crypto.randomUUID();
        const ext = extensionFor(optimized.mime);
        const path = `${capsuleId}/${state.profile.id}/${contributionId}/${stem}.${ext}`;
        const thumbPath = `${capsuleId}/${state.profile.id}/${contributionId}/thumbs/${stem}.${ext}`;
        status.textContent = "Mengunggah…";
        await uploadObject(path, optimized.fullBlob, optimized.mime, (pct) => { bar.style.width = pct + "%"; });
        await uploadObject(thumbPath, optimized.thumbBlob, optimized.mime, (pct) => { bar.style.width = Math.max(60, pct) + "%"; });
        status.textContent = "Mencatat…";
        const image = await state.ctx.rpc("capsule_register_image", {
          p_contribution_id: contributionId,
          p_storage_path: path,
          p_thumb_path: thumbPath,
          p_original_filename: optimized.original,
          p_mime_type: optimized.mime,
          p_file_size: optimized.fullBlob.size,
          p_width: optimized.width,
          p_height: optimized.height,
          p_caption: "",
          p_display_order: index - 1,
        });
        row.classList.add("done");
        status.textContent = "Tersimpan";
        bar.style.width = "100%";
        out.push(image);
      } catch (error) {
        row.classList.add("error");
        status.textContent = error.message || "Gagal";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "tc-link";
        retry.textContent = "Coba lagi";
        retry.addEventListener("click", () => {
          row.remove();
          uploadMemoryImages(capsuleId, contributionId, [file], listEl)
            .then((rows) => { if (rows.length) toast("Foto berhasil diunggah ulang."); })
            .catch((retryError) => toast(retryError.message));
        }, { once: true });
        row.appendChild(retry);
        toast("Foto " + file.name + " gagal: " + (error.message || "coba lagi"));
      }
    }
    return out;
  }

  async function uploadCover(capsuleId, file) {
    const optimized = await optimizeImage(file);
    const stem = crypto.randomUUID();
    const ext = extensionFor(optimized.mime);
    const path = `${capsuleId}/cover/${stem}.${ext}`;
    await uploadObject(path, optimized.fullBlob, optimized.mime);
    await state.ctx.rpc("capsule_update", {
      p_id: capsuleId,
      p_payload: { cover_image_path: path },
    });
    return path;
  }

  /* ----------------------------------------------------------------------
     Create flow
     ---------------------------------------------------------------------- */

  function rosterPayload(batchId) {
    try {
      const cohorts = state.cohorts.length ? state.cohorts : (window.JETRO_ANGKATAN_DATA?.cohorts || []);
      const cohort = cohorts.find((c) => c.id === batchId);
      if (!cohort) return [];
      const divisions = new Map((cohort.divisions || []).map((d) => [d.id, d.name]));
      return (cohort.members || []).slice(0, 500).map((member) => ({
        member_ref: member.id,
        display_name: member.displayName || member.name,
        roadster_number: member.idJetro,
        division_name: divisions.get(member.divisionId) || "",
        photo_path: member.thumbPath || member.photoPath || "",
      }));
    } catch (e) { return []; }
  }

  function defaultDeadline() {
    const days = Number(state.settings.default_contribution_deadline_days) || 30;
    return toLocalInput(new Date(Date.now() + days * 86400000).toISOString());
  }

  function defaultOpening() {
    return toLocalInput(new Date(Date.now() + 365 * 86400000).toISOString());
  }

  function openCreate() {
    if (state.settings.creation_enabled === false) {
      toast("Pembuatan capsule sedang dinonaktifkan admin.");
      return;
    }
    state.create = {
      step: 1,
      draftId: null,
      contributionId: null,
      coverFile: null,
      coverPreview: null,
      files: [],
      members: [],
      uploadedImages: [],
      searchTimer: 0,
      eventsLoaded: false,
    };
    const form = $("#tcCreateForm");
    form?.reset();
    $("#tcDescription").value = "";
    $("#tcCategory").value = "Kenangan";
    $("#tcContributionsEnabled").checked = true;
    $("#tcAllowAnonymous").checked = true;
    $("#tcMaxImages").value = String(state.settings.max_images_per_contribution || 12);
    $("#tcDeadline").value = defaultDeadline();
    $("#tcOpeningAt").value = defaultOpening();
    const policy = ["scheduled", "milestone", "manual"].includes(state.settings.default_opening_policy)
      ? state.settings.default_opening_policy : "scheduled";
    $("#tcOpeningType").value = policy;
    $("#tcScheduledWrap").hidden = policy !== "scheduled";
    $("#tcMilestoneWrap").hidden = policy !== "milestone";
    try {
      const cohorts = (state.cohorts.length ? state.cohorts : (window.JETRO_ANGKATAN_DATA?.cohorts || []))
        .filter((c) => c.available !== false);
      if (cohorts.length) {
        $("#tcBatch").innerHTML = cohorts.map((c) =>
          `<option value="${esc(c.id)}">${esc([c.title || c.name, c.period].filter(Boolean).join(" · "))}</option>`
        ).join("");
      }
    } catch (e) {}
    $("#tcVisibility").innerHTML = `<option value="private">Hanya aku</option><option value="members">Semua anggota Jetro Hub</option>`;
    $("#tcVisibility").value = "private";
    $("#tcShareAfter").checked = false;
    $("#tcMemberPicks").innerHTML = "";
    $("#tcUploadList").innerHTML = "";
    $("#tcCreatePreview").innerHTML = "";
    $("#tcCoverPreview").innerHTML = "<span>Belum ada sampul</span>";
    $("#tcCreateError").textContent = "";
    $("#tcSealConfirm").checked = false;
    setCreateStep(1);
    updateCreateTypeUi();
    loadEventOptions();
    $("#tcCreateDialog").showModal();
  }

  function closeCreate() {
    $("#tcCreateDialog").close();
    if (state.create?.coverPreview) URL.revokeObjectURL(state.create.coverPreview);
    state.create = null;
  }

  function setCreateStep(step) {
    if (!state.create) return;
    state.create.step = Math.max(1, Math.min(7, step));
    $$("[data-create-step]").forEach((section) => {
      section.hidden = Number(section.dataset.createStep) !== state.create.step;
    });
    $$("[data-step-dot]").forEach((dot) => {
      const n = Number(dot.dataset.stepDot);
      dot.classList.toggle("active", n === state.create.step);
      dot.classList.toggle("done", n < state.create.step);
      if (n === state.create.step) dot.setAttribute("aria-current", "step");
      else dot.removeAttribute("aria-current");
    });
    $("#tcCreateBack").disabled = state.create.step === 1;
    const next = $("#tcCreateNext");
    next.textContent = state.create.step === 7 ? "Segel & simpan" : state.create.step === 6 ? "Lanjut ke segel" : "Lanjut";
    next.classList.toggle("primary", true);
    $("#tcCreateStatus").textContent = "";
    $("#tcCreateError").textContent = "";
    if (state.create.step === 6) renderCreatePreview();
    if (state.create.step === 7) updateSealCopy();
  }

  function updateCreateTypeUi() {
    const type = $("#tcType")?.value || "personal";
    $("#tcAudiencePersonal").hidden = type !== "personal";
    $("#tcAudienceBatch").hidden = type !== "batch";
    $("#tcAudienceEvent").hidden = type !== "event";
    $("#tcAudienceInvite").hidden = !["collaborative", "event"].includes(type);
    $("#tcShareWrap").hidden = type !== "personal";
    const visibility = $("#tcVisibility");
    if (type === "personal") {
      visibility.innerHTML = `<option value="private">Hanya aku</option><option value="members">Semua anggota Jetro Hub</option>`;
      visibility.value = $("#tcShareAfter").checked ? "members" : "private";
    } else if (type === "batch") {
      visibility.innerHTML = `<option value="batch">Anggota batch</option><option value="members">Semua anggota Jetro Hub</option>`;
      visibility.value = "batch";
    } else {
      visibility.innerHTML = `<option value="invited">Peserta yang diundang</option><option value="batch">Anggota batch</option><option value="members">Semua anggota Jetro Hub</option>`;
      visibility.value = "invited";
    }
  }

  async function loadEventOptions() {
    if (!state.create || state.create.eventsLoaded) return;
    try {
      const response = await state.ctx.authFetch("/rest/v1/agenda_events?select=id,title,event_date&order=event_date.desc&limit=40");
      const rows = response.ok ? await response.json() : [];
      const select = $("#tcEvent");
      select.innerHTML = `<option value="">Pilih event…</option>` + rows.map((row) =>
        `<option value="${esc(row.id)}">${esc(row.title)} · ${esc(fmtShort(row.event_date))}</option>`
      ).join("");
      state.create.eventsLoaded = true;
    } catch (error) {
      toast("Event belum dapat dimuat: " + error.message);
    }
  }

  function validateCreateStep(step) {
    const error = $("#tcCreateError");
    error.textContent = "";
    const fail = (message) => { error.textContent = message; return false; };
    if (step === 1) {
      if (!$("#tcTitle").value.trim()) return fail("Judul capsule wajib diisi.");
      if ($("#tcTitle").value.trim().length > 140) return fail("Judul maksimal 140 karakter.");
    }
    if (step === 2) {
      const type = $("#tcType").value;
      if (type === "batch" && !$("#tcBatch").value) return fail("Pilih batch.");
      if (type === "event" && !$("#tcEvent").value) return fail("Pilih event.");
      if (type === "collaborative" && !state.create.members.length) return fail("Pilih minimal satu anggota untuk capsule kolaboratif.");
    }
    if (step === 3) {
      if ($("#tcContributionsEnabled").checked && !$("#tcDeadline").value) return fail("Batas kontribusi wajib diisi.");
      if ($("#tcContributionsEnabled").checked && $("#tcDeadline").value &&
          new Date($("#tcDeadline").value).getTime() <= Date.now()) {
        return fail("Batas kontribusi harus di masa depan.");
      }
    }
    if (step === 4) {
      const opening = $("#tcOpeningType").value;
      if (opening === "scheduled" && !$("#tcOpeningAt").value) return fail("Tanggal pembukaan wajib diisi.");
      if (opening === "scheduled" && new Date($("#tcOpeningAt").value).getTime() <= Date.now()) return fail("Tanggal pembukaan harus di masa depan.");
      if (opening === "milestone" && !$("#tcMilestone").value.trim()) return fail("Nama milestone wajib diisi.");
    }
    return true;
  }

  function createPayload() {
    const type = $("#tcType").value;
    const batchId = type === "batch" ? $("#tcBatch").value : null;
    const cohort = batchId
      ? (state.cohorts.length ? state.cohorts : (window.JETRO_ANGKATAN_DATA?.cohorts || [])).find((c) => c.id === batchId)
      : null;
    return {
      title: $("#tcTitle").value.trim(),
      description: $("#tcDescription").value.trim(),
      type,
      category: $("#tcCategory").value.trim() || "Kenangan",
      batch_id: batchId,
      batch_label: cohort ? [cohort.title || cohort.name, cohort.period].filter(Boolean).join(" · ") : (batchId || null),
      roster: type === "batch" ? rosterPayload(batchId) : undefined,
      event_id: type === "event" ? $("#tcEvent").value : null,
      member_ids: ["collaborative", "event"].includes(type) ? state.create.members : [],
      visibility: $("#tcVisibility").value,
      opening_type: $("#tcOpeningType").value,
      scheduled_opening_at: $("#tcOpeningType").value === "scheduled" && $("#tcOpeningAt").value
        ? new Date($("#tcOpeningAt").value).toISOString() : null,
      milestone_name: $("#tcOpeningType").value === "milestone" ? $("#tcMilestone").value.trim() : null,
      contribution_deadline: $("#tcDeadline").value ? new Date($("#tcDeadline").value).toISOString() : null,
      contributions_enabled: $("#tcContributionsEnabled").checked,
      max_images_per_contribution: Number($("#tcMaxImages").value) || 12,
      allow_anonymous: $("#tcAllowAnonymous").checked,
      share_after_opening: $("#tcShareAfter").checked,
    };
  }

  async function ensureDraft() {
    if (state.create.draftId) {
      await state.ctx.rpc("capsule_update", { p_id: state.create.draftId, p_payload: createPayload() });
      return state.create.draftId;
    }
    const created = await state.ctx.rpc("capsule_create", { p_payload: createPayload() });
    state.create.draftId = created.id;
    if (state.create.coverFile) {
      try {
        const path = await uploadCover(created.id, state.create.coverFile);
        state.create.coverFile = null;
        state.create.coverPath = path;
      } catch (error) {
        toast("Sampul gagal diunggah: " + error.message);
      }
    }
    return created.id;
  }

  async function saveCreateMemory(submit) {
    const capsuleId = await ensureDraft();
    const content = $("#tcMemoryContent").value;
    let contribution = await state.ctx.rpc("capsule_contribute", {
      p_capsule_id: capsuleId,
      p_content: content,
      p_display_anonymously: $("#tcAnonContribution").checked,
      p_submit: false,
    });
    state.create.contributionId = contribution.id;
    if (state.create.files.length) {
      const list = $("#tcUploadList");
      list.innerHTML = "";
      const uploaded = await uploadMemoryImages(capsuleId, contribution.id, state.create.files, list);
      state.create.uploadedImages = uploaded;
      state.create.files = [];
    }
    contribution = await state.ctx.rpc("capsule_contribute", {
      p_capsule_id: capsuleId,
      p_content: content,
      p_display_anonymously: $("#tcAnonContribution").checked,
      p_submit: !!submit,
    });
    state.create.contributionId = contribution.id;
    return contribution;
  }

  async function renderCreatePreview() {
    const target = $("#tcCreatePreview");
    target.innerHTML = loadingBlock("Menyiapkan pratinjau…");
    try {
      const capsuleId = await ensureDraft();
      const data = await state.ctx.rpc("capsule_get", { p_id: capsuleId });
      const preview = {
        ...data,
        description: data.description || "Belum ada deskripsi.",
        contribution_count: data.my_contribution ? 1 : 0,
      };
      const my = data.my_contribution;
      target.innerHTML = `<div class="tc-preview-frame">
        <div class="tc-preview-banner"><div class="tc-preview-seal" aria-hidden="true">✦</div><div><div class="tc-eyebrow">PRATINJAU SETELAH DIBUKA</div><h3>${esc(preview.title)}</h3><p>${esc(preview.description)}</p><div class="tc-preview-meta">${statusChip(preview.status)}<span>${esc(typeLabel(preview.type))}</span><span>${esc(openingLabel(preview))}</span></div></div></div>
        <div class="tc-preview-memory"><h4>Kenanganmu</h4>${my?.content ? `<p>${esc(my.content).replace(/\n/g, "<br>")}</p>` : `<p class="tc-muted">Belum ada tulisan. Kamu masih dapat menambahkannya sebelum menyegel.</p>`}${my?.images?.length ? `<div class="tc-preview-images">${my.images.map((img) => signedPathAttr(img.thumb_path || img.storage_path, "", "Pratinjau foto")).join("")}</div>` : ""}</div>
        <p class="tc-note">Pratinjau ini hanya terlihat olehmu. Peserta lain baru dapat membaca isi setelah capsule dibuka.</p>
      </div>`;
      await hydrateStorage(target);
    } catch (error) {
      target.innerHTML = `<div class="tc-form-error">${esc(error.message)}</div>`;
    }
  }

  function updateSealCopy() {
    const isPersonal = $("#tcType").value === "personal";
    const enabled = $("#tcContributionsEnabled").checked && !isPersonal;
    const copy = $("#tcSealCopy");
    const button = $("#tcCreateNext");
    if (copy) {
      copy.textContent = enabled
        ? "Capsule akan disegel dari pembacaan, tetapi kontribusi tetap dibuka sampai batas waktu. Setelah batas tercapai, isi terkunci sampai waktu pembukaan."
        : "Kontribusi ditutup. Setelah disegel, kenangan tidak dapat dibaca sampai kondisi pembukaan terpenuhi.";
    }
    if (button) button.textContent = enabled ? "Aktifkan & segel" : "Segel capsule";
  }

  async function finalizeCreate() {
    if (!$("#tcSealConfirm").checked) {
      $("#tcCreateError").textContent = "Centang konfirmasi sebelum menyegel capsule.";
      return;
    }
    const error = $("#tcCreateError");
    error.textContent = "";
    const button = $("#tcCreateNext");
    button.disabled = true;
    button.textContent = "Menyegel…";
    try {
      const capsuleId = await ensureDraft();
      if ($("#tcMemoryContent").value.trim() || state.create.files.length || state.create.uploadedImages.length) {
        await saveCreateMemory(true);
      }
      const contributionsOpen = $("#tcContributionsEnabled").checked && $("#tcType").value !== "personal";
      const result = await state.ctx.rpc("capsule_publish", { p_id: capsuleId, p_seal: !contributionsOpen });
      closeCreate();
      await loadAll(false);
      setView("mine");
      await openDetail(result.id);
      toast(contributionsOpen ? "Capsule aktif dan menerima kontribusi." : "Capsule berhasil disegel.");
    } catch (err) {
      error.textContent = err.message || "Capsule gagal disegel.";
      button.disabled = false;
      updateSealCopy();
    }
  }

  async function nextCreateStep() {
    if (!state.create) return;
    if (!validateCreateStep(state.create.step)) return;
    if (state.create.step === 4) {
      const status = $("#tcCreateStatus");
      status.textContent = "Menyiapkan draft…";
      $("#tcCreateNext").disabled = true;
      try {
        await ensureDraft();
        setCreateStep(5);
      } catch (error) {
        $("#tcCreateError").textContent = error.message;
      } finally {
        $("#tcCreateNext").disabled = false;
      }
      return;
    }
    if (state.create.step === 5) {
      const status = $("#tcCreateStatus");
      status.textContent = "Menyimpan kenangan…";
      $("#tcCreateNext").disabled = true;
      try {
        await saveCreateMemory(false);
        setCreateStep(6);
      } catch (error) {
        $("#tcCreateError").textContent = error.message;
      } finally {
        $("#tcCreateNext").disabled = false;
      }
      return;
    }
    if (state.create.step === 7) {
      await finalizeCreate();
      return;
    }
    setCreateStep(state.create.step + 1);
  }

  function addMemberPick(member) {
    if (!state.create || state.create.members.includes(member.id)) return;
    state.create.members.push(member.id);
    const picks = $("#tcMemberPicks");
    const chip = document.createElement("span");
    chip.className = "tc-pick";
    chip.dataset.memberId = member.id;
    chip.innerHTML = `<span>${esc(initials(member.display_name))}</span>${esc(member.display_name)}<button type="button" aria-label="Hapus ${esc(member.display_name)}">×</button>`;
    chip.querySelector("button").addEventListener("click", () => {
      state.create.members = state.create.members.filter((id) => id !== member.id);
      chip.remove();
    });
    picks.appendChild(chip);
  }

  async function searchMembers(query) {
    if (!query.trim()) return;
    const results = await state.ctx.rpc("capsule_search_members", { p_query: query.trim() });
    const box = $("#tcMemberResults");
    if (!box) return;
    box.innerHTML = results.length
      ? results.map((m) => `<button type="button" class="tc-member-result" data-pick-member='${esc(JSON.stringify(m))}'>${esc(initials(m.display_name))}<span>${esc(m.display_name)}<small>${esc(m.role)}</small></span></button>`).join("")
      : `<p class="tc-muted">Tidak ada anggota yang cocok.</p>`;
  }

  function openInviteSearch(inputEl, resultsEl, currentMembers) {
    let timer = 0;
    inputEl.addEventListener("input", () => {
      clearTimeout(timer);
      const query = inputEl.value.trim();
      if (query.length < 2) { resultsEl.hidden = true; return; }
      timer = setTimeout(async () => {
        try {
          const results = await state.ctx.rpc("capsule_search_members", { p_query: query });
          resultsEl.hidden = false;
          resultsEl.innerHTML = results.length
            ? results.map((m) => `<button type="button" class="tc-member-result" data-invite-member="${esc(m.id)}"><span>${esc(initials(m.display_name))}</span><span>${esc(m.display_name)}<small>${esc(m.role)}</small></span></button>`).join("")
            : `<p class="tc-muted">Tidak ada anggota yang cocok.</p>`;
        } catch (error) { toast(error.message); }
      }, 220);
    });
    resultsEl.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-invite-member]");
      if (!button) return;
      const id = button.dataset.inviteMember;
      if (!currentMembers) return;
      currentMembers.add(id);
      resultsEl.hidden = true;
      inputEl.value = "";
      await updateDetailParticipants(currentMembers);
    });
  }

  async function updateDetailParticipants(memberSet) {
    const c = state.detail;
    if (!c) return;
    try {
      const updated = await state.ctx.rpc("capsule_set_participants", { p_id: c.id, p_member_ids: [...memberSet] });
      state.detail = updated;
      renderDetail();
      await loadAll(false);
      toast("Peserta diperbarui.");
    } catch (error) { toast(error.message); }
  }

  /* ----------------------------------------------------------------------
     Detail contribution actions
     ---------------------------------------------------------------------- */

  function openContributionEditor() {
    const c = state.detail;
    if (!c) return;
    const existing = c.my_contribution;
    const area = $("#tcContributionHost");
    if (!area) return;
    area.hidden = false;
    area.innerHTML = `<form class="tc-contribution-form" id="tcContributionForm">
      <div class="tc-card-like-head"><div><div class="tc-eyebrow">KENANGAN UNTUK CAPSULE</div><h3>${existing ? "Ubah kenanganku" : "Tulis kenangan"}</h3></div>${existing ? statusChip(existing.status) : ""}</div>
      <label class="tc-field"><span>Tulisan</span><textarea id="tcContributionContent" rows="8" maxlength="12000" placeholder="Tulis surat, kesan, atau pesan untuk masa depan…">${esc(existing?.content || "")}</textarea><small class="tc-counter" id="tcContributionCounter">0 / 12.000</small></label>
      <label class="tc-check"><input id="tcContributionAnon" type="checkbox" ${existing?.display_anonymously ? "checked" : ""}><span>Tampilkan sebagai Anonim setelah dibuka</span></label>
      ${existing?.images?.length ? `<div class="tc-existing-images">${existing.images.map((img, index) => `<div class="tc-existing-image-wrap"><div class="tc-existing-image" data-image-id="${esc(img.id)}">${signedPathAttr(img.thumb_path || img.storage_path, "", img.caption || "Foto tersimpan")}<div class="tc-image-tools"><button type="button" class="tc-icon-btn" data-move-image="up" data-image-id="${esc(img.id)}" ${index === 0 ? "disabled" : ""} aria-label="Naikkan urutan foto">↑</button><button type="button" class="tc-icon-btn" data-move-image="down" data-image-id="${esc(img.id)}" ${index === existing.images.length - 1 ? "disabled" : ""} aria-label="Turunkan urutan foto">↓</button><button type="button" class="tc-icon-btn" data-delete-image="${esc(img.id)}" aria-label="Hapus foto">×</button></div></div><input class="tc-image-caption" data-image-caption="${esc(img.id)}" maxlength="500" value="${esc(img.caption || "")}" placeholder="Caption foto…" aria-label="Caption foto"></div>`).join("")}</div>` : ""}
      <div class="tc-field"><span>Tambah foto</span><input id="tcContributionFiles" type="file" accept="image/jpeg,image/png,image/webp" multiple class="tc-file-input"><label for="tcContributionFiles" class="tc-btn ghost sm">Pilih foto</label><div class="tc-upload-list" id="tcContributionUploads"></div></div>
      <div class="tc-dialog-actions"><button type="button" class="tc-btn ghost" id="tcContributionCancel">Batal</button><button type="button" class="tc-btn ghost" id="tcSaveDraft">Simpan draft</button><button type="button" class="tc-btn primary" id="tcSubmitContribution">Simpan kenangan</button></div>
      <div class="tc-form-error" id="tcContributionError" role="alert"></div>
    </form>`;
    hydrateStorage(area);
    const counter = $("#tcContributionCounter");
    const content = $("#tcContributionContent");
    const updateCounter = () => { counter.textContent = content.value.length.toLocaleString("id-ID") + " / 12.000"; };
    content.addEventListener("input", updateCounter);
    updateCounter();
    $("#tcContributionFiles")?.addEventListener("change", (event) => {
      const list = $("#tcContributionUploads");
      if (!list) return;
      const files = [...(event.target.files || [])];
      list.innerHTML = files.map((file) => `<div class="tc-upload-row has-thumb"><img class="tc-upload-thumb" src="${URL.createObjectURL(file)}" alt=""><span class="tc-upload-name">${esc(file.name)}</span><span class="tc-upload-state">Siap diunggah</span></div>`).join("");
    });
    $("#tcContributionCancel")?.addEventListener("click", () => { area.innerHTML = ""; area.hidden = true; });
    $("#tcSaveDraft")?.addEventListener("click", () => saveContribution(false));
    $("#tcSubmitContribution")?.addEventListener("click", () => saveContribution(true));
    area.querySelectorAll("[data-delete-image]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!window.confirm("Hapus foto ini dari kenanganmu?")) return;
        try {
          const removed = await state.ctx.rpc("capsule_delete_image", { p_image_id: btn.dataset.deleteImage });
          if (removed?.storage_path) {
            await state.ctx.authFetch("/storage/v1/object/jetro-capsule/" + removed.storage_path.split("/").map(encodeURIComponent).join("/"), { method: "DELETE" }).catch(() => null);
          }
          toast("Foto dihapus.");
          openDetail(c.id);
        } catch (error) { toast(error.message); }
      });
    });
    area.querySelectorAll("[data-image-caption]").forEach((input) => {
      input.addEventListener("change", async () => {
        try {
          await state.ctx.rpc("capsule_update_image", {
            p_image_id: input.dataset.imageCaption,
            p_caption: input.value,
            p_display_order: null,
          });
          toast("Caption foto disimpan.");
        } catch (error) { toast(error.message); }
      });
    });
    area.querySelectorAll("[data-move-image]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const grid = btn.closest(".tc-existing-images");
        const item = btn.closest(".tc-existing-image");
        const sibling = btn.dataset.moveImage === "up" ? item.previousElementSibling : item.nextElementSibling;
        if (!grid || !item || !sibling) return;
        const nodes = [...grid.children];
        const from = nodes.indexOf(item), to = nodes.indexOf(sibling);
        const itemId = item.dataset.imageId, siblingId = sibling.dataset.imageId;
        grid.insertBefore(item, to < from ? sibling : sibling.nextSibling);
        try {
          await Promise.all([
            state.ctx.rpc("capsule_update_image", { p_image_id: itemId, p_caption: null, p_display_order: to }),
            state.ctx.rpc("capsule_update_image", { p_image_id: siblingId, p_caption: null, p_display_order: from }),
          ]);
          toast("Urutan foto diperbarui.");
          area.querySelectorAll("[data-move-image]").forEach((b) => { b.disabled = false; });
          const first = grid.firstElementChild, last = grid.lastElementChild;
          if (first) first.querySelector('[data-move-image="up"]')?.setAttribute("disabled", "");
          if (last) last.querySelector('[data-move-image="down"]')?.setAttribute("disabled", "");
        } catch (error) { toast(error.message); }
      });
    });
  }

  async function saveContribution(submit) {
    const c = state.detail;
    if (!c) return;
    const content = $("#tcContributionContent").value;
    const error = $("#tcContributionError");
    const maxImages = Number(c.max_images_per_contribution || state.settings.max_images_per_contribution || 12);
    const existingCount = (c.my_contribution?.images || []).length;
    const picked = [...($("#tcContributionFiles")?.files || [])];
    const files = picked.slice(0, Math.max(0, maxImages - existingCount));
    if (files.length < picked.length) {
      toast(`Maksimal ${maxImages} foto per kontribusi. Foto selebihnya tidak diunggah.`);
    }
    error.textContent = "";
    let button = submit ? $("#tcSubmitContribution") : $("#tcSaveDraft");
    if (button) button.disabled = true;
    try {
      let contribution = await state.ctx.rpc("capsule_contribute", {
        p_capsule_id: c.id, p_content: content,
        p_display_anonymously: $("#tcContributionAnon").checked,
        p_submit: false,
      });
      if (files.length) {
        const list = $("#tcContributionUploads");
        list.innerHTML = "";
        await uploadMemoryImages(c.id, contribution.id, files, list);
      }
      contribution = await state.ctx.rpc("capsule_contribute", {
        p_capsule_id: c.id, p_content: content,
        p_display_anonymously: $("#tcContributionAnon").checked,
        p_submit: !!submit,
      });
      toast(submit ? "Kenangan tersimpan." : "Draft tersimpan.");
      await openDetail(c.id);
      await loadAll(false);
    } catch (err) {
      error.textContent = err.message || "Kontribusi gagal disimpan.";
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function sealCapsule() {
    confirmAction("Segel capsule?", "Setelah disegel, isi capsule tidak dapat dibaca siapa pun sampai waktu pembukaan. Kontribusi juga akan ditutup.", "Segel capsule", async () => {
      try {
        await state.ctx.rpc("capsule_seal", { p_id: state.detail.id });
        toast("Capsule disegel.");
        await loadAll(false);
        await openDetail(state.detail.id);
      } catch (error) { toast(error.message); }
    });
  }

  async function publishCapsule() {
    const c = state.detail;
    if (!c) return;
    confirmAction("Aktifkan capsule?", "Peserta akan dapat melihat metadata dan mulai berkontribusi. Isi tetap tersegel sampai waktu pembukaan.", "Aktifkan capsule", async () => {
      try {
        await state.ctx.rpc("capsule_publish", { p_id: c.id, p_seal: !c.contributions_enabled });
        toast("Capsule diaktifkan.");
        await loadAll(false);
        await openDetail(c.id);
      } catch (error) { toast(error.message); }
    });
  }

  async function withdrawContribution() {
    const images = [...(state.detail.my_contribution?.images || [])];
    confirmAction("Hapus kontribusi?", "Tulisan dan foto yang sudah kamu simpan akan dihapus dari capsule. Status partisipasimu menjadi withdrawn sampai kamu menulis ulang selama kontribusi masih dibuka.", "Hapus kontribusi", async () => {
      try {
        await state.ctx.rpc("capsule_withdraw_contribution", { p_capsule_id: state.detail.id });
        for (const image of images) {
          for (const path of [image.storage_path, image.thumb_path].filter(Boolean)) {
            await state.ctx.authFetch("/storage/v1/object/jetro-capsule/" + path.split("/").map(encodeURIComponent).join("/"), { method: "DELETE" }).catch(() => null);
          }
        }
        toast("Kontribusi dihapus.");
        await openDetail(state.detail.id);
        await loadAll(false);
      } catch (error) { toast(error.message); }
    });
  }

  function confirmAction(title, copy, label, callback) {
    const dialog = $("#tcConfirmDialog");
    $("#tcConfirmTitle").textContent = title;
    $("#tcConfirmCopy").textContent = copy;
    $("#tcConfirmOk").textContent = label;
    state.pendingConfirm = callback;
    dialog.showModal();
  }

  function closeConfirm() {
    state.pendingConfirm = null;
    $("#tcConfirmDialog").close();
  }

  /* ----------------------------------------------------------------------
     Report + lightbox
     ---------------------------------------------------------------------- */

  function openReport(contributionId) {
    const c = state.detail;
    if (!c) return;
    state.reportContribution = { capsuleId: c.id, contributionId };
    $("#tcReportContext").textContent = `Capsule: ${c.title}`;
    $("#tcReportReason").value = "";
    $("#tcReportError").textContent = "";
    $("#tcReportDialog").showModal();
  }

  async function submitReport(event) {
    event.preventDefault();
    if (!state.reportContribution) return;
    const reason = $("#tcReportReason").value.trim();
    if (reason.length < 3) { $("#tcReportError").textContent = "Alasan minimal 3 karakter."; return; }
    try {
      await state.ctx.rpc("capsule_report", {
        p_capsule_id: state.reportContribution.capsuleId,
        p_contribution_id: state.reportContribution.contributionId,
        p_reason: reason,
      });
      $("#tcReportDialog").close();
      toast("Laporan dikirim. Moderator akan meninjau.");
    } catch (error) {
      $("#tcReportError").textContent = error.message;
    }
  }

  function openLightbox(contributionId, index) {
    const c = state.detailContents?.contributions?.find((x) => x.id === contributionId);
    if (!c) return;
    const images = c.images || [];
    const image = images[index];
    if (!image) return;
    const dialog = $("#tcLightbox");
    $("#tcLightboxTitle").textContent = c.contributor_name || "Foto kenangan";
    $("#tcLightboxCaption").textContent = image.caption || "";
    const img = $("#tcLightboxImg");
    img.removeAttribute("src");
    img.alt = image.caption || ("Foto kenangan oleh " + (c.contributor_name || "Anonim"));
    state.lightbox = { contribution: c, index };
    dialog.showModal();
    signPaths([image.storage_path]).then((urls) => {
      const url = urls.get(image.storage_path);
      if (url) img.src = url;
    });
    $("#tcLightboxActions").innerHTML = `<button type="button" class="tc-btn ghost sm" data-lightbox-prev ${index <= 0 ? "disabled" : ""}>← Sebelumnya</button><span class="tc-muted">${index + 1} / ${images.length}</span><button type="button" class="tc-btn ghost sm" data-lightbox-next ${index >= images.length - 1 ? "disabled" : ""}>Berikutnya →</button>`;
  }

  function stepLightbox(delta) {
    if (!state.lightbox) return;
    const { contribution, index } = state.lightbox;
    const next = index + delta;
    if (next < 0 || next >= (contribution.images?.length || 0)) return;
    openLightbox(contribution.id, next);
  }

  /* ----------------------------------------------------------------------
     Event wiring
     ---------------------------------------------------------------------- */

  function bindStaticEvents() {
    $("#tcBellBtn")?.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleNotifications();
    });
    $("#tcNotificationsClose")?.addEventListener("click", () => toggleNotifications(false));
    $("#tcMarkRead")?.addEventListener("click", () => markAllRead().catch((e) => toast(e.message)));
    $("#tcNotificationList")?.addEventListener("click", (event) => {
      const item = event.target.closest("[data-open-capsule]");
      if (!item) return;
      toggleNotifications(false);
      openDetail(item.dataset.openCapsule);
    });

    $("#tcView")?.addEventListener("click", (event) => {
      if (event.target.closest("#tcCreateHero") || event.target.closest("#tcCreateInline") || event.target.closest("#tcEmptyCreate")) {
        openCreate();
        return;
      }
      const card = event.target.closest("[data-open-capsule]");
      if (card) {
        openDetail(card.dataset.openCapsule);
        return;
      }
      const page = event.target.closest("[data-page]");
      if (page && !page.disabled) {
        state.page = Number(page.dataset.page) || 1;
        render();
      }
    });

    $("#tcView")?.addEventListener("change", (event) => {
      if (event.target.id === "tcFilterStatus") { state.filters.status = event.target.value; state.page = 1; render(); }
      if (event.target.id === "tcFilterType") { state.filters.type = event.target.value; state.page = 1; render(); }
      if (event.target.id === "tcFilterSort") { state.filters.sort = event.target.value; state.page = 1; render(); }
      if (event.target.id === "tcFilterFrom") { state.filters.openingFrom = event.target.value; state.page = 1; render(); }
      if (event.target.id === "tcFilterTo") { state.filters.openingTo = event.target.value; state.page = 1; render(); }
    });
    $("#tcView")?.addEventListener("input", (event) => {
      if (event.target.id === "tcFilterSearch") {
        state.filters.search = event.target.value;
        state.page = 1;
        clearTimeout(bindStaticEvents._searchTimer);
        bindStaticEvents._searchTimer = setTimeout(() => {
          state.restoreSearch = true;
          render();
        }, 180);
      }
    });

    $("#tcDetail")?.addEventListener("click", (event) => {
      if (event.target.closest("[data-detail-close]") || event.target.id === "tcDetail") {
        closeDetail();
        return;
      }
      if (event.target.closest("#tcContributeBtn")) { openContributionEditor(); return; }
      if (event.target.closest("#tcSealBtn")) { sealCapsule(); return; }
      if (event.target.closest("#tcPublishBtn")) { publishCapsule(); return; }
      if (event.target.closest("#tcOwnerOpenBtn")) {
        const reason = window.prompt("Alasan membuka capsule manual (minimal 5 karakter):", "Momen pembukaan sudah tiba.");
        if (!reason || reason.trim().length < 5) return;
        state.ctx.rpc("capsule_admin_open", {
          p_id: state.detail.id, p_reason: reason.trim(), p_force: false,
        }).then(async () => {
          toast("Capsule dibuka.");
          await loadAll(false);
          await openDetail(state.detail.id);
        }).catch((error) => toast(error.message));
        return;
      }
      if (event.target.closest("#tcWithdrawBtn")) { withdrawContribution(); return; }
      if (event.target.closest("#tcRevealBtn") || event.target.closest("#tcOpenMemoryBtn")) { openReveal(); return; }
      const removeParticipant = event.target.closest("[data-remove-participant]");
      if (removeParticipant && state.detail) {
        if (!window.confirm("Hapus peserta ini dari capsule?")) return;
        const keep = (state.detail.members || [])
          .filter((m) => m.role !== "owner" && m.member_id !== removeParticipant.dataset.removeParticipant)
          .map((m) => m.member_id);
        state.ctx.rpc("capsule_set_participants", { p_id: state.detail.id, p_member_ids: keep })
          .then((updated) => { state.detail = updated; renderDetail(); toast("Peserta dihapus."); })
          .catch((error) => toast(error.message));
        return;
      }
      const ownerHide = event.target.closest("[data-owner-hide]");
      if (ownerHide) {
        const reason = window.prompt("Alasan menyembunyikan kontribusi ini (minimal 5 karakter):", "Melanggar panduan komunitas.");
        if (!reason || reason.trim().length < 5) return;
        state.ctx.rpc("capsule_admin_moderate", {
          p_contribution_id: ownerHide.dataset.ownerHide,
          p_action: "hide",
          p_reason: reason.trim(),
        }).then(async () => {
          toast("Kontribusi disembunyikan.");
          await loadContents();
        }).catch((error) => toast(error.message));
        return;
      }
      const report = event.target.closest("[data-report-contribution]");
      if (report) { openReport(report.dataset.reportContribution); return; }
      const image = event.target.closest("[data-lightbox]");
      if (image) {
        openLightbox(image.dataset.lightbox, Number(image.dataset.imageIndex) || 0);
        return;
      }
      const inviteBtn = event.target.closest("[data-invite-member]");
      if (inviteBtn) return;
    });

    const inviteInput = () => $("#tcInviteSearch");
    document.addEventListener("input", (event) => {
      if (event.target.id === "tcInviteSearch" && state.detail) {
        clearTimeout(bindStaticEvents._inviteTimer);
        const query = event.target.value.trim();
        const results = $("#tcInviteResults");
        if (!results) return;
        if (query.length < 2) { results.hidden = true; return; }
        bindStaticEvents._inviteTimer = setTimeout(async () => {
          try {
            const rows = await state.ctx.rpc("capsule_search_members", { p_query: query });
            results.hidden = false;
            results.innerHTML = rows.length
              ? rows.map((m) => `<button type="button" class="tc-member-result" data-detail-invite="${esc(m.id)}"><span>${esc(initials(m.display_name))}</span><span>${esc(m.display_name)}<small>${esc(m.role)}</small></span></button>`).join("")
              : `<p class="tc-muted">Tidak ada anggota yang cocok.</p>`;
          } catch (error) { toast(error.message); }
        }, 220);
      }
    });
    document.addEventListener("click", async (event) => {
      const invite = event.target.closest("[data-detail-invite]");
      if (!invite || !state.detail) return;
      const members = new Set((state.detail.members || []).map((m) => m.member_id));
      members.add(invite.dataset.detailInvite);
      await updateDetailParticipants(members);
    });

    $("#tcConfirmClose")?.addEventListener("click", closeConfirm);
    $("#tcConfirmCancel")?.addEventListener("click", closeConfirm);
    $("#tcConfirmOk")?.addEventListener("click", async () => {
      const callback = state.pendingConfirm;
      closeConfirm();
      if (callback) await callback();
    });

    $("#tcReportClose")?.addEventListener("click", () => $("#tcReportDialog").close());
    $("#tcReportCancel")?.addEventListener("click", () => $("#tcReportDialog").close());
    $("#tcReportForm")?.addEventListener("submit", submitReport);

    $("#tcCreateClose")?.addEventListener("click", closeCreate);
    $("#tcCreateForm")?.addEventListener("submit", (event) => event.preventDefault());
    $("#tcCreateBack")?.addEventListener("click", () => setCreateStep((state.create?.step || 1) - 1));
    $("#tcCreateNext")?.addEventListener("click", nextCreateStep);
    $("#tcType")?.addEventListener("change", updateCreateTypeUi);
    $("#tcShareAfter")?.addEventListener("change", () => {
      const visibility = $("#tcVisibility");
      if ($("#tcType").value === "personal") visibility.value = $("#tcShareAfter").checked ? "members" : "private";
    });
    $("#tcOpeningType")?.addEventListener("change", () => {
      const type = $("#tcOpeningType").value;
      $("#tcScheduledWrap").hidden = type !== "scheduled";
      $("#tcMilestoneWrap").hidden = type !== "milestone";
      $("#tcOpeningNote").textContent = type === "milestone"
        ? "Milestone dikonfirmasi oleh pemilik atau admin yang berwenang. Konfirmasi tercatat di audit log."
        : type === "manual"
          ? "Capsule hanya terbuka ketika pemilik atau admin yang berwenang memutuskan, dengan alasan yang tercatat."
          : "Pembukaan terjadwal memakai waktu server, bukan jam perangkat. Countdown hanya tampilan.";
    });
    $("#tcContributionsEnabled")?.addEventListener("change", updateSealCopy);

    $("#tcCoverFile")?.addEventListener("change", () => {
      const file = $("#tcCoverFile").files?.[0];
      if (!file) return;
      if (state.create?.coverPreview) URL.revokeObjectURL(state.create.coverPreview);
      state.create.coverFile = file;
      const url = URL.createObjectURL(file);
      state.create.coverPreview = url;
      $("#tcCoverPreview").innerHTML = `<img src="${url}" alt="Pratinjau sampul">`;
    });

    $("#tcMemoryFiles")?.addEventListener("change", () => {
      if (!state.create) return;
      const files = [...($("#tcMemoryFiles").files || [])];
      state.create.files = [...state.create.files, ...files].slice(0, Number($("#tcMaxImages").value) || 12);
      $("#tcUploadList").innerHTML = state.create.files.map((file) => `<div class="tc-upload-row has-thumb"><img class="tc-upload-thumb" src="${URL.createObjectURL(file)}" alt=""><span class="tc-upload-name">${esc(file.name)}</span><span class="tc-upload-state">Siap diunggah</span></div>`).join("");
    });
    $("#tcContributionFiles")?.addEventListener("change", (event) => {
      const list = $("#tcContributionUploads");
      if (!list) return;
      const files = [...(event.target.files || [])];
      list.innerHTML = files.map((file) => `<div class="tc-upload-row has-thumb"><img class="tc-upload-thumb" src="${URL.createObjectURL(file)}" alt=""><span class="tc-upload-name">${esc(file.name)}</span><span class="tc-upload-state">Siap diunggah</span></div>`).join("");
    });

    $("#tcMemberSearch")?.addEventListener("input", () => {
      clearTimeout(state.create?.searchTimer);
      if (!state.create) return;
      state.create.searchTimer = setTimeout(async () => {
        const query = $("#tcMemberSearch").value.trim();
        const box = $("#tcMemberPicks");
        if (query.length < 2) { box.querySelectorAll(".tc-pick-results")?.forEach((n) => n.remove()); return; }
        try {
          const rows = await state.ctx.rpc("capsule_search_members", { p_query: query });
          box.querySelectorAll(".tc-pick-results").forEach((n) => n.remove());
          const result = document.createElement("div");
          result.className = "tc-pick-results";
          result.innerHTML = rows.length
            ? rows.map((m) => `<button type="button" class="tc-member-result" data-pick-member-id="${esc(m.id)}"><span>${esc(initials(m.display_name))}</span><span>${esc(m.display_name)}<small>${esc(m.role)}</small></span></button>`).join("")
            : `<p class="tc-muted">Tidak ada anggota yang cocok.</p>`;
          box.appendChild(result);
          result.addEventListener("click", (event) => {
            const button = event.target.closest("[data-pick-member-id]");
            if (!button) return;
            const member = rows.find((m) => m.id === button.dataset.pickMemberId);
            if (member) addMemberPick(member);
            result.remove();
            $("#tcMemberSearch").value = "";
          });
        } catch (error) { toast(error.message); }
      }, 220);
    });

    $("#tcLightboxClose")?.addEventListener("click", () => $("#tcLightbox").close());
    $("#tcLightboxActions")?.addEventListener("click", (event) => {
      if (event.target.closest("[data-lightbox-prev]")) stepLightbox(-1);
      if (event.target.closest("[data-lightbox-next]")) stepLightbox(1);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!$("#tcDetail").hidden) { closeDetail(); return; }
      if (!$("#tcNotifications").hidden) toggleNotifications(false);
    });
  }

  /* ----------------------------------------------------------------------
     Start
     ---------------------------------------------------------------------- */

  API.start = async function start(ctx) {
    state.ctx = ctx;
    state.profile = ctx.profile;
    bindStaticEvents();
    try {
      await Promise.all([loadAll(), loadCohorts()]);
      const hash = String(location.hash || "").replace(/^#\/?/, "");
      if (["overview", "mine", "batch", "contributed", "opened", "timeline"].includes(hash)) {
        setView(hash);
      }
      if (hash.startsWith("capsule/")) {
        const id = hash.slice("capsule/".length);
        await openDetail(id);
      }
    } catch (error) {
      $("#tcView").innerHTML = emptyState("Arsip belum dapat dibuka", error.message || "Coba muat ulang halaman.");
    }
  };

  API.showView = function showView(view) {
    setView(view);
  };

  API.openCapsule = function openCapsule(id) {
    openDetail(id);
  };
})();

