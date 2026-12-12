# Jetro Runner — API and Data Contracts

This document is the contract between:

- the Runner web UI (`assets/runner/*`),
- the local Supabase simulator (`scripts/local_runner.mjs`),
- the production Supabase RPCs (`migration/35_runner.sql`),
- the native app that will submit finalized activities.

All requests go through the Supabase REST RPC endpoint:

```http
POST {SUPABASE_URL}/rest/v1/rpc/{function_name}
apikey: {SUPABASE_ANON_KEY}
Authorization: Bearer {user access token}
Content-Type: application/json
```

The web app never uses the service-role key. No runner function accepts a
`user_id` for writes; the server uses `auth.uid()`.

> JSON shown below is logical JSON. Key order is irrelevant. Timestamps are
> ISO-8601 UTC. Distances are metres unless a field says otherwise.

---

## 1. Canonical objects

### 1.1 GPS point

```json
{
  "seq": 0,
  "lat": -6.175392,
  "lng": 106.827153,
  "altitude_m": 12.4,
  "accuracy_m": 6.8,
  "speed_mps": 2.81,
  "heading": 88.2,
  "recorded_at": "2026-12-12T06:00:01.000Z",
  "t_ms": 1000
}
```

- `seq` unique per activity, ascending from 0.
- `t_ms` active milliseconds since start, excluding pauses.
- `route_geojson` coordinates are `[lng, lat]`.

### 1.2 Activity payload (client → `runner_activity_save`)

```json
{
  "client_id": "run_01J9Z8K2M4",
  "source": "browser",
  "provider_version": "browser-1.0.0",
  "activity_type": "run",
  "title": "Morning Run",
  "caption": "",
  "started_at": "2026-12-12T06:00:00.000Z",
  "finished_at": "2026-12-12T06:42:11.000Z",
  "duration_s": 2411,
  "elapsed_s": 2531,
  "distance_m": 8123.4,
  "avg_pace_s_per_km": 296.7,
  "best_pace_s_per_km": 270.1,
  "calories": 640,
  "elevation_gain_m": 42.5,
  "start_lat": -6.175392,
  "start_lng": 106.827153,
  "end_lat": -6.175511,
  "end_lng": 106.827090,
  "route_geojson": {
    "type": "LineString",
    "coordinates": [[106.827153, -6.175392], [106.827090, -6.175511]]
  },
  "splits": [
    { "km": 1, "duration_s": 292, "pace_s_per_km": 292, "elevation_m": 4.1 }
  ],
  "gps_point_count": 2411,
  "visibility": "public"
}
```

### 1.3 Activity summary (server → client)

```json
{
  "id": "uuid",
  "client_id": "run_01J9Z8K2M4",
  "user_id": "uuid",
  "name": "Dewi Viewer",
  "source": "browser",
  "activity_type": "run",
  "title": "Morning Run",
  "started_at": "2026-12-12T06:00:00.000Z",
  "finished_at": "2026-12-12T06:42:11.000Z",
  "distance_m": 8123.4,
  "duration_s": 2411,
  "elapsed_s": 2531,
  "avg_pace_s_per_km": 296.7,
  "best_pace_s_per_km": 270.1,
  "elevation_gain_m": 42.5,
  "calories": 640,
  "visibility": "public",
  "route_geojson": { "type": "LineString", "coordinates": [] },
  "splits": [],
  "gps_point_count": 2411,
  "post_id": null
}
```

`post_id` is the community post linked to this activity, if any.

### 1.4 Post

```json
{
  "id": "uuid",
  "user_id": "uuid",
  "name": "Dewi Viewer",
  "kind": "activity",
  "title": "",
  "body": "Legs felt good today.",
  "created_at": "2026-12-12T08:00:00.000Z",
  "activity": { "…": "activity summary" },
  "route": null,
  "likes": 4,
  "liked": true,
  "comments": 2,
  "comments_preview": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "name": "Budi Maintainer",
      "body": "Nice pace!",
      "created_at": "2026-12-12T08:05:00.000Z"
    }
  ],
  "can_delete": false
}
```

`activity` and `route` may be `null`. Private activities cannot be attached to
public posts.

