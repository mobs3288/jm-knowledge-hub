# Jetro Runner — Testing

Run everything from the repository root. Local mode never contacts production
Supabase.

---

## 1. Unit tests

```powershell
python build.py --env local
python -m unittest discover -s tests/unit -p "test_*.py" -v
node --test tests/unit/structure.test.mjs tests/unit/runner.test.mjs
node tests/runner-check.mjs
```

`tests/unit/runner.test.mjs` covers:

- haversine distance, pace, duration, split interpolation;
- canonical activity payload building;
- source labelling and formatting;
- native bridge validation and adapter behavior with a fake bridge;
- mock provider production guard;
- static checks for the page, migration, scripts and docs.

`tests/runner-check.mjs` starts an isolated local server with a temporary
database and verifies:

- pending/rejected accounts are blocked;
- profile/dashboard lists load;
- activity save is idempotent and stores points;
- public share enable/status/revoke and anonymous replay;
- feed post/like/comment works;
- routes save/list/detail;
- event join, challenge join, leaderboard units;
- activity delete cascades;
- mock is explicitly accepted only by the local simulator.

Full existing checks:

```powershell
node tests/whistle-check.mjs
node tests/leaders-check.mjs
node tests/agenda-calendar-check.mjs
node tests/local-server-check.mjs
node tests/runner-check.mjs
python tests/env-isolation-check.py
```

---

## 2. Local manual test

```powershell
node scripts/local_server.mjs
```

Open <http://127.0.0.1:4173/runner.html>. Demo login:

| Email | Password | Role |
| --- | --- | --- |
| `owner@local.test` | `localdev123` | owner |
| `viewer@local.test` | `localdev123` | viewer |
| `pending@local.test` | `localdev123` | pending (blocked) |

### Browser GPS (real device)

1. Open Runner over HTTPS or `localhost`.
2. Start → Browser GPS. Verify the record page centers its map on your current
   position and keeps **Mulai sekarang** disabled until the first fix arrives.
3. Acknowledge the foreground-only warning.
4. Grant location permission; verify “Mencari sinyal” → “GPS aktif”, and that
   the live map opens on your position and follows you.
5. Walk/run 100 m; verify distance, duration, pace, map polyline, points.
6. Pause 30 s; verify distance/duration stop. Resume; verify a new segment.
7. Lock the screen for 1 minute; unlock. Observe whether the browser suspended
   GPS. This is expected on web; the app must not claim otherwise.
8. Refresh during a session; verify “Lanjutkan sesi yang tersimpan?” and that
   points/distance survive.
9. Enter a tunnel/basement; verify “Sinyal hilang” and no distance jump.
10. Finish, save, verify the activity appears in history and detail.
11. Turn off network before finishing; verify “menunggu sinkron” and the outbox
    retries after going online.

### Mock GPS (local only)

1. Record → Mock GPS → choose scenario/speed.
2. Verify MOCK badge, distance/pace/points updates.
3. Pause/resume; verify time stops/continues.
4. Press “Simulasi sinyal hilang” and “Simulasi error”; verify UI messages.
5. Finish → save; verify detail shows MOCK and the local DB row.
6. Confirm a production build/database cannot save `source=mock`.

### Share card + public replay

1. Open an owned activity → **Kartu & link**.
2. Verify the PNG preview renders (4:5, 1:1, 9:16) with title, author, route,
   distance, duration, pace, and splits.
3. Download PNG; verify the file opens and contains no map-tile CORS errors.
4. Click **Aktifkan link publik**; copy/open the link in a private window.
5. Verify the public page opens without login, shows the activity, and the
   replay play/scrub/1×/2×/4× controls move the marker.
6. Verify the public page payload contains no email/user id/raw points when
   inspected in DevTools → Network.
7. Click **Nonaktifkan**; reload the old public URL and verify “Link tidak
   valid”.
8. Verify direct anonymous table access is still denied (RLS).
9. On a phone, verify the PNG share sheet opens (Instagram/WhatsApp/etc.).

### Route-linked events + live positions

1. Open a route → **Buat event dari rute**; verify title/distance/start point
   and route are prefilled; save.
2. Verify `#/event/<id>` shows the route and participant list.
3. Join the event; tap **Bagikan lokasi**; grant permission.
4. In a second account/browser, join the same event and verify the first
   participant’s marker appears within ~5 seconds.
5. Stop sharing; verify the marker disappears/expires.
6. Verify a non-participant cannot list live positions.
7. Verify Realtime status shows LIVE when available, AUTO otherwise.
8. Verify leaving the event page stops location sharing.
9. Verify screen lock pauses updates (expected web limitation).

### Native adapter (without native app)

- Native radio must be disabled with “Bridge native belum tersedia”.
- In a Capacitor shell with no bridge, the app must show the missing-bridge
  notice and offer browser GPS as an explicit fallback.
- With a valid test bridge, verify start/pause/resume/finish and recovery.

---

## 3. API smoke test

```powershell
node tests/runner-check.mjs
```

Or manually:

```powershell
$body = @{ p_action = "get"; p_payload = @{} } | ConvertTo-Json
Invoke-RestMethod -Method Post `
  -Uri http://127.0.0.1:4173/rest/v1/rpc/runner_profile `
  -Headers @{ apikey = "local-dev-anon-key"; Authorization = "Bearer <token>" } `
  -ContentType "application/json" -Body $body
```

Get a token:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:4173/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = "local-dev-anon-key" } -ContentType "application/json" `
  -Body '{"email":"viewer@local.test","password":"localdev123"}'
```

---

## 4. Database / RLS test in Supabase

Use a staging project, then:

1. Apply `migration/35_runner.sql`.
2. Sign in as an approved viewer and a pending user.
3. Pending: `runner_profile`, `runner_feed`, and direct `select` from
   `runner_activities` must fail/return nothing.
4. Approved: call `runner_activity_save` with a test payload.
5. Repeat the same `client_id`: one row, no duplicate points.
6. Try to save with another user’s `client_id`: rejected.
7. Try `source = "mock"`: rejected with the mock message.
8. Try to read a private activity/points as another member: blocked.
9. Try direct insert/update/delete on runner tables: revoked.
10. Verify leaderboard values are in display units (km/hours/count/m).

SQL sanity:

```sql
select relname, relrowsecurity from pg_class
where relname like 'runner_%' and relkind = 'r';

select tablename, policyname, cmd from pg_policies
where schemaname = 'public' and tablename like 'runner_%';
```

---

## 5. Responsive QA

Mandatory widths: **360, 390, 768, 1024, 1440** px.

Checks:

- `document.documentElement.scrollWidth <= clientWidth`;
- bottom nav does not cover controls (content has bottom padding);
- topbar actions fit; provider chip remains understandable;
- live stats and maps are not clipped;
- dialog forms scroll inside `dialog`;
- route builder map/panel stack at ≤980 px;
- long titles, event locations, and comments wrap;
- touch targets ~44 px on mobile.

Pages to check: dashboard, record setup, live record, activities, activity
detail, routes, route builder, feed, events, challenges, profile, login,
recovery dialog, finish dialog, post composer, event/challenge dialogs.

Map interaction checklist:

- pinch-to-zoom on a touch device (route builder, live recording, detail);
- wheel/button zoom and drag pan;
- place search returns results, selecting one recenters the map, and the pin
  is visible;
- route-builder click still adds waypoints after searching;
- search fails gracefully offline;
- no page horizontal overflow at 360/390 px.

---

## 6. Offline test

1. DevTools → Network → Offline (or airplane mode).
2. Dashboard/feed use cached data where available.
3. Start a mock or real browser run; points keep recording locally.
4. Finish; verify the activity is in the outbox and shows “menunggu sinkron”.
5. Reload; verify the outbox survives.
6. Go online; verify automatic or manual sync removes the outbox item.
7. Verify no duplicate activity appears after repeated retries.

---

## 7. Native device test

Follow the 10-point checklist in
[`TRACKING-BRIDGE.md § 12`](TRACKING-BRIDGE.md#12-manual-acceptance-test-for-the-native-developer)
and the integration checklist in
[`NATIVE-INTEGRATION.md`](NATIVE-INTEGRATION.md).

Record evidence for:

- screen-off recording duration;
- distance/pace parity with the native record;
- recovery after process kill and WebView reload;
- no duplicate `client_id`;
- offline finish/sync;
- permission denial/revocation;
- capability honesty (`backgroundGps`, `screenOff`).
