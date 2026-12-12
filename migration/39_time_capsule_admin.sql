-- Jetro Time Capsule — administrative control system.
--
-- Permission model (extends the existing owner/admin/maintainer/viewer roles):
--   owner  : every capability.
--   admin  : admin defaults, except exceptional private access and permission
--            management. Admins with capsule_admin_scopes rows are restricted
--            to those cohorts for capsule management.
--   others : only capabilities explicitly granted in
--            capsule_admin_permissions (optionally scoped to a batch).
--
-- No separate administrator identity system is created. Every actor is an
-- existing public.profiles row linked to auth.users.
--
-- Run after migration/38_time_capsule.sql.

-- ---------------------------------------------------------------------------
-- 1. App flag + configurable app settings
-- ---------------------------------------------------------------------------

insert into public.app_flags (key, value)
values (
  'time_capsule',
  '{"enabled": true, "wip": false, "roles": ["owner","admin","maintainer","viewer"]}'::jsonb
)
on conflict (key) do nothing;

create or replace function public.set_app_flag(p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if not public.is_hub_admin() then
    raise exception 'Hanya admin yang dapat mengubah pengaturan aplikasi.' using errcode = '42501';
  end if;
  if p_key not in ('knowledge_hub','jetro_hub','whistle_app','jetro_runner','admin_app','time_capsule') then
    raise exception 'Flag tidak dikenal.';
  end if;
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'Nilai flag tidak valid.';
  end if;
  if jsonb_typeof(p_value->'enabled') <> 'boolean' then
    raise exception 'Status enabled harus boolean.';
  end if;
  if jsonb_typeof(p_value->'wip') <> 'boolean' then
    raise exception 'Status WIP harus boolean.';
  end if;
  if jsonb_typeof(p_value->'roles') <> 'array' then
    raise exception 'Daftar role harus array.';
  end if;
  for v_role in select jsonb_array_elements_text(p_value->'roles') loop
    if v_role not in ('owner','admin','maintainer','viewer') then
      raise exception 'Role tidak valid: %', v_role;
    end if;
  end loop;
  if jsonb_array_length(p_value->'roles') = 0 then
    raise exception 'Minimal satu role harus dipilih.';
  end if;

  if p_key = 'admin_app' and (p_value->>'enabled')::boolean is false then
    p_value := jsonb_set(p_value, '{enabled}', 'true'::jsonb, true);
  end if;
  if p_key in ('admin_app','whistle_app') and not (p_value->'roles' ? 'owner') then
    p_value := jsonb_set(p_value, '{roles}', (p_value->'roles') || '["owner"]'::jsonb, true);
  end if;

  insert into public.app_flags(key, value, updated_at, updated_by)
  values (p_key, p_value, now(), auth.uid())
  on conflict (key) do update
    set value = excluded.value,
        updated_at = now(),
        updated_by = excluded.updated_by;

  return p_value;
end;
$$;

create or replace function public.capsule_admin_scope_ids()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.is_hub_owner() then array[]::text[]
    when exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    ) then coalesce((
      select array_agg(s.batch_id order by s.batch_id)
      from public.capsule_admin_scopes s
      where s.profile_id = auth.uid()
    ), array[]::text[])
    when exists (
      select 1 from public.capsule_admin_permissions cp
      where cp.profile_id = auth.uid() and cp.batch_id = ''
    ) then array[]::text[]
    else coalesce((
      select array_agg(distinct cp.batch_id order by cp.batch_id)
      from public.capsule_admin_permissions cp
      where cp.profile_id = auth.uid() and cp.batch_id <> ''
    ), array[]::text[])
  end;
$$;

create or replace function public.capsule_admin_has_scope(p_capsule_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_length(public.capsule_admin_scope_ids(), 1), 0) = 0
    or exists (
      select 1 from public.capsules c
      where c.id = p_capsule_id
        and c.batch_id = any(public.capsule_admin_scope_ids())
    );
$$;

create or replace function public.capsule_admin_permission_map(p_capsule_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'view_admin', public.capsule_has_permission('view_admin', p_capsule_id),
    'manage_capsules', public.capsule_has_permission('manage_capsules', p_capsule_id),
    'manage_openings', public.capsule_has_permission('manage_openings', p_capsule_id),
    'moderate_contributions', public.capsule_has_permission('moderate_contributions', p_capsule_id),
    'manage_participants', public.capsule_has_permission('manage_participants', p_capsule_id),
    'manage_batch_capsules', public.capsule_has_permission('manage_batch_capsules', p_capsule_id),
    'manage_settings', public.capsule_has_permission('manage_settings', p_capsule_id),
    'view_audit_logs', public.capsule_has_permission('view_audit_logs', p_capsule_id),
    'manage_permissions', public.capsule_has_permission('manage_permissions', p_capsule_id),
    'exceptional_access', public.capsule_has_permission('exceptional_access', p_capsule_id)
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. Admin overview / listing
-- ---------------------------------------------------------------------------

create or replace function public.capsule_admin_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner boolean := public.is_hub_owner();
  v_scopes text[] := public.capsule_admin_scope_ids();
  v_scoped boolean := (not v_is_owner and array_length(v_scopes, 1) is not null);
  v_counts jsonb;
  v_contributions integer := 0;
  v_images integer := 0;
  v_reports integer := 0;
  v_recent jsonb := '[]'::jsonb;
  v_upcoming jsonb := '[]'::jsonb;
  v_attention jsonb := '[]'::jsonb;
  v_row record;
  v_capsule public.capsules;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('view_admin', null) then
    raise exception 'Akses admin Time Capsule ditolak.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total', count(*),
    'draft', count(*) filter (where status = 'draft'),
    'accepting', count(*) filter (where status = 'accepting'),
    'sealed', count(*) filter (where status = 'sealed'),
    'ready', count(*) filter (where status = 'ready'),
    'opened', count(*) filter (where status = 'opened'),
    'archived', count(*) filter (where status = 'archived'),
    'cancelled', count(*) filter (where status = 'cancelled')
  )
  into v_counts
  from public.capsules
  where (not v_scoped or batch_id = any(v_scopes));

  select
    coalesce((select count(*) from public.capsule_contributions c
      join public.capsules cps on cps.id = c.capsule_id
      where c.status = 'submitted' and (not v_scoped or cps.batch_id = any(v_scopes))), 0),
    coalesce((select count(*) from public.capsule_images i
      join public.capsules cps on cps.id = i.capsule_id
      where (not v_scoped or cps.batch_id = any(v_scopes))), 0),
    coalesce((select count(*) from public.capsule_reports r
      join public.capsules cps on cps.id = r.capsule_id
      where r.status = 'open' and (not v_scoped or cps.batch_id = any(v_scopes))), 0)
  into v_contributions, v_images, v_reports;

  for v_row in
    select a.*, p.display_name as actor_display
    from public.capsule_audit_logs a
    left join public.profiles p on p.id = a.actor_id
    where (
      a.capsule_id is null
      and (v_is_owner or not v_scoped)
    ) or (
      a.capsule_id is not null
      and (not v_scoped or exists (
        select 1 from public.capsules c
        where c.id = a.capsule_id and c.batch_id = any(v_scopes)
      ))
    )
    order by a.created_at desc
    limit 10
  loop
    v_recent := v_recent || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'capsule_id', v_row.capsule_id,
      'action', v_row.action,
      'actor_name', coalesce(v_row.actor_display, v_row.actor_name, 'System'),
      'reason', v_row.reason,
      'created_at', v_row.created_at
    ));
  end loop;

  for v_row in
    select * from public.capsules
    where status in ('sealed','ready')
      and opening_type = 'scheduled'
      and scheduled_opening_at is not null
      and scheduled_opening_at >= now()
      and scheduled_opening_at <= now() + interval '60 days'
      and (not v_scoped or batch_id = any(v_scopes))
    order by scheduled_opening_at
    limit 12
  loop
    v_upcoming := v_upcoming || jsonb_build_array(public.capsule_summary(v_row.id));
  end loop;

  for v_row in
    select * from public.capsules
    where status not in ('opened','archived','cancelled')
      and (not v_scoped or batch_id = any(v_scopes))
      and (
        (status = 'accepting' and contribution_deadline is not null and contribution_deadline <= now() + interval '3 days')
        or (status = 'sealed' and opening_type = 'milestone' and milestone_confirmed_at is null)
        or (status = 'sealed' and opening_type = 'manual')
        or (status = 'accepting' and not contributions_enabled)
      )
    order by updated_at desc
    limit 12
  loop
    select * into v_capsule from public.capsules where id = v_row.id;
    v_attention := v_attention || jsonb_build_array(
      public.capsule_summary(v_row.id) || jsonb_build_object(
        'attention_reason', case
          when v_capsule.status = 'accepting' and v_capsule.contribution_deadline is not null
               and v_capsule.contribution_deadline <= now() + interval '3 days'
            then 'Batas kontribusi mendekat'
          when v_capsule.status = 'sealed' and v_capsule.opening_type = 'milestone'
               and v_capsule.milestone_confirmed_at is null
            then 'Milestone belum dikonfirmasi'
          when v_capsule.status = 'sealed' and v_capsule.opening_type = 'manual'
            then 'Menunggu pembukaan manual'
          else 'Kontribusi ditutup tetapi capsule belum disegel'
        end
      )
    );
  end loop;

  return jsonb_build_object(
    'counts', v_counts,
    'contributions', v_contributions,
    'images', v_images,
    'open_reports', v_reports,
    'recent_actions', v_recent,
    'upcoming_openings', v_upcoming,
    'attention', v_attention,
    'scopes', to_jsonb(v_scopes),
    'permissions', public.capsule_admin_permission_map(null),
    'is_owner', v_is_owner,
    'is_admin', public.is_hub_admin(),
    'server_now', now()
  );
