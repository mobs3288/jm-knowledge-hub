-- Jetro Time Capsule — digital memory archive.
--
-- Integration:
--   * uses public.profiles / auth.users for identity and roles;
--   * uses public.angkatan_state cohort ids for the batch roster snapshot;
--   * uses public.agenda_events for Event capsules (no duplicate event system);
--   * uses a private Storage bucket (jetro-capsule) with short-lived signed URLs;
--   * all table access goes through security-definer RPCs. Tables are RLS
--     enabled, direct grants are revoked, and content reads are gated by an
--     opened capsule plus the caller's audience.
--
-- Lifecycle: draft -> accepting -> sealed -> ready -> opened -> archived
--            (cancelled is a terminal state before opening)
--
-- Server time is the only authority for scheduled opening. The countdown in
-- the browser is decorative.
--
-- Run after migration/37_runner_event_live.sql.

-- ---------------------------------------------------------------------------
-- 1. Profile/batch linkage
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists angkatan_member_id text,
  add column if not exists cohort_id text;

create index if not exists profiles_cohort_idx
  on public.profiles (cohort_id, angkatan_member_id);

create unique index if not exists profiles_cohort_member_unique
  on public.profiles (cohort_id, angkatan_member_id)
  where cohort_id is not null and angkatan_member_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.time_capsule_settings (
  id text primary key default 'main',
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.time_capsule_settings (id, settings)
values (
  'main',
  jsonb_build_object(
    'creation_enabled', true,
    'contributions_enabled', true,
    'max_image_bytes', 5242880,
    'max_images_per_contribution', 12,
    'allowed_image_types', jsonb_build_array('image/jpeg', 'image/png', 'image/webp'),
    'default_contribution_deadline_days', 30,
    'default_opening_policy', 'scheduled',
    'notification_deadline_days', 3,
    'reminder_cooldown_hours', 24,
    'retention_days', 0,
    'auto_archive_after_days', 0,
    'notifications_enabled', true
  )
)
on conflict (id) do nothing;

create table if not exists public.capsules (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  type text not null,
  category text not null default 'Kenangan',
  cover_image_path text,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  batch_id text,
  batch_label text,
  event_id uuid references public.agenda_events(id) on delete set null,
  status text not null default 'draft',
  visibility text not null default 'private',
  opening_type text not null default 'scheduled',
  scheduled_opening_at timestamptz,
  milestone_name text,
  milestone_confirmed_at timestamptz,
  milestone_confirmed_by uuid references public.profiles(id) on delete set null,
  contribution_deadline timestamptz,
  contributions_enabled boolean not null default true,
  max_images_per_contribution integer not null default 12,
  allow_anonymous boolean not null default true,
  share_after_opening boolean not null default false,
  featured boolean not null default false,
  published_at timestamptz,
  sealed_at timestamptz,
  opened_at timestamptz,
  opened_by uuid references public.profiles(id) on delete set null,
  opening_reason text,
  archived_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint capsules_title_len check (char_length(btrim(title)) between 1 and 140),
  constraint capsules_description_len check (char_length(description) <= 8000),
  constraint capsules_category_len check (char_length(btrim(category)) between 1 and 60),
  constraint capsules_type_check check (type in ('personal','batch','collaborative','event')),
  constraint capsules_status_check check (status in ('draft','accepting','sealed','ready','opened','archived','cancelled')),
  constraint capsules_visibility_check check (visibility in ('private','invited','batch','members')),
  constraint capsules_opening_type_check check (opening_type in ('scheduled','milestone','manual')),
  constraint capsules_max_images_check check (max_images_per_contribution between 1 and 30),
  constraint capsules_audience_check check (
    (type = 'personal' and batch_id is null and event_id is null)
    or (type = 'batch' and batch_id is not null and event_id is null)
    or (type = 'collaborative' and batch_id is null and event_id is null)
    or (type = 'event' and event_id is not null and batch_id is null)
  ),
  constraint capsules_opening_condition_check check (
    (opening_type = 'scheduled' and scheduled_opening_at is not null)
    or (opening_type = 'milestone' and btrim(coalesce(milestone_name, '')) <> '')
    or opening_type = 'manual'
  )
);

create index if not exists capsules_creator_idx on public.capsules (creator_id, created_at desc);
create index if not exists capsules_status_idx on public.capsules (status, scheduled_opening_at);
create index if not exists capsules_batch_idx on public.capsules (batch_id, status);
create index if not exists capsules_event_idx on public.capsules (event_id);
create index if not exists capsules_opening_idx on public.capsules (opening_type, scheduled_opening_at);

create table if not exists public.capsule_members (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'contributor',
  invitation_status text not null default 'invited',
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  constraint capsule_members_role_check check (role in ('owner','contributor','viewer')),
  constraint capsule_members_status_check check (invitation_status in ('invited','accepted','declined','removed')),
  constraint capsule_members_unique unique (capsule_id, member_id)
);

create index if not exists capsule_members_member_idx
  on public.capsule_members (member_id, capsule_id);

create table if not exists public.capsule_eligible_members (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  member_ref text,
  display_name text not null,
  roadster_number text,
  division_name text,
  photo_path text,
  source text not null default 'invited',
  created_at timestamptz not null default now(),
  constraint capsule_eligible_source_check check (source in ('batch','invited','event','creator')),
  constraint capsule_eligible_name_len check (char_length(btrim(display_name)) between 1 and 160)
);

create unique index if not exists capsule_eligible_profile_unique
  on public.capsule_eligible_members (capsule_id, profile_id)
  where profile_id is not null;
create unique index if not exists capsule_eligible_ref_unique
  on public.capsule_eligible_members (capsule_id, member_ref)
  where member_ref is not null;
create index if not exists capsule_eligible_capsule_idx
  on public.capsule_eligible_members (capsule_id, source);

create table if not exists public.capsule_contributions (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  contributor_id uuid not null references public.profiles(id) on delete cascade,
  content text not null default '',
  display_anonymously boolean not null default false,
  status text not null default 'draft',
  moderated_previous_status text,
  submitted_at timestamptz,
  withdrawn_at timestamptz,
  moderated_at timestamptz,
  moderated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint capsule_contributions_content_len check (char_length(content) <= 12000),
  constraint capsule_contributions_status_check check (status in ('draft','submitted','withdrawn','hidden','removed')),
  constraint capsule_contributions_unique unique (capsule_id, contributor_id)
);

create index if not exists capsule_contributions_capsule_idx
  on public.capsule_contributions (capsule_id, status, submitted_at);
create index if not exists capsule_contributions_contributor_idx
  on public.capsule_contributions (contributor_id, status);

create table if not exists public.capsule_images (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  storage_path text not null,
  thumb_path text,
  original_filename text not null default '',
  mime_type text not null,
  file_size bigint not null,
  width integer,
  height integer,
  caption text not null default '',
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  constraint capsule_images_mime_check check (mime_type in ('image/jpeg','image/png','image/webp')),
  constraint capsule_images_size_check check (file_size > 0 and file_size <= 10485760),
  constraint capsule_images_caption_len check (char_length(caption) <= 500),
  constraint capsule_images_path_len check (char_length(storage_path) between 1 and 600),
  constraint capsule_images_path_unique unique (storage_path)
);

create index if not exists capsule_images_capsule_idx
  on public.capsule_images (capsule_id, created_at);
create index if not exists capsule_images_contribution_idx
  on public.capsule_images (contribution_id, display_order);

create table if not exists public.capsule_audit_logs (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid references public.capsules(id) on delete set null,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text,
  actor_role text,
  action text not null,
  target_type text,
  target_id text,
  previous_state jsonb,
  new_state jsonb,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists capsule_audit_capsule_idx
  on public.capsule_audit_logs (capsule_id, created_at desc);
create index if not exists capsule_audit_actor_idx
  on public.capsule_audit_logs (actor_id, created_at desc);

create table if not exists public.capsule_reports (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  contribution_id uuid not null references public.capsule_contributions(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null,
  status text not null default 'open',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  resolution text,
  created_at timestamptz not null default now(),
  constraint capsule_reports_status_check check (status in ('open','reviewed','dismissed','actioned')),
  constraint capsule_reports_reason_len check (char_length(btrim(reason)) between 3 and 1200)
);

create index if not exists capsule_reports_status_idx
  on public.capsule_reports (status, created_at desc);

create table if not exists public.capsule_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  capsule_id uuid references public.capsules(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  dedupe_key text not null unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists capsule_notifications_user_idx
  on public.capsule_notifications (user_id, read_at, created_at desc);

create table if not exists public.capsule_reminders (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  sent_by uuid references public.profiles(id) on delete set null,
  channel text not null default 'in_app',
  note text not null default '',
  sent_at timestamptz not null default now()
);

create index if not exists capsule_reminders_cooldown_idx
  on public.capsule_reminders (capsule_id, member_id, sent_at desc);

create table if not exists public.capsule_admin_permissions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  permission text not null,
  batch_id text not null default '',
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint capsule_admin_permissions_check check (permission in (
    'view_admin','manage_capsules','manage_openings','moderate_contributions',
    'manage_participants','manage_batch_capsules','manage_settings',
    'view_audit_logs','manage_permissions','exceptional_access'
  ))
);

create unique index if not exists capsule_admin_permissions_unique
  on public.capsule_admin_permissions (profile_id, permission, batch_id);

create table if not exists public.capsule_admin_scopes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  batch_id text not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint capsule_admin_scopes_unique unique (profile_id, batch_id)
);

create table if not exists public.capsule_access_requests (
  id uuid primary key default gen_random_uuid(),
  capsule_id uuid not null references public.capsules(id) on delete cascade,
  requested_by uuid not null references public.profiles(id) on delete cascade,
  reason text not null,
  status text not null default 'pending',
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  expires_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  constraint capsule_access_requests_status_check check (status in ('pending','approved','rejected','expired')),
  constraint capsule_access_requests_reason_len check (char_length(btrim(reason)) between 5 and 1200)
);

create index if not exists capsule_access_requests_capsule_idx
  on public.capsule_access_requests (capsule_id, status, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Immutability / timestamps
-- ---------------------------------------------------------------------------

create or replace function public.capsule_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_capsule_touch on public.capsules;
create trigger trg_capsule_touch
  before update on public.capsules
  for each row execute function public.capsule_touch_updated_at();

drop trigger if exists trg_capsule_contribution_touch on public.capsule_contributions;
create trigger trg_capsule_contribution_touch
  before update on public.capsule_contributions
  for each row execute function public.capsule_touch_updated_at();

drop trigger if exists trg_time_capsule_settings_touch on public.time_capsule_settings;
create trigger trg_time_capsule_settings_touch
  before update on public.time_capsule_settings
  for each row execute function public.capsule_touch_updated_at();

create or replace function public.capsule_audit_immutable()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Audit log Time Capsule bersifat append-only.' using errcode = '42501';
end;
$$;

drop trigger if exists trg_capsule_audit_immutable on public.capsule_audit_logs;
create trigger trg_capsule_audit_immutable
  before update or delete on public.capsule_audit_logs
  for each row execute function public.capsule_audit_immutable();

-- ---------------------------------------------------------------------------
-- 4. RLS: RPC-only tables
-- ---------------------------------------------------------------------------

alter table public.time_capsule_settings enable row level security;
alter table public.capsules enable row level security;
alter table public.capsule_members enable row level security;
alter table public.capsule_eligible_members enable row level security;
alter table public.capsule_contributions enable row level security;
alter table public.capsule_images enable row level security;
alter table public.capsule_audit_logs enable row level security;
alter table public.capsule_reports enable row level security;
alter table public.capsule_notifications enable row level security;
alter table public.capsule_reminders enable row level security;
alter table public.capsule_admin_permissions enable row level security;
alter table public.capsule_admin_scopes enable row level security;
alter table public.capsule_access_requests enable row level security;

revoke all on public.time_capsule_settings from public, anon, authenticated;
revoke all on public.capsules from public, anon, authenticated;
revoke all on public.capsule_members from public, anon, authenticated;
revoke all on public.capsule_eligible_members from public, anon, authenticated;
revoke all on public.capsule_contributions from public, anon, authenticated;
revoke all on public.capsule_images from public, anon, authenticated;
revoke all on public.capsule_audit_logs from public, anon, authenticated;
revoke all on public.capsule_reports from public, anon, authenticated;
revoke all on public.capsule_notifications from public, anon, authenticated;
revoke all on public.capsule_reminders from public, anon, authenticated;
revoke all on public.capsule_admin_permissions from public, anon, authenticated;
revoke all on public.capsule_admin_scopes from public, anon, authenticated;
revoke all on public.capsule_access_requests from public, anon, authenticated;

-- The immutable-audit trigger is the application-level guarantee. Revoking
-- update/delete above is the PostgREST-level guarantee.

-- ---------------------------------------------------------------------------
-- 5. Feature settings, helpers, permission predicates
-- ---------------------------------------------------------------------------

create or replace function public.capsule_feature_flag()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select value from public.app_flags where key = 'time_capsule'),
    '{"enabled": true, "wip": false, "roles": ["owner","admin","maintainer","viewer"]}'::jsonb
  );
$$;

create or replace function public.capsule_feature_enabled()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_flag jsonb;
  v_role text;
begin
  v_flag := public.capsule_feature_flag();
  if coalesce((v_flag->>'enabled')::boolean, true) is false then
    return false;
  end if;
  select role into v_role
  from public.profiles
  where id = auth.uid() and status = 'approved' and active;
  if v_role is null then
    return false;
  end if;
  if v_role = 'owner' then
    return true;
  end if;
  return exists (
    select 1
    from jsonb_array_elements_text(coalesce(v_flag->'roles', '[]'::jsonb)) r(value)
    where r.value = v_role
  );
end;
$$;

create or replace function public.capsule_assert_enabled()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.capsule_feature_enabled() then
    raise exception 'Time Capsule sedang dinonaktifkan.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.capsule_settings()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select settings from public.time_capsule_settings where id = 'main'),
    '{}'::jsonb
  ) || jsonb_build_object('feature_enabled', public.capsule_feature_flag());
