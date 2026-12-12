/* Jetro Runner view templates. Pure HTML builders; the controller binds events. */
(function (root, factory) {
  const Core = root.JetroRunnerCore;
  const MapLib = root.RunnerMap;
  const api = factory(Core, MapLib, root);
  if (root) root.RunnerViews = api;
})(typeof window !== "undefined" ? window : globalThis, function (Core, MapLib) {
  "use strict";

  const {
    esc, initials, formatDistance, formatDistanceLabel, formatDuration, formatPace,
    formatElevation, formatDateTime, formatDate, formatClock, relativeTime, formatCount,
    sourceLabel, sourceClass, activityTypeLabel, metricLabel, metricUnit, formatMetricValue,
    activityTypeLabel: typeLabel,
  } = Core;

  function eyebrow(text) {
    return `<div class="rn-eyebrow">${esc(text)}</div>`;
  }

  function sectionHead(kicker, title, copy, action = "") {
    return `<div class="rn-section-head">
      <div>${kicker ? eyebrow(kicker) : ""}<h2>${esc(title)}</h2>${copy ? `<p>${esc(copy)}</p>` : ""}</div>
      ${action ? `<div class="rn-section-action">${action}</div>` : ""}
    </div>`;
  }

  function avatar(name, extra = "") {
    return `<span class="rn-avatar ${extra}" aria-hidden="true">${esc(initials(name))}</span>`;
  }

  function sourceBadge(source, extra = "") {
    return `<span class="rn-source rn-source-${sourceClass(source)} ${extra}"><i></i>${esc(sourceLabel(source))}</span>`;
  }

  function privateBadge(item) {
    return item && item.visibility === "private" ? `<span class="rn-badge rn-badge-private">Privat</span>` : "";
  }

  function statCard(label, value, sub, icon = "", tone = "") {
    return `<article class="rn-stat ${tone}">
      <div class="rn-stat-top"><span>${esc(label)}</span>${icon ? `<b class="rn-stat-icon">${icon}</b>` : ""}</div>
      <strong>${value}</strong>
      <small>${esc(sub || "")}</small>
    </article>`;
  }

  function emptyState(icon, title, copy, action = "") {
    return `<div class="rn-empty">
      <span class="rn-empty-icon" aria-hidden="true">${icon}</span>
      <h3>${esc(title)}</h3>
      <p>${esc(copy)}</p>
      ${action}
    </div>`;
  }

  function loadingState(label = "Memuat data…") {
    return `<div class="rn-loading"><span></span><p>${esc(label)}</p></div>`;
  }

  function routeThumb(geojson, empty = "Belum ada rute") {
    return MapLib.routeThumbSVG(geojson, { empty });
  }

  function activityCard(activity, options = {}) {
    if (!activity) return "";
    const href = activity.href || `#/activity/${encodeURIComponent(activity.id)}`;
    const isPending = activity.pending;
    return `<a class="rn-activity-card ${options.compact ? "is-compact" : ""}" href="${esc(href)}">
      <div class="rn-activity-thumb">${routeThumb(activity.route_geojson, "Rute tidak tersedia")}</div>
      <div class="rn-activity-body">
        <div class="rn-activity-top">
          <span class="rn-date">${esc(formatDateTime(activity.started_at))}</span>
          ${isPending ? `<span class="rn-badge rn-badge-warn">Menunggu sinkron</span>` : sourceBadge(activity.source)}
          ${privateBadge(activity)}
        </div>
        <h3>${esc(activity.title || typeLabel(activity.activity_type))}</h3>
        <div class="rn-activity-stats">
          <span><b>${esc(formatDistance(activity.distance_m, activity.unit))}</b> ${esc(activity.unit || "km")}</span>
          <span><b>${esc(formatDuration(activity.duration_s))}</b></span>
          <span><b>${esc(formatPace(activity.avg_pace_s_per_km))}</b>/km</span>
        </div>
      </div>
      <span class="rn-activity-arrow" aria-hidden="true">›</span>
    </a>`;
  }

  function routeCard(route, options = {}) {
    if (!route) return "";
    return `<article class="rn-route-card ${options.compact ? "is-compact" : ""}">
      <div class="rn-route-thumb">${routeThumb(route.path_geojson, "Rute belum digambar")}
        <span class="rn-route-vis">${route.visibility === "private" ? "Privat" : "Publik"}</span>
      </div>
      <div class="rn-route-body">
        <div class="rn-route-meta"><span>${esc(route.owner_name || "")}</span><span>${route.waypoints_count || 0} titik</span></div>
        <h3>${esc(route.name)}</h3>
        <p>${esc(route.description || "Rute komunitas Jetro.")}</p>
        <div class="rn-route-foot">
          <b>${esc(formatDistanceLabel(route.distance_m, "km"))}</b>
          <span>${esc(formatElevation(route.elevation_gain_m || 0))} elevasi</span>
          <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="route-detail" data-id="${esc(route.id)}">Lihat</button>
        </div>
      </div>
    </article>`;
  }

  function eventCard(event) {
    const date = new Date(event.starts_at);
    const day = Number.isNaN(date.getTime()) ? "—" : String(date.getDate()).padStart(2, "0");
    const month = Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString("id-ID", { month: "short" }).toUpperCase();
    const joined = event.joined;
    const full = event.capacity > 0 && event.going >= event.capacity && event.my_status !== "going";
    const statusLabel = event.my_status === "going" ? "Hadir" : event.my_status === "interested" ? "Tertarik" : "";
    return `<article class="rn-event-card">
      <div class="rn-event-date"><b>${esc(day)}</b><span>${esc(month)}</span></div>
      <div class="rn-event-body">
        <div class="rn-event-top">
          <span class="rn-badge">${esc(event.event_type === "race" ? "Race" : event.event_type === "training" ? "Training" : event.event_type === "meetup" ? "Meetup" : "Group run")}</span>
          <span class="rn-muted">${esc(formatClock(event.starts_at))} · ${esc(formatDate(event.starts_at))}</span>
        </div>
        <h3>${esc(event.title)}</h3>
        <p>${esc(event.description || "Kumpul dan bergerak bersama.")}</p>
        <div class="rn-event-meta">
          <span>⌖ ${esc(event.meet_label || "Titik temu belum diisi")}</span>
          <span>◉ ${event.participants || 0}${event.capacity ? ` / ${event.capacity}` : ""} peserta</span>
          <span>▲ ${esc(formatDistanceLabel(event.distance_m || 0, "km"))}</span>
        </div>
        <div class="rn-event-actions">
          ${joined
            ? `<span class="rn-joined">✓ ${esc(statusLabel || "Terdaftar")}</span>
               <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="event-leave" data-id="${esc(event.id)}">Batalkan</button>`
            : `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-join" data-id="${esc(event.id)}" ${full ? "disabled" : ""}>${full ? "Kuota penuh" : "Ikut"}</button>
               <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="event-interested" data-id="${esc(event.id)}" ${full ? "disabled" : ""}>Tertarik</button>`}
          <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="event-detail" data-id="${esc(event.id)}">Detail</button>
        </div>
      </div>
    </article>`;
  }

  function challengeCard(challenge) {
    const target = Math.max(0.01, Number(challenge.target) || 1);
    const progress = Math.max(0, Number(challenge.my_progress) || 0);
    const pct = Math.min(100, (progress / target) * 100);
    return `<article class="rn-challenge-card">
      <div class="rn-challenge-top">
        <span class="rn-badge rn-badge-metric">${esc(metricLabel(challenge.metric))}</span>
        ${challenge.visibility === "private" ? `<span class="rn-badge rn-badge-private">Privat</span>` : ""}
        <span class="rn-muted">${challenge.days_left != null ? `${challenge.days_left} hari lagi` : ""}</span>
      </div>
      <h3>${esc(challenge.title)}</h3>
      <p>${esc(challenge.description || "Tantangan komunitas Jetro.")}</p>
      <div class="rn-progress-top">
        <b>${esc(formatMetricValue(challenge.metric, progress))}</b>
        <span>dari ${esc(formatMetricValue(challenge.metric, target))}</span>
      </div>
      <div class="rn-progress"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="rn-challenge-foot">
        <span>◉ ${challenge.participants || 0} peserta</span>
        <span>${esc(formatDate(challenge.starts_on))} – ${esc(formatDate(challenge.ends_on))}</span>
        <button type="button" class="rn-btn ${challenge.joined ? "rn-btn-ghost" : "rn-btn-primary"} rn-btn-sm"
          data-action="${challenge.joined ? "challenge-leave" : "challenge-join"}" data-id="${esc(challenge.id)}">
          ${challenge.joined ? "Keluar" : "Ikut"}
        </button>
      </div>
    </article>`;
  }

  function postCard(post, options = {}) {
    const activity = post.activity;
    const route = post.route;
    const comments = Array.isArray(post.comments_preview) ? post.comments_preview : [];
    return `<article class="rn-post" data-post-id="${esc(post.id)}">
      <header class="rn-post-head">
        ${avatar(post.name)}
        <div class="rn-post-who">
          <b>${esc(post.name)}</b>
          <span>${esc(relativeTime(post.created_at))} ${post.kind === "activity" ? "· aktivitas" : post.kind === "route" ? "· rute" : ""}</span>
        </div>
        ${post.visibility === "private" ? `<span class="rn-badge rn-badge-private">Privat</span>` : ""}
        ${post.can_delete ? `<button type="button" class="rn-icon-btn rn-icon-btn-sm" data-action="post-delete" data-id="${esc(post.id)}" aria-label="Hapus post">⌫</button>` : ""}
      </header>
      ${post.title ? `<h3 class="rn-post-title">${esc(post.title)}</h3>` : ""}
      ${post.body ? `<p class="rn-post-body">${esc(post.body)}</p>` : ""}
      ${activity ? `<a class="rn-post-activity" href="#/activity/${encodeURIComponent(activity.id)}">
        <div class="rn-post-activity-thumb">${routeThumb(activity.route_geojson, "Rute tidak tersedia")}</div>
        <div>
          <div class="rn-post-activity-meta"><span>${esc(activity.name)}</span><span>${esc(formatDateTime(activity.started_at))}</span></div>
          <h4>${esc(activity.title)}</h4>
          <div class="rn-activity-stats">
            <span><b>${esc(formatDistance(activity.distance_m))}</b> km</span>
            <span><b>${esc(formatDuration(activity.duration_s))}</b></span>
            <span><b>${esc(formatPace(activity.avg_pace_s_per_km))}</b>/km</span>
          </div>
        </div>
      </a>` : ""}
      ${route ? `<div class="rn-post-route">
        <div class="rn-post-route-thumb">${routeThumb(route.path_geojson, "Rute")}</div>
        <div><div class="rn-post-activity-meta"><span>Rute</span><span>${esc(route.owner_name || "")}</span></div>
        <h4>${esc(route.name)}</h4><span class="rn-muted">${esc(formatDistanceLabel(route.distance_m, "km"))}</span></div>
      </div>` : ""}
      <div class="rn-post-actions">
        <button type="button" class="rn-post-action ${post.liked ? "is-liked" : ""}" data-action="like" data-id="${esc(post.id)}" aria-pressed="${post.liked ? "true" : "false"}">
          <span aria-hidden="true">${post.liked ? "♥" : "♡"}</span> <b data-like-count>${post.likes || 0}</b>
        </button>
        <button type="button" class="rn-post-action" data-action="focus-comment" data-id="${esc(post.id)}">
          <span aria-hidden="true">◯</span> <b>${post.comments || 0}</b>
        </button>
      </div>
      <div class="rn-post-comments">
        <div class="rn-comment-list">
          ${comments.slice().reverse().map((c) => `<div class="rn-comment"><b>${esc(c.name)}</b><span>${esc(c.body)}</span><time>${esc(relativeTime(c.created_at))}</time></div>`).join("")}
        </div>
        <form class="rn-comment-form" data-comment-form="${esc(post.id)}">
          <input type="text" name="body" maxlength="800" placeholder="Tulis komentar…" autocomplete="off" aria-label="Komentar">
          <button type="submit" class="rn-btn rn-btn-soft rn-btn-sm">Kirim</button>
        </form>
      </div>
    </article>`;
  }

  function weekChart(weekly) {
    const rows = Array.isArray(weekly) ? weekly : [];
    const max = Math.max(1, ...rows.map((r) => Number(r.distance_m) || 0));
    return `<div class="rn-week-chart" role="img" aria-label="Jarak lari tujuh hari terakhir">
      ${rows.map((row) => {
        const value = Number(row.distance_m) || 0;
        const height = Math.max(4, Math.round((value / max) * 100));
        const date = new Date(`${row.date}T12:00:00`);
        const day = Number.isNaN(date.getTime()) ? row.date : date.toLocaleDateString("id-ID", { weekday: "short" });
        return `<div class="rn-week-col" title="${esc(`${day} · ${formatDistance(value)} km`)}">
          <span class="rn-week-value">${value >= 1000 ? formatDistance(value) : value > 0 ? formatDistance(value) : ""}</span>
          <i style="height:${height}%"></i>
          <b>${esc(day.slice(0, 3))}</b>
        </div>`;
      }).join("")}
    </div>`;
  }

  function leaderboardRows(rows, me, metric) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return emptyState("✦", "Papan peringkat kosong", "Belum ada aktivitas publik pada periode ini.");
    return `<ol class="rn-leader-list">
      ${list.map((row) => {
        const isMe = me && me.rank === row.rank;
        return `<li class="rn-leader-row ${isMe ? "is-me" : ""}">
          <span class="rn-leader-rank">${row.rank}</span>
          ${avatar(row.name, "rn-avatar-sm")}
          <b>${esc(row.name)}${isMe ? " (kamu)" : ""}</b>
          <span>${esc(formatMetricValue(metric, row.value))}</span>
        </li>`;
      }).join("")}
    </ol>`;
  }

  function providerNotice(state) {
    const selection = state.selection || {};
    const providerId = state.tracking && state.tracking.provider ? state.tracking.provider : selection.providerId;
    if (selection.mode === "native-missing" || selection.mode === "native-unavailable") {
      return `<div class="rn-alert rn-alert-warn">
        <b>Bridge GPS native belum siap.</b>
        <p>${esc(selection.message || "Halaman berjalan di WebView tanpa bridge native.")} Browser GPS hanya merekam selama halaman tetap aktif; layar mati atau pindah aplikasi dapat menghentikan rekaman.</p>
        <p class="rn-small">Minta developer native memasang kontrak <code>window.JetroNativeTracking</code> sesuai dokumentasi.</p>
      </div>`;
    }
    if (providerId === "native") {
      return `<div class="rn-alert rn-alert-ok">
        <b>Native GPS aktif.</b>
        <p>Rekaman dimiliki service native. Layar mati dan WebView reload dapat disambungkan kembali jika capability bridge tersedia.</p>
      </div>`;
    }
    if (providerId === "mock") {
      return `<div class="rn-alert rn-alert-mock">
        <b>Mode mock — data simulasi.</b>
        <p>Hanya tersedia di build lokal. Data mock tidak dapat disimpan ke database production.</p>
      </div>`;
    }
    return `<div class="rn-alert rn-alert-info">
      <b>Browser GPS: jangan kunci layar.</b>
      <p>Rekaman web bisa terhenti saat layar dikunci, tab di-minimize, atau aplikasi lain dibuka. Untuk background tracking yang andal, gunakan build native dengan bridge GPS.</p>
    </div>`;
  }

  function pendingBanner(state) {
    const pending = state.pendingCount || 0;
    if (!pending) return "";
    return `<div class="rn-alert rn-alert-warn rn-pending-banner">
      <b>${pending} aktivitas menunggu sinkron.</b>
      <p>Tersimpan aman di perangkat ini. Jetro Runner akan mencoba mengunggah saat koneksi tersedia.</p>
      <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="sync-now">Coba sinkron sekarang</button>
    </div>`;
  }

  function offlineBanner(state) {
    if (!state.offline) return "";
    return `<div class="rn-alert rn-alert-warn">
      <b>Kamu sedang offline.</b>
      <p>GPS browser tetap bisa merekam. Aktivitas akan masuk antrean lokal dan disinkronkan saat online.</p>
    </div>`;
  }

  function dashboard(state) {
    const home = state.home;
    if (!home) return state.loading ? loadingState() : emptyState("◫", "Dashboard belum tersedia", "Muat ulang halaman atau periksa koneksi.");
    const profile = home.profile || {};
    const stats = home.stats || {};
    const weekly = home.weekly || [];
    const recent = home.recent || [];
    const events = state.events || [];
    const challenges = state.challenges || [];
    const leaderboard = state.leaderboard || {};
    const feedRows = (state.feedPreview && state.feedPreview.length ? state.feedPreview : (state.feed && state.feed.rows)) || [];
    const goal = Number(profile.weekly_goal_km) || 20;
    const weekKm = (Number(stats.week_distance_m) || 0) / 1000;
    const goalPct = Math.min(100, Math.round((weekKm / goal) * 100));
    const firstName = String(profile.display_name || state.user.name || "Runner").split(" ")[0];
    const nextEvent = events[0];
    const activeChallenge = challenges[0];

    return `${offlineBanner(state)}${pendingBanner(state)}
      <section class="rn-hero">
        <div class="rn-hero-copy">
          <div class="rn-hero-kicker">${esc(new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long" }))}</div>
          <h1>Halo, ${esc(firstName)}.<br><em>Siap bergerak?</em></h1>
          <p>Rekam lari, temukan rute, dan bergerak bersama komunitas Jetro. Browser GPS siap sekarang; native GPS menyusul lewat bridge.</p>
          <div class="rn-hero-actions">
            <button type="button" class="rn-btn rn-btn-primary rn-btn-lg" data-action="open-start">
              <span class="rn-play" aria-hidden="true">▶</span> Mulai lari
            </button>
            <button type="button" class="rn-btn rn-btn-ghost-light rn-btn-lg" data-action="quick-route">Jelajahi rute</button>
          </div>
          <div class="rn-hero-meta">
            <span><b>${esc(formatDistance(stats.week_distance_m || 0))} km</b> minggu ini</span>
            <span><b>${stats.week_activities || 0}</b> sesi</span>
            <span><b>${stats.streak_days || 0}</b> hari beruntun</span>
          </div>
        </div>
        <div class="rn-hero-side">
          <div class="rn-goal-ring" style="--pct:${goalPct}">
            <div><b>${goalPct}%</b><span>target minggu</span></div>
          </div>
          <div class="rn-hero-goal">
            <span>${esc(formatDistance(stats.week_distance_m || 0))} / ${ESC_GOAL(goal)} km</span>
            <small>${goalPct >= 100 ? "Target tercapai. Keren." : `${formatDistance(Math.max(0, goal * 1000 - (stats.week_distance_m || 0)))} km lagi`}</small>
          </div>
          <div class="rn-hero-provider">
            <span class="rn-dot"></span>
            <span>${esc(state.providerLabel || "Mendeteksi GPS…")}</span>
          </div>
        </div>
      </section>

      <section class="rn-stats-grid">
        ${statCard("Jarak minggu ini", `${esc(formatDistance(stats.week_distance_m || 0))} <small>km</small>`, `${stats.week_activities || 0} aktivitas`, "↗", "is-yellow")}
        ${statCard("Durasi", esc(formatDuration(stats.week_duration_s || 0)), "waktu aktif minggu ini", "◷")}
        ${statCard("Pace terbaik", `${esc(formatPace(stats.best_pace_s_per_km))} <small>/km</small>`, "dari aktivitas ≥ 1 km", "⚡", "is-teal")}
        ${statCard("Streak", `${stats.streak_days || 0} <small>hari</small>`, "hari beruntun", "✦", "is-navy")}
      </section>

      <div class="rn-dash-grid">
        <section class="rn-card rn-week-card">
          ${sectionHead("7 hari terakhir", "Ritme mingguan", "Jarak lari per hari.", `<button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-route-link="activities">Riwayat</button>`)}
          ${weekChart(weekly)}
          <div class="rn-week-summary">
            <span><b>${esc(formatDistance(stats.week_distance_m || 0))} km</b> total</span>
            <span><b>${esc(formatDuration(stats.week_duration_s || 0))}</b> durasi</span>
            <span><b>${stats.week_activities || 0}</b> sesi</span>
          </div>
        </section>

        <section class="rn-card rn-next-card">
          ${sectionHead("Berikutnya", nextEvent ? "Event terdekat" : "Belum ada event", nextEvent ? "Kumpul, lari, selesai bersama." : "Buat event dan ajak komunitas.", "")}
          ${nextEvent ? `<div class="rn-next-event">
            <div class="rn-next-date"><b>${esc(new Date(nextEvent.starts_at).getDate())}</b><span>${esc(new Date(nextEvent.starts_at).toLocaleDateString("id-ID", { month: "short" }))}</span></div>
            <div><h3>${esc(nextEvent.title)}</h3><p>${esc(nextEvent.meet_label || "Titik temu menyusul")} · ${esc(formatClock(nextEvent.starts_at))}</p>
            <div class="rn-next-meta"><span>◉ ${nextEvent.participants || 0} peserta</span><span>▲ ${esc(formatDistanceLabel(nextEvent.distance_m || 0, "km"))}</span></div></div>
          </div>
          <div class="rn-next-actions">
            <button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-join" data-id="${esc(nextEvent.id)}" ${nextEvent.joined ? "disabled" : ""}>${nextEvent.joined ? "Sudah terdaftar" : "Ikut event"}</button>
            <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="event-detail" data-id="${esc(nextEvent.id)}">Detail</button>
          </div>` : `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-create">Buat event</button>`}
        </section>
      </div>

      <div class="rn-dash-grid rn-dash-grid-2">
        <section class="rn-card">
          ${sectionHead("Aktivitas", "Terakhir", "", `<button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-route-link="activities">Semua</button>`)}
          <div class="rn-activity-list">
            ${recent.length ? recent.map((a) => activityCard(a, { compact: true })).join("") : emptyState("▤", "Belum ada aktivitas", "Mulai lari pertamamu dan data akan muncul di sini.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="open-start">Mulai lari</button>`)}
          </div>
        </section>
        <div class="rn-stack">
          <section class="rn-card rn-challenge-mini">
            ${sectionHead("Tantangan", activeChallenge ? activeChallenge.title : "Tantangan komunitas", activeChallenge ? activeChallenge.description : "Tantang dirimu dan lihat papan peringkat.", `<button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-route-link="challenges">Semua</button>`)}
            ${activeChallenge ? challengeCard(activeChallenge) : `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="challenge-create">Buat tantangan</button>`}
          </section>
          <section class="rn-card">
            ${sectionHead("Papan peringkat", "Minggu ini", "", "")}
            ${leaderboardRows(leaderboard.rows || [], leaderboard.me, leaderboard.metric || "distance")}
            <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm rn-full" data-route-link="challenges">Lihat semua peringkat</button>
          </section>
        </div>
      </div>

      <section class="rn-card rn-feed-preview">
        ${sectionHead("Komunitas", "Dari teman Jetro", "Aktivitas, rute, dan cerita terbaru.", `<button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-route-link="feed">Buka feed</button>`)}
        ${feedRows.length ? feedRows.slice(0, 3).map((p) => postCard(p)).join("") : emptyState("◈", "Feed masih tenang", "Bagikan aktivitas pertamamu ke komunitas.")}
      </section>
    `;
  }

  function ESC_GOAL(value) {
    return esc(String(Number(value) || 0).replace(/\.0$/, ""));
  }

  function recordLocationText(state) {
    const status = state.recordLocationStatus || "idle";
    const accuracy = state.recordLocation && state.recordLocation.accuracyM;
    if (status === "ready") {
      return `Lokasi awal siap${accuracy != null ? ` · ±${Math.round(accuracy)} m` : ""}`;
    }
    if (status === "acquiring") return "Mencari lokasi GPS…";
    if (status === "denied") return "Izin lokasi ditolak. Aktifkan izin situs, lalu coba lagi.";
    if (status === "unavailable") return "GPS browser tidak tersedia di perangkat ini.";
    if (status === "timeout" || status === "error") {
      return state.recordLocationError || "GPS belum menemukan lokasi. Coba lagi.";
    }
    if (status === "not-needed") {
      const provider = state.selectedProvider || (state.selection && state.selection.providerId) || "";
      if (provider === "native") return "Native GPS akan mengunci posisi saat sesi dimulai.";
      if (provider === "mock") return "Mock tidak memakai lokasi asli.";
    }
    return "Menyiapkan lokasi awal…";
  }

  function recordSetup(state) {
    const probes = state.providerProbes || {};
    const selected = state.selectedProvider || (state.selection && state.selection.providerId) || "browser";
    const prefs = state.prefs || {};
    const nativeProbe = probes.native;
    const mockAvailable = state.env !== "production";
    const nativeAvailable = nativeProbe && nativeProbe.available;
    const browserAvailable = probes.browser && probes.browser.available;
    const locationStatus = state.recordLocationStatus || "idle";
    const locationTone = ["denied", "unavailable", "timeout", "error"].includes(locationStatus)
      ? "error"
      : locationStatus === "ready"
        ? "ready"
        : "busy";
    const locationText = recordLocationText(state);
    const needsLocation = selected === "browser";
    const canStart = !needsLocation || locationStatus === "ready";
    const showLocationRetry = ["denied", "unavailable", "timeout", "error"].includes(locationStatus);
    return `${offlineBanner(state)}${pendingBanner(state)}
      <section class="rn-record-setup">
        <div class="rn-record-intro">
          ${eyebrow("Mulai sesi")}
          <h1>Rekam lari berikutnya.</h1>
          <p>Pilih provider GPS, jenis aktivitas, dan mulai. Sesi hanya bisa berjalan satu per satu.</p>
          ${providerNotice(state)}
        </div>
        <div class="rn-record-grid">
          <form class="rn-card rn-start-form" id="rnStartForm">
            <div class="rn-field">
              <label>Jenis aktivitas</label>
              <div class="rn-segments" role="group" aria-label="Jenis aktivitas">
                <button type="button" class="${selectedType(state, "run")}" data-record-type="run">Lari</button>
                <button type="button" class="${selectedType(state, "walk")}" data-record-type="walk">Jalan</button>
                <button type="button" class="${selectedType(state, "ride")}" data-record-type="ride">Sepeda</button>
              </div>
            </div>
            <div class="rn-field">
              <label for="rnRunTitle">Judul sesi</label>
              <input id="rnRunTitle" name="title" maxlength="120" placeholder="${esc(defaultTitle(state))}" value="">
            </div>
            <div class="rn-field">
              <label>Provider GPS</label>
              <div class="rn-provider-picker">
                <label class="rn-provider-option ${selected === "browser" ? "is-selected" : ""}">
                  <input type="radio" name="provider" value="browser" ${selected === "browser" ? "checked" : ""} ${browserAvailable ? "" : "disabled"}>
                  <span class="rn-provider-icon">◎</span>
                  <span><b>Browser GPS</b><small>${browserAvailable ? "Realtime, foreground" : (probes.browser && probes.browser.reason) || "Tidak tersedia"}</small></span>
                  <em>Web</em>
                </label>
                <label class="rn-provider-option ${selected === "native" ? "is-selected" : ""} ${nativeAvailable ? "" : "is-unavailable"}">
                  <input type="radio" name="provider" value="native" ${selected === "native" ? "checked" : ""} ${nativeAvailable ? "" : "disabled"}>
                  <span class="rn-provider-icon">◈</span>
                  <span><b>Native GPS</b><small>${nativeAvailable ? "Background + recovery" : (nativeProbe && nativeProbe.reason) || "Bridge native belum tersedia"}</small></span>
                  <em>App</em>
                </label>
                ${mockAvailable ? `<label class="rn-provider-option ${selected === "mock" ? "is-selected" : ""}">
                  <input type="radio" name="provider" value="mock" ${selected === "mock" ? "checked" : ""}>
                  <span class="rn-provider-icon">◇</span>
                  <span><b>Mock GPS</b><small>Simulasi lokal, jelas bukan data nyata</small></span>
                  <em>Dev</em>
                </label>` : ""}
              </div>
            </div>
            <div class="rn-field-row">
              <div class="rn-field">
                <label for="rnRunVisibility">Visibilitas</label>
                <select id="rnRunVisibility" name="visibility">
                  <option value="public">Publik ke anggota Jetro</option>
                  <option value="private">Privat</option>
                </select>
              </div>
              <div class="rn-field">
                <label for="rnRunTypeNote">Estimasi</label>
                <div class="rn-note-box">Aktif sejak titik GPS pertama. Kamu bisa jeda kapan saja.</div>
              </div>
            </div>
            <div id="rnMockControls" class="rn-mock-box" ${selected === "mock" ? "" : "hidden"}>
              <b>Pengaturan mock (lokal)</b>
              <div class="rn-field-row">
                <div class="rn-field">
                  <label for="rnMockScenario">Rute simulasi</label>
                  <select id="rnMockScenario" name="mockScenario">
                    <option value="monas">Monas Loop</option>
                    <option value="gbk">GBK Loop</option>
                    <option value="sudirman">Sudirman Sprint</option>
                  </select>
                </div>
                <div class="rn-field">
                  <label for="rnMockSpeed">Kecepatan waktu</label>
                  <select id="rnMockSpeed" name="mockTimeScale">
                    <option value="1">1× (real-time)</option>
                    <option value="2">2×</option>
                    <option value="4">4×</option>
                    <option value="8">8× (demo cepat)</option>
                  </select>
                </div>
              </div>
              <p>Mock menghasilkan titik sintetis dan bisa mensimulasikan sinyal hilang/error. Tidak pernah dipakai di production.</p>
            </div>
            <div class="rn-start-loc is-${locationTone}" id="rnStartLoc">
              <span class="rn-start-loc-dot" aria-hidden="true"></span>
              <span id="rnStartLocLine" aria-live="polite">${esc(locationText)}</span>
              <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" id="rnStartLocRetry" data-action="record-locate" ${showLocationRetry ? "" : "hidden"}>Perbarui</button>
            </div>
            <button type="submit" id="rnStartBtn" class="rn-btn rn-btn-primary rn-btn-lg rn-full" ${!canStart || !(browserAvailable || nativeAvailable || mockAvailable) ? "disabled" : ""} aria-busy="${needsLocation && locationStatus === "acquiring" ? "true" : "false"}">
              <span class="rn-play" aria-hidden="true">▶</span> Mulai sekarang
            </button>
            <p class="rn-small rn-muted">${needsLocation ? "Titik awal GPS dicek dulu supaya peta langsung mengarah ke posisimu. Izinkan lokasi “saat digunakan”." : "Provider ini menentukan titik awal saat sesi dimulai. Browser biasa tidak mendukung background tracking yang andal."}</p>
          </form>
          <aside class="rn-record-side">
            <div class="rn-card rn-start-map-card">
              <div class="rn-start-map-head">${eyebrow("Lokasi awal")}<h3>Posisi kamu</h3></div>
              <div class="rn-start-map" id="rnStartMap"></div>
              <p class="rn-small rn-muted rn-start-map-detail" id="rnStartLocDetail">${esc(locationText)}</p>
            </div>
            <div class="rn-card rn-gps-readiness">
              ${sectionHead("Sebelum mulai", "Status GPS", "", "")}
              <div class="rn-readiness-row"><span>Provider terdeteksi</span><b>${esc(state.providerLabel || "—")}</b></div>
              <div class="rn-readiness-row"><span>Bridge native</span><b>${nativeAvailable ? "Valid" : "Tidak tersedia"}</b></div>
              <div class="rn-readiness-row"><span>Geolocation browser</span><b>${browserAvailable ? "Siap" : "Tidak tersedia"}</b></div>
              <div class="rn-readiness-row"><span>Lingkungan</span><b>${state.env === "local" ? "LOCAL (terisolasi)" : "PRODUCTION"}</b></div>
              <div class="rn-readiness-row"><span>Penyimpanan lokal</span><b>${state.storageAvailable ? "Aktif" : "Terbatas"}</b></div>
            </div>
            <div class="rn-card rn-tips-card">
              <h3>Supaya rekaman tidak putus</h3>
              <ul>
                <li>Jangan kunci layar saat memakai browser GPS.</li>
                <li>Izinkan lokasi “saat digunakan”.</li>
                <li>Bawa ponsel di tangan atau armband.</li>
                <li>Untuk layar mati, gunakan build native.</li>
              </ul>
            </div>
          </aside>
        </div>
      </section>`;
  }

  function selectedType(state, type) {
    return (state.recordType || "run") === type ? "is-active" : "";
  }

  function defaultTitle(state) {
    return Core.sessionTitle(state.recordType || "run");
  }

  function recordLive(state) {
    const t = state.tracking || {};
    const points = t.points || [];
    const status = t.status || "recording";
    const isPaused = status === "paused";
    const gps = t.gpsState || "acquiring";
    const gpsLabel = {
      acquiring: "Mencari sinyal",
      active: "GPS aktif",
      weak: "Akurasi lemah",
      lost: "Sinyal hilang",
      denied: "Izin ditolak",
      unavailable: "GPS tidak tersedia",
    }[gps] || gps;
    const activeMs = Number(t.activeMs) || 0;
    const distance = Number(t.distanceM) || 0;
    const pace = distance >= 50 ? Core.paceFromMs(activeMs, distance) : null;
    const currentPace = t.currentPaceSPerKm != null ? t.currentPaceSPerKm : Core.currentPace(points);
    const calories = Core.caloriesFor(t.activityType || "run", activeMs);
    const source = t.provider || "browser";
    return `<section class="rn-live ${isPaused ? "is-paused" : ""}">
      <div class="rn-live-head">
        <div>
          ${eyebrow("Sesi aktif")}
          <h1>${esc(t.title || "Sesi lari")}</h1>
          <div class="rn-live-tags">
            ${sourceBadge(source)}
            <span class="rn-badge rn-badge-gps ${gps}"><i></i>${esc(gpsLabel)}${t.accuracyM != null ? ` · ±${Math.round(t.accuracyM)} m` : ""}</span>
            ${isPaused ? `<span class="rn-badge rn-badge-warn">Dijeda</span>` : ""}
            ${t.error ? `<span class="rn-badge rn-badge-danger">${esc(t.error)}</span>` : ""}
          </div>
        </div>
        <div class="rn-live-actions">
          <button type="button" class="rn-btn rn-btn-soft" data-action="record-pause" ${isPaused ? "hidden" : ""}>⏸ Jeda</button>
          <button type="button" class="rn-btn rn-btn-primary" data-action="record-resume" ${isPaused ? "" : "hidden"}>▶ Lanjutkan</button>
          <button type="button" class="rn-btn rn-btn-danger-soft" data-action="record-finish">Selesai</button>
          <button type="button" class="rn-icon-btn" data-action="record-cancel" aria-label="Batalkan sesi">×</button>
        </div>
      </div>
      ${providerNotice(state)}
      <div class="rn-live-map" id="rnRecordMap"></div>
      <div class="rn-live-stats">
        <article class="rn-live-main-stat"><span>Jarak</span><strong id="rnLiveDistance">${esc(formatDistance(distance))}</strong><b>km</b></article>
        <article><span>Durasi aktif</span><strong id="rnLiveDuration">${esc(formatDuration(activeMs / 1000))}</strong><b>waktu</b></article>
        <article><span>Pace rata-rata</span><strong id="rnLivePace">${esc(formatPace(pace))}</strong><b>/km</b></article>
        <article><span>Pace saat ini</span><strong id="rnLiveCurrentPace">${esc(formatPace(currentPace))}</strong><b>/km</b></article>
        <article><span>Kalori</span><strong id="rnLiveCalories">${calories}</strong><b>kkal</b></article>
        <article><span>Elevasi</span><strong id="rnLiveElevation">${Math.round(t.elevationGainM || 0)}</strong><b>m</b></article>
      </div>
      <div class="rn-live-footer">
        <div class="rn-live-meta">
          <span id="rnLiveStatus">${esc(isPaused ? "Sesi dijeda. Tekan lanjutkan untuk meneruskan GPS." : "Merekam…")}</span>
          <span id="rnLivePoints">${points.length} titik GPS</span>
          <span id="rnLiveStarted">Mulai ${esc(formatClock(t.startedAt))}</span>
        </div>
        ${source === "mock" ? `<div class="rn-mock-live">
          <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="mock-loss">Simulasi sinyal hilang</button>
          <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="mock-error">Simulasi error</button>
          <span class="rn-badge rn-badge-mock">MOCK ${t.mockTimeScale ? `· ${t.mockTimeScale}×` : ""}</span>
        </div>` : ""}
      </div>
      <p class="rn-live-disclaimer">Layar mati atau pindah aplikasi dapat menghentikan browser GPS. Data titik yang sudah diterima tetap tersimpan di perangkat ini.</p>
    </section>`;
  }

  function record(state) {
    const t = state.tracking;
    if (t && ["recording", "paused", "preparing", "finishing"].includes(t.status)) {
      return recordLive(state);
    }
    return recordSetup(state);
  }

  function activities(state) {
    const rows = state.activities || [];
    const filter = state.activityFilter || "all";
    return `${offlineBanner(state)}${pendingBanner(state)}
      ${sectionHead("Riwayat", "Aktivitas kamu", "Semua lari, jalan, dan sepeda yang tersimpan.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="open-start">+ Mulai lari</button>`)}
      <div class="rn-filter-row" role="group" aria-label="Filter aktivitas">
        ${["all", "run", "walk", "ride"].map((type) => `<button type="button" class="rn-filter ${filter === type ? "is-active" : ""}" data-activity-filter="${type}">${type === "all" ? "Semua" : activityTypeLabel(type)}</button>`).join("")}
      </div>
      <div class="rn-activity-list rn-activity-list-page">
        ${rows.length ? rows.map((a) => activityCard(a)).join("") : emptyState("▤", filter === "all" ? "Belum ada aktivitas" : "Belum ada aktivitas jenis ini", "Sesi yang selesai akan muncul di sini. Aktivitas offline tetap tersimpan dan disinkronkan nanti.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="open-start">Mulai lari</button>`)}
      </div>
      ${state.activitiesNext ? `<div class="rn-load-more"><button type="button" class="rn-btn rn-btn-soft" data-action="load-activities">Muat lagi</button></div>` : ""}`;
  }

  function activityDetail(state) {
    const data = state.activityDetail;
    if (!data) return state.loading ? loadingState("Memuat aktivitas…") : emptyState("▤", "Aktivitas tidak ditemukan", "Mungkin sudah dihapus atau bukan milik akun ini.", `<a class="rn-btn rn-btn-primary rn-btn-sm" href="#/activities">Kembali</a>`);
    const a = data.activity;
    const isOwner = data.is_owner;
    const points = data.points || [];
    const splits = Array.isArray(a.splits) ? a.splits : [];
    const maxPace = Math.max(1, ...splits.map((s) => Number(s.pace_s_per_km) || 0));
    return `${state.pendingActivity ? `<div class="rn-alert rn-alert-warn"><b>Aktivitas lokal, belum tersinkron.</b><p>Data tersimpan di perangkat. Setelah online, buka halaman ini lagi atau tekan sinkron.</p><button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="sync-now">Sinkron sekarang</button></div>` : ""}
      <div class="rn-detail-top">
        <a class="rn-back" href="#/activities">← Aktivitas</a>
        <div class="rn-detail-actions">
          ${isOwner ? `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="share-card" data-id="${esc(a.id)}">Kartu &amp; link</button>` : ""}
          ${isOwner ? `<button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="share-activity" data-id="${esc(a.id)}" ${a.post_id ? "disabled" : ""}>${a.post_id ? "Sudah di feed" : "Bagikan ke feed"}</button>` : ""}
          ${isOwner ? `<button type="button" class="rn-btn rn-btn-danger-soft rn-btn-sm" data-action="delete-activity" data-id="${esc(a.id)}">Hapus</button>` : ""}
        </div>
      </div>
      <section class="rn-detail-head">
        <div>
          <div class="rn-detail-meta">${esc(formatDateTime(a.started_at))} · ${esc(a.name || state.user.name || "Runner")} ${privateBadge(a)}</div>
          <h1>${esc(a.title)}</h1>
          <div class="rn-detail-tags">${sourceBadge(a.source)}<span class="rn-badge">${esc(activityTypeLabel(a.activity_type))}</span>${a.post_id ? `<a class="rn-badge rn-badge-link" href="#/feed">Dibagikan ke feed</a>` : ""}</div>
        </div>
        <div class="rn-detail-big">
          <b>${esc(formatDistance(a.distance_m))}</b><span>km</span>
        </div>
      </section>
      ${a.caption ? `<p class="rn-detail-caption">${esc(a.caption)}</p>` : ""}
      <div class="rn-detail-map" id="rnActivityMap"></div>
      <section class="rn-stats-grid rn-stats-grid-detail">
        ${statCard("Durasi aktif", esc(formatDuration(a.duration_s)), `elapsed ${esc(formatDuration(a.elapsed_s))}`, "◷")}
        ${statCard("Pace rata-rata", `${esc(formatPace(a.avg_pace_s_per_km))} <small>/km</small>`, "dari jarak & waktu aktif", "⚡", "is-teal")}
        ${statCard("Pace terbaik", `${esc(formatPace(a.best_pace_s_per_km))} <small>/km</small>`, "split tercepat", "✦", "is-yellow")}
        ${statCard("Kalori", `${a.calories || 0} <small>kkal</small>`, "estimasi MET", "◉", "is-navy")}
      </section>
      <div class="rn-detail-grid">
        <section class="rn-card">
          ${sectionHead("Split", "Per kilometer", "Pace tiap km dihitung dari waktu aktif.")}
          ${splits.length ? `<div class="rn-splits">
            ${splits.map((s) => {
              const pace = Number(s.pace_s_per_km) || 0;
              const width = Math.max(8, Math.round((pace / maxPace) * 100));
              return `<div class="rn-split-row ${s.partial ? "is-partial" : ""}">
                <span class="rn-split-km">${s.partial ? "akhir" : `km ${s.km}`}</span>
                <div class="rn-split-bar"><i style="width:${width}%"></i></div>
                <b>${esc(formatPace(pace))}</b>
                <span>${esc(formatDuration(s.duration_s))}</span>
              </div>`;
            }).join("")}
          </div>` : emptyState("◷", "Split belum tersedia", "Aktivitas perlu minimal satu kilometer untuk split penuh.")}
        </section>
        <section class="rn-card">
          ${sectionHead("Ringkasan", "Detail sesi")}
          <div class="rn-readiness-row"><span>Jarak</span><b>${esc(formatDistanceLabel(a.distance_m, "km"))}</b></div>
          <div class="rn-readiness-row"><span>Durasi aktif</span><b>${esc(formatDuration(a.duration_s))}</b></div>
          <div class="rn-readiness-row"><span>Elapsed</span><b>${esc(formatDuration(a.elapsed_s))}</b></div>
          <div class="rn-readiness-row"><span>Elevasi</span><b>${esc(formatElevation(a.elevation_gain_m || 0))}</b></div>
          <div class="rn-readiness-row"><span>Titik GPS</span><b>${formatCount(a.gps_point_count || points.length)}</b></div>
          <div class="rn-readiness-row"><span>Sumber</span><b>${esc(sourceLabel(a.source))}</b></div>
          <div class="rn-readiness-row"><span>Visibilitas</span><b>${a.visibility === "private" ? "Privat" : "Anggota Jetro"}</b></div>
        </section>
      </div>`;
  }

  function routes(state) {
    const rows = state.routes || [];
    return `${offlineBanner(state)}
      ${sectionHead("Jelajahi", "Rute komunitas", "Temukan jalur baru atau gambar rute sendiri.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="route-create">+ Buat rute</button>`)}
      <div class="rn-search-row">
        <input type="search" id="rnRouteSearch" placeholder="Cari nama atau deskripsi rute…" value="${esc(state.routeQuery || "")}" aria-label="Cari rute">
        <button type="button" class="rn-btn rn-btn-soft" data-action="route-search">Cari</button>
      </div>
      <div class="rn-routes-grid">
        ${rows.length ? rows.map((r) => routeCard(r)).join("") : emptyState("⌖", "Belum ada rute", "Jadilah yang pertama menggambar rute dan membagikannya ke anggota Jetro.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="route-create">Buat rute</button>`)}
      </div>`;
  }

  function routeBuilder(state) {
    const builder = state.builder || { waypoints: [] };
    const waypoints = builder.waypoints || [];
    const distance = Core.routeDistanceM(waypoints);
    return `<div class="rn-builder">
      <div class="rn-builder-map" id="rnRouteBuilderMap"></div>
      <aside class="rn-builder-panel">
        <div class="rn-builder-head">
          <a class="rn-back" href="#/routes">← Rute</a>
          ${eyebrow("Route builder")}
          <h1>Gambar rute baru.</h1>
          <p>Klik peta untuk menambah waypoint. Minimal dua titik. Rute disimpan sebagai waypoint + GeoJSON.</p>
        </div>
        <div class="rn-builder-stats">
          <div><span>Jarak</span><b id="rnBuilderDistance">${esc(formatDistanceLabel(distance, "km"))}</b></div>
          <div><span>Titik</span><b id="rnBuilderCount">${waypoints.length}</b></div>
        </div>
        <form id="rnRouteForm" class="rn-builder-form">
          <div class="rn-field"><label for="rnRouteName">Nama rute</label><input id="rnRouteName" name="name" maxlength="120" placeholder="Contoh: Monas Loop 5K" value="${esc(builder.name || "")}" required></div>
          <div class="rn-field"><label for="rnRouteDesc">Deskripsi</label><textarea id="rnRouteDesc" name="description" maxlength="800" rows="3" placeholder="Permukaan, titik air, catatan lalu lintas…">${esc(builder.description || "")}</textarea></div>
          <div class="rn-field"><label for="rnRouteVisibility">Visibilitas</label><select id="rnRouteVisibility" name="visibility"><option value="public">Publik ke anggota</option><option value="private">Privat</option></select></div>
          <div class="rn-builder-actions">
            <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="route-undo" ${waypoints.length ? "" : "disabled"}>Undo</button>
            <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="route-clear" ${waypoints.length ? "" : "disabled"}>Hapus semua</button>
            <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="route-locate">Lokasi saya</button>
          </div>
          <button type="submit" class="rn-btn rn-btn-primary rn-full" ${waypoints.length < 2 ? "disabled" : ""}>Simpan rute</button>
        </form>
        <div class="rn-waypoints">
          <div class="rn-waypoints-head"><b>Waypoint</b><span>${waypoints.length}</span></div>
          ${waypoints.length ? `<ol>${waypoints.map((p, i) => `<li><span>${i + 1}</span><b>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</b><button type="button" data-action="route-remove-waypoint" data-index="${i}" aria-label="Hapus waypoint ${i + 1}">×</button></li>`).join("")}</ol>` : `<p class="rn-muted rn-small">Klik peta untuk mulai menggambar.</p>`}
        </div>
      </aside>
    </div>`;
  }

  function feed(state) {
    const rows = (state.feed && state.feed.rows) || [];
    return `${offlineBanner(state)}${pendingBanner(state)}
      ${sectionHead("Komunitas", "Feed Jetro Runner", "Aktivitas, rute, dan cerita dari anggota yang disetujui.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="post-compose">+ Posting</button>`)}
      <div class="rn-feed-layout">
        <div class="rn-feed-main">
          <section class="rn-composer-card">
            <button type="button" class="rn-composer-trigger" data-action="post-compose">
              ${avatar(state.user.name)}<span>Apa yang kamu lakukan hari ini?</span><b>+</b>
            </button>
          </section>
          <div class="rn-posts">
            ${rows.length ? rows.map((p) => postCard(p)).join("") : emptyState("◈", "Feed masih kosong", "Bagikan aktivitas atau tulis cerita pertamamu.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="post-compose">Buat postingan</button>`)}
          </div>
          ${state.feedNext ? `<div class="rn-load-more"><button type="button" class="rn-btn rn-btn-soft" data-action="load-feed">Muat lagi</button></div>` : ""}
        </div>
        <aside class="rn-feed-side">
          <div class="rn-card">
            ${sectionHead("Papan peringkat", "Minggu ini")}
            ${leaderboardRows((state.leaderboard && state.leaderboard.rows) || [], state.leaderboard && state.leaderboard.me, "distance")}
          </div>
          <div class="rn-card rn-feed-tip">
            <h3>Etika feed</h3>
            <p>Rayakan proses, bukan hanya pace. Jangan unggah lokasi rumah atau data pribadi orang lain.</p>
          </div>
        </aside>
      </div>`;
  }

  function events(state) {
    const rows = state.events || [];
    const scope = state.eventScope || "upcoming";
    return `${offlineBanner(state)}
      ${sectionHead("Bergerak bersama", "Event lari", "Group run, training, race, dan meetup anggota Jetro.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-create">+ Buat event</button>`)}
      <div class="rn-filter-row" role="group" aria-label="Filter event">
        ${[["upcoming", "Akan datang"], ["mine", "Event saya"], ["past", "Selesai"]].map(([key, label]) => `<button type="button" class="rn-filter ${scope === key ? "is-active" : ""}" data-event-scope="${key}">${label}</button>`).join("")}
      </div>
      <div class="rn-events-list">
        ${rows.length ? rows.map((e) => eventCard(e)).join("") : emptyState("▦", "Belum ada event", "Buat event pertama dan ajak komunitas bergerak bersama.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-create">Buat event</button>`)}
      </div>`;
  }

  function eventDetail(state) {
    const data = state.eventDetail;
    if (!data) return state.loading ? loadingState("Memuat event…") : emptyState("▦", "Event tidak ditemukan", "Event mungkin sudah dihapus atau tidak dapat diakses.", `<a class="rn-btn rn-btn-primary rn-btn-sm" href="#/events">Kembali</a>`);
    const event = data.event;
    const participants = Array.isArray(data.participants) ? data.participants : [];
    const mine = participants.find((p) => p.is_me);
    const isHost = !!event.is_host;
    const canViewLive = isHost || (mine && ["going", "interested"].includes(mine.status));
    const canShare = isHost || (mine && mine.status === "going");
    const liveRows = (state.eventLive && state.eventLive.rows) || [];
    const liveByUser = new Map(liveRows.map((row) => [row.user_id, row]));
    const liveMode = state.eventLiveStatus || "auto";
    const sharing = !!state.eventSharing;
    const modeLabel = liveMode === "live" ? "LIVE" : liveMode === "connecting" ? "Menyambung…" : "AUTO · 5 dtk";
    return `<div class="rn-detail-top">
      <a class="rn-back" href="#/events">← Event</a>
      <div class="rn-detail-actions">
        ${!isHost ? (event.joined
          ? `<button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="event-leave" data-id="${esc(event.id)}">Batalkan kehadiran</button>`
          : `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-join" data-id="${esc(event.id)}">Ikut event</button>`) : `<span class="rn-badge rn-badge-metric">Host</span>`}
        ${canShare ? `<button type="button" class="rn-btn ${sharing ? "rn-btn-danger-soft" : "rn-btn-soft"} rn-btn-sm" data-action="event-share-toggle" data-id="${esc(event.id)}">${sharing ? "⏹ Stop lokasi" : "◉ Bagikan lokasi"}</button>` : ""}
      </div>
    </div>
    <section class="rn-event-hero">
      <div class="rn-event-date"><b>${esc(String(new Date(event.starts_at).getDate()).padStart(2, "0"))}</b><span>${esc(new Date(event.starts_at).toLocaleDateString("id-ID", { month: "short" }))}</span></div>
      <div class="rn-event-hero-copy">
        <div class="rn-event-top"><span class="rn-badge">${esc(event.event_type === "race" ? "Race" : event.event_type === "training" ? "Training" : event.event_type === "meetup" ? "Meetup" : "Group run")}</span><span class="rn-muted">${esc(Core.formatDateTime(event.starts_at))}</span></div>
        <h1>${esc(event.title)}</h1>
        <p>${esc(event.description || "Kumpul dan bergerak bersama.")}</p>
        <div class="rn-event-meta">
          <span>⌖ ${esc(event.meet_label || "Titik temu belum diisi")}</span>
          <span>◉ ${event.participants || participants.length} peserta</span>
          <span>▲ ${esc(Core.formatDistanceLabel(event.distance_m || 0, "km"))}</span>
          <span>Host ${esc(event.host_name || "—")}</span>
        </div>
      </div>
      <div class="rn-event-hero-actions">
        ${data.route ? `<div class="rn-event-route-chip"><span>Rute</span><b>${esc(data.route.name)}</b><small>${esc(Core.formatDistanceLabel(data.route.distance_m || 0, "km"))} · ${data.route.waypoints_count || 0} titik</small></div>` : ""}
      </div>
    </section>
    <section class="rn-event-live-card">
      <div class="rn-event-live-head">
        <div>
          <div class="rn-eyebrow">LOKASI PESERTA</div>
          <h2>Peta live event</h2>
        </div>
        <span class="rn-live-mode ${liveMode}"><i></i>${esc(modeLabel)}</span>
      </div>
      ${!canViewLive ? `<div class="rn-alert rn-alert-warn"><b>Ikut event untuk melihat lokasi peserta.</b><p>Lokasi hanya terlihat oleh host dan peserta event.</p><button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="event-join" data-id="${esc(event.id)}">Ikut event</button></div>` : `<div class="rn-event-map" id="rnEventMap"></div>
        <div class="rn-event-live-bar">
          <span id="rnEventLiveCount">${liveRows.length} peserta membagikan lokasi</span>
          <span id="rnEventLiveUpdated">${esc(state.eventLiveUpdated ? relativeTime(state.eventLiveUpdated) : "Menunggu update…")}</span>
          <span id="rnEventShareStatus" class="rn-sharing-dot" ${sharing ? "" : "hidden"}><i></i>Lokasi kamu dibagikan</span>
        </div>
        <div class="rn-event-live-list" id="rnEventLiveList">
          ${liveRows.length ? liveRows.map((row) => {
            const user = participants.find((p) => p.user_id === row.user_id);
            return `<div class="rn-event-live-row ${row.is_me ? "is-me" : ""}">
              ${avatar(row.name, "rn-avatar-sm")}
              <div><b>${esc(row.name)}${row.is_me ? " (kamu)" : ""}</b><small>Diperbarui ${esc(relativeTime(row.updated_at))}${row.accuracy_m != null ? ` · ±${Math.round(row.accuracy_m)} m` : ""}</small></div>
              <span class="rn-live-pill">LIVE</span>
            </div>`;
          }).join("") : `<div class="rn-event-live-empty">Belum ada peserta yang membagikan lokasi. ${canShare ? "Aktifkan tombol Bagikan lokasi untuk mulai." : ""}</div>`}
        </div>`}
      <p class="rn-small rn-muted">Lokasi hanya dikirim saat kamu menekan “Bagikan lokasi”, dan berhenti saat kamu keluar dari halaman ini atau menekan Stop. Browser GPS tidak menjamin update saat layar mati.</p>
      ${state.eventShareError ? `<div class="rn-alert rn-alert-warn"><b>${esc(state.eventShareError)}</b></div>` : ""}
    </section>
    <div class="rn-detail-grid">
      <section class="rn-card">
        ${sectionHead("Peserta", "Yang ikut")}
        <div class="rn-participant-list">
          ${participants.length ? participants.map((p) => {
            const live = liveByUser.get(p.user_id);
            return `<div class="rn-participant-row">
              ${avatar(p.name, "rn-avatar-sm")}
              <div><b>${esc(p.name)}${p.is_me ? " (kamu)" : ""}</b><small>${p.is_host ? "Host" : p.status === "going" ? "Hadir" : p.status === "interested" ? "Tertarik" : "Dibatalkan"}</small></div>
              <span class="${live ? "rn-live-pill" : "rn-badge"}">${live ? "LIVE" : "—"}</span>
            </div>`;
          }).join("") : `<p class="rn-small rn-muted">Belum ada peserta.</p>`}
        </div>
      </section>
      <section class="rn-card">
        ${sectionHead("Detail", "Event")}
        <div class="rn-readiness-row"><span>Mulai</span><b>${esc(Core.formatDateTime(event.starts_at))}</b></div>
        <div class="rn-readiness-row"><span>Selesai</span><b>${esc(Core.formatDateTime(event.ends_at))}</b></div>
        <div class="rn-readiness-row"><span>Titik temu</span><b>${esc(event.meet_label || "—")}</b></div>
        <div class="rn-readiness-row"><span>Jarak</span><b>${esc(Core.formatDistanceLabel(event.distance_m || 0, "km"))}</b></div>
        <div class="rn-readiness-row"><span>Kapasitas</span><b>${event.capacity ? `${event.going || 0} / ${event.capacity}` : "Tanpa batas"}</b></div>
        <div class="rn-readiness-row"><span>Visibilitas</span><b>${event.visibility === "private" ? "Privat" : "Anggota Jetro"}</b></div>
      </section>
    </div>`;
  }

  function challenges(state) {
    const rows = state.challenges || [];
    const scope = state.challengeScope || "active";
    const lb = state.leaderboard || { rows: [], me: null, metric: "distance", period: "week" };
    return `${offlineBanner(state)}
      ${sectionHead("Tantangan", "Naikkan level", "Ikut tantangan, kumpulkan progres, dan lihat papan peringkat.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="challenge-create">+ Buat tantangan</button>`)}
      <div class="rn-filter-row" role="group" aria-label="Filter tantangan">
        ${[["active", "Aktif"], ["mine", "Tantangan saya"], ["all", "Semua"]].map(([key, label]) => `<button type="button" class="rn-filter ${scope === key ? "is-active" : ""}" data-challenge-scope="${key}">${label}</button>`).join("")}
      </div>
      <div class="rn-challenges-layout">
        <div class="rn-challenges-list">
          ${rows.length ? rows.map((c) => challengeCard(c)).join("") : emptyState("✦", "Belum ada tantangan", "Buat target bersama dan lihat siapa yang paling konsisten.", `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="challenge-create">Buat tantangan</button>`)}
        </div>
        <aside class="rn-card rn-leaderboard-card">
          ${sectionHead("Leaderboard", `${metricLabel(lb.metric)} · ${lb.period === "week" ? "minggu" : lb.period === "month" ? "bulan" : "semua"}`)}
          <div class="rn-segments rn-segments-small">
            ${[["distance", "Jarak"], ["duration", "Durasi"], ["activities", "Sesi"], ["elevation", "Elevasi"]].map(([key, label]) => `<button type="button" class="${lb.metric === key ? "is-active" : ""}" data-lb-metric="${key}">${label}</button>`).join("")}
          </div>
          <div class="rn-segments rn-segments-small">
            ${[["week", "Minggu"], ["month", "Bulan"], ["all", "Semua"]].map(([key, label]) => `<button type="button" class="${lb.period === key ? "is-active" : ""}" data-lb-period="${key}">${label}</button>`).join("")}
          </div>
          ${leaderboardRows(lb.rows || [], lb.me, lb.metric || "distance")}
          ${lb.me && lb.me.rank ? `<p class="rn-small rn-muted">Peringkatmu: #${lb.me.rank} · ${esc(formatMetricValue(lb.metric, lb.me.value))}</p>` : ""}
        </aside>
      </div>`;
  }

  function profile(state, data) {
    const view = data || state.profileView || (state.home && state.home.profile ? {
      profile: state.home.profile,
      stats: state.home.stats,
      weekly: state.home.weekly,
      recent: state.home.recent,
    } : null);
    if (!view) return loadingState("Memuat profil…");
    const p = view.profile || {};
    const stats = view.stats || {};
    const weekly = view.weekly || [];
    const recent = view.recent || [];
    const isMe = p.is_me !== false;
    const goal = Number(p.weekly_goal_km) || 20;
    const weekKm = (Number(stats.week_distance_m) || 0) / 1000;
    const pct = Math.min(100, Math.round((weekKm / goal) * 100));
    return `${sectionHead("Profil", isMe ? "Profil kamu" : `Profil ${p.display_name || "anggota"}`, "", isMe ? `<button type="button" class="rn-btn rn-btn-primary rn-btn-sm" data-action="profile-edit">Edit profil</button>` : "")}
      <section class="rn-profile-head">
        <div class="rn-profile-avatar">${esc(initials(p.display_name))}</div>
        <div class="rn-profile-copy">
          <h1>${esc(p.display_name || "Anggota Jetro")}</h1>
          <p class="rn-profile-sub">${esc(p.role || "viewer")}${p.bidang ? ` · ${esc(p.bidang)}` : ""}${p.city ? ` · ${esc(p.city)}` : ""}</p>
          <p>${esc(p.bio || "Belum ada bio.")}</p>
          <div class="rn-profile-badges">
            <span class="rn-badge">${p.visibility === "private" ? "Profil privat" : "Anggota Jetro"}</span>
            ${isMe ? `<button type="button" class="rn-badge rn-badge-link" data-action="profile-edit">Ubah target mingguan</button>` : ""}
          </div>
        </div>
        <div class="rn-profile-goal">
          <div class="rn-goal-ring" style="--pct:${pct}"><div><b>${pct}%</b><span>target</span></div></div>
          <small>${esc(formatDistance(stats.week_distance_m || 0))} / ${esc(String(goal).replace(/\.0$/, ""))} km</small>
        </div>
      </section>
      <section class="rn-stats-grid">
        ${statCard("Total jarak", `${esc(formatDistance(stats.total_distance_m || 0))} <small>km</small>`, `${stats.total_activities || 0} aktivitas`, "↗", "is-yellow")}
        ${statCard("Minggu ini", `${esc(formatDistance(stats.week_distance_m || 0))} <small>km</small>`, `${stats.week_activities || 0} sesi`, "▤")}
        ${statCard("Streak", `${stats.streak_days || 0} <small>hari</small>`, "beruntun", "✦", "is-teal")}
        ${statCard("Pace terbaik", `${esc(formatPace(stats.best_pace_s_per_km))} <small>/km</small>`, "min. 1 km", "⚡", "is-navy")}
      </section>
      <div class="rn-dash-grid">
        <section class="rn-card">
          ${sectionHead("7 hari", "Ritme mingguan")}
          ${weekChart(weekly)}
        </section>
        <section class="rn-card">
          ${sectionHead("Aktivitas", "Terbaru")}
          <div class="rn-activity-list">
            ${recent.length ? recent.slice(0, 4).map((a) => activityCard(a, { compact: true })).join("") : emptyState("▤", "Belum ada aktivitas", "Aktivitas yang dibagikan akan muncul di sini.")}
          </div>
        </section>
      </div>
      ${isMe ? diagnostics(state) : ""}`;
  }

  function diagnostics(state) {
    const t = state.tracking;
    return `<section class="rn-card rn-diagnostics">
      ${sectionHead("Diagnostik lokal", "Provider & penyimpanan", "Alat bantu integrasi native dan pengujian offline.")}
      <div class="rn-diagnostic-grid">
        <div class="rn-readiness-row"><span>Environment</span><b>${state.env === "local" ? "LOCAL" : "PRODUCTION"}</b></div>
        <div class="rn-readiness-row"><span>Provider terpilih</span><b>${esc(state.providerLabel || "—")}</b></div>
        <div class="rn-readiness-row"><span>Bridge native</span><b>${state.providerProbes && state.providerProbes.native && state.providerProbes.native.available ? "Valid" : "Tidak tersedia"}</b></div>
        <div class="rn-readiness-row"><span>Sesi aktif</span><b>${t ? esc(t.status) : "Tidak ada"}</b></div>
        <div class="rn-readiness-row"><span>Outbox</span><b>${state.pendingCount || 0} aktivitas</b></div>
        <div class="rn-readiness-row"><span>localStorage</span><b>${state.storageAvailable ? "Aktif" : "Terbatas / memori"}</b></div>
      </div>
      <div class="rn-diagnostic-actions">
        <button type="button" class="rn-btn rn-btn-soft rn-btn-sm" data-action="sync-now">Sinkronkan outbox</button>
        <button type="button" class="rn-btn rn-btn-ghost rn-btn-sm" data-action="provider-refresh">Deteksi ulang provider</button>
        <button type="button" class="rn-btn rn-btn-danger-soft rn-btn-sm" data-action="clear-local">Hapus data lokal akun ini</button>
      </div>
      <p class="rn-small rn-muted">Native bridge contract: <code>window.JetroNativeTracking</code> · lihat <code>docs/runner/TRACKING-BRIDGE.md</code>. Data mock tidak pernah dikirim ke production.</p>
    </section>`;
  }

  function notFound() {
    return emptyState("✕", "Halaman tidak ditemukan", "Periksa tautan atau kembali ke dashboard.", `<a class="rn-btn rn-btn-primary rn-btn-sm" href="#/dashboard">Dashboard</a>`);
  }

  return {
    dashboard,
    record,
    activities,
    activityDetail,
    routes,
    routeBuilder,
    feed,
    events,
    eventDetail,
    challenges,
    profile,
    notFound,
    loadingState,
    postCard,
    activityCard,
    routeCard,
    eventCard,
    challengeCard,
    sourceBadge,
    routeThumb,
    leaderboardRows,
    formatDistanceLabel,
  };
});
