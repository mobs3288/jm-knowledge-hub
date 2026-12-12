// Local-only Runner fixtures. Contains no production data or credentials.
// Imported by scripts/local_fixtures.mjs. Never shipped to dist/ as data.

const EARTH_R = 6371008.8;

function rad(value) {
  return (value * Math.PI) / 180;
}

function haversineM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += haversineM(points[i - 1], points[i]);
  return total;
}

function circle(center, rLat, rLng, count) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2;
    points.push({
      lat: center.lat + Math.sin(a) * rLat,
      lng: center.lng + Math.cos(a) * rLng,
    });
  }
  points.push({ ...points[0] });
  return points;
}

function line(start, end, count) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    points.push({
      lat: start.lat + (end.lat - start.lat) * t,
      lng: start.lng + (end.lng - start.lng) * t,
    });
  }
  return points;
}

function outAndBack(start, end, count) {
  const forward = line(start, end, count);
  const backward = [...forward].reverse().slice(1);
  return [...forward, ...backward];
}

function expand(points, loops) {
  const out = [];
  for (let i = 0; i < loops; i += 1) {
    if (i > 0) out.push({ ...points[0] });
    for (const p of points) out.push({ ...p });
  }
  return out;
}

function samplePath(points, target) {
  if (points.length <= target) return points.map((p) => ({ ...p }));
  const step = (points.length - 1) / (target - 1);
  const out = [];
  for (let i = 0; i < target; i += 1) {
    const idx = Math.round(i * step);
    out.push({ ...points[idx] });
  }
  return out;
}

