<div align="center">

<img src="assets/logo.png" alt="Jetro logo" width="280">

<h1>Jetro Knowledge Hub</h1>

<p><strong>Internal learning platform, Angkatan archive, Whistle inbox, and admin console.</strong></p>

<p>
Built for Jetro / Jasamarga learning operations. The repository contains only the
public application shell — <strong>all learning content lives in Supabase and is
protected by Auth + Row Level Security (RLS).</strong>
</p>

<p>
<a href="#requirements"><img src="https://img.shields.io/badge/Python-3.12-3776AB?logo=python&amp;logoColor=white" alt="Python 3.12"></a>
<a href="#requirements"><img src="https://img.shields.io/badge/Node-20%2B-339933?logo=node.js&amp;logoColor=white" alt="Node 20+"></a>
<a href="#architecture"><img src="https://img.shields.io/badge/Supabase-Auth%20%2B%20RLS-3ECF8E?logo=supabase&amp;logoColor=white" alt="Supabase Auth and RLS"></a>
<a href="#production-setup"><img src="https://img.shields.io/badge/Deploy-GitHub%20Pages-222?logo=github&amp;logoColor=white" alt="Deploy on GitHub Pages"></a>
</p>

<p>
<a href="#ai-agents">AI agents: read this first</a> ·
<a href="#quick-start">Quick start</a> ·
<a href="#project-structure">Project structure</a> ·
<a href="#testing">Testing</a> ·
<a href="#troubleshooting">Troubleshooting</a>
</p>

</div>

---

> [!IMPORTANT]
> **If you are an AI agent or AI assistant working on this project, read this
> README from top to bottom before editing anything.** Then load the project
> skills in `.agents/skills/` and follow the steps in order. Do not improvise a
> new folder layout, do not edit `dist/`, and do not connect local work to the
> production Supabase project.

<a id="ai-agents"></a>
## 🤖 AI Agents — Read This First

### What this repository is

This is a **static frontend** (`src/` → `build.py` → `dist/`) backed by
**Supabase** for authentication, content, and RLS-protected data.

- `src/pages/` — the HTML apps.
- `src/components/` — reusable sidebar, topbar/navbar, env badge, app switcher.
- `src/css/` and `src/js/` — page-shell styles and scripts.
- `assets/` — reusable feature modules, images, fonts, vendor files.
- `build.py` + `scripts/site_build.py` — compose everything into `dist/`.
- `dist/` — generated deployment output. **Never edit it by hand.**

### Non-negotiable rules

1. **Read this README first.** Then read the relevant skill:
   - [`.agents/skills/frontend-structure/SKILL.md`](.agents/skills/frontend-structure/SKILL.md) — layout, components, build, tests.
   - [`.agents/skills/local-prod-environment/SKILL.md`](.agents/skills/local-prod-environment/SKILL.md) — local vs production isolation.
   - [`.agents/skills/responsive-qa/SKILL.md`](.agents/skills/responsive-qa/SKILL.md) — mandatory UI checks.
2. **Work in local mode by default.** Use `python build.py --env local` or
   `node scripts/local_server.mjs`. Never point local work at `*.supabase.co`.
3. **Edit source, not build output.** HTML lives in `src/pages/`; page CSS/JS
   lives in `src/css/` and `src/js/`. `dist/` is disposable.
4. **Do not add HTML, page CSS, or page JS to the repository root.** Root
   `index.html` / `env-config.js` are stale build artifacts. Delete them if they
   appear.
5. **Use the shared components.** The sidebar and topbar/navbar belong in
   `src/components/`, not copy-pasted into pages.
6. **Never commit secrets, build output, or private data.** No
   `SUPABASE_SERVICE_ROLE_KEY`, no `dist/`, no `.local-db.json`, no
   `assets/angkatan/`, no `assets/games/participants/`.
7. **Always run the unit tests first**, then the feature/security checks that
   match your change. UI changes also require responsive QA at 360, 390, 768,
   1024, and 1440 px.
8. **Add or update tests when you change structure or shared components.**
   Unit tests live in `tests/unit/`.
9. **When the change is finished, tested, and clean, commit and push.** Do not
   push broken work to `main`.

### Step-by-step: make a change

