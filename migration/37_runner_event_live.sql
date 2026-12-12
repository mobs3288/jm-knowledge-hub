-- Jetro Runner — event detail, route-linked events, live participant positions.
--
-- Live location is explicit opt-in. A row in runner_event_locations means the
-- member is sharing; deleting it stops. Only the event host and going/interested
-- participants can read positions. Rows older than 10 minutes are ignored.
--
-- Run after migration/36_runner_public_share.sql.

create table if not exists public.runner_event_locations (
  event_id uuid not null references public.runner_events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m double precision,
  heading double precision,
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

create index if not exists runner_event_locations_event_idx
  on public.runner_event_locations (event_id, updated_at desc);

alter table public.runner_event_locations enable row level security;

drop policy if exists "runner_event_locations_select" on public.runner_event_locations;
create policy "runner_event_locations_select"
  on public.runner_event_locations for select
  to authenticated
  using (
    public.can_access_hub()
    and exists (
      select 1
      from public.runner_events e
      where e.id = event_id
        and e.status <> 'cancelled'
        and (e.host_id = auth.uid() or e.visibility = 'public')
        and (
          e.host_id = auth.uid()
          or exists (
            select 1 from public.runner_event_participants p
            where p.event_id = e.id
              and p.user_id = auth.uid()
              and p.status in ('going','interested')
          )
        )
    )
  );

revoke all on public.runner_event_locations from public, anon, authenticated;
grant select on public.runner_event_locations to authenticated;

-- Event detail: event + route (when visible to caller) + participants.
create or replace function public.runner_event_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_event public.runner_events%rowtype;
  v_route jsonb := null;
  v_participants jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  if v_user is null then
    raise exception 'Login diperlukan.' using errcode = '42501';
  end if;

  select * into v_event from public.runner_events where id = p_id;
  if not found then
    raise exception 'Event tidak ditemukan.' using errcode = 'P0002';
  end if;
  if v_event.host_id <> v_user and v_event.visibility <> 'public' then
    raise exception 'Event ini privat.' using errcode = '42501';
  end if;

  if v_event.route_id is not null then
    select
      public.runner_route_summary(r.id) ||
      jsonb_build_object('waypoints', r.waypoints)
    into v_route
    from public.runner_routes r
    where r.id = v_event.route_id
      and (r.owner_id = v_user or r.visibility = 'public');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'name', coalesce(
      nullif(btrim(pr.display_name), ''),
      nullif(btrim(pr.nickname), ''),
      split_part(pr.email, '@', 1),
      'Anggota'
    ),
    'status', p.status,
    'is_me', p.user_id = v_user,
    'is_host', p.user_id = v_event.host_id,
    'joined_at', p.joined_at
  ) order by
    case when p.user_id = v_event.host_id then 0 else 1 end,
    p.joined_at), '[]'::jsonb)
  into v_participants
  from public.runner_event_participants p
  join public.profiles pr on pr.id = p.user_id
  where p.event_id = p_id;

  return jsonb_build_object(
    'event', public.runner_event_summary(p_id, v_user),
    'route', v_route,
    'participants', v_participants
  );
end;
$$;

-- Live positions: update / stop / list.
create or replace function public.runner_event_locations(
  p_action text default 'list',
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_action text := lower(coalesce(p_action, 'list'));
  v_id uuid;
  v_event public.runner_events%rowtype;
  v_status text;
  v_lat double precision;
  v_lng double precision;
  v_accuracy double precision;
  v_heading double precision;
  v_rows jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  if v_user is null then
    raise exception 'Login diperlukan.' using errcode = '42501';
  end if;

  v_id := case
    when coalesce(p_payload->>'id', '') ~ '^[0-9a-fA-F-]{36}$'
      then (p_payload->>'id')::uuid else null end;
  if v_id is null then
    raise exception 'id event tidak valid.';
  end if;

  select * into v_event from public.runner_events where id = v_id;
  if not found then
    raise exception 'Event tidak ditemukan.' using errcode = 'P0002';
  end if;
  if v_event.host_id <> v_user and v_event.visibility <> 'public' then
    raise exception 'Event ini privat.' using errcode = '42501';
  end if;
  if v_event.status = 'cancelled' then
    raise exception 'Event ini dibatalkan.';
  end if;

  if v_action in ('update','stop') then
    if v_event.host_id <> v_user then
      select p.status into v_status
      from public.runner_event_participants p
      where p.event_id = v_id and p.user_id = v_user;
      if v_status is distinct from 'going' then
        raise exception 'Hanya peserta yang hadir dapat membagikan lokasi.' using errcode = '42501';
      end if;
    end if;

    if v_action = 'stop' then
      delete from public.runner_event_locations
      where event_id = v_id and user_id = v_user;
      return jsonb_build_object('sharing', false);
    end if;

    v_lat := case
      when coalesce(p_payload->>'lat', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
        and (p_payload->>'lat')::double precision between -90 and 90
        then (p_payload->>'lat')::double precision else null end;
    v_lng := case
      when coalesce(p_payload->>'lng', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
        and (p_payload->>'lng')::double precision between -180 and 180
        then (p_payload->>'lng')::double precision else null end;
    if v_lat is null or v_lng is null then
      raise exception 'Koordinat lokasi tidak valid.';
    end if;
    v_accuracy := case
      when coalesce(p_payload->>'accuracy_m', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
        then greatest(0, least(5000, (p_payload->>'accuracy_m')::double precision))
      else null end;
    v_heading := case
      when coalesce(p_payload->>'heading', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
        then (p_payload->>'heading')::double precision else null end;

    delete from public.runner_event_locations
    where event_id = v_id and updated_at < now() - interval '1 hour';

    insert into public.runner_event_locations (
      event_id, user_id, lat, lng, accuracy_m, heading, updated_at
    ) values (
      v_id, v_user, v_lat, v_lng, v_accuracy, v_heading, now()
    )
    on conflict (event_id, user_id) do update set
      lat = excluded.lat,
      lng = excluded.lng,
      accuracy_m = excluded.accuracy_m,
      heading = excluded.heading,
      updated_at = now();

    return jsonb_build_object('sharing', true, 'updated_at', now());
  end if;

  if v_action = 'list' then
    if v_event.host_id <> v_user then
      select p.status into v_status
      from public.runner_event_participants p
      where p.event_id = v_id and p.user_id = v_user;
      if v_status is null or v_status not in ('going','interested') then
        raise exception 'Ikut event untuk melihat lokasi peserta.' using errcode = '42501';
      end if;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', l.user_id,
      'name', coalesce(
        nullif(btrim(pr.display_name), ''),
        nullif(btrim(pr.nickname), ''),
        split_part(pr.email, '@', 1),
        'Anggota'
      ),
      'lat', l.lat,
      'lng', l.lng,
      'accuracy_m', l.accuracy_m,
      'heading', l.heading,
      'updated_at', l.updated_at,
      'is_me', l.user_id = v_user
    ) order by l.updated_at desc), '[]'::jsonb)
    into v_rows
    from public.runner_event_locations l
    join public.profiles pr on pr.id = l.user_id
    where l.event_id = v_id
      and l.updated_at >= now() - interval '10 minutes';

    return jsonb_build_object('rows', v_rows, 'server_time', now());
  end if;

  raise exception 'Aksi lokasi event tidak dikenal.';
end;
$$;

revoke all on function public.runner_event_detail(uuid) from public, anon;
grant execute on function public.runner_event_detail(uuid) to authenticated;
revoke all on function public.runner_event_locations(text, jsonb) from public, anon;
grant execute on function public.runner_event_locations(text, jsonb) to authenticated;

-- Realtime publication (safe if already present or if the publication is absent
-- in a local PostgreSQL test server).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.runner_event_locations;
    exception when duplicate_object then
      null;
    end;
  end if;
end;
$$;

comment on table public.runner_event_locations is
  'Opt-in, short-lived live locations for an event. Row presence = sharing.';
comment on function public.runner_event_locations(text, jsonb) is
  'Update/stop/list live event positions; only host and going/interested members.';
