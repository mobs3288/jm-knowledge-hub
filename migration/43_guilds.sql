-- ===========================================================================
-- JETRO RPG: joinable guilds, custom banners and the weekly Guild War
-- ===========================================================================
-- Guilds upgrade from the automatic division roster to a social guild:
-- join/leave, leader/officer roles, uploaded logo/banner data, a permanent
-- guild-base banner and the weekly "Toll Corridor" three-phase guild war.
-- ===========================================================================

alter table public.rpg_guilds
  add column if not exists motto text not null default '',
  add column if not exists logo_data text not null default '',
  add column if not exists banner_data text not null default '',
  add column if not exists banner_name text not null default '',
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.rpg_guild_war_runs (
  id uuid primary key default gen_random_uuid(),
  war_key text not null,
  guild_id uuid not null references public.rpg_guilds(id) on delete cascade,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  tasks jsonb not null default '{}'::jsonb,
  phase1 jsonb not null default '{}'::jsonb,
  phase2 jsonb not null default '{}'::jsonb,
  phase3 jsonb not null default '{}'::jsonb,
  breakdown jsonb not null default '{}'::jsonb,
  score integer not null default 0 check (score between 0 and 100),
  duration_ms integer not null default 0,
  expires_at timestamptz not null default now() + interval '20 minutes',
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (war_key, character_id)
);

alter table public.rpg_guild_war_runs enable row level security;

drop policy if exists "rpg_guild_war_read_own" on public.rpg_guild_war_runs;
create policy "rpg_guild_war_read_own"
  on public.rpg_guild_war_runs for select to authenticated
  using (
    character_id in (select id from public.rpg_characters where user_id = auth.uid())
    or public.rpg_is_admin()
  );

revoke insert, update, delete on public.rpg_guild_war_runs from authenticated;
revoke all on public.rpg_guild_war_runs from anon;
grant select on public.rpg_guild_war_runs to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Guild identity / roster
-- ---------------------------------------------------------------------------
create or replace function public.rpg_my_guild()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  g public.rpg_guilds;
  gm public.rpg_guild_members;
  v_members jsonb;
begin
  c := public.rpg_character();
  select m.* into gm
    from public.rpg_guild_members m
   where m.character_id = c.id;
  if gm.guild_id is null then return null; end if;
  select * into g from public.rpg_guilds where id = gm.guild_id;
  if g.id is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'character_id', m.character_id,
           'name', ch.name,
           'role', m.role,
           'level', ch.level,
           'career_rank', ch.career_rank,
           'division_key', ch.division_key,
           'joined_at', m.joined_at
         ) order by
           case m.role when 'leader' then 0 when 'officer' then 1 else 2 end,
           m.joined_at), '[]'::jsonb)
    into v_members
    from public.rpg_guild_members m
    join public.rpg_characters ch on ch.id = m.character_id
   where m.guild_id = g.id;

  return jsonb_build_object(
    'id', g.id, 'key', g.key, 'name', g.name, 'description', g.description,
    'division_key', g.division_key, 'emblem', g.emblem, 'color', g.color,
    'leader_id', g.leader_id, 'member_role', gm.role,
    'motto', g.motto, 'logo_data', g.logo_data,
    'banner_data', g.banner_data, 'banner_name', g.banner_name,
    'updated_at', g.updated_at, 'members', v_members
  );
end;
$$;

revoke all on function public.rpg_my_guild() from public, anon;
grant execute on function public.rpg_my_guild() to authenticated;

-- Promote the oldest member of a guild without a leader. This repairs seeded
-- guilds that were created before joinable guilds existed.
do $$
declare
  r record;
begin
  for r in
    select g.id as guild_id,
           (select m.character_id from public.rpg_guild_members m
             where m.guild_id = g.id order by m.joined_at, m.character_id limit 1) as character_id
      from public.rpg_guilds g
     where g.leader_id is null
  loop
    if r.character_id is not null then
      update public.rpg_guild_members
         set role = 'leader'
       where guild_id = r.guild_id and character_id = r.character_id;
      update public.rpg_guilds
         set leader_id = r.character_id
       where id = r.guild_id and leader_id is null;
    end if;
  end loop;
end;
$$;

create or replace function public.rpg_guild_member_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'member' and not exists (
    select 1 from public.rpg_guild_members m
     where m.guild_id = new.guild_id and m.role = 'leader'
  ) then
    new.role := 'leader';
    update public.rpg_guilds
       set leader_id = new.character_id, updated_at = now()
     where id = new.guild_id and leader_id is null;
  end if;
  return new;