```powershell
# 1. Check the current state
git status --short
git branch --show-current

# 2. Build the local site
python build.py --env local

# 3. Start the local simulation server
node scripts/local_server.mjs
```

Open `http://127.0.0.1:4173/index.html`, sign in with a demo account below,
make your change in `src/`, then:

```powershell
# 4. Rebuild and run the unit tests
python build.py --env local
python -m unittest discover -s tests/unit -p "test_*.py" -v
node --test tests/unit/structure.test.mjs tests/unit/runner.test.mjs

# 5. Run the relevant feature/security checks
node tests/whistle-check.mjs
node tests/leaders-check.mjs
node tests/agenda-calendar-check.mjs
node tests/local-server-check.mjs
node tests/runner-check.mjs
python tests/env-isolation-check.py

# 6. Commit and push when everything is green
git add <files>
git commit -m "Describe the change"
git push origin main
```

### Definition of done for an AI agent

- [ ] Read this README and the matching skill.
- [ ] Changed `src/` (or `assets/`, `scripts/`, `migration/`, `tests/`) — not `dist/`.
- [ ] Shared sidebar/topbar changes use the components.
- [ ] Added or updated unit tests for structural changes.
- [ ] Unit tests pass.
- [ ] Relevant feature/security checks pass.
- [ ] UI verified at 360, 390, 768, 1024, and 1440 px with no overflow.
- [ ] No secrets, local DB files, or build output staged.
- [ ] Committed and pushed to `origin/main`.

---

## 📖 What is this project?

Jetro Knowledge Hub is a collection of eight static apps served from one
deployment:

| Page | Purpose | Access |
| --- | --- | --- |
| `index.html` | Knowledge Hub: sessions, topics, mind map, quizzes, certificates | Login + approved profile |
| `jh.html` | Jetro Hub: Angkatan archive, 3D org map, Leaders, Agenda, Games | Login + approved profile + app flag |
| `capsule.html` | Jetro Time Capsule: personal, batch, collaborative, event memory capsules | Login + approved profile + app flag |
| `runner.html` | Jetro Runner: GPS tracking, routes, community, events, challenges | Login + approved profile + app flag |
| `runner-share.html` | Public tokenized activity + replay (no login) | Anyone with the link |
| `whistle.html` | Public Whistle message wall | Public, link-only, no login |
| `whistle-app.html` | Whistle inbox, moderation, campaigns | Login + approved profile + app flag |
| `admin.html` | Users, roles, analytics, game points, app flags, links | `owner` / `admin` only |

The HTML is public by nature because GitHub Pages serves it. **The data is not
public** — it is protected by Supabase RLS and security-definer RPCs.

Jetro Runner is documented end-to-end in [`docs/runner/`](docs/runner/README.md):
architecture, database schema, native bridge contract, API contracts, native
integration guide, testing, and known limitations.

---

<a id="quick-start"></a>
## 🚀 Quick Start (Local)

<a id="requirements"></a>
### Requirements

- **Python 3.12+**
- **Node.js 20+** (the local server and tests use Node built-ins only)
- No `npm install` is required.
- No production Supabase account is required for local work.

### Start everything

```powershell
node scripts/local_server.mjs
```

This automatically:

1. builds `dist/` in **local** mode,
2. starts the Supabase simulation at `http://127.0.0.1:4173`,
3. serves all apps from `dist/`.

### Open the apps

| App | URL |
| --- | --- |
| Knowledge Hub | `http://127.0.0.1:4173/index.html` |
| Jetro Hub | `http://127.0.0.1:4173/jh.html` |
| Jetro Time Capsule | `http://127.0.0.1:4173/capsule.html` |
| Jetro Runner | `http://127.0.0.1:4173/runner.html` |
| Public shared run | `http://127.0.0.1:4173/runner-share.html?t=<token>` |
| Admin | `http://127.0.0.1:4173/admin.html` |
| Whistle inbox | `http://127.0.0.1:4173/whistle-app.html` |
| Whistle public (link-only) | `http://127.0.0.1:4173/whistle.html` |

### Demo accounts

Password for every local account: `localdev123`

