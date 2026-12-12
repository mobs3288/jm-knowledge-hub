# Jetro Runner Mobile — Next Developer Prompt

> Copy this document to the next developer as the project brief. It is written
> against the **actual** Jetro Knowledge Hub repository and the **actual** Jetro
> Runner web implementation, not a conceptual greenfield app.

---

# JETRO RUNNER MOBILE

## Capacitor Android + iOS, Native Background GPS, and Integration with the Existing Web App

---

## 0. Read this first

You are the **mobile/native developer** for Jetro Runner, part of the existing
Jetro Knowledge Hub ecosystem.

The web application is already implemented by another developer. Your job is
**not** to rebuild it. Your job is to package it with Capacitor, implement the
native background GPS service, and satisfy the existing tracking bridge
contract without creating a second application, a second auth system, a second
backend, or duplicate data models.

### Mandatory first actions

1. Inspect the real repository before writing code:

   <https://github.com/mobs3288/jm-knowledge-hub>

2. Clone it and read these files in this order:

   - `README.md`
   - `docs/runner/README.md`
   - `docs/runner/ARCHITECTURE.md`
   - `docs/runner/TRACKING-BRIDGE.md` ← the actual native contract
   - `docs/runner/DATABASE.md`
   - `docs/runner/API-CONTRACTS.md`
   - `docs/runner/NATIVE-INTEGRATION.md`
   - `docs/runner/TESTING.md`
   - `docs/runner/LIMITATIONS.md`

3. Inspect the actual implementation:

   ```text
   src/pages/runner.html                 Existing Runner shell / auth gate
   src/pages/runner-share.html           Public tokenized share + replay page
   src/js/runner.js                      Existing Runner controller
   src/js/runner-share-page.js           Public replay page controller
   src/css/runner.css                    Runner UI
   src/css/runner-share.css              Public share page UI
   src/css/runner-map.css                Shared map styles
   assets/runner/runner-core.js          Geometry / pace / splits / helpers
   assets/runner/tracking-contract.js    Provider interface + bridge validation
   assets/runner/browser-provider.js     Real browser geolocation provider
   assets/runner/mock-provider.js        Local-only mock provider
   assets/runner/native-provider.js      Native bridge adapter (yours to satisfy)
   assets/runner/tracking-session.js     Session ownership, persistence, outbox
   assets/runner/runner-store.js         Local storage / outbox
   assets/runner/runner-data.js          Supabase RPC adapter
   assets/runner/runner-map.js           Existing map implementation
   assets/runner/runner-share-card.js    PNG share-card renderer
   migration/35_runner.sql               Core schema, RLS, RPCs
   migration/36_runner_public_share.sql  Public token + anonymous replay RPC
   tests/unit/runner.test.mjs            Contract / provider / geometry tests
   tests/runner-check.mjs                Local RPC feature check
   ```

4. Run the web app locally and complete a browser/mock session:

   ```powershell
   node scripts/local_server.mjs
   # open http://127.0.0.1:4173/runner.html
   # login: viewer@local.test / localdev123
   ```

5. Produce an audit report **before** a large implementation. Use
   `docs/runner/` as the source of truth and call out any mismatch you find.

Do not infer the contract from this prompt alone. The repository documents and
code win. If this prompt and the repository differ, **the repository wins** and
you must raise the difference with the web developer.

---

## 1. What already exists (do not rebuild)

Jetro Runner is a **vanilla JavaScript static web app** built by the repository's
Python pipeline:

```text
src/ → python build.py → dist/ → GitHub Pages
```

It is not a React/Next application. Do not convert it to a new framework or
rewrite it in TypeScript as part of this mobile project.

Already implemented and working:

- Login gate using the existing Jetro/Supabase session (`jmhub.auth`).
- `jetro_runner` app flag / role checks.
- Dashboard, weekly stats, streak, activity history, activity detail.
- Live recording UI, map, stats, GPS quality, pause/resume/finish/cancel.
- **Browser GPS provider** using `navigator.geolocation.watchPosition`.
- **Mock provider** for isolated local development only.
- **Native provider adapter** (`assets/runner/native-provider.js`) that validates
  `window.JetroNativeTracking` and fails closed if it is absent/invalid.