end;
$$;

drop trigger if exists rpg_guild_member_first_leader on public.rpg_guild_members;
create trigger rpg_guild_member_first_leader
  before insert on public.rpg_guild_members
  for each row execute function public.rpg_guild_member_before_insert();

create or replace function public.rpg_guild_join(p_guild_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  g public.rpg_guilds;
  v_existing uuid;
  v_count integer;
  v_role text := 'member';
begin
  c := public.rpg_character();
  select * into g from public.rpg_guilds where id = p_guild_id;
  if g.id is null then raise exception 'Guild tidak ditemukan.'; end if;
  select guild_id into v_existing from public.rpg_guild_members where character_id = c.id;
  if v_existing is not null then
    if v_existing = g.id then return public.rpg_my_guild(); end if;
    raise exception 'Keluar dari guild sekarang sebelum bergabung dengan guild lain.';
  end if;
  select count(*)::integer into v_count
    from public.rpg_guild_members where guild_id = g.id;
  if v_count >= 40 then raise exception 'Guild ini sudah penuh (maksimal 40 anggota).'; end if;

  if g.leader_id is null then
    v_role := 'leader';
    update public.rpg_guilds set leader_id = c.id, updated_at = now() where id = g.id;
  end if;

  insert into public.rpg_guild_members(guild_id, character_id, role)
  values (g.id, c.id, v_role)
  on conflict (character_id) do nothing;

  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, g.id, 'guild_join', c.name || ' bergabung ke guild ' || g.name || '.',
          jsonb_build_object('role', v_role));
  return public.rpg_my_guild();
end;
$$;

revoke all on function public.rpg_guild_join(uuid) from public, anon;
grant execute on function public.rpg_guild_join(uuid) to authenticated;

create or replace function public.rpg_guild_leave()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  v_next uuid;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  if gm.guild_id is null then raise exception 'Kamu belum tergabung di guild.'; end if;

  if gm.role = 'leader' then
    select m.character_id into v_next
      from public.rpg_guild_members m
     where m.guild_id = gm.guild_id and m.character_id <> c.id
     order by case m.role when 'officer' then 0 else 1 end, m.joined_at
     limit 1;
    if v_next is not null then
      update public.rpg_guild_members set role = 'leader'
       where guild_id = gm.guild_id and character_id = v_next;
      update public.rpg_guilds set leader_id = v_next, updated_at = now()
       where id = gm.guild_id;
    else
      update public.rpg_guilds set leader_id = null, updated_at = now()
       where id = gm.guild_id;
    end if;
  end if;

  delete from public.rpg_guild_members
   where guild_id = gm.guild_id and character_id = c.id;
  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_leave', c.name || ' keluar dari guild.',
          jsonb_build_object('role', gm.role));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.rpg_guild_leave() from public, anon;
grant execute on function public.rpg_guild_leave() to authenticated;

create or replace function public.rpg_guild_set_role(p_character_id uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  target public.rpg_guild_members;
begin
  if p_role not in ('officer', 'member') then raise exception 'Role tidak valid.'; end if;
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  if gm.guild_id is null or gm.role <> 'leader' then
    raise exception 'Hanya leader guild yang dapat mengubah role.';
  end if;
  select * into target from public.rpg_guild_members
   where guild_id = gm.guild_id and character_id = p_character_id;
  if target.character_id is null then raise exception 'Anggota tidak ditemukan.'; end if;
  if target.role = 'leader' then raise exception 'Gunakan transfer leadership untuk memindahkan leader.'; end if;
  update public.rpg_guild_members set role = p_role
   where guild_id = gm.guild_id and character_id = p_character_id;
  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_role',
          (select name from public.rpg_characters where id = p_character_id) || ' menjadi ' || p_role || '.',
          jsonb_build_object('character_id', p_character_id, 'role', p_role));
  return public.rpg_my_guild();
end;
$$;

revoke all on function public.rpg_guild_set_role(uuid, text) from public, anon;
grant execute on function public.rpg_guild_set_role(uuid, text) to authenticated;

