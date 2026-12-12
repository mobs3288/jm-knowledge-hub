// Local-only simulation of the Jetro Runner Supabase RPC contract.
// Keeps .local-db.json behaviour aligned with migration/35_runner.sql.
// Never imported by the browser build.

const METRICS = new Set(["distance", "duration", "activities", "elevation"]);
const SOURCES = new Set(["browser", "native", "mock"]);
const EVENT_TYPES = new Set(["group_run", "race", "meetup", "training"]);
const VISIBILITIES = new Set(["public", "private"]);

function ensure(db) {
  for (const key of [
    "runner_profiles",
    "runner_routes",
    "runner_activities",
    "runner_activity_points",
    "runner_posts",
    "runner_post_likes",
    "runner_post_comments",
    "runner_events",
    "runner_event_participants",
    "runner_event_locations",
    "runner_challenges",
    "runner_challenge_participants",
  ]) {
    if (!Array.isArray(db[key])) db[key] = [];
  }
}

function makePublicToken() {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, "").toLowerCase();
}

function fail(status, error) {
  return { ok: false, status, error };
}

function ok(data) {
  return { ok: true, data };
}

function clampLimit(value, fallback, max = 60) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(n)));
}

function num(value, fallback = 0, min = -Infinity, max = Infinity) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function int(value, fallback = 0, min = 0, max = 2147483647) {
  return Math.round(num(value, fallback, min, max));
}

function safeDate(value, fallback = (() => new Date().toISOString())) {
  if (!value) return typeof fallback === "function" ? fallback() : fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? (typeof fallback === "function" ? fallback() : fallback) : d.toISOString();
}