- Session persistence, recovery after WebView reload (browser/mock), outbox.
- Route discovery + route builder.
- Community feed, posts, likes, comments.
- Events and participants.
- Challenges and leaderboards.
- Profiles and weekly goals.
- Supabase tables, RLS, and 13 security-definer RPCs across migrations 35 + 36.
- Share cards (PNG 4:5, 1:1, 9:16), OS Web Share, and tokenized public replay
  links:
  - `runner-share.html?t=<token>`
  - anonymous, token-gated, revocable
  - route replay with 1×/2×/4× controls
- Automated tests and local Supabase simulation.

What does **not** exist (your scope):

- Capacitor project / `android/` / `ios/` folders.
- Native background GPS service.
- Android foreground service + notification.
- iOS background location configuration.
- Native permission flows.
- Native active-session storage.
- Native finalized-activity outbox.
- Native bridge implementation (`window.JetroNativeTracking`).
- Native share bridge for the PNG card / public link.
- APK/AAB/IPA/store packaging.

The native provider adapter currently selects **Browser GPS** unless a valid
bridge is present. That is intentional. Do not fake native tracking.

---

## 2. Mandatory architecture

One product, two platforms, one existing web UI, one shared native contract.

```text
Capacitor shell
├── Bundle the production dist/ (recommended) or load the deployed HTTPS URL
│   └── runner.html  ← the existing web application (do not fork the UI)
├── Capacitor plugin / TypeScript bridge shim
│   └── window.JetroNativeTracking  ← exact contract in TRACKING-BRIDGE.md
├── Native tracking service
│   ├── Android foreground service / iOS Core Location
│   ├── permission handling
│   ├── point filtering
│   ├── durable active-session store
│   ├── session recovery
│   └── finalized-activity outbox
├── Optional native share bridge
│   └── window.JetroNativeShare
└── Existing Supabase backend (same project, same Auth, same RLS)
```

### Codebase rules

- Use **Capacitor** to package the existing web app for Android and iOS.
- Use one shared TypeScript implementation for mobile integration logic.
- Keep platform-specific Kotlin/Swift limited to genuinely native needs:
  foreground service, permissions, background updates, plugin glue, share
  sheet, native persistence.
- Do **not** build separate Android and iOS frontends.
- Do **not** rewrite the web UI in React/TypeScript. The mobile app loads/fetches
  the existing `runner.html` and its assets.
- If you want shared distance/pace math in TypeScript, port it as a library and
  prove parity against `assets/runner/runner-core.js` with tests. The database
  contract must remain identical.
- Do not introduce another Supabase project, auth provider, backend, map
  provider, or activity schema.

### Recommended Capacitor setup

- `webDir: "dist"` if bundling the built site.
- Run the **production** web build first:

  ```powershell
  $env:SUPABASE_URL = "https://<project>.supabase.co"
  $env:SUPABASE_ANON_KEY = "sb_publishable_..."
  python build.py --env production
  npx cap sync
  ```

- Bundle `dist/` for an offline shell; this is preferred for a fitness app.
  Loading a remote URL only when online is a fallback, not the default.
- Start the app at `runner.html`, not `index.html`.
- Do not ship a local build (`env=local`, `.local-db.json`, `local-dev-anon-key`).
- Keep the publishable/anon Supabase key only. Never ship a service-role key.
- The existing auth uses `localStorage["jmhub.auth"]`; do not create a second
  login. If you want secure native token storage, coordinate a token handoff
  with the web developer rather than duplicating auth.
- If email confirmation / password reset is used, add the Capacitor origin
  (`capacitor://localhost`, `https://localhost`, or your configured scheme) to
  Supabase Auth redirect URLs. Use the real origin you configure.
- The public share page is normally opened in the system browser. Do not add a
  second, native-only sharing page.

---

## 3. The exact native bridge contract