### 1.5 Event

```json
{
  "id": "uuid",
  "host_id": "uuid",
  "host_name": "Rafi Owner",
  "title": "Senin Morning Run",
  "description": "Easy 5K around Monas.",
  "event_type": "group_run",
  "meet_lat": -6.1754,
  "meet_lng": 106.8272,
  "meet_label": "Monas, Jakarta Pusat",
  "starts_at": "2026-12-14T06:00:00.000Z",
  "ends_at": "2026-12-14T07:30:00.000Z",
  "distance_m": 5000,
  "route_id": null,
  "capacity": 30,
  "visibility": "public",
  "status": "scheduled",
  "participants": 5,
  "going": 4,
  "joined": true,
  "my_status": "going"
}
```

### 1.6 Challenge

```json
{
  "id": "uuid",
  "owner_id": "uuid",
  "owner_name": "Rafi Owner",
  "title": "Road to 50K",
  "description": "Kumpulkan 50 km bulan ini.",
  "metric": "distance",
  "target": 50,
  "starts_on": "2026-12-01",
  "ends_on": "2026-12-31",
  "visibility": "public",
  "participants": 8,
  "joined": true,
  "my_progress": 12.4,
  "days_left": 19
}
```

`metric` is one of `distance` (km), `duration` (hours), `activities` (count),
`elevation` (metres). `my_progress` uses that unit.

### 1.7 Profile

```json
{
  "user_id": "uuid",
  "display_name": "Dewi Viewer",
  "nickname": "Dewi",
  "role": "viewer",
  "bidang": "Pengembangan Bisnis",
  "bio": "Suka lari pagi.",
  "city": "Jakarta",
  "weekly_goal_km": 20,
  "preferred_unit": "km",
  "visibility": "members",
  "is_me": true
}
```

---

## 2. RPCs

### 2.1 `runner_profile(p_action text, p_payload jsonb)`

Actions:

**`get`**

```json
{ "p_action": "get", "p_payload": { "user_id": "optional-uuid" } }
```

Returns:

```json
{
  "profile": { "…": "profile object" },
  "stats": {
    "week_distance_m": 12400,
    "week_duration_s": 4500,
    "week_activities": 3,
    "month_distance_m": 48000,
    "total_activities": 27,
    "total_distance_m": 214000,
    "streak_days": 4,
    "best_pace_s_per_km": 268.0
  },
  "weekly": [
    { "date": "2026-12-06", "distance_m": 0, "duration_s": 0 }
  ],
  "recent": [ { "…": "activity summary" } ]
}
```

- Private profiles return basic identity and zeroed stats to other members.
- `weekly` always has 7 entries, oldest → newest, Jakarta calendar days.
- Stats count the owner's activities; for other members, only public ones.

**`save`**

```json
{
  "p_action": "save",
  "p_payload": {
    "bio": "Suka lari pagi.",
    "city": "Jakarta",
    "weekly_goal_km": 20,
    "preferred_unit": "km",
    "visibility": "members"
  }
}
```

Returns `{ "profile": { … } }`.

---

### 2.2 `runner_activity_save(p_activity jsonb, p_points jsonb)`

Idempotent by `client_id`.

- Creates or updates the caller's own activity.
- Replaces the point set for that activity (no duplicates).
- Rejects `source = "mock"` on production SQL.
- Limits: title 120 chars, caption 500, points ≤ 30 000, splits ≤ 200.

Returns:

```json
{
  "activity_id": "uuid",
  "client_id": "run_01J9Z8K2M4",
  "points_saved": 2411,
  "created": true
}
```

Errors:

| Message | Cause |
| --- | --- |
| `client_id tidak valid.` | too short/missing |
| `client_id sudah dipakai pengguna lain.` | id collision |
| `Mock tracking hanya tersedia di lingkungan lokal.` | source mock in production DB |
| `Payload GPS terlalu besar.` | > 30 000 points |

---

### 2.3 `runner_activity_list(p_limit int, p_before timestamptz, p_type text)`

Own history only. `p_before` is exclusive on `started_at`; omit for the first
page. `p_type` may be `run`, `walk`, `ride`, or `null`.