function localDateKey(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dateKeyToUtc(key) {
  const [y, m, d] = String(key || "").split("-").map(Number);
  return Date.UTC(y || 1970, (m || 1) - 1, d || 1);
}

function dayDiff(a, b) {
  return Math.round((dateKeyToUtc(b) - dateKeyToUtc(a)) / 86400000);
}

function userById(db, id) {
  return db.users.find((u) => u.id === id) || null;
}

function nameOf(db, id) {
  const u = userById(db, id);
  if (!u) return "Anggota";
  return u.display_name || u.nickname || String(u.email || "").split("@")[0] || "Anggota";
}

function isMember(user) {
  return !!user && user.status === "approved" && user.active !== false;
}

function canSeeActivity(activity, viewerId) {
  return !!activity && (activity.user_id === viewerId || activity.visibility === "public");
}

function canSeePost(post, viewerId) {
  return !!post && (post.user_id === viewerId || post.visibility === "public");
}

function canSeeRoute(route, viewerId) {
  return !!route && (route.owner_id === viewerId || route.visibility === "public");
}

function canSeeEvent(event, viewerId) {
  return !!event && (event.host_id === viewerId || event.visibility === "public");
}

function canSeeChallenge(challenge, viewerId) {
  return !!challenge && (challenge.owner_id === viewerId || challenge.visibility === "public");
}

function activitySummary(db, activity) {
  if (!activity) return null;
  const post = db.runner_posts.find((p) => p.activity_id === activity.id);
  return {
    id: activity.id,
    client_id: activity.client_id,
    user_id: activity.user_id,
    name: nameOf(db, activity.user_id),
    source: activity.source,
    activity_type: activity.activity_type,
    title: activity.title,
    started_at: activity.started_at,
    finished_at: activity.finished_at,
    distance_m: activity.distance_m,
    duration_s: activity.duration_s,
    elapsed_s: activity.elapsed_s,
    avg_pace_s_per_km: activity.avg_pace_s_per_km,
    best_pace_s_per_km: activity.best_pace_s_per_km,
    elevation_gain_m: activity.elevation_gain_m,
    calories: activity.calories,
    visibility: activity.visibility,
    route_geojson: activity.route_geojson,
    splits: activity.splits || [],
    gps_point_count: activity.gps_point_count,
    post_id: post ? post.id : null,
  };
}

function routeSummary(db, route) {
  if (!route) return null;
  return {
    id: route.id,
    owner_id: route.owner_id,
    owner_name: nameOf(db, route.owner_id),
    name: route.name,
    description: route.description,
    distance_m: route.distance_m,
    elevation_gain_m: route.elevation_gain_m,
    waypoints_count: Array.isArray(route.waypoints) ? route.waypoints.length : 0,
    visibility: route.visibility,
    created_at: route.created_at,
    path_geojson: route.path_geojson,
  };
}

function postSummary(db, post, viewerId) {
  if (!post) return null;
  const comments = db.runner_post_comments
    .filter((c) => c.post_id === post.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 3)
    .map((c) => ({
      id: c.id,
      user_id: c.user_id,
      name: nameOf(db, c.user_id),
      body: c.body,
      created_at: c.created_at,
    }));
  return {
    id: post.id,
    user_id: post.user_id,
    name: nameOf(db, post.user_id),
    kind: post.kind,
    title: post.title,
    body: post.body,
    created_at: post.created_at,
    activity: post.activity_id
      ? activitySummary(db, db.runner_activities.find((a) => a.id === post.activity_id))
      : null,
    route: post.route_id
      ? routeSummary(db, db.runner_routes.find((r) => r.id === post.route_id))
      : null,
    likes: db.runner_post_likes.filter((l) => l.post_id === post.id).length,
    liked: db.runner_post_likes.some((l) => l.post_id === post.id && l.user_id === viewerId),
    comments: db.runner_post_comments.filter((c) => c.post_id === post.id).length,
    comments_preview: comments,
    can_delete: post.user_id === viewerId,
  };
}

function eventSummary(db, event, viewerId) {
  if (!event) return null;
  const participants = db.runner_event_participants.filter(
    (p) => p.event_id === event.id && p.status !== "cancelled"
  );
  const mine = db.runner_event_participants.find(
    (p) => p.event_id === event.id && p.user_id === viewerId
  );
  return {
    id: event.id,
    host_id: event.host_id,
    host_name: nameOf(db, event.host_id),
    title: event.title,
    description: event.description,
    event_type: event.event_type,
    meet_lat: event.meet_lat,
    meet_lng: event.meet_lng,
    meet_label: event.meet_label,
    starts_at: event.starts_at,
    ends_at: event.ends_at,
    distance_m: event.distance_m,
    route_id: event.route_id,
    capacity: event.capacity,
    visibility: event.visibility,
    status: event.status,
    participants: participants.length,
    going: participants.filter((p) => p.status === "going").length,
    joined: !!mine && mine.status !== "cancelled",
    my_status: mine ? mine.status : "none",
    is_host: event.host_id === viewerId,
  };
}

function challengeProgress(db, userId, metric, startsOn, endsOn) {
  const activities = db.runner_activities.filter((a) => {
    if (a.user_id !== userId) return false;
    const key = localDateKey(a.started_at);
    return key >= startsOn && key <= endsOn;
  });
  if (metric === "duration") {
    return Number((activities.reduce((s, a) => s + Number(a.duration_s || 0), 0) / 3600).toFixed(2));
  }
  if (metric === "activities") return activities.length;
  if (metric === "elevation") {
    return Number(activities.reduce((s, a) => s + Number(a.elevation_gain_m || 0), 0).toFixed(1));
  }
  return Number(
    (activities.reduce((s, a) => s + Number(a.distance_m || 0), 0) / 1000).toFixed(2)
  );
}

function challengeSummary(db, challenge, viewerId) {
  if (!challenge) return null;
  const today = localDateKey(new Date().toISOString());
  return {
    id: challenge.id,
    owner_id: challenge.owner_id,
    owner_name: nameOf(db, challenge.owner_id),
    title: challenge.title,
    description: challenge.description,
    metric: challenge.metric,
    target: challenge.target,
    starts_on: challenge.starts_on,
    ends_on: challenge.ends_on,
    visibility: challenge.visibility,
    participants: db.runner_challenge_participants.filter((p) => p.challenge_id === challenge.id).length,
    joined: db.runner_challenge_participants.some(
      (p) => p.challenge_id === challenge.id && p.user_id === viewerId
    ),
    my_progress: challengeProgress(db, viewerId, challenge.metric, challenge.starts_on, challenge.ends_on),
    days_left: Math.max(0, dayDiff(today, challenge.ends_on)),
    is_owner: challenge.owner_id === viewerId,
  };
}

function profileStats(db, userId, isMe) {
  const activities = db.runner_activities.filter(
    (a) => a.user_id === userId && (isMe || a.visibility === "public")
  );
  const now = new Date();
  const weekStart = new Date(now);
  const weekday = (now.getDay() + 6) % 7;
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(now.getDate() - weekday);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const sum = (rows, key) => rows.reduce((s, r) => s + Number(r[key] || 0), 0);
  const weekActivities = activities.filter((a) => new Date(a.started_at) >= weekStart);
  const monthActivities = activities.filter((a) => new Date(a.started_at) >= monthStart);

  const days = new Set(activities.map((a) => localDateKey(a.started_at)).filter(Boolean));
  const today = localDateKey(now.toISOString());
  const yesterday = localDateKey(new Date(now.getTime() - 86400000).toISOString());
  let cursor = days.has(today) ? today : days.has(yesterday) ? yesterday : null;
  let streak = 0;
  while (cursor && days.has(cursor)) {
    streak += 1;
    const d = new Date(`${cursor}T12:00:00`);
    d.setDate(d.getDate() - 1);
    cursor = localDateKey(d.toISOString());
  }

  const paced = activities.filter((a) => a.avg_pace_s_per_km != null && a.distance_m >= 1000);
  const best = paced.length ? Math.min(...paced.map((a) => Number(a.avg_pace_s_per_km))) : null;

  return {
    week_distance_m: Number(sum(weekActivities, "distance_m").toFixed(1)),
    week_duration_s: sum(weekActivities, "duration_s"),
    week_activities: weekActivities.length,
    month_distance_m: Number(sum(monthActivities, "distance_m").toFixed(1)),
    total_activities: activities.length,
    total_distance_m: Number(sum(activities, "distance_m").toFixed(1)),
    streak_days: streak,
    best_pace_s_per_km: best,
  };
}

function weeklySeries(db, userId, isMe) {
  const now = new Date();
  const rows = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(now.getDate() - i);
    const key = localDateKey(d.toISOString());
    const list = db.runner_activities.filter(
      (a) =>
        a.user_id === userId &&
        (isMe || a.visibility === "public") &&
        localDateKey(a.started_at) === key
    );
    rows.push({
      date: key,
      distance_m: Number(list.reduce((s, a) => s + Number(a.distance_m || 0), 0).toFixed(1)),
      duration_s: list.reduce((s, a) => s + Number(a.duration_s || 0), 0),
    });
  }
  return rows;
}

