# Jetro Runner — Database Schema

Migration: [`migration/35_runner.sql`](../../migration/35_runner.sql)
Project: Supabase Postgres, existing Jetro `profiles`/Auth reused.

All runner tables:

- have Row Level Security enabled;
- are readable only by an approved, active Jetro profile;
- have direct writes revoked (writes go through security-definer RPCs);
- never accept a `user_id` from the client for writes (`auth.uid()` only).

---

## 1. Tables

### `runner_profiles`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | uuid PK → `profiles.id` | One Runner profile per member |
| `bio` | text ≤ 300 | |
| `city` | text ≤ 80 | |
| `weekly_goal_km` | numeric(6,2) 0–500 | Default 20 |
| `preferred_unit` | `km` / `mi` | Display preference |
| `visibility` | `members` / `private` | Private hides stats from other members |
| `updated_at` | timestamptz | Trigger-maintained |

### `runner_activities`

Finalized activities. `client_id` is globally unique and is the idempotency key
for web + native sync.

Key columns: `user_id`, `client_id`, `source` (`browser|native|mock`),
`provider_version`, `activity_type` (`run|walk|ride`), `title`, `caption`,
`started_at`, `finished_at`, `duration_s` (active), `elapsed_s`, `distance_m`,
`avg_pace_s_per_km`, `best_pace_s_per_km`, `calories`, `elevation_gain_m`,
`start_lat/lng`, `end_lat/lng`, `route_geojson`, `splits`, `gps_point_count`,
`visibility`, `public_token`, `public_shared_at`, timestamps.

- `public_token` is a 64-hex capability for `runner-share.html`; null = no
  public link. It is unique when present and revocable by the owner.
- `route_geojson` is a GeoJSON `LineString` with `[lng, lat]` coordinates.
- `source = 'mock'` is rejected by this RPC (local simulation accepts it).
- Indexes: `(user_id, started_at desc)`, public activities, `client_id`,
  unique public token.

### `runner_activity_points`

Accepted GPS points, one row per point:

`activity_id` + `seq` PK, `lat`, `lng`, `altitude_m`, `accuracy_m`,
`speed_mps`, `heading`, `recorded_at`, `t_ms`.

- `t_ms` is active milliseconds, excluding pauses; splits and pace depend on it.
- Owner-only through RLS. Other members read `route_geojson` on the activity.
- Deleting an activity cascades points.

### `runner_routes`

`owner_id`, `name`, `description`, `waypoints` (jsonb array of
`{lat,lng,label,kind}`), `path_geojson`, `distance_m`, `elevation_gain_m`,
`visibility`, timestamps.

### `runner_posts`

`user_id`, optional `activity_id`, optional `route_id`, `kind`
(`activity|route|text`), `title`, `body`, `visibility`, timestamps.

- One post per activity via a partial unique index.
- Deleting the activity cascades the post.

### `runner_post_likes`

Composite PK `(post_id, user_id)`, `created_at`. Toggled through RPC.

### `runner_post_comments`

`id`, `post_id`, `user_id`, `body` (1–800), `created_at`.

### `runner_events`

`host_id`, `title`, `description`, `event_type`
(`group_run|race|meetup|training`), `meet_lat/lng`, `meet_label`, `starts_at`,
`ends_at`, `distance_m`, optional `route_id`, `capacity` (0 = unlimited),
`visibility`, `status`, timestamps.

### `runner_event_participants`

PK `(event_id, user_id)`, `status` (`going|interested|cancelled`), `joined_at`.

### `runner_event_locations`

Opt-in live presence for an event: PK `(event_id, user_id)`, `lat`, `lng`,
`accuracy_m`, `heading`, `updated_at`.

- Row presence means the member is sharing.
- Only host and going/interested participants may select rows (RLS).
- Writes go through `runner_event_locations` RPC only.
- Rows older than 10 minutes are ignored; leaving the event page stops sharing.
- Added to the `supabase_realtime` publication when available; polling is the
  fallback.

### `runner_challenges`

`owner_id`, `title`, `description`, `metric`
(`distance|duration|activities|elevation`), `target`, `starts_on`, `ends_on`,
`visibility`, timestamps.

### `runner_challenge_participants`

PK `(challenge_id, user_id)`, `joined_at`.

---

## 2. RLS summary

| Table | Select | Write |
| --- | --- | --- |
| `runner_profiles` | approved members | own via RPC |
| `runner_routes` | owner or public + approved | RPC |
| `runner_activities` | owner or public + approved | RPC only |
| `runner_activity_points` | owner only | RPC only |
| `runner_posts` | owner or public + approved | RPC only |
| `runner_post_likes/comments` | visible post + approved | RPC only |
| `runner_events` | owner/host or public + approved | RPC only |
| `runner_event_participants` | visible event + approved | RPC only |
| `runner_event_locations` | host or going/interested participant + approved | RPC only |
| `runner_challenges` | owner or public + approved | RPC only |
| `runner_challenge_participants` | visible challenge + approved | RPC only |