function dateAt(daysAgo, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function iso(d) {
  return d.toISOString();
}

function uuid(prefix, n) {
  return `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function initials(name) {
  return String(name || "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function computeSplits(points, durationMs) {
  if (points.length < 2) return [];
  const splits = [];
  let kmMark = 1000;
  let prev = points[0];
  let cum = 0;
  for (let i = 1; i < points.length; i += 1) {
    const p = points[i];
    const seg = haversineM(prev, p);
    if (seg <= 0) { prev = p; continue; }
    const nextCum = cum + seg;
    while (nextCum >= kmMark) {
      const need = kmMark - cum;
      const ratio = need / seg;
      const t = (prev.t_ms || 0) + ((p.t_ms || 0) - (prev.t_ms || 0)) * ratio;
      const prevSplit = splits.length ? splits[splits.length - 1].t_ms : 0;
      const splitMs = Math.max(1, t - prevSplit);
      splits.push({
        km: Math.round(kmMark / 1000),
        duration_s: Math.round(splitMs / 1000),
        pace_s_per_km: Math.round(splitMs / 1000),
        elevation_m: 0,
        t_ms: t,
      });
      kmMark += 1000;
    }
    cum = nextCum;
    prev = p;
  }
  const last = splits.length ? splits[splits.length - 1].t_ms : 0;
  const partial = Math.max(0, (durationMs || points[points.length - 1].t_ms) - last);
  const partialDistance = Math.max(0, pathLength(points) - (splits.length * 1000));
  if (partialDistance >= 100 && partial > 0) {
    splits.push({
      km: Number((pathLength(points) / 1000).toFixed(2)),
      duration_s: Math.round(partial / 1000),
      pace_s_per_km: Math.round((partial / 1000) / (partialDistance / 1000)),
      elevation_m: 0,
      partial: true,
      t_ms: durationMs || points[points.length - 1].t_ms,
    });
  }
  return splits.map(({ t_ms, ...rest }) => rest);
}

function nextWeekday(target, hour) {
  const d = new Date();
  const delta = (target - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + delta);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 7);
  return d;
}

function monthDates() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { start: fmt(start), end: fmt(end) };
}

export function createRunnerFixtures(users) {
  const byEmail = (email) => users.find((u) => u.email === email);
  const owner = byEmail("owner@local.test");
  const admin = byEmail("admin@local.test");
  const maintainer = byEmail("maintainer@local.test");
  const viewer = byEmail("viewer@local.test");
  const people = [owner, admin, maintainer, viewer].filter(Boolean);

  const routeDefs = [
    {
      id: uuid("40000000", 1),
      owner_id: admin.id,
      name: "Monas Loop 5K",
      description: "Loop datar mengelilingi Monas. Cocok untuk easy run pagi atau interval ringan.",
      points: circle({ lat: -6.1754, lng: 106.8272 }, 0.0062, 0.0082, 110),
      visibility: "public",
    },
    {
      id: uuid("40000000", 2),
      owner_id: owner.id,
      name: "GBK 10K",
      description: "Dua putaran kawasan Gelora Bung Karno dengan jalur pedestrian lebar.",
      points: circle({ lat: -6.2183, lng: 106.8022 }, 0.0055, 0.0078, 110),
      visibility: "public",
    },
    {
      id: uuid("40000000", 3),
      owner_id: maintainer.id,
      name: "Sudirman Sprint 3K",
      description: "Out-and-back cepat di trotoar Sudirman. Hati-hati lalu lintas pagi.",
      points: outAndBack(
        { lat: -6.2088, lng: 106.821 },
        { lat: -6.224, lng: 106.809 },
        80
      ),
      visibility: "public",
    },
    {
      id: uuid("40000000", 4),
      owner_id: owner.id,
      name: "Kota Tua Heritage 6K",
      description: "Rute pribadi menyusuri Kota Tua. Belum dipublikasikan.",
      points: circle({ lat: -6.1352, lng: 106.8133 }, 0.006, 0.008, 100),
      visibility: "private",
    },
  ];

  const routes = routeDefs.map((def) => {
    const distance = pathLength(def.points);
    const coordinates = def.points.map((p) => [Number(p.lng.toFixed(6)), Number(p.lat.toFixed(6))]);
    return {
      id: def.id,
      owner_id: def.owner_id,
      name: def.name,
      description: def.description,
      waypoints: [
        { lat: def.points[0].lat, lng: def.points[0].lng, label: "Start", kind: "start" },
        {
          lat: def.points[Math.floor(def.points.length / 2)].lat,
          lng: def.points[Math.floor(def.points.length / 2)].lng,
          label: "Titik tengah",
          kind: "waypoint",
        },
        { lat: def.points[def.points.length - 1].lat, lng: def.points[def.points.length - 1].lng, label: "Finish", kind: "finish" },
      ],
      path_geojson: { type: "LineString", coordinates },
      distance_m: Math.round(distance * 10) / 10,
      elevation_gain_m: 12,
      visibility: def.visibility,
      created_at: iso(dateAt(14, 9)),
      updated_at: iso(dateAt(2, 9)),
    };
  });

  const activityDefs = [
    { n: 1, user: owner, route: routes[0], daysAgo: 1, hour: 6, loops: 1, source: "browser", title: "Monas Morning Run", speed: 2.75, visibility: "public" },
    { n: 2, user: owner, route: routes[1], daysAgo: 3, hour: 6, loops: 2, source: "browser", title: "GBK Long Run", speed: 2.62, visibility: "public" },
    { n: 3, user: owner, route: routes[2], daysAgo: 6, hour: 19, loops: 1, source: "native", title: "Sudirman Tempo", speed: 3.35, visibility: "private" },
    { n: 4, user: admin, route: routes[1], daysAgo: 2, hour: 5, loops: 2, source: "native", title: "GBK Sunrise 10K", speed: 2.9, visibility: "public" },
    { n: 5, user: admin, route: routes[0], daysAgo: 5, hour: 6, loops: 1, source: "browser", title: "Easy Monas Loop", speed: 2.55, visibility: "public" },
    { n: 6, user: viewer, route: routes[0], daysAgo: 1, hour: 17, loops: 1, source: "browser", title: "Sore di Monas", speed: 2.5, visibility: "public" },
    { n: 7, user: viewer, route: routes[3], daysAgo: 4, hour: 7, loops: 1, source: "mock", title: "Mock Kota Tua Run", speed: 2.7, visibility: "public" },
    { n: 8, user: viewer, route: routes[2], daysAgo: 7, hour: 6, loops: 1, source: "browser", title: "Sudirman Recovery", speed: 2.4, visibility: "public" },
    { n: 9, user: maintainer, route: routes[2], daysAgo: 2, hour: 19, loops: 1, source: "browser", title: "Night Sprint", speed: 3.2, visibility: "public" },
    { n: 10, user: maintainer, route: routes[1], daysAgo: 9, hour: 6, loops: 2, source: "browser", title: "GBK Sunday 10K", speed: 2.65, visibility: "public" },
  ];

  const activities = [];
  const activityPoints = [];

  activityDefs.forEach((def) => {
    const raw = expand(def.route.path_geojson.coordinates.map(([lng, lat]) => ({ lat, lng })), def.loops);
    const pointsGeo = samplePath(raw, 110);
    const distance = pathLength(pointsGeo);
    const duration = Math.max(60, Math.round(distance / def.speed));
    const started = dateAt(def.daysAgo, def.hour);
    const id = uuid("20000000", def.n);
    const points = pointsGeo.map((p, i) => {
      const ratio = i / (pointsGeo.length - 1);
      const t = Math.round(duration * 1000 * ratio);
      const acc = 5 + Math.abs(Math.sin(i / 7)) * 12;
      return {
        activity_id: id,
        seq: i,
        lat: Number(p.lat.toFixed(6)),
        lng: Number(p.lng.toFixed(6)),
        altitude_m: Number((8 + Math.sin(i / 5) * 4).toFixed(1)),
        accuracy_m: Number(acc.toFixed(1)),
        speed_mps: Number((def.speed + Math.sin(i / 3) * 0.25).toFixed(2)),
        heading: Math.round((ratio * 360 + 90) % 360),
        recorded_at: iso(new Date(started.getTime() + t)),
        t_ms: t,
      };
    });
    const elevation = points.reduce((sum, p, i) => {
      if (!i) return sum;
      const diff = p.altitude_m - points[i - 1].altitude_m;
      return sum + (diff > 1 ? diff : 0);
    }, 0);
    const splits = computeSplits(points, duration * 1000);
    const routeGeo = {
      type: "LineString",
      coordinates: points.map((p) => [Number(p.lng.toFixed(6)), Number(p.lat.toFixed(6))]),
    };
    const avgPace = distance >= 50 ? Math.round(duration / (distance / 1000)) : null;
    const bestPace = splits.length
      ? Math.min(...splits.filter((s) => !s.partial).map((s) => s.pace_s_per_km).filter(Boolean))
      : null;
    const met = def.source === "mock" ? 9.8 : 9.8;
    const calories = Math.round((met * 3.5 * 70) / 200 * (duration / 60));

    activities.push({
      id,
      user_id: def.user.id,
      client_id: `seed_run_${def.n}_${def.user.id.slice(-4)}`,
      source: def.source,
      provider_version: def.source === "native" ? "android-seed-1.0.0" : "browser-seed-1.0.0",
      activity_type: "run",
      title: def.title,
      caption: def.n === 1 ? "Pagi yang enak untuk lari santai." : "",
      started_at: iso(started),
      finished_at: iso(new Date(started.getTime() + duration * 1000 + 120000)),
      duration_s: duration,
      elapsed_s: duration + 120,
      distance_m: Math.round(distance * 10) / 10,
      avg_pace_s_per_km: avgPace,
      best_pace_s_per_km: Number.isFinite(bestPace) ? bestPace : null,
      calories,
      elevation_gain_m: Math.round(elevation * 10) / 10,
      start_lat: points[0].lat,
      start_lng: points[0].lng,
      end_lat: points[points.length - 1].lat,
      end_lng: points[points.length - 1].lng,
      route_geojson: routeGeo,
      splits,
      gps_point_count: points.length,
      visibility: def.visibility,
      created_at: iso(new Date(started.getTime() + duration * 1000 + 180000)),
      updated_at: iso(new Date(started.getTime() + duration * 1000 + 180000)),
    });
    activityPoints.push(...points);
  });

  const posts = [
    {
      id: uuid("30000000", 1),
      user_id: owner.id,
      activity_id: activities[0].id,
      route_id: null,
      kind: "activity",
      title: "",
      body: "Pagi yang enak untuk lari santai. Siapa ikut minggu depan?",
      visibility: "public",
      created_at: iso(dateAt(1, 7)),
      updated_at: iso(dateAt(1, 7)),
    },
    {
      id: uuid("30000000", 2),
      user_id: viewer.id,
      activity_id: activities[5].id,
      route_id: null,
      kind: "activity",
      title: "",
      body: "Sore di Monas, ramai tapi tetap menyenangkan.",
      visibility: "public",
      created_at: iso(dateAt(1, 18)),
      updated_at: iso(dateAt(1, 18)),
    },
    {
      id: uuid("30000000", 3),
      user_id: admin.id,
      activity_id: activities[3].id,
      route_id: null,
      kind: "activity",
      title: "",
      body: "Native GPS test run. Layar mati, rekaman tetap jalan.",
      visibility: "public",
      created_at: iso(dateAt(2, 7)),
      updated_at: iso(dateAt(2, 7)),
    },
    {
      id: uuid("30000000", 4),
      user_id: maintainer.id,
      activity_id: null,
      route_id: routes[2].id,
      kind: "route",
      title: "Rute Sudirman",
      body: "Siapa mau coba sprint 3K besok pagi? Titik kumpul di Bundaran HI.",
      visibility: "public",
      created_at: iso(dateAt(3, 20)),
      updated_at: iso(dateAt(3, 20)),
    },
    {
      id: uuid("30000000", 5),
      user_id: owner.id,
      activity_id: null,
      route_id: null,
      kind: "text",
      title: "",
      body: "Catatan pribadi: jaga pace easy di 6:15/km.",
      visibility: "private",
      created_at: iso(dateAt(4, 21)),
      updated_at: iso(dateAt(4, 21)),
    },
  ];

  const likes = [
    { post_id: posts[0].id, user_id: admin.id, created_at: iso(dateAt(1, 8)) },
    { post_id: posts[0].id, user_id: viewer.id, created_at: iso(dateAt(1, 8)) },
    { post_id: posts[0].id, user_id: maintainer.id, created_at: iso(dateAt(1, 9)) },
    { post_id: posts[1].id, user_id: owner.id, created_at: iso(dateAt(1, 19)) },
    { post_id: posts[1].id, user_id: admin.id, created_at: iso(dateAt(1, 19)) },
    { post_id: posts[2].id, user_id: viewer.id, created_at: iso(dateAt(2, 8)) },
    { post_id: posts[3].id, user_id: owner.id, created_at: iso(dateAt(3, 21)) },
  ];

  const comments = [
    {
      id: uuid("31000000", 1),
      post_id: posts[0].id,
      user_id: admin.id,
      body: "Ikut! Titik kumpul jam 05.45 ya.",
      created_at: iso(dateAt(1, 8)),
    },
    {
      id: uuid("31000000", 2),
      post_id: posts[0].id,
      user_id: viewer.id,
      body: "Pace-nya enak, sampai jumpa.",
      created_at: iso(dateAt(1, 8)),
    },
    {
      id: uuid("31000000", 3),
      post_id: posts[1].id,
      user_id: owner.id,
      body: "Mantap, sore memang beda suasananya.",
      created_at: iso(dateAt(1, 19)),
    },
    {
      id: uuid("31000000", 4),
      post_id: posts[2].id,
      user_id: maintainer.id,
      body: "Native-nya sudah stabil?",
      created_at: iso(dateAt(2, 8)),
    },
  ];

  const eventDefs = [
    {
      n: 1,
      host: owner,
      title: "Senin Morning Run",
      description: "Easy 5K mengelilingi Monas. Semua pace welcome, finisher tetap kumpul.",
      event_type: "group_run",
      meet_lat: -6.1754,
      meet_lng: 106.8272,
      meet_label: "Monas, Jakarta Pusat",
      starts: nextWeekday(1, 6),
      duration: 90,
      distance_m: 5000,
      route_index: 0,
      capacity: 30,
      visibility: "public",
    },
    {
      n: 2,
      host: admin,
      title: "GBK Trail Explorer",
      description: "Long run 10K dua putaran GBK. Bawa botol sendiri.",
      event_type: "training",
      meet_lat: -6.2183,
      meet_lng: 106.8022,
      meet_label: "Gate 7 GBK",
      starts: nextWeekday(6, 6),
      duration: 120,
      distance_m: 10000,
      route_index: 1,
      capacity: 20,
      visibility: "public",
    },
    {
      n: 3,
      host: maintainer,
      title: "Recovery Walk",
      description: "Jalan santai 3K di Sudirman, cocok setelah long run.",
      event_type: "meetup",
      meet_lat: -6.2088,
      meet_lng: 106.821,
      meet_label: "Bundaran HI",
      starts: nextWeekday(3, 17),
      duration: 60,
      distance_m: 3000,
      route_index: 2,
      capacity: 0,
      visibility: "public",
    },
  ];

  const events = eventDefs.map((def) => {
    const starts = def.starts;
    const ends = new Date(starts.getTime() + def.duration * 60000);
    return {
      id: uuid("50000000", def.n),
      host_id: def.host.id,
      title: def.title,
      description: def.description,
      event_type: def.event_type,
      meet_lat: def.meet_lat,
      meet_lng: def.meet_lng,
      meet_label: def.meet_label,
      starts_at: iso(starts),
      ends_at: iso(ends),
      distance_m: def.distance_m,
      route_id: def.route_index === undefined ? null : routes[def.route_index].id,
      capacity: def.capacity,
      visibility: def.visibility,
      status: "scheduled",
      created_at: iso(dateAt(5, 10)),
      updated_at: iso(dateAt(5, 10)),
    };
  });

  const eventParticipants = [
    { event_id: events[0].id, user_id: owner.id, status: "going", joined_at: iso(dateAt(3, 10)) },
    { event_id: events[0].id, user_id: admin.id, status: "going", joined_at: iso(dateAt(3, 11)) },
    { event_id: events[0].id, user_id: viewer.id, status: "interested", joined_at: iso(dateAt(2, 9)) },
    { event_id: events[0].id, user_id: maintainer.id, status: "going", joined_at: iso(dateAt(2, 10)) },
    { event_id: events[1].id, user_id: owner.id, status: "going", joined_at: iso(dateAt(2, 12)) },
    { event_id: events[1].id, user_id: viewer.id, status: "going", joined_at: iso(dateAt(2, 13)) },
    { event_id: events[2].id, user_id: maintainer.id, status: "going", joined_at: iso(dateAt(1, 9)) },
  ];

  const dates = monthDates();
  const challengeDefs = [
    {
      n: 1,
      owner: owner,
      title: "Road to 50K",
      description: "Kumpulkan 50 km lari sepanjang bulan ini.",
      metric: "distance",
      target: 50,
      starts_on: dates.start,
      ends_on: dates.end,
      visibility: "public",
      members: [owner, admin, viewer],
    },
    {
      n: 2,
      owner: admin,
      title: "10 Hari Aktif",
      description: "Selesaikan 10 aktivitas lari bulan ini.",
      metric: "activities",
      target: 10,
      starts_on: dates.start,
      ends_on: dates.end,
      visibility: "public",
      members: [admin, viewer, maintainer],
    },
    {
      n: 3,
      owner: maintainer,
      title: "Elevation Hunter",
      description: "Total 300 m elevation gain bulan ini.",
      metric: "elevation",
      target: 300,
      starts_on: dates.start,
      ends_on: dates.end,
      visibility: "public",
      members: [maintainer, owner],
    },
    {
      n: 4,
      owner: owner,
      title: "Private 100K",
      description: "Target pribadi. Tidak tampil ke komunitas.",
      metric: "distance",
      target: 100,
      starts_on: dates.start,
      ends_on: dates.end,
      visibility: "private",
      members: [owner],
    },
  ];

  const challenges = challengeDefs.map((def) => ({
    id: uuid("60000000", def.n),
    owner_id: def.owner.id,
    title: def.title,
    description: def.description,
    metric: def.metric,
    target: def.target,
    starts_on: def.starts_on,
    ends_on: def.ends_on,
    visibility: def.visibility,
    created_at: iso(dateAt(6, 9)),
    updated_at: iso(dateAt(6, 9)),
  }));

  const challengeParticipants = [];
  challengeDefs.forEach((def, idx) => {
    for (const member of def.members) {
      challengeParticipants.push({
        challenge_id: challenges[idx].id,
        user_id: member.id,
        joined_at: iso(dateAt(5, 9)),
      });
    }
  });

  const runnerProfiles = [
    {
      user_id: owner.id,
      bio: "Pace easy, finisher kumpul. Menikmati rute kota dan kopi setelah lari.",
      city: "Jakarta",
      weekly_goal_km: 30,
      preferred_unit: "km",
      visibility: "members",
      updated_at: iso(dateAt(10, 9)),
    },
    {
      user_id: admin.id,
      bio: "Long run di akhir pekan. Sedang mengejar 10K sub-60.",
      city: "Jakarta",
      weekly_goal_km: 25,
      preferred_unit: "km",
      visibility: "members",
      updated_at: iso(dateAt(10, 9)),
    },
    {
      user_id: maintainer.id,
      bio: "Sprint dan interval. Selalu cari rute baru.",
      city: "Tangerang",
      weekly_goal_km: 15,
      preferred_unit: "km",
      visibility: "members",
      updated_at: iso(dateAt(10, 9)),
    },
    {
      user_id: viewer.id,
      bio: "Lari untuk kesehatan mental. Suka sore hari di Monas.",
      city: "Depok",
      weekly_goal_km: 20,
      preferred_unit: "km",
      visibility: "members",
      updated_at: iso(dateAt(10, 9)),
    },
  ];

  return {
    runner_profiles: runnerProfiles,
    runner_routes: routes,
    runner_activities: activities,
    runner_activity_points: activityPoints,
    runner_posts: posts,
    runner_post_likes: likes,
    runner_post_comments: comments,
    runner_events: events,
    runner_event_participants: eventParticipants,
    runner_event_locations: [],
    runner_challenges: challenges,
    runner_challenge_participants: challengeParticipants,
    runner_seed_meta: { people: people.map((p) => p.id), initialized_at: new Date().toISOString() },
  };
}

export const RUNNER_FIXTURE_HELPERS = { haversineM, computeSplits, initials };