function runnerProfile(db, user, payload) {
  const action = String(payload.action || "get").toLowerCase();
  if (action === "save") {
    const existing = db.runner_profiles.find((p) => p.user_id === user.id);
    const rec = {
      user_id: user.id,
      bio: String(payload.bio || "").slice(0, 300),
      city: String(payload.city || "").slice(0, 80),
      weekly_goal_km: num(payload.weekly_goal_km, 20, 0, 500),
      preferred_unit: payload.preferred_unit === "mi" ? "mi" : "km",
      visibility: payload.visibility === "private" ? "private" : "members",
      updated_at: new Date().toISOString(),
    };
    if (existing) Object.assign(existing, rec);
    else db.runner_profiles.push(rec);
    return runnerProfile(db, user, { action: "get" });
  }

  const target = payload.user_id || user.id;
  const targetUser = userById(db, target);
  if (!targetUser || targetUser.status !== "approved" || targetUser.active === false) {
    return fail(404, "Profil tidak ditemukan.");
  }
  const rp = db.runner_profiles.find((p) => p.user_id === target) || {};
  const isMe = target === user.id;
  const visibility = rp.visibility || "members";
  const profile = {
    user_id: target,
    display_name: nameOf(db, target),
    nickname: targetUser.nickname || "",
    role: targetUser.role,
    bidang: targetUser.bidang || "",
    bio: rp.bio || "",
    city: rp.city || "",
    weekly_goal_km: rp.weekly_goal_km != null ? rp.weekly_goal_km : 20,
    preferred_unit: rp.preferred_unit || "km",
    visibility,
    is_me: isMe,
  };
  if (!isMe && visibility === "private") {
    return ok({
      profile,
      stats: {
        week_distance_m: 0,
        week_duration_s: 0,
        week_activities: 0,
        month_distance_m: 0,
        total_activities: 0,
        total_distance_m: 0,
        streak_days: 0,
        best_pace_s_per_km: null,
      },
      weekly: [],
      recent: [],
    });
  }
  const recent = db.runner_activities
    .filter((a) => a.user_id === target && (isMe || a.visibility === "public"))
    .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
    .slice(0, 6)
    .map((a) => activitySummary(db, a));
  return ok({
    profile,
    stats: profileStats(db, target, isMe),
    weekly: weeklySeries(db, target, isMe),
    recent,
  });
}

function saveActivity(db, user, payload) {
  const activity = payload.activity || {};
  const source = SOURCES.has(activity.source) ? activity.source : "browser";
  const clientId = String(activity.client_id || "").slice(0, 120);
  if (clientId.length < 8) return fail(400, "client_id tidak valid.");
  const incomingPoints = Array.isArray(payload.points) ? payload.points : [];
  if (incomingPoints.length > 30000) return fail(400, "Payload GPS terlalu besar.");

  let row = db.runner_activities.find((a) => a.client_id === clientId);
  let created = false;
  if (row && row.user_id !== user.id) {
    return fail(409, "client_id sudah dipakai pengguna lain.");
  }
  if (!row) {
    row = { id: crypto.randomUUID(), user_id: user.id, client_id: clientId, created_at: new Date().toISOString() };
    db.runner_activities.push(row);
    created = true;
  }
  const started = safeDate(activity.started_at);
  const finished = activity.finished_at ? safeDate(activity.finished_at) : null;
  const duration = int(activity.duration_s, 0, 0, 604800);
  Object.assign(row, {
    source,
    provider_version: String(activity.provider_version || "").slice(0, 40),
    activity_type: ["run", "walk", "ride"].includes(activity.activity_type) ? activity.activity_type : "run",
    title: String(activity.title || "Aktivitas lari").trim().slice(0, 120) || "Aktivitas lari",
    caption: String(activity.caption || "").slice(0, 500),
    started_at: started,
    finished_at: finished,
    duration_s: duration,
    elapsed_s: Math.max(duration, int(activity.elapsed_s, duration, 0, 1209600)),
    distance_m: num(activity.distance_m, 0, 0, 10000000),
    avg_pace_s_per_km: activity.avg_pace_s_per_km == null ? null : num(activity.avg_pace_s_per_km, null, 0, 86400),
    best_pace_s_per_km: activity.best_pace_s_per_km == null ? null : num(activity.best_pace_s_per_km, null, 0, 86400),
    calories: activity.calories == null ? null : int(activity.calories, 0, 0, 20000),
    elevation_gain_m: num(activity.elevation_gain_m, 0, 0, 1000000),
    start_lat: activity.start_lat == null ? null : num(activity.start_lat, null, -90, 90),
    start_lng: activity.start_lng == null ? null : num(activity.start_lng, null, -180, 180),
    end_lat: activity.end_lat == null ? null : num(activity.end_lat, null, -90, 90),
    end_lng: activity.end_lng == null ? null : num(activity.end_lng, null, -180, 180),
    route_geojson: activity.route_geojson && typeof activity.route_geojson === "object" ? activity.route_geojson : null,
    splits: Array.isArray(activity.splits) ? activity.splits.slice(0, 200) : [],
    visibility: activity.visibility === "private" ? "private" : "public",
    updated_at: new Date().toISOString(),
  });

  db.runner_activity_points = db.runner_activity_points.filter((p) => p.activity_id !== row.id);
  const seen = new Map();
  incomingPoints.forEach((p, i) => {
    if (!p || !Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng))) return;
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
    const seq = Number.isFinite(Number(p.seq)) ? Math.max(0, Math.floor(Number(p.seq))) : i;
    seen.set(seq, {
      activity_id: row.id,
      seq,
      lat,
      lng,
      altitude_m: Number.isFinite(Number(p.altitude_m)) ? Number(p.altitude_m) : null,
      accuracy_m: Number.isFinite(Number(p.accuracy_m)) ? Number(p.accuracy_m) : null,
      speed_mps: Number.isFinite(Number(p.speed_mps)) ? Number(p.speed_mps) : null,
      heading: Number.isFinite(Number(p.heading)) ? Number(p.heading) : null,
      recorded_at: p.recorded_at ? safeDate(p.recorded_at) : new Date().toISOString(),
      t_ms: int(p.t_ms, 0, 0, 2147483647),
    });
  });
  const points = [...seen.values()].sort((a, b) => a.seq - b.seq);
  db.runner_activity_points.push(...points);
  row.gps_point_count = points.length;

  return ok({
    activity_id: row.id,
    client_id: clientId,
    points_saved: points.length,
    created,
  });
}