$$;

create or replace function public.capsule_has_permission(
  p_permission text,
  p_capsule_id uuid default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
  v_batch text;
  v_scoped boolean;
begin
  select role into v_role
  from public.profiles
  where id = auth.uid() and status = 'approved' and active;

  if v_role is null then
    return false;
  end if;
  if v_role = 'owner' then
    return true;
  end if;

  -- A capsule owner can moderate contributions inside their own group capsule.
  if p_capsule_id is not null and p_permission = 'moderate_contributions'
     and exists (
       select 1 from public.capsules c
       where c.id = p_capsule_id and c.creator_id = auth.uid() and c.type <> 'personal'
     ) then
    return true;
  end if;

  -- The owner of a manual-opening capsule is an explicitly authorized opener.
  if p_capsule_id is not null and p_permission = 'manage_openings'
     and exists (
       select 1 from public.capsules c
       where c.id = p_capsule_id and c.creator_id = auth.uid()
         and c.opening_type = 'manual'
     ) then
    return true;
  end if;

  if p_capsule_id is not null then
    select batch_id into v_batch from public.capsules where id = p_capsule_id;
  end if;

  if v_role <> 'admin' then
    -- A batch-scoped dashboard/moderator/audit grant still permits the scoped
    -- overview; individual actions are re-checked against the capsule's batch.
    if p_capsule_id is null and p_permission in ('view_admin','moderate_contributions','view_audit_logs') then
      return exists (
        select 1 from public.capsule_admin_permissions cp
        where cp.profile_id = auth.uid() and cp.permission = p_permission
      );
    end if;
    return exists (
      select 1
      from public.capsule_admin_permissions cp
      where cp.profile_id = auth.uid()
        and cp.permission = p_permission
        and (cp.batch_id = '' or cp.batch_id = coalesce(v_batch, ''))
    );
  end if;

  -- Admin defaults, with two explicit exceptions:
  -- 1. manage_permissions is owner-only;
  -- 2. exceptional private access always needs a grant.
  if p_permission = 'manage_permissions' then
    return false;
  end if;
  if p_permission = 'exceptional_access' then
    return exists (
      select 1 from public.capsule_admin_permissions cp
      where cp.profile_id = auth.uid()
        and cp.permission = 'exceptional_access'
        and (cp.batch_id = '' or cp.batch_id = coalesce(v_batch, ''))
    );
  end if;

  -- Batch-scoped administrators only manage capsules in their assigned batch.
  if p_capsule_id is not null
     and p_permission in ('manage_capsules','manage_openings','moderate_contributions','manage_participants','manage_batch_capsules') then
    select exists (
      select 1 from public.capsule_admin_scopes s where s.profile_id = auth.uid()
    ) into v_scoped;
    if v_scoped then
      return exists (
        select 1 from public.capsule_admin_scopes s
        where s.profile_id = auth.uid()
          and s.batch_id = coalesce(v_batch, '')
      );
    end if;
  end if;

  return true;
end;
$$;

create or replace function public.capsule_has_admin_access()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_access_hub() then
    return false;
  end if;
  return public.capsule_has_permission('view_admin', null);
end;
$$;

create or replace function public.capsule_exception_active(p_capsule_id uuid, p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.capsule_access_requests r
    where r.capsule_id = p_capsule_id
      and r.requested_by = p_user
      and r.status = 'approved'
      and (r.expires_at is null or r.expires_at > now())
  );
$$;

create or replace function public.capsule_is_member(p_capsule_id uuid, p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.capsule_members m
    where m.capsule_id = p_capsule_id
      and m.member_id = p_user
      and m.invitation_status in ('invited','accepted')
  );
$$;

create or replace function public.capsule_can_view_metadata(
  p_capsule_id uuid,
  p_user uuid default auth.uid()
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_profile public.profiles;
begin
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    return false;
  end if;
  if v_capsule.creator_id = p_user then
    return true;
  end if;

  select * into v_profile
  from public.profiles
  where id = p_user and status = 'approved' and active;
  if v_profile.id is null then
    return false;
  end if;

  if v_capsule.status = 'draft' then
    return false;
  end if;
  if v_capsule.status = 'cancelled' then
    return public.capsule_has_permission('manage_capsules', p_capsule_id);
  end if;

  if exists (
    select 1 from public.capsule_members m
    where m.capsule_id = p_capsule_id and m.member_id = p_user
      and m.invitation_status = 'removed'
  ) then
    return public.capsule_has_permission('manage_capsules', p_capsule_id);
  end if;

  if public.capsule_is_member(p_capsule_id, p_user) then
    return true;
  end if;

  if v_capsule.type = 'batch' then
    if v_profile.cohort_id = v_capsule.batch_id then
      return true;
    end if;
    if exists (
      select 1 from public.capsule_eligible_members e
      where e.capsule_id = p_capsule_id
        and e.profile_id = p_user
    ) then
      return true;
    end if;
  end if;

  if v_capsule.type = 'event' and v_capsule.event_id is not null then
    if exists (
      select 1 from public.event_attendance a
      where a.event_id = v_capsule.event_id
        and a.member_id = p_user
        and a.response = 'attending'
    ) then
      return true;
    end if;
  end if;

  if v_capsule.status in ('opened','archived') and v_capsule.visibility = 'members' then
    return true;
  end if;

  return public.capsule_has_permission('manage_capsules', p_capsule_id)
      or public.capsule_exception_active(p_capsule_id, p_user);
end;
$$;

create or replace function public.capsule_can_read_contents(
  p_capsule_id uuid,
  p_user uuid default auth.uid()
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_profile public.profiles;
begin
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    return false;
  end if;
  -- This is the hard gate. Client clocks cannot move it.
  if v_capsule.opened_at is null or v_capsule.status not in ('opened','archived') then
    return false;
  end if;

  if v_capsule.creator_id = p_user and v_capsule.type = 'personal' and v_capsule.visibility = 'private' then
    return true;
  end if;

  select * into v_profile
  from public.profiles
  where id = p_user and status = 'approved' and active;
  if v_profile.id is null then
    return public.capsule_exception_active(p_capsule_id, p_user);
  end if;

  if exists (
    select 1 from public.capsule_members m
    where m.capsule_id = p_capsule_id and m.member_id = p_user
      and m.invitation_status = 'removed'
  ) then
    return v_capsule.type <> 'personal'
      and public.capsule_has_permission('manage_capsules', p_capsule_id);
  end if;

  if v_capsule.type = 'personal' then
    if v_capsule.visibility = 'members' then
      return true;
    end if;
    if v_capsule.visibility = 'batch' and v_profile.cohort_id = v_capsule.batch_id then
      return true;
    end if;
    if v_capsule.visibility = 'invited' then
      return public.capsule_is_member(p_capsule_id, p_user);
    end if;
    return public.capsule_exception_active(p_capsule_id, p_user);
  end if;

  if public.capsule_is_member(p_capsule_id, p_user) then
    return true;
  end if;

  if v_capsule.type = 'batch' then
    if v_profile.cohort_id = v_capsule.batch_id then
      return true;
    end if;
    if exists (
      select 1 from public.capsule_eligible_members e
      where e.capsule_id = p_capsule_id and e.profile_id = p_user
    ) then
      return true;
    end if;
  end if;

  if v_capsule.type = 'event' and v_capsule.event_id is not null then
    if exists (
      select 1 from public.event_attendance a
      where a.event_id = v_capsule.event_id
        and a.member_id = p_user
        and a.response = 'attending'
    ) then
      return true;
    end if;
  end if;

  if v_capsule.visibility = 'members' then
    return true;
  end if;
  if v_capsule.visibility = 'batch' and v_profile.cohort_id = v_capsule.batch_id then
    return true;
  end if;

  if v_capsule.type <> 'personal' and public.capsule_has_permission('manage_capsules', p_capsule_id) then
    return true;
  end if;

  return public.capsule_exception_active(p_capsule_id, p_user);
end;
$$;

create or replace function public.capsule_can_contribute(
  p_capsule_id uuid,
  p_user uuid default auth.uid()
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_profile public.profiles;
  v_settings jsonb;
begin
  if not public.capsule_feature_enabled() then
    return false;
  end if;
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    return false;
  end if;
  if v_capsule.status not in ('draft','accepting') then
    return false;
  end if;
  if not v_capsule.contributions_enabled then
    return false;
  end if;
  if v_capsule.contribution_deadline is not null and v_capsule.contribution_deadline <= now() then
    return false;
  end if;

  v_settings := public.capsule_settings();
  if coalesce((v_settings->>'contributions_enabled')::boolean, true) is false then
    return false;
  end if;

  if v_capsule.creator_id = p_user then
    return true;
  end if;
  if v_capsule.status = 'draft' then
    return false;
  end if;

  select * into v_profile
  from public.profiles
  where id = p_user and status = 'approved' and active;
  if v_profile.id is null then
    return false;
  end if;

  if exists (
    select 1 from public.capsule_members m
    where m.capsule_id = p_capsule_id and m.member_id = p_user
      and m.invitation_status = 'removed'
  ) then
    return false;
  end if;

  if public.capsule_is_member(p_capsule_id, p_user) then
    return true;
  end if;

  if v_capsule.type = 'batch' then
    return v_profile.cohort_id = v_capsule.batch_id
        or exists (
          select 1 from public.capsule_eligible_members e
          where e.capsule_id = p_capsule_id and e.profile_id = p_user
        );
  end if;

  if v_capsule.type = 'event' and v_capsule.event_id is not null then
    return exists (
      select 1 from public.event_attendance a
      where a.event_id = v_capsule.event_id
        and a.member_id = p_user
        and a.response = 'attending'
    );
  end if;

  return false;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Audit / notification helpers
-- ---------------------------------------------------------------------------

create or replace function public.capsule_audit(
  p_capsule_id uuid,
  p_action text,
  p_target_type text default null,
  p_target_id text default null,
  p_previous jsonb default null,
  p_new jsonb default null,
  p_reason text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
begin
  select * into v_profile from public.profiles where id = auth.uid();
  insert into public.capsule_audit_logs (
    capsule_id, actor_id, actor_name, actor_role, action, target_type,
    target_id, previous_state, new_state, reason, metadata
  ) values (
    p_capsule_id,
    auth.uid(),
    case when v_profile.id is null then 'System' else coalesce(v_profile.display_name, v_profile.email, 'System') end,
    case when v_profile.id is null then 'system' else v_profile.role end,
    p_action,
    p_target_type,
    p_target_id,
    p_previous,
    p_new,
    p_reason,
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

create or replace function public.capsule_notify(
  p_user_id uuid,
  p_capsule_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_dedupe_key text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings jsonb;
begin
  v_settings := public.capsule_settings();
  if coalesce((v_settings->>'notifications_enabled')::boolean, true) is false then
    return;
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_user_id and status = 'approved' and active
  ) then
    return;
  end if;
  insert into public.capsule_notifications (
    user_id, capsule_id, kind, title, body, dedupe_key
  ) values (
    p_user_id, p_capsule_id, p_kind, p_title, p_body, p_dedupe_key
  )
  on conflict (dedupe_key) do nothing;
end;
$$;

create or replace function public.capsule_participant_ids(p_capsule_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct x.id), array[]::uuid[])
  from (
    select creator_id as id from public.capsules where id = p_capsule_id
    union
    select member_id from public.capsule_members
      where capsule_id = p_capsule_id and invitation_status in ('invited','accepted')
    union
    select profile_id from public.capsule_eligible_members
      where capsule_id = p_capsule_id and profile_id is not null
    union
    select a.member_id
      from public.capsules c
      join public.event_attendance a on a.event_id = c.event_id
      where c.id = p_capsule_id and a.response = 'attending'
        and not exists (
          select 1 from public.capsule_members m
          where m.capsule_id = p_capsule_id and m.member_id = a.member_id
            and m.invitation_status = 'removed'
        )
  ) x
  where x.id is not null;
$$;

-- ---------------------------------------------------------------------------
-- 7. Lifecycle (trusted server time)
-- ---------------------------------------------------------------------------

create or replace function public.capsule_process_lifecycle()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_count integer := 0;
  v_user uuid;
  v_title text;
  v_settings jsonb;
  v_auto_days integer;
begin
  -- Close contributions after the deadline.
  for v_row in
    select * from public.capsules
    where status = 'accepting'
      and contribution_deadline is not null
      and contribution_deadline <= now()
  loop
    update public.capsules
       set status = 'sealed',
           sealed_at = coalesce(sealed_at, now())
     where id = v_row.id;

    perform public.capsule_audit(
      v_row.id, 'auto_seal', 'capsule', v_row.id::text,
      jsonb_build_object('status', v_row.status),
      jsonb_build_object('status', 'sealed'),
      'Batas waktu kontribusi tercapai',
      '{"system": true}'::jsonb
    );
    foreach v_user in array public.capsule_participant_ids(v_row.id) loop
      perform public.capsule_notify(
        v_user, v_row.id, 'capsule_sealed',
        'Capsule disegel',
        'Kontribusi untuk "' || v_row.title || '" telah ditutup.',
        'sealed:' || v_row.id::text || ':' || v_user::text
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Open scheduled capsules when trusted server time reaches the condition.
  for v_row in
    select * from public.capsules
    where opening_type = 'scheduled'
      and status in ('sealed','ready')
      and scheduled_opening_at is not null
      and scheduled_opening_at <= now()
  loop
    update public.capsules
       set status = 'opened',
           opened_at = now(),
           opened_by = null,
           opening_reason = 'Terbuka otomatis sesuai jadwal'
     where id = v_row.id;

    perform public.capsule_audit(
      v_row.id, 'scheduled_open', 'capsule', v_row.id::text,
      jsonb_build_object('status', v_row.status, 'opened_at', v_row.opened_at),
      jsonb_build_object('status', 'opened', 'opened_at', now()),
      'Jadwal pembukaan tercapai',
      jsonb_build_object('scheduled_opening_at', v_row.scheduled_opening_at)
    );

    v_title := v_row.title;
    foreach v_user in array public.capsule_participant_ids(v_row.id) loop
      perform public.capsule_notify(
        v_user, v_row.id, 'capsule_opened',
        'Capsule telah terbuka',
        'Kenangan dari "' || v_title || '" sekarang dapat dibaca.',
        'opened:' || v_row.id::text || ':' || v_user::text
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Optional archival policy: move opened capsules to the archive after N days.
  v_settings := public.capsule_settings();
  v_auto_days := greatest(0, least(3650, coalesce((v_settings->>'auto_archive_after_days')::integer, 0)));
  if v_auto_days > 0 then
    for v_row in
      select * from public.capsules
      where status = 'opened'
        and opened_at is not null
        and opened_at <= now() - (v_auto_days || ' days')::interval
    loop
      update public.capsules
         set status = 'archived', archived_at = now()
       where id = v_row.id;
      perform public.capsule_audit(
        v_row.id, 'auto_archive', 'capsule', v_row.id::text,
        jsonb_build_object('status', 'opened'),
        jsonb_build_object('status', 'archived'),
        'Kebijakan arsip otomatis setelah ' || v_auto_days || ' hari',
        '{"system": true}'::jsonb
      );
      v_count := v_count + 1;
    end loop;
  end if;

  return v_count;
end;
$$;

create or replace function public.capsule_process_notifications()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_user uuid;
  v_settings jsonb;
  v_deadline_days integer;
  v_count integer := 0;
begin
  v_settings := public.capsule_settings();
  v_deadline_days := greatest(1, least(30, coalesce((v_settings->>'notification_deadline_days')::integer, 3)));

  for v_row in
    select * from public.capsules
    where status = 'accepting'
      and contributions_enabled
      and contribution_deadline is not null
      and contribution_deadline > now()
      and contribution_deadline <= now() + (v_deadline_days || ' days')::interval
  loop
    foreach v_user in array public.capsule_participant_ids(v_row.id) loop
      if not exists (
        select 1 from public.capsule_contributions c
        where c.capsule_id = v_row.id
          and c.contributor_id = v_user
          and c.status = 'submitted'
      ) then
        perform public.capsule_notify(
          v_user, v_row.id, 'deadline_soon',
          'Batas kontribusi mendekat',
          'Masih ada waktu untuk menulis kenangan di "' || v_row.title || '".',
          'deadline:' || v_row.id::text || ':' || v_user::text
        );
        v_count := v_count + 1;
      end if;
    end loop;
  end loop;

  for v_row in
    select * from public.capsules
    where opening_type = 'scheduled'
      and status in ('sealed','ready')
      and scheduled_opening_at is not null
      and scheduled_opening_at > now()
      and scheduled_opening_at <= now() + interval '3 days'
  loop
    foreach v_user in array public.capsule_participant_ids(v_row.id) loop
      perform public.capsule_notify(
        v_user, v_row.id, 'opening_soon',
        'Capsule segera terbuka',
        '"' || v_row.title || '" akan terbuka dalam waktu dekat.',
        'opening-soon:' || v_row.id::text || ':' || v_user::text
      );
      v_count := v_count + 1;
    end loop;
  end loop;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Storage permissions and private bucket
-- ---------------------------------------------------------------------------

create or replace function public.capsule_storage_capsule_id(p_name text)
returns uuid
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_name is null or p_name !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/' then
    return null;
  end if;
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end;
$$;

create or replace function public.capsule_can_read_storage(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule uuid;
  v_image public.capsule_images;
  v_contribution public.capsule_contributions;
  v_capsule_row public.capsules;
  v_second text;
begin
  v_capsule := public.capsule_storage_capsule_id(p_name);
  if v_capsule is null then
    return false;
  end if;

  select * into v_capsule_row from public.capsules where id = v_capsule;
  if v_capsule_row.id is null then
    return false;
  end if;
  if exists (
    select 1 from public.capsule_members m
    where m.capsule_id = v_capsule and m.member_id = auth.uid()
      and m.invitation_status = 'removed'
  ) then
    return false;
  end if;

  v_second := split_part(p_name, '/', 2);

  -- Cover images are metadata and follow metadata visibility.
  if v_second = 'cover' then
    return public.capsule_can_view_metadata(v_capsule, auth.uid());
  end if;

  -- Unregistered own upload (during contribution editing).
  if v_second = auth.uid()::text and not exists (
    select 1 from public.capsule_images i
    where i.storage_path = p_name or i.thumb_path = p_name
  ) then
    return public.capsule_can_contribute(v_capsule, auth.uid());
  end if;

  select * into v_image
  from public.capsule_images
  where storage_path = p_name or thumb_path = p_name
  limit 1;

  if v_image.id is null then
    return false;
  end if;

  select * into v_contribution
  from public.capsule_contributions
  where id = v_image.contribution_id;

  -- Opened capsule audience.
  if public.capsule_can_read_contents(v_capsule, auth.uid()) then
    return true;
  end if;

  -- A contributor may preview their own uploaded memory while the capsule is
  -- still open for contributions. Once sealed, the memory is locked (even for
  -- its author) until the capsule opens.
  if v_contribution.contributor_id = auth.uid() then
    return v_capsule_row.status in ('draft','accepting');
  end if;

  -- Reported content can be inspected by an authorized moderator, but never
  -- for a private personal capsule without exceptional access.
  if v_capsule_row.type <> 'personal'
     and public.capsule_has_permission('moderate_contributions', v_capsule)
     and exists (
       select 1 from public.capsule_reports r
       where r.contribution_id = v_image.contribution_id and r.status = 'open'
     ) then
    return true;
  end if;

  return v_capsule_row.type = 'personal'
     and v_capsule_row.opened_at is not null
     and v_capsule_row.status in ('opened','archived')
     and public.capsule_exception_active(v_capsule, auth.uid());
end;
$$;

create or replace function public.capsule_can_write_storage(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule uuid;
  v_second text;
  v_third text;
  v_capsule_row public.capsules;
  v_contribution public.capsule_contributions;
begin
  v_capsule := public.capsule_storage_capsule_id(p_name);
  if v_capsule is null then
    return false;
  end if;
  select * into v_capsule_row from public.capsules where id = v_capsule;
  if v_capsule_row.id is null then
    return false;
  end if;

  v_second := split_part(p_name, '/', 2);
  if v_second = 'cover' then
    return v_capsule_row.status in ('draft','accepting')
       and (
         v_capsule_row.creator_id = auth.uid()
         or public.capsule_has_permission('manage_capsules', v_capsule)
       );
  end if;

  v_third := split_part(p_name, '/', 3);
  if v_second <> auth.uid()::text or v_third = '' then
    return false;
  end if;

  select * into v_contribution
  from public.capsule_contributions
  where id::text = v_third
    and capsule_id = v_capsule
    and contributor_id = auth.uid();

  if v_contribution.id is null then
    return false;
  end if;

  return public.capsule_can_contribute(v_capsule, auth.uid());
end;
$$;

create or replace function public.capsule_can_delete_storage(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule uuid;
  v_capsule_row public.capsules;
begin
  v_capsule := public.capsule_storage_capsule_id(p_name);
  if v_capsule is null then
    return false;
  end if;
  select * into v_capsule_row from public.capsules where id = v_capsule;
  if v_capsule_row.id is null then
    return false;
  end if;

  if v_capsule_row.status not in ('draft','accepting') then
    return false;
  end if;

  return public.capsule_can_write_storage(p_name)
      or (
        split_part(p_name, '/', 2) = 'cover'
        and public.capsule_has_permission('manage_capsules', v_capsule)
      );
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'jetro-capsule',
  'jetro-capsule',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "jetro_capsule_read" on storage.objects;
create policy "jetro_capsule_read"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'jetro-capsule'
    and public.capsule_can_read_storage(name)
  );

drop policy if exists "jetro_capsule_insert" on storage.objects;
create policy "jetro_capsule_insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'jetro-capsule'
    and public.capsule_can_write_storage(name)
  );

drop policy if exists "jetro_capsule_update" on storage.objects;
create policy "jetro_capsule_update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'jetro-capsule'
    and public.capsule_can_write_storage(name)
  )
  with check (
    bucket_id = 'jetro-capsule'
    and public.capsule_can_write_storage(name)
  );

drop policy if exists "jetro_capsule_delete" on storage.objects;
create policy "jetro_capsule_delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'jetro-capsule'
    and public.capsule_can_delete_storage(name)
  );

-- ---------------------------------------------------------------------------
-- 9. JSON summary helpers
-- ---------------------------------------------------------------------------

create or replace function public.capsule_summary(p_capsule_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_creator_name text;
  v_event_title text;
  v_event_date date;
  v_contributions integer := 0;
  v_images integer := 0;
  v_eligible integer := 0;
  v_my_status text;
  v_settings jsonb;
begin
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    return null;
  end if;

  select coalesce(display_name, email, 'Anggota') into v_creator_name
  from public.profiles where id = v_capsule.creator_id;

  if v_capsule.event_id is not null then
    select title, event_date into v_event_title, v_event_date
    from public.agenda_events where id = v_capsule.event_id;
  end if;

  select count(*)::int into v_contributions
  from public.capsule_contributions
  where capsule_id = p_capsule_id and status = 'submitted';

  select count(*)::int into v_images
  from public.capsule_images where capsule_id = p_capsule_id;

  select count(*)::int into v_eligible
  from public.capsule_eligible_members where capsule_id = p_capsule_id;

  select status into v_my_status
  from public.capsule_contributions
  where capsule_id = p_capsule_id and contributor_id = auth.uid();

  v_settings := public.capsule_settings();

  return jsonb_build_object(
    'id', v_capsule.id,
    'title', v_capsule.title,
    'description', v_capsule.description,
    'type', v_capsule.type,
    'category', v_capsule.category,
    'cover_image_path', v_capsule.cover_image_path,
    'creator_id', v_capsule.creator_id,
    'creator_name', v_creator_name,
    'batch_id', v_capsule.batch_id,
    'batch_label', v_capsule.batch_label,
    'event_id', v_capsule.event_id,
    'event_title', v_event_title,
    'event_date', v_event_date,
    'status', v_capsule.status,
    'visibility', v_capsule.visibility,
    'opening_type', v_capsule.opening_type,
    'scheduled_opening_at', v_capsule.scheduled_opening_at,
    'milestone_name', v_capsule.milestone_name,
    'milestone_confirmed_at', v_capsule.milestone_confirmed_at,
    'contribution_deadline', v_capsule.contribution_deadline,
    'contributions_enabled', v_capsule.contributions_enabled,
    'max_images_per_contribution', v_capsule.max_images_per_contribution,
    'allow_anonymous', v_capsule.allow_anonymous,
    'share_after_opening', v_capsule.share_after_opening,
    'featured', v_capsule.featured,
    'published_at', v_capsule.published_at,
    'sealed_at', v_capsule.sealed_at,
    'opened_at', v_capsule.opened_at,
    'archived_at', v_capsule.archived_at,
    'cancelled_at', v_capsule.cancelled_at,
    'created_at', v_capsule.created_at,
    'updated_at', v_capsule.updated_at,
    'contribution_count', v_contributions,
    'image_count', v_images,
    'eligible_count', v_eligible,
    'my_contribution_status', v_my_status,
    'is_owner', v_capsule.creator_id = auth.uid(),
    'is_member', v_capsule.creator_id = auth.uid() or public.capsule_is_member(p_capsule_id, auth.uid()),
    'can_read_contents', public.capsule_can_read_contents(p_capsule_id, auth.uid()),
    'can_contribute', public.capsule_can_contribute(p_capsule_id, auth.uid()),
    'can_manage', public.capsule_has_permission('manage_capsules', p_capsule_id),
    'server_now', now(),
    'settings', jsonb_build_object(
      'max_images_per_contribution', v_settings->'max_images_per_contribution',
      'max_image_bytes', v_settings->'max_image_bytes',
      'allowed_image_types', v_settings->'allowed_image_types'
    )
  );
end;
$$;

create or replace function public.capsule_my_contribution(p_capsule_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_contribution public.capsule_contributions;
  v_capsule public.capsules;
  v_images jsonb := '[]'::jsonb;
  v_visible boolean := false;
begin
  select * into v_capsule from public.capsules where id = p_capsule_id;
  select * into v_contribution
  from public.capsule_contributions
  where capsule_id = p_capsule_id and contributor_id = auth.uid();

  if v_contribution.id is null then
    return null;
  end if;

  -- While the capsule accepts contributions the author can review and edit
  -- their memory. After sealing the content is locked until opening, even for
  -- the author. Once opened, the normal audience check applies.
  v_visible := v_capsule.status in ('draft','accepting')
    or public.capsule_can_read_contents(p_capsule_id, auth.uid());

  if v_visible then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id,
      'storage_path', i.storage_path,
      'thumb_path', i.thumb_path,
      'original_filename', i.original_filename,
      'mime_type', i.mime_type,
      'file_size', i.file_size,
      'width', i.width,
      'height', i.height,
      'caption', i.caption,
      'display_order', i.display_order,
      'created_at', i.created_at
    ) order by i.display_order, i.created_at), '[]'::jsonb)
    into v_images
    from public.capsule_images i
    where i.contribution_id = v_contribution.id;
  end if;

  return jsonb_build_object(
    'id', v_contribution.id,
    'content', case when v_visible then v_contribution.content else null end,
    'display_anonymously', v_contribution.display_anonymously,
    'status', v_contribution.status,
    'submitted_at', v_contribution.submitted_at,
    'created_at', v_contribution.created_at,
    'updated_at', v_contribution.updated_at,
    'images', v_images,
    'locked', not v_visible
  );
end;
$$;

create or replace function public.capsule_timeline(p_capsule_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_rows jsonb := '[]'::jsonb;
begin
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    return v_rows;
  end if;
  v_rows := v_rows || jsonb_build_array(jsonb_build_object(
    'label', 'Capsule dibuat', 'at', v_capsule.created_at, 'kind', 'created',
    'done', true
  ));
  if v_capsule.published_at is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Kontribusi dibuka', 'at', v_capsule.published_at, 'kind', 'published',
      'done', true
    ));
  end if;
  if v_capsule.contribution_deadline is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Batas kontribusi', 'at', v_capsule.contribution_deadline, 'kind', 'deadline',
      'done', v_capsule.contribution_deadline <= now()
    ));
  end if;
  if v_capsule.sealed_at is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Capsule disegel', 'at', v_capsule.sealed_at, 'kind', 'sealed',
      'done', true
    ));
  end if;
  if v_capsule.scheduled_opening_at is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Jadwal pembukaan', 'at', v_capsule.scheduled_opening_at, 'kind', 'scheduled',
      'done', v_capsule.opened_at is not null
    ));
  end if;
  if v_capsule.milestone_confirmed_at is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Milestone dikonfirmasi', 'at', v_capsule.milestone_confirmed_at, 'kind', 'milestone',
      'done', true
    ));
  end if;
  if v_capsule.opened_at is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Capsule dibuka', 'at', v_capsule.opened_at, 'kind', 'opened',
      'done', true
    ));
  end if;
  if v_capsule.archived_at is not null then
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'label', 'Diarsipkan', 'at', v_capsule.archived_at, 'kind', 'archived',
      'done', true
    ));
  end if;
  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Member RPCs