Grants: `select` to `authenticated` only for runner tables. `insert/update/
delete/truncate` are revoked. All writes happen inside security-definer RPCs
that call `assert_hub_member()` and verify ownership.

The public internet (anon) cannot read any runner table.

---

## 3. RPC ownership and validation

Every RPC is `security definer`, `set search_path = public`, and starts with
`perform public.assert_hub_member();` plus a null check on `auth.uid()`.

| RPC | Ownership / validation |
| --- | --- |
| `runner_profile` | own save; `save` clamps goal to 0–500 and validates unit/visibility |
| `runner_activity_save` | `client_id` unique; conflicting owner rejected; max 30 000 points; point lat/lng range checked; mock rejected; replaces point set idempotently |
| `runner_activity_list` | own only; limit 1–100 |
| `runner_activity_detail` | owner or public activity; raw points only to owner |
| `runner_activity_delete` | own only |
| `runner_feed` | approved; own private + public posts; limit 1–50 |
| `runner_feed_action` | own post/activity only; one post per activity; private activity cannot be shared; likes/comments on visible posts |
| `runner_routes` | owner save/delete; public or own detail; max 200 waypoints |
| `runner_events` | host saves; public or own list; capacity enforced on join |
| `runner_event_detail` | visible event + route (if visible) + participant list |
| `runner_event_locations` | host/going share; host/going/interested list; 10-min freshness |
| `runner_challenges` | owner saves; public or own list; join/leave self only |
| `runner_leaderboard` | approved; public activities only; values use display units |
| `runner_activity_share` | owner only; enable/disable/status public token |
| `runner_public_activity` | **anonymous** token-gated; returns one activity + replay, no PII |

`runner_activity_share` is granted to `authenticated` only.
`runner_public_activity` is granted to `anon` and `authenticated`; it is the only
public Runner RPC. Direct table access stays revoked/RLS-protected.

Public tokens are 64 lowercase hex characters generated by the database. A
missing/revoked token returns `{found:false}`. The RPC never returns email, user
id, client id, raw accuracy, or other activities.

Helper functions (`runner_activity_summary`, `runner_route_summary`,
`runner_post_summary`, `runner_event_summary`, `runner_challenge_summary`,
`runner_challenge_progress`) are not executable by clients. They are internal
JSON builders used by the RPCs.

---

## 4. Data ownership

| Data | Written by web | Written by native | Read by web |
| --- | --- | --- | --- |
| Activity finalized payload | Browser/mock runs; native runs when `syncOwner=web` | Native when `syncOwner=native` | RPC |
| Active raw points | Browser/mock `localStorage` only | Native storage only | Never shared directly |
| Routes/posts/events/challenges | Web RPC | — | RPC |
| Profile/preferences | Web RPC + local unit pref | — | RPC |
| Cloud activity/points | `runner_activity_save` (both sources) | Same `client_id`, same RPC | RPC |
| Public share token | Web RPC (`runner_activity_share`) | — | Public RPC only |

No client ever writes directly to runner tables.

---

## 5. Migration and apply order

Run migration `35_runner.sql` after `34_agenda_meeting_point.sql`, then
`36_runner_public_share.sql` after `35_runner.sql`, then
`37_runner_event_live.sql` after `36_runner_public_share.sql`.

```powershell
# production (service-role/DBA connection only; never from the browser)
SUPABASE_DB_URL="postgresql://..." python scripts/apply_migrations.py
```

The migration is rerunnable (`create table if not exists`, `create or replace
function`, `drop policy if exists` + create, `insert ... on conflict do
nothing`).

### Verification queries

```sql
-- tables
select table_name from information_schema.tables
where table_schema = 'public' and table_name like 'runner_%'
order by 1;

-- RLS enabled
select relname, relrowsecurity
from pg_class where relname like 'runner_%' and relkind = 'r';

-- policies
select tablename, policyname, cmd
from pg_policies where schemaname = 'public' and tablename like 'runner_%'
order by 1,2;

-- RPC grants
select routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public' and routine_name like 'runner_%'
order by 1,2;
```

Expected: every runner table has `relrowsecurity = true`; authenticated can
select tables and execute the 11 public RPCs; anon has no runner access.

---

## 6. Local simulation

`scripts/local_runner.mjs` implements the same 11 RPC names over
`.local-db.json`, plus `scripts/runner_fixtures.mjs` seed data. It enforces the
same approval, ownership, visibility, capacity, and idempotency rules. It is
never built into `dist/` (only `assets/` is copied; `scripts/` is not).

Local-only deviations:

- accepts `source = "mock"` (production SQL rejects it);
- returns seeded demo data with no real PII;
- uses JavaScript date/aggregate rules equivalent to the SQL contract.