function activityList(db, user, payload) {
  const limit = clampLimit(payload.limit, 30, 100);
  const before = payload.before ? new Date(payload.before).getTime() : null;
  const type = payload.type;
  const rows = db.runner_activities
    .filter(
      (a) =>
        a.user_id === user.id &&
        (before == null || new Date(a.started_at).getTime() < before) &&
        (!type || a.activity_type === type)
    )
    .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
  const page = rows.slice(0, limit);
  return ok({
    rows: page.map((a) => activitySummary(db, a)),
    next_before: rows.length >= limit ? page[page.length - 1].started_at : null,
  });
}

function activityDetail(db, user, payload) {
  const row = db.runner_activities.find((a) => a.id === payload.id);
  if (!row) return fail(404, "Aktivitas tidak ditemukan.");
  if (!canSeeActivity(row, user.id)) return fail(403, "Aktivitas ini privat.");
  const isOwner = row.user_id === user.id;
  const points = isOwner
    ? db.runner_activity_points
        .filter((p) => p.activity_id === row.id)
        .sort((a, b) => a.seq - b.seq)
    : [];
  const post = db.runner_posts.find((p) => p.activity_id === row.id);
  return ok({
    activity: {
      ...activitySummary(db, row),
      caption: row.caption || "",
      start_lat: row.start_lat,
      start_lng: row.start_lng,
      end_lat: row.end_lat,
      end_lng: row.end_lng,
    },
    points,
    post_id: post ? post.id : null,
    is_owner: isOwner,
  });
}

function deleteActivity(db, user, payload) {
  const idx = db.runner_activities.findIndex((a) => a.id === payload.id && a.user_id === user.id);
  if (idx < 0) return fail(403, "Aktivitas tidak ditemukan atau bukan milikmu.");
  const id = db.runner_activities[idx].id;
  db.runner_activities.splice(idx, 1);
  db.runner_activity_points = db.runner_activity_points.filter((p) => p.activity_id !== id);
  db.runner_posts = db.runner_posts.filter((p) => p.activity_id !== id);
  return ok({ ok: true });
}

function feed(db, user, payload) {
  const limit = clampLimit(payload.limit, 20, 50);
  const before = payload.before ? new Date(payload.before).getTime() : null;
  const rows = db.runner_posts
    .filter(
      (p) =>
        canSeePost(p, user.id) && (before == null || new Date(p.created_at).getTime() < before)
    )
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const page = rows.slice(0, limit);
  return ok({
    rows: page.map((p) => postSummary(db, p, user.id)),
    next_before: rows.length >= limit ? page[page.length - 1].created_at : null,
  });
}