-- ---------------------------------------------------------------------------

create or replace function public.get_time_capsule_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.assert_hub_member();
  return public.capsule_settings();
end;
$$;

create or replace function public.capsule_list(p_scope text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope text := lower(coalesce(p_scope, 'all'));
  v_rows jsonb := '[]'::jsonb;
  v_row public.capsules;
  v_summary jsonb;
  v_unread integer := 0;
begin
  perform public.assert_hub_member();
  if not public.capsule_feature_enabled() then
    raise exception 'Time Capsule sedang dinonaktifkan.' using errcode = '42501';
  end if;
  perform public.capsule_process_lifecycle();

  select count(*)::int into v_unread
  from public.capsule_notifications
  where user_id = auth.uid() and read_at is null;

  for v_row in
    select * from public.capsules
    where status <> 'cancelled' or creator_id = auth.uid()
    order by featured desc, created_at desc
  loop
    if public.capsule_can_view_metadata(v_row.id, auth.uid()) then
      v_summary := public.capsule_summary(v_row.id);
      if v_scope = 'mine' then
        if v_row.creator_id = auth.uid()
           or public.capsule_is_member(v_row.id, auth.uid())
           or exists (select 1 from public.capsule_eligible_members e where e.capsule_id = v_row.id and e.profile_id = auth.uid()) then
          v_rows := v_rows || jsonb_build_array(v_summary);
        end if;
      elsif v_scope = 'batch' then
        if v_row.type = 'batch' then
          v_rows := v_rows || jsonb_build_array(v_summary);
        end if;
      elsif v_scope = 'contributed' then
        if v_summary->>'my_contribution_status' is not null then
          v_rows := v_rows || jsonb_build_array(v_summary);
        end if;
      elsif v_scope = 'opened' then
        if v_row.status in ('opened','archived') then
          v_rows := v_rows || jsonb_build_array(v_summary);
        end if;
      else
        v_rows := v_rows || jsonb_build_array(v_summary);
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'capsules', v_rows,
    'settings', public.capsule_settings(),
    'unread_notifications', v_unread,
    'server_now', now()
  );