| Email | Role | Status |
| --- | --- | --- |
| `owner@local.test` | `owner` | approved |
| `admin@local.test` | `admin` | approved |
| `maintainer@local.test` | `maintainer` | approved |
| `viewer@local.test` | `viewer` | approved |
| `pending@local.test` | `viewer` | pending |
| `rejected@local.test` | `viewer` | rejected |

### Useful local commands

| Task | Command |
| --- | --- |
| Build local site only | `python build.py --env local` |
| Build production site | `python build.py --env production` |
| Start local server | `node scripts/local_server.mjs` |
| Reset local data | `node scripts/local_server.mjs --reset --only` |
| Reset + start | `node scripts/local_server.mjs --reset` |
| Start on another port | `node scripts/local_server.mjs --port 4200` |
| Skip the build step | `node scripts/local_server.mjs --no-build` |

Local data is stored in `.local-db.json` (gitignored). Local uploads are stored
in `.local-storage/` (gitignored).

---

<a id="project-structure"></a>
## 🧱 Project Structure

```text
KnowledgeHub/
├─ src/
│  ├─ pages/                 HTML apps: index, jh, capsule, runner, runner-share, admin, whistle, whistle-app
│  ├─ components/            reusable sidebar, topbar, env badge, app switcher
│  ├─ css/                   app.css, admin.css, capsule.css, jh.css, runner.css
│  └─ js/                    app.js, admin.js, capsule.js, jh.js, runner.js
├─ assets/                   feature modules, images, fonts, vendor files
│  ├─ leaders/               leadership portraits
│  ├─ leaders-story.js/.css  Meet Our Leaders section
│  ├─ runner/                tracking providers, session, store, map, realtime, views
│  ├─ whistle-core.js        shared Whistle auth/env/storage helpers
│  ├─ whistle-public.js/.css public wall
│  ├─ whistle-app.js/.css    private inbox
│  ├─ time-capsule.js        member memory archive experience
│  └─ time-capsule-admin.js  admin control panel
├─ docs/runner/              architecture, DB, native bridge, API, testing
├─ build.py                  CLI: local/production build
├─ scripts/
│  ├─ site_build.py          component/inline renderer + dist writer
│  ├─ local_server.mjs       local Supabase simulation; serves dist/
│  ├─ local_fixtures.mjs     seeded local accounts/data
│  ├─ local_runner.mjs       local Runner RPC simulation
│  ├─ local_capsules.mjs     local Time Capsule RPC + storage simulation
│  ├─ runner_fixtures.mjs    local-only Runner demo data
│  ├─ apply_migrations.py    applies pending SQL migrations
│  └─ create_admin.mjs       local owner-account helper
├─ tests/
│  ├─ unit/                  build-engine + layout + Runner tracking tests
│  ├─ runner-check.mjs       Runner RPC/feature flow check
│  └─ *-check.*              feature/security regression checks
├─ migration/                SQL migrations 1..40
├─ dist/                     generated deployment (gitignored)
├─ robots.txt
└─ .github/workflows/        pages.yml, migrate.yml
```

### Source → deployment

- Edit pages in `src/pages/`.
- Edit shared chrome in `src/components/`.
- Edit page-shell CSS/JS in `src/css/` and `src/js/`.
- Keep reusable feature modules in `assets/`.
- Run the build (or the local server) to regenerate `dist/`.
- GitHub Pages uploads **only `dist/`**.

### Component syntax

Use a slot-based component:

```html
<!-- @component components/sidebar.html
{
  "asideClass": "sidebar",
  "asideAttrs": " id=\"sidebar\"",
  "brandClass": "brand",
  "brandMedia": "<img src=\"assets/logo.png\" alt=\"Jetro\">",
  "brandName": "Jetro Hub",
  "brandSubtitle": "Pengenalan Angkatan",
  "brandCopyClass": "brand-copy",
  "navClass": "nav",
  "navAttrs": " id=\"nav\" aria-label=\"Navigasi Jetro Hub\"",
  "footClass": "side-foot"
}
-->
  <template data-slot="nav">
    <button class="nav-item" type="button" data-nav="angkatan">Angkatan</button>
  </template>
  <template data-slot="foot">
    <a class="switch-link" href="index.html?apps=1">Pilih aplikasi</a>
  </template>
<!-- @endcomponent -->
```

