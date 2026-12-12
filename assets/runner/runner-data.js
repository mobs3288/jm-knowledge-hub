/* Supabase RPC adapter for Jetro Runner. Only the publishable/anon key is used. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.RunnerAPI = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  const ENV = root.__JM_ENV__ || {};
  const APP_ENV = ENV.env === "production" ? "production" : ENV.env === "local" ? "local" : "";
  const SB_URL = String(ENV.supabaseUrl || "").replace(/\/+$/, "");
  const SB_KEY = String(ENV.supabaseKey || "");
  const AUTH_KEY = "jmhub.auth";
  const TIMEOUT_MS = 25000;

  function isLocalHostUrl(url) {
    try {
      const u = new URL(String(url || ""), root.location ? root.location.origin : "http://127.0.0.1");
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

  function readAuth() {
    try { return JSON.parse(root.localStorage.getItem(AUTH_KEY) || "null"); } catch (e) { return null; }
  }

  function saveAuth(sess) {
    try { root.localStorage.setItem(AUTH_KEY, JSON.stringify(sess)); } catch (e) { /* noop */ }
  }

  function clearAuth() {
    try { root.localStorage.removeItem(AUTH_KEY); } catch (e) { /* noop */ }
  }

  async function fetchJson(path, options = {}, token = "") {
    const err = envError();
    if (err) throw new Error(err);
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
    const headers = {
      apikey: SB_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    if (token) headers.Authorization = "Bearer " + token;
    try {
      const response = await fetch(SB_URL + path, {
        ...options,
        headers,
        signal: controller ? controller.signal : undefined,
      });
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
      return { response, data, text };
    } catch (error) {
      if (error && error.name === "AbortError") {
        const timeoutError = new Error("Permintaan timeout. Periksa koneksi internet.");
        timeoutError.code = "TIMEOUT";
        throw timeoutError;
      }
      const netError = new Error(error.message || "Tidak dapat menghubungi server.");
      netError.code = "NETWORK";
      throw netError;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function refreshAuth(sess) {
    if (!sess || !sess.refresh_token) return false;
    try {
      const { response, data } = await fetchJson("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: JSON.stringify({ refresh_token: sess.refresh_token }),
      });
      if (!response.ok || !data) return false;
      sess.access_token = data.access_token;
      sess.refresh_token = data.refresh_token || sess.refresh_token;
      sess.expires_at = Date.now() + (Number(data.expires_in) || 3600) * 1000;
      saveAuth(sess);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function memberFetch(path, options = {}) {
    const sess = readAuth();
    if (!sess || !sess.access_token) {
      const error = new Error("Sesi berakhir. Silakan masuk lagi.");
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    if (Number(sess.expires_at || 0) <= Date.now() + 30000 && !(await refreshAuth(sess))) {
      const error = new Error("Sesi berakhir. Silakan masuk lagi.");
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    let result = await fetchJson(path, options, sess.access_token);
    if (result.response.status === 401) {
      if (!sess.refresh_token || !(await refreshAuth(sess))) {
        const error = new Error("Sesi berakhir. Silakan masuk lagi.");
        error.code = "AUTH_REQUIRED";
        throw error;
      }
      result = await fetchJson(path, options, sess.access_token);
    }
    return result;
  }

  async function rpc(name, body = {}) {
    const { response, data } = await memberFetch(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: "POST",
      body: JSON.stringify(body || {}),
    });
    if (!response.ok) {
      const message = (data && (data.message || data.error || data.msg)) ||
        `Permintaan gagal (${response.status}).`;
      const error = new Error(message);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function publicRpc(name, body = {}) {
    const { response, data } = await fetchJson(`/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: "POST",
      body: JSON.stringify(body || {}),
    });
    if (!response.ok) {
      const message = (data && (data.message || data.error || data.msg)) ||
        `Permintaan gagal (${response.status}).`;
      const error = new Error(message);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function getUser() {
    const { response, data } = await memberFetch("/auth/v1/user", { method: "GET" });
    if (!response.ok) {
      const error = new Error("Sesi tidak valid.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function login(email, password) {
    const { response, data } = await fetchJson("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) {
      const error = new Error(
        (data && (data.error_description || data.msg || data.message)) ||
        "Email atau password salah."
      );
      error.status = response.status;
      throw error;
    }
    const sess = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      started_at: Date.now(),
      email,
      uid: data.user && data.user.id ? data.user.id : "",
    };
    saveAuth(sess);
    return sess;
  }

  async function myProfile(uid) {
    if (!uid) return null;
    const { response, data } = await memberFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}&select=id,email,role,status,active,display_name,nickname,bidang`,
      { method: "GET" }
    );
    if (!response.ok) {
      const error = new Error((data && (data.message || data.error)) || "Profil tidak dapat dimuat.");
      error.status = response.status;
      throw error;
    }
    return Array.isArray(data) ? data[0] || null : null;
  }

  async function appFlags() {
    return rpc("get_app_flags", {});
  }

  function compactEmpty(value) {
    return value === "" || value === undefined ? null : value;
  }

  const profile = {
    get(userId) {
      return rpc("runner_profile", { p_action: "get", p_payload: userId ? { user_id: userId } : {} });
    },
    save(values) {
      return rpc("runner_profile", { p_action: "save", p_payload: values || {} });
    },
  };

  const activities = {
    save(activity, points) {
      return rpc("runner_activity_save", {
        p_activity: activity,
        p_points: Array.isArray(points) ? points : [],
      });
    },
    list(options = {}) {
      return rpc("runner_activity_list", {
        p_limit: options.limit || 30,
        p_before: compactEmpty(options.before),
        p_type: compactEmpty(options.type),
      });
    },
    detail(id) {
      return rpc("runner_activity_detail", { p_id: id });
    },
    remove(id) {
      return rpc("runner_activity_delete", { p_id: id });
    },
    share(id, action = "status") {
      return rpc("runner_activity_share", { p_action: action, p_id: id });
    },
    publicActivity(token) {
      return publicRpc("runner_public_activity", { p_token: token });
    },
  };

  const feed = {
    list(options = {}) {
      return rpc("runner_feed", {
        p_limit: options.limit || 20,
        p_before: compactEmpty(options.before),
      });
    },
    post(values) {
      return rpc("runner_feed_action", {
        p_action: "post",
        p_payload: {
          activity_id: values.activityId || null,
          route_id: values.routeId || null,
          title: values.title || "",
          body: values.body || "",
          visibility: values.visibility === "private" ? "private" : "public",
        },
      });
    },
    like(postId) {
      return rpc("runner_feed_action", { p_action: "like", p_payload: { post_id: postId } });
    },
    comment(postId, body) {
      return rpc("runner_feed_action", { p_action: "comment", p_payload: { post_id: postId, body } });
    },
    deletePost(postId) {
      return rpc("runner_feed_action", { p_action: "delete_post", p_payload: { post_id: postId } });
    },
  };

  function routePayload(values = {}) {
    return {
      id: values.id || null,
      name: values.name || "",
      description: values.description || "",
      waypoints: Array.isArray(values.waypoints) ? values.waypoints : [],
      path_geojson: values.path_geojson || values.pathGeoJSON || null,
      distance_m: Number(values.distance_m ?? values.distanceM ?? 0),
      elevation_gain_m: Number(values.elevation_gain_m ?? values.elevationGainM ?? 0),
      visibility: values.visibility === "private" ? "private" : "public",
    };
  }

  const routes = {
    list(options = {}) {
      return rpc("runner_routes", {
        p_action: "list",
        p_payload: { q: options.q || "", limit: options.limit || 30 },
      });
    },
    detail(id) {
      return rpc("runner_routes", { p_action: "detail", p_payload: { id } });
    },
    save(values) {
      return rpc("runner_routes", { p_action: "save", p_payload: routePayload(values) });
    },
    remove(id) {
      return rpc("runner_routes", { p_action: "delete", p_payload: { id } });
    },
  };

  function eventPayload(values = {}) {
    return {
      id: values.id || null,
      title: values.title || "",
      description: values.description || "",
      event_type: values.event_type || values.eventType || "group_run",
      meet_lat: values.meet_lat ?? values.meetLat ?? null,
      meet_lng: values.meet_lng ?? values.meetLng ?? null,
      meet_label: values.meet_label || values.meetLabel || "",
      starts_at: values.starts_at || values.startsAt || "",
      ends_at: values.ends_at || values.endsAt || "",
      distance_m: Number(values.distance_m ?? values.distanceM ?? 0),
      route_id: values.route_id || values.routeId || null,
      capacity: Number(values.capacity || 0),
      visibility: values.visibility === "private" ? "private" : "public",
    };
  }

  const events = {
    list(scope = "upcoming") {
      return rpc("runner_events", { p_action: "list", p_payload: { scope } });
    },
    detail(id) {
      return rpc("runner_event_detail", { p_id: id });
    },
    save(values) {
      return rpc("runner_events", { p_action: "save", p_payload: eventPayload(values) });
    },
    join(id, status = "going") {
      return rpc("runner_events", { p_action: "join", p_payload: { id, status } });
    },
    liveList(id) {
      return rpc("runner_event_locations", { p_action: "list", p_payload: { id } });
    },
    shareLocation(id, point) {
      return rpc("runner_event_locations", {
        p_action: "update",
        p_payload: {
          id,
          lat: point.lat,
          lng: point.lng,
          accuracy_m: point.accuracyM ?? point.accuracy_m ?? null,
          heading: point.heading ?? null,
        },
      });
    },
    stopSharing(id) {
      return rpc("runner_event_locations", { p_action: "stop", p_payload: { id } });
    },
  };

  function challengePayload(values = {}) {
    return {
      id: values.id || null,
      title: values.title || "",
      description: values.description || "",
      metric: values.metric || "distance",
      target: Number(values.target || 0),
      starts_on: values.starts_on || values.startsOn || "",
      ends_on: values.ends_on || values.endsOn || "",
      visibility: values.visibility === "private" ? "private" : "public",
    };
  }

  const challenges = {
    list(scope = "active") {
      return rpc("runner_challenges", { p_action: "list", p_payload: { scope } });
    },
    save(values) {
      return rpc("runner_challenges", { p_action: "save", p_payload: challengePayload(values) });
    },
    join(id) {
      return rpc("runner_challenges", { p_action: "join", p_payload: { id } });
    },
    leave(id) {
      return rpc("runner_challenges", { p_action: "leave", p_payload: { id } });
    },
  };

  function leaderboard(metric = "distance", period = "week", limit = 20) {
    return rpc("runner_leaderboard", {
      p_metric: metric,
      p_period: period,
      p_limit: limit,
    });
  }

  return {
    env: APP_ENV,
    url: SB_URL,
    configured: !envError(),
    envError,
    auth: { read: readAuth, save: saveAuth, clear: clearAuth, refresh: refreshAuth, user: getUser, login },
    requestFull: memberFetch,
    account: { profile: myProfile },
    flags: appFlags,
    rpc,
    publicRpc,
    profile,
    activities,
    feed,
    routes,
    events,
    challenges,
    leaderboard,
  };
});
