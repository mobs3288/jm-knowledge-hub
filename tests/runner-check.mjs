// Feature check: Jetro Runner web surface + local Supabase simulation.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createLocalServer } from "../scripts/local_server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(__dirname);
const DIST = path.join(ROOT, "dist");

if (!fs.existsSync(path.join(DIST, "runner.html"))) {
  const env = { ...process.env, APP_ENV: "local" };
  delete env.SUPABASE_URL;
  delete env.SUPABASE_ANON_KEY;
  execFileSync("python", ["build.py", "--env", "local"], { cwd: ROOT, stdio: "ignore", env });
}

const page = fs.readFileSync(path.join(DIST, "runner.html"), "utf8");
const sharePage = fs.readFileSync(path.join(DIST, "runner-share.html"), "utf8");
for (const marker of [
  "id=\"rsMap\"",
  "id=\"rsReplayToggle\"",
  "assets/runner/runner-data.js",
  "assets/runner/runner-map.js",
]) {
  assert.ok(sharePage.includes(marker), `runner-share.html must include ${marker}`);
}
for (const marker of [
  "id=\"rnLoginForm\"",
  "assets/runner/runner-core.js",
  "assets/runner/tracking-contract.js",
  "assets/runner/browser-provider.js",
  "assets/runner/mock-provider.js",
  "assets/runner/native-provider.js",
  "assets/runner/tracking-session.js",
  "assets/runner/runner-data.js",
  "assets/runner/runner-map.js",
  "assets/runner/runner-realtime.js",
  "assets/runner/runner-share-card.js",
  "assets/runner/runner-app.js",
]) {
  assert.ok(page.includes(marker), `runner.html must include ${marker}`);
}
const recordView = fs.readFileSync(path.join(DIST, "assets", "runner", "runner-app.js"), "utf8");
assert.ok(recordView.includes("rnStartForm"), "runner-app.js must render the start form");
assert.ok(recordView.includes("rnStartMap"), "runner-app.js must preview the starting location");
assert.ok(recordView.includes("rnStartBtn"), "runner-app.js must gate the start button on location");
const runnerRuntime = fs.readFileSync(path.join(ROOT, "src", "js", "runner.js"), "utf8");
assert.ok(runnerRuntime.includes("ensureRecordLocation"), "start must wait for a GPS fix");
assert.ok(runnerRuntime.includes("recordLocation"), "record setup must track the starting location");
for (const forbidden of ["service_role", "SUPABASE_SERVICE_ROLE_KEY"]) {
  assert.equal(page.includes(forbidden), false, `runner.html must not contain ${forbidden}`);
}
const sql = fs.readFileSync(path.join(ROOT, "migration", "35_runner.sql"), "utf8");
assert.ok(sql.includes("enable row level security"));
assert.ok(sql.includes("runner_activity_save"));
assert.ok(sql.includes("Mock tracking hanya tersedia di lingkungan lokal"));
for (const table of [
  "runner_activities",
  "runner_activity_points",
  "runner_routes",
  "runner_posts",
  "runner_post_likes",
  "runner_post_comments",
  "runner_events",
  "runner_event_participants",
  "runner_challenges",
  "runner_challenge_participants",
  "runner_profiles",
]) {
  assert.ok(sql.includes(`public.${table}`), `migration must define ${table}`);
}
for (const doc of ["ARCHITECTURE.md", "DATABASE.md", "TRACKING-BRIDGE.md", "NATIVE-INTEGRATION.md", "API-CONTRACTS.md", "TESTING.md", "LIMITATIONS.md", "MOBILE-DEVELOPER-PROMPT.md"]) {
  assert.ok(fs.existsSync(path.join(ROOT, "docs", "runner", doc)), `docs/runner/${doc} must exist`);
}
assert.ok(fs.readFileSync(path.join(ROOT, "docs", "runner", "TRACKING-BRIDGE.md"), "utf8").includes("startSession"));
assert.ok(fs.readFileSync(path.join(ROOT, "docs", "runner", "TRACKING-BRIDGE.md"), "utf8").includes("acknowledgeActivitySync"));
const sqlShare = fs.readFileSync(path.join(ROOT, "migration", "36_runner_public_share.sql"), "utf8");
assert.ok(sqlShare.includes("runner_activity_share"));
assert.ok(sqlShare.includes("runner_public_activity"));
assert.ok(sqlShare.includes("grant execute on function public.runner_public_activity(text) to anon"));
assert.ok(sharePage.includes('content="noindex, nofollow, noarchive, nosnippet"'));
const sqlEventLive = fs.readFileSync(path.join(ROOT, "migration", "37_runner_event_live.sql"), "utf8");
assert.ok(sqlEventLive.includes("runner_event_locations"));
assert.ok(sqlEventLive.includes("runner_event_detail"));
assert.ok(sqlEventLive.includes("supabase_realtime"));

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log("ok  ", name);
  passed += 1;
}