function feedAction(db, user, payload) {
  const action = String(payload.action || "").toLowerCase();
  if (action === "post") {
    const activityId = payload.activity_id || null;
    const routeId = payload.route_id || null;
    const body = String(payload.body || "").trim().slice(0, 800);
    const title = String(payload.title || "").trim().slice(0, 120);
    const visibility = payload.visibility === "private" ? "private" : "public";
    if (!activityId && !routeId && !body) return fail(400, "Postingan tidak boleh kosong.");

    let kind = "text";
    if (activityId) {
      const activity = db.runner_activities.find((a) => a.id === activityId);
      if (!activity || activity.user_id !== user.id) return fail(403, "Aktivitas bukan milikmu.");
      if (activity.visibility !== "public") return fail(400, "Aktivitas privat tidak bisa dibagikan.");
      if (db.runner_posts.some((p) => p.activity_id === activityId)) {
        return fail(409, "Aktivitas ini sudah dibagikan.");
      }
      kind = "activity";
    } else if (routeId) {
      const route = db.runner_routes.find((r) => r.id === routeId);
      if (!canSeeRoute(route, user.id)) return fail(404, "Rute tidak ditemukan.");
      kind = "route";
    }
    const row = {
      id: crypto.randomUUID(),
      user_id: user.id,
      activity_id: activityId,
      route_id: routeId,
      kind,
      title,
      body,
      visibility,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    db.runner_posts.push(row);
    return ok({ post_id: row.id });
  }

  const post = db.runner_posts.find((p) => p.id === payload.post_id);
  if (!canSeePost(post, user.id)) return fail(404, "Post tidak ditemukan.");

  if (action === "like") {
    const idx = db.runner_post_likes.findIndex(
      (l) => l.post_id === post.id && l.user_id === user.id
    );
    let liked;
    if (idx >= 0) {
      db.runner_post_likes.splice(idx, 1);
      liked = false;
    } else {
      db.runner_post_likes.push({
        post_id: post.id,
        user_id: user.id,
        created_at: new Date().toISOString(),
      });
      liked = true;
    }
    return ok({
      liked,
      likes: db.runner_post_likes.filter((l) => l.post_id === post.id).length,
    });
  }

  if (action === "comment") {
    const body = String(payload.body || "").trim().slice(0, 800);
    if (!body) return fail(400, "Komentar tidak boleh kosong.");
    const comment = {
      id: crypto.randomUUID(),
      post_id: post.id,
      user_id: user.id,
      body,
      created_at: new Date().toISOString(),
    };
    db.runner_post_comments.push(comment);
    return ok({
      comment: {
        id: comment.id,
        user_id: user.id,
        name: nameOf(db, user.id),
        body: comment.body,
        created_at: comment.created_at,
      },
      comments: db.runner_post_comments.filter((c) => c.post_id === post.id).length,
    });
  }

  if (action === "delete_post") {
    if (post.user_id !== user.id) return fail(403, "Hanya pembuat post yang dapat menghapus.");
    db.runner_posts = db.runner_posts.filter((p) => p.id !== post.id);
    db.runner_post_likes = db.runner_post_likes.filter((l) => l.post_id !== post.id);
    db.runner_post_comments = db.runner_post_comments.filter((c) => c.post_id !== post.id);
    return ok({ ok: true });
  }

  return fail(400, "Aksi feed tidak dikenal.");
}

function routes(db, user, payload) {
  const action = String(payload.action || "list").toLowerCase();
  if (action === "list") {
    const q = String(payload.q || "").trim().toLowerCase().slice(0, 60);
    const limit = clampLimit(payload.limit, 30, 60);
    const rows = db.runner_routes
      .filter(
        (r) =>
          canSeeRoute(r, user.id) &&
          (!q || r.name.toLowerCase().includes(q) || String(r.description || "").toLowerCase().includes(q))
      )
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, limit)
      .map((r) => routeSummary(db, r));
    return ok({ rows });
  }

  if (action === "detail") {
    const row = db.runner_routes.find((r) => r.id === payload.id);
    if (!canSeeRoute(row, user.id)) return fail(404, "Rute tidak ditemukan.");
    return ok({ route: { ...routeSummary(db, row), waypoints: row.waypoints || [] } });
  }

  if (action === "save") {
    const name = String(payload.name || "").trim().slice(0, 120);
    if (!name) return fail(400, "Nama rute wajib diisi.");
    const waypoints = Array.isArray(payload.waypoints) ? payload.waypoints.slice(0, 200) : [];
    const path = payload.path_geojson && typeof payload.path_geojson === "object" ? payload.path_geojson : null;
    const values = {
      name,
      description: String(payload.description || "").slice(0, 800),
      waypoints,
      path_geojson: path,
      distance_m: num(payload.distance_m, 0, 0, 10000000),
      elevation_gain_m: num(payload.elevation_gain_m, 0, 0, 1000000),
      visibility: VISIBILITIES.has(payload.visibility) ? payload.visibility : "public",
      updated_at: new Date().toISOString(),
    };
    let row;
    if (payload.id) {
      row = db.runner_routes.find((r) => r.id === payload.id && r.owner_id === user.id);
      if (!row) return fail(403, "Rute tidak ditemukan atau bukan milikmu.");
      Object.assign(row, values);
    } else {
      row = {
        id: crypto.randomUUID(),
        owner_id: user.id,
        created_at: new Date().toISOString(),
        ...values,
      };
      db.runner_routes.push(row);
    }
    return ok({ route: routeSummary(db, row) });
  }

  if (action === "delete") {
    const idx = db.runner_routes.findIndex((r) => r.id === payload.id && r.owner_id === user.id);
    if (idx < 0) return fail(403, "Rute tidak ditemukan atau bukan milikmu.");
    const id = db.runner_routes[idx].id;
    db.runner_routes.splice(idx, 1);
    db.runner_posts = db.runner_posts.map((p) => (p.route_id === id ? { ...p, route_id: null } : p));
    return ok({ ok: true });
  }

  return fail(400, "Aksi rute tidak dikenal.");
}