create or replace function public.rpg_guild_transfer_leader(p_character_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  target public.rpg_guild_members;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  if gm.guild_id is null or gm.role <> 'leader' then
    raise exception 'Hanya leader guild yang dapat memindahkan leadership.';
  end if;
  select * into target from public.rpg_guild_members
   where guild_id = gm.guild_id and character_id = p_character_id;
  if target.character_id is null then raise exception 'Anggota tidak ditemukan.'; end if;
  if target.character_id = c.id then return public.rpg_my_guild(); end if;
  update public.rpg_guild_members set role = 'officer'
   where guild_id = gm.guild_id and character_id = c.id;
  update public.rpg_guild_members set role = 'leader'
   where guild_id = gm.guild_id and character_id = p_character_id;
  update public.rpg_guilds set leader_id = p_character_id, updated_at = now()
   where id = gm.guild_id;
  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_leader',
          (select name from public.rpg_characters where id = p_character_id) || ' menjadi leader guild.',
          jsonb_build_object('character_id', p_character_id));
  return public.rpg_my_guild();
end;
$$;

revoke all on function public.rpg_guild_transfer_leader(uuid) from public, anon;
grant execute on function public.rpg_guild_transfer_leader(uuid) to authenticated;

create or replace function public.rpg_guild_kick(p_character_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  target public.rpg_guild_members;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  if gm.guild_id is null or gm.role not in ('leader', 'officer') then
    raise exception 'Hanya leader atau officer yang dapat mengeluarkan anggota.';
  end if;
  select * into target from public.rpg_guild_members
   where guild_id = gm.guild_id and character_id = p_character_id;
  if target.character_id is null then raise exception 'Anggota tidak ditemukan.'; end if;
  if target.role = 'leader' then raise exception 'Leader tidak dapat dikeluarkan.'; end if;
  if gm.role = 'officer' and target.role = 'officer' then
    raise exception 'Officer tidak dapat mengeluarkan officer lain.';
  end if;
  delete from public.rpg_guild_members
   where guild_id = gm.guild_id and character_id = p_character_id;
  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_kick',
          (select name from public.rpg_characters where id = p_character_id) || ' dikeluarkan dari guild.',
          jsonb_build_object('character_id', p_character_id));
  return public.rpg_my_guild();
end;
$$;

revoke all on function public.rpg_guild_kick(uuid) from public, anon;
grant execute on function public.rpg_guild_kick(uuid) to authenticated;

create or replace function public.rpg_guild_update_profile(
  p_motto text default '',
  p_logo_data text default '',
  p_banner_data text default '',
  p_banner_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  if gm.guild_id is null
     or (gm.role not in ('leader', 'officer') and not public.rpg_is_admin()) then
    raise exception 'Hanya leader, officer, atau admin yang dapat mengubah identitas guild.';
  end if;
  if p_motto is not null and char_length(p_motto) > 120 then
    raise exception 'Motto guild maksimal 120 karakter.';
  end if;
  if p_banner_name is not null and char_length(p_banner_name) > 60 then
    raise exception 'Nama banner maksimal 60 karakter.';
  end if;
  if coalesce(p_logo_data, '') <> '' then
    if p_logo_data !~ '^data:image/(png|jpeg|webp);base64,'
       or length(p_logo_data) > 180000 then
      raise exception 'Logo harus PNG/JPEG/WebP dan maksimal 180 KB.';
    end if;
  end if;
  if coalesce(p_banner_data, '') <> '' then
    if p_banner_data !~ '^data:image/(png|jpeg|webp);base64,'
       or length(p_banner_data) > 300000 then
      raise exception 'Banner harus PNG/JPEG/WebP dan maksimal 300 KB.';
    end if;
  end if;

  update public.rpg_guilds
     set motto = coalesce(p_motto, ''),
         logo_data = coalesce(p_logo_data, ''),
         banner_data = coalesce(p_banner_data, ''),
         banner_name = coalesce(p_banner_name, ''),
         updated_at = now()
   where id = gm.guild_id;

  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_profile',
          c.name || ' memperbarui identitas guild.',
          jsonb_build_object('has_logo', coalesce(p_logo_data, '') <> '',
                             'has_banner', coalesce(p_banner_data, '') <> ''));
  return public.rpg_my_guild();
end;
$$;

revoke all on function public.rpg_guild_update_profile(text, text, text, text) from public, anon;
grant execute on function public.rpg_guild_update_profile(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Weekly Guild War: Toll Corridor
-- ---------------------------------------------------------------------------
create or replace function public.rpg_guild_war_public_tasks(p_tasks jsonb)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'phase1', p_tasks->'phase1',
    'phase2', jsonb_build_object(
      'vehicles', coalesce((
        select jsonb_agg(v - 'gate' order by (v->>'id')::int)
        from jsonb_array_elements(coalesce(p_tasks->'phase2'->'vehicles', '[]'::jsonb)) v
      ), '[]'::jsonb)
    ),
    'phase3', p_tasks->'phase3'
  );
