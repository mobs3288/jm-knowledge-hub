# Jetro Time Capsule — Architecture & Integration

Jetro Time Capsule is a feature inside the existing Jetro Hub application. It
does not introduce a second app, auth system, Supabase project, member
directory, batch table, event system, or administrator identity.

## 1. Reused infrastructure

| Existing system | Reuse |
| --- | --- |
| `jmhub.auth` session | Same browser session as Jetro Hub and Jetro Admin |
| `public.profiles` | Member identity, roles (`owner/admin/maintainer/viewer`), approval status |
| `angkatan_state` / `assets/angkatan-data.js` | Batch roster and batch labels (JETRO ROADSTER 2026 Batch 2) |
| `agenda_events` | Event capsules; no duplicate event store |
| `app_flags` | `time_capsule` access roles + feature enabled toggle |
| Jetro Admin shell | New **Time Capsule** tab inside `admin.html` |
| `src/components/sidebar.html`, `topbar.html` | Shared navigation chrome |
| Supabase Auth + RLS + RPC pattern | All reads/writes go through security-definer RPCs |
| Supabase Storage | Private `jetro-capsule` bucket + signed URLs |
| Local simulation server | `scripts/local_server.mjs` + `scripts/local_capsules.mjs` |

The member page is `capsule.html`; it is linked from Jetro Hub's sidebar,
section tabs and the app picker. The page uses the shared session and a
`time_capsule` app flag. Existing `jetro_hub` access rules are unchanged.

## 2. Database additions

Migration `migration/38_time_capsule.sql` adds:

- `time_capsule_settings`
- `capsules`
- `capsule_members`
- `capsule_eligible_members` (capsule-scoped roster snapshot; not a duplicate
  global member table)
- `capsule_contributions`
- `capsule_images` (image-only; no video/audio columns)
- `capsule_audit_logs` (append-only trigger)
- `capsule_reports`
- `capsule_notifications`
- `capsule_reminders`
- `capsule_admin_permissions`
- `capsule_admin_scopes`
- `capsule_access_requests`
- `profiles.angkatan_member_id`, `profiles.cohort_id`
- private Storage bucket `jetro-capsule` and its policies

Migration `migration/39_time_capsule_admin.sql` adds the admin RPC surface,
global settings, scoped capability grants, exceptional access decisions,
reminder logic, moderation, audit reads, and pg_cron scheduling when available.

Every table has RLS enabled and direct `authenticated` grants revoked. Access
is through RPCs and private storage signed URLs.

## 3. Permission model

There is no parallel administrator role.

- `owner`: all capabilities.
- `admin`: admin defaults except `manage_permissions` and
  `exceptional_access`; optional `capsule_admin_scopes` limits capsule
  management to assigned cohorts.
- Any approved profile can be granted a capability in
  `capsule_admin_permissions`, optionally scoped to a batch.
- Capabilities: `view_admin`, `manage_capsules`, `manage_openings`,
  `moderate_contributions`, `manage_participants`, `manage_batch_capsules`,
  `manage_settings`, `view_audit_logs`, `manage_permissions`,
  `exceptional_access`.
- A non-admin with a capsule capability can open the existing admin page in a
  restricted, Time-Capsule-only mode.
- Personal capsule content requires an approved, expiring
  `capsule_access_requests` row. The opening gate still applies.

## 4. Lifecycle and security gate

`draft → accepting → sealed → ready → opened → archived` (plus `cancelled`).

- `capsule_process_lifecycle()` auto-seals at the contribution deadline,
  opens scheduled capsules when trusted server `now()` reaches the condition,
  and optionally auto-archives opened capsules.
- A pg_cron job runs lifecycle processing every minute and notification
  processing hourly when pg_cron is available. Every capsule RPC also invokes
  lifecycle processing, so a browser never needs to be open.
- `capsule_can_read_contents()` requires `opened_at IS NOT NULL` and the
  authorized audience. It is called by content and storage readers.
- Sealed contribution content and images—including the author's own—cannot be
  read through the API or storage before opening.
- Exceptional access does **not** bypass the opening gate.

## 5. Storage

`jetro-capsule` is private. Paths are:

```
<capsule_id>/cover/<uuid>.<ext>
<capsule_id>/<contributor_id>/<contribution_id>/<uuid>.<ext>
<capsule_id>/<contributor_id>/<contribution_id>/thumbs/<uuid>.<ext>
```

Storage RLS calls path-aware predicates that check the database row, capsule
state and caller audience. Direct private reads are rejected; the client uses
300-second signed URLs. Covers follow capsule metadata visibility. Uploads are
limited to JPEG/PNG/WebP and the configured byte limit. Browser validation
sniffs magic bytes, decodes the image, resizes/compresses it, and uploads
WebP/JPEG plus a thumbnail. The local server also checks magic bytes.

## 6. Member experience

`capsule.html` renders:

- Overview hero, featured capsules, accepting capsules, opening soon, recently
  opened, personal and contributed capsules.
- My Capsules, Batch Capsules, Contributed Memories, Opened Memories, Timeline.
- Search, status/type/date filters, and sorting.
- Capsule detail with countdown, contribution editor, image upload and
  ordering/captions, participants, timeline, sealed state.
- Opening reveal animation, gallery lightbox, reports.
- In-app notification drawer.
- Guided seven-step creation flow with preview and seal confirmation.

## 7. Admin experience

The existing `admin.html` gets a **Time Capsule** tab:

- Overview KPIs, attention list, upcoming openings, recent actions.
- Capsule list with search/status/type/batch filters; drill-down details.
- Metadata editing, archive/cancel/restore, participant management.
- Opening management, reschedule, milestone confirmation, manual opening with
  reason and optional explicit early override.
- Contribution moderation (reports + hidden/removed queue).
- Contribution tracking for every eligible batch/collaborative/event member:
  eligible, linked, submitted, draft, withdrawn, not started, percentage,
  images, reminders (24h default cooldown), CSV export, account-to-roster link.
- Global settings, capability grants, batch scopes, exceptional access
  requests, audit log.

## 8. Notifications

No notification infrastructure existed before this feature, so a minimal
RPC-only `capsule_notifications` table was added. It is delivered in the
capsule page's notification drawer and reused by admin reminders. Events:
invitation, contributions open, deadline soon, sealed, opening soon, opened,
reminder, moderation, exceptional-access decision, cancellation. Dedupe keys
prevent repeats and reminders have a server-side cooldown.

## 9. Testing

```powershell
python build.py --env local
python -m unittest discover -s tests/unit -p "test_*.py" -v
node --test tests/unit/structure.test.mjs
node tests/time-capsule-check.mjs
node tests/time-capsule-security-check.mjs
node tests/local-server-check.mjs
node tests/xss-check.js
python tests/env-isolation-check.py
```

The flow test covers personal/batch/collaborative/event creation, sealed
access rejection, private image upload and signed URLs, milestone/manual
opening, exceptional access, scoped admins, contribution tracking, reminders,
moderation, audit, settings and participant linking.

## 10. Known boundaries

- Video and audio are intentionally absent; no storage policies or upload code
  exist for them.
- In-app notifications only. The repo has no email/push provider; adding one
  must reuse the existing profile identity and auth event flow.
- Storage MIME constraints and client byte validation protect the normal app
  path. A production Edge Function can add independent server-side image
  decoding if the threat model requires defense against direct Storage API
  clients with spoofed headers.
- Retention/archival settings support automatic archival; destructive
  retention deletion is intentionally not automated from the browser.