The web adapter expects **`window.JetroNativeTracking`** to exist before
`runner.html` scripts execute. The full spec is
`docs/runner/TRACKING-BRIDGE.md`. Summary:

### Required properties

```js
window.JetroNativeTracking = {
  bridgeVersion: 1,
  nativeTracking: true,
  platform: "android" | "ios",
  appVersion: "1.0.0",
  capabilities: {
    backgroundGps: true,
    screenOff: true,
    offlinePersistence: true,
    nativeSessionRecovery: true,
    pauseResume: true,
    foregroundService: true
  },
  // required methods below
};
```

### Required methods

All may return a value or a Promise.

| Method | Purpose |
| --- | --- |
| `getStatus()` | Bridge version, capabilities, active session snapshot |
| `startSession(options)` | Start/attach one session; idempotent by `clientId` |
| `pauseSession(sessionId)` | Pause recording |
| `resumeSession(sessionId)` | Resume recording |
| `finishSession(sessionId)` | Finalize and return `{activity, points, syncOwner}` |
| `cancelSession(sessionId)` | Discard active session |
| `getSession(sessionId)` | Complete session + points for recovery |
| `getPoints(sessionId, afterSeq, limit)` | Incremental points (`afterSeq` exclusive) |
| `getPendingActivities()` | Finalized activities not acknowledged by web |
| `acknowledgeActivitySync(clientId, cloudId, syncedAt)` | Web confirms upload |

`startSession(options)` receives:

```json
{
  "clientId": "run_01J…",
  "userId": "supabase-auth-uuid",
  "activityType": "run",
  "title": "Morning Run",
  "autoPause": false,
  "preferredUnit": "km"
}
```

Rules:

- One active session per user. Reject/return an existing session instead of
  creating a duplicate.
- `getStatus().activeSession` must survive WebView reload/recreation when
  `nativeSessionRecovery` is true:
  `{sessionId, clientId, userId, status, startedAt, activeMs, distanceM,
  lastPointAt, gpsState, accuracyM}`.
- `getSession` returns `{session, points}`.
- `getPoints` must be incremental and ordered by `seq`.
- Never return a session belonging to another `userId`; the web app checks this
  and refuses to attach.
- Do not report `backgroundGps: true` or `screenOff: true` until tested on a
  physical device.

### Event channel

Use either/both:

```js
window.JetroRunnerNativeEvents.emit({
  type: "point",
  sessionId: "native_…",
  point: { … },
  totals: { … }
});
```

```js
window.dispatchEvent(new CustomEvent("jetro:native-tracking", {
  detail: { type: "status", sessionId: "native_…", status: "paused" }
}));
```

Events:

- `status` — `{status, activeMs, distanceM, startedAt, finishedAt}`
- `point` — `{point, totals:{distanceM, activeMs, avgPaceSperKm, currentPaceSperKm}}`
- `gps` — `{state, accuracyM, message}`; states `acquiring|active|weak|lost|denied|unavailable`
- `error` — `{code, message, recoverable}`
- `sync` — `{clientId, status, cloudId, attempts, error}`
- `recovered` — `{sessionId, activeMs, distanceM, pointCount}`

Events are hints. Methods/`getSession` remain the durable truth. Avoid duplicate
listeners after reload.

### Error codes

Use the codes in `TRACKING-BRIDGE.md § 7`, including:
`GPS_DENIED`, `GPS_UNAVAILABLE`, `GPS_TIMEOUT`, `SESSION_EXISTS`,
`SESSION_NOT_FOUND`, `NOT_AUTHORIZED`, `STORAGE_FULL`, `SERVICE_STOPPED`,
`NATIVE_ERROR`, `BRIDGE_INVALID`.

Reject with `{code, message, recoverable}` (or an Error with `.code`). Do not
return generic strings only.

---

## 4. Data models — use the existing ones exactly

Do not invent a new activity/GPS schema. The canonical bridge point is
documented in `TRACKING-BRIDGE.md § 4`:

```json
{
  "seq": 0,
  "lat": -6.175392,
  "lng": 106.827153,
  "altitudeM": 12.4,
  "accuracyM": 6.8,
  "speedMps": 2.81,
  "heading": 88.2,
  "recordedAt": "2026-12-12T06:00:01.000Z",
  "t": 1000
}
```

- `t` is **active milliseconds** since session start, excluding pauses.
- `seq` is strictly increasing per session.
- `recordedAt` is wall-clock UTC.
- No fabricated points.

The finalized activity returned by `finishSession` is **snake_case** and must
match `docs/runner/TRACKING-BRIDGE.md § 5` / `API-CONTRACTS.md § 1.2`:

```json
{
  "client_id": "run_01J…",
  "source": "native",
  "provider_version": "android-1.0.0",
  "activity_type": "run",
  "title": "Morning Run",
  "caption": "",
  "started_at": "…",
  "finished_at": "…",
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

- GeoJSON coordinates are **[lng, lat]**.
- `source` must be `"native"`.
- `client_id` must be the original session `clientId`.
- `duration_s` is active seconds; `elapsed_s` includes pauses.
- Points returned by `finishSession` may use camelCase or snake_case; the web
  adapter normalizes both.
- The production SQL RPC rejects `source = "mock"`; do not use mock in a
  production build.

### Distance / pace rules

The web reference (`assets/runner/runner-core.js`) uses:

- haversine distance between accepted consecutive points;
- reject accuracy > 100 m;
- reject segments < 2 m;
- reject implied speed > 12 m/s run/walk or > 25 m/s ride (except long gaps);
- average pace = active seconds / km, hidden below 50 m;
- current pace = rolling last 500 m (or since start);
- splits per completed km using `t`;
- elevation gain from positive altitude deltas > 1 m.

Native may filter more aggressively, but must not inflate distance, fabricate
points, or count paused time. Document any different filter behavior.

---

## 5. Session ownership and recovery (critical)

Native owns the **active native session** and raw points. WebView is a view and
controller, not the source of truth.

Required flow:

1. Web auth gate validates the existing Jetro session.
2. User starts a run from the existing UI.
3. Web calls `startSession({clientId, userId, activityType, title})`.
4. Native persists the session first, then starts GPS.
5. Native emits point/status/gps events.
6. User locks the screen or backgrounds the app.
7. Native service continues recording.
8. WebView is reloaded/recreated.
9. Web calls `getStatus()` on boot.
10. If `activeSession.userId` matches the logged-in user, web attaches via
    `getSession`/`getPoints` **without starting a second session**.
11. User pauses/resumes/finishes from the web UI (or notification).
12. Native updates the same session.
13. Web app finalizes and uploads; native retains until acknowledged.

Rules:

- Repeated `startSession` with the same `clientId` must attach/return the
  existing session, not create a duplicate.
- Starting with a different `clientId` while a session is active must fail with
  `SESSION_EXISTS` and return the existing session info.
- Pause/resume must be idempotent and serialized.
- Finish must stop the service and durably return the finalized payload before
  resolving.
- WebView reload must not reset active time, distance, or points.
- Process kill recovery depends on platform behavior; implement durable
  restoration where supported and document the rest honestly.
- Do not attach a session to a different Supabase `userId`.
- Never write native active points into WebView `localStorage`; native owns them.

---

## 6. Sync ownership — start with `syncOwner: "web"`

`finishSession` must return:

```json
{
  "activity": { … },
  "points": [ … ],
  "syncOwner": "web"
}
```

Recommended v1: **use `syncOwner: "web"`**.

Why:

- The web app already has an idempotent outbox and `runner_activity_save` call.
- The existing web auth session is in the WebView; the native layer does not
  receive Supabase access tokens through the current contract.
- After finish, web uploads; then it calls
  `acknowledgeActivitySync(clientId, cloudId, syncedAt)`.
- If upload fails, web keeps its outbox; native also keeps the activity via
  `getPendingActivities()` so a later launch can retry.
- `client_id` is unique in `runner_activities`; retries cannot duplicate.

If you want native background sync (`syncOwner: "native"`):

- **Do not do it unilaterally.**
- It requires a secure auth-token handoff/refresh design coordinated with the
  web developer, or a server-side solution.
- If implemented, use the same `client_id` and the same
  `runner_activity_save(p_activity, p_points)` RPC.
- Never use a service-role key in the app.
- Notify the web via `sync` events, and let the web stop uploading that row.

A finalized activity must be uploaded by exactly one side. A retry must be
safe. Never delete unsynchronized native data.

---

## 7. Persistence

Use SQLite (or equivalent reliable native storage). Do not rely on React state,
in-memory arrays, sessionStorage, or WebView lifecycle.

Persist:

- session ID, client ID, user ID;
- status (preparing/recording/paused/finishing/finished/error);
- start/finish timestamps;
- pause intervals / active duration;
- distance and last point;
- accepted points with `seq`, lat/lng, accuracy, speed, heading, `recordedAt`,
  `t`;
- last sync state / pending-finalized outbox.

Use transactions where appropriate. Assume process death at any moment.
Handle storage-full explicitly (`STORAGE_FULL`).

---

## 8. Offline

- GPS recording must work with no network.
- Every accepted point persisted before emitted/acknowledged.
- Finish offline → keep finalized activity in native outbox.
- Web (when alive) also stores its own outbox.
- On reconnect, web syncs; if `syncOwner` is native and you implemented it,
  native syncs and emits `sync`.
- Retry with backoff; do not spam; do not drop unsynced data.
- Handle 401/expired auth by stopping sync and telling the web, not by
  discarding data.
- Never mix activities between users.

---

## 9. Authentication

- Reuse the existing Jetro account / Supabase Auth. Do not create another login,
  user table, or identity provider.
- The web uses `localStorage["jmhub.auth"]` and refreshes tokens itself. That is
  the current source of identity for RPC calls.
- Pass the authenticated `userId` into `startSession`; native must store it and
  never cross-attach.
- If you need native sync, coordinate a secure token handoff (a new bridge
  method such as `setAuthSession`) with the web developer. It is not in the
  current contract.
- Do not hardcode user IDs or tokens.
- Logout with an active run must warn and preserve unsynced data; it must not
  silently delete or upload under another account.
- Do not store tokens in plaintext outside the platform keychain/keystore if you
  add native auth. The current WebView localStorage behavior is a documented
  limitation.

---

## 10. Android implementation

- Configure Capacitor Android.
- Request fine/coarse location; foreground service + location service type;
  background location if your target requires it; notifications permission on
  Android 13+.
- Implement a foreground service with a persistent notification while
  recording. The notification should show distance/time/status and actions for
  pause/resume/finish. Notification actions must mutate the **same native
  session**, not a parallel one.
- Handle:
  - screen lock / background;
  - WebView reload;
  - activity recreation;
  - service interruption;
  - process death (best effort with durable storage);
  - permission revocation;
  - GPS provider disabled;
  - network loss.
- Do not promise recovery from force-stop or every OEM battery killer. Document
  OEM restrictions and battery optimization guidance.
- Verify background tracking on a physical Android device; emulators are not
  sufficient.

---

## 11. iOS implementation

- Configure `Info.plist` usage descriptions and background location mode.
- Use Core Location through the selected plugin, with background updates and
  `pausesLocationUpdatesAutomatically = false` where appropriate.
- Request permission at the right moment with a clear explanation.
- Handle While-Using / Always authorization, denial, revocation, screen lock,
  background, GPS loss, and network loss.
- Persist active sessions and points.
- Support restoration where the OS allows it.
- **Do not claim** recovery after force-quit or every system termination; iOS
  controls background execution. Document the actual behavior.
- Test on a physical iPhone; simulator-only GPS is not acceptance.

---

## 12. GPS plugin selection

Evaluate established solutions against **actual** requirements:

- Capacitor compatibility with the repository's Capacitor version;
- Android foreground service/background location;
- iOS background location;
- screen-off tracking;
- event delivery;
- offline operation;
- session restoration;
- licensing and recurring costs;
- App Store / Play Store policy implications;
- maintenance.

Document the selected package, version, license, and why it beats alternatives.
Do not assume a package is free or works in background because it has a
Capacitor wrapper. Do not build custom Kotlin/Swift unless the selected plugin
cannot meet a mandatory requirement.

Whatever the plugin, the **public contract remains
`window.JetroNativeTracking`** with the exact methods/payloads above. Wrap the
plugin in your TypeScript bridge; do not make the web app depend on the plugin's
raw API.

---

## 13. Existing web calculations/map/share integration

- The map and route visualization are implemented by the web developer. Feed
  completed route/point data into `finishSession`; do not add a second map
  provider or API key.
- The web map supports drag, wheel/button zoom, pinch-to-zoom, and place search
  (Photon/OSM). Do not disable WebView touch gestures or intercept pinch in a
  way that breaks the map. The search is a convenience geocoder, not
  turn-by-turn navigation.
- The web map uses keyless Esri tiles with an OSM fallback. Native does not need
  to render the map; the WebView does.- Public share links (`runner-share.html?t=…`) and PNG share cards already exist.
  Do not break them.
- Optional native share bridge (recommended on devices where Web Share is not
  available):

  ```js
  window.JetroNativeShare = {
    async shareFile({ base64, fileName, mimeType, title, text, url }) { … },
    async shareUrl({ url, title, text }) { … }
  };
  ```

  `runner-share-card.js` and `runner-share-page.js` use this hook before
  `navigator.share`; implement it with `@capacitor/share` or a small native
  plugin, return `false` to let the web fallback run. Verify PNG sharing to
  Instagram/WhatsApp via the OS share sheet on real devices.
- Public share data is intentionally PII-free and token-gated. Do not expose
  raw GPS or another user's private activity.
- Event detail pages support **opt-in live participant positions**:
  `runner_event_locations` + Supabase Realtime (`wss://*.supabase.co`) with a
  5-second polling fallback. This is a WebView/browser feature; native
  background location is not required for it. If your WebView blocks
  geolocation permission or WebSockets, participants cannot share/see live
  positions. Enable the WebView geolocation permission flow and keep the
  `wss://*.supabase.co` CSP intact.

