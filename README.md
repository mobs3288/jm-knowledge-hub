# Jetro Knowledge Hub

Internal learning platform built from the Kejasamargaan training notes. The
repository contains only the public application shell. **Learning content lives
in Supabase and is protected by Supabase Auth + Row Level Security (RLS).**

## Architecture

- `index.html` is built from `template.html`, `app.css`, and `app.js`. It contains
  the login screen and the app shell, but **no learning content**.
- `jh.html` is the Jetro Hub Angkatan experience. It uses the same Supabase Auth
  session as the Knowledge Hub.
- Supabase stores the shared knowledge row in `public.hub_state` and the quiz
  bank in the quiz tables. Direct table access is revoked; data is reached
  through RLS-protected tables and scoped RPCs.
- The browser only uses the **publishable/anon key**. The `service_role` key is
  never shipped to the browser.
- GitHub Pages serves only `index.html`, `jh.html`, `admin.html`, `robots.txt`,
  and `assets/`. The HTML is public by nature; the data is not.

### Jetro Hub Angkatan

`jh.html` is a data-driven archive. The only visible cohort is **Angkatan 2026 —
Batch 2 (2026–2027)**; unsupported cohorts are not rendered.

- `assets/angkatan-data.js` — seed/fallback data, one object per cohort.
- `assets/angkatan.js` — 3D canvas map, 2D hierarchy, division inspector,
  directory, Roadster lookup, and profile modal.
- `assets/angkatan.css` / `assets/angkatan-editor.css` — presentation.
- `assets/angkatan-editor.js` — owner/admin/maintainer editor: add/edit cohort,
  divisions, members, leadership, positions, searchable selects, and photo
  upload (single or bulk by filename).
- `migration/20_angkatan_storage.sql` — private Storage bucket
  `jetro-angkatan` plus RLS policies.
- `migration/21_angkatan_state.sql` — editable `public.angkatan_state` JSON row
  with editor-only writes.

Member photographs are **Supabase Storage objects**, not files in Git. The
bucket is private; the page requests short-lived signed URLs after login. The
`assets/angkatan/` working folder is gitignored and must never be committed.

#### Editing

1. Sign in as `owner`, `admin`, or `maintainer`.
2. Open **Kelola angkatan**.
3. Edit any cohort field, add divisions/members, set the Ketua/Wakil, assign a
   division coordinator, or upload photos.
4. Bulk upload matches each filename to a member by normalized full name or
   member id (for example `Rafi Kamil Arief.webp` or `rafi-kamil-arief.jpg`).
   Unmatched files can be assigned manually.

All editor dropdowns are searchable. Changes are saved to
`public.angkatan_state`; photos are uploaded to the private bucket. The
Knowledge Hub quiz system is intentionally untouched — the new Jetro Hub games
module is a separate future integration.

#### Roadster lookup

Every member has a verified `JETRO Roadster` number from the source deck.
The directory exposes a quick lookup that accepts `JET00280` or `280`. Invalid
numbers show a not-found state; numbers are never reassigned automatically.

#### Future games isolation

`window.JetroAngkatan.activityScope()` returns the active `angkatanId`, member
ids, full names, and Roadster numbers. The games developer must persist the same
`angkatanId` on activities, attempts, and leaderboards, and enforce it in
Supabase RLS/RPCs — not only in the browser. The current UI exposes only
`2026-b2` and labels the games section with that scope.

## Access model

| Role | Capabilities |
| --- | --- |
| `owner` | Everything, including appointing admins. Cannot be edited by admins. |
| `admin` | Approve/reject signups, manage maintainer/viewer roles, analytics, content, quiz. |
| `maintainer` | Read and edit content/quiz. |
| `viewer` | Read material and take quizzes. No edits. |

New signups are **pending** by default. Pending and rejected accounts can log in
but cannot read any hub data: `can_access_hub()` returns false, RLS blocks the
row, and every quiz/analytics RPC starts with `assert_hub_member()` or
`assert_hub_editor()`.

