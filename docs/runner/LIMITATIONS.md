# Jetro Runner — Known Limitations & Handover Dependencies

Honest status of the web scaffold. Items marked **native dependency** are not
implemented here by design.

---

## 1. Web/browser limitations

| Limitation | Impact | Mitigation |
| --- | --- | --- |
| Browser GPS is foreground-only | Screen lock, tab discard, or app switch can stop/pause fixes | Explicit warning before every browser run; native provider for background |
| Page reload loses fixes while closed | Distance during the dead period is not recovered | Snapshot recovery keeps accepted points; document the gap |
| Browser permission and radio quality vary | Weak/lost GPS, denied permission | Accuracy filtering, weak/lost states, retry after permission change |
| `localStorage` quota | Very long sessions / many outbox items can hit quota | Snapshot capped at 30 000 points; outbox capped at 30; UI diagnostics |
| No cross-tab lock | Two tabs could attempt a browser session | Session exists check in the manager; avoid opening two Runner tabs |
| No turn-by-turn navigation | Routes are references, not navigation | Map waypoints + “start with route name” |
| Single active session | Only one provider/session at a time | Native conflict check + `SESSION_EXISTS` |
| Unit toggle | Profile stores `km`/`mi`, but the main UI currently formats kilometres | Documented in profile; future UI unit pass |
| Auto-pause | Not implemented | Pause is manual; native may add auto-pause later |

### Map/search

- Default: **Esri World Street Map** keyless raster tiles with attribution.
- Fallback: OpenStreetMap standard tiles.
- OSM may rate-limit/403 an app; it is only the tile fallback.
- Place search uses **Photon** (`photon.komoot.io`, OpenStreetMap data). It
  requires network; offline search fails gracefully with a message.
- Web Share/Instagram cards use a stylized route, not map tiles.
- For production scale, use an approved tile/geocoder provider/API key and
  update `assets/runner/runner-map.js` + CSP `connect-src`/`img-src`.
- Offline: routes still draw over a grid; tiles are absent.

---

## 2. Native dependencies (not in this repository)

**Not implemented, intentionally:**

- Capacitor project and WebView wrapper.
- Android foreground service and native GPS.
- Android/iOS permission flows.
- iOS Core Location/background modes.
- Native active-session storage and recovery.
- Native finalized-activity outbox/sync.
- Native event emission.
- Background execution, boot recovery, battery optimization handling.
- APK / IPA / store submission.

The web app supplies the contract, adapter, and automatic selection. Until the
native developer supplies a valid bridge:

- native is disabled in the UI;
- the app shows “Bridge native belum tersedia”;
- browser GPS is offered as an explicit fallback;
- no fake native points are generated.

---

## 3. Backend dependencies / setup

- Migration `35_runner.sql` must be applied to Supabase.
- The `jetro_runner` app flag is inserted with all roles; Admin → Apps can
  disable it, mark WIP, or restrict roles after migration.
- Existing Jetro Auth/profile approval gates apply; there is no separate Runner
  account.
- No Storage bucket is required for Runner in this phase (initials avatars).
- No realtime subscription for the general feed; event live positions use
  Realtime + polling only while the event page is open.
- Event live positions are opt-in and participant-only. Sharing stops when the
  page is left or the user presses Stop. Browser GPS may pause with the screen
  locked; this is not native background location sharing.
- Live positions expire after 10 minutes and are not stored as activity history.
- Route-linked events store a reference; editing the route later changes the
  event’s displayed route.
- No push notifications.
- No Realtime subscription for the general feed; lists refresh on
  navigation/actions.

---

## 4. Product/feature limitations

- Route discovery is list/search only; no popularity ranking or follow graph.
- Community feed has no follow graph; all approved members see public posts.
- No direct messages.
- No GPX import/export in the UI (data model supports converting later).
- No photo attachments on posts/activities.
- No server-side per-activity Open Graph preview. Public share links are
  tokenized/unlisted and render client-side; social crawlers see generic site
  metadata. The PNG share card is the intended Instagram/Facebook path.
- Share card maps use a stylized route drawing, not raster map tiles, so the
  canvas is never CORS-tainted and works offline.
- Public links are bearer capabilities: anyone with the URL can view that one
  activity until the owner revokes it. Tokens are 64-hex and unguessable, but
  they can be forwarded. Do not enable a public link for a private route/place
  you do not want to disclose.
- No automatic activity detection.
- No weekly/monthly recap email.
- No anti-cheat validation of uploaded GPS beyond field/range/speed checks.
- Split elevation values are approximate.
- Calorie estimates use a fixed 70 kg MET formula; no weight field yet.
- Challenge progress is per participant’s own activities; no team challenges.
- Leaderboard includes public activities only.
- There is no server-side rate limit beyond Supabase/RLS and payload caps.
- Feed pagination is cursor-based on `created_at`; simultaneous inserts can
  shift pages slightly.

---

## 5. Security notes / residual risks

- The static HTML is public on GitHub Pages; data is protected by RLS/RPCs.
- An approved member can call RPCs directly (e.g., submit a fabricated activity
  with plausible coordinates). RLS prevents reading others’ private data, but
  it cannot prove a run physically happened. Future anti-cheat can verify
  point consistency/time bounds server-side.
- `mock` is rejected by the production RPC, but local data is not a security
  boundary.
- Feed/post text is escaped in the UI. HTML is not allowed.
- Map tiles are third-party images; no user data is intentionally sent except
  normal HTTP request metadata (tile x/y, IP, user agent). The page uses
  `referrer: no-referrer`.
- The service-role key must never be placed in the frontend or `dist/`.

---

## 6. What the next developer should do first

1. Read `ARCHITECTURE.md`, `TRACKING-BRIDGE.md`, `API-CONTRACTS.md`.
2. Apply `migration/35_runner.sql` and verify RLS (see `TESTING.md`).
3. Run the web app locally, complete browser + mock runs.
4. Build the Capacitor shell and inject `window.JetroNativeTracking`.
5. Implement the 10 required bridge methods and session recovery.
6. Run the physical-device acceptance checklist.
7. Wire native sync ownership (`syncOwner`) and acknowledgement.
8. Replace the tile provider if required by traffic/commercial terms.
9. Add native crash/analytics reporting as needed.
10. Report any bridge contract deviation with `bridgeVersion` bumped.

---

## 7. Files to hand over

| Path | Purpose |
| --- | --- |
| `src/pages/runner.html` | App shell |
| `src/css/runner.css` | UI |
| `src/js/runner.js` | Controller |
| `assets/runner/*` | Providers, session, store, API, map, views |
| `migration/35_runner.sql` | Database/RLS/RPC |
| `migration/36_runner_public_share.sql` | Public token + anonymous replay RPC |
| `migration/37_runner_event_live.sql` | Event detail + live participant positions |
| `src/pages/runner-share.html` + `src/js/runner-share-page.js` | Public replay page |
| `assets/runner/runner-share-card.js` | PNG share cards |
| `scripts/runner_fixtures.mjs` / `local_runner.mjs` | Local simulation |
| `docs/runner/*` | This documentation set |
| `tests/unit/runner.test.mjs` / `tests/runner-check.mjs` | Tests |