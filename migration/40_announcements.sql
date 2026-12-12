-- Site-wide announcements with per-member read/dismiss state.
--
-- Approved members can read every published announcement, including ones that
-- have expired, so the notification history stays available. Drafts (active =
-- false) are visible only to owner/admin. Only owner/admin (is_hub_admin) can
-- insert, update, or delete announcements.
--
-- announcement_reads is one row per member and announcement. read_at = when the
-- member marked it read, dismissed_at = when the member removed it from their
-- inbox ("hapus"). Dismissed rows stay in the history timeline.
--
-- Run after migration 39 (or 37 when Time Capsule is not installed).

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  level text not null default 'info' check (level in ('info', 'important', 'urgent')),
  pinned boolean not null default false,
  active boolean not null default true,
  expires_at timestamptz,
  author_name text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists announcements_feed_idx
  on public.announcements (active, pinned desc, created_at desc);

create index if not exists announcements_expiry_idx
  on public.announcements (expires_at)
  where expires_at is not null;

create table if not exists public.announcement_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  read_at timestamptz,
  dismissed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, announcement_id)
);

create index if not exists announcement_reads_user_idx
  on public.announcement_reads (user_id, dismissed_at, read_at);

alter table public.announcements enable row level security;
alter table public.announcement_reads enable row level security;

revoke all on public.announcements from public, anon, authenticated;
revoke all on public.announcement_reads from public, anon, authenticated;

drop policy if exists "announcements_read" on public.announcements;
create policy "announcements_read"
  on public.announcements for select
  to authenticated
  using (
    public.can_access_hub()
    and (
      public.is_hub_admin()
      or active
    )
  );

drop policy if exists "announcements_insert" on public.announcements;
create policy "announcements_insert"
  on public.announcements for insert
  to authenticated
  with check (public.is_hub_admin());

drop policy if exists "announcements_update" on public.announcements;
create policy "announcements_update"
  on public.announcements for update
  to authenticated
  using (public.is_hub_admin())
  with check (public.is_hub_admin());

drop policy if exists "announcements_delete" on public.announcements;
create policy "announcements_delete"
  on public.announcements for delete
  to authenticated
  using (public.is_hub_admin());

drop policy if exists "announcement_reads_own" on public.announcement_reads;
create policy "announcement_reads_own"
  on public.announcement_reads for select
  to authenticated
  using (public.can_access_hub() and user_id = auth.uid());

drop policy if exists "announcement_reads_insert_own" on public.announcement_reads;
create policy "announcement_reads_insert_own"
  on public.announcement_reads for insert
  to authenticated
  with check (public.can_access_hub() and user_id = auth.uid());

drop policy if exists "announcement_reads_update_own" on public.announcement_reads;
create policy "announcement_reads_update_own"
  on public.announcement_reads for update
  to authenticated
  using (public.can_access_hub() and user_id = auth.uid())
  with check (public.can_access_hub() and user_id = auth.uid());

drop policy if exists "announcement_reads_delete_own" on public.announcement_reads;
create policy "announcement_reads_delete_own"
  on public.announcement_reads for delete
  to authenticated
  using (public.can_access_hub() and user_id = auth.uid());

grant select, insert, update, delete on public.announcements to authenticated;
grant select, insert, update, delete on public.announcement_reads to authenticated;

create or replace function public.touch_announcement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if tg_op = 'INSERT' then
    new.created_by = auth.uid();
    new.updated_by = auth.uid();
  else
    new.created_by = old.created_by;
    new.updated_by = auth.uid();
  end if;

  if coalesce(btrim(new.author_name), '') = '' then
    select coalesce(nullif(btrim(display_name), ''), nullif(btrim(nickname), ''), email, 'Admin')
    into v_name
    from public.profiles
    where id = auth.uid();
    new.author_name = coalesce(v_name, 'Admin');
  end if;

  new.title = btrim(new.title);
  new.body = btrim(new.body);
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_announcement on public.announcements;
create trigger trg_touch_announcement
  before insert or update on public.announcements
  for each row execute function public.touch_announcement();

create or replace function public.touch_announcement_read()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_announcement_read on public.announcement_reads;
create trigger trg_touch_announcement_read
  before insert or update on public.announcement_reads
  for each row execute function public.touch_announcement_read();

-- Admin-only read/dismiss counters for the admin announcements table.
create or replace function public.admin_announcement_stats()
returns table (
  announcement_id uuid,
  read_count bigint,
  dismissed_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_hub_admin() then
    raise exception 'Hanya admin yang dapat melihat statistik pengumuman.' using errcode = '42501';
  end if;

  return query
  select
    a.id,
    count(r.user_id) filter (where r.read_at is not null),
    count(r.user_id) filter (where r.dismissed_at is not null)
  from public.announcements a
  left join public.announcement_reads r on r.announcement_id = a.id
  group by a.id;
end;
$$;

revoke all on function public.admin_announcement_stats() from public, anon;
grant execute on function public.admin_announcement_stats() to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'announcements'
     ) then
    execute 'alter publication supabase_realtime add table public.announcements';
  end if;
end;
$$;