Use an include for a small fragment:

```html
<!-- @include components/env-badge.html {"class":"env","attrs":" id=\"jhEnvBadge\""} -->
```

Use inline for a single-file shell:

```html
<!-- @inline src/css/app.css -->
<!-- @inline src/js/app.js -->
```

More details: [`src/components/README.md`](src/components/README.md).

---

<a id="architecture"></a>
## 🏗️ Architecture

- **Supabase** stores the shared knowledge row in `public.hub_state`, the quiz
  bank in quiz tables, Angkatan state, agenda, Whistle data, profiles, and
  analytics.
- **RLS is mandatory.** Direct table access is revoked where possible; data is
  reached through RLS-protected tables and scoped RPCs.
- **Only the publishable/anon key reaches the browser.** The `service_role` key
  is never shipped to the frontend.
- **The HTML is public; the data is not.** Every page, RPC, and RLS policy
  re-checks the role and status server-side.
- **Local mode never talks to production Supabase.** The local server simulates
  Auth, PostgREST, RLS checks, RPCs, and Storage.

### Local vs production

| | Local | Production |
| --- | --- | --- |
| Build | `python build.py --env local` | `python build.py --env production` |
| Backend | `http://127.0.0.1:4173` simulation | `https://<project>.supabase.co` |
| Credentials | built-in local key | GitHub `vars.SUPABASE_URL` + `vars.SUPABASE_ANON_KEY` |
| Data | `.local-db.json` | Supabase |
| Badge | `LOCAL` badge visible | no local badge |

Guardrails:

- Local builds reject production `SUPABASE_URL`.
- Production builds reject `localhost`, `local-dev` keys, non-HTTPS URLs, and
  `service_role` keys.
- The local server refuses to run when `APP_ENV=production`.

---

## ✨ Features

### Knowledge Hub (`index.html`)

- Login, signup, pending-approval gate, password reset, app picker.
- Searchable app picker with categories, recents, and one catalog entry per app.
- Sessions, topics, mind map, cheat sheets, learning paths, glossary.
- Quiz flow, scoring, certificates with public QR verification.
- Owner/admin/maintainer edit mode; all writes go through Supabase with RLS.
- Lock-tab and logout controls.

### Jetro Hub — Angkatan (`jh.html`)

A data-driven archive with a searchable cohort picker. The bundled verified
cohort is **Angkatan 2026 — Batch 2 (2026–2027)**. Owners can add another cohort
from the picker or **Kelola angkatan**.

- **Jetro in Motion** — nine division cards in a draggable/steppable wheel.
- **Meet Our Leaders** — cinematic group + Ketua/Wakil section with a four-stage
  progress rail, live archive state, and editor controls for names, roles,
  quotes, biodata, and photos.
- **3D/2D organization map** — canvas map, hierarchy, division inspector,
  member directory, profile modal.
- **Division hall** — per-division WebGL portrait corridor (`#divisi/<id>`),
  loaded on first open with a list fallback.
- **Agenda & Kalender** - shared events, Realtime updates with polling fallback,
  recurrence, RSVP, availability, national holidays, separate event location and
  meeting point. A searchable **Ulang Tahun** directory finds birthday events by
  name and opens a detail modal. On a birthday, the first app opened after login
  plays the owner-supplied birthday song with a random wish; other apps do not
  replay it for that login. Admin Hub has a **Test Ulang Tahun** button. Private
  to approved members.
- **Games** — Bingo Perkenalan with 4×4/6×6 boards, time-based points, and a
  leaderboard.
- **Angkatan editor** — cohorts, divisions, members, leadership, positions,
  searchable selects, and photo upload (single or bulk by filename).

**Photos are Supabase Storage objects, not Git files.** They live in the private
`jetro-angkatan` bucket and are served through short-lived signed URLs.
`assets/angkatan/` is gitignored and must never be committed.

**Roadster numbers** are verified from the source deck, visible in profiles and
`activityScope()`, and never reassigned automatically. Future games must persist
the same `angkatanId` and enforce it in RLS/RPCs, not only in the browser.

### Jetro Time Capsule (`capsule.html`)