function events(db, user, payload) {
  const action = String(payload.action || "list").toLowerCase();  if (action === "list") {
    const scope = String(payload.scope || "upcoming").toLowerCase();
    const yesterday = Date.now() - 86400000;
    const rows = db.runner_events
      .filter((e) => {
        if (!canSeeEvent(e, user.id)) return false;
        const starts = new Date(e.starts_at).getTime();
        if (scope === "past") return starts < yesterday;
        if (scope === "mine") {
          return (
            starts >= yesterday &&
            (e.host_id === user.id ||
              db.runner_event_participants.some(
                (p) =>
                  p.event_id === e.id &&
                  p.user_id === user.id &&
                  p.status !== "cancelled"
              ))
          );
        }
        return starts >= yesterday;
      })
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)))
      .slice(0, 60)
      .map((e) => eventSummary(db, e, user.id));
    return ok({ rows });
  }

  if (action === "save") {
    const title = String(payload.title || "").trim().slice(0, 140);
    if (!title) return fail(400, "Judul event wajib diisi.");
    const starts = payload.starts_at ? new Date(payload.starts_at) : null;
    if (!starts || Number.isNaN(starts.getTime())) return fail(400, "Waktu mulai wajib diisi.");
    const ends = payload.ends_at ? new Date(payload.ends_at) : new Date(starts.getTime() + 7200000);
    if (Number.isNaN(ends.getTime()) || ends < starts) {
      return fail(400, "Waktu selesai harus setelah waktu mulai.");
    }
    const values = {
      title,
      description: String(payload.description || "").slice(0, 1200),
      event_type: EVENT_TYPES.has(payload.event_type) ? payload.event_type : "group_run",
      meet_lat: payload.meet_lat == null ? null : num(payload.meet_lat, null, -90, 90),
      meet_lng: payload.meet_lng == null ? null : num(payload.meet_lng, null, -180, 180),
      meet_label: String(payload.meet_label || "").slice(0, 200),
      starts_at: starts.toISOString(),
      ends_at: ends.toISOString(),
      distance_m: num(payload.distance_m, 0, 0, 1000000),
      route_id: payload.route_id || null,
      capacity: int(payload.capacity, 0, 0, 10000),
      visibility: VISIBILITIES.has(payload.visibility) ? payload.visibility : "public",
      updated_at: new Date().toISOString(),
    };
    let row;
    if (payload.id) {
      row = db.runner_events.find((e) => e.id === payload.id && e.host_id === user.id);
      if (!row) return fail(403, "Event tidak ditemukan atau bukan milikmu.");
      Object.assign(row, values);
    } else {
      row = {
        id: crypto.randomUUID(),
        host_id: user.id,
        status: "scheduled",
        created_at: new Date().toISOString(),
        ...values,
      };
      db.runner_events.push(row);
    }
    return ok({ event: eventSummary(db, row, user.id) });
  }

  if (action === "join") {
    const event = db.runner_events.find((e) => e.id === payload.id);
    if (!canSeeEvent(event, user.id)) return fail(404, "Event tidak ditemukan.");
    const status = ["going", "interested", "cancelled"].includes(payload.status)
      ? payload.status
      : "going";
    if (status === "going" && event.capacity > 0) {
      const going = db.runner_event_participants.filter(
        (p) => p.event_id === event.id && p.status === "going" && p.user_id !== user.id
      ).length;
      if (going >= event.capacity) return fail(400, "Kuota peserta sudah penuh.");
    }
    let row = db.runner_event_participants.find(
      (p) => p.event_id === event.id && p.user_id === user.id
    );
    if (row) {
      row.status = status;
      row.joined_at = new Date().toISOString();
    } else {
      row = {
        event_id: event.id,
        user_id: user.id,
        status,
        joined_at: new Date().toISOString(),
      };
      db.runner_event_participants.push(row);
    }
    const active = db.runner_event_participants.filter(
      (p) => p.event_id === event.id && p.status !== "cancelled"
    );
    return ok({
      event_id: event.id,
      my_status: status,
      participants: active.length,
      going: active.filter((p) => p.status === "going").length,
    });
  }

  return fail(400, "Aksi event tidak dikenal.");
}

function eventDetail(db, user, payload) {
  const event = db.runner_events.find((e) => e.id === payload.id);
  if (!event || !canSeeEvent(event, user.id)) return fail(404, "Event tidak ditemukan.");
  let route = null;
  if (event.route_id) {
    const r = db.runner_routes.find((row) => row.id === event.route_id);
    if (r && (r.owner_id === user.id || r.visibility === "public")) {
      route = { ...routeSummary(db, r), waypoints: r.waypoints || [] };
    }
  }
  const participants = db.runner_event_participants
    .filter((p) => p.event_id === event.id)
    .sort((a, b) => {
      if (a.user_id === event.host_id) return -1;
      if (b.user_id === event.host_id) return 1;
      return String(a.joined_at).localeCompare(String(b.joined_at));
    })
    .map((p) => ({
      user_id: p.user_id,
      name: nameOf(db, p.user_id),
      status: p.status,
      is_me: p.user_id === user.id,
      is_host: p.user_id === event.host_id,
      joined_at: p.joined_at,
    }));
  return ok({
    event: eventSummary(db, event, user.id),
    route,
    participants,
  });
}

function eventLocations(db, user, payload) {
  const action = String(payload.action || "list").toLowerCase();
  if (!["update", "stop", "list"].includes(action)) {
    return fail(400, "Aksi lokasi event tidak dikenal.");
  }
  const event = db.runner_events.find((e) => e.id === payload.id);
  if (!event || !canSeeEvent(event, user.id)) return fail(404, "Event tidak ditemukan.");
  if (event.status === "cancelled") return fail(400, "Event ini dibatalkan.");
  const mine = db.runner_event_participants.find(
    (p) => p.event_id === event.id && p.user_id === user.id
  );
  const isHost = event.host_id === user.id;

  if (action === "update" || action === "stop") {
    if (!isHost && (!mine || mine.status !== "going")) {
      return fail(403, "Hanya peserta yang hadir dapat membagikan lokasi.");
    }
    if (action === "stop") {
      db.runner_event_locations = db.runner_event_locations.filter(
        (row) => !(row.event_id === event.id && row.user_id === user.id)
      );
      return ok({ sharing: false });
    }
    const lat = num(payload.lat, null, -90, 90);
    const lng = num(payload.lng, null, -180, 180);
    if (lat == null || lng == null) return fail(400, "Koordinat lokasi tidak valid.");
    const accuracy = payload.accuracy_m == null ? null : num(payload.accuracy_m, null, 0, 5000);
    const heading = payload.heading == null ? null : num(payload.heading, null, 0, 360);
    const now = new Date().toISOString();
    let row = db.runner_event_locations.find(
      (r) => r.event_id === event.id && r.user_id === user.id
    );
    if (row) {
      Object.assign(row, { lat, lng, accuracy_m: accuracy, heading, updated_at: now });
    } else {
      row = {
        event_id: event.id,
        user_id: user.id,
        lat,
        lng,
        accuracy_m: accuracy,
        heading,
        updated_at: now,
      };
      db.runner_event_locations.push(row);
    }
    db.runner_event_locations = db.runner_event_locations.filter(
      (r) => r.event_id !== event.id || Date.now() - new Date(r.updated_at).getTime() <= 3600000
    );
    return ok({ sharing: true, updated_at: now });
  }

  if (!isHost && (!mine || !["going", "interested"].includes(mine.status))) {
    return fail(403, "Ikut event untuk melihat lokasi peserta.");
  }
  const cutoff = Date.now() - 10 * 60 * 1000;
  const rows = db.runner_event_locations
    .filter((r) => r.event_id === event.id && new Date(r.updated_at).getTime() >= cutoff)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .map((r) => ({
      user_id: r.user_id,
      name: nameOf(db, r.user_id),
      lat: r.lat,
      lng: r.lng,
      accuracy_m: r.accuracy_m,
      heading: r.heading,
      updated_at: r.updated_at,
      is_me: r.user_id === user.id,
    }));
  return ok({ rows, server_time: new Date().toISOString() });
}

function challenges(db, user, payload) {
  const action = String(payload.action || "list").toLowerCase();
  if (action === "list") {
    const scope = String(payload.scope || "active").toLowerCase();
    const today = localDateKey(new Date().toISOString());
    const rows = db.runner_challenges
      .filter((c) => {
        if (!canSeeChallenge(c, user.id)) return false;
        if (scope === "all") return true;
        if (scope === "mine") {
          return (
            c.owner_id === user.id ||
            db.runner_challenge_participants.some(
              (p) => p.challenge_id === c.id && p.user_id === user.id
            )
          );
        }
        return dayDiff(today, c.ends_on) >= -1;
      })
      .sort((a, b) => String(a.ends_on).localeCompare(String(b.ends_on)))
      .slice(0, 60)
      .map((c) => challengeSummary(db, c, user.id));
    return ok({ rows });
  }

  if (action === "save") {
    const title = String(payload.title || "").trim().slice(0, 140);
    if (!title) return fail(400, "Judul tantangan wajib diisi.");
    const target = num(payload.target, 0, 0.01, 1000000);
    if (!target) return fail(400, "Target tantangan wajib diisi.");
    const starts = String(payload.starts_on || localDateKey(new Date().toISOString())).slice(0, 10);
    const ends = String(payload.ends_on || starts).slice(0, 10);
    if (ends < starts) return fail(400, "Tanggal selesai harus setelah tanggal mulai.");
    const values = {
      title,
      description: String(payload.description || "").slice(0, 1000),
      metric: METRICS.has(payload.metric) ? payload.metric : "distance",
      target,
      starts_on: starts,
      ends_on: ends,
      visibility: VISIBILITIES.has(payload.visibility) ? payload.visibility : "public",
      updated_at: new Date().toISOString(),
    };
    let row;
    if (payload.id) {
      row = db.runner_challenges.find((c) => c.id === payload.id && c.owner_id === user.id);
      if (!row) return fail(403, "Tantangan tidak ditemukan atau bukan milikmu.");
      Object.assign(row, values);
    } else {
      row = {
        id: crypto.randomUUID(),
        owner_id: user.id,
        created_at: new Date().toISOString(),
        ...values,
      };
      db.runner_challenges.push(row);
    }
    return ok({ challenge: challengeSummary(db, row, user.id) });
  }

  if (action === "join" || action === "leave") {
    const challenge = db.runner_challenges.find((c) => c.id === payload.id);
    if (!canSeeChallenge(challenge, user.id)) return fail(404, "Tantangan tidak ditemukan.");
    const idx = db.runner_challenge_participants.findIndex(
      (p) => p.challenge_id === challenge.id && p.user_id === user.id
    );
    if (action === "join" && idx < 0) {
      db.runner_challenge_participants.push({
        challenge_id: challenge.id,
        user_id: user.id,
        joined_at: new Date().toISOString(),
      });
    }
    if (action === "leave" && idx >= 0) {
      db.runner_challenge_participants.splice(idx, 1);
    }
    return ok({
      joined: action === "join",
      participants: db.runner_challenge_participants.filter(
        (p) => p.challenge_id === challenge.id
      ).length,
    });
  }

  return fail(400, "Aksi tantangan tidak dikenal.");
}