```json
{
  "rows": [ { "…": "activity summary" } ],
  "next_before": "2026-12-10T06:00:00.000Z"
}
```

---

### 2.4 `runner_activity_detail(p_id uuid)`

```json
{
  "activity": { "…": "summary plus caption, start/end points" },
  "points": [ { "…": "GPS point" } ],
  "post_id": "uuid-or-null",
  "is_owner": true
}
```

- Owner gets raw points.
- Other approved members get `points: []` and use `route_geojson`.
- Private activities are visible only to the owner.

---

### 2.5 `runner_activity_delete(p_id uuid)`

Owner only. Returns `{ "ok": true }`. Cascades points and linked posts.

---

### 2.6 `runner_feed(p_limit int, p_before timestamptz)`

```json
{
  "rows": [ { "…": "post" } ],
  "next_before": "2026-12-11T08:00:00.000Z"
}
```

Only approved members. Posts of other members must be `visibility = public`;
own private posts are included. Limit is clamped to 1–50.

---

### 2.7 `runner_feed_action(p_action text, p_payload jsonb)`

**Create post**

```json
{
  "p_action": "post",
  "p_payload": {
    "activity_id": "uuid-or-null",
    "route_id": "uuid-or-null",
    "title": "optional",
    "body": "Legs felt good today.",
    "visibility": "public"
  }
}
```

Rules: at least one of body/activity/route; activity must belong to caller and
be public; one post per activity. Returns `{ "post_id": "uuid" }`.

**Toggle like**

```json
{ "p_action": "like", "p_payload": { "post_id": "uuid" } }
```

Returns `{ "liked": true, "likes": 5 }`.

**Comment**

```json
{ "p_action": "comment", "p_payload": { "post_id": "uuid", "body": "Nice!" } }
```

Returns:

```json
{
  "comment": { "id": "uuid", "user_id": "uuid", "name": "…", "body": "Nice!", "created_at": "…" },
  "comments": 3
}
```

**Delete post**

```json
{ "p_action": "delete_post", "p_payload": { "post_id": "uuid" } }
```

Returns `{ "ok": true }`.

---

### 2.8 `runner_routes(p_action text, p_payload jsonb)`

**List**

```json
{ "p_action": "list", "p_payload": { "q": "monas", "limit": 30 } }
```

Returns `{ "rows": [ routeSummary ] }` where routeSummary contains:
`id, owner_id, owner_name, name, description, distance_m, elevation_gain_m,
waypoints_count, visibility, created_at, path_geojson`.

**Detail**

```json
{ "p_action": "detail", "p_payload": { "id": "uuid" } }
```

Returns `{ "route": routeSummary + waypoints }`.

**Save**

```json
{
  "p_action": "save",
  "p_payload": {
    "id": null,
    "name": "Monas Loop 5K",
    "description": "Flat loop.",
    "waypoints": [
      { "lat": -6.1754, "lng": 106.8272, "label": "Start", "kind": "start" }
    ],
    "path_geojson": { "type": "LineString", "coordinates": [] },
    "distance_m": 5000,
    "elevation_gain_m": 12,
    "visibility": "public"
  }
}
```

Returns `{ "route": routeSummary }`. Max 200 waypoints.

**Delete**

```json
{ "p_action": "delete", "p_payload": { "id": "uuid" } }
```

Returns `{ "ok": true }`.

---

### 2.9 `runner_events(p_action text, p_payload jsonb)`

**List**

```json
{ "p_action": "list", "p_payload": { "scope": "upcoming" } }
```

`scope` may be `upcoming` (default), `mine`, or `past`. Returns `{ "rows": [event] }`.

**Save**

```json
{
  "p_action": "save",
  "p_payload": {
    "id": null,
    "title": "Senin Morning Run",
    "description": "Easy 5K.",
    "event_type": "group_run",
    "meet_lat": -6.1754,
    "meet_lng": 106.8272,
    "meet_label": "Monas",
    "starts_at": "2026-12-14T06:00:00.000Z",
    "ends_at": "2026-12-14T07:30:00.000Z",
    "distance_m": 5000,
    "route_id": null,
    "capacity": 30,
    "visibility": "public"
  }
}
```