---

## 14. Permissions and provider selection

- The web calls `getStatus()` on boot and probes browser/native providers.
- If a valid bridge exists and capabilities are honest, native is selected.
- If the app is in a WebView/Capacitor but the bridge is missing/invalid, the
  web shows a limitation and offers **browser GPS fallback explicitly**.
- Browser GPS is foreground-only. Do not claim background tracking in a browser.
- Native and browser sessions must never run simultaneously. The web checks
  for an active native session before starting browser/mock recording.
- Permission denial must produce `GPS_DENIED`; no fake recording.
- Do not request every permission at first launch.
- Android/iOS WebView geolocation permission handling may still be needed for
  explicit browser fallback; configure it, but native tracking should not rely
  on it.

---

## 15. Versioning

Expose from `getStatus()`:

- `bridgeVersion` (start at 1)
- `platform`
- `appVersion`
- `capabilities`
- `activeSession`

The web validates `bridgeVersion >= 1`, `nativeTracking === true`, and all
required methods. If you change the contract, bump `bridgeVersion`, update
`docs/runner/TRACKING-BRIDGE.md`, keep one release of backward compatibility,
and coordinate with the web developer. Do not silently change field names.

---

## 16. Security / privacy

- Location data is sensitive.
- Record only during an active run; stop service on finish/cancel.
- Use platform-secure storage for any tokens if you add native auth.
- Authenticate sync; never use service-role keys.
- Respect activity visibility and public token rules.
- Do not log raw GPS/coordinates/tokens in production logs.
- Do not add analytics that exfiltrate location without consent.
- Validate ownership (`userId`) at start/recover; never attach another user's
  session.
