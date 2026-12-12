# Jetro Runner — Architecture

Jetro Runner is a new application inside Jetro Knowledge Hub. It is a static
web app (`runner.html`) built by the existing `src/` → `build.py` → `dist/`
pipeline and backed by Supabase Auth/Postgres/RLS. It records running
activities in ordinary browsers today and is ready for a Capacitor/WebView
wrapper with a native background GPS engine.

> Status: the **web application is implemented and functional**. The native
> bridge is an **adapter + contract**, deliberately not a fake implementation.
> Until the native developer supplies the bridge described in
> [`TRACKING-BRIDGE.md`](TRACKING-BRIDGE.md), the app uses browser GPS and shows
> an explicit limitation notice.

---

## 1. Scope boundary

| Area | Owner | State in this repository |
| --- | --- | --- |
| `runner.html` app shell, routing, UI | Web | Implemented |
| Browser foreground GPS (`watchPosition`) | Web | Implemented |
| Mock GPS for local development | Web | Implemented, local-only |
| HTTP/Supabase data layer, offline outbox | Web | Implemented |
| Supabase schema, RLS, RPCs | Web | Implemented (`migration/35_runner.sql`) |
| Native bridge adapter | Web | Implemented adapter; waits for bridge |
| Capacitor project / WebView wrapper | Native developer | **Out of scope** |
| Android foreground service + GPS | Native developer | **Out of scope** |
| iOS Core Location + background modes | Native developer | **Out of scope** |
| Native permissions / store packaging | Native developer | **Out of scope** |

Never claim that browser GPS keeps recording reliably when the screen is
locked or the app is backgrounded. That is only true for the native service
once it is implemented and verified on a device.

---

## 2. Runtime topology

```text
┌────────────────────────────────────────────────────────────────┐
│ runner.html (static, GitHub Pages)                            │
│                                                                │
│  Auth gate ── shared jmhub.auth session ── app flag check       │
│      │                                                         │
│  RunnerApp (router, views, forms, live UI)                     │
│      │                                                         │
│      ├── TrackingSession (one active session, persistence)     │
│      │      │                                                  │
│      │      ├── BrowserTrackingProvider (Geolocation API)      │
│      │      ├── MockTrackingProvider (local only)              │
│      │      └── NativeTrackingProvider ── window.JetroNativeTracking
│      │                                     (supplied by native)│
│      │                                                         │
│      ├── RunnerStore (session snapshots, outbox, preferences)  │
│      └── RunnerAPI (Supabase RPC only; no service key)         │
└────────────────────────────────────────────────────────────────┘
                              │ HTTPS
                              ▼
┌────────────────────────────────────────────────────────────────┐
│ Supabase                                                       │
│  Auth ─ existing Jetro accounts / profiles / roles             │
│  Postgres ─ runner_* tables + RLS + security-definer RPCs      │
└────────────────────────────────────────────────────────────────┘
```

The rest of the web app never talks to a provider implementation directly. It
uses `TrackingSession` and canonical activity/GPS models.

---

## 3. File map

```text
src/pages/runner.html              App shell, gate, sidebar/topbar, script order
src/pages/runner-share.html        Public tokenized activity + replay page
src/css/runner.css                 Runner-only styles + responsive layout
src/css/runner-share.css           Public share page styles
src/css/runner-map.css             Shared map/route-thumb styles
src/js/runner.js                   Auth gate, router, views, live recording UI
src/js/runner-share-page.js        Public page: fetch token, replay, share

assets/runner/runner-core.js       Constants, geometry, pace/splits, storage, emitter
assets/runner/tracking-contract.js Provider interface, status enums, selection
assets/runner/browser-provider.js  Real browser geolocation provider
assets/runner/mock-provider.js     Local-only deterministic mock
assets/runner/native-provider.js   Native bridge adapter (no fake GPS)
assets/runner/tracking-session.js  Session state, recovery, persistence, finish
assets/runner/runner-store.js      Local session/outbox/preferences, user-scoped
assets/runner/runner-data.js       Supabase RPC adapter + auth refresh
assets/runner/runner-map.js        Dependency-free tile map + route overlay
assets/runner/runner-realtime.js   Supabase Realtime (Phoenix) + fallback
assets/runner/runner-share-card.js Canvas PNG share cards (4:5, 1:1, 9:16)
assets/runner/runner-app.js        View templates/helpers for runner.js

migration/35_runner.sql            Tables, indexes, RLS, RPCs, app flag
migration/36_runner_public_share.sql Public token + anonymous replay RPC
migration/37_runner_event_live.sql Event detail + live participant positions
scripts/runner_fixtures.mjs        Local-only seed data (runs, posts, events…)
scripts/local_runner.mjs           Local simulation of the runner RPC contract

docs/runner/*                      Architecture, database, bridge, API, tests
tests/unit/runner.test.mjs         Geometry/contract/adapter unit tests
tests/runner-check.mjs             Static + local-server feature check
```