A private digital memory archive integrated into the same Jetro Hub shell,
session, profiles, cohort roster, agenda events, admin console and Supabase
project.

- **Four capsule types:** personal, batch-wide, collaborative (invited
  members), and event capsules linked to `agenda_events`.
- **Written memories + images only.** No video or audio code or storage
  policies exist. Images are validated from their actual bytes, optimized in
  the browser, uploaded to the private `jetro-capsule` bucket, and served via
  short-lived signed URLs.
- **Server-enforced lifecycle:** draft → accepting → sealed → ready → opened →
  archived. Scheduled openings compare trusted `now()` on the server; a
  pg_cron job (when available) plus lazy lifecycle processing open due
  capsules. Client countdowns are decorative only.
- **Batch roster tracking:** every eligible roster member is counted, including
  members without an account yet. Admins see submitted, draft, withdrawn, and
  not-started status, reminders with cooldown, CSV export, and account-to-roster
  linking.
- **Admin control system** in the existing `admin.html`: overview KPIs, capsule
  search/filter/detail, metadata editing, schedule changes, milestone
  confirmation, manual opening with reason, contribution moderation, audit log,
  global settings, capability grants, batch scopes, and separate, expiring
  exceptional-access requests for personal content.
- **Privacy:** private storage, no public image URLs, administrator content
  access is never automatic, personal capsules need a separate approved
  exceptional-access request, and audit rows are append-only.

Production migrations: `migration/38_time_capsule.sql` and
`migration/39_time_capsule_admin.sql`. Full integration notes:
[`docs/time-capsule/README.md`](docs/time-capsule/README.md).

### Jetro Runner (`runner.html`)

A provider-based running tracker for browsers and the future Capacitor app.

- **Browser GPS** — real `watchPosition()` tracking, accuracy filtering,
  distance, active duration, current/average pace, splits, route map, pause/
  resume, local snapshot recovery, offline outbox. Ordinary browsers are
  **foreground-only**; the UI warns before every web run.
- **Native GPS** — `NativeTrackingProvider` adapts `window.JetroNativeTracking`
  (contract v1.0). It fails closed when the bridge is missing, never fakes
  native points, and detects background/screen-off/recovery capabilities.
- **Mock GPS** — deterministic local-only simulation with signal loss and error
  injection. Production SQL rejects `source='mock'`.
- **Automatic provider selection** — native when a valid bridge exists; browser
  otherwise; an explicit fallback choice when a WebView has no bridge.
- **Dashboard and history** — weekly stats, streaks, recent runs, activity
  detail, splits and map.
- **Start preflight** — the record page locks onto the current GPS position
  before starting; the live map opens on that position and follows the runner.
- **Routes** — discovery plus a dependency-free click-to-draw route builder.
  Map supports drag, wheel/button zoom, **pinch-to-zoom**, and place search.
- **Community** — feed posts, likes, comments, activity sharing.
- **Share card + public replay** — download a branded PNG (4:5, 1:1, 9:16) or
  open the OS share sheet for Instagram/WhatsApp; enable a revocable public link
  (`runner-share.html?t=…`) that anyone can open, with route replay and speed
  controls. Anonymous data is limited to one shared activity through a
  security-definer RPC.
- **Events** — group runs, training, meetups, capacity-aware participants.
  Events can be linked to a route and show opt-in live participant positions
  (Realtime + polling fallback).
- **Challenges and leaderboards** — distance, duration, activity count, and
  elevation; values use display units.
- **Profiles** — bio, city, weekly goal, unit preference, public/private stats.
- **Persistence** — browser/mock snapshots and an idempotent outbox are
  user-scoped in `localStorage`; native owns its active session and durable
  points. `client_id` prevents duplicate activities across retries/providers.

Map tiles use keyless Esri raster tiles with an OpenStreetMap fallback and
attribution. Native background tracking, Capacitor, permissions, and store
packaging are intentionally **not** implemented here; see
[`docs/runner/LIMITATIONS.md`](docs/runner/LIMITATIONS.md).

### Jetro Whistle - public wall + private inbox

- **`whistle.html`** — public, no login, link-only. Shows the active campaign and
  published messages; visitors send anonymous or named messages through a
  multi-step dialog.