- Preserve unsynced data on logout; never upload under the wrong user.
- Public links are bearer capabilities; do not make them enumerable or expose
  revoked tokens.
- Do not weaken the web CSP/WebView security settings; do not enable arbitrary
  file/JS bridges.

---

## 17. Build and environment

### Web build

```powershell
python build.py --env local        # local isolated simulation (never ship)
$env:SUPABASE_URL = "https://<project>.supabase.co"
$env:SUPABASE_ANON_KEY = "sb_publishable_..."
python build.py --env production   # ship this dist/
```

- Only the publishable/anon key reaches the app.
- Never embed the service-role key.
- Production CSP must include the real Supabase origin (already built).
- `dist/` is generated and gitignored; do not hand-edit it.
- `env-config.js` carries the runtime Supabase URL/key.

### Capacitor

- Add `capacitor.config.ts`, `android/`, `ios/`, and the bridge plugin.
- `webDir` points to `dist/`.
- Start URL: `runner.html`.
- Do not load the local simulation server in a release build.
- If bundling assets, ensure `dist/assets/runner/*`, `env-config.js`, and the
  built pages are all included.
- If loading a remote URL instead, document the offline/UX trade-off and still
  allow the bundled shell when possible.
- Add the real app origin to Supabase Auth redirect URLs where relevant.
- Verify production build has no `local-dev-anon-key`, `127.0.0.1`, or
  `.local-db.json`.