`dist/` is generated. Never edit it.

---

## 4. Tracking providers

All providers implement the same contract (`TrackingProvider` in
`assets/runner/tracking-contract.js`):

| Method / member | Purpose |
| --- | --- |
| `id` | `browser`, `mock`, or `native` |
| `capabilities` | `{backgroundGps, screenOff, nativeSessionRecovery, offlinePersistence, pauseResume, mock}` |
| `isAvailable()` | Async probe; returns `{available, reason, capabilities}` |
| `start(options)` | Creates/attaches session; returns snapshot |
| `pause()`, `resume()`, `finish()`, `cancel()` | Lifecycle |
| `getSnapshot()` | Canonical session snapshot |
| `recover(recovery)` | Re-attach after page reload (browser) or query native |
| `on(event, fn)` / `off` | `status`, `point`, `gps`, `error`, `sync` |
| `destroy()` | Release listeners/timers; does not delete persisted data |

Canonical status values: `idle`, `preparing`, `recording`, `paused`,
`finishing`, `finished`, `error`.

Provider-owned GPS collection, web-owned UI and persistence:

```text
Provider events -> TrackingSession -> RunnerApp (render)
                        │
                        ├── localStorage snapshot (browser/mock only)
                        └── outbox -> RunnerAPI -> Supabase
```

### Automatic selection

1. If a **valid** `window.JetroNativeTracking` bridge exists and reports
   `nativeTracking: true` plus the required methods, use native.
2. If the page runs inside Capacitor but the bridge is missing/invalid, **do
   not** pretend: show a blocking notice and offer browser GPS as an explicit
   fallback.
3. Otherwise use browser GPS if geolocation exists.
4. Mock is never auto-selected and is rejected by the production database.

Capability detection is documented in [`TRACKING-BRIDGE.md`](TRACKING-BRIDGE.md).

---

## 5. Canonical data rules

- **Activity**: one finalized run, keyed by a globally unique `client_id`
  generated at session start. The same `client_id` is used by web and native so
  retries cannot duplicate an activity.
- **GPS point**: `{seq, lat, lng, altitudeM, accuracyM, speedMps, heading,
  recordedAt, t}`. `t` is active milliseconds since start and is the basis for
  splits and pace, so pause gaps never corrupt pace.
- **Distance**: haversine between consecutive accepted points; segments shorter
  than 2 m, accuracy worse than 100 m, and impossible jumps (> 12 m/s for
  run/walk, > 25 m/s for ride) are rejected.
- **Pace**: seconds per kilometre. Average = active seconds / km; current =
  rolling last 500 m (or since start when shorter). Hidden below 50 m.
- **Splits**: one per completed kilometre, interpolated by `t`; plus a partial
  split at the end when ≥ 50 m.
- **Route GeoJSON**: `LineString` with `[lng, lat]` order (GeoJSON standard).
  Routes/waypoints in forms use `{lat, lng}` objects.
- **Visibility**: `public` = approved Jetro members may see it; `private` = owner
  only. Nothing is public to the anonymous internet unless the owner creates a
  **public share token**. That token unlocks exactly one activity and is
  revocable. Approved-member feeds do not change when a public link is enabled.

Full JSON payloads are in [`API-CONTRACTS.md`](API-CONTRACTS.md).

---

## 6. Persistence and sync ownership

| Data | Browser provider | Native provider |
| --- | --- | --- |
| Active session + raw points | Web `localStorage` snapshot | **Native owns**; web never persists native points |
| Pending finalized upload | Web outbox | Native returns finalized payload; web uploads when `syncOwner: "web"` |
| Native outbox | — | Native may sync itself; tells web via `sync` events |
| Profile/preferences | Supabase + local prefs | Same |
| Social data | Supabase | Same |

The native bridge may choose to synchronize finalized activities itself. If it
does, it must use the same `client_id` and idempotent save RPC. The web adapter
must **not** upload the same activity when native reports `syncOwner: "native"`.
This is the only rule needed to prevent duplicate activities and duplicate GPS
points.

Browser refresh during an active run:

1. `RunnerStore` has the last snapshot (throttled every 3 s, plus immediately on
   visibility change).