function leaderboard(db, user, payload) {
  const metric = METRICS.has(payload.metric) ? payload.metric : "distance";
  const period = ["week", "month", "all"].includes(payload.period) ? payload.period : "week";
  const limit = clampLimit(payload.limit, 20, 50);
  const now = new Date();
  let from;
  if (period === "week") {
    from = new Date(now);
    const weekday = (now.getDay() + 6) % 7;
    from.setHours(0, 0, 0, 0);
    from.setDate(now.getDate() - weekday);
  } else if (period === "month") {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
  } else {
    from = new Date(0);
  }

  const byUser = new Map();
  for (const activity of db.runner_activities) {
    if (activity.visibility !== "public") continue;
    if (new Date(activity.started_at) < from) continue;
    const profile = userById(db, activity.user_id);
    if (!profile || profile.status !== "approved" || profile.active === false) continue;
    const value =
      metric === "duration"
        ? Number(activity.duration_s || 0) / 3600
        : metric === "activities"
          ? 1
          : metric === "elevation"
            ? Number(activity.elevation_gain_m || 0)
            : Number(activity.distance_m || 0) / 1000;
    byUser.set(activity.user_id, (byUser.get(activity.user_id) || 0) + value);
  }

  const rows = [...byUser.entries()]
    .map(([userId, value]) => ({
      user_id: userId,
      name: nameOf(db, userId),
      value: Number(value.toFixed(1)),
    }))
    .sort((a, b) => b.value - a.value || a.user_id.localeCompare(b.user_id))
    .map((row, idx) => ({ ...row, rank: idx + 1 }));

  const mine = rows.find((r) => r.user_id === user.id) || null;
  return ok({
    metric,
    period,
    from: from.toISOString(),
    to: now.toISOString(),
    rows: rows.slice(0, limit),
    me: mine ? { rank: mine.rank, value: mine.value } : { rank: null, value: 0 },
  });
}

function activityShare(db, user, payload) {
  const action = String(payload.action || "status").toLowerCase();
  if (!["status", "enable", "disable"].includes(action)) {
    return fail(400, "Aksi berbagi tidak dikenal.");
  }
  const activity = db.runner_activities.find((a) => a.id === payload.id);
  if (!activity || activity.user_id !== user.id) {
    return fail(403, "Aktivitas tidak ditemukan atau bukan milikmu.");
  }
  if (action === "enable") {
    if (!activity.public_token) {
      activity.public_token = makePublicToken();
      activity.public_shared_at = new Date().toISOString();
      activity.updated_at = new Date().toISOString();
    }
  } else if (action === "disable") {
    activity.public_token = null;
    activity.public_shared_at = null;
    activity.updated_at = new Date().toISOString();
  }
  return ok({
    enabled: !!activity.public_token,
    token: activity.public_token || null,
    shared_at: activity.public_shared_at || null,
    path: activity.public_token ? `runner-share.html?t=${activity.public_token}` : null,
  });
}

function publicActivity(db, payload) {
  const token = String(payload.token || "").trim().toLowerCase();
  if (!/^[a-f0-9]{32,80}$/.test(token)) return ok({ found: false });
  const activity = db.runner_activities.find((a) => a.public_token === token);
  if (!activity) return ok({ found: false });

  const points = db.runner_activity_points
    .filter((p) => p.activity_id === activity.id)
    .sort((a, b) => a.seq - b.seq);
  let replay = [];
  if (points.length) {
    const step = Math.max(1, Math.ceil(points.length / 800));
    replay = points
      .filter((_, index) => index % step === 0)
      .map((p) => ({
        lat: Number(p.lat.toFixed(7)),
        lng: Number(p.lng.toFixed(7)),
        t: Number(p.t_ms || 0),
      }));
  } else if (activity.route_geojson && Array.isArray(activity.route_geojson.coordinates)) {
    const coords = activity.route_geojson.coordinates;
    const durationMs = Math.max(1, Number(activity.duration_s || 0)) * 1000;
    replay = coords.map((coord, index) => ({
      lat: Number(coord[1]),
      lng: Number(coord[0]),
      t: coords.length > 1 ? Math.round((index * durationMs) / (coords.length - 1)) : 0,
    }));
  }

  return ok({
    found: true,
    activity: {
      title: activity.title,
      caption: activity.caption || "",
      activity_type: activity.activity_type,
      started_at: activity.started_at,
      distance_m: activity.distance_m,
      duration_s: activity.duration_s,
      elapsed_s: activity.elapsed_s,
      avg_pace_s_per_km: activity.avg_pace_s_per_km,
      best_pace_s_per_km: activity.best_pace_s_per_km,
      elevation_gain_m: activity.elevation_gain_m,
      calories: activity.calories,
      gps_point_count: activity.gps_point_count,
      route_geojson: activity.route_geojson,
      splits: activity.splits || [],
      author: { name: nameOf(db, activity.user_id) },
      shared_at: activity.public_shared_at || null,
    },
    replay,
  });
}

export function handleRunnerRpc(name, body, db, user) {
  ensure(db);
  const payload = body || {};
  if (name === "runner_public_activity") {
    return publicActivity(db, payload);
  }
  if (!isMember(user)) {
    return fail(403, "Akses Runner ditolak: akun belum disetujui.");
  }
  switch (name) {
    case "runner_profile":
      return runnerProfile(db, user, payload);
    case "runner_activity_save":
      return saveActivity(db, user, payload);
    case "runner_activity_list":
      return activityList(db, user, payload);
    case "runner_activity_detail":
      return activityDetail(db, user, payload);
    case "runner_activity_delete":
      return deleteActivity(db, user, payload);
    case "runner_activity_share":
      return activityShare(db, user, payload);
    case "runner_feed":
      return feed(db, user, payload);
    case "runner_feed_action":
      return feedAction(db, user, payload);
    case "runner_routes":
      return routes(db, user, payload);
    case "runner_events":
      return events(db, user, payload);
    case "runner_event_detail":
      return eventDetail(db, user, payload);
    case "runner_event_locations":
      return eventLocations(db, user, payload);
    case "runner_challenges":
      return challenges(db, user, payload);
    case "runner_leaderboard":
      return leaderboard(db, user, payload);
    default:
      return null;
  }
}