### Android

Document:
- Android Studio version, SDK/compileSdk/minSdk, Gradle;
- permissions and foreground service type;
- debug APK, release AAB, signing (keystore never committed);
- device test commands.

### iOS

Document:
- Xcode version, iOS deployment target, CocoaPods/Swift Package if used;
- Info.plist/background modes;
- signing/team/provisioning;
- archive/IPA/TestFlight steps;
- physical-device test.

Do not invent commands; document only what works in the repo.

---

## 18. Testing (mandatory physical-device tests)

### Android

- permission granted, denied, background denied;
- GPS disabled;
- screen locked during a run;
- app backgrounded;
- WebView reloaded;
- app process killed/relaunched where supported;
- service interrupted;
- network disconnected/restored;
- GPS signal lost/weak;
- pause/resume;
- finish from notification and from web UI;
- duplicate start protection;
- session restoration;
- offline sync;
- notification actions mutate the same session.

### iOS

- While-Using / Always / denied;
- screen locked;
- app backgrounded;
- WebView reloaded;
- GPS lost/weak;
- network disconnected/restored;
- pause/resume/finish;
- session restoration where supported;
- offline sync;
- document background/force-quit limits.

### Full integration

1. Existing Jetro login.
2. Open `runner.html` in the Capacitor app.
3. Start a run from the existing UI.
4. Verify native session starts and real GPS points arrive.
5. Lock the screen for ≥5 minutes.
6. Unlock; verify the same session and continued distance/time.
7. Reload WebView; verify no duplicate session/points.
8. Pause/resume.
9. Finish.
10. Verify the existing web activity detail shows the route.
11. Verify Supabase has one activity and one point set.
12. Verify no duplicate `client_id`.
13. Test offline finish and later sync.
14. Verify the web browser version still works without Capacitor.

Also verify:

- `window.JetroNativeTracking` is injected before page scripts.
- Native radio is selected in the web record screen; “Native GPS” badge.
- `getStatus()` reports your real capabilities.
- No fake browser background claims.
- Public share page/share card still work in the packaged WebView; the native
  share hook opens the OS share sheet for a PNG.

---

## 19. Implementation phases

### Phase 0 — Audit + contract

- Clone/inspect the repo and docs.
- Run the local web app.
- Confirm the exact bridge contract and models.
- Report gaps/conflicts to the web developer.
- Do not change shared interfaces without agreement.

### Phase 1 — Capacitor shell

- Configure Capacitor + Android/iOS.
- Bundle production `dist/`.
- Verify `runner.html` loads, auth works, browser fallback still works.
- Build both platforms.

### Phase 2 — Native provider

- Select background GPS solution.
- Implement `window.JetroNativeTracking` methods.
- Start/attach, pause, resume, finish, cancel.
- Events + `getStatus`/`getSession`/`getPoints`.
- Permission flows + honest capabilities.