Returns `{ "event": event }`; only the host can edit.

**Join / leave**

```json
{ "p_action": "join", "p_payload": { "id": "uuid", "status": "going" } }
```

`status` is `going`, `interested`, or `cancelled`. Returns
`{ "event_id": "uuid", "my_status": "going", "participants": 6, "going": 5 }`.
`going` respects capacity.

**Detail**

```json
{ "p_action": "detail", "p_payload": { "id": "uuid" } }
```

Actually uses the separate `runner_event_detail(p_id uuid)` RPC:

```json
{
  "event": { "…": "event summary" },
  "route": {
    "id": "uuid",
    "name": "Monas Loop 5K",
    "path_geojson": { "type": "LineString", "coordinates": [] },
    "waypoints": []
  },
  "participants": [
    {
      "user_id": "uuid",
      "name": "Dewi Viewer",
      "status": "going",
      "is_me": true,
      "is_host": false,
      "joined_at": "…"
    }
  ]
}
```

`route` is `null` when the event has no route, or when the route is private and
the caller is not its owner.

**Live locations**

`runner_event_locations(p_action text, p_payload jsonb)`:

- `update` — `{ "id": "event-uuid", "lat": -6.17, "lng": 106.82, "accuracy_m": 8, "heading": 90 }`
  only host/going participant; returns `{ "sharing": true, "updated_at": "…" }`.
- `stop` — `{ "id": "event-uuid" }`; deletes the caller’s row and returns
  `{ "sharing": false }`.
- `list` — `{ "id": "event-uuid" }`; host/going/interested only:

```json
{
  "rows": [
    {
      "user_id": "uuid",
      "name": "Dewi Viewer",
      "lat": -6.17,
      "lng": 106.82,
      "accuracy_m": 8,
      "heading": 90,
      "updated_at": "…",
      "is_me": true
    }
  ],
  "server_time": "…"
}
```

Only rows updated within 10 minutes are returned. Positions are live presence,
not stored history.

---

### 2.10 `runner_challenges(p_action text, p_payload jsonb)`

**List**

```json
{ "p_action": "list", "p_payload": { "scope": "active" } }
```

Returns `{ "rows": [challenge] }`.

**Save**

```json
{
  "p_action": "save",
  "p_payload": {
    "id": null,
    "title": "Road to 50K",
    "description": "50 km this month.",
    "metric": "distance",
    "target": 50,
    "starts_on": "2026-12-01",
    "ends_on": "2026-12-31",
    "visibility": "public"
  }
}
```

Returns `{ "challenge": challenge }`.

**Join / leave**

```json
{ "p_action": "join", "p_payload": { "id": "uuid" } }
{ "p_action": "leave", "p_payload": { "id": "uuid" } }
```

Returns `{ "joined": true, "participants": 9 }`.

---

### 2.11 `runner_leaderboard(p_metric text, p_period text, p_limit int)`

`p_metric`: `distance` | `duration` | `activities` | `elevation`
`p_period`: `week` | `month` | `all`

```json
{
  "metric": "distance",
  "period": "week",
  "from": "2026-12-08T00:00:00.000Z",
  "to": "2026-12-15T00:00:00.000Z",
  "rows": [
    { "rank": 1, "user_id": "uuid", "name": "Dewi Viewer", "value": 28.4 }
  ],
  "me": { "rank": 3, "value": 12.4 }
}
```

Values use the metric display unit: `distance` km, `duration` hours,
`activities` count, `elevation` metres. Only public activities count. `me` is
`{rank: null, value: 0}` when absent.

---

### 2.12 `runner_activity_share(p_action text, p_id uuid)`

Owner-only public link toggle.

```json
{ "p_action": "status", "p_id": "uuid" }
```

`p_action`: `status` | `enable` | `disable`.

Returns:

```json
{
  "enabled": true,
  "token": "64-hex-token",
  "shared_at": "2026-12-12T08:00:00.000Z",
  "path": "runner-share.html?t=64-hex-token"
}
```

- `path` is relative so it works under GitHub Pages project paths. Build the
  absolute URL with `new URL(path, location.href)`.