The owner account is `pepsimanps4@gmail.com` (change it in
`migration/13_roles_signup.sql` if needed).

## Admin app (`admin.html`)

Admin functions live in a separate app, not inside every menu. It is the
**Admin** card in the app picker and uses the same `jmhub.auth` Supabase session
as the Knowledge Hub.

Tabs:

- **Ringkasan** — active users now and visit totals.
- **Pengguna** — approve/reject, roles, activate/deactivate, send password
  reset, and **Tambah akun** (name/email/temporary password/role).
- **Modul berubah** — recent content edits with editor name.
- **Analitik** — account, name, role, page, device, and masked IP history.
- **Data** — export a JSON backup.
- **Apps** — Jetro Hub **WIP** toggle and role access list. If WIP is on, only
  the selected roles can open Jetro Hub; if off, all approved roles can. The
  picker card shows **WIP** and is disabled for roles without access.

Only `owner`/`admin` can open it; maintainers keep contextual edit controls in
the Knowledge Hub, and viewers have neither. `admin.html` is statically public
like every GitHub Pages file, but every RPC and RLS policy re-checks the role
server-side. The main Knowledge Hub nav no longer carries the old `Data &
pengaturan` and `Kelola pengguna` menus.

## Public signup and approval

1. A user opens the site and clicks **Daftar akun**.
2. Supabase Auth creates the account. The `handle_new_user()` trigger inserts a
   `public.profiles` row with `role='viewer'`, `status='pending'`.
3. The user confirms their email if email confirmation is enabled, then logs in.
   They see **Menunggu persetujuan**.
4. An owner/admin opens **Kelola pengguna** (`#/users`), approves or rejects the
   account, and sets the role.
5. Approval flips `profiles.status` to `approved`; the next request passes RLS.

### Creating the owner / first admin

The owner account must exist in Supabase Auth. Either:

- **Dashboard:** Authentication → Users → Add user. Use
  `pepsimanps4@gmail.com`, set a strong password, and enable auto-confirm.
  The trigger makes that email `owner/approved`.
- **Local script:** `node scripts/create_admin.mjs` with
  `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set in the environment. The
  password is typed locally and is never written to disk. The service-role key
  is used only by this local script, never by the website.

### Signup confirmation and admin-created accounts

- Keep **email signup enabled**; the approval gate is `profiles.status='pending'`.
- To make signup instant (no confirmation email), turn off
  **Confirm email** in Supabase → Authentication → Sign In / Providers → Email.
  New accounts then receive a session immediately, still show the pending
  screen, and cannot read data until an admin approves them.
- If confirmation stays on, the user must confirm before logging in; Supabase's
  built-in mailer has strict rate limits. Configure custom SMTP for volume.
- **Admin add account:** open the **Kelola pengguna** page and use
  **Tambah akun baru di Supabase Auth**. Creating Auth users requires the
  service-role/Admin API, so it must happen in the Supabase dashboard (or a
  server-side Edge Function), never in the static browser app. Add the user,
  then approve/set their role on the same admin page.

### Profile, lock, and live users

- Users edit **Nama lengkap**, **Nama panggilan**, and **Bidang** from the
  account dialog (top-right name). The name is shown in the top bar, the app
  picker, and the admin list.
- The **🔒 Kunci** button locks the tab and clears rendered content; reopening
  requires the account password. The separate **⎋ Keluar** button logs out and
  clears the Supabase session.
- Admins see **Aktif sekarang** and **Riwayat kunjungan** with the account,
  name, nickname, role, path, and masked IP. This is admin-only via
  `get_hub_live_users()` / `get_hub_recent_users()`.

### Password reset

The login screen has **Lupa password?**. It calls Supabase's recovery endpoint
and the reset link returns to the current origin; the app detects
`type=recovery` and opens the change-password dialog. Add both
`https://jetro.site/` and `https://mobs3288.github.io/jm-knowledge-hub/` to
Supabase Authentication → URL Configuration → Redirect URLs (and set the Site URL
to the domain you actually use) or the link falls back to localhost. Signup
confirmation emails use the same Site URL.