end;
$$;

create or replace function public.capsule_admin_list(p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner boolean := public.is_hub_owner();
  v_scopes text[] := public.capsule_admin_scope_ids();
  v_scoped boolean := (not v_is_owner and array_length(v_scopes, 1) is not null);
  v_search text := lower(btrim(coalesce(p_filters->>'search', '')));
  v_status text := lower(btrim(coalesce(p_filters->>'status', '')));
  v_type text := lower(btrim(coalesce(p_filters->>'type', '')));
  v_batch text := btrim(coalesce(p_filters->>'batch_id', ''));
  v_creator text := lower(btrim(coalesce(p_filters->>'creator', '')));
  v_from timestamptz := nullif(p_filters->>'opening_from', '')::timestamptz;
  v_to timestamptz := nullif(p_filters->>'opening_to', '')::timestamptz;
  v_limit integer := greatest(1, least(200, coalesce((p_filters->>'limit')::integer, 50)));
  v_offset integer := greatest(0, coalesce((p_filters->>'offset')::integer, 0));
  v_rows jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_row public.capsules;
  v_creator_name text;
  v_event_title text;
  v_created integer := 0;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('view_admin', null) then
    raise exception 'Akses admin Time Capsule ditolak.' using errcode = '42501';
  end if;

  for v_row in
    select * from public.capsules
    where (not v_scoped or batch_id = any(v_scopes))
    order by created_at desc
  loop
    select coalesce(display_name, email, 'Anggota') into v_creator_name
    from public.profiles where id = v_row.creator_id;
    v_event_title := null;
    if v_row.event_id is not null then
      select title into v_event_title from public.agenda_events where id = v_row.event_id;
    end if;

    if v_search <> '' and not (
      lower(v_row.title) like '%' || v_search || '%'
      or lower(v_row.description) like '%' || v_search || '%'
      or lower(v_row.category) like '%' || v_search || '%'
      or lower(coalesce(v_creator_name, '')) like '%' || v_search || '%'
      or lower(coalesce(v_row.batch_label, '')) like '%' || v_search || '%'
      or lower(coalesce(v_row.batch_id, '')) like '%' || v_search || '%'
      or lower(coalesce(v_event_title, '')) like '%' || v_search || '%'
    ) then
      continue;
    end if;
    if v_status <> '' and v_row.status <> v_status then continue; end if;
    if v_type <> '' and v_row.type <> v_type then continue; end if;
    if v_batch <> '' and coalesce(v_row.batch_id, '') <> v_batch then continue; end if;
    if v_creator <> '' and lower(coalesce(v_creator_name, '')) not like '%' || v_creator || '%' then continue; end if;
    if v_from is not null and (v_row.scheduled_opening_at is null or v_row.scheduled_opening_at < v_from) then continue; end if;
    if v_to is not null and (v_row.scheduled_opening_at is null or v_row.scheduled_opening_at > v_to) then continue; end if;

    v_total := v_total + 1;
    if v_total <= v_offset then
      continue;
    end if;
    if v_created >= v_limit then
      continue;
    end if;
    v_created := v_created + 1;
    v_rows := v_rows || jsonb_build_array(
      public.capsule_summary(v_row.id) || jsonb_build_object(
        'creator_name', v_creator_name,
        'event_title', v_event_title,
        'scope_ok', public.capsule_has_permission('manage_capsules', v_row.id),
        'exception_active', public.capsule_exception_active(v_row.id, auth.uid())
      )
    );
  end loop;

  return jsonb_build_object(
    'items', v_rows,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'scopes', to_jsonb(v_scopes),
    'permissions', public.capsule_admin_permission_map(null),
    'is_owner', v_is_owner,
    'is_admin', public.is_hub_admin(),
    'server_now', now()
  );
end;
$$;

create or replace function public.capsule_admin_get(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_members jsonb := '[]'::jsonb;
  v_audit jsonb := '[]'::jsonb;
  v_reports jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('view_admin', null) then
    raise exception 'Akses admin Time Capsule ditolak.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if not public.capsule_admin_has_scope(p_id)
     and not public.is_hub_owner() then
    raise exception 'Capsule berada di luar scope admin kamu.' using errcode = '42501';
  end if;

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
  where m.capsule_id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'action', a.action,
    'actor_name', coalesce(a.actor_name, 'System'),
    'actor_role', a.actor_role,
    'reason', a.reason,
    'previous_state', a.previous_state,
    'new_state', a.new_state,
    'created_at', a.created_at
  ) order by a.created_at desc), '[]'::jsonb)
  into v_audit
  from (
    select * from public.capsule_audit_logs
    where capsule_id = p_id
    order by created_at desc
    limit 20
  ) a;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'status', r.status,
    'reason', r.reason,
    'created_at', r.created_at,
    'reporter_name', coalesce(p.display_name, p.email, 'Anggota')
  ) order by r.created_at desc), '[]'::jsonb)
  into v_reports
  from (
    select * from public.capsule_reports
    where capsule_id = p_id and status = 'open'
    order by created_at desc
  ) r
  join public.profiles p on p.id = r.reporter_id;

  return public.capsule_summary(p_id) || jsonb_build_object(
    'members', v_members,
    'recent_audit', v_audit,
    'open_reports', v_reports,
    'permissions', public.capsule_admin_permission_map(p_id),
    'scopes', to_jsonb(public.capsule_admin_scope_ids()),
    'server_now', now()
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Capsule metadata / status / opening management
-- ---------------------------------------------------------------------------

create or replace function public.capsule_admin_update(
  p_id uuid,
  p_payload jsonb,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_old jsonb;
  v_new jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_capsules', p_id) then
    raise exception 'Kamu tidak berwenang mengelola capsule ini.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_capsule.status in ('opened','archived','cancelled') then
    raise exception 'Capsule yang sudah dibuka/diarsipkan tidak dapat diubah metadatanya.';
  end if;

  v_old := to_jsonb(v_capsule);
  update public.capsules
     set title = coalesce(nullif(btrim(p_payload->>'title'), ''), title),
         description = coalesce(left(p_payload->>'description', 8000), description),
         category = coalesce(nullif(btrim(p_payload->>'category'), ''), category),
         cover_image_path = case when p_payload ? 'cover_image_path' then nullif(btrim(coalesce(p_payload->>'cover_image_path','')), '') else cover_image_path end,
         featured = coalesce((p_payload->>'featured')::boolean, featured),
         allow_anonymous = coalesce((p_payload->>'allow_anonymous')::boolean, allow_anonymous),
         share_after_opening = coalesce((p_payload->>'share_after_opening')::boolean, share_after_opening),
         visibility = coalesce(nullif(p_payload->>'visibility',''), visibility),
         max_images_per_contribution = greatest(1, least(30, coalesce((p_payload->>'max_images_per_contribution')::integer, max_images_per_contribution))),
         contributions_enabled = coalesce((p_payload->>'contributions_enabled')::boolean, contributions_enabled)
   where id = p_id;

  select to_jsonb(c) into v_new from public.capsules c where c.id = p_id;
  perform public.capsule_audit(
    p_id, 'admin_capsule_update', 'capsule', p_id::text, v_old, v_new,
    coalesce(nullif(btrim(p_reason), ''), 'Admin memperbarui metadata capsule')
  );
  return public.capsule_admin_get(p_id);
end;
$$;

create or replace function public.capsule_admin_set_status(
  p_id uuid,
  p_status text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_user uuid;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_capsules', p_id) then
    raise exception 'Kamu tidak berwenang mengelola capsule ini.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_status not in ('archived','cancelled','opened') then
    raise exception 'Status tidak valid untuk aksi ini.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan perubahan status wajib diisi (minimal 5 karakter).';
  end if;

  if v_status = 'archived' and v_capsule.status not in ('opened') then
    raise exception 'Hanya capsule yang sudah dibuka yang dapat diarsipkan.';
  end if;
  if v_status = 'opened' and v_capsule.status not in ('archived') then
    raise exception 'Hanya capsule terarsip yang dapat dipulihkan.';
  end if;
  if v_status = 'cancelled' and v_capsule.status not in ('draft','accepting','sealed') then
    raise exception 'Capsule ini tidak dapat dibatalkan pada status sekarang.';
  end if;

  update public.capsules
     set status = v_status,
         archived_at = case when v_status = 'archived' then now() else archived_at end,
         cancelled_at = case when v_status = 'cancelled' then now() else cancelled_at end,
         opened_at = case when v_status = 'opened' and opened_at is null then now() else opened_at end,
         opening_reason = case when v_status = 'cancelled' then v_reason else opening_reason end
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'admin_status_change', 'capsule', p_id::text,
    jsonb_build_object('status', v_capsule.status),
    jsonb_build_object('status', v_status), v_reason
  );

  if v_status = 'cancelled' then
    foreach v_user in array public.capsule_participant_ids(p_id) loop
      perform public.capsule_notify(
        v_user, p_id, 'capsule_cancelled',
        'Capsule dibatalkan',
        '"' || v_capsule.title || '" dibatalkan oleh admin.',
        'cancelled:' || p_id::text || ':' || v_user::text
      );
    end loop;
  end if;

  return public.capsule_admin_get(p_id);
end;
$$;

create or replace function public.capsule_admin_reschedule(
  p_id uuid,
  p_opening_type text,
  p_scheduled_opening_at timestamptz,
  p_milestone_name text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_type text := lower(btrim(coalesce(p_opening_type, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_milestone text := nullif(btrim(coalesce(p_milestone_name, '')), '');
  v_old jsonb;
  v_user uuid;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_openings', p_id) then
    raise exception 'Kamu tidak berwenang mengubah jadwal pembukaan.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_capsule.status in ('opened','archived','cancelled') then
    raise exception 'Capsule ini tidak dapat dijadwalkan ulang.';
  end if;
  if v_type not in ('scheduled','milestone','manual') then
    raise exception 'Kondisi pembukaan tidak valid.';
  end if;
  if v_type = 'scheduled' then
    if p_scheduled_opening_at is null or p_scheduled_opening_at <= now() then
      raise exception 'Jadwal pembukaan harus di masa depan. Gunakan buka manual untuk membuka sekarang.';
    end if;
  end if;
  if v_type = 'milestone' and v_milestone is null then
    raise exception 'Nama milestone wajib diisi.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan perubahan jadwal wajib diisi (minimal 5 karakter).';
  end if;

  v_old := jsonb_build_object(
    'opening_type', v_capsule.opening_type,
    'scheduled_opening_at', v_capsule.scheduled_opening_at,
    'milestone_name', v_capsule.milestone_name,
    'milestone_confirmed_at', v_capsule.milestone_confirmed_at,
    'status', v_capsule.status
  );

  update public.capsules
     set opening_type = v_type,
         scheduled_opening_at = case when v_type = 'scheduled' then p_scheduled_opening_at else null end,
         milestone_name = case when v_type = 'milestone' then v_milestone else null end,
         milestone_confirmed_at = case when v_type = 'milestone' and v_capsule.opening_type = 'milestone' then milestone_confirmed_at else null end,
         milestone_confirmed_by = case when v_type = 'milestone' and v_capsule.opening_type = 'milestone' then milestone_confirmed_by else null end,
         status = case when v_capsule.status = 'ready' and v_type <> 'manual' then 'sealed' else status end
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'admin_opening_reschedule', 'capsule', p_id::text, v_old,
    jsonb_build_object(
      'opening_type', v_type,
      'scheduled_opening_at', p_scheduled_opening_at,
      'milestone_name', v_milestone,
      'status', case when v_capsule.status = 'ready' and v_type <> 'manual' then 'sealed' else v_capsule.status end
    ), v_reason
  );
  if p_scheduled_opening_at is not null then
    foreach v_user in array public.capsule_participant_ids(p_id) loop
      perform public.capsule_notify(
        v_user, p_id, 'opening_scheduled',
        'Jadwal pembukaan diperbarui',
        '"' || v_capsule.title || '" dijadwalkan ulang ke ' ||
          to_char(p_scheduled_opening_at at time zone 'Asia/Jakarta', 'DD Mon YYYY HH24:MI') || ' WIB.',
        'opening-scheduled:' || p_id::text || ':' || v_user::text || ':' || p_scheduled_opening_at::text
      );
    end loop;
  end if;
  return public.capsule_admin_get(p_id);
end;
$$;

create or replace function public.capsule_admin_confirm_milestone(p_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_user uuid;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_openings', p_id) then
    raise exception 'Kamu tidak berwenang mengonfirmasi milestone.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_capsule.opening_type <> 'milestone' then
    raise exception 'Capsule ini bukan capsule berbasis milestone.';
  end if;
  if v_capsule.status not in ('sealed','ready') then
    raise exception 'Milestone hanya dapat dikonfirmasi setelah capsule disegel.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan konfirmasi wajib diisi (minimal 5 karakter).';
  end if;

  update public.capsules
     set milestone_confirmed_at = now(),
         milestone_confirmed_by = auth.uid(),
         status = 'ready'
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'admin_milestone_confirm', 'capsule', p_id::text,
    jsonb_build_object('milestone_confirmed_at', v_capsule.milestone_confirmed_at, 'status', v_capsule.status),
    jsonb_build_object('milestone_confirmed_at', now(), 'status', 'ready'), v_reason
  );

  foreach v_user in array public.capsule_participant_ids(p_id) loop
    perform public.capsule_notify(
      v_user, p_id, 'capsule_ready',
      'Capsule siap dibuka',
      'Milestone "' || coalesce(v_capsule.milestone_name, '') || '" telah dikonfirmasi.',
      'ready:' || p_id::text || ':' || v_user::text
    );
  end loop;

  return public.capsule_admin_get(p_id);
end;
$$;

create or replace function public.capsule_admin_open(
  p_id uuid,
  p_reason text,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_user uuid;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_openings', p_id) then
    raise exception 'Kamu tidak berwenang membuka capsule ini.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_capsule.status not in ('sealed','ready') or v_capsule.opened_at is not null then
    raise exception 'Capsule tidak dalam kondisi dapat dibuka.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan pembukaan wajib diisi (minimal 5 karakter).';
  end if;

  if v_capsule.opening_type = 'milestone' and v_capsule.milestone_confirmed_at is null then
    raise exception 'Milestone belum dikonfirmasi. Konfirmasi milestone terlebih dahulu.';
  end if;
  if v_capsule.opening_type = 'scheduled'
     and (v_capsule.scheduled_opening_at is null or v_capsule.scheduled_opening_at > now())
     and not p_force then
    raise exception 'Jadwal pembukaan belum tiba. Gunakan override eksplisit untuk membuka lebih awal.';
  end if;

  update public.capsules
     set status = 'opened',
         opened_at = now(),
         opened_by = auth.uid(),
         opening_reason = v_reason
   where id = p_id;

  perform public.capsule_audit(
    p_id, 'admin_manual_open', 'capsule', p_id::text,
    jsonb_build_object('status', v_capsule.status, 'opened_at', v_capsule.opened_at, 'scheduled_opening_at', v_capsule.scheduled_opening_at),
    jsonb_build_object('status', 'opened', 'opened_at', now()), v_reason,
    jsonb_build_object('forced', p_force)
  );

  foreach v_user in array public.capsule_participant_ids(p_id) loop
    perform public.capsule_notify(
      v_user, p_id, 'capsule_opened',
      'Capsule telah dibuka',
      '"' || v_capsule.title || '" dibuka oleh admin.',
      'opened:' || p_id::text || ':' || v_user::text
    );
  end loop;

  return public.capsule_admin_get(p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Contribution tracking + reminders
-- ---------------------------------------------------------------------------

create or replace function public.capsule_admin_participation(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_rows jsonb := '[]'::jsonb;
  v_row record;
  v_eligible integer := 0;
  v_linked integer := 0;
  v_contributed integer := 0;
  v_draft integer := 0;
  v_withdrawn integer := 0;
  v_not_started integer := 0;
  v_images integer := 0;
  v_memories integer := 0;
  v_settings jsonb := public.capsule_settings();
  v_cooldown integer := greatest(1, least(720, coalesce((v_settings->>'reminder_cooldown_hours')::integer, 24)));
  v_status text;
  v_reminder_at timestamptz;
  v_can_remind boolean;
begin
  perform public.assert_hub_member();
  if not (public.capsule_has_permission('manage_participants', p_id)
          or public.capsule_has_permission('manage_capsules', p_id)) then
    raise exception 'Kamu tidak berwenang melihat partisipasi capsule ini.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_capsule.type = 'personal' then
    raise exception 'Personal capsule tidak memiliki pelacakan partisipasi grup.';
  end if;
  if not public.capsule_admin_has_scope(p_id) and not public.is_hub_owner() then
    raise exception 'Capsule berada di luar scope admin kamu.' using errcode = '42501';
  end if;

  select
    count(*)::int,
    count(e.profile_id)::int
  into v_eligible, v_linked
  from public.capsule_eligible_members e
  where e.capsule_id = p_id;

  for v_row in
    select e.*, c.status as contribution_status, c.submitted_at, c.id as contribution_id,
           (select count(*) from public.capsule_images i where i.contribution_id = c.id)::int as image_count,
           (select max(r.sent_at) from public.capsule_reminders r
             where r.capsule_id = p_id and r.member_id = e.profile_id) as last_reminder_at
    from public.capsule_eligible_members e
    left join public.capsule_contributions c
      on c.capsule_id = e.capsule_id and c.contributor_id = e.profile_id
    where e.capsule_id = p_id
    order by e.display_name
  loop
    v_status := case
      when v_row.contribution_status = 'submitted' then 'submitted'
      when v_row.contribution_status = 'draft' then 'draft'
      when v_row.contribution_status in ('withdrawn','hidden','removed') then 'withdrawn'
      else 'not_started'
    end;
    if v_status = 'submitted' then v_contributed := v_contributed + 1; end if;
    if v_status = 'draft' then v_draft := v_draft + 1; end if;
    if v_status = 'withdrawn' then v_withdrawn := v_withdrawn + 1; end if;
    if v_status = 'not_started' then v_not_started := v_not_started + 1; end if;
    v_images := v_images + coalesce(v_row.image_count, 0);
    v_reminder_at := v_row.last_reminder_at;
    v_can_remind := v_row.profile_id is not null
      and v_status <> 'submitted'
      and (v_reminder_at is null or v_reminder_at <= now() - (v_cooldown || ' hours')::interval);

    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'eligible_id', v_row.id,
      'profile_id', v_row.profile_id,
      'member_ref', v_row.member_ref,
      'display_name', v_row.display_name,
      'roadster_number', v_row.roadster_number,
      'division_name', v_row.division_name,
      'photo_path', v_row.photo_path,
      'source', v_row.source,
      'account_status', case when v_row.profile_id is null then 'unlinked' else 'linked' end,
      'status', v_status,
      'raw_status', v_row.contribution_status,
      'submitted_at', case when v_status = 'submitted' then v_row.submitted_at else null end,
      'image_count', coalesce(v_row.image_count, 0),
      'contribution_id', v_row.contribution_id,
      'last_reminder_at', v_reminder_at,
      'can_remind', v_can_remind
    ));
  end loop;

  select count(*)::int into v_memories
  from public.capsule_contributions
  where capsule_id = p_id and status = 'submitted';

  return jsonb_build_object(
    'capsule', jsonb_build_object(
      'id', v_capsule.id,
      'title', v_capsule.title,
      'type', v_capsule.type,
      'status', v_capsule.status,
      'batch_id', v_capsule.batch_id,
      'batch_label', v_capsule.batch_label
    ),
    'totals', jsonb_build_object(
      'eligible', v_eligible,
      'linked', v_linked,
      'contributed', v_contributed,
      'not_contributed', greatest(0, v_eligible - v_contributed),
      'not_started', v_not_started,
      'draft', v_draft,
      'withdrawn', v_withdrawn,
      'percent', case when v_eligible = 0 then 0 else round((v_contributed::numeric / v_eligible::numeric) * 100, 1) end,
      'submitted_memories', v_memories,
      'images', v_images,
      'reminder_cooldown_hours', v_cooldown
    ),
    'members', v_rows,
    'server_now', now()
  );
end;
$$;

create or replace function public.capsule_admin_send_reminders(
  p_id uuid,
  p_member_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_settings jsonb := public.capsule_settings();
  v_cooldown integer := greatest(1, least(720, coalesce((v_settings->>'reminder_cooldown_hours')::integer, 24)));
  v_row record;
  v_sent integer := 0;
  v_skipped integer := 0;
  v_no_account integer := 0;
  v_submitted integer := 0;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_participants', p_id) then
    raise exception 'Kamu tidak berwenang mengirim pengingat.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_id;
  if v_capsule.id is null then
    raise exception 'Capsule tidak ditemukan.';
  end if;
  if v_capsule.status <> 'accepting' then
    raise exception 'Pengingat hanya dapat dikirim saat kontribusi masih dibuka.';
  end if;

  for v_row in
    select e.id, e.profile_id, e.display_name, c.status as contribution_status,
           (select max(r.sent_at) from public.capsule_reminders r
             where r.capsule_id = p_id and r.member_id = e.profile_id) as last_reminder_at
    from public.capsule_eligible_members e
    left join public.capsule_contributions c
      on c.capsule_id = e.capsule_id and c.contributor_id = e.profile_id
    where e.capsule_id = p_id
      and (p_member_ids is null or e.profile_id = any(p_member_ids))
    order by e.display_name
  loop
    if v_row.profile_id is null then
      v_no_account := v_no_account + 1;
      continue;
    end if;
    if v_row.contribution_status = 'submitted' then
      v_submitted := v_submitted + 1;
      continue;
    end if;
    if v_row.last_reminder_at is not null
       and v_row.last_reminder_at > now() - (v_cooldown || ' hours')::interval then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into public.capsule_reminders (
      capsule_id, member_id, sent_by, channel, note
    ) values (
      p_id, v_row.profile_id, auth.uid(), 'in_app', 'Pengingat kontribusi Time Capsule'
    );

    perform public.capsule_notify(
      v_row.profile_id, p_id, 'contribution_reminder',
      'Pengingat kontribusi',
      'Luangkan waktu untuk menulis kenangan di "' || v_capsule.title || '".',
      'reminder:' || p_id::text || ':' || v_row.profile_id::text || ':' || to_char(now(), 'YYYYMMDDHH24')
    );
    v_sent := v_sent + 1;
  end loop;

  perform public.capsule_audit(
    p_id, 'admin_send_reminders', 'capsule', p_id::text, null,
    jsonb_build_object('sent', v_sent, 'skipped', v_skipped, 'no_account', v_no_account, 'submitted', v_submitted),
    'Admin mengirim pengingat kontribusi',
    jsonb_build_object('cooldown_hours', v_cooldown)
  );

  return jsonb_build_object(
    'sent', v_sent,
    'skipped_cooldown', v_skipped,
    'skipped_no_account', v_no_account,
    'skipped_submitted', v_submitted
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Moderation
-- ---------------------------------------------------------------------------

create or replace function public.capsule_admin_reports()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner boolean := public.is_hub_owner();
  v_scopes text[] := public.capsule_admin_scope_ids();
  v_scoped boolean := (not v_is_owner and array_length(v_scopes, 1) is not null);
  v_rows jsonb := '[]'::jsonb;
  v_row record;
  v_images jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('moderate_contributions', null)
     and not exists (
       select 1 from public.capsule_admin_permissions cp
       where cp.profile_id = auth.uid() and cp.permission = 'moderate_contributions'
     ) then
    raise exception 'Akses moderasi ditolak.' using errcode = '42501';
  end if;

  for v_row in
    select r.*, c.type, c.title as capsule_title, c.creator_id,
           ct.content, ct.display_anonymously, ct.status as contribution_status,
           p.display_name as reporter_name
    from public.capsule_reports r
    join public.capsules c on c.id = r.capsule_id
    join public.capsule_contributions ct on ct.id = r.contribution_id
    join public.profiles p on p.id = r.reporter_id
    where r.status = 'open'
      and (not v_scoped or c.batch_id = any(v_scopes))
    order by r.created_at desc
  loop
    v_images := '[]'::jsonb;
    if (v_row.type <> 'personal'
        or public.capsule_exception_active(v_row.capsule_id, auth.uid())) then
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id,
        'storage_path', i.storage_path,
        'thumb_path', i.thumb_path,
        'caption', i.caption
      ) order by i.display_order), '[]'::jsonb)
      into v_images
      from public.capsule_images i
      where i.contribution_id = v_row.contribution_id;
    end if;

    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'capsule_id', v_row.capsule_id,
      'capsule_title', v_row.capsule_title,
      'capsule_type', v_row.type,
      'contribution_id', v_row.contribution_id,
      'contribution_status', v_row.contribution_status,
      'contribution_content',
        case when v_row.type = 'personal'
               and not public.capsule_exception_active(v_row.capsule_id, auth.uid())
             then null else v_row.content end,
      'display_anonymously', v_row.display_anonymously,
      'private_locked', (v_row.type = 'personal'
        and not public.capsule_exception_active(v_row.capsule_id, auth.uid())),
      'images', v_images,
      'reporter_name', v_row.reporter_name,
      'reason', v_row.reason,
      'status', v_row.status,
      'created_at', v_row.created_at
    ));
  end loop;

  return jsonb_build_object('items', v_rows, 'server_now', now());
end;
$$;

create or replace function public.capsule_admin_moderated()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner boolean := public.is_hub_owner();
  v_scopes text[] := public.capsule_admin_scope_ids();
  v_scoped boolean := (not v_is_owner and array_length(v_scopes, 1) is not null);
  v_rows jsonb := '[]'::jsonb;
  v_row record;
  v_images jsonb;
  v_unlocked boolean;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('moderate_contributions', null)
     and not exists (
       select 1 from public.capsule_admin_permissions cp
       where cp.profile_id = auth.uid() and cp.permission = 'moderate_contributions'
     ) then
    raise exception 'Akses moderasi ditolak.' using errcode = '42501';
  end if;
  for v_row in
    select ct.id, ct.capsule_id, ct.content, ct.status as contribution_status,
           ct.moderated_at, ct.moderated_previous_status,
           cps.title as capsule_title, cps.type as capsule_type,
           p.display_name as contributor_name
    from public.capsule_contributions ct
    join public.capsules cps on cps.id = ct.capsule_id
    join public.profiles p on p.id = ct.contributor_id
    where ct.status in ('hidden','removed')
      and (not v_scoped or cps.batch_id = any(v_scopes))
    order by ct.moderated_at desc nulls last
    limit 80
  loop
    v_unlocked := v_row.capsule_type <> 'personal'
      or public.capsule_exception_active(v_row.capsule_id, auth.uid());
    v_images := '[]'::jsonb;
    if v_unlocked then
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'storage_path', i.storage_path,
        'thumb_path', i.thumb_path, 'caption', i.caption
      ) order by i.display_order), '[]'::jsonb)
      into v_images
      from public.capsule_images i
      where i.contribution_id = v_row.id;
    end if;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'capsule_id', v_row.capsule_id,
      'capsule_title', v_row.capsule_title,
      'capsule_type', v_row.capsule_type,
      'contribution_status', v_row.contribution_status,
      'moderated_previous_status', v_row.moderated_previous_status,
      'moderated_at', v_row.moderated_at,
      'contributor_name', v_row.contributor_name,
      'contribution_content', case when v_unlocked then v_row.content else null end,
      'private_locked', not v_unlocked,
      'images', v_images
    ));
  end loop;
  return jsonb_build_object('items', v_rows, 'server_now', now());
end;
$$;

create or replace function public.capsule_admin_moderate(
  p_contribution_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contribution public.capsule_contributions;
  v_capsule public.capsules;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_previous text;
  v_next text;
  v_user uuid;
begin
  perform public.assert_hub_member();
  select * into v_contribution from public.capsule_contributions where id = p_contribution_id;
  if v_contribution.id is null then
    raise exception 'Kontribusi tidak ditemukan.';
  end if;
  select * into v_capsule from public.capsules where id = v_contribution.capsule_id;
  if not public.capsule_has_permission('moderate_contributions', v_capsule.id) then
    raise exception 'Kamu tidak berwenang memoderasi kontribusi ini.' using errcode = '42501';
  end if;
  if v_capsule.type = 'personal'
     and not public.capsule_exception_active(v_capsule.id, auth.uid()) then
    raise exception 'Personal capsule memerlukan exceptional access yang disetujui untuk moderasi.' using errcode = '42501';
  end if;
  if v_action not in ('hide','restore','remove') then
    raise exception 'Aksi moderasi tidak valid.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan moderasi wajib diisi (minimal 5 karakter).';
  end if;

  v_previous := v_contribution.status;
  v_next := case
    when v_action = 'hide' then 'hidden'
    when v_action = 'remove' then 'removed'
    when v_contribution.moderated_previous_status in ('draft','submitted','withdrawn')
      then v_contribution.moderated_previous_status
    else 'submitted'
  end;

  update public.capsule_contributions
     set status = v_next,
         moderated_previous_status = case when v_action = 'restore' then null else v_previous end,
         moderated_at = case when v_action = 'restore' then null else now() end,
         moderated_by = case when v_action = 'restore' then null else auth.uid() end
   where id = p_contribution_id;

  update public.capsule_reports
     set status = case when v_action = 'restore' then 'reviewed' else 'actioned' end,
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         resolution = v_reason
   where contribution_id = p_contribution_id and status = 'open';

  perform public.capsule_audit(
    v_capsule.id, 'admin_moderate_contribution', 'contribution', p_contribution_id::text,
    jsonb_build_object('status', v_previous),
    jsonb_build_object('status', v_next), v_reason,
    jsonb_build_object('action', v_action)
  );

  perform public.capsule_notify(
    v_contribution.contributor_id, v_capsule.id, 'moderation',
    'Kontribusi ditinjau',
    'Kontribusi kamu di "' || v_capsule.title || '" telah ditinjau moderator.',
    'moderation:' || p_contribution_id::text || ':' || v_action || ':' || to_char(now(), 'YYYYMMDDHH24MISS')
  );

  return jsonb_build_object('ok', true, 'status', v_next);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Settings, permissions, audit, exceptional access
-- ---------------------------------------------------------------------------

create or replace function public.capsule_admin_settings_get()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_settings', null) then
    raise exception 'Akses pengaturan ditolak.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'settings', (
      select settings from public.time_capsule_settings where id = 'main'
    ),
    'app_flag', public.capsule_feature_flag(),
    'updated_at', (select updated_at from public.time_capsule_settings where id = 'main')
  );
