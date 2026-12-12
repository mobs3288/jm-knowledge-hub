# Jetro Runner — Handover Index

Start here. This folder is the complete handover for the Runner web scaffold.

| Document | Read it for |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Scope, file map, providers, persistence, security, navigation, map |
| [DATABASE.md](DATABASE.md) | Tables, RLS, RPCs, ownership, verification queries |
| [TRACKING-BRIDGE.md](TRACKING-BRIDGE.md) | Exact native bridge methods, events, point/activity schemas, recovery matrix |
| [NATIVE-INTEGRATION.md](NATIVE-INTEGRATION.md) | Capacitor/Android/iOS integration checklist and native architecture |
| [API-CONTRACTS.md](API-CONTRACTS.md) | Web ↔ Supabase RPC payloads, responses, error cases, local simulation |
| [TESTING.md](TESTING.md) | Unit, API, browser, offline, responsive, physical-device tests |
| [LIMITATIONS.md](LIMITATIONS.md) | Known web/native/backend limits and unfinished dependencies |
| [MOBILE-DEVELOPER-PROMPT.md](MOBILE-DEVELOPER-PROMPT.md) | Ready-to-hand-off brief for the Capacitor/native developer |

---

## Quick facts

- App URL: `/runner.html`
- Auth: existing Jetro Supabase session (`jmhub.auth`), approved members only
- App flag: `jetro_runner` (owner/admin/maintainer/viewer by default)
- Database migration: `migration/35_runner.sql`
- Local server: `node scripts/local_server.mjs` → <http://127.0.0.1:4173/runner.html>
- Providers: browser (real), mock (local only), native (bridge adapter)
- Native bridge: `window.JetroNativeTracking` (contract version 1.0)
- Sharing: PNG card (4:5/1:1/9:16) + tokenized public replay link
- Public page: `runner-share.html?t=<token>` (no login, revocable)
- Map: keyless Esri raster tiles, OSM fallback; no API key
- Database: migrations `35_runner.sql` + `36_runner_public_share.sql` + `37_runner_event_live.sql`
- Events: optional route link + opt-in live participant positions (Realtime/polling)
- No service-role key or secret is used by the web app

---

## Configuration variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `APP_ENV` | build | `local` or `production`; build fails closed |
| `SUPABASE_URL` | build (production) | Supabase project URL (HTTPS) |
| `SUPABASE_ANON_KEY` | build (production) | Publishable/anon key only |
| `SUPABASE_DB_URL` | migration script | DBA connection for `apply_migrations.py`; never frontend |
| `LOCAL_SUPABASE_URL` | local build | Must be loopback/local |
| `LOCAL_SUPABASE_KEY` | local build | Local simulation key |
| `LOCAL_DEV_PASS` | local server | Overrides the local demo password |

Runner does **not** need a tile API key today. If you switch tile providers,
update `assets/runner/runner-map.js` and the page CSP if the host is not
allowed by `img-src https:`.

---

## Status

| Area | State |
| --- | --- |
| Web app, routing, responsive UI | Done |
| Browser GPS provider | Done, foreground-only by design |
| Mock provider | Done, local-only |
| Native adapter | Done, waits for a real bridge |
| Supabase schema/RLS/RPC | Done in migration 35 |
| Local simulation + fixtures | Done |
| Community, routes, events, challenges, profile | Done |
| PNG share cards + tokenized public replay | Done |
| Route-linked events + live participant positions | Done |
| Native background GPS / Capacitor | **Out of scope** — next developer |
| Real-device native testing | **Pending** — next developer |
| Production tile provider (scale) | Optional replacement documented |