### Phase 3 — Persistence and recovery

- SQLite/durable active session/points.
- WebView reload recovery.
- Process restart recovery where supported.
- Pending finalized outbox.

### Phase 4 — Offline and sync

- `syncOwner: "web"` default.
- `getPendingActivities` / acknowledgement.
- Retry/backoff; dedupe via `client_id`; no data loss.
- If native sync is required, design token handoff with the web developer.

### Phase 5 — Integration + share

- Verify all web UI flows on device.
- Verify public share card PNG and optional native share hook.
- Verify the public tokenized page still opens/replays in the WebView/external
  browser.
- Verify notification actions and WebView state agree.

### Phase 6 — Physical-device testing

- Android and iOS reports.
- Background/screen-off evidence.
- Offline/recovery/sync evidence.
- Known limitations.
- Release builds.

---

## 20. Deliverables

1. Repository audit report.
2. Final integration contract (matching `TRACKING-BRIDGE.md`, or a documented
   versioned change agreed with the web developer).
3. Capacitor configuration.
4. Android and iOS projects.
5. Native GPS/bridge implementation.
6. Permission handling.
7. Durable session/point storage.
8. Foreground notification (Android).
9. iOS background configuration.
10. Offline outbox and acknowledgement.
11. WebView reload/recreation recovery.
12. Native share hook (optional but recommended).
13. Build instructions for Android/iOS.
14. Integration guide for the web developer.
15. Physical-device test report (Android + iOS).
16. Known limitations.
17. Release build instructions (APK/AAB/IPA).
18. Any contract deviations, with `bridgeVersion` bumped.

---

## 21. Non-negotiable rules

1. One existing web application + one shared mobile integration codebase.
2. Do not rebuild the Jetro Runner web UI or another frontend.
3. Do not create a second Supabase project, auth system, map provider, or
   activity schema.
4. Do not make the WebView own background GPS.
5. Do not rely on JS timers for background tracking.
6. Do not keep active sessions only in memory.
7. Do not silently discard offline GPS data.
8. Do not create duplicate sessions/points; use `client_id` + `seq`.
9. Do not switch providers during an active session.
10. Do not modify unrelated Jetro Knowledge Hub apps.
11. Do not overwrite uncommitted web changes.
12. Do not commit secrets, signing keys, or `.local-db.json`.
13. Do not introduce unnecessary Kotlin/Swift business logic.
14. Do not claim background tracking works without physical-device evidence.
15. Do not make unilateral shared-contract changes.
16. Do not declare done until it works with the real web app and real Supabase.

---

## 22. Definition of done

- Existing Jetro Runner web app is packaged for Android and iOS.
- One shared TypeScript integration codebase; platform code only where needed.
- Existing Jetro auth works; no second identity.
- Web UI starts a native session through `window.JetroNativeTracking`.
- Android background GPS works with screen locked (physical device).
- iOS documented background behavior works (physical device).
- Active session survives WebView reload; no duplicate.
- Native session/points survive app lifecycle as documented.
- Offline recording works; finalized activity is retained.
- Web uploads (default `syncOwner: "web"`) and calls
  `acknowledgeActivitySync`.
- The same activity appears in web history/detail and Supabase; points are
  correct and not duplicated.
- Public share/replay and PNG share still work; native share sheet verified.
- Tests and known limitations documented.
- Another developer can build both platforms from the docs.

---

## 23. First reply expected from you

Before coding, reply with:

1. Confirmation that you inspected the GitHub repository and the actual
   `docs/runner/` contract.
2. The audit report: architecture, current state, gaps, risks.
3. Your selected GPS plugin + licensing + Capacitor compatibility.
4. Your Capacitor build strategy (bundle `dist/` vs remote URL) and why.
5. Any proposed contract changes, marked as **needs web-developer approval**.
6. A phased plan with concrete deliverables.

Do not start with a new app scaffold. Start with the existing repository.

**One application. One codebase. Two mobile platforms. One backend. One
activity history. No duplicated systems.**