end;
$$;

create or replace function public.capsule_admin_settings_update(
  p_settings jsonb,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
  v_flag jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_keys text[] := array[
    'creation_enabled','contributions_enabled','max_image_bytes',
    'max_images_per_contribution','allowed_image_types',
    'default_contribution_deadline_days','default_opening_policy',
    'notification_deadline_days','reminder_cooldown_hours','retention_days',
    'auto_archive_after_days','notifications_enabled'
  ];
  v_key text;
  v_merged jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_settings', null) then
    raise exception 'Akses pengaturan ditolak.' using errcode = '42501';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'Pengaturan tidak valid.';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Alasan perubahan pengaturan wajib diisi (minimal 5 karakter).';
  end if;

  select settings into v_old from public.time_capsule_settings where id = 'main';
  v_merged := coalesce(v_old, '{}'::jsonb);

  foreach v_key in array v_keys loop
    if p_settings ? v_key then
      v_merged := jsonb_set(v_merged, array[v_key], p_settings->v_key, true);
    end if;
  end loop;

  if jsonb_typeof(v_merged->'creation_enabled') <> 'boolean'
     or jsonb_typeof(v_merged->'contributions_enabled') <> 'boolean'
     or jsonb_typeof(v_merged->'notifications_enabled') <> 'boolean' then
    raise exception 'Pengaturan enabled harus boolean.';
  end if;
  if jsonb_typeof(v_merged->'max_image_bytes') <> 'number'
     or (v_merged->>'max_image_bytes')::bigint < 1024
     or (v_merged->>'max_image_bytes')::bigint > 10485760 then
    raise exception 'Batas ukuran foto harus antara 1 KB dan 10 MB.';
  end if;
  if (v_merged->>'max_images_per_contribution')::integer < 1
     or (v_merged->>'max_images_per_contribution')::integer > 30 then
    raise exception 'Jumlah foto per kontribusi harus 1-30.';
  end if;
  if (v_merged->>'default_contribution_deadline_days')::integer < 1
     or (v_merged->>'default_contribution_deadline_days')::integer > 365 then
    raise exception 'Batas kontribusi default harus 1-365 hari.';
  end if;
  if (v_merged->>'notification_deadline_days')::integer < 1
     or (v_merged->>'notification_deadline_days')::integer > 30 then
    raise exception 'Notifikasi batas kontribusi harus 1-30 hari.';
  end if;
  if (v_merged->>'reminder_cooldown_hours')::integer < 1
     or (v_merged->>'reminder_cooldown_hours')::integer > 720 then
    raise exception 'Cooldown pengingat harus 1-720 jam.';
  end if;
  if (v_merged->>'retention_days')::integer < 0
     or (v_merged->>'retention_days')::integer > 3650
     or (v_merged->>'auto_archive_after_days')::integer < 0
     or (v_merged->>'auto_archive_after_days')::integer > 3650 then
    raise exception 'Kebijakan retensi/arsip harus 0-3650 hari.';
  end if;
  if v_merged->>'default_opening_policy' not in ('scheduled','milestone','manual') then
    raise exception 'Kebijakan pembukaan default tidak valid.';
  end if;
  if jsonb_typeof(v_merged->'allowed_image_types') <> 'array' then
    raise exception 'Format foto yang diizinkan harus berupa array.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements_text(v_merged->'allowed_image_types') t(value)
    where t.value not in ('image/jpeg','image/png','image/webp')
  ) then
    raise exception 'Format foto hanya boleh image/jpeg, image/png, atau image/webp.';
  end if;
  if jsonb_array_length(v_merged->'allowed_image_types') = 0 then
    raise exception 'Minimal satu format foto harus diizinkan.';
  end if;

  update public.time_capsule_settings
     set settings = v_merged, updated_by = auth.uid()
   where id = 'main';

  if p_settings ? 'feature_enabled' then
    if jsonb_typeof(p_settings->'feature_enabled') <> 'boolean' then
      raise exception 'feature_enabled harus boolean.';
    end if;
    v_flag := public.capsule_feature_flag();
    v_flag := jsonb_set(v_flag, '{enabled}', p_settings->'feature_enabled', true);
    insert into public.app_flags(key, value, updated_at, updated_by)
    values ('time_capsule', v_flag, now(), auth.uid())
    on conflict (key) do update
      set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
  end if;

  perform public.capsule_audit(
    null, 'admin_settings_update', 'settings', 'time_capsule', v_old, v_merged,
    v_reason,
    case when p_settings ? 'feature_enabled'
      then jsonb_build_object('feature_enabled', p_settings->'feature_enabled')
      else '{}'::jsonb end
  );

  return public.capsule_admin_settings_get();