end;
$$;

create or replace function public.capsule_get(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_summary jsonb;
  v_members jsonb := '[]'::jsonb;
  v_participation jsonb := null;
  v_eligible integer := 0;
  v_contributed integer := 0;
  v_draft integer := 0;
  v_withdrawn integer := 0;
  v_not_started integer := 0;
  v_contributions integer := 0;
  v_images integer := 0;
begin
  perform public.assert_hub_member();
  if not public.capsule_feature_enabled() then
    raise exception 'Time Capsule sedang dinonaktifkan.' using errcode = '42501';
  end if;
  perform public.capsule_process_lifecycle();

  if not public.capsule_can_view_metadata(p_id, auth.uid()) then
    raise exception 'Capsule tidak ditemukan atau kamu tidak punya akses.' using errcode = '42501';
  end if;

  select * into v_capsule from public.capsules where id = p_id;
  v_summary := public.capsule_summary(p_id);

  if v_capsule.creator_id = auth.uid()
     or public.capsule_has_permission('manage_participants', p_id) then
    select coalesce(jsonb_agg(jsonb_build_object(
      'member_id', m.member_id,
      'display_name', coalesce(p.display_name, p.email, 'Anggota'),
      'role', m.role,
      'invitation_status', m.invitation_status,
      'joined_at', m.joined_at
    ) order by m.role, p.display_name), '[]'::jsonb)
    into v_members
    from public.capsule_members m
    join public.profiles p on p.id = m.member_id
    where m.capsule_id = p_id
      and m.invitation_status <> 'removed';
  end if;

  if v_capsule.type in ('batch','collaborative','event') then
    select count(*)::int into v_eligible
    from public.capsule_eligible_members where capsule_id = p_id;

    select
      count(distinct c.id) filter (where c.status = 'submitted')::int,
      count(distinct c.id) filter (where c.status = 'draft')::int,
      count(distinct c.id) filter (where c.status = 'withdrawn')::int,
      count(*) filter (where c.id is null)::int,
      count(distinct i.id)::int
    into v_contributed, v_draft, v_withdrawn, v_not_started, v_images
    from public.capsule_eligible_members e
    left join public.capsule_contributions c
      on c.capsule_id = e.capsule_id and c.contributor_id = e.profile_id
    left join public.capsule_images i
      on i.contribution_id = c.id
    where e.capsule_id = p_id;

    select count(*)::int into v_contributions
    from public.capsule_contributions
    where capsule_id = p_id and status = 'submitted';

    v_participation := jsonb_build_object(
      'eligible', v_eligible,
      'contributed', v_contributed,
      'not_contributed', greatest(0, v_eligible - v_contributed),
      'not_started', v_not_started,
      'draft', v_draft,
      'withdrawn', v_withdrawn,
      'percent', case when v_eligible = 0 then 0 else round((v_contributed::numeric / v_eligible::numeric) * 100, 1) end,
      'submitted_memories', v_contributions,
      'images', v_images
    );
  end if;

  return v_summary || jsonb_build_object(
    'my_contribution', public.capsule_my_contribution(p_id),
    'members', v_members,
    'participation', v_participation,
    'timeline', public.capsule_timeline(p_id),
    'can_seal', (v_capsule.creator_id = auth.uid() or public.capsule_has_permission('manage_openings', p_id))
      and v_capsule.status in ('draft','accepting'),
    'can_publish', v_capsule.creator_id = auth.uid() and v_capsule.status = 'draft',
    'can_edit', v_capsule.creator_id = auth.uid() and v_capsule.status = 'draft',
    'can_withdraw', v_capsule.status in ('draft','accepting'),
    'exception_active', public.capsule_exception_active(p_id, auth.uid()),
    'server_now', now()
  );
end;
$$;

create or replace function public.capsule_get_contents(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_rows jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_feature_enabled() then
    raise exception 'Time Capsule sedang dinonaktifkan.' using errcode = '42501';
  end if;
  perform public.capsule_process_lifecycle();

  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;

  if not public.capsule_can_read_contents(p_id, auth.uid()) then
    raise exception 'Capsule masih tersegel atau kamu tidak punya akses.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'content', c.content,
    'display_anonymously', c.display_anonymously,
    'contributor_name', case
      when c.display_anonymously then 'Anonim'
      else coalesce(p.display_name, p.email, 'Anggota')
    end,
    'submitted_at', c.submitted_at,
    'images', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'storage_path', i.storage_path,
        'thumb_path', i.thumb_path,
        'caption', i.caption,
        'display_order', i.display_order,
        'width', i.width,
        'height', i.height,
        'mime_type', i.mime_type
      ) order by i.display_order, i.created_at)
      from public.capsule_images i
      where i.contribution_id = c.id
    ), '[]'::jsonb)
  ) order by c.submitted_at, c.created_at), '[]'::jsonb)
  into v_rows
  from public.capsule_contributions c
  join public.profiles p on p.id = c.contributor_id
  where c.capsule_id = p_id and c.status = 'submitted';

  return jsonb_build_object(
    'capsule_id', p_id,
    'opened_at', v_capsule.opened_at,
    'contributions', v_rows,
    'total_images', (
      select count(*)::int from public.capsule_images where capsule_id = p_id
    )
  );