- Enabling is idempotent; the existing token is returned.
- Disabling immediately invalidates the old link.
- Only the activity owner can call this.

---

### 2.13 `runner_public_activity(p_token text)` — anonymous

This is the only intentionally **public** Runner RPC. It is granted to `anon`
and `authenticated`.

```json
{ "p_token": "64-hex-token" }
```

Returns one of:

```json
{ "found": false }
```

```json
{
  "found": true,
  "activity": {
    "title": "Monas Morning Run",
    "caption": "Pagi yang enak.",
    "activity_type": "run",
    "started_at": "…",
    "distance_m": 5040,
    "duration_s": 1831,
    "elapsed_s": 1951,
    "avg_pace_s_per_km": 363,
    "best_pace_s_per_km": 337,
    "elevation_gain_m": 0,
    "calories": 366,
    "gps_point_count": 110,
    "route_geojson": { "type": "LineString", "coordinates": [] },
    "splits": [],
    "author": { "name": "Rafi Owner" },
    "shared_at": "…"
  },
  "replay": [
    { "lat": -6.1754, "lng": 106.8272, "t": 0 }
  ]
}
```

Security/privacy:

- No email, user id, raw accuracy, client id, or other activities are returned.
- Route points are sampled to at most ~800 for replay.
- If the activity has no stored points, route coordinates are given uniform
  timestamps across `duration_s`.
- Revoked/unknown tokens return `found: false`, not an error.
- Direct anonymous table access remains revoked/RLS-protected.

---

## 3. Web adapter (`RunnerAPI`)

`assets/runner/runner-data.js` wraps the RPCs:

```js
RunnerAPI.profile.get(userId?)
RunnerAPI.profile.save(profile)
RunnerAPI.activities.save(activity, points)
RunnerAPI.activities.list({limit, before, type})
RunnerAPI.activities.detail(id)
RunnerAPI.activities.remove(id)
RunnerAPI.activities.share(id, action)
RunnerAPI.activities.publicActivity(token)
RunnerAPI.feed.list({limit, before})
RunnerAPI.feed.post({activityId, routeId, title, body, visibility})
RunnerAPI.feed.like(postId)
RunnerAPI.feed.comment(postId, body)
RunnerAPI.feed.deletePost(postId)
RunnerAPI.routes.list({q})
RunnerAPI.routes.detail(id)
RunnerAPI.routes.save(route)
RunnerAPI.routes.remove(id)
RunnerAPI.events.list(scope)
RunnerAPI.events.save(event)
RunnerAPI.events.join(id, status)
RunnerAPI.events.detail(id)
RunnerAPI.events.liveList(id)
RunnerAPI.events.shareLocation(id, point)
RunnerAPI.events.stopSharing(id)
RunnerAPI.challenges.list(scope)
RunnerAPI.challenges.save(challenge)
RunnerAPI.challenges.join(id)
RunnerAPI.challenges.leave(id)
RunnerAPI.leaderboard(metric, period, limit)
```

Auth uses the shared `jmhub.auth` localStorage session. Access tokens refresh
automatically before expiry or on a 401.

---

## 4. Offline / sync contract

An activity is finalized locally and placed in the web outbox:

```json
{
  "clientId": "run_01J…",
  "activity": { "…": "activity payload" },
  "points": [ "…" ],
  "createdAt": "2026-12-12T06:42:11.000Z",
  "attempts": 0,
  "lastError": null
}
```

Sync loop:

1. POST `runner_activity_save`.
2. On success, remove from outbox and store
   `clientId -> {activityId, syncedAt}`.
3. On failure, keep and retry with exponential backoff (manual retry button too).
4. On boot and on `online`, retry.
5. If native reports `syncOwner: "native"`, do not upload; wait for its `sync`
   event/ack.

The RPC is idempotent, so a duplicate retry cannot create a second activity or
duplicate GPS rows.

---

## 5. Local simulation

`scripts/local_runner.mjs` implements the same RPC names and response shapes
over `.local-db.json`. It is enabled automatically in local builds. It accepts
`source: "mock"` because it is isolated from production. The production SQL RPC
rejects mock activities.