const tmpDb = path.join(os.tmpdir(), `runner-check-${Date.now()}.json`);
const { server } = createLocalServer({ dbPath: tmpDb, root: DIST });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function api(p, options = {}, token = "") {
  const headers = { apikey: "local-dev-anon-key", "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(base + p, { ...options, headers });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  return { status: response.status, ok: response.ok, data, text };
}

async function login(email) {
  const result = await api("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password: "localdev123" }),
  });
  assert.equal(result.status, 200, `login ${email}: ${result.text}`);
  return result.data.access_token;
}

const rpc = (name, body, token) => api(`/rest/v1/rpc/${name}`, {
  method: "POST",
  body: JSON.stringify(body || {}),
}, token);

try {
  await test("runner page and docs are deployable and honest about native", async () => {
    const response = await fetch(base + "/runner.html");
    assert.equal(response.status, 200);
    assert.ok(!page.includes("window.JetroNativeTracking ="), "page must not define a fake bridge");
  });

  await test("pending users cannot read or write runner data", async () => {
    const token = await login("pending@local.test");
    assert.equal((await rpc("runner_profile", { p_action: "get", p_payload: {} }, token)).status, 403);
    assert.equal((await rpc("runner_activity_save", {
      p_activity: { client_id: "pending_test_001", source: "browser", started_at: new Date().toISOString() },
      p_points: [],
    }, token)).status, 403);
  });

  const viewer = await login("viewer@local.test");
  let activityId = null;
  let activityClient = `runner_check_${Date.now()}`;

  await test("profile, activity list and detail load for an approved member", async () => {
    const profile = await rpc("runner_profile", { p_action: "get", p_payload: {} }, viewer);
    assert.equal(profile.status, 200);
    assert.ok(profile.data.profile.display_name.includes("Dewi"));
    assert.ok(Array.isArray(profile.data.weekly));
    const list = await rpc("runner_activity_list", { p_limit: 5 }, viewer);
    assert.equal(list.status, 200);
    assert.ok(list.data.rows.length >= 1);
    const detail = await rpc("runner_activity_detail", { p_id: list.data.rows[0].id }, viewer);
    assert.equal(detail.status, 200);
    assert.ok(detail.data.activity.title);
  });

  await test("activity save is idempotent and replaces points", async () => {
    const started = new Date(Date.now() - 600000).toISOString();
    const payload = {
      p_activity: {
        client_id: activityClient,
        source: "browser",
        activity_type: "run",
        title: "Runner Check",
        started_at: started,
        finished_at: new Date().toISOString(),
        duration_s: 600,
        elapsed_s: 620,
        distance_m: 2400,
        avg_pace_s_per_km: 250,
        visibility: "public",
        route_geojson: { type: "LineString", coordinates: [[106.8272, -6.1754], [106.8282, -6.1764]] },
        splits: [],
      },
      p_points: [
        { seq: 0, lat: -6.1754, lng: 106.8272, accuracy_m: 8, recorded_at: started, t_ms: 0 },
        { seq: 1, lat: -6.1764, lng: 106.8282, accuracy_m: 8, recorded_at: new Date().toISOString(), t_ms: 600000 },
      ],
    };
    const first = await rpc("runner_activity_save", payload, viewer);
    assert.equal(first.status, 200);
    assert.equal(first.data.created, true);
    assert.equal(first.data.points_saved, 2);
    activityId = first.data.activity_id;
    const second = await rpc("runner_activity_save", {
      ...payload,
      p_activity: { ...payload.p_activity, title: "Runner Check 2", visibility: "public" },
      p_points: [],
    }, viewer);
    assert.equal(second.status, 200);
    assert.equal(second.data.activity_id, activityId);
    assert.equal(second.data.created, false);
    assert.equal(second.data.points_saved, 0);
  });

  await test("a client_id cannot be hijacked by another user", async () => {
    const owner = await login("owner@local.test");
    const result = await rpc("runner_activity_save", {
      p_activity: { client_id: activityClient, source: "browser", started_at: new Date().toISOString() },
      p_points: [],
    }, owner);
    assert.equal(result.status, 409);
  });

  await test("public share token opens one activity without login and can be revoked", async () => {
    const enabled = await rpc("runner_activity_share", { p_action: "enable", p_id: activityId }, viewer);
    assert.equal(enabled.status, 200);
    assert.equal(enabled.data.enabled, true);
    assert.match(enabled.data.token, /^[a-f0-9]{32,80}$/);
    assert.ok(enabled.data.path.startsWith("runner-share.html?t="));

    const publicResult = await rpc("runner_public_activity", { p_token: enabled.data.token });
    assert.equal(publicResult.status, 200);
    assert.equal(publicResult.data.found, true);
    assert.equal(publicResult.data.activity.title, "Runner Check 2");
    assert.equal(publicResult.data.activity.author.name, "Dewi Viewer (Local)");
    assert.ok(publicResult.data.replay.length >= 1);
    assert.equal(JSON.stringify(publicResult.data).includes("user_id"), false);
    assert.equal(JSON.stringify(publicResult.data).includes("@local.test"), false);

    const status = await rpc("runner_activity_share", { p_action: "status", p_id: activityId }, viewer);
    assert.equal(status.data.enabled, true);

    const owner = await login("owner@local.test");
    const denied = await rpc("runner_activity_share", { p_action: "enable", p_id: activityId }, owner);
    assert.equal(denied.status, 403);

    const revoked = await rpc("runner_activity_share", { p_action: "disable", p_id: activityId }, viewer);
    assert.equal(revoked.status, 200);
    assert.equal(revoked.data.enabled, false);
    const gone = await rpc("runner_public_activity", { p_token: enabled.data.token });
    assert.equal(gone.data.found, false);
    const invalid = await rpc("runner_public_activity", { p_token: "not-a-token" });
    assert.equal(invalid.data.found, false);
  });

  await test("feed post, like, comment and delete work", async () => {
    const post = await rpc("runner_feed_action", {
      p_action: "post",
      p_payload: { activity_id: activityId, body: "Runner check post" },
    }, viewer);
    assert.equal(post.status, 200);
    const postId = post.data.post_id;
    const feed = await rpc("runner_feed", { p_limit: 20 }, viewer);
    assert.equal(feed.status, 200);
    assert.ok(feed.data.rows.some((row) => row.id === postId));
    const like = await rpc("runner_feed_action", { p_action: "like", p_payload: { post_id: postId } }, viewer);
    assert.equal(like.status, 200);
    assert.equal(like.data.liked, true);
    const comment = await rpc("runner_feed_action", {
      p_action: "comment",
      p_payload: { post_id: postId, body: "Mantap" },
    }, viewer);
    assert.equal(comment.status, 200);
    assert.equal(comment.data.comments, 1);
    const removed = await rpc("runner_feed_action", { p_action: "delete_post", p_payload: { post_id: postId } }, viewer);
    assert.equal(removed.status, 200);
  });

  await test("routes can be created, listed and read", async () => {
    const saved = await rpc("runner_routes", {
      p_action: "save",
      p_payload: {
        name: "Runner Check Route",
        description: "QA route",
        visibility: "public",
        waypoints: [
          { lat: -6.1754, lng: 106.8272 },
          { lat: -6.1764, lng: 106.8282 },
        ],
        path_geojson: { type: "LineString", coordinates: [[106.8272, -6.1754], [106.8282, -6.1764]] },
        distance_m: 150,
      },
    }, viewer);
    assert.equal(saved.status, 200);
    const listed = await rpc("runner_routes", { p_action: "list", p_payload: { q: "Runner Check" } }, viewer);
    assert.equal(listed.status, 200);
    assert.ok(listed.data.rows.some((row) => row.name === "Runner Check Route"));
    const detail = await rpc("runner_routes", { p_action: "detail", p_payload: { id: saved.data.route.id } }, viewer);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.route.waypoints.length, 2);
  });

  await test("events and challenges enforce join state and return display units", async () => {
    const events = await rpc("runner_events", { p_action: "list", p_payload: { scope: "upcoming" } }, viewer);
    assert.equal(events.status, 200);
    assert.ok(events.data.rows.length >= 1);
    const join = await rpc("runner_events", { p_action: "join", p_payload: { id: events.data.rows[0].id, status: "going" } }, viewer);
    assert.equal(join.status, 200);
    assert.equal(join.data.my_status, "going");
    const eventId = events.data.rows[0].id;
    const detail = await rpc("runner_event_detail", { p_id: eventId }, viewer);
    assert.equal(detail.status, 200);
    assert.ok(detail.data.event.title);
    assert.ok(Array.isArray(detail.data.participants));
    const shareLocation = await rpc("runner_event_locations", {
      p_action: "update",
      p_payload: { id: eventId, lat: -6.1754, lng: 106.8272, accuracy_m: 8 },
    }, viewer);
    assert.equal(shareLocation.status, 200);
    assert.equal(shareLocation.data.sharing, true);
    const live = await rpc("runner_event_locations", { p_action: "list", p_payload: { id: eventId } }, viewer);
    assert.equal(live.status, 200);
    assert.ok(live.data.rows.some((row) => row.is_me));
    const stopLocation = await rpc("runner_event_locations", { p_action: "stop", p_payload: { id: eventId } }, viewer);
    assert.equal(stopLocation.status, 200);
    assert.equal(stopLocation.data.sharing, false);
    const challenges = await rpc("runner_challenges", { p_action: "list", p_payload: { scope: "active" } }, viewer);
    assert.equal(challenges.status, 200);
    assert.ok(challenges.data.rows.length >= 1);
    const cjoin = await rpc("runner_challenges", { p_action: "join", p_payload: { id: challenges.data.rows[0].id } }, viewer);
    assert.equal(cjoin.status, 200);
    const lb = await rpc("runner_leaderboard", { p_metric: "distance", p_period: "week" }, viewer);
    assert.equal(lb.status, 200);
    assert.ok(lb.data.rows.length >= 1);
    assert.ok(lb.data.rows[0].value < 1000, "distance leaderboard must be in km, not metres");
  });

  await test("mock is explicitly local-only and production SQL rejects it", async () => {
    const result = await rpc("runner_activity_save", {
      p_activity: {
        client_id: `mock_check_${Date.now()}`,
        source: "mock",
        activity_type: "run",
        started_at: new Date().toISOString(),
        duration_s: 10,
        distance_m: 20,
        visibility: "private",
      },
      p_points: [],
    }, viewer);
    assert.equal(result.status, 200, "local simulator accepts mock");
    const productionGuard = /if v_source = 'mock' then[\s\S]*?raise exception/i.test(sql);
    assert.ok(productionGuard, "production migration must reject mock");
  });

  await test("activity delete removes points and linked posts", async () => {
    const deleted = await rpc("runner_activity_delete", { p_id: activityId }, viewer);
    assert.equal(deleted.status, 200);
    const detail = await rpc("runner_activity_detail", { p_id: activityId }, viewer);
    assert.equal(detail.status, 404);
  });
} finally {
  await new Promise((resolve) => server.close(resolve));
  try { fs.unlinkSync(tmpDb); } catch (e) { /* noop */ }
}

console.log(`\n${passed} runner checks passed.`);