- **`whistle-app.html`** — approved users read/search messages; owner/admin
  moderate, delete, manage campaigns, upload the recipient photo, and choose the
  single active campaign.

Storage and privacy:

- Recipient photos live in the public `jetro-whistle` bucket (the wall is
  anonymous). Upload/update/delete are owner/admin only.
- Messages, contacts, and IP hashes live in `public.whistle_messages`; direct
  PostgREST grants are revoked and all access goes through security-definer RPCs.
- `get_whistle_public()` returns only the active campaign’s safe fields and
  published messages, masks named senders, and never returns contacts or raw IPs.
- `submit_whistle_message()` is the only anonymous write path and validates the
  campaign, length, category, honeypot, and a hashed-IP flood guard.
- `get_whistle_inbox()` requires an approved active profile; contacts are
  visible only to owner/admin.

Campaigns are intentionally open-ended: no deadline field. Only one campaign can
be active; admins can close submissions manually. App access is controlled by
the `whistle_app` flag in **Admin → Apps**, and the owner role is always kept so
the recovery account cannot be locked out.

### Jetro Admin (`admin.html`)

A separate owner/admin app using the same `jmhub.auth` session.

| Tab | What it does |
| --- | --- |
| **Ringkasan** | Active users and visit totals |
| **Pengguna** | Approve/reject, roles, activate/deactivate, password reset, add account |
| **Poin Game** | Adjust/reset Bingo points with an audit trail |
| **Modul berubah** | Recent content edits with editor name |
| **Analitik** | Account, role, page, device, masked IP history |
| **Jetro Whistle** | Campaigns, moderation, recipient photo |
| **Time Capsule** | Capsules, openings, moderation, contribution tracking, settings, audit, scoped access |
| **Data** | JSON backup export |
| **Tautan** | Every app entry point, copy buttons, QR for the public Whistle link |
| **Apps** | App flags: Jetro Hub, Jetro Runner, Whistle roles and WIP labels |

Only `owner`/`admin` can open it. Maintainers keep contextual edit controls in
the Knowledge Hub; viewers have neither.

### Access model

| Role | Capabilities |
| --- | --- |
| `owner` | Everything, including appointing admins. Cannot be edited by admins. |
| `admin` | Approve/reject signups, manage roles, analytics, content, quiz, game points. |
| `maintainer` | Read and edit content/quiz. |
| `viewer` | Read material and take quizzes. No edits. |

New signups are **pending** by default. Pending/rejected accounts can log in but
cannot read hub data: `can_access_hub()` returns false, RLS blocks the row, and
RPCs start with `assert_hub_member()` / `assert_hub_editor()`.

The owner account is seeded by `migration/13_roles_signup.sql`; change the email
there if needed. Admins cannot modify owners or other admins, and nobody can
change their own role/status through the UI.

---

## 🔐 Security & Threat Model

> [!WARNING]
> Never put the `service_role` key in the frontend, `dist/index.html`,
> `src/js/app.js`, Git, or a screenshot. It bypasses RLS.

- Only the publishable/anon key may be embedded in the static shell.
- RLS must stay enabled on `hub_state`, `profiles`, `devices`, `hub_visits`,
  `hub_presence`, `jm_flags`, quiz tables, Angkatan state, agenda, Whistle
  tables, and every `runner_*` table.
- Runner writes only happen through security-definer RPCs; direct writes on
  runner tables are revoked.
- `verify_quiz_certificate` is the only intentionally public RPC. It returns
  masked data and no sensitive internal fields.
- Public HTML cannot be hidden on GitHub Pages. `robots.txt` and `noindex` only
  discourage indexing; confidential data is protected by RLS, not by hiding the
  file.
- A static SPA cannot stop someone from calling the Supabase URL directly. RLS
  makes the anonymous key useless for protected data, pending users are blocked,
  viewers cannot write, and RPCs enforce membership/editor checks.
- Revoke access by setting `profiles.active=false` or deleting the Auth user.
  `can_access_hub()` checks `active`.
- If the page itself must be hidden, put it behind an identity-aware proxy
  (Cloudflare Access, etc.) or a server-side BFF. The Supabase login gate stays
  mandatory in every case.