2. On boot, the app offers **Lanjutkan sesi**.
3. Browser provider restarts `watchPosition`, restores accumulated distance and
   accepted points, and continues. Time while the tab was fully closed is not
   counted as active time.
4. If the browser was killed, points during the dead period are lost. The UI
   states this. Native sessions do not have this limitation.

---

## 7. Security model

- Only the publishable/anon Supabase key is built into the static shell.
- Every runner table has RLS enabled. Reads require an approved, active profile
  (`can_access_hub()`), and private rows are owner-only.
- All runner writes go through security-definer RPCs that call
  `assert_hub_member()` and verify row ownership.
- The RPCs never accept a `user_id` from the client; they use `auth.uid()`.
- `client_id` is unique, so an attacker cannot create duplicate or hijack
  another user's activity via the same id. A conflicting owner is rejected.
- Mock activities are rejected by the production SQL RPC (`source = 'mock'`).
  They exist only in the local simulation.
- No native secret or service-role key exists in the web app.

---

## 8. Navigation map

| Hash | Screen |
| --- | --- |
| `#/dashboard` | Weekly overview, quick start, feed preview |
| `#/record` | Pre-run setup or live recording |
| `#/activities` | Activity history |
| `#/activity/<id>` | Activity detail, splits, map, social |
| `#/routes` | Route discovery |
| `#/routes/new` | Route builder (map click waypoints) |
| `#/feed` | Community feed, likes, comments |
| `#/events` | Running events and participants |
| `#/event/<id>` | Event detail, route, live participant map |
| `#/challenges` | Challenges and leaderboard |
| `#/profile` / `#/profile/<user-id>` | Own/other profile and stats |

Public share page: `runner-share.html?t=<token>` (no login). It renders one
shared activity with a route replay player. Tokens are created/revoked from the
activity's **Kartu & link** dialog by the owner.

### Events and live positions

Events can be created from a route (`route_id`) or with a manual meet point.
`#/event/<id>` shows the route, participants, and an opt-in live map.

- Host and going/interested participants can read live positions.
- Only the host and going participants can share.
- Sharing uses `navigator.geolocation.watchPosition`, throttled to ~5 s, and is
  stopped when the page is left or the user presses Stop.
- `runner_event_locations` stores one row per sharing user. Rows older than
  10 minutes are ignored; leaving stops sharing immediately.
- Supabase Realtime (Phoenix WebSocket) pushes changes; a 5-second polling loop
  is the fallback and the only path in local simulation.
- Browser GPS limitations apply: locking the screen or switching apps can pause
  updates. This is not background location sharing.

The app uses the shared sidebar/topbar components and a mobile bottom nav.
`index.html` gets a Runner entry, and Admin → Apps can enable, mark WIP, or
change role access for `jetro_runner`.

---

## 9. Sharing
- **PNG card** — client-side canvas renders 4:5, 1:1, and 9:16 cards from the
  activity data (no cross-origin map tiles, so the canvas is never tainted).
  Download or native Web Share (`navigator.share` with a PNG file) is supported;
  on mobile this opens the OS share sheet (Instagram, WhatsApp, etc.).
- **Public link** — `runner_activity_share` creates a 64-hex token owned by the
  activity. `runner_public_activity` is an anonymous security-definer RPC that
  returns only that activity's safe fields + sampled replay points. The token
  is revocable; tables remain RLS-protected and anon gets no table access.
- **Replay** — public page animates a marker along the sampled route with a
  scrubber and 1×/2×/4× speeds.
- The static shell cannot provide per-activity Open Graph previews; social
  cards use the PNG image instead. A server-side OG endpoint is a future
  enhancement.

---

## 10. Map

`runner-map.js` is a small dependency-free slippy map, styled by
`src/css/runner-map.css`:

- keyless Esri World Street Map raster tiles (default) with attribution;
- OpenStreetMap tiles as a fallback if the first provider fails;
- pan, wheel zoom, zoom buttons, and **pinch-to-zoom** on touch devices;
- place search (Photon/OpenStreetMap) from the map corner;
- route polyline, start/end markers, numbered waypoints, search pin;
- click-to-add for the route builder;
- replay marker updates without rebuilding the route;
- graceful offline fallback: the route still renders over a neutral grid when
  tiles fail or the network is unavailable.

Place search uses `https://photon.komoot.io` (OpenStreetMap data) and is allowed
by the page CSP. It is a convenience geocoder, not a navigation service. No tile
API key is required. For high traffic or commercial distribution, point the
tile layer at an approved tile provider and update the CSP in `runner.html` and
`runner-share.html` if the host changes. OpenStreetMap may rate-limit/403
unregistered high-volume use, which is why it is only the tile fallback.