$$;

revoke all on function public.rpg_guild_war_public_tasks(jsonb) from public, anon, authenticated;

create or replace function public.rpg_guild_war_start()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  run public.rpg_guild_war_runs;
  v_week text := public.rpg_period_key('weekly');
  v_seq jsonb;
  v_vehicles jsonb;
  v_tasks jsonb;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  if gm.guild_id is null then raise exception 'Gabung guild dulu untuk mengikuti Guild War.'; end if;

  select * into run from public.rpg_guild_war_runs
   where war_key = v_week and character_id = c.id;
  if run.id is not null then
    if run.submitted_at is not null then
      raise exception 'Run Guild War minggu ini sudah diselesaikan.';
    end if;
    if run.expires_at < now() then
      delete from public.rpg_guild_war_runs where id = run.id;
      run.id := null;
    else
      return jsonb_build_object(
        'runId', run.id,
        'tasks', public.rpg_guild_war_public_tasks(run.tasks),
        'expiresAt', run.expires_at,
        'already', true
      );
    end if;
  end if;

  select jsonb_agg((floor(random() * 4))::int) into v_seq
    from generate_series(1, 5);

  with src as (
    select i,
           (array['ambulance', 'truck', 'bus'])[1 + floor(random() * 3)::int] as kind,
           2 + floor(random() * 9)::int as load,
           (random() < 0.25) as escort
      from generate_series(1, 8) i
  )
  select jsonb_agg(jsonb_build_object(
           'id', i, 'type', kind, 'load', load, 'escort', escort,
           'gate', case
             when kind = 'ambulance' then 0
             when kind = 'truck' and load >= 7 then 1
             when kind = 'bus' and escort then 0
             else 2
           end
         ) order by i)
    into v_vehicles
    from src;

  v_tasks := jsonb_build_object(
    'phase1', jsonb_build_object('sequence', v_seq),
    'phase2', jsonb_build_object('vehicles', v_vehicles),
    'phase3', jsonb_build_object(
      'mins', jsonb_build_array(2, 3, 1),
      'boost', (floor(random() * 3))::int
    )
  );

  insert into public.rpg_guild_war_runs(war_key, guild_id, character_id, tasks)
  values (v_week, gm.guild_id, c.id, v_tasks)
  returning * into run;

  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_war_start', c.name || ' memulai Toll Corridor.',
          jsonb_build_object('war', v_week));

  return jsonb_build_object(
    'runId', run.id,
    'tasks', public.rpg_guild_war_public_tasks(run.tasks),
    'expiresAt', run.expires_at,
    'already', false
  );
end;
$$;

revoke all on function public.rpg_guild_war_start() from public, anon;
grant execute on function public.rpg_guild_war_start() to authenticated;