## Setup

1. Create a Supabase project.
2. Run the SQL migrations in order: `migration/1_schema.sql` through
   `migration/13_roles_signup.sql`. The included
   `.github/workflows/migrate.yml` applies new/changed files on `main` when the
   `SUPABASE_DB_URL` secret is configured.
3. Set the GitHub repository variables `SUPABASE_URL` and
   `SUPABASE_ANON_KEY` (publishable key only).
4. Create the owner account (see above).
5. Deploy. The build fails closed if the Supabase variables are missing, so
   content cannot be embedded in the public HTML by accident.

The quiz bank and knowledge content were migrated into Supabase. There are no
`knowledge.json`, `data.js`, or `sources/` files in the repository; keep local
backups outside Git.

## Editing content

- `owner`, `admin`, and `maintainer` accounts can turn on **Mode edit** and edit
  sessions, topics, blocks, cheat sheets, paths, and the quiz bank.
- `viewer` accounts do not see edit controls and the action handlers reject
  edits even if called manually.
- Writes go to `public.hub_state` through PostgREST with the user's JWT; RLS
  requires an approved profile.
- Local data is kept in memory only. Reloading the page requires a valid session
  and fetches fresh data. Use **Export JSON** for backups.
- The Data page (`#/data`) is admin-only and shows masked analytics.

## Security rules

- **Never** put the `service_role`/secret key in the frontend, `index.html`,
  `app.js`, Git, or a screenshot. It bypasses RLS.
- Only the publishable/anon key may be embedded in the static shell.
- RLS must stay enabled on `hub_state`, `profiles`, `devices`, `hub_visits`,
  `hub_presence`, `jm_flags`, and the quiz tables.
- `verify_quiz_certificate` is the only intentionally public RPC (QR
  verification). It returns masked NK and no sensitive internal fields.
- Public HTML cannot be made secret on GitHub Pages. `robots.txt` and the
  `noindex` meta tag discourage search engines, but a determined person can still
  fetch the HTML. Confidential data is protected by RLS, not by hiding the file.
- **Direct API calls:** a static SPA cannot prevent someone from calling the
  Supabase URL directly. What it *can* do, and does, is make the anonymous key
  useless for data: RLS returns 401/0 rows, pending accounts are blocked by
  `can_access_hub()`, viewers cannot write, and quiz/analytics RPCs start with
  `assert_hub_member()`/`assert_hub_editor()`. An **approved** user can still
  call APIs that their role allows; that is inherent to a browser app. To stop
  even that, you would need a server-side proxy/BFF and rate limiting, which is a
  different architecture.
- Search engines may already have cached the old public site. After deploying,
  use Google Search Console → Removals if you need to request removal.
- Revoke access by setting `profiles.active=false` or deleting the Auth user.
  `can_access_hub()` checks `active`.
- The owner can appoint admins. Admins cannot modify owners or other admins, and
  nobody can change their own role/status through the UI.

## Repo structure

```
KnowledgeHub/
├─ index.html              generated public shell (gitignored)
├─ template.html           HTML shell
├─ app.css / app.js        UI and application logic
├─ build.py                shell builder (fails without Supabase config)
├─ jh.html                 Jetro Hub shell + shared Supabase session
├─ admin.html / admin.css / admin.js   separate Admin app (owner/admin only)
├─ robots.txt              disallow indexing
├─ assets/                 logo and QR helper
├─ migration/              1..17 SQL migrations
├─ scripts/
│  ├─ apply_migrations.py  applies pending SQL once
│  └─ create_admin.mjs     local owner-account creator (service key stays local)
├─ tests/                  dependency-free checks
└─ .github/workflows/      pages.yml, migrate.yml
```

## Threat model notes

Protected: knowledge content, quiz bank/answer keys, participant results,
certificates (except public QR verification), analytics, user list, and role
changes.