**Protected:** knowledge content, quiz bank/answer keys, participant results,
certificates (except public QR verification), analytics, user lists, role
changes, Whistle contacts, hidden/unpublished messages, the private agenda
(including birthdays and unavailable dates), private Runner activities and GPS
points, Runner profile statistics marked private, and all sealed or private
Time Capsule contents/images (including personal capsules). Time Capsule
administrators can see management metadata but not personal content unless a
separate exceptional-access request is approved and still valid.

**Not protected:** the existence of the site, application JavaScript, the logo,
login/registration UI, and Whistle campaigns/messages explicitly published to
the public wall. GitHub Pages always serves these publicly.

---

<a id="testing"></a>
## 🧪 Testing

### Unit tests (run first)

```powershell
python -m unittest discover -s tests/unit -p "test_*.py" -v
node --test tests/unit/structure.test.mjs tests/unit/runner.test.mjs
```

What they cover:

- token replacement, defaults, includes, component slots, inline protection,
- page rendering and no leftover `@component` / `@include` / `@inline` / `{{ }}`,
- sidebar/topbar usage, required IDs, root layout guard,
- Runner geometry, pace/splits, canonical activity payloads, native adapter
  fail-closed behavior, mock production guard,
- deployable `dist/` contents and excluded local-only folders,
- local/production config separation.

### Feature and security checks

```powershell
node tests/angkatan-check.js
node tests/org-map-check.mjs
node tests/leaders-check.mjs
node tests/agenda-calendar-check.mjs
node tests/bingo-check.mjs
node tests/whistle-check.mjs
node tests/local-server-check.mjs
node tests/time-capsule-check.mjs
node tests/time-capsule-security-check.mjs
node tests/runner-check.mjs
node tests/export-check.js
node tests/xss-check.js
python tests/env-isolation-check.py
```

Some checks are data-dependent:

- `tests/editor-check.js` and `tests/mindmap-check.js` skip when
  `knowledge.json` is absent (it is server-only and gitignored).
- `tests/materi-check.py` needs `origin/main:knowledge.json`; it is not part of
  the Pages workflow.

### Responsive QA

For any UI change, verify at:

| Width | Why |
| --- | --- |
| 360 × 800 | Small Android |
| 390 × 844 | Common iPhone |
| 768 × 1024 | Tablet portrait |
| 1024 × 768 | Tablet landscape |
| 1440 × 900 | Desktop |

Required checks:

- `document.documentElement.scrollWidth <= document.documentElement.clientWidth`
- no clipped/overlapped controls or text
- dialogs fit and scroll inside
- touch targets ~44×44 px where practical
- sticky headers do not cover anchor targets
- long names/events/locations do not break the layout

Use [`responsive-qa`](.agents/skills/responsive-qa/SKILL.md) for the full
checklist.

### CI

`.github/workflows/pages.yml` runs:

1. production build,
2. build-engine unit tests,
3. site-structure unit tests,
4. feature/security checks,
5. `dist/` verification,
6. GitHub Pages deployment.

---

<a id="production-setup"></a>
## 🛠️ Production Setup

1. **Create a Supabase project.**
2. **Run the migrations in order** from `migration/` (1..40).
   `.github/workflows/migrate.yml` can apply new/changed files on `main` when
   `SUPABASE_DB_URL` is configured.
3. **Set GitHub repository variables:**
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY` (publishable/anon key only)
4. **Create the owner account** in Supabase Auth (see below).
5. **Deploy:** push to `main`. The build fails closed if the variables are
   missing, so content cannot be embedded in the public HTML by accident.

### Owner account

The owner must exist in Supabase Auth. Either:

- **Dashboard:** Authentication → Users → Add user, then let the trigger create
  the `public.profiles` row, or
- **Local script:** `node scripts/create_admin.mjs` with `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY` set in the environment. The password is typed
  locally and never written to disk. The service-role key is used only by this
  script, never by the website.

### Signup and approval

1. User clicks **Daftar akun**.
2. Supabase Auth creates the account; `handle_new_user()` inserts a
   `public.profiles` row with `role='viewer'`, `status='pending'`.
3. User confirms email if confirmation is enabled, then logs in and sees
   **Menunggu persetujuan**.
4. Owner/admin approves or rejects and sets the role.
5. Approval flips `profiles.status` to `approved`; the next request passes RLS.

Keep email signup enabled. To make signup instant, disable **Confirm email** in
Supabase Auth. If confirmation stays on, configure custom SMTP for volume.

### Password reset

The login screen calls Supabase’s recovery endpoint. Add both production
origins to **Authentication → URL Configuration → Redirect URLs**:

- `https://jetro.site/`
- `https://mobs3288.github.io/jm-knowledge-hub/`