create or replace function public.rpg_guild_war_submit(
  p_run_id uuid,
  p_phase1 jsonb,
  p_phase2 jsonb,
  p_phase3 jsonb,
  p_duration_ms integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  run public.rpg_guild_war_runs;
  v_p1 integer := 0;
  v_p2 integer := 0;
  v_p3 integer := 0;
  v_budget jsonb;
  v_mins jsonb;
  v_sum integer;
  v_min_ok boolean;
  v_boost_ok boolean;
  v_total integer;
  v_good integer;
  v_penalty integer := 0;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  select * into run from public.rpg_guild_war_runs
   where id = p_run_id and character_id = c.id;
  if run.id is null then raise exception 'Run Guild War tidak ditemukan.'; end if;
  if run.submitted_at is not null then raise exception 'Run ini sudah disubmit.'; end if;
  if run.expires_at < now() then raise exception 'Waktu run sudah habis.'; end if;
  if gm.guild_id is null or gm.guild_id <> run.guild_id then
    raise exception 'Kamu bukan anggota guild run ini.';
  end if;
  if p_duration_ms is null or p_duration_ms < 15000 or p_duration_ms > 180000 then
    raise exception 'Durasi run tidak valid.';
  end if;

  if jsonb_typeof(p_phase1->'sequence') <> 'array'
     or jsonb_array_length(p_phase1->'sequence') <> 5 then
    raise exception 'Jawaban sinyal harus 5 langkah.';
  end if;
  if (select count(*) from jsonb_array_elements_text(p_phase1->'sequence') x(value)
       where value::int between 0 and 3) <> 5 then
    raise exception 'Langkah sinyal tidak valid.';
  end if;
  if jsonb_typeof(p_phase2->'gates') <> 'array'
     or jsonb_array_length(p_phase2->'gates') <> 8 then
    raise exception 'Jawaban gerbang harus 8 kendaraan.';
  end if;
  if (select count(*) from jsonb_array_elements_text(p_phase2->'gates') x(value)
       where value::int between 0 and 2) <> 8 then
    raise exception 'Jawaban gerbang tidak valid.';
  end if;
  v_budget := p_phase3->'budget';
  if jsonb_typeof(v_budget) <> 'array' or jsonb_array_length(v_budget) <> 3 then
    raise exception 'Anggaran harus 3 pos.';
  end if;
  if (select count(*) from jsonb_array_elements_text(v_budget) x(value)
       where value::int between 0 and 9) <> 3 then
    raise exception 'Anggaran tidak valid.';
  end if;
  select coalesce(sum(value::int), 0) into v_sum from jsonb_array_elements_text(v_budget);
  if v_sum <> 9 then raise exception 'Anggaran harus tepat 9 token.'; end if;

  for i in 0..4 loop
    if (p_phase1->'sequence'->>i)::int = (run.tasks->'phase1'->'sequence'->>i)::int then
      v_p1 := v_p1 + 1;
    end if;
  end loop;
  v_p1 := v_p1 * 6;

  for i in 0..7 loop
    if (p_phase2->'gates'->>i)::int =
       (run.tasks->'phase2'->'vehicles'->i->>'gate')::int then
      v_p2 := v_p2 + 1;
    end if;
  end loop;
  v_p2 := v_p2 * 5;
  if p_duration_ms > 45000 then
    v_penalty := least(v_p2, ((p_duration_ms - 45000) / 5000)::int);
    v_p2 := greatest(0, v_p2 - v_penalty);
  end if;

  v_mins := run.tasks->'phase3'->'mins';
  v_min_ok := (v_budget->>0)::int >= (v_mins->>0)::int
          and (v_budget->>1)::int >= (v_mins->>1)::int
          and (v_budget->>2)::int >= (v_mins->>2)::int;
  v_boost_ok := greatest((v_budget->>0)::int, (v_budget->>1)::int, (v_budget->>2)::int) >= 4;
  if v_min_ok and v_boost_ok then v_p3 := 30;
  elsif v_min_ok then v_p3 := 15;
  else v_p3 := 0;
  end if;

  v_total := least(100, v_p1 + v_p2 + v_p3);
  v_good := case when v_p1 = 30 and v_p2 = 40 and v_p3 = 30 then 1 else 0 end;

  update public.rpg_guild_war_runs
     set phase1 = p_phase1, phase2 = p_phase2, phase3 = p_phase3,
         breakdown = jsonb_build_object(
           'phase1', v_p1, 'phase2', v_p2, 'phase3', v_p3,
           'penalty', v_penalty, 'good_run', v_good
         ),
         score = v_total, duration_ms = p_duration_ms,
         submitted_at = now()
   where id = run.id;

  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, gm.guild_id, 'guild_war_finish',
          c.name || ' menyelesaikan Toll Corridor dengan skor ' || v_total || '.',
          jsonb_build_object('score', v_total, 'phase1', v_p1, 'phase2', v_p2, 'phase3', v_p3));

  return jsonb_build_object(
    'ok', true, 'runId', run.id, 'score', v_total,
    'breakdown', jsonb_build_object(
      'phase1', v_p1, 'phase2', v_p2, 'phase3', v_p3,
      'penalty', v_penalty, 'good_run', v_good
    )
  );
end;
$$;

revoke all on function public.rpg_guild_war_submit(uuid, jsonb, jsonb, jsonb, integer) from public, anon;
grant execute on function public.rpg_guild_war_submit(uuid, jsonb, jsonb, jsonb, integer) to authenticated;

create or replace function public.rpg_guild_war_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  gm public.rpg_guild_members;
  v_week text := public.rpg_period_key('weekly');
  v_ends timestamptz;
  v_standings jsonb;
  v_my_run jsonb;