end;
$$;

create or replace function public.capsule_admin_audit_logs(
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner boolean := public.is_hub_owner();
  v_scopes text[] := public.capsule_admin_scope_ids();
  v_scoped boolean := (not v_is_owner and array_length(v_scopes, 1) is not null);
  v_limit integer := greatest(1, least(200, coalesce(p_limit, 50)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
  v_row record;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('view_audit_logs', null) then
    raise exception 'Akses audit log ditolak.' using errcode = '42501';
  end if;

  select count(*)::int into v_total
  from public.capsule_audit_logs a
  where (
    a.capsule_id is null and (v_is_owner or not v_scoped)
  ) or (
    a.capsule_id is not null and (
      not v_scoped
      or exists (
        select 1 from public.capsules c
        where c.id = a.capsule_id and c.batch_id = any(v_scopes)
      )
    )
  );

  for v_row in
    select a.*, p.display_name as actor_display, c.title as capsule_title
    from public.capsule_audit_logs a
    left join public.profiles p on p.id = a.actor_id
    left join public.capsules c on c.id = a.capsule_id
    where (
      a.capsule_id is null and (v_is_owner or not v_scoped)
    ) or (
      a.capsule_id is not null and (
        not v_scoped
        or exists (
          select 1 from public.capsules c2
          where c2.id = a.capsule_id and c2.batch_id = any(v_scopes)
        )
      )
    )
    order by a.created_at desc
    limit v_limit offset v_offset
  loop
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'id', v_row.id,
      'capsule_id', v_row.capsule_id,
      'capsule_title', v_row.capsule_title,
      'actor_name', coalesce(v_row.actor_display, v_row.actor_name, 'System'),
      'actor_role', v_row.actor_role,
      'action', v_row.action,
      'target_type', v_row.target_type,
      'target_id', v_row.target_id,
      'previous_state', v_row.previous_state,
      'new_state', v_row.new_state,
      'reason', v_row.reason,
      'metadata', v_row.metadata,
      'created_at', v_row.created_at
    ));
  end loop;

  return jsonb_build_object(
    'items', v_rows, 'total', v_total, 'limit', v_limit, 'offset', v_offset
  );
end;
$$;

create or replace function public.capsule_admin_permissions_list()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all boolean := public.capsule_has_permission('manage_permissions', null);
  v_grants jsonb := '[]'::jsonb;
  v_scopes jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('view_admin', null) then
    raise exception 'Akses admin Time Capsule ditolak.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', cp.id,
    'profile_id', cp.profile_id,
    'display_name', coalesce(p.display_name, p.email, 'Anggota'),
    'role', p.role,
    'permission', cp.permission,
    'batch_id', cp.batch_id,
    'created_at', cp.created_at
  ) order by p.display_name, cp.permission), '[]'::jsonb)
  into v_grants
  from public.capsule_admin_permissions cp
  join public.profiles p on p.id = cp.profile_id
  where v_all or cp.profile_id = auth.uid();

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'profile_id', s.profile_id,
    'display_name', coalesce(p.display_name, p.email, 'Anggota'),
    'batch_id', s.batch_id,
    'created_at', s.created_at
  ) order by p.display_name, s.batch_id), '[]'::jsonb)
  into v_scopes
  from public.capsule_admin_scopes s
  join public.profiles p on p.id = s.profile_id
  where v_all or s.profile_id = auth.uid();

  return jsonb_build_object(
    'grants', v_grants,
    'scopes', v_scopes,
    'can_manage_permissions', v_all,
    'available_permissions', jsonb_build_array(
      'view_admin','manage_capsules','manage_openings','moderate_contributions',
      'manage_participants','manage_batch_capsules','manage_settings',
      'view_audit_logs','manage_permissions','exceptional_access'
    )
  );
