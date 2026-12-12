/* Jetro Time Capsule — admin control system.
   Loaded only inside the existing Jetro Admin shell. Every call goes to the
   RPCs in migration/39_time_capsule_admin.sql; the UI never makes a permission
   decision on its own. */
(function () {
  "use strict";

  const API = window.JetroCapsuleAdmin = window.JetroCapsuleAdmin || {};
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const S = {
    ctx: null,
    loaded: false,
    loading: false,
    sub: "overview",
    overview: null,
    list: null,
    filters: { search: "", status: "", type: "", batch_id: "", creator: "", opening_from: "", opening_to: "", limit: 100, offset: 0 },
    selectedId: null,
    detail: null,
    participation: null,
    participationFilter: "all",
    participationSearch: "",
    participationSort: "name",
    selectedMembers: new Set(),
    reports: null,
    moderated: null,
    settings: null,
    audit: null,
    permissions: null,
    requests: null,
    users: [],
    photoCache: new Map(),
    busy: false,
  };

  const PERMISSION_LABELS = {
    view_admin: "Lihat dashboard",
    manage_capsules: "Kelola capsule",
    manage_openings: "Kelola pembukaan",
    moderate_contributions: "Moderasi kontribusi",
    manage_participants: "Kelola peserta",
    manage_batch_capsules: "Kelola capsule batch",
    manage_settings: "Pengaturan global",
    view_audit_logs: "Lihat audit log",
    manage_permissions: "Kelola permission",
    exceptional_access: "Akses privat khusus",
  };

  const STATUS_LABELS = {
    draft: "Draft", accepting: "Menerima kontribusi", sealed: "Tersegel",
    ready: "Siap dibuka", opened: "Terbuka", archived: "Diarsipkan", cancelled: "Dibatalkan",
  };
  const TYPE_LABELS = { personal: "Personal", batch: "Batch", collaborative: "Kolaboratif", event: "Event" };
  const CONTRIB_LABELS = {
    not_started: "Belum mulai", draft: "Draft", submitted: "Sudah submit", withdrawn: "Ditarik",
  };

  function esc(value) {
    if (S.ctx?.esc) return S.ctx.esc(value);
    return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }
  function fmt(value) {
    if (!value) return "—";
    try {
      if (S.ctx?.fmt) return S.ctx.fmt(value);
      return new Date(value).toLocaleString("id-ID");
    } catch (e) { return "—"; }
  }
  function fmtDate(value) {
    if (!value) return "—";
    try { return new Date(value).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }); }
    catch (e) { return "—"; }
  }
  function fmtDateTime(value) {
    if (!value) return "—";
    try {
      return new Date(value).toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) { return "—"; }
  }
  function toLocalInput(value) {
    if (!value) return "";
    const d = new Date(value);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function initials(name) {
    return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  }
  function badge(status) {
    return `<span class="tca-badge ${esc(status)}">${esc(STATUS_LABELS[status] || status)}</span>`;
  }
  function chip(status) {
    return `<span class="tca-chip ${esc(status)}">${esc(CONTRIB_LABELS[status] || status.replace(/_/g, " "))}</span>`;
  }
  function cannot(message) {
    if (S.ctx?.notice) S.ctx.notice(message, "danger");
    else console.warn(message);
  }
  function okay(message) {
    if (S.ctx?.notice) S.ctx.notice(message, "ok");
    else console.info(message);
  }
  function loading(label = "Memuat data Time Capsule…") {
    return `<div class="tca-loading"><span class="tca-spinner"></span><p>${esc(label)}</p></div>`;
  }

  /* ---------------------------------------------------------------------
     Photo signing
     --------------------------------------------------------------------- */

  async function signPaths(bucket, paths) {
    const unique = [...new Set(paths.filter(Boolean))];
    const out = new Map();
    const missing = [];
    for (const path of unique) {
      const cached = S.photoCache.get(`${bucket}:${path}`);
      if (cached && cached.expires > Date.now() + 60000) out.set(path, cached.url);
      else missing.push(path);
    }
    if (!missing.length) return out;
    try {
      const env = S.ctx?.env || window.__JM_ENV__ || {};
      const response = await S.ctx.authFetch(`/storage/v1/object/sign/${encodeURIComponent(bucket)}`, {
        method: "POST",
        body: JSON.stringify({ expiresIn: 300, paths: missing }),
      });
      if (!response.ok) throw new Error("Sign failed " + response.status);
      const rows = await response.json();
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row || row.error || !row.signedURL || !row.path) continue;
        const signed = String(row.signedURL);
        const url = /^https?:\/\//i.test(signed)
          ? signed
          : String(env.supabaseUrl || "").replace(/\/+$/, "") + "/storage/v1" + (signed.startsWith("/") ? "" : "/") + signed;
        S.photoCache.set(`${bucket}:${row.path}`, { url, expires: Date.now() + 260000 });
        out.set(row.path, url);
      }
    } catch (error) {
      console.warn("Time Capsule admin photo signing failed:", error);
    }
    return out;
  }

  async function hydratePhotos(root = document) {
    const nodes = $$("[data-angkatan-photo], [data-capsule-photo]", root);
    const angkatan = nodes.filter((n) => n.dataset.angkatanPhoto).map((n) => n.dataset.angkatanPhoto);
    const capsule = nodes.filter((n) => n.dataset.capsulePhoto).map((n) => n.dataset.capsulePhoto);
    const [a, c] = await Promise.all([
      angkatan.length ? signPaths("jetro-angkatan", angkatan) : new Map(),
      capsule.length ? signPaths("jetro-capsule", capsule) : new Map(),
    ]);
    for (const node of nodes) {
      const path = node.dataset.angkatanPhoto || node.dataset.capsulePhoto;
      const url = node.dataset.angkatanPhoto ? a.get(path) : c.get(path);
      if (url) {
        node.onerror = () => {
          if (node.dataset.initials && !node.dataset.replaced) {
            node.dataset.replaced = "1";
            const fallback = document.createElement("span");
            fallback.className = "tca-avatar";
            fallback.textContent = node.dataset.initials;
            node.replaceWith(fallback);
          } else {
            node.classList.add("tca-photo-missing");
          }
        };
        node.src = url;
        node.classList.remove("tca-photo-missing");
      } else {
        node.classList.add("tca-photo-missing");
      }
    }
  }

  /* ---------------------------------------------------------------------
     Modal helpers
     --------------------------------------------------------------------- */

  function modal({ title, eyebrow = "TIME CAPSULE", body, submitLabel = "Simpan", danger = false, onSubmit }) {
    let dialog = $("#tcaDialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "tcaDialog";
      dialog.className = "tca-dialog";
      document.body.appendChild(dialog);
    }
    dialog.innerHTML = `<form method="dialog" id="tcaDialogForm">
      <div class="tca-dialog-head"><div><div class="tca-eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2></div><button type="button" class="tca-icon-btn" data-modal-close aria-label="Tutup">×</button></div>
      <div class="tca-dialog-body">${body}</div>
      <div class="tca-dialog-foot"><button type="button" class="tca-btn ghost" data-modal-close>Batal</button><button type="submit" class="tca-btn ${danger ? "danger" : "primary"}">${esc(submitLabel)}</button></div>
      <div class="tca-form-error" id="tcaDialogError" role="alert"></div>
    </form>`;
    dialog.showModal();
    const close = () => dialog.close();
    dialog.querySelectorAll("[data-modal-close]").forEach((button) => button.addEventListener("click", close));
    dialog.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const error = $("#tcaDialogError");
      error.textContent = "";
      const submit = dialog.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        const result = await onSubmit(new FormData(dialog.querySelector("form")), dialog);
        if (result !== false) close();
      } catch (err) {
        error.textContent = err.message || "Tindakan gagal.";
      } finally {
        submit.disabled = false;
      }
    });
    return dialog;
  }

  function askReason(title, copy, label = "Alasan") {
    return new Promise((resolve) => {
      let settled = false;
      const dialog = modal({
        title,
        body: `<p class="tca-dialog-copy">${esc(copy)}</p><label class="tca-field"><span>${esc(label)}</span><textarea name="reason" rows="3" required maxlength="800" placeholder="Tuliskan alasan tindakan ini…"></textarea></label>`,
        submitLabel: "Lanjutkan",
        onSubmit: (data) => {
          const reason = String(data.get("reason") || "").trim();
          if (reason.length < 5) throw new Error("Alasan minimal 5 karakter.");
          settled = true;
          resolve(reason);
          return true;
        },
      });
      dialog.addEventListener("close", () => { if (!settled) resolve(null); }, { once: true });
    });
  }

  /* ---------------------------------------------------------------------
     Data loading
     --------------------------------------------------------------------- */

  async function loadAll(force = false) {
    if (S.loading) return;
    if (S.loaded && !force) { render(); return; }
    S.loading = true;
    render();
    try {
      const first = await Promise.allSettled([
        S.ctx.rpc("capsule_admin_overview"),
        S.ctx.rpc("capsule_admin_list", { p_filters: listFilters() }),
        S.ctx.rpc("capsule_admin_permissions_list"),
        S.ctx.rpc("capsule_admin_access_requests"),
      ]);
      const value = (results, index, fallback = null) => results[index].status === "fulfilled" ? results[index].value : fallback;
      S.overview = value(first, 0);
      S.list = value(first, 1);
      S.permissions = value(first, 2);
      S.requests = value(first, 3);
      const perms = S.overview?.permissions || {};
      const optional = await Promise.allSettled([
        perms.moderate_contributions ? S.ctx.rpc("capsule_admin_reports") : Promise.resolve(null),
        perms.moderate_contributions ? S.ctx.rpc("capsule_admin_moderated") : Promise.resolve(null),
        perms.manage_settings ? S.ctx.rpc("capsule_admin_settings_get") : Promise.resolve(null),
        perms.view_audit_logs ? S.ctx.rpc("capsule_admin_audit_logs", { p_limit: 120, p_offset: 0 }) : Promise.resolve(null),
      ]);
      S.reports = value(optional, 0);
      S.moderated = value(optional, 1);
      S.settings = value(optional, 2);
      S.audit = value(optional, 3);
      S.loaded = true;
      // Load approved accounts for owner-side permission/roster dialogs.
      if (S.ctx.isAdmin) {
        S.users = await S.ctx.rpc("admin_list_users").catch(() => []);
      } else {
        const directory = await S.ctx.rpc("capsule_search_members", { p_query: "" }).catch(() => []);
        S.users = Array.isArray(directory) ? directory.map((m) => ({
          id: m.id, display_name: m.display_name, role: m.role, status: "approved", active: true,
        })) : [];
      }
      if (S.selectedId) await openCapsule(S.selectedId, true);
    } finally {
      S.loading = false;
      render();
      hydratePhotos($("#tab-capsule") || document);
    }
  }

  function listFilters() {
    return {
      search: S.filters.search,
      status: S.filters.status,
      type: S.filters.type,
      batch_id: S.filters.batch_id,
      creator: S.filters.creator,
      opening_from: S.filters.opening_from,
      opening_to: S.filters.opening_to,
      limit: S.filters.limit,
      offset: S.filters.offset,
    };
  }

  function permissions() {
    return S.overview?.permissions || {};
  }

  function availableTabs() {
    const tabs = [{ key: "overview", label: "Overview" }, { key: "capsules", label: "Capsules" }];
    if (permissions().manage_openings || permissions().manage_capsules) tabs.push({ key: "openings", label: "Pembukaan" });
    if (permissions().moderate_contributions) tabs.push({ key: "moderation", label: "Moderasi" });
    if (permissions().manage_settings) tabs.push({ key: "settings", label: "Pengaturan" });
    if (permissions().view_audit_logs) tabs.push({ key: "audit", label: "Audit log" });
    tabs.push({ key: "access", label: "Akses" });
    return tabs;
  }

  /* ---------------------------------------------------------------------
     Render shell
     --------------------------------------------------------------------- */

  function render() {
    const root = $("#tab-capsule");
    if (!root || !S.ctx) return;
    if (S.loading && !S.overview) {
      root.innerHTML = loading();
      return;
    }
    if (!S.loaded) {
      root.innerHTML = loading();
      loadAll(true);
      return;
    }
    const tabs = availableTabs();
    if (!tabs.some((t) => t.key === S.sub)) S.sub = "overview";
    const counts = S.overview?.counts || {};
    root.innerHTML = `
      <div class="tca-hero">
        <div>
          <div class="tca-eyebrow">JETRO TIME CAPSULE · ADMIN</div>
          <h2>Merawat kenangan, menjaga privasi.</h2>
          <p>Kelola capsule, jadwal pembukaan, moderasi, partisipasi batch, pengaturan, dan audit dari satu tempat. Isi personal capsule tetap terlindungi.</p>
          <div class="tca-hero-actions">
            <button type="button" class="tca-btn ghost sm" data-action="refresh">Muat ulang</button>
            <a class="tca-btn ghost sm" href="capsule.html" target="_blank" rel="noopener">Buka member view ↗</a>
          </div>
        </div>
        <div class="tca-hero-stats">
          <span><b>${Number(counts.total || 0)}</b><small>capsule</small></span>
          <span><b>${Number(counts.accepting || 0)}</b><small>menerima</small></span>
          <span><b>${Number(counts.sealed || 0) + Number(counts.ready || 0)}</b><small>tersegel</small></span>
          <span><b>${Number(S.overview?.contributions || 0)}</b><small>kenangan</small></span>
        </div>
      </div>
      <div class="tca-tabs" role="tablist" aria-label="Bagian admin Time Capsule">
        ${tabs.map((t) => `<button type="button" role="tab" class="${t.key === S.sub ? "active" : ""}" aria-selected="${t.key === S.sub}" data-sub="${t.key}">${esc(t.label)}</button>`).join("")}
      </div>
      <div class="tca-body" id="tcaBody">${renderSub()}</div>`;
    hydratePhotos(root);
  }

  function renderSub() {
    if (S.sub === "capsules") return renderCapsules();
    if (S.sub === "openings") return renderOpenings();
    if (S.sub === "moderation") return renderModeration();
    if (S.sub === "settings") return renderSettings();
    if (S.sub === "audit") return renderAudit();
    if (S.sub === "access") return renderAccess();
    return renderOverview();
  }

  /* ---------------------------------------------------------------------
     Overview
     --------------------------------------------------------------------- */

  function renderOverview() {
    const o = S.overview || {};
    const counts = o.counts || {};
    const attention = o.attention || [];
    const upcoming = o.upcoming_openings || [];
    const actions = o.recent_actions || [];
    return `<div class="tca-kpis">
      ${kpi("Total capsule", counts.total, "Semua status")}
      ${kpi("Menerima kontribusi", counts.accepting, "Sedang terbuka")}
      ${kpi("Tersegel / siap", Number(counts.sealed || 0) + Number(counts.ready || 0), "Menunggu pembukaan")}
      ${kpi("Terbuka", counts.opened, "Sudah dibaca")}
      ${kpi("Draft", counts.draft, "Belum aktif")}
      ${kpi("Kontribusi", o.contributions, "Submitted")}
      ${kpi("Foto", o.images, "Objek privat")}
      ${kpi("Laporan open", o.open_reports, "Perlu moderasi")}
    </div>
    <div class="tca-grid-two">
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">PERHATIAN</div><h3>Capsule yang perlu ditinjau</h3></div><span class="tca-count">${attention.length}</span></div>
        ${attention.length ? `<div class="tca-list">${attention.map((c) => `<button type="button" class="tca-list-row" data-open-capsule="${esc(c.id)}"><span>${badge(c.status)}</span><span><b>${esc(c.title)}</b><small>${esc(c.attention_reason || "")}</small></span><span>→</span></button>`).join("")}</div>` : `<p class="tca-muted tca-pad">Tidak ada yang mendesak.</p>`}
      </section>
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">JADWAL</div><h3>Pembukaan terdekat</h3></div><span class="tca-count">${upcoming.length}</span></div>
        ${upcoming.length ? `<div class="tca-list">${upcoming.map((c) => `<button type="button" class="tca-list-row" data-open-capsule="${esc(c.id)}"><span class="tca-seal">✦</span><span><b>${esc(c.title)}</b><small>${esc(fmtDateTime(c.scheduled_opening_at))} · ${esc(TYPE_LABELS[c.type] || c.type)}</small></span><span>→</span></button>`).join("")}</div>` : `<p class="tca-muted tca-pad">Belum ada jadwal pembukaan.</p>`}
      </section>
    </div>
    <section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">JEJAK ADMIN</div><h3>Aksi terbaru</h3></div></div>
      ${actions.length ? `<div class="tca-audit-mini">${actions.map((a) => `<div><span class="tca-audit-dot"></span><div><b>${esc(a.action)}</b><small>${esc(a.actor_name)} ${a.reason ? "· " + esc(a.reason) : ""}</small><time>${esc(fmt(a.created_at))}</time></div></div>`).join("")}</div>` : `<p class="tca-muted tca-pad">Belum ada aksi administratif.</p>`}
    </section>`;
  }

  function kpi(label, value, sub) {
    return `<div class="tca-kpi"><span>${esc(label)}</span><b>${Number(value || 0).toLocaleString("id-ID")}</b><small>${esc(sub)}</small></div>`;
  }

  /* ---------------------------------------------------------------------
     Capsule list + detail
     --------------------------------------------------------------------- */

  function renderCapsules() {
    if (S.selectedId) return renderDetail();
    const items = S.list?.items || [];
    return `<section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">Capsule management</div><h3>Semua capsule dalam scope</h3></div><span class="tca-count">${Number(S.list?.total || 0)}</span></div>
      <form class="tca-filters" id="tcaFilters">
        <input type="search" name="search" placeholder="Cari judul, pembuat, batch, event…" value="${esc(S.filters.search)}" aria-label="Cari capsule">
        <select name="status" aria-label="Status"><option value="">Semua status</option>${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${S.filters.status === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
        <select name="type" aria-label="Jenis"><option value="">Semua jenis</option>${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}" ${S.filters.type === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
        <input type="text" name="batch_id" placeholder="Batch id / label" value="${esc(S.filters.batch_id)}" aria-label="Batch">
        <input type="date" name="opening_from" value="${esc(S.filters.opening_from)}" aria-label="Pembukaan dari tanggal">
        <input type="date" name="opening_to" value="${esc(S.filters.opening_to)}" aria-label="Pembukaan sampai tanggal">
        <button type="submit" class="tca-btn sm">Terapkan</button>
        <button type="button" class="tca-btn ghost sm" data-action="reset-filters">Reset</button>
      </form>
      ${items.length ? `<div class="tca-table-wrap"><table class="tca-table"><thead><tr><th>Capsule</th><th>Status</th><th>Jenis</th><th>Pembuat</th><th>Pembukaan</th><th>Partisipasi</th><th></th></tr></thead><tbody>${items.map((c) => `<tr>
        <td><button type="button" class="tca-title-link" data-open-capsule="${esc(c.id)}">${esc(c.title)}</button><small>${esc(c.batch_label || c.event_title || c.category || "")}</small></td>
        <td>${badge(c.status)}</td>
        <td>${esc(TYPE_LABELS[c.type] || c.type)}</td>
        <td>${esc(c.creator_name || "—")}</td>
        <td>${c.opened_at ? "Dibuka " + esc(fmtDate(c.opened_at)) : c.scheduled_opening_at ? esc(fmtDate(c.scheduled_opening_at)) : c.milestone_name ? "Milestone: " + esc(c.milestone_name) : "Manual"}</td>
        <td>${Number(c.contribution_count || 0)} kenangan${c.eligible_count ? `<small>${Number(c.eligible_count)} peserta</small>` : ""}</td>
        <td><button type="button" class="tca-btn ghost sm" data-open-capsule="${esc(c.id)}">Kelola</button></td>
      </tr>`).join("")}</tbody></table></div>` : `<p class="tca-muted tca-pad">Tidak ada capsule yang cocok dengan filter.</p>`}
      ${Number(S.list?.total || 0) > items.length ? `<div class="tca-form-actions"><button type="button" class="tca-btn ghost sm" data-action="load-more">Muat lebih banyak (${items.length} / ${Number(S.list.total)})</button></div>` : ""}
    </section>`;
  }

  function detailPermissions() {
    return S.detail?.permissions || {};
  }

  function renderDetail() {
    const c = S.detail;
    if (!c) return loading("Membuka detail capsule…");
    const dp = detailPermissions();
    const memberTab = c.type !== "personal" && (dp.manage_participants || dp.manage_capsules)
      ? `<button type="button" class="tca-subtab ${S.detailTab === "participation" ? "active" : ""}" data-detail-tab="participation">Contribution tracking</button>`
      : "";
    return `<div class="tca-detail-head">
      <button type="button" class="tca-back" data-action="close-detail">← Kembali ke daftar</button>
      <div class="tca-detail-title"><div><div class="tca-eyebrow">${esc(TYPE_LABELS[c.type] || c.type)} ${c.batch_label ? "· " + esc(c.batch_label) : ""}</div><h3>${esc(c.title)}</h3><p>${esc(c.creator_name || "—")} · dibuat ${esc(fmtDate(c.created_at))}</p></div><div class="tca-detail-badges">${badge(c.status)}${c.featured ? `<span class="tca-badge featured">Featured</span>` : ""}</div></div>
      <div class="tca-detail-actions">
        ${dp.manage_capsules && !["opened", "archived", "cancelled"].includes(c.status) ? `<button type="button" class="tca-btn ghost sm" data-action="edit-capsule">Edit metadata</button>` : ""}
        ${dp.manage_openings && ["sealed", "ready"].includes(c.status) ? `<button type="button" class="tca-btn primary sm" data-action="open-now">Buka sekarang</button>` : ""}
        ${c.type === "personal" && dp.manage_capsules && (S.ctx.isOwner || dp.exceptional_access) ? `<button type="button" class="tca-btn ghost sm" data-action="request-exception">Minta akses khusus</button>` : ""}
        ${dp.manage_capsules && c.status === "opened" ? `<button type="button" class="tca-btn danger sm" data-action="archive">Arsipkan</button>` : ""}
        ${dp.manage_capsules && c.status === "archived" ? `<button type="button" class="tca-btn sm" data-action="restore">Pulihkan</button>` : ""}
        ${dp.manage_capsules && ["draft", "accepting", "sealed"].includes(c.status) ? `<button type="button" class="tca-btn ghost sm" data-action="cancel">Batalkan</button>` : ""}
      </div>
    </div>
    <div class="tca-detail-tabs">
      <button type="button" class="tca-subtab ${S.detailTab === "overview" ? "active" : ""}" data-detail-tab="overview">Ringkasan</button>
      ${memberTab}
      <button type="button" class="tca-subtab ${S.detailTab === "participants" ? "active" : ""}" data-detail-tab="participants">Peserta</button>
      <button type="button" class="tca-subtab ${S.detailTab === "audit" ? "active" : ""}" data-detail-tab="audit">Audit</button>
    </div>
    <div class="tca-detail-body">${renderDetailTab()}</div>`;
  }

  function renderDetailTab() {
    const c = S.detail;
    if (!c) return "";
    if (S.detailTab === "participation") return renderParticipation();
    if (S.detailTab === "participants") return renderParticipants();
    if (S.detailTab === "audit") return renderDetailAudit();
    return renderDetailOverview();
  }

  function renderDetailOverview() {
    const c = S.detail;
    const p = detailPermissions();
    const opening = c.opening_type === "scheduled" ? fmtDateTime(c.scheduled_opening_at)
      : c.opening_type === "milestone" ? `Milestone: ${c.milestone_name || "—"}${c.milestone_confirmed_at ? " (dikonfirmasi " + fmtDate(c.milestone_confirmed_at) + ")" : " (belum dikonfirmasi)"}`
      : "Manual oleh pemilik/admin";
    return `<div class="tca-grid-two">
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">RINGKASAN</div><h3>Metadata capsule</h3></div></div>
        <div class="tca-meta-grid">
          <div><span>Jenis</span><b>${esc(TYPE_LABELS[c.type] || c.type)}</b></div>
          <div><span>Kategori</span><b>${esc(c.category || "—")}</b></div>
          <div><span>Batch</span><b>${esc(c.batch_label || c.batch_id || "—")}</b></div>
          <div><span>Event</span><b>${esc(c.event_title || "—")}</b></div>
          <div><span>Pembuat</span><b>${esc(c.creator_name || "—")}</b></div>
          <div><span>Peserta</span><b>${Number(c.eligible_count || 0)}</b></div>
          <div><span>Kontribusi</span><b>${Number(c.contribution_count || 0)}</b></div>
          <div><span>Foto</span><b>${Number(c.image_count || 0)}</b></div>
          <div><span>Batas kontribusi</span><b>${esc(fmtDateTime(c.contribution_deadline))}</b></div>
          <div><span>Disegel</span><b>${esc(fmtDateTime(c.sealed_at))}</b></div>
          <div><span>Dibuka</span><b>${esc(fmtDateTime(c.opened_at))}</b></div>
          <div><span>Featured</span><b>${c.featured ? "Ya" : "Tidak"}</b></div>
        </div>
        <div class="tca-meta-note">${esc(c.description || "Belum ada deskripsi.")}</div>
      </section>
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">OPENING</div><h3>Kondisi pembukaan</h3></div></div>
        <p class="tca-side-strong">${esc(opening)}</p>
        ${c.opening_reason ? `<p class="tca-muted small">Alasan pembukaan: ${esc(c.opening_reason)}</p>` : ""}
        <div class="tca-action-stack">
          ${p.manage_openings && c.status !== "opened" && c.status !== "archived" && c.status !== "cancelled" ? `<button type="button" class="tca-btn ghost sm" data-action="reschedule">Ubah jadwal / kondisi</button>` : ""}
          ${p.manage_openings && c.opening_type === "milestone" && ["sealed", "ready"].includes(c.status) ? `<button type="button" class="tca-btn ghost sm" data-action="confirm-milestone">Konfirmasi milestone</button>` : ""}
          ${p.manage_openings && ["sealed", "ready"].includes(c.status) ? `<button type="button" class="tca-btn primary sm" data-action="open-now">Buka capsule</button>` : ""}
        </div>
        <p class="tca-muted small">Semua perubahan jadwal, konfirmasi milestone, dan pembukaan manual dicatat di audit log.</p>
      </section>
    </div>
    <section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">SHORT AUDIT</div><h3>Aktivitas terakhir</h3></div></div>
      ${(c.recent_audit || []).length ? `<div class="tca-audit-mini">${c.recent_audit.map(auditRow).join("")}</div>` : `<p class="tca-muted tca-pad">Belum ada aktivitas.</p>`}
    </section>`;
  }

  function auditRow(a) {
    return `<div><span class="tca-audit-dot"></span><div><b>${esc(a.action)}</b><small>${esc(a.actor_name || "System")} ${a.reason ? "· " + esc(a.reason) : ""}</small><time>${esc(fmt(a.created_at))}</time></div></div>`;
  }

  function filteredParticipation() {
    const rows = S.participation?.members || [];
    const q = S.participationSearch.trim().toLowerCase();
    let out = rows.filter((r) => {
      if (S.participationFilter !== "all" && r.status !== S.participationFilter) return false;
      if (q && ![r.display_name, r.roadster_number, r.division_name].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });
    out = [...out].sort((a, b) => {
      if (S.participationSort === "status") return a.status.localeCompare(b.status) || a.display_name.localeCompare(b.display_name);
      if (S.participationSort === "submitted") return String(b.submitted_at || "").localeCompare(String(a.submitted_at || "")) || a.display_name.localeCompare(b.display_name);
      return a.display_name.localeCompare(b.display_name);
    });
    return out;
  }

  function renderParticipation() {
    const p = S.participation;
    if (!p) return loading("Menghitung partisipasi…");
    const totals = p.totals || {};
    const rows = filteredParticipation();
    const filters = [
      ["all", "Semua", totals.eligible],
      ["not_started", "Belum mulai", totals.not_started],
      ["draft", "Draft", totals.draft],
      ["submitted", "Sudah submit", totals.contributed],
      ["withdrawn", "Withdrawn", totals.withdrawn],
    ];
    return `<section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">CONTRIBUTION TRACKING</div><h3>Partisipasi anggota</h3><p>Dihitung dari seluruh roster eligible, bukan hanya anggota yang sudah membuka capsule.</p></div><div class="tca-participation-score"><b>${Number(totals.percent || 0)}%</b><small>${Number(totals.contributed || 0)} / ${Number(totals.eligible || 0)}</small></div></div>
      <div class="tca-participation-kpis">
        <span><b>${Number(totals.eligible || 0)}</b><small>Eligible</small></span>
        <span><b>${Number(totals.contributed || 0)}</b><small>Berkontribusi</small></span>
        <span><b>${Number(totals.not_started || 0)}</b><small>Belum mulai</small></span>
        <span><b>${Number(totals.draft || 0)}</b><small>Draft</small></span>
        <span><b>${Number(totals.withdrawn || 0)}</b><small>Withdrawn</small></span>
        <span><b>${Number(totals.submitted_memories || 0)}</b><small>Memori</small></span>
        <span><b>${Number(totals.images || 0)}</b><small>Foto</small></span>
      </div>
      <div class="tca-progress"><span style="width:${Math.min(100, Number(totals.percent) || 0)}%"></span></div>
      <div class="tca-toolbar">
        <div class="tca-pills">${filters.map(([key, label, count]) => `<button type="button" class="${S.participationFilter === key ? "active" : ""}" data-participation-filter="${key}">${esc(label)} <b>${Number(count || 0)}</b></button>`).join("")}</div>
        <input type="search" id="tcaParticipationSearch" placeholder="Cari anggota…" value="${esc(S.participationSearch)}" aria-label="Cari peserta">
        <select id="tcaParticipationSort" aria-label="Urutkan"><option value="name" ${S.participationSort === "name" ? "selected" : ""}>Nama</option><option value="status" ${S.participationSort === "status" ? "selected" : ""}>Status</option><option value="submitted" ${S.participationSort === "submitted" ? "selected" : ""}>Waktu submit</option></select>
        ${S.detail?.type === "batch" && (detailPermissions().manage_participants || detailPermissions().manage_capsules) ? `<button type="button" class="tca-btn ghost sm" data-action="autolink-roster">Tautkan otomatis</button>` : ""}
        <button type="button" class="tca-btn ghost sm" data-action="remind-selected">Ingatkan terpilih</button>
        <button type="button" class="tca-btn primary sm" data-action="remind-missing">Ingatkan yang belum</button>
        <button type="button" class="tca-btn ghost sm" data-action="export-csv">Export CSV</button>
      </div>
      ${rows.length ? `<div class="tca-table-wrap"><table class="tca-table tca-participation-table"><thead><tr><th><input type="checkbox" id="tcaSelectAll" aria-label="Pilih semua"></th><th>Anggota</th><th>Roster / batch</th><th>Akun</th><th>Status</th><th>Submit</th><th>Foto</th><th>Pengingat</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr>
        <td>${r.can_remind ? `<input type="checkbox" class="tca-member-check" value="${esc(r.profile_id || "")}" ${S.selectedMembers.has(r.profile_id) ? "checked" : ""} aria-label="Pilih ${esc(r.display_name)}">` : ""}</td>
        <td><div class="tca-person-cell">${r.photo_path ? `<img data-angkatan-photo="${esc(r.photo_path)}" data-initials="${esc(initials(r.display_name))}" alt="" class="tca-avatar-photo">` : `<span class="tca-avatar">${esc(initials(r.display_name))}</span>`}<div><b>${esc(r.display_name)}</b><small>${esc(r.roadster_number || "")}</small></div></div></td>
        <td>${esc(r.division_name || "—")}</td>
        <td>${r.profile_id ? `<span class="tca-account linked">Tertaut</span>` : `<span class="tca-account unlinked">Belum ada akun</span>`}</td>
        <td>${chip(r.status)}${r.raw_status && r.raw_status !== r.status ? `<small>${esc(r.raw_status)}</small>` : ""}</td>
        <td>${r.submitted_at ? esc(fmtDateTime(r.submitted_at)) : "—"}</td>
        <td>${Number(r.image_count || 0)}</td>
        <td>${r.last_reminder_at ? esc(fmtDate(r.last_reminder_at)) : "—"}</td>
        <td>${!r.profile_id ? `<button type="button" class="tca-btn ghost sm" data-link-eligible="${esc(r.eligible_id)}">Tautkan akun</button>` : r.can_remind ? `<button type="button" class="tca-link" data-remind-member="${esc(r.profile_id)}">Ingatkan</button>` : ""}</td>
      </tr>`).join("")}</tbody></table></div>` : `<p class="tca-muted tca-pad">Tidak ada peserta yang cocok dengan filter.</p>`}
      <p class="tca-muted small">Cooldown pengingat: ${Number(totals.reminder_cooldown_hours || 24)} jam. Admin tidak dapat mengirim kontribusi atas nama anggota.</p>
    </section>`;
  }

  function renderParticipants() {
    const c = S.detail;
    const members = c.members || [];
    const canManage = detailPermissions().manage_participants && ["collaborative", "event"].includes(c.type) && !["opened", "archived", "cancelled"].includes(c.status);
    return `<section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">PARTICIPANTS</div><h3>Peserta capsule</h3></div><span class="tca-count">${members.length}</span></div>
      ${canManage ? `<div class="tca-inline-search"><input type="search" id="tcaAdminInviteSearch" placeholder="Cari anggota untuk diundang…" autocomplete="off"><div id="tcaAdminInviteResults" class="tca-invite-results" hidden></div></div>` : ""}
      ${members.length ? `<div class="tca-people">${members.map((m) => `<span class="tca-person"><span class="tca-avatar">${esc(initials(m.display_name))}</span><span><b>${esc(m.display_name)}</b><small>${esc(m.role)} · ${esc(m.invitation_status)}</small></span>${canManage && m.role !== "owner" ? `<button type="button" class="tca-person-remove" data-remove-member="${esc(m.member_id)}" aria-label="Hapus ${esc(m.display_name)}">×</button>` : ""}</span>`).join("")}</div>` : `<p class="tca-muted tca-pad">Belum ada peserta terdaftar.</p>`}
      ${c.type === "batch" ? `<p class="tca-muted small">Batch capsule memakai roster angkatan sebagai daftar eligible. Gunakan tab Contribution tracking untuk menautkan akun ke roster.</p>` : ""}
    </section>`;
  }

  function renderDetailAudit() {
    const rows = S.detail?.recent_audit || [];
    return `<section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">AUDIT</div><h3>Aktivitas capsule</h3></div><span class="tca-count">${rows.length}</span></div>
      ${rows.length ? `<div class="tca-audit-table">${rows.map((a) => `<div class="tca-audit-row"><span class="tca-badge neutral">${esc(a.action)}</span><div><b>${esc(a.actor_name || "System")}</b><small>${esc(a.reason || "")}</small><time>${esc(fmt(a.created_at))}</time></div></div>`).join("")}</div>` : `<p class="tca-muted tca-pad">Belum ada audit untuk capsule ini.</p>`}
    </section>`;
  }

  /* ---------------------------------------------------------------------
     Openings
     --------------------------------------------------------------------- */

  function renderOpenings() {
    const items = (S.list?.items || []).filter((c) =>
      ["sealed", "ready", "accepting"].includes(c.status) ||
      c.opening_type === "milestone"
    );
    return `<section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">OPENING MANAGEMENT</div><h3>Jadwal & kondisi pembukaan</h3><p>Perubahan memerlukan alasan dan tercatat di audit log.</p></div></div>
      ${items.length ? `<div class="tca-table-wrap"><table class="tca-table"><thead><tr><th>Capsule</th><th>Status</th><th>Kondisi</th><th>Jadwal</th><th>Aksi</th></tr></thead><tbody>${items.map((c) => `<tr>
        <td><button type="button" class="tca-title-link" data-open-capsule="${esc(c.id)}">${esc(c.title)}</button></td>
        <td>${badge(c.status)}</td>
        <td>${esc(c.opening_type === "scheduled" ? "Terjadwal" : c.opening_type === "milestone" ? "Milestone" : "Manual")}${c.opening_type === "milestone" ? `<small>${esc(c.milestone_name || "")}${c.milestone_confirmed_at ? " · dikonfirmasi" : ""}</small>` : ""}</td>
        <td>${esc(fmtDateTime(c.scheduled_opening_at))}</td>
        <td class="tca-actions"><button type="button" class="tca-btn ghost sm" data-open-capsule="${esc(c.id)}">Kelola</button>${detailPermissions().manage_openings && ["sealed", "ready"].includes(c.status) ? `<button type="button" class="tca-btn primary sm" data-open-now="${esc(c.id)}">Buka</button>` : ""}</td>
      </tr>`).join("")}</tbody></table></div>` : `<p class="tca-muted tca-pad">Belum ada capsule dalam proses pembukaan.</p>`}
    </section>`;
  }

  /* ---------------------------------------------------------------------
     Moderation
     --------------------------------------------------------------------- */

  function renderModeration() {
    const reports = S.reports?.items || [];
    const moderated = S.moderated?.items || [];
    return `<div class="tca-grid-two">
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">REPORTS</div><h3>Laporan kontribusi</h3></div><span class="tca-count">${reports.length}</span></div>
        ${reports.length ? reports.map((r) => `<article class="tca-report">
          <header><span class="tca-chip ${r.capsule_type === "personal" ? "withdrawn" : "draft"}">${esc(r.capsule_type)}</span><b>${esc(r.capsule_title)}</b><small>oleh ${esc(r.reporter_name)} · ${esc(fmt(r.created_at))}</small></header>
          <p class="tca-report-reason">Laporan: ${esc(r.reason)}</p>
          ${r.private_locked ? `<p class="tca-private-lock">Isi personal capsule terkunci. Moderasi memerlukan exceptional access yang disetujui owner.</p>` : `<div class="tca-report-content">${r.contribution_content ? esc(r.contribution_content).replace(/\n/g, "<br>") : "<em>Kontribusi tanpa tulisan.</em>"}${(r.images || []).length ? `<div class="tca-photo-row">${r.images.map((img) => `<img data-capsule-photo="${esc(img.thumb_path || img.storage_path)}" alt="">`).join("")}</div>` : ""}</div>`}
          <footer><button type="button" class="tca-btn ghost sm" data-moderate="${esc(r.contribution_id)}" data-mod-action="hide">Sembunyikan</button><button type="button" class="tca-btn danger sm" data-moderate="${esc(r.contribution_id)}" data-mod-action="remove">Hapus</button><button type="button" class="tca-btn ghost sm" data-open-capsule="${esc(r.capsule_id)}">Lihat capsule</button></footer>
        </article>`).join("") : `<p class="tca-muted tca-pad">Tidak ada laporan yang menunggu.</p>`}
      </section>
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">MODERATED</div><h3>Kontribusi tersembunyi</h3></div><span class="tca-count">${moderated.length}</span></div>
        ${moderated.length ? moderated.map((r) => `<article class="tca-report compact">
          <header><span class="tca-chip withdrawn">${esc(r.contribution_status)}</span><b>${esc(r.capsule_title)}</b><small>${esc(r.contributor_name)} · ${esc(fmt(r.moderated_at))}</small></header>
          ${r.private_locked ? `<p class="tca-private-lock">Isi personal capsule terkunci.</p>` : `<div class="tca-report-content">${r.contribution_content ? esc(r.contribution_content).slice(0, 500) : "<em>Kontribusi tanpa tulisan.</em>"}</div>`}
          <footer><button type="button" class="tca-btn ghost sm" data-moderate="${esc(r.id)}" data-mod-action="restore">Pulihkan</button><button type="button" class="tca-btn ghost sm" data-open-capsule="${esc(r.capsule_id)}">Lihat capsule</button></footer>
        </article>`).join("") : `<p class="tca-muted tca-pad">Belum ada kontribusi yang dimoderasi.</p>`}
      </section>
    </div>`;
  }

  /* ---------------------------------------------------------------------
     Settings
     --------------------------------------------------------------------- */

  function renderSettings() {
    const s = S.settings?.settings || {};
    const flag = S.settings?.app_flag || {};
    return `<form class="tca-card" id="tcaSettingsForm">
      <div class="tca-card-head"><div><div class="tca-eyebrow">GLOBAL SETTINGS</div><h3>Konfigurasi Time Capsule</h3><p>Default hanya berlaku untuk capsule baru; aturan capsule yang sudah ada tidak diubah diam-diam.</p></div><span class="tca-badge ${flag.enabled === false ? "cancelled" : "opened"}">${flag.enabled === false ? "Nonaktif" : "Aktif"}</span></div>
      <div class="tca-settings-grid">
        <label class="tca-field"><span>Feature aktif</span><select name="feature_enabled"><option value="true" ${flag.enabled !== false ? "selected" : ""}>Aktif</option><option value="false" ${flag.enabled === false ? "selected" : ""}>Nonaktif</option></select></label>
        <label class="tca-field"><span>Pembuatan capsule</span><select name="creation_enabled"><option value="true" ${s.creation_enabled !== false ? "selected" : ""}>Diizinkan</option><option value="false" ${s.creation_enabled === false ? "selected" : ""}>Dinonaktifkan</option></select></label>
        <label class="tca-field"><span>Kontribusi anggota</span><select name="contributions_enabled"><option value="true" ${s.contributions_enabled !== false ? "selected" : ""}>Diizinkan</option><option value="false" ${s.contributions_enabled === false ? "selected" : ""}>Dinonaktifkan</option></select></label>
        <label class="tca-field"><span>Notifikasi</span><select name="notifications_enabled"><option value="true" ${s.notifications_enabled !== false ? "selected" : ""}>Aktif</option><option value="false" ${s.notifications_enabled === false ? "selected" : ""}>Nonaktif</option></select></label>
        <label class="tca-field"><span>Maks. ukuran foto (MB)</span><input name="max_image_mb" type="number" min="0.1" max="10" step="0.1" value="${(Number(s.max_image_bytes || 5242880) / 1048576).toFixed(1)}"></label>
        <label class="tca-field"><span>Maks. foto per kontribusi</span><input name="max_images_per_contribution" type="number" min="1" max="30" value="${Number(s.max_images_per_contribution || 12)}"></label>
        <label class="tca-field"><span>Batas kontribusi default (hari)</span><input name="default_contribution_deadline_days" type="number" min="1" max="365" value="${Number(s.default_contribution_deadline_days || 30)}"></label>
        <label class="tca-field"><span>Kebijakan pembukaan default</span><select name="default_opening_policy"><option value="scheduled" ${s.default_opening_policy === "scheduled" ? "selected" : ""}>Terjadwal</option><option value="milestone" ${s.default_opening_policy === "milestone" ? "selected" : ""}>Milestone</option><option value="manual" ${s.default_opening_policy === "manual" ? "selected" : ""}>Manual</option></select></label>
        <label class="tca-field"><span>Notifikasi batas kontribusi (hari)</span><input name="notification_deadline_days" type="number" min="1" max="30" value="${Number(s.notification_deadline_days || 3)}"></label>
        <label class="tca-field"><span>Cooldown pengingat (jam)</span><input name="reminder_cooldown_hours" type="number" min="1" max="720" value="${Number(s.reminder_cooldown_hours || 24)}"></label>
        <label class="tca-field"><span>Retensi (hari, 0 = permanen)</span><input name="retention_days" type="number" min="0" max="3650" value="${Number(s.retention_days || 0)}"></label>
        <label class="tca-field"><span>Auto-archive setelah dibuka (hari, 0 = tidak)</span><input name="auto_archive_after_days" type="number" min="0" max="3650" value="${Number(s.auto_archive_after_days || 0)}"></label>
        <div class="tca-field"><span>Format foto diizinkan</span><div class="tca-inline-checks">
          <label class="tca-check"><input type="checkbox" name="image_jpeg" ${(s.allowed_image_types || ["image/jpeg"]).includes("image/jpeg") ? "checked" : ""}><span>JPEG</span></label>
          <label class="tca-check"><input type="checkbox" name="image_png" ${(s.allowed_image_types || ["image/png"]).includes("image/png") ? "checked" : ""}><span>PNG</span></label>
          <label class="tca-check"><input type="checkbox" name="image_webp" ${(s.allowed_image_types || ["image/webp"]).includes("image/webp") ? "checked" : ""}><span>WebP</span></label>
        </div></div>
      </div>
      <label class="tca-field"><span>Alasan perubahan</span><textarea name="reason" rows="2" required placeholder="Contoh: menyesuaikan batas foto setelah evaluasi…"></textarea></label>
      <div class="tca-form-actions"><button type="submit" class="tca-btn primary">Simpan pengaturan</button></div>
    </form>`;
  }

  /* ---------------------------------------------------------------------
     Audit
     --------------------------------------------------------------------- */

  function renderAudit() {
    const rows = S.audit?.items || [];
    return `<section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">AUDIT LOG</div><h3>Aktivitas administratif</h3><p>Audit bersifat append-only. Aksi sensitif selalu mencantumkan aktor, alasan, dan waktu.</p></div><span class="tca-count">${Number(S.audit?.total || rows.length)}</span></div>
      ${rows.length ? `<div class="tca-table-wrap"><table class="tca-table"><thead><tr><th>Waktu</th><th>Aksi</th><th>Aktor</th><th>Capsule</th><th>Alasan</th></tr></thead><tbody>${rows.map((a) => `<tr><td>${esc(fmt(a.created_at))}</td><td><span class="tca-badge neutral">${esc(a.action)}</span></td><td>${esc(a.actor_name || "System")}<small>${esc(a.actor_role || "")}</small></td><td>${esc(a.capsule_title || "Global")}</td><td>${esc(a.reason || "—")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="tca-muted tca-pad">Belum ada audit log.</p>`}
    </section>`;
  }

  /* ---------------------------------------------------------------------
     Access / permissions
     --------------------------------------------------------------------- */

  function renderAccess() {
    const p = S.permissions || { grants: [], scopes: [] };
    const requests = S.requests?.items || [];
    const canManage = p.can_manage_permissions;
    const approved = (S.users || []).filter((u) => u.status === "approved" && u.active !== false);
    return `<div class="tca-grid-two">
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">CAPABILITIES</div><h3>Permission Time Capsule</h3><p>Kapabilitas diberikan kepada profil yang sudah ada. Tidak ada role administrator terpisah.</p></div></div>
        ${canManage ? `<form id="tcaGrantForm" class="tca-grant-form">
          <label class="tca-field"><span>Anggota</span><select name="profile_id" required><option value="">Pilih anggota…</option>${approved.map((u) => `<option value="${esc(u.id)}">${esc(u.display_name || u.email)} · ${esc(u.role)}</option>`).join("")}</select></label>
          <label class="tca-field"><span>Permission</span><select name="permission">${Object.entries(PERMISSION_LABELS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></label>
          <label class="tca-field"><span>Batch scope (kosong = global)</span><input name="batch_id" placeholder="2026-b2"></label>
          <button type="submit" class="tca-btn primary sm">Tambahkan</button>
        </form>` : `<p class="tca-muted small">Hanya owner yang dapat mengubah permission.</p>`}
        <div class="tca-table-wrap"><table class="tca-table"><thead><tr><th>Anggota</th><th>Permission</th><th>Scope</th><th></th></tr></thead><tbody>${(p.grants || []).length ? p.grants.map((g) => `<tr><td>${esc(g.display_name)}<small>${esc(g.role || "")}</small></td><td>${esc(PERMISSION_LABELS[g.permission] || g.permission)}</td><td>${esc(g.batch_id || "Global")}</td><td>${canManage ? `<button type="button" class="tca-link danger" data-revoke-permission="${esc(g.profile_id)}" data-permission="${esc(g.permission)}" data-batch="${esc(g.batch_id || "")}">Cabut</button>` : ""}</td></tr>`).join("") : `<tr><td colspan="4" class="tca-muted">Belum ada grant eksplisit.</td></tr>`}</tbody></table></div>
      </section>
      <section class="tca-card">
        <div class="tca-card-head"><div><div class="tca-eyebrow">BATCH SCOPE</div><h3>Scope administrator</h3><p>Admin dengan scope hanya dapat mengelola capsule pada batch yang ditugaskan.</p></div></div>
        ${canManage ? `<form id="tcaScopeForm" class="tca-grant-form">
          <label class="tca-field"><span>Anggota</span><select name="profile_id" required><option value="">Pilih administrator…</option>${approved.filter((u) => ["owner", "admin"].includes(u.role)).map((u) => `<option value="${esc(u.id)}">${esc(u.display_name || u.email)} · ${esc(u.role)}</option>`).join("")}</select></label>
          <label class="tca-field"><span>Batch ids (pisahkan koma)</span><input name="batch_ids" placeholder="2026-b2"></label>
          <button type="submit" class="tca-btn primary sm">Simpan scope</button>
        </form>` : ""}
        <div class="tca-table-wrap"><table class="tca-table"><thead><tr><th>Anggota</th><th>Batch</th></tr></thead><tbody>${(p.scopes || []).length ? p.scopes.map((s) => `<tr><td>${esc(s.display_name)}</td><td>${esc(s.batch_id)}</td></tr>`).join("") : `<tr><td colspan="2" class="tca-muted">Tidak ada scope khusus (admin global).</td></tr>`}</tbody></table></div>
      </section>
    </div>
    <section class="tca-card">
      <div class="tca-card-head"><div><div class="tca-eyebrow">EXCEPTIONAL ACCESS</div><h3>Permintaan akses privat</h3><p>Akses ke isi personal capsule tidak pernah otomatis. Permintaan harus disetujui owner dan kedaluwarsa.</p></div><span class="tca-count">${requests.length}</span></div>
      ${requests.length ? `<div class="tca-table-wrap"><table class="tca-table"><thead><tr><th>Capsule</th><th>Pemohon</th><th>Alasan</th><th>Status</th><th>Berlaku sampai</th><th></th></tr></thead><tbody>${requests.map((r) => `<tr><td>${esc(r.capsule_title)}<small>${esc(r.capsule_type)}</small></td><td>${esc(r.requester_name)}</td><td>${esc(r.reason)}</td><td><span class="tca-badge neutral">${esc(r.status)}</span></td><td>${esc(fmt(r.expires_at))}</td><td>${r.status === "pending" && S.requests?.can_decide ? `<button type="button" class="tca-btn ghost sm" data-decide-access="${esc(r.id)}" data-approve="1">Setujui</button><button type="button" class="tca-btn danger sm" data-decide-access="${esc(r.id)}" data-approve="0">Tolak</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="tca-muted tca-pad">Tidak ada permintaan akses.</p>`}
    </section>`;
  }

  /* ---------------------------------------------------------------------
     Actions
     --------------------------------------------------------------------- */

  async function openCapsule(id, keepTab = false) {
    S.selectedId = id;
    S.detail = null;
    S.participation = null;
    S.selectedMembers.clear();
    if (!keepTab) S.detailTab = "overview";
    render();
    try {
      S.detail = await S.ctx.rpc("capsule_admin_get", { p_id: id });
      if (S.detail.type !== "personal") {
        S.participation = await S.ctx.rpc("capsule_admin_participation", { p_id: id }).catch(() => null);
      }
      render();
      hydratePhotos($("#tab-capsule"));
    } catch (error) {
      cannot(error.message);
      S.selectedId = null;
      render();
    }
  }

  async function refreshList() {
    S.list = await S.ctx.rpc("capsule_admin_list", { p_filters: listFilters() }).catch(() => S.list);
    S.overview = await S.ctx.rpc("capsule_admin_overview").catch(() => S.overview);
    if (S.selectedId) await openCapsule(S.selectedId, true);
    else render();
  }

  async function refreshAfterAction(message) {
    okay(message);
    S.loaded = false;
    await loadAll(true);
  }

  function currentCapsule() { return S.detail; }

  async function actionSetStatus(status) {
    const c = currentCapsule();
    if (!c) return;
    const reason = await askReason(
      status === "cancelled" ? "Batalkan capsule?" : status === "archived" ? "Arsipkan capsule?" : "Pulihkan capsule?",
      status === "cancelled" ? "Capsule akan dibatalkan dan tidak dapat dibuka. Tindakan ini tercatat." : "Tindakan ini tercatat di audit log.",
      "Alasan"
    );
    if (!reason) return;
    try {
      S.detail = await S.ctx.rpc("capsule_admin_set_status", { p_id: c.id, p_status: status, p_reason: reason });
      await refreshAfterAction("Status capsule diperbarui.");
    } catch (error) { cannot(error.message); }
  }

  function actionEditCapsule() {
    const c = currentCapsule();
    if (!c) return;
    modal({
      title: "Edit metadata capsule",
      body: `<div class="tca-form-grid">
        <label class="tca-field full"><span>Judul</span><input name="title" value="${esc(c.title)}" maxlength="140" required></label>
        <label class="tca-field full"><span>Deskripsi</span><textarea name="description" rows="4" maxlength="8000">${esc(c.description)}</textarea></label>
        <label class="tca-field"><span>Kategori</span><input name="category" value="${esc(c.category)}" maxlength="60"></label>
        <label class="tca-field"><span>Featured</span><select name="featured"><option value="false" ${!c.featured ? "selected" : ""}>Tidak</option><option value="true" ${c.featured ? "selected" : ""}>Ya</option></select></label>
        <label class="tca-field"><span>Visibilitas setelah dibuka</span><select name="visibility"><option value="private" ${c.visibility === "private" ? "selected" : ""}>Private</option><option value="invited" ${c.visibility === "invited" ? "selected" : ""}>Peserta</option><option value="batch" ${c.visibility === "batch" ? "selected" : ""}>Batch</option><option value="members" ${c.visibility === "members" ? "selected" : ""}>Semua anggota</option></select></label>
        <label class="tca-field"><span>Kontribusi</span><select name="contributions_enabled"><option value="true" ${c.contributions_enabled ? "selected" : ""}>Dibuka</option><option value="false" ${!c.contributions_enabled ? "selected" : ""}>Ditutup</option></select></label>
        <label class="tca-field"><span>Anonim</span><select name="allow_anonymous"><option value="true" ${c.allow_anonymous ? "selected" : ""}>Diizinkan</option><option value="false" ${!c.allow_anonymous ? "selected" : ""}>Tidak</option></select></label>
        <label class="tca-field"><span>Maks. foto</span><input name="max_images_per_contribution" type="number" min="1" max="30" value="${Number(c.max_images_per_contribution || 12)}"></label>
        <label class="tca-field full"><span>Alasan perubahan</span><textarea name="reason" rows="2" required placeholder="Alasan perubahan metadata…"></textarea></label>
      </div>`,
      submitLabel: "Simpan perubahan",
      onSubmit: async (data) => {
        const reason = String(data.get("reason") || "").trim();
        if (reason.length < 5) throw new Error("Alasan minimal 5 karakter.");
        S.detail = await S.ctx.rpc("capsule_admin_update", {
          p_id: c.id,
          p_reason: reason,
          p_payload: {
            title: String(data.get("title") || "").trim(),
            description: String(data.get("description") || ""),
            category: String(data.get("category") || "").trim(),
            featured: data.get("featured") === "true",
            visibility: data.get("visibility"),
            contributions_enabled: data.get("contributions_enabled") === "true",
            allow_anonymous: data.get("allow_anonymous") === "true",
            max_images_per_contribution: Number(data.get("max_images_per_contribution") || 12),
          },
        });
        await refreshAfterAction("Metadata capsule disimpan.");
        return true;
      },
    });
  }

  function actionReschedule(capsuleId) {
    const c = capsuleId ? (S.list?.items || []).find((x) => x.id === capsuleId) : currentCapsule();
    if (!c) return;
    modal({
      title: "Ubah jadwal / kondisi pembukaan",
      body: `<p class="tca-dialog-copy">Perubahan akan dicatat lengkap di audit log. Pembukaan terjadwal tetap diverifikasi oleh server.</p>
      <div class="tca-form-grid">
        <label class="tca-field"><span>Kondisi</span><select name="opening_type" id="tcaRescheduleType"><option value="scheduled" ${c.opening_type === "scheduled" ? "selected" : ""}>Tanggal & waktu</option><option value="milestone" ${c.opening_type === "milestone" ? "selected" : ""}>Milestone</option><option value="manual" ${c.opening_type === "manual" ? "selected" : ""}>Manual</option></select></label>
        <label class="tca-field"><span>Jadwal baru</span><input name="scheduled" type="datetime-local" value="${toLocalInput(c.scheduled_opening_at)}"></label>
        <label class="tca-field full"><span>Nama milestone</span><input name="milestone" value="${esc(c.milestone_name || "")}" placeholder="Contoh: Malam penutupan pelatihan"></label>
        <label class="tca-field full"><span>Alasan</span><textarea name="reason" rows="2" required></textarea></label>
      </div>`,
      submitLabel: "Simpan jadwal",
      onSubmit: async (data) => {
        const type = String(data.get("opening_type"));
        const reason = String(data.get("reason") || "").trim();
        if (reason.length < 5) throw new Error("Alasan minimal 5 karakter.");
        const scheduled = String(data.get("scheduled") || "");
        if (type === "scheduled" && !scheduled) throw new Error("Jadwal wajib diisi.");
        const payload = {
          p_id: c.id,
          p_opening_type: type,
          p_scheduled_opening_at: type === "scheduled" ? new Date(scheduled).toISOString() : null,
          p_milestone_name: String(data.get("milestone") || "").trim() || null,
          p_reason: reason,
        };
        await S.ctx.rpc("capsule_admin_reschedule", payload);
        await refreshAfterAction("Jadwal pembukaan diperbarui.");
        return true;
      },
    });
    setTimeout(() => {
      const select = $("#tcaRescheduleType");
      const update = () => {
        const type = select?.value;
        const scheduled = $("#tcaDialog input[name=scheduled]");
        const milestone = $("#tcaDialog input[name=milestone]");
        if (scheduled) scheduled.disabled = type !== "scheduled";
        if (milestone) milestone.disabled = type !== "milestone";
      };
      select?.addEventListener("change", update);
      update();
    }, 0);
  }

  async function actionConfirmMilestone() {
    const c = currentCapsule();
    if (!c) return;
    if (!globalThis.confirm(`Konfirmasi milestone "${c.milestone_name || ""}"?`)) return;
    const reason = await askReason("Konfirmasi milestone", "Konfirmasi ini menandai milestone terpenuhi dan menyiapkan capsule untuk dibuka.", "Alasan konfirmasi");
    if (!reason) return;
    try {
      S.detail = await S.ctx.rpc("capsule_admin_confirm_milestone", { p_id: c.id, p_reason: reason });
      await refreshAfterAction("Milestone dikonfirmasi.");
    } catch (error) { cannot(error.message); }
  }

  function actionOpenNow(capsuleId) {
    const c = capsuleId ? (S.list?.items || []).find((x) => x.id === capsuleId) : currentCapsule();
    if (!c) return;
    const future = c.scheduled_opening_at && new Date(c.scheduled_opening_at).getTime() > Date.now();
    modal({
      title: "Buka capsule sekarang?",
      body: `<p class="tca-dialog-copy">Isi capsule akan langsung dapat dibaca oleh audiens yang berhak. Tindakan ini dicatat bersama identitas admin dan alasannya.</p>
      <label class="tca-field"><span>Alasan pembukaan</span><textarea name="reason" rows="3" required placeholder="Contoh: milestone sudah terpenuhi…"></textarea></label>
      ${future ? `<label class="tca-check"><input type="checkbox" name="force" value="true"><span>Saya memahami jadwal belum tiba dan memilih override eksplisit.</span></label>` : ""}`,
      submitLabel: "Buka capsule",
      danger: true,
      onSubmit: async (data) => {
        const reason = String(data.get("reason") || "").trim();
        if (reason.length < 5) throw new Error("Alasan minimal 5 karakter.");
        const force = data.get("force") === "true";
        if (future && !force) throw new Error("Centang override untuk membuka sebelum jadwal.");
        S.detail = await S.ctx.rpc("capsule_admin_open", { p_id: c.id, p_reason: reason, p_force: force });
        await refreshAfterAction("Capsule dibuka.");
        return true;
      },
    });
  }

  async function actionModerate(contributionId, action) {
    const label = action === "restore" ? "Pulihkan kontribusi?" : action === "hide" ? "Sembunyikan kontribusi?" : "Hapus kontribusi?";
    const reason = await askReason(label, action === "remove" ? "Kontribusi akan ditandai removed dan hilang dari isi capsule. Audit tetap menyimpan jejaknya." : "Tindakan moderasi tercatat di audit log.", "Alasan moderasi");
    if (!reason) return;
    try {
      await S.ctx.rpc("capsule_admin_moderate", { p_contribution_id: contributionId, p_action: action, p_reason: reason });
      S.reports = await S.ctx.rpc("capsule_admin_reports").catch(() => S.reports);
      S.moderated = await S.ctx.rpc("capsule_admin_moderated").catch(() => S.moderated);
      okay("Moderasi tersimpan.");
      render();
      hydratePhotos($("#tab-capsule"));
    } catch (error) { cannot(error.message); }
  }

  async function actionRemind(memberIds = null) {
    const c = currentCapsule();
    if (!c) return;
    const selected = memberIds || [...S.selectedMembers];
    if (!selected.length) { cannot("Pilih minimal satu anggota yang belum berkontribusi."); return; }
    if (!globalThis.confirm(`Kirim pengingat kepada ${selected.length} anggota?`)) return;
    try {
      const result = await S.ctx.rpc("capsule_admin_send_reminders", { p_id: c.id, p_member_ids: selected });
      okay(`Pengingat terkirim: ${result.sent}. Dilewati cooldown: ${result.skipped_cooldown}.`);
      S.participation = await S.ctx.rpc("capsule_admin_participation", { p_id: c.id }).catch(() => S.participation);
      S.selectedMembers.clear();
      render();
    } catch (error) { cannot(error.message); }
  }

  async function actionRemindMissing() {
    const c = currentCapsule();
    if (!c) return;
    const targets = (S.participation?.members || []).filter((m) => m.can_remind && m.profile_id).map((m) => m.profile_id);
    if (!targets.length) { okay("Semua anggota sudah berkontribusi atau masih dalam cooldown."); return; }
    await actionRemind(targets);
  }

  function actionExportCsv() {
    const p = S.participation;
    if (!p) return;
    const header = ["Nama", "Roadster", "Divisi", "Status akun", "Status kontribusi", "Waktu submit", "Jumlah foto", "Pengingat terakhir"];
    const rows = (p.members || []).map((m) => [
      m.display_name, m.roadster_number || "", m.division_name || "",
      m.profile_id ? "Tertaut" : "Belum ada akun",
      CONTRIB_LABELS[m.status] || m.status,
      m.submitted_at || "", m.image_count || 0, m.last_reminder_at || "",
    ]);
    const csv = [header, ...rows].map((row) => row.map((cell) => {
      const value = String(cell == null ? "" : cell);
      const safe = /^[=+\-@]/.test(value) ? "'" + value : value;
      return `"${safe.replace(/"/g, '""')}"`;
    }).join(",")).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `partisipasi-${(p.capsule?.title || "capsule").replace(/[^\w-]+/g, "-").toLowerCase()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function actionLinkMember(eligibleId) {
    const c = currentCapsule();
    if (!c) return;
    const approved = (S.users || []).filter((u) => u.status === "approved" && u.active !== false);
    modal({
      title: "Tautkan akun ke roster",
      body: `<p class="tca-dialog-copy">Pilih akun Jetro Hub yang akan ditautkan ke roster batch ini. Setelah tertaut, anggota dapat melihat dan berkontribusi memakai identitas akun tersebut.</p>
      <label class="tca-field"><span>Akun</span><select name="profile_id" required><option value="">Pilih akun…</option>${approved.map((u) => `<option value="${esc(u.id)}">${esc(u.display_name || u.email)} · ${esc(u.role)}</option>`).join("")}</select></label>
      <label class="tca-field"><span>Alasan</span><textarea name="reason" rows="2" required></textarea></label>`,
      submitLabel: "Tautkan",
      onSubmit: async (data) => {
        const profileId = String(data.get("profile_id") || "");
        if (!profileId) throw new Error("Pilih akun.");
        const reason = String(data.get("reason") || "").trim();
        if (reason.length < 5) throw new Error("Alasan minimal 5 karakter.");
        S.participation = await S.ctx.rpc("capsule_admin_link_member", {
          p_capsule_id: c.id, p_eligible_id: eligibleId, p_profile_id: profileId, p_reason: reason,
        });
        okay("Akun ditautkan ke roster.");
        render();
        hydratePhotos($("#tab-capsule"));
        return true;
      },
    });
  }

  async function actionRequestException() {
    const c = currentCapsule();
    if (!c) return;
    const reason = await askReason(
      "Minta exceptional access",
      "Permintaan akan dikirim ke owner. Akses personal capsule tidak pernah otomatis dan hanya berlaku sementara.",
      "Alasan permintaan"
    );
    if (!reason) return;
    try {
      await S.ctx.rpc("capsule_request_exception", { p_capsule_id: c.id, p_reason: reason });
      S.requests = await S.ctx.rpc("capsule_admin_access_requests").catch(() => S.requests);
      okay("Permintaan akses khusus dikirim.");
      render();
    } catch (error) { cannot(error.message); }
  }

  async function actionDecideAccess(id, approve) {
    const reason = await askReason(approve ? "Setujui exceptional access?" : "Tolak exceptional access?", approve ? "Akses akan dibatasi waktu dan tercatat di audit log." : "Permintaan akan ditolak dan pemohon mendapat notifikasi.", "Catatan keputusan");
    if (!reason) return;
    try {
      S.requests = await S.ctx.rpc("capsule_admin_decide_access", {
        p_id: id, p_approve: approve, p_hours: 24, p_note: reason,
      });
      okay(approve ? "Akses khusus disetujui." : "Akses khusus ditolak.");
      render();
    } catch (error) { cannot(error.message); }
  }

  /* ---------------------------------------------------------------------
     Event delegation
     --------------------------------------------------------------------- */

  function bind() {
    const root = $("#tab-capsule");
    if (!root) return;
    root.addEventListener("click", async (event) => {
      const sub = event.target.closest("[data-sub]");
      if (sub) { S.sub = sub.dataset.sub; S.selectedId = null; S.detail = null; render(); return; }
      const open = event.target.closest("[data-open-capsule]");
      if (open) { S.sub = "capsules"; await openCapsule(open.dataset.openCapsule); return; }
      const detailTab = event.target.closest("[data-detail-tab]");
      if (detailTab) { S.detailTab = detailTab.dataset.detailTab; render(); return; }
      const action = event.target.closest("[data-action]");
      if (action) {
        const name = action.dataset.action;
        if (name === "refresh") { S.loaded = false; await loadAll(true); return; }
        if (name === "reset-filters") {
          S.filters = { search: "", status: "", type: "", batch_id: "", creator: "", opening_from: "", opening_to: "", limit: 100, offset: 0 };
          S.list = await S.ctx.rpc("capsule_admin_list", { p_filters: listFilters() });
          render(); return;
        }
        if (name === "close-detail") { S.selectedId = null; S.detail = null; S.participation = null; S.detailTab = "overview"; render(); return; }
        if (name === "edit-capsule") { actionEditCapsule(); return; }
        if (name === "archive") { await actionSetStatus("archived"); return; }
        if (name === "restore") { await actionSetStatus("opened"); return; }
        if (name === "cancel") { await actionSetStatus("cancelled"); return; }
        if (name === "reschedule") { actionReschedule(); return; }
        if (name === "confirm-milestone") { await actionConfirmMilestone(); return; }
        if (name === "request-exception") { await actionRequestException(); return; }
        if (name === "open-now") { actionOpenNow(); return; }
        if (name === "remind-selected") { await actionRemind(); return; }
        if (name === "remind-missing") { await actionRemindMissing(); return; }
        if (name === "export-csv") { actionExportCsv(); return; }
        if (name === "autolink-roster") {
          if (!globalThis.confirm("Tautkan akun yang namanya unik dan cocok dengan roster batch?")) return;
          try {
            S.participation = await S.ctx.rpc("capsule_admin_autolink_roster", { p_capsule_id: S.detail.id });
            okay("Penautan otomatis selesai. Periksa kembali nama yang belum tertaut.");
            render();
            hydratePhotos($("#tab-capsule"));
          } catch (error) { cannot(error.message); }
          return;
        }
        if (name === "load-more") {
          S.filters.offset = Number(S.filters.offset || 0) + Number(S.filters.limit || 100);
          try {
            const next = await S.ctx.rpc("capsule_admin_list", { p_filters: listFilters() });
            S.list = { ...next, items: [...(S.list?.items || []), ...((next && next.items) || [])] };
            render();
          } catch (error) { cannot(error.message); }
          return;
        }
      }
      const openNow = event.target.closest("[data-open-now]");
      if (openNow) { actionOpenNow(openNow.dataset.openNow); return; }
      const filter = event.target.closest("[data-participation-filter]");
      if (filter) { S.participationFilter = filter.dataset.participationFilter; render(); return; }
      const remind = event.target.closest("[data-remind-member]");
      if (remind) { await actionRemind([remind.dataset.remindMember]); return; }
      const link = event.target.closest("[data-link-eligible]");
      if (link) { actionLinkMember(link.dataset.linkEligible); return; }
      const removeMember = event.target.closest("[data-remove-member]");
      if (removeMember && S.detail) {
        if (!globalThis.confirm("Hapus peserta ini dari capsule?")) return;
        const keep = (S.detail.members || []).filter((m) => m.role !== "owner" && m.member_id !== removeMember.dataset.removeMember).map((m) => m.member_id);
        try {
          S.detail = await S.ctx.rpc("capsule_set_participants", { p_id: S.detail.id, p_member_ids: keep });
          okay("Peserta dihapus.");
          render();
        } catch (error) { cannot(error.message); }
        return;
      }
      const moderate = event.target.closest("[data-moderate]");
      if (moderate) { await actionModerate(moderate.dataset.moderate, moderate.dataset.modAction); return; }
      const decide = event.target.closest("[data-decide-access]");
      if (decide) { await actionDecideAccess(decide.dataset.decideAccess, decide.dataset.approve === "1"); return; }
      const revoke = event.target.closest("[data-revoke-permission]");
      if (revoke) {
        if (!globalThis.confirm("Cabut permission ini?")) return;
        try {
          S.permissions = await S.ctx.rpc("capsule_admin_set_permission", {
            p_profile_id: revoke.dataset.revokePermission,
            p_permission: revoke.dataset.permission,
            p_batch_id: revoke.dataset.batch || "",
            p_granted: false,
          });
          okay("Permission dicabut.");
          render();
        } catch (error) { cannot(error.message); }
        return;
      }
      const photo = event.target.closest("[data-capsule-photo], [data-angkatan-photo]");
      if (photo?.tagName === "IMG" && photo.src) {
        window.open(photo.src, "_blank", "noopener");
      }
    });

    root.addEventListener("change", (event) => {
      if (event.target.classList.contains("tca-member-check")) {
        if (event.target.checked) S.selectedMembers.add(event.target.value);
        else S.selectedMembers.delete(event.target.value);
      }
      if (event.target.id === "tcaSelectAll") {
        const checked = event.target.checked;
        $$(".tca-member-check", root).forEach((box) => {
          box.checked = checked;
          if (checked) S.selectedMembers.add(box.value);
          else S.selectedMembers.delete(box.value);
        });
      }
      if (event.target.id === "tcaParticipationSort") {
        S.participationSort = event.target.value;
        render();
      }
    });

    root.addEventListener("input", (event) => {
      if (event.target.id === "tcaParticipationSearch") {
        S.participationSearch = event.target.value;
        clearTimeout(bind._partTimer);
        bind._partTimer = setTimeout(() => {
          const value = S.participationSearch;
          render();
          const input = $("#tcaParticipationSearch");
          if (input) { input.focus(); input.setSelectionRange(value.length, value.length); }
        }, 160);
      }
      if (event.target.id === "tcaAdminInviteSearch") {
        clearTimeout(bind._inviteTimer);
        const query = event.target.value.trim();
        const results = $("#tcaAdminInviteResults");
        if (!results) return;
        if (query.length < 2) { results.hidden = true; return; }
        bind._inviteTimer = setTimeout(async () => {
          try {
            const rows = await S.ctx.rpc("capsule_search_members", { p_query: query });
            results.hidden = false;
            results.innerHTML = rows.length ? rows.map((m) => `<button type="button" class="tca-member-result" data-admin-invite="${esc(m.id)}"><span>${esc(initials(m.display_name))}</span><span><b>${esc(m.display_name)}</b><small>${esc(m.role)}</small></span></button>`).join("") : `<p class="tca-muted">Tidak ada anggota.</p>`;
          } catch (error) { cannot(error.message); }
        }, 200);
      }
    });

    root.addEventListener("click", async (event) => {
      const invite = event.target.closest("[data-admin-invite]");
      if (!invite) return;
      const c = S.detail;
      if (!c) return;
      const members = new Set((c.members || []).map((m) => m.member_id));
      members.add(invite.dataset.adminInvite);
      try {
        S.detail = await S.ctx.rpc("capsule_set_participants", { p_id: c.id, p_member_ids: [...members] });
        okay("Peserta ditambahkan.");
        render();
      } catch (error) { cannot(error.message); }
    });

    root.addEventListener("submit", async (event) => {
      if (event.target.id === "tcaSettingsForm") {
        event.preventDefault();
        const data = new FormData(event.target);
        const reason = String(data.get("reason") || "").trim();
        if (reason.length < 5) { cannot("Alasan perubahan minimal 5 karakter."); return; }
        const imageTypes = [
          data.get("image_jpeg") ? "image/jpeg" : "",
          data.get("image_png") ? "image/png" : "",
          data.get("image_webp") ? "image/webp" : "",
        ].filter(Boolean);
        if (!imageTypes.length) { cannot("Pilih minimal satu format foto."); return; }
        try {
          S.settings = await S.ctx.rpc("capsule_admin_settings_update", {
            p_reason: reason,
            p_settings: {
              allowed_image_types: imageTypes,
              feature_enabled: data.get("feature_enabled") === "true",
              creation_enabled: data.get("creation_enabled") === "true",
              contributions_enabled: data.get("contributions_enabled") === "true",
              notifications_enabled: data.get("notifications_enabled") === "true",
              max_image_bytes: Math.round(Number(data.get("max_image_mb") || 5) * 1048576),
              max_images_per_contribution: Number(data.get("max_images_per_contribution") || 12),
              default_contribution_deadline_days: Number(data.get("default_contribution_deadline_days") || 30),
              default_opening_policy: data.get("default_opening_policy"),
              notification_deadline_days: Number(data.get("notification_deadline_days") || 3),
              reminder_cooldown_hours: Number(data.get("reminder_cooldown_hours") || 24),
              retention_days: Number(data.get("retention_days") || 0),
              auto_archive_after_days: Number(data.get("auto_archive_after_days") || 0),
            },
          });
          okay("Pengaturan Time Capsule disimpan.");
          render();
        } catch (error) { cannot(error.message); }
        return;
      }
      if (event.target.id === "tcaGrantForm") {
        event.preventDefault();
        const data = new FormData(event.target);
        if (!data.get("profile_id")) { cannot("Pilih anggota."); return; }
        try {
          S.permissions = await S.ctx.rpc("capsule_admin_set_permission", {
            p_profile_id: data.get("profile_id"),
            p_permission: data.get("permission"),
            p_batch_id: String(data.get("batch_id") || "").trim(),
            p_granted: true,
          });
          okay("Permission ditambahkan.");
          render();
        } catch (error) { cannot(error.message); }
        return;
      }
      if (event.target.id === "tcaScopeForm") {
        event.preventDefault();
        const data = new FormData(event.target);
        if (!data.get("profile_id")) { cannot("Pilih administrator."); return; }
        try {
          S.permissions = await S.ctx.rpc("capsule_admin_set_scope", {
            p_profile_id: data.get("profile_id"),
            p_batch_ids: String(data.get("batch_ids") || "").split(",").map((s) => s.trim()).filter(Boolean),
          });
          okay("Scope batch disimpan.");
          render();
        } catch (error) { cannot(error.message); }
        return;
      }
      if (event.target.id === "tcaFilters") {
        event.preventDefault();
        const data = new FormData(event.target);
        S.filters = {
          ...S.filters,
          search: String(data.get("search") || ""),
          status: String(data.get("status") || ""),
          type: String(data.get("type") || ""),
          batch_id: String(data.get("batch_id") || "").trim(),
          opening_from: String(data.get("opening_from") || ""),
          opening_to: String(data.get("opening_to") || ""),
          offset: 0,
        };
        try {
          S.list = await S.ctx.rpc("capsule_admin_list", { p_filters: listFilters() });
          render();
        } catch (error) { cannot(error.message); }
      }
    });
  }

  /* ---------------------------------------------------------------------
     Public API
     --------------------------------------------------------------------- */

  API.init = function init(ctx) {
    const first = !S.ctx;
    S.ctx = ctx;
    if (first) bind();
  };

  API.render = function renderAdmin() {
    render();
  };

  API.refresh = function refreshAdmin() {
    S.loaded = false;
    return loadAll(true);
  };
})();