begin
  c := public.rpg_character();
  select * into gm from public.rpg_guild_members where character_id = c.id;
  v_ends := ((date_trunc('week', (now() at time zone 'UTC') + interval '7 hours')
              + interval '7 days' - interval '7 hours') at time zone 'UTC');

  with runs as (
    select r.*, ch.division_key, ch.name,
           row_number() over (partition by r.guild_id
                              order by r.score desc, r.submitted_at) as rn
      from public.rpg_guild_war_runs r
      join public.rpg_characters ch on ch.id = r.character_id
     where r.war_key = v_week and r.submitted_at is not null
  ),
  top as (select * from runs where rn <= 5),
  agg as (
    select guild_id,
           sum(score)::integer as base,
           count(distinct division_key)::integer as divisions,
           count(*) filter (
             where coalesce((breakdown->>'good_run')::int, 0) = 1
           )::integer as flawless,
           jsonb_agg(jsonb_build_object('name', name, 'score', score)
                     order by score desc) as contributors
      from top
     group by guild_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'guild_id', a.guild_id,
           'name', g.name,
           'color', g.color,
           'base', a.base,
           'diversity', least(9, a.divisions * 3),
           'flawless', case when a.flawless >= 3 then 5 else 0 end,
           'total', a.base + least(9, a.divisions * 3)
                    + case when a.flawless >= 3 then 5 else 0 end,
           'runs', (select count(*) from runs r where r.guild_id = a.guild_id),
           'contributors', a.contributors
         ) order by a.base + least(9, a.divisions * 3)
                    + case when a.flawless >= 3 then 5 else 0 end desc,
                    g.name), '[]'::jsonb)
    into v_standings
    from agg a
    join public.rpg_guilds g on g.id = a.guild_id;

  select jsonb_build_object(
           'runId', r.id, 'score', r.score, 'breakdown', r.breakdown,
           'submitted', r.submitted_at is not null, 'expiresAt', r.expires_at,
           'createdAt', r.created_at
         )
    into v_my_run
    from public.rpg_guild_war_runs r
   where r.war_key = v_week and r.character_id = c.id;

  return jsonb_build_object(
    'weekKey', v_week,
    'endsAt', v_ends,
    'guildId', gm.guild_id,
    'myRole', gm.role,
    'myRun', v_my_run,
    'standings', coalesce(v_standings, '[]'::jsonb),
    'rules', jsonb_build_object(
      'topRuns', 5,
      'diversityPerDivision', 3,
      'maxDiversity', 9,
      'flawlessBonus', 5,
      'flawlessRunsRequired', 3,
      'phases', jsonb_build_array(
        'Signal Relay: hafalkan 5 sinyal lalu ulangi.',
        'Toll Dispatch: arahkan 8 kendaraan ke gerbang yang tepat dalam 45 detik.',
        'Crisis Budget: bagi 9 token ke 3 pos, penuhi minimum dan satu pos minimal 4.'
      )
    )
  );
end;
$$;

revoke all on function public.rpg_guild_war_status() from public, anon;
grant execute on function public.rpg_guild_war_status() to authenticated;

-- Extend the public guild board with join metadata, without leaking blobs.
create or replace function public.rpg_guild_board()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id, 'key', g.key, 'name', g.name, 'color', g.color,
    'emblem', g.emblem, 'description', g.description,
    'division_key', g.division_key, 'motto', g.motto,
    'leader_id', g.leader_id,
    'leader_name', (select c.name from public.rpg_characters c where c.id = g.leader_id),
    'has_custom_logo', g.logo_data <> '',
    'members', (select count(*) from public.rpg_guild_members gm where gm.guild_id = g.id),
    'score', coalesce((
      select sum(c.level) from public.rpg_guild_members gm
      join public.rpg_characters c on c.id = gm.character_id
      where gm.guild_id = g.id), 0)
  ) order by
    (select count(*) from public.rpg_guild_members gm where gm.guild_id = g.id) desc,
    g.name), '[]'::jsonb)
  from public.rpg_guilds g
  where public.can_access_hub();
$$;

revoke all on function public.rpg_guild_board() from public, anon;
grant execute on function public.rpg_guild_board() to authenticated;

-- Keep the guild data unavailable to anon and writes RPC-only.
revoke insert, update, delete on public.rpg_guilds from authenticated;
revoke insert, update, delete on public.rpg_guild_members from authenticated;
revoke all on public.rpg_guilds from anon;
revoke all on public.rpg_guild_members from anon;
grant select on public.rpg_guilds to authenticated;
grant select on public.rpg_guild_members to authenticated;
