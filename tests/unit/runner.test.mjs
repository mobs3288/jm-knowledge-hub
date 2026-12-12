// Unit tests for Runner geometry, canonical payloads, native adapter, and the
// static integration contract.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const require = createRequire(import.meta.url);

const Core = require(path.join(ROOT, "assets", "runner", "runner-core.js"));
const Contract = require(path.join(ROOT, "assets", "runner", "tracking-contract.js"));
const { NativeTrackingProvider } = require(path.join(ROOT, "assets", "runner", "native-provider.js"));
const { MockTrackingProvider } = require(path.join(ROOT, "assets", "runner", "mock-provider.js"));
const { BrowserTrackingProvider } = require(path.join(ROOT, "assets", "runner", "browser-provider.js"));
const { RunnerRealtime } = require(path.join(ROOT, "assets", "runner", "runner-realtime.js"));

test("haversine, formatting and pace helpers", () => {
  const d = Core.haversineM({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
  assert.ok(d > 111000 && d < 111300, `one degree latitude should be ~111.2 km, got ${d}`);
  assert.equal(Core.formatPace(300), "5:00");
  assert.equal(Core.formatPace(null), "—");
  assert.equal(Core.formatDuration(3661), "1:01:01");
  assert.equal(Core.formatDuration(61), "1:01");
  assert.equal(Core.formatDistance(5240), "5.24");
  assert.equal(Core.formatDistanceLabel(5000), "5.00 km");
  assert.equal(Core.uid("x").startsWith("x_"), true);
  assert.equal(Core.initials("Rafi Owner"), "RO");
});

test("summarizePoints computes distance, active pace, splits and elevation", () => {
  const points = [
    { seq: 0, lat: -6.1754, lng: 106.8272, altitudeM: 10, accuracyM: 6, t: 0 },
    { seq: 1, lat: -6.1804, lng: 106.8272, altitudeM: 14, accuracyM: 6, t: 300000 },
    { seq: 2, lat: -6.1854, lng: 106.8272, altitudeM: 11, accuracyM: 6, t: 600000 },
  ];
  const stats = Core.summarizePoints(points, { activityType: "run", durationMs: 600000 });
  assert.ok(stats.distanceM > 1100 && stats.distanceM < 1120, `distance ${stats.distanceM}`);
  assert.ok(stats.averagePaceSPerKm > 500 && stats.averagePaceSPerKm < 560);
  assert.equal(stats.splits.length, 2);
  assert.equal(stats.splits[0].km, 1);
  assert.equal(Boolean(stats.splits[1].partial), true);
  assert.ok(stats.bestPaceSPerKm > 0);
  assert.ok(stats.elevationGainM >= 3);
});

test("buildActivityPayload produces the canonical Supabase contract", () => {
  const session = {
    clientId: "run_unit_test_1234",
    userId: "00000000-0000-4000-8000-000000000001",
    provider: "browser",
    providerVersion: "browser-test",
    activityType: "run",
    title: "Unit Run",
    caption: "",
    visibility: "public",
    startedAt: new Date(Date.now() - 600000).toISOString(),
    finishedAt: new Date().toISOString(),
    activeMs: 600000,
    points: [
      { seq: 0, lat: -6.1754, lng: 106.8272, accuracyM: 6, t: 0, recordedAt: new Date().toISOString() },
      { seq: 1, lat: -6.1854, lng: 106.8272, accuracyM: 6, t: 600000, recordedAt: new Date().toISOString() },
    ],
  };
  const activity = Contract.buildActivityPayload(session);
  assert.equal(activity.client_id, "run_unit_test_1234");
  assert.equal(activity.source, "browser");
  assert.equal(activity.activity_type, "run");
  assert.ok(activity.distance_m > 1000);
  assert.equal(activity.gps_point_count, 2);
  assert.equal(activity.route_geojson.type, "LineString");
  assert.equal(activity.route_geojson.coordinates[0].length, 2);
  assert.equal(activity.visibility, "public");
  assert.equal(activity.duration_s, 600);
  assert.ok(activity.avg_pace_s_per_km > 0);
});

test("native bridge validation fails closed", () => {
  assert.equal(Contract.validateNativeBridge(null).valid, false);
  assert.equal(Contract.validateNativeBridge({}).valid, false);
  const partial = { bridgeVersion: 1, nativeTracking: true, getStatus: () => ({}) };
  const check = Contract.validateNativeBridge(partial);
  assert.equal(check.valid, false);
  assert.ok(check.missing.includes("startSession"));
});

test("native adapter maps start, pause, resume and finish to the bridge", async () => {
  const calls = [];
  let active = null;
  let paused = false;
  const bridge = {
    bridgeVersion: 1,
    nativeTracking: true,
    platform: "android",
    appVersion: "test",
    capabilities: {
      backgroundGps: true,
      screenOff: true,
      offlinePersistence: true,
      nativeSessionRecovery: true,
      pauseResume: true,
      foregroundService: true,
    },
    async getStatus() {
      return {
        bridgeVersion: 1,
        nativeTracking: true,
        capabilities: this.capabilities,
        activeSession: active,
      };
    },
    async startSession(options) {
      calls.push(["start", options]);
      active = {
        sessionId: "native_unit_1",
        clientId: options.clientId,
        userId: options.userId,
        status: "recording",
        startedAt: new Date(Date.now() - 600000).toISOString(),
        activeMs: 600000,
        distanceM: 1000,
        gpsState: "active",
      };
      return { session: active };
    },
    async getSession() {
      return {
        session: active,
        points: [
          { seq: 0, lat: -6.1754, lng: 106.8272, accuracyM: 6, t: 0 },
          { seq: 1, lat: -6.1854, lng: 106.8272, accuracyM: 6, t: 600000 },
        ],
      };
    },
    async getPoints() {
      return { points: [], hasMore: false };
    },
    async pauseSession() {
      calls.push(["pause"]);
      paused = true;
      active = { ...active, status: "paused", activeMs: 600000 };
      return { session: active };
    },
    async resumeSession() {
      calls.push(["resume"]);
      paused = false;
      active = { ...active, status: "recording", activeMs: 650000 };
      return { session: active };
    },
    async finishSession() {
      calls.push(["finish"]);
      return {
        activity: {
          client_id: active.clientId,
          source: "native",
          activity_type: "run",
          title: "Native Unit",
          started_at: active.startedAt,
          finished_at: new Date().toISOString(),
          duration_s: 650,
          elapsed_s: 660,
          distance_m: 1080,
          visibility: "public",
          gps_point_count: 2,
        },
        points: [
          { seq: 0, lat: -6.1754, lng: 106.8272, accuracy_m: 6, t_ms: 0 },
          { seq: 1, lat: -6.1854, lng: 106.8272, accuracy_m: 6, t_ms: 650000 },
        ],
        syncOwner: "web",
      };
    },
    async cancelSession() { calls.push(["cancel"]); active = null; return { ok: true }; },
    async getPendingActivities() { return { activities: [] }; },
    async acknowledgeActivitySync() { calls.push(["ack"]); return { ok: true }; },
  };
  globalThis.JetroNativeTracking = bridge;
  const provider = new NativeTrackingProvider();
  const availability = await provider.isAvailable();
  assert.equal(availability.available, true);
  assert.equal(availability.capabilities.backgroundGps, true);

  const snapshot = await provider.start({
    clientId: "run_native_unit_1234",
    userId: "user-1",
    activityType: "run",
  });
  assert.equal(snapshot.provider, "native");
  assert.equal(snapshot.id, "native_unit_1");
  assert.equal(snapshot.points.length, 2);

  await provider.pause();
  assert.equal(paused, true);
  await provider.resume();
  assert.equal(paused, false);
  const finished = await provider.finish();
  assert.equal(finished.status, "finished");
  assert.equal(finished.finalizedActivity.source, "native");
  assert.equal(finished.finalizedActivity.client_id, "run_native_unit_1234");
  assert.equal(finished.syncOwner, "web");
  assert.ok(calls.some(([name]) => name === "start"));
  assert.ok(calls.some(([name]) => name === "finish"));
  provider.destroy();

  const ackProvider = new NativeTrackingProvider();
  const acked = await ackProvider.acknowledgeActivitySync("run_native_unit_1234", "cloud-1", new Date().toISOString());
  assert.equal(acked, true);
  assert.ok(calls.some(([name]) => name === "ack"));
  ackProvider.destroy();
  delete globalThis.JetroNativeTracking;
});

test("native adapter does not invent a session without a bridge", async () => {
  delete globalThis.JetroNativeTracking;
  const provider = new NativeTrackingProvider();
  const availability = await provider.isAvailable();
  assert.equal(availability.available, false);
  assert.equal(availability.code, Contract.ERROR_CODES.BRIDGE_INVALID);
  await assert.rejects(
    () => provider.start({ clientId: "run_missing_1234", userId: "u", activityType: "run" }),
    (error) => error.code === Contract.ERROR_CODES.BRIDGE_INVALID
  );
  provider.destroy();
});

test("realtime module joins the event topic and falls back locally", () => {
  const realEnv = globalThis.__JM_ENV__;
  const realWebSocket = globalThis.WebSocket;
  const realStorage = globalThis.localStorage;
  const sockets = [];
  const sent = [];
  const statuses = [];
  const changes = [];

  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(name, handler) {
      this.listeners.set(name, handler);
    }
    send(message) {
      sent.push(JSON.parse(message));
    }
    close() {
      this.readyState = 3;
    }
    fire(name, data) {
      const handler = this.listeners.get(name);
      if (handler) handler(data);
    }
  }

  globalThis.__JM_ENV__ = { env: "production", supabaseUrl: "https://demo.supabase.co", supabaseKey: "anon" };
  globalThis.WebSocket = FakeSocket;
  globalThis.localStorage = { getItem: () => JSON.stringify({ access_token: "access-token" }) };
  try {
    const realtime = new RunnerRealtime({
      table: "runner_event_locations",
      filter: "event_id=eq.abc",
      onChange: (payload) => changes.push(payload),
      onStatus: (status) => statuses.push(status),
    });
    assert.equal(realtime.connect(), true);
    assert.equal(sockets.length, 1);
    assert.match(sockets[0].url, /wss:\/\/demo\.supabase\.co\/realtime\/v1\/websocket/);
    sockets[0].fire("open");
    const join = sent.find((msg) => msg.event === "phx_join");
    assert.ok(join);
    assert.equal(join.payload.access_token, "access-token");
    assert.equal(join.payload.config.postgres_changes[0].table, "runner_event_locations");
    assert.equal(join.payload.config.postgres_changes[0].filter, "event_id=eq.abc");
    sockets[0].fire("message", {
      data: JSON.stringify({ event: "phx_reply", topic: realtime.topic, payload: { status: "ok" } }),
    });
    assert.ok(statuses.includes("live"));
    sockets[0].fire("message", {
      data: JSON.stringify({ event: "postgres_changes", payload: { data: { type: "UPDATE" } } }),
    });
    assert.equal(changes.length, 1);
    realtime.disconnect();
  } finally {
    globalThis.__JM_ENV__ = realEnv;
    globalThis.WebSocket = realWebSocket;
    globalThis.localStorage = realStorage;
  }

  globalThis.__JM_ENV__ = { env: "local" };
  try {
    const local = new RunnerRealtime({ table: "runner_event_locations" });
    assert.equal(local.connect(), false);
  } finally {
    globalThis.__JM_ENV__ = realEnv;
  }
});

test("mock provider is blocked in production", async () => {
  globalThis.__JM_ENV__ = { env: "production" };
  const provider = new MockTrackingProvider();
  const availability = await provider.isAvailable();
  assert.equal(availability.available, false);
  assert.match(availability.reason, /production/i);
  provider.destroy();
  globalThis.__JM_ENV__ = { env: "local" };
});

test("browser provider records, pauses, resumes and finishes with Geolocation", async () => {
  const realNow = Date.now;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let now = 1700000000000;
  let handlers = null;
  let cleared = false;
  const fakeGeolocation = {
    watchPosition(success, error) {
      handlers = { success, error };
      return 42;
    },
    clearWatch(id) {
      assert.equal(id, 42);
      cleared = true;
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { geolocation: fakeGeolocation },
  });
  globalThis.location = { protocol: "http:", hostname: "localhost" };
  globalThis.isSecureContext = true;
  Date.now = () => now;

  let provider;
  try {
    provider = new BrowserTrackingProvider();
    const availability = await provider.isAvailable();
    assert.equal(availability.available, true);
    assert.equal(availability.permission, "unknown");

    const started = await provider.start({ userId: "u-browser", activityType: "run" });
    assert.equal(started.status, "recording");
    assert.ok(handlers);

    now += 1000;
    handlers.success({
      coords: { latitude: -6.1754, longitude: 106.8272, accuracy: 8, altitude: 10, speed: 2.5, heading: 90 },
      timestamp: now,
    });
    assert.equal(provider.getSnapshot().points.length, 1);

    now += 30000;
    handlers.success({
      coords: { latitude: -6.1760, longitude: 106.8272, accuracy: 8, altitude: 10, speed: 2.5, heading: 90 },
      timestamp: now,
    });
    const afterTwo = provider.getSnapshot();
    assert.equal(afterTwo.points.length, 2);
    assert.ok(afterTwo.distanceM > 50, `distance ${afterTwo.distanceM}`);

    await provider.pause();
    const paused = provider.getSnapshot();
    assert.equal(paused.status, "paused");
    now += 5000;
    handlers.success({
      coords: { latitude: -6.1766, longitude: 106.8272, accuracy: 8, altitude: 10, speed: 2.5, heading: 90 },
      timestamp: now,
    });
    assert.equal(provider.getSnapshot().points.length, 2, "paused points must not be recorded");

    await provider.resume();
    now += 1000;
    handlers.success({
      coords: { latitude: -6.1767, longitude: 106.8272, accuracy: 8, altitude: 10, speed: 2.5, heading: 90 },
      timestamp: now,
    });
    assert.equal(provider.getSnapshot().points.length, 3, "first point after resume is accepted");

    const finished = await provider.finish();
    assert.equal(finished.status, "finished");
    assert.ok(finished.activeMs >= 31000, `activeMs ${finished.activeMs}`);
    assert.equal(cleared, true);
  } finally {
    if (provider) provider.destroy();
    Date.now = realNow;
    delete globalThis.location;
    delete globalThis.isSecureContext;
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else delete globalThis.navigator;
  }
});

test("static integration contains tables, RPCs, RLS and bridge docs", () => {
  const sql = fs.readFileSync(path.join(ROOT, "migration", "35_runner.sql"), "utf8");
  for (const table of [
    "runner_profiles", "runner_activities", "runner_activity_points", "runner_routes",
    "runner_posts", "runner_post_likes", "runner_post_comments", "runner_events",
    "runner_event_participants", "runner_challenges", "runner_challenge_participants",
  ]) {
    assert.ok(sql.includes(`public.${table}`), `missing table ${table}`);
  }
  for (const rpc of [
    "runner_profile", "runner_activity_save", "runner_activity_list",
    "runner_activity_detail", "runner_activity_delete", "runner_feed",
    "runner_feed_action", "runner_routes", "runner_events", "runner_challenges",
    "runner_leaderboard",
  ]) {
    assert.ok(sql.includes(`function public.${rpc}(`), `missing RPC ${rpc}`);
  }
  assert.ok(sql.includes("enable row level security"));
  assert.ok(sql.includes("Mock tracking hanya tersedia di lingkungan lokal"));
  assert.ok(sql.includes("grant execute on function public.runner_activity_save"));
  const shareSql = fs.readFileSync(path.join(ROOT, "migration", "36_runner_public_share.sql"), "utf8");
  assert.ok(shareSql.includes("public.runner_activity_share"));
  assert.ok(shareSql.includes("public.runner_public_activity"));
  assert.ok(shareSql.includes("public_token"));
  assert.ok(shareSql.includes("to anon, authenticated"));
  const eventLiveSql = fs.readFileSync(path.join(ROOT, "migration", "37_runner_event_live.sql"), "utf8");
  assert.ok(eventLiveSql.includes("public.runner_event_locations"));
  assert.ok(eventLiveSql.includes("public.runner_event_detail"));
  assert.ok(eventLiveSql.includes("supabase_realtime"));

  const page = fs.readFileSync(path.join(ROOT, "src", "pages", "runner.html"), "utf8");
  assert.ok(page.includes("components/sidebar.html"));
  assert.ok(page.includes("components/topbar.html"));
  assert.ok(page.includes("runner-core.js"));
  assert.ok(page.includes("native-provider.js"));
  assert.ok(page.includes("runner-realtime.js"));
  assert.ok(page.includes("only light"));

  const recordView = fs.readFileSync(path.join(ROOT, "assets", "runner", "runner-app.js"), "utf8");
  assert.ok(recordView.includes('id="rnStartMap"'), "record setup must preview the starting location");
  assert.ok(recordView.includes('id="rnStartLocLine"'), "record setup must show location readiness");
  assert.ok(recordView.includes('id="rnStartBtn"'), "record start button must be gated by the location check");
  const runnerRuntime = fs.readFileSync(path.join(ROOT, "src", "js", "runner.js"), "utf8");
  assert.ok(runnerRuntime.includes("ensureRecordLocation"), "start must wait for the first GPS fix");
  assert.ok(runnerRuntime.includes("recordLocationStatus"), "record setup must track location acquisition state");
  assert.ok(runnerRuntime.includes("mapFollowPauseUntil"), "live map must follow the runner's current position");
  const mapRuntime = fs.readFileSync(path.join(ROOT, "assets", "runner", "runner-map.js"), "utf8");
  assert.ok(mapRuntime.includes("showLocate"), "preview maps can hide the duplicate locate control");

  const bridgeDoc = fs.readFileSync(path.join(ROOT, "docs", "runner", "TRACKING-BRIDGE.md"), "utf8");
  for (const method of [
    "getStatus", "startSession", "pauseSession", "resumeSession", "finishSession",
    "cancelSession", "getSession", "getPoints", "getPendingActivities",
    "acknowledgeActivitySync",
  ]) {
    assert.ok(bridgeDoc.includes(method), `bridge doc must document ${method}`);
  }
  const mobilePrompt = fs.readFileSync(path.join(ROOT, "docs", "runner", "MOBILE-DEVELOPER-PROMPT.md"), "utf8");
  assert.ok(mobilePrompt.includes("window.JetroNativeTracking"));
  assert.ok(mobilePrompt.includes("syncOwner"));
  assert.ok(mobilePrompt.includes("client_id"));
  assert.ok(mobilePrompt.includes("https://github.com/mobs3288/jm-knowledge-hub"));

  const assets = fs.readdirSync(path.join(ROOT, "assets", "runner")).join("\n");
  assert.equal(/service_role/i.test(assets), false, "no service-role key in runner assets");
});