end;
$$;

create or replace function public.capsule_search_members(p_query text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_rows jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'display_name', coalesce(p.display_name, p.email, 'Anggota'),
    'role', p.role,
    'cohort_id', p.cohort_id
  ) order by p.display_name), '[]'::jsonb)
  into v_rows
  from (
    select * from public.profiles
    where status = 'approved' and active
      and (v_query = '' or lower(coalesce(display_name, email, '')) like '%' || v_query || '%')
    order by display_name
    limit 40
  ) p;
  return v_rows;
end;
$$;

create or replace function public.capsule_create(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_settings jsonb;
  v_type text;
  v_id uuid;
  v_title text;
  v_description text;
  v_category text;
  v_batch_id text;
  v_batch_label text;
  v_event_id uuid;
  v_event_title text;
  v_visibility text;
  v_opening_type text;
  v_scheduled timestamptz;
  v_deadline timestamptz;
  v_milestone text;
  v_contrib_enabled boolean;
  v_max_images integer;
  v_allow_anon boolean;
  v_share boolean;
  v_cover text;
  v_item jsonb;
  v_cohort jsonb;
  v_roster jsonb;
  v_member_ref text;
  v_display text;
  v_roadster text;
  v_division text;
  v_photo text;
  v_member_id uuid;
  v_member_name text;
  v_member_email text;
  v_count integer := 0;
begin
  perform public.assert_hub_member();
  if not public.capsule_feature_enabled() then
    raise exception 'Time Capsule sedang dinonaktifkan.' using errcode = '42501';
  end if;
  v_settings := public.capsule_settings();
  if coalesce((v_settings->>'creation_enabled')::boolean, true) is false
     and not public.capsule_has_permission('manage_capsules', null) then
    raise exception 'Pembuatan capsule sedang dinonaktifkan.' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles
  where id = auth.uid() and status = 'approved' and active;
  if v_profile.id is null then
    raise exception 'Akun belum disetujui.' using errcode = '42501';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Data capsule tidak valid.';
  end if;

  v_title := btrim(coalesce(p_payload->>'title', ''));
  if char_length(v_title) < 1 or char_length(v_title) > 140 then
    raise exception 'Judul capsule harus 1-140 karakter.';
  end if;
  v_description := left(coalesce(p_payload->>'description', ''), 8000);
  v_category := left(coalesce(nullif(btrim(p_payload->>'category'), ''), 'Kenangan'), 60);
  v_type := coalesce(p_payload->>'type', 'personal');
  if v_type not in ('personal','batch','collaborative','event') then
    raise exception 'Jenis capsule tidak valid.';
  end if;
  v_batch_id := nullif(btrim(coalesce(p_payload->>'batch_id', '')), '');
  v_batch_label := nullif(btrim(coalesce(p_payload->>'batch_label', '')), '');
  v_event_id := nullif(p_payload->>'event_id', '')::uuid;
  v_cover := nullif(btrim(coalesce(p_payload->>'cover_image_path', '')), '');

  if v_type = 'personal' then
    v_visibility := coalesce(nullif(p_payload->>'visibility',''), 'private');
    v_batch_id := null;
    v_batch_label := null;
    v_event_id := null;
  elsif v_type = 'batch' then
    if v_batch_id is null then
      raise exception 'Batch wajib dipilih untuk batch capsule.';
    end if;
    if v_profile.cohort_id is distinct from v_batch_id
       and not public.capsule_has_permission('manage_batch_capsules', null) then
      raise exception 'Kamu hanya dapat membuat capsule untuk batch yang terhubung dengan akunmu.' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.capsule_admin_scopes s where s.profile_id = auth.uid()
    ) and not exists (
      select 1 from public.capsule_admin_scopes s
      where s.profile_id = auth.uid() and s.batch_id = v_batch_id
    ) then
      raise exception 'Batch ini berada di luar scope admin kamu.' using errcode = '42501';
    end if;
    v_visibility := coalesce(nullif(p_payload->>'visibility',''), 'batch');
    v_event_id := null;
  elsif v_type = 'event' then
    if v_event_id is null then
      raise exception 'Event wajib dipilih untuk event capsule.';
    end if;
    select title into v_event_title from public.agenda_events where id = v_event_id;
    if v_event_title is null then
      raise exception 'Event tidak ditemukan.';
    end if;
    v_visibility := coalesce(nullif(p_payload->>'visibility',''), 'invited');
    v_batch_id := null;
    v_batch_label := null;
  else
    v_visibility := coalesce(nullif(p_payload->>'visibility',''), 'invited');
    v_batch_id := null;
    v_batch_label := null;
    v_event_id := null;
  end if;
  if v_visibility not in ('private','invited','batch','members') then
    raise exception 'Visibilitas capsule tidak valid.';
  end if;
  if v_type = 'personal' and v_visibility = 'private' and coalesce((p_payload->>'share_after_opening')::boolean, false) then
    v_visibility := 'members';
  end if;

  v_opening_type := coalesce(p_payload->>'opening_type', v_settings->>'default_opening_policy');
  if v_opening_type not in ('scheduled','milestone','manual') then
    v_opening_type := 'scheduled';
  end if;
  v_scheduled := nullif(p_payload->>'scheduled_opening_at', '')::timestamptz;
  v_milestone := nullif(btrim(coalesce(p_payload->>'milestone_name','')), '');
  if v_opening_type = 'scheduled' and v_scheduled is null then
    raise exception 'Tanggal pembukaan wajib diisi untuk capsule terjadwal.';
  end if;
  if v_opening_type = 'milestone' and v_milestone is null then
    raise exception 'Nama milestone wajib diisi.';
  end if;

  v_deadline := nullif(p_payload->>'contribution_deadline','')::timestamptz;
  v_contrib_enabled := coalesce((p_payload->>'contributions_enabled')::boolean, true);
  v_max_images := greatest(1, least(30, coalesce((p_payload->>'max_images_per_contribution')::integer, (v_settings->>'max_images_per_contribution')::integer, 12)));
  v_allow_anon := coalesce((p_payload->>'allow_anonymous')::boolean, true);
  v_share := coalesce((p_payload->>'share_after_opening')::boolean, false);

  insert into public.capsules (
    title, description, type, category, cover_image_path, creator_id,
    batch_id, batch_label, event_id, status, visibility, opening_type,
    scheduled_opening_at, milestone_name, contribution_deadline,
    contributions_enabled, max_images_per_contribution, allow_anonymous,
    share_after_opening, featured
  ) values (
    v_title, v_description, v_type, v_category, v_cover, auth.uid(),
    v_batch_id, v_batch_label, v_event_id, 'draft', v_visibility, v_opening_type,
    v_scheduled, v_milestone, v_deadline,
    v_contrib_enabled, v_max_images, v_allow_anon,
    v_share, false
  )
  returning id into v_id;

  insert into public.capsule_members (capsule_id, member_id, role, invitation_status, joined_at)
  values (v_id, auth.uid(), 'owner', 'accepted', now())
  on conflict (capsule_id, member_id) do update
    set role = 'owner', invitation_status = 'accepted', joined_at = coalesce(public.capsule_members.joined_at, now());

  -- Batch roster snapshot. Prefer the server-side angkatan_state roster when
  -- it exists so a browser cannot inflate participation counts. Contribution
  -- access is still checked against profiles.cohort_id, not this snapshot.
  if v_type = 'batch' then
    select cohort into v_cohort
    from (
      select value as cohort
      from public.angkatan_state, jsonb_array_elements(data->'cohorts')
      where id = 'main'
    ) cohorts
    where cohort->>'id' = v_batch_id
    limit 1;

    if v_cohort is not null and jsonb_typeof(v_cohort->'members') = 'array' then
      v_roster := v_cohort->'members';
    else
      v_roster := coalesce(p_payload->'roster', '[]'::jsonb);
    end if;

    for v_item in select value from jsonb_array_elements(v_roster) loop
      v_count := v_count + 1;
      if v_count > 500 then
        raise exception 'Roster batch terlalu besar.';
      end if;
      v_member_ref := nullif(btrim(coalesce(v_item->>'member_ref', v_item->>'id', '')), '');
      v_display := left(coalesce(
        nullif(btrim(coalesce(v_item->>'display_name', v_item->>'name', '')), ''),
        'Anggota'
      ), 160);
      v_roadster := nullif(btrim(coalesce(v_item->>'roadster_number', v_item->>'idJetro', '')), '');
      v_photo := nullif(btrim(coalesce(v_item->>'photo_path', v_item->>'thumbPath', v_item->>'photoPath', '')), '');
      v_division := nullif(btrim(coalesce(v_item->>'division_name', '')), '');
      if v_division is null and v_item ? 'divisionId' and v_cohort is not null then
        select d->>'name' into v_division
        from jsonb_array_elements(coalesce(v_cohort->'divisions', '[]'::jsonb)) d
        where d->>'id' = v_item->>'divisionId'
        limit 1;
      end if;

      insert into public.capsule_eligible_members (
        capsule_id, profile_id, member_ref, display_name, roadster_number,
        division_name, photo_path, source
      ) values (
        v_id,
        null,
        v_member_ref,
        v_display,
        v_roadster,
        v_division,
        v_photo,
        'batch'
      )
      on conflict do nothing;
    end loop;

    -- Opportunistic link to profiles already assigned to this cohort.
    update public.capsule_eligible_members e
       set profile_id = p.id
      from public.profiles p
     where e.capsule_id = v_id
       and e.profile_id is null
       and p.status = 'approved' and p.active
       and p.cohort_id = v_batch_id
       and (
         p.angkatan_member_id = e.member_ref
         or lower(regexp_replace(coalesce(p.display_name,''), '\s+', ' ', 'g')) =
            lower(regexp_replace(e.display_name, '\s+', ' ', 'g'))
       )
       and not exists (
         select 1 from public.capsule_eligible_members x
         where x.capsule_id = e.capsule_id and x.profile_id = p.id
       );
  end if;

  -- Collaborative/event members.
  for v_item in select value from jsonb_array_elements(coalesce(p_payload->'member_ids', '[]'::jsonb)) loop
    v_member_id := null;
    v_member_name := null;
    v_member_email := null;
    begin
      select id, display_name, email into v_member_id, v_member_name, v_member_email
      from public.profiles
      where id = (v_item #>> '{}')::uuid and status = 'approved' and active;
    exception when others then
      v_member_id := null;
    end;
    if v_member_id is not null and v_member_id <> auth.uid() then
      insert into public.capsule_members (capsule_id, member_id, role, invitation_status)
      values (v_id, v_member_id, 'contributor', 'invited')
      on conflict (capsule_id, member_id) do nothing;
      insert into public.capsule_eligible_members (
        capsule_id, profile_id, display_name, division_name, source
      ) values (
        v_id, v_member_id, coalesce(v_member_name, v_member_email, 'Anggota'),
        null, case when v_type = 'event' then 'event' else 'invited' end
      )
      on conflict do nothing;
      perform public.capsule_notify(
        v_member_id, v_id, 'invitation',
        'Undangan Time Capsule',
        'Kamu diundang untuk menyimpan kenangan di "' || v_title || '".',
        'invite:' || v_id::text || ':' || v_member_id::text
      );
    end if;
  end loop;

  -- Event attendees are eligible (reusing the agenda RSVP data).
  if v_type = 'event' and v_event_id is not null then
    insert into public.capsule_eligible_members (
      capsule_id, profile_id, display_name, source
    )
    select v_id, a.member_id, coalesce(p.display_name, p.email, 'Anggota'), 'event'
    from public.event_attendance a
    join public.profiles p on p.id = a.member_id
    where a.event_id = v_event_id and a.response = 'attending'
    on conflict do nothing;

    insert into public.capsule_members (
      capsule_id, member_id, role, invitation_status, joined_at
    )
    select v_id, a.member_id, 'contributor', 'accepted', now()
    from public.event_attendance a
    where a.event_id = v_event_id and a.response = 'attending'
    on conflict (capsule_id, member_id) do nothing;
  end if;

  -- Collaborative/event creators are participants. For a batch capsule the
  -- creator is only part of the eligible roster when they belong to the batch.
  if v_type in ('collaborative','event')
     or (
       v_type = 'batch'
       and (
         v_profile.cohort_id = v_batch_id
         or exists (
           select 1 from public.capsule_eligible_members e
           where e.capsule_id = v_id and e.profile_id = auth.uid()
         )
       )
     ) then
    insert into public.capsule_eligible_members (
      capsule_id, profile_id, display_name, division_name, source
    ) values (
      v_id, auth.uid(), coalesce(v_profile.display_name, v_profile.email, 'Anggota'),
      null, 'creator'
    )
    on conflict do nothing;
  end if;

  perform public.capsule_audit(
    v_id, 'capsule_create', 'capsule', v_id::text, null,
    jsonb_build_object('title', v_title, 'type', v_type, 'status', 'draft'),
    null, jsonb_build_object('creator', auth.uid())
  );

  return public.capsule_summary(v_id);
end;
$$;

create or replace function public.capsule_update(p_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_old jsonb;
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;
  if v_capsule.creator_id <> auth.uid() and not public.capsule_has_permission('manage_capsules', p_id) then
    raise exception 'Hanya pemilik capsule yang dapat mengubahnya.' using errcode = '42501';
  end if;
  if v_capsule.status not in ('draft','accepting') then
    raise exception 'Capsule ini sudah disegel dan tidak dapat diubah.';
  end if;
  if v_capsule.status = 'accepting' and v_capsule.creator_id = auth.uid() then
    raise exception 'Setelah kontribusi dibuka, hanya pengaturan terbatas yang dapat diubah.';
  end if;

  v_old := jsonb_build_object(
    'title', v_capsule.title, 'description', v_capsule.description,
    'category', v_capsule.category, 'cover_image_path', v_capsule.cover_image_path,
    'contribution_deadline', v_capsule.contribution_deadline,
    'contributions_enabled', v_capsule.contributions_enabled,
    'scheduled_opening_at', v_capsule.scheduled_opening_at,
    'milestone_name', v_capsule.milestone_name,
    'visibility', v_capsule.visibility
  );

  update public.capsules
     set title = coalesce(nullif(btrim(p_payload->>'title'), ''), title),
         description = coalesce(left(p_payload->>'description', 8000), description),
         category = coalesce(nullif(btrim(p_payload->>'category'), ''), category),
         cover_image_path = case when p_payload ? 'cover_image_path' then nullif(btrim(coalesce(p_payload->>'cover_image_path','')), '') else cover_image_path end,
         contribution_deadline = case when p_payload ? 'contribution_deadline' then nullif(p_payload->>'contribution_deadline','')::timestamptz else contribution_deadline end,
         contributions_enabled = coalesce((p_payload->>'contributions_enabled')::boolean, contributions_enabled),
         scheduled_opening_at = case when p_payload ? 'scheduled_opening_at' then nullif(p_payload->>'scheduled_opening_at','')::timestamptz else scheduled_opening_at end,
         milestone_name = case when p_payload ? 'milestone_name' then nullif(btrim(coalesce(p_payload->>'milestone_name','')), '') else milestone_name end,
         visibility = coalesce(nullif(p_payload->>'visibility',''), visibility)
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'capsule_update', 'capsule', p_id::text, v_old,
    jsonb_build_object(
      'title', coalesce(nullif(btrim(p_payload->>'title'), ''), v_capsule.title),
      'description', coalesce(left(p_payload->>'description', 8000), v_capsule.description),
      'category', coalesce(nullif(btrim(p_payload->>'category'), ''), v_capsule.category),
      'cover_image_path', case when p_payload ? 'cover_image_path' then p_payload->>'cover_image_path' else v_capsule.cover_image_path end,
      'contribution_deadline', case when p_payload ? 'contribution_deadline' then p_payload->>'contribution_deadline' else v_capsule.contribution_deadline end,
      'contributions_enabled', coalesce((p_payload->>'contributions_enabled')::boolean, v_capsule.contributions_enabled),
      'scheduled_opening_at', case when p_payload ? 'scheduled_opening_at' then p_payload->>'scheduled_opening_at' else v_capsule.scheduled_opening_at end,
      'milestone_name', case when p_payload ? 'milestone_name' then p_payload->>'milestone_name' else v_capsule.milestone_name end,
      'visibility', coalesce(nullif(p_payload->>'visibility',''), v_capsule.visibility)
    ),
    'Pemilik memperbarui draft capsule'
  );

  return public.capsule_summary(p_id);
end;
$$;

create or replace function public.capsule_publish(p_id uuid, p_seal boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_status text;
  v_user uuid;
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;
  if v_capsule.creator_id <> auth.uid() and not public.capsule_has_permission('manage_capsules', p_id) then
    raise exception 'Hanya pemilik capsule yang dapat mempublikasikannya.' using errcode = '42501';
  end if;
  if v_capsule.status <> 'draft' then
    raise exception 'Capsule ini bukan draft.';
  end if;
  if v_capsule.contribution_deadline is not null and v_capsule.contribution_deadline <= now() then
    raise exception 'Batas kontribusi harus di masa depan.';
  end if;

  v_status := case
    when p_seal or not v_capsule.contributions_enabled then 'sealed'
    else 'accepting'
  end;

  update public.capsules
     set status = v_status,
         published_at = now(),
         sealed_at = case when v_status = 'sealed' then now() else null end
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'capsule_publish', 'capsule', p_id::text,
    jsonb_build_object('status','draft'), jsonb_build_object('status', v_status),
    case when v_status = 'sealed' then 'Pemilik menyegel capsule' else 'Pemilik membuka kontribusi' end,
    '{}'::jsonb
  );

  if v_status = 'accepting' then
    foreach v_user in array public.capsule_participant_ids(p_id) loop
      perform public.capsule_notify(
        v_user, p_id, 'contributions_open',
        'Capsule menerima kenangan',
        '"' || v_capsule.title || '" sekarang menerima kontribusi.',
        'open:' || p_id::text || ':' || v_user::text
      );
    end loop;
  end if;
  if v_capsule.scheduled_opening_at is not null then
    foreach v_user in array public.capsule_participant_ids(p_id) loop
      perform public.capsule_notify(
        v_user, p_id, 'opening_scheduled',
        'Jadwal pembukaan ditetapkan',
        '"' || v_capsule.title || '" dijadwalkan dibuka pada ' ||
          to_char(v_capsule.scheduled_opening_at at time zone 'Asia/Jakarta', 'DD Mon YYYY HH24:MI') || ' WIB.',
        'opening-scheduled:' || p_id::text || ':' || v_user::text || ':' || v_capsule.scheduled_opening_at::text
      );
    end loop;
  end if;

  return public.capsule_get(p_id);
end;
$$;

create or replace function public.capsule_seal(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_user uuid;
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;
  if v_capsule.creator_id <> auth.uid()
     and not public.capsule_has_permission('manage_openings', p_id)
     and not public.capsule_has_permission('manage_capsules', p_id) then
    raise exception 'Kamu tidak berwenang menyegel capsule ini.' using errcode = '42501';
  end if;
  if v_capsule.status not in ('draft','accepting') then
    raise exception 'Capsule ini sudah disegel.';
  end if;

  update public.capsules
     set status = 'sealed',
         sealed_at = coalesce(sealed_at, now()),
         contributions_enabled = false
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'capsule_seal', 'capsule', p_id::text,
    jsonb_build_object('status', v_capsule.status),
    jsonb_build_object('status', 'sealed'),
    'Capsule disegel; kontribusi ditutup'
  );

  foreach v_user in array public.capsule_participant_ids(p_id) loop
    perform public.capsule_notify(
      v_user, p_id, 'capsule_sealed',
      'Capsule telah disegel',
      'Kenangan "' || v_capsule.title || '" tersimpan sampai waktu pembukaan.',
      'sealed:' || p_id::text || ':' || v_user::text
    );
  end loop;

  return public.capsule_get(p_id);
end;
$$;

create or replace function public.capsule_set_participants(p_id uuid, p_member_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_member_id uuid;
  v_member_name text;
  v_member_email text;
  v_id uuid;
  v_keep uuid[];
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;
  if v_capsule.type not in ('collaborative','event') then
    raise exception 'Peserta hanya dapat diatur untuk collaborative/event capsule.';
  end if;
  if v_capsule.creator_id <> auth.uid() and not public.capsule_has_permission('manage_participants', p_id) then
    raise exception 'Kamu tidak berwenang mengatur peserta.' using errcode = '42501';
  end if;
  if v_capsule.status not in ('draft','accepting') then
    raise exception 'Capsule sudah disegel; peserta tidak dapat diubah.';
  end if;

  v_keep := array[]::uuid[];
  foreach v_id in array coalesce(p_member_ids, array[]::uuid[]) loop
    v_member_id := null;
    v_member_name := null;
    v_member_email := null;
    select id, display_name, email into v_member_id, v_member_name, v_member_email
    from public.profiles
    where id = v_id and status = 'approved' and active;
    if v_member_id is not null then
      v_keep := array_append(v_keep, v_member_id);
      insert into public.capsule_members (capsule_id, member_id, role, invitation_status)
      values (p_id, v_member_id, 'contributor', 'invited')
      on conflict (capsule_id, member_id) do update
        set invitation_status = case when public.capsule_members.invitation_status = 'removed' then 'invited' else public.capsule_members.invitation_status end;
      insert into public.capsule_eligible_members (
        capsule_id, profile_id, display_name, source
      ) values (
        p_id, v_member_id, coalesce(v_member_name, v_member_email, 'Anggota'),
        case when v_capsule.type = 'event' then 'event' else 'invited' end
      )
      on conflict do nothing;
      perform public.capsule_notify(
        v_member_id, p_id, 'invitation',
        'Undangan Time Capsule',
        'Kamu diundang untuk menyimpan kenangan di "' || v_capsule.title || '".',
        'invite:' || p_id::text || ':' || v_member_id::text
      );
    end if;
  end loop;

  -- The creator is always retained even if a client omits their id.
  if not (v_capsule.creator_id = any(v_keep)) then
    v_keep := array_append(v_keep, v_capsule.creator_id);
  end if;

  -- Remove members not in the new set, but never the creator.
  update public.capsule_members
     set invitation_status = 'removed'
   where capsule_id = p_id
     and role <> 'owner'
     and not (member_id = any(v_keep));

  delete from public.capsule_eligible_members
   where capsule_id = p_id
     and profile_id is not null
     and profile_id <> auth.uid()
     and not (profile_id = any(v_keep));

  perform public.capsule_audit(
    p_id, 'participants_update', 'capsule', p_id::text, null,
    jsonb_build_object('member_ids', to_jsonb(v_keep)),
    'Pemilik mengatur peserta capsule'
  );

  return public.capsule_get(p_id);
end;
$$;

create or replace function public.capsule_accept_invitation(p_id uuid, p_accept boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  update public.capsule_members
     set invitation_status = case when p_accept then 'accepted' else 'declined' end,
         joined_at = case when p_accept then now() else joined_at end
   where capsule_id = p_id and member_id = auth.uid() and role <> 'owner';
  if not found then
    raise exception 'Undangan tidak ditemukan.';
  end if;
  perform public.capsule_audit(
    p_id, case when p_accept then 'invitation_accept' else 'invitation_decline' end,
    'member', auth.uid()::text, null, null, null
  );
  return public.capsule_get(p_id);
end;
$$;

create or replace function public.capsule_contribute(
  p_capsule_id uuid,
  p_content text,
  p_display_anonymously boolean default false,
  p_submit boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_profile public.profiles;
  v_existing public.capsule_contributions;
  v_settings jsonb;
  v_content text;
  v_status text;
  v_images integer := 0;
  v_id uuid;
begin
  perform public.assert_hub_member();
  perform public.capsule_process_lifecycle();
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;
  if not public.capsule_can_contribute(p_capsule_id, auth.uid()) then
    raise exception 'Capsule ini tidak sedang menerima kontribusi.' using errcode = '42501';
  end if;

  v_settings := public.capsule_settings();
  if coalesce((v_settings->>'contributions_enabled')::boolean, true) is false then
    raise exception 'Kontribusi sedang dinonaktifkan admin.';
  end if;

  v_content := left(coalesce(p_content, ''), 12000);
  select * into v_existing
  from public.capsule_contributions
  where capsule_id = p_capsule_id and contributor_id = auth.uid();

  if v_existing.id is not null then
    select count(*)::int into v_images
    from public.capsule_images where contribution_id = v_existing.id;
  end if;

  if p_submit and btrim(v_content) = '' and v_images = 0 then
    raise exception 'Tulis kenangan atau tambahkan minimal satu foto sebelum menyimpan.';
  end if;

  v_status := case when p_submit then 'submitted' else 'draft' end;

  insert into public.capsule_contributions as c (
    capsule_id, contributor_id, content, display_anonymously, status,
    submitted_at, withdrawn_at
  ) values (
    p_capsule_id, auth.uid(), v_content, coalesce(p_display_anonymously, false),
    v_status,
    case when p_submit then now() else null end,
    null
  )
  on conflict (capsule_id, contributor_id) do update
    set content = excluded.content,
        display_anonymously = excluded.display_anonymously,
        status = excluded.status,
        submitted_at = case when excluded.status = 'submitted' then coalesce(c.submitted_at, now()) else c.submitted_at end,
        withdrawn_at = null,
        moderated_previous_status = null,
        moderated_at = null,
        moderated_by = null
  returning id into v_id;

  select * into v_profile from public.profiles where id = auth.uid();
  if v_capsule.type in ('batch','collaborative','event') then
    insert into public.capsule_eligible_members (
      capsule_id, profile_id, display_name, division_name, source
    ) values (
      p_capsule_id, auth.uid(), coalesce(v_profile.display_name, v_profile.email, 'Anggota'),
      null, case when v_capsule.type = 'batch' then 'batch' else 'invited' end
    )
    on conflict do nothing;
  end if;

  return public.capsule_my_contribution(p_capsule_id);
end;
$$;

create or replace function public.capsule_withdraw_contribution(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.' using errcode = '42501';
  end if;
  if v_capsule.status not in ('draft','accepting') then
    raise exception 'Kontribusi tidak dapat ditarik setelah capsule disegel.';
  end if;
  delete from public.capsule_images
   where contribution_id in (
     select id from public.capsule_contributions
     where capsule_id = p_capsule_id and contributor_id = auth.uid()
   );
  update public.capsule_contributions
     set status = 'withdrawn', withdrawn_at = now(), content = ''
   where capsule_id = p_capsule_id and contributor_id = auth.uid();
  if not found then
    raise exception 'Kontribusi tidak ditemukan.';
  end if;
  perform public.capsule_audit(
    p_capsule_id, 'contribution_withdraw', 'contribution', null, null, null,
    'Kontributor menghapus kontribusinya sebelum sealing'
  );
  return public.capsule_my_contribution(p_capsule_id);
end;
$$;

create or replace function public.capsule_register_image(
  p_contribution_id uuid,
  p_storage_path text,
  p_thumb_path text default null,
  p_original_filename text default '',
  p_mime_type text default '',
  p_file_size bigint default 0,
  p_width integer default null,
  p_height integer default null,
  p_caption text default '',
  p_display_order integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contribution public.capsule_contributions;
  v_capsule public.capsules;
  v_settings jsonb;
  v_max_bytes bigint;
  v_max_images integer;
  v_count integer;
  v_image public.capsule_images;
  v_prefix text;
begin
  perform public.assert_hub_member();
  select * into v_contribution
  from public.capsule_contributions
  where id = p_contribution_id and contributor_id = auth.uid();
  if v_contribution.id is null then
    raise exception 'Kontribusi tidak ditemukan.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = v_contribution.capsule_id;
  if not public.capsule_can_contribute(v_capsule.id, auth.uid()) then
    raise exception 'Capsule sudah tidak menerima kontribusi.' using errcode = '42501';
  end if;

  v_settings := public.capsule_settings();
  v_max_bytes := greatest(1024, least(10485760, coalesce((v_settings->>'max_image_bytes')::bigint, 5242880)));
  v_max_images := coalesce(v_capsule.max_images_per_contribution, (v_settings->>'max_images_per_contribution')::integer, 12);

  if p_mime_type not in ('image/jpeg','image/png','image/webp') then
    raise exception 'Format foto harus JPEG, PNG, atau WebP.';
  end if;
  if not exists (
    select 1
    from jsonb_array_elements_text(coalesce(v_settings->'allowed_image_types', '["image/jpeg","image/png","image/webp"]'::jsonb)) t(value)
    where t.value = p_mime_type
  ) then
    raise exception 'Format foto ini sedang tidak diizinkan admin.';
  end if;
  if p_file_size <= 0 or p_file_size > v_max_bytes then
    raise exception 'Ukuran foto melebihi batas % MB.', round(v_max_bytes / 1048576.0, 1);
  end if;
  v_prefix := v_capsule.id::text || '/' || auth.uid()::text || '/' || p_contribution_id::text || '/';
  if left(p_storage_path, char_length(v_prefix)) <> v_prefix
     or (p_thumb_path is not null and left(p_thumb_path, char_length(v_prefix)) <> v_prefix)
     or position('..' in p_storage_path) > 0
     or position('..' in coalesce(p_thumb_path, '')) > 0 then
    raise exception 'Path foto tidak valid.';
  end if;

  select count(*)::int into v_count
  from public.capsule_images where contribution_id = p_contribution_id;
  if v_count >= v_max_images then
    raise exception 'Maksimal % foto per kontribusi.', v_max_images;
  end if;

  insert into public.capsule_images (
    capsule_id, contribution_id, storage_path, thumb_path,
    original_filename, mime_type, file_size, width, height,
    caption, display_order
  ) values (
    v_capsule.id, p_contribution_id, p_storage_path, p_thumb_path,
    left(coalesce(p_original_filename, ''), 240), p_mime_type, p_file_size,
    p_width, p_height, left(coalesce(p_caption, ''), 500), coalesce(p_display_order, 0)
  )
  returning * into v_image;

  return to_jsonb(v_image);
end;
$$;

create or replace function public.capsule_update_image(
  p_image_id uuid,
  p_caption text default null,
  p_display_order integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_image public.capsule_images;
  v_capsule public.capsules;
begin
  perform public.assert_hub_member();
  select i.* into v_image
  from public.capsule_images i
  join public.capsule_contributions c on c.id = i.contribution_id
  where i.id = p_image_id and c.contributor_id = auth.uid();
  if v_image.id is null then
    raise exception 'Foto tidak ditemukan.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = v_image.capsule_id;
  if not public.capsule_can_contribute(v_capsule.id, auth.uid()) then
    raise exception 'Foto tidak dapat diubah setelah capsule disegel.';
  end if;
  update public.capsule_images
     set caption = coalesce(left(p_caption, 500), caption),
         display_order = coalesce(p_display_order, display_order)
   where id = p_image_id;
  return to_jsonb(v_image);
end;
$$;

create or replace function public.capsule_delete_image(p_image_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_image public.capsule_images;
  v_capsule public.capsules;
begin
  perform public.assert_hub_member();
  select i.* into v_image
  from public.capsule_images i
  join public.capsule_contributions c on c.id = i.contribution_id
  where i.id = p_image_id and c.contributor_id = auth.uid();
  if v_image.id is null then
    raise exception 'Foto tidak ditemukan.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = v_image.capsule_id;
  if not public.capsule_can_contribute(v_capsule.id, auth.uid()) then
    raise exception 'Foto tidak dapat dihapus setelah capsule disegel.';
  end if;
  delete from public.capsule_images where id = p_image_id;
  return jsonb_build_object('deleted', true, 'storage_path', v_image.storage_path, 'thumb_path', v_image.thumb_path);
end;
$$;

create or replace function public.capsule_report(
  p_capsule_id uuid,
  p_contribution_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_report public.capsule_reports;
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  if char_length(v_reason) < 3 then
    raise exception 'Alasan laporan minimal 3 karakter.';
  end if;
  if not public.capsule_can_read_contents(p_capsule_id, auth.uid()) then
    raise exception 'Kamu tidak dapat melaporkan isi capsule yang belum terbuka.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.capsule_contributions
    where id = p_contribution_id and capsule_id = p_capsule_id and status = 'submitted'
  ) then
    raise exception 'Kontribusi tidak ditemukan.';
  end if;
  insert into public.capsule_reports (
    capsule_id, contribution_id, reporter_id, reason, status
  ) values (
    p_capsule_id, p_contribution_id, auth.uid(), left(v_reason, 1200), 'open'
  )
  returning * into v_report;
  return to_jsonb(v_report);
end;
$$;

create or replace function public.capsule_notifications()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.assert_hub_member();
  return jsonb_build_object(
    'unread', (
      select count(*)::int from public.capsule_notifications
      where user_id = auth.uid() and read_at is null
    ),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', n.id,
        'capsule_id', n.capsule_id,
        'kind', n.kind,
        'title', n.title,
        'body', n.body,
        'read_at', n.read_at,
        'created_at', n.created_at,
        'capsule_title', c.title,
        'capsule_type', c.type
      ) order by n.created_at desc), '[]'::jsonb)
      from (
        select * from public.capsule_notifications
        where user_id = auth.uid()
        order by created_at desc
        limit 60
      ) n
      left join public.capsules c on c.id = n.capsule_id
    )
  );
end;
$$;

create or replace function public.capsule_mark_notifications_read(p_ids uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.assert_hub_member();
  update public.capsule_notifications
     set read_at = now()
   where user_id = auth.uid()
     and read_at is null
     and (p_ids is null or id = any(p_ids));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.capsule_request_exception(p_capsule_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_request public.capsule_access_requests;
begin
  perform public.assert_hub_member();
  perform public.capsule_assert_enabled();
  if not public.capsule_has_permission('manage_capsules', p_capsule_id) then
    raise exception 'Kamu tidak berwenang meminta akses khusus.' using errcode = '42501';
  end if;
  if not public.capsule_has_permission('exceptional_access', p_capsule_id)
     and not public.is_hub_owner() then
    raise exception 'Izin exceptional access belum diberikan.' using errcode = '42501';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan permintaan minimal 5 karakter.';
  end if;
  insert into public.capsule_access_requests (
    capsule_id, requested_by, reason, status
  ) values (
    p_capsule_id, auth.uid(), left(v_reason, 1200), 'pending'
  )
  returning * into v_request;
  perform public.capsule_audit(
    p_capsule_id, 'exception_request', 'access_request', v_request.id::text,
    null, to_jsonb(v_request), v_reason
  );
  return to_jsonb(v_request);
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Grants: RPC execution only
-- ---------------------------------------------------------------------------

revoke all on function public.capsule_feature_flag() from public, anon, authenticated;
revoke all on function public.capsule_feature_enabled() from public, anon, authenticated;
revoke all on function public.capsule_assert_enabled() from public, anon, authenticated;
revoke all on function public.capsule_settings() from public, anon, authenticated;
revoke all on function public.capsule_has_permission(text, uuid) from public, anon, authenticated;
revoke all on function public.capsule_has_admin_access() from public, anon, authenticated;
revoke all on function public.capsule_exception_active(uuid, uuid) from public, anon, authenticated;
revoke all on function public.capsule_is_member(uuid, uuid) from public, anon, authenticated;
revoke all on function public.capsule_can_view_metadata(uuid, uuid) from public, anon, authenticated;
revoke all on function public.capsule_can_read_contents(uuid, uuid) from public, anon, authenticated;
revoke all on function public.capsule_can_contribute(uuid, uuid) from public, anon, authenticated;
revoke all on function public.capsule_audit(uuid, text, text, text, jsonb, jsonb, text, jsonb) from public, anon, authenticated;
revoke all on function public.capsule_notify(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.capsule_participant_ids(uuid) from public, anon, authenticated;
revoke all on function public.capsule_process_lifecycle() from public, anon, authenticated;
revoke all on function public.capsule_process_notifications() from public, anon, authenticated;
revoke all on function public.capsule_summary(uuid) from public, anon, authenticated;
revoke all on function public.capsule_my_contribution(uuid) from public, anon, authenticated;
revoke all on function public.capsule_timeline(uuid) from public, anon, authenticated;
revoke all on function public.capsule_storage_capsule_id(text) from public, anon, authenticated;
revoke all on function public.capsule_can_read_storage(text) from public, anon, authenticated;
revoke all on function public.capsule_can_write_storage(text) from public, anon, authenticated;
revoke all on function public.capsule_can_delete_storage(text) from public, anon, authenticated;

grant execute on function public.get_time_capsule_settings() to authenticated;
grant execute on function public.capsule_list(text) to authenticated;
grant execute on function public.capsule_get(uuid) to authenticated;
grant execute on function public.capsule_get_contents(uuid) to authenticated;
grant execute on function public.capsule_search_members(text) to authenticated;
grant execute on function public.capsule_create(jsonb) to authenticated;
grant execute on function public.capsule_update(uuid, jsonb) to authenticated;
grant execute on function public.capsule_publish(uuid, boolean) to authenticated;
grant execute on function public.capsule_seal(uuid) to authenticated;
grant execute on function public.capsule_set_participants(uuid, uuid[]) to authenticated;
grant execute on function public.capsule_accept_invitation(uuid, boolean) to authenticated;
grant execute on function public.capsule_contribute(uuid, text, boolean, boolean) to authenticated;
grant execute on function public.capsule_withdraw_contribution(uuid) to authenticated;
grant execute on function public.capsule_register_image(uuid, text, text, text, text, bigint, integer, integer, text, integer) to authenticated;
grant execute on function public.capsule_update_image(uuid, text, integer) to authenticated;
grant execute on function public.capsule_delete_image(uuid) to authenticated;
grant execute on function public.capsule_report(uuid, uuid, text) to authenticated;
grant execute on function public.capsule_notifications() to authenticated;
grant execute on function public.capsule_mark_notifications_read(uuid[]) to authenticated;
grant execute on function public.capsule_request_exception(uuid, text) to authenticated;

-- Storage policies call these helper predicates as the authenticated role.
grant execute on function public.capsule_can_read_storage(text) to authenticated;
grant execute on function public.capsule_can_write_storage(text) to authenticated;
grant execute on function public.capsule_can_delete_storage(text) to authenticated;
grant execute on function public.capsule_has_admin_access() to authenticated;
grant execute on function public.capsule_has_permission(text, uuid) to authenticated;

-- Lifecycle scheduler is invoked by pg_cron/postgres as well as internally.
grant execute on function public.capsule_process_lifecycle() to service_role;
grant execute on function public.capsule_process_notifications() to service_role;