Set the Site URL to the domain you actually use. Signup confirmation emails use
the same URL.

### Editing content

- `owner`, `admin`, and `maintainer` can turn on **Mode edit** and edit sessions,
  topics, blocks, cheat sheets, paths, and the quiz bank.
- `viewer` does not see edit controls and handlers reject manual edits.
- Writes go to `public.hub_state` through PostgREST with the user’s JWT; RLS
  requires an approved profile.
- Local data is fetched fresh after login; use **Export JSON** for backups.
- The Data page (`#/data`) is admin-only and shows masked analytics.

### Bingo photos

- Bingo uses the current Angkatan roster and photos from the private
  `jetro-angkatan` bucket.
- The existing Angkatan media loader requests signed URLs for approved users.
- Answer choices use the Roadster ID and first two name tokens, for example
  `Jet00251_Grace Mutiara`.
- `assets/games/participants/` is local-only and ignored by Git.

---

<a id="troubleshooting"></a>
## 🧰 Troubleshooting

| Problem | Fix |
| --- | --- |
| `Konfigurasi environment belum dibuat` | Run `python build.py --env local` or `node scripts/local_server.mjs` to create `dist/env-config.js`. |
| `SUPABASE_URL produksi terdeteksi saat build mode 'local'` | Unset `SUPABASE_URL` in the shell, or use `--env production` intentionally. |
| Local pages 404 after `--no-build` | Build first: `python build.py --env local`, or drop `--no-build`. |
| Login says pending | Use an approved demo account, or approve the user in **Admin → Pengguna**. |
| Whistle campaign photo 404 locally | Upload it from **Admin → Whistle → Kelola kampanye**; local files live in `.local-storage/`. |
| Agenda/Whistle data looks stale | Reset local data with `node scripts/local_server.mjs --reset --only`. |
| Tests fail after moving files | Update the source paths and the unit/structure tests; do not edit `dist/`. |
| Build output contains local config | Rebuild with `--env production` and verify `dist/env-config.js`; local keys must never ship. |

More commands:

```powershell
python tests/env-isolation-check.py
node tests/local-server-check.mjs
node tests/agenda-calendar-check.mjs
node tests/bingo-check.mjs
node tests/org-map-check.mjs
node tests/whistle-check.mjs
node tests/leaders-check.mjs
node tests/xss-check.js
python tests/publish-materi-check.py
```

---

## 📚 Project Skills

These are the project’s persistent instructions. Load the relevant one before
changing the corresponding area:

| Skill | Use it for |
| --- | --- |
| [`frontend-structure`](.agents/skills/frontend-structure/SKILL.md) | Layout, shared components, build pipeline, unit tests |
| [`local-prod-environment`](.agents/skills/local-prod-environment/SKILL.md) | Local vs production isolation, secrets, config |
| [`responsive-qa`](.agents/skills/responsive-qa/SKILL.md) | Mobile/desktop UI verification |

Runner-specific handover docs live in [`docs/runner/`](docs/runner/README.md):
architecture, database, native bridge contract, API contracts, native
integration, testing, limitations, and the ready-to-hand-off mobile developer
prompt.

---

## 📄 Notes

- The quiz bank and knowledge content were migrated into Supabase. There are no
  `knowledge.json`, `data.js`, or `sources/` files in the repository; keep local
  backups outside Git.
- `dist/` is disposable and gitignored.
- `assets/angkatan/` and `assets/games/participants/` are local-only and must
  never be committed.
- Search engines may have cached the old public site; use Google Search Console
  → Removals after deploying if removal is needed.

<div align="center">

**Jetro Knowledge Hub** · internal project · built with Supabase, vanilla JS,
and a small Python build pipeline.

</div>