end;
$$;

create or replace function public.capsule_admin_set_permission(
  p_profile_id uuid,
  p_permission text,
  p_batch_id text default '',
  p_granted boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch text := coalesce(btrim(p_batch_id), '');
  v_profile public.profiles;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_permissions', null) then
    raise exception 'Hanya owner yang dapat mengatur permission Time Capsule.' using errcode = '42501';
  end if;
  if p_permission not in (
    'view_admin','manage_capsules','manage_openings','moderate_contributions',
    'manage_participants','manage_batch_capsules','manage_settings',
    'view_audit_logs','manage_permissions','exceptional_access'
  ) then
    raise exception 'Permission tidak valid.';
  end if;
  select * into v_profile from public.profiles
  where id = p_profile_id and status = 'approved' and active;
  if v_profile.id is null then
    raise exception 'Anggota tidak ditemukan atau belum disetujui.';
  end if;

  if p_granted then
    insert into public.capsule_admin_permissions (
      profile_id, permission, batch_id, granted_by
    ) values (
      p_profile_id, p_permission, v_batch, auth.uid()
    )
    on conflict (profile_id, permission, batch_id) do nothing;
  else
    delete from public.capsule_admin_permissions
    where profile_id = p_profile_id
      and permission = p_permission
      and batch_id = v_batch;
  end if;

  perform public.capsule_audit(
    null, 'admin_permission_change', 'member', p_profile_id::text,
    null,
    jsonb_build_object('permission', p_permission, 'batch_id', v_batch, 'granted', p_granted),
    'Owner mengubah permission Time Capsule',
    jsonb_build_object('target_name', coalesce(v_profile.display_name, v_profile.email))
  );
  return public.capsule_admin_permissions_list();
end;
$$;

create or replace function public.capsule_admin_set_scope(
  p_profile_id uuid,
  p_batch_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_batch text;
  v_before jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_permissions', null) then
    raise exception 'Hanya owner yang dapat mengatur batch scope.' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles
  where id = p_profile_id and status = 'approved' and active;
  if v_profile.id is null then
    raise exception 'Anggota tidak ditemukan atau belum disetujui.';
  end if;
  if p_batch_ids is not null and array_length(p_batch_ids, 1) > 20 then
    raise exception 'Maksimal 20 batch scope.';
  end if;
  select coalesce(jsonb_agg(batch_id), '[]'::jsonb) into v_before
  from public.capsule_admin_scopes where profile_id = p_profile_id;

  delete from public.capsule_admin_scopes where profile_id = p_profile_id;
  if p_batch_ids is not null then
    foreach v_batch in array p_batch_ids loop
      if btrim(v_batch) <> '' then
        insert into public.capsule_admin_scopes (profile_id, batch_id, created_by)
        values (p_profile_id, btrim(v_batch), auth.uid())
        on conflict (profile_id, batch_id) do nothing;
      end if;
    end loop;
  end if;

  perform public.capsule_audit(
    null, 'admin_scope_change', 'member', p_profile_id::text,
    jsonb_build_object('batch_ids', v_before),
    jsonb_build_object('batch_ids', to_jsonb(p_batch_ids)),
    'Owner mengubah batch scope administrator',
    jsonb_build_object('target_name', coalesce(v_profile.display_name, v_profile.email))
  );
  return public.capsule_admin_permissions_list();
end;
$$;

create or replace function public.capsule_admin_access_requests()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all boolean := public.is_hub_owner();
  v_rows jsonb := '[]'::jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('view_admin', null) then
    raise exception 'Akses admin Time Capsule ditolak.' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'capsule_id', r.capsule_id,
    'capsule_title', c.title,
    'capsule_type', c.type,
    'requested_by', r.requested_by,
    'requester_name', coalesce(p.display_name, p.email, 'Anggota'),
    'reason', r.reason,
    'status', r.status,
    'decided_by', r.decided_by,
    'decided_at', r.decided_at,
    'expires_at', r.expires_at,
    'decision_note', r.decision_note,
    'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb)
  into v_rows
  from public.capsule_access_requests r
  join public.capsules c on c.id = r.capsule_id
  join public.profiles p on p.id = r.requested_by
  where v_all or r.requested_by = auth.uid();
  return jsonb_build_object('items', v_rows, 'can_decide', v_all);
end;
$$;

create or replace function public.capsule_admin_decide_access(
  p_id uuid,
  p_approve boolean,
  p_hours integer default 24,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.capsule_access_requests;
  v_hours integer := greatest(1, least(168, coalesce(p_hours, 24)));
begin
  perform public.assert_hub_member();
  if not public.is_hub_owner() then
    raise exception 'Hanya owner yang dapat menyetujui exceptional access.' using errcode = '42501';
  end if;
  select * into v_request from public.capsule_access_requests where id = p_id;
  if v_request.id is null then
    raise exception 'Permintaan tidak ditemukan.';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'Permintaan ini sudah diputuskan.';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'Catatan keputusan wajib diisi (minimal 5 karakter).';
  end if;

  update public.capsule_access_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(),
         decided_at = now(),
         expires_at = case when p_approve then now() + (v_hours || ' hours')::interval else null end,
         decision_note = left(coalesce(p_note, ''), 1200)
   where id = p_id;

  perform public.capsule_audit(
    v_request.capsule_id,
    case when p_approve then 'exception_approved' else 'exception_rejected' end,
    'access_request', p_id::text,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'expires_at', case when p_approve then now() + (v_hours || ' hours')::interval else null end),
    left(coalesce(p_note, ''), 1200)
  );

  perform public.capsule_notify(
    v_request.requested_by, v_request.capsule_id,
    case when p_approve then 'exception_approved' else 'exception_rejected' end,
    case when p_approve then 'Akses khusus disetujui' else 'Akses khusus ditolak' end,
    case when p_approve
      then 'Akses terbatas ke capsule pribadi diberikan selama ' || v_hours || ' jam.'
      else 'Permintaan akses khusus ke capsule pribadi ditolak.' end,
    'exception:' || p_id::text || ':' || case when p_approve then 'approved' else 'rejected' end
  );

  return public.capsule_admin_access_requests();
end;
$$;

create or replace function public.capsule_admin_autolink_roster(p_capsule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_eligible record;
  v_member_id uuid;
  v_matches integer;
  v_linked integer := 0;
  v_skipped integer := 0;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_participants', p_capsule_id) then
    raise exception 'Kamu tidak berwenang menautkan anggota.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null or v_capsule.type <> 'batch' then
    raise exception 'Penautan otomatis hanya tersedia untuk batch capsule.';
  end if;

  for v_eligible in
    select * from public.capsule_eligible_members
    where capsule_id = p_capsule_id and profile_id is null
  loop
    select count(*)::int into v_matches
    from public.profiles p
    where p.status = 'approved' and p.active
      and (p.cohort_id is null or p.cohort_id = v_capsule.batch_id)
      and lower(regexp_replace(coalesce(p.display_name, ''), '\s+', ' ', 'g')) =
          lower(regexp_replace(v_eligible.display_name, '\s+', ' ', 'g'))
      and not exists (
        select 1 from public.capsule_eligible_members x
        where x.capsule_id = p_capsule_id and x.profile_id = p.id
      );

    if v_matches = 1 then
      select p.id into v_member_id
      from public.profiles p
      where p.status = 'approved' and p.active
        and (p.cohort_id is null or p.cohort_id = v_capsule.batch_id)
        and lower(regexp_replace(coalesce(p.display_name, ''), '\s+', ' ', 'g')) =
            lower(regexp_replace(v_eligible.display_name, '\s+', ' ', 'g'))
        and not exists (
          select 1 from public.capsule_eligible_members x
          where x.capsule_id = p_capsule_id and x.profile_id = p.id
        )
      limit 1;

      update public.capsule_eligible_members
         set profile_id = v_member_id
       where id = v_eligible.id;
      update public.profiles
         set cohort_id = v_capsule.batch_id,
             angkatan_member_id = coalesce(v_eligible.member_ref, angkatan_member_id)
       where id = v_member_id;
      insert into public.capsule_members (capsule_id, member_id, role, invitation_status)
      values (p_capsule_id, v_member_id, 'contributor', 'accepted')
      on conflict (capsule_id, member_id) do update
        set invitation_status = 'accepted', joined_at = coalesce(public.capsule_members.joined_at, now());
      v_linked := v_linked + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  perform public.capsule_audit(
    p_capsule_id, 'admin_autolink_roster', 'capsule', p_capsule_id::text, null,
    jsonb_build_object('linked', v_linked, 'skipped', v_skipped),
    'Admin menautkan akun ke roster berdasarkan nama unik'
  );
  return public.capsule_admin_participation(p_capsule_id);
end;
$$;

create or replace function public.capsule_admin_link_member(
  p_capsule_id uuid,
  p_eligible_id uuid,
  p_profile_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capsule public.capsules;
  v_eligible public.capsule_eligible_members;
  v_profile public.profiles;
  v_old jsonb;
begin
  perform public.assert_hub_member();
  if not public.capsule_has_permission('manage_participants', p_capsule_id) then
    raise exception 'Kamu tidak berwenang menautkan anggota.' using errcode = '42501';
  end if;
  select * into v_capsule from public.capsules where id = p_capsule_id;
  if v_capsule.id is null or v_capsule.type <> 'batch' then
    raise exception 'Penautan roster hanya tersedia untuk batch capsule.';
  end if;
  select * into v_eligible from public.capsule_eligible_members
  where id = p_eligible_id and capsule_id = p_capsule_id;
  if v_eligible.id is null then
    raise exception 'Roster tidak ditemukan.';
  end if;

  if p_profile_id is not null then
    select * into v_profile from public.profiles
    where id = p_profile_id and status = 'approved' and active;
    if v_profile.id is null then
      raise exception 'Akun anggota tidak ditemukan atau belum disetujui.';
    end if;
    if exists (
      select 1 from public.capsule_eligible_members e
      where e.capsule_id = p_capsule_id
        and e.profile_id = p_profile_id
        and e.id <> p_eligible_id
    ) then
      raise exception 'Akun ini sudah tertaut ke roster lain di capsule yang sama.';
    end if;
  end if;

  v_old := jsonb_build_object('profile_id', v_eligible.profile_id, 'member_ref', v_eligible.member_ref);
  update public.capsule_eligible_members
     set profile_id = p_profile_id
   where id = p_eligible_id;

  if p_profile_id is not null then
    update public.profiles
       set cohort_id = v_capsule.batch_id,
           angkatan_member_id = coalesce(v_eligible.member_ref, angkatan_member_id)
     where id = p_profile_id;
    insert into public.capsule_members (capsule_id, member_id, role, invitation_status)
    values (p_capsule_id, p_profile_id, 'contributor', 'accepted')
    on conflict (capsule_id, member_id) do update
      set invitation_status = 'accepted', joined_at = coalesce(public.capsule_members.joined_at, now());
    perform public.capsule_notify(
      p_profile_id, p_capsule_id, 'roster_linked',
      'Akun terhubung ke roster batch',
      'Akunmu kini terhubung dengan roster "' || coalesce(v_eligible.display_name, '') || '".',
      'roster-linked:' || p_capsule_id::text || ':' || p_profile_id::text
    );
  end if;

  perform public.capsule_audit(
    p_capsule_id, 'admin_link_member', 'eligible_member', p_eligible_id::text,
    v_old,
    jsonb_build_object('profile_id', p_profile_id, 'member_ref', v_eligible.member_ref),
    left(coalesce(p_reason, 'Admin menautkan akun ke roster'), 1200)
  );

  return public.capsule_admin_participation(p_capsule_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Scheduled server-side lifecycle (pg_cron when available)
-- ---------------------------------------------------------------------------

do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron tidak tersedia; lifecycle tetap diproses saat RPC dijalankan.';
  end;

  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('capsule-lifecycle');
    exception when others then null;
    end;
    begin
      perform cron.unschedule('capsule-notifications');
    exception when others then null;
    end;
    perform cron.schedule('capsule-lifecycle', '* * * * *', 'select public.capsule_process_lifecycle()');
    perform cron.schedule('capsule-notifications', '15 * * * *', 'select public.capsule_process_notifications()');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all on function public.capsule_admin_has_scope(uuid) from public, anon, authenticated;
revoke all on function public.capsule_admin_scope_ids() from public, anon, authenticated;
revoke all on function public.capsule_admin_permission_map(uuid) from public, anon, authenticated;
revoke all on function public.capsule_admin_overview() from public, anon, authenticated;
revoke all on function public.capsule_admin_list(jsonb) from public, anon, authenticated;
revoke all on function public.capsule_admin_get(uuid) from public, anon, authenticated;
revoke all on function public.capsule_admin_update(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_set_status(uuid, text, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_reschedule(uuid, text, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_confirm_milestone(uuid, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_open(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.capsule_admin_participation(uuid) from public, anon, authenticated;
revoke all on function public.capsule_admin_send_reminders(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.capsule_admin_reports() from public, anon, authenticated;
revoke all on function public.capsule_admin_moderated() from public, anon, authenticated;
revoke all on function public.capsule_admin_moderate(uuid, text, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_settings_get() from public, anon, authenticated;
revoke all on function public.capsule_admin_settings_update(jsonb, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_audit_logs(integer, integer) from public, anon, authenticated;
revoke all on function public.capsule_admin_permissions_list() from public, anon, authenticated;
revoke all on function public.capsule_admin_set_permission(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function public.capsule_admin_set_scope(uuid, text[]) from public, anon, authenticated;
revoke all on function public.capsule_admin_access_requests() from public, anon, authenticated;
revoke all on function public.capsule_admin_decide_access(uuid, boolean, integer, text) from public, anon, authenticated;
revoke all on function public.capsule_admin_autolink_roster(uuid) from public, anon, authenticated;
revoke all on function public.capsule_admin_link_member(uuid, uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.capsule_admin_overview() to authenticated;
grant execute on function public.capsule_admin_list(jsonb) to authenticated;
grant execute on function public.capsule_admin_get(uuid) to authenticated;
grant execute on function public.capsule_admin_update(uuid, jsonb, text) to authenticated;
grant execute on function public.capsule_admin_set_status(uuid, text, text) to authenticated;
grant execute on function public.capsule_admin_reschedule(uuid, text, timestamptz, text, text) to authenticated;
grant execute on function public.capsule_admin_confirm_milestone(uuid, text) to authenticated;
grant execute on function public.capsule_admin_open(uuid, text, boolean) to authenticated;
grant execute on function public.capsule_admin_participation(uuid) to authenticated;
grant execute on function public.capsule_admin_send_reminders(uuid, uuid[]) to authenticated;
grant execute on function public.capsule_admin_reports() to authenticated;
grant execute on function public.capsule_admin_moderated() to authenticated;
grant execute on function public.capsule_admin_moderate(uuid, text, text) to authenticated;
grant execute on function public.capsule_admin_settings_get() to authenticated;
grant execute on function public.capsule_admin_settings_update(jsonb, text) to authenticated;
grant execute on function public.capsule_admin_audit_logs(integer, integer) to authenticated;
grant execute on function public.capsule_admin_permissions_list() to authenticated;
grant execute on function public.capsule_admin_set_permission(uuid, text, text, boolean) to authenticated;
grant execute on function public.capsule_admin_set_scope(uuid, text[]) to authenticated;
grant execute on function public.capsule_admin_access_requests() to authenticated;
grant execute on function public.capsule_admin_decide_access(uuid, boolean, integer, text) to authenticated;
grant execute on function public.capsule_admin_autolink_roster(uuid) to authenticated;
grant execute on function public.capsule_admin_link_member(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.capsule_admin_has_scope(uuid) to authenticated;
grant execute on function public.capsule_admin_scope_ids() to authenticated;
grant execute on function public.capsule_admin_permission_map(uuid) to authenticated;