Not protected: the fact that the site exists, the application JavaScript, the
logo, and the login/registration UI. GitHub Pages always serves these publicly.

If you need the **page itself** hidden (not just the data), put the site behind
an identity-aware proxy such as Cloudflare Access, or host it on a platform with
built-in SSO. The Supabase login gate remains mandatory in every case.

---

## Local Development vs Production Environment Separation

This project enforces strict isolation between **local development (`local`)** and **production (`production`)**.

### How Local Mode Works

- **Default environment:** Running `python build.py` (without `--env`) or `node scripts/local_server.mjs` always defaults to `local` mode.
- **Zero production dependencies:** Local mode does not require `.env`, production Supabase credentials, or internet access.
- **Isolated local simulation server:** `scripts/local_server.mjs` serves all static apps (`index.html`, `jh.html`, `admin.html`) on `http://127.0.0.1:4173` and simulates Supabase Auth (`/auth/v1/*`), PostgREST (`/rest/v1/*`), RLS role/status checks, and all RPCs (`/rest/v1/rpc/*`) backed by `.local-db.json` (gitignored).
- **Visual indicator:** A `LOCAL` badge is shown in the top bar of Knowledge Hub, Jetro Hub, and Admin when running in `local` mode.
- **Runtime & build guardrails:** `build.py` and the browser apps (`app.js`, `admin.js`, `jh.html`) fail loudly if a production `*.supabase.co` URL is used in `local` mode, or if a local/mock URL/key is used in `production` mode.

### Starting the Application Locally

```powershell
node scripts/local_server.mjs
```

This automatically builds `index.html` and `env-config.js` in `local` mode and starts the server at `http://127.0.0.1:4173`.

- **Knowledge Hub:** `http://127.0.0.1:4173/index.html`
- **Jetro Hub:** `http://127.0.0.1:4173/jh.html`
- **Admin:** `http://127.0.0.1:4173/admin.html`

Seeded local test accounts (password for all: `localdev123`):

| Email | Role | Status |
| --- | --- | --- |
| `owner@local.test` | `owner` | `approved` |
| `admin@local.test` | `admin` | `approved` |
| `maintainer@local.test` | `maintainer` | `approved` |
| `viewer@local.test` | `viewer` | `approved` |
| `pending@local.test` | `viewer` | `pending` |
| `rejected@local.test` | `viewer` | `rejected` |

### Resetting Local Data

To reset `.local-db.json` back to the initial fixtures:

```powershell
node scripts/local_server.mjs --reset --only
```

Or reset and start immediately:

```powershell
node scripts/local_server.mjs --reset
```

### Switching Environments & Production Injection

- **Local build (default):** `python build.py` or `python build.py --env local`
- **Production build:** `python build.py --env production` (or `APP_ENV=production`)
  - Requires `SUPABASE_URL` and `SUPABASE_ANON_KEY` in the environment.
  - Rejects `127.0.0.1`/`localhost`, `local-dev` keys, non-HTTPS URLs, and `service_role` keys.
- **CI/CD deployment:** `.github/workflows/pages.yml` explicitly runs `python build.py --env production` using GitHub repository variables (`vars.SUPABASE_URL`, `vars.SUPABASE_ANON_KEY`) and verifies that `index.html` and `env-config.js` do not contain `local` or `127.0.0.1` configuration before deploying to GitHub Pages.

### Troubleshooting

- **"Konfigurasi environment belum dibuat" in `admin.html` or `jh.html`:** Run `python build.py` (or `node scripts/local_server.mjs`) to generate `env-config.js`.
- **"SUPABASE_URL produksi terdeteksi saat build mode 'local'":** Unset `SUPABASE_URL` in your shell before running `python build.py`, or pass `--env production` if you intentionally want a production build.
- **Tests:** Run the environment isolation and local server suites anytime:
  ```powershell
  python tests/env-isolation-check.py
  node tests/local-server-check.mjs
  node tests/xss-check.js
  python tests/publish-materi-check.py
  ```
