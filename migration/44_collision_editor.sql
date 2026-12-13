-- ===========================================================================
-- JETRO RPG: admin collision overrides
-- ===========================================================================
-- The room maps are static client JSON. Admins can toggle collision cells in
-- the world debug overlay and persist the changes here. Approved members read
-- the overrides; only owner/admin can write them.
-- ===========================================================================

create table if not exists public.rpg_collision_overrides (
  room_id text primary key references public.rpg_rooms(id) on delete cascade,
  add_cells jsonb not null default '[]'::jsonb,
  remove_cells jsonb not null default '[]'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.rpg_collision_overrides enable row level security;

drop policy if exists "rpg_collision_read" on public.rpg_collision_overrides;
create policy "rpg_collision_read"
  on public.rpg_collision_overrides for select to authenticated
  using (public.can_access_hub());

revoke insert, update, delete on public.rpg_collision_overrides from authenticated;
revoke all on public.rpg_collision_overrides from anon;
grant select on public.rpg_collision_overrides to authenticated;

create or replace function public.rpg_collision_overrides(p_room_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when public.can_access_hub() then jsonb_build_object(
    'room_id', p_room_id,
    'add', coalesce((select add_cells from public.rpg_collision_overrides where room_id = p_room_id), '[]'::jsonb),
    'remove', coalesce((select remove_cells from public.rpg_collision_overrides where room_id = p_room_id), '[]'::jsonb),
    'updated_at', (select updated_at from public.rpg_collision_overrides where room_id = p_room_id)
  ) else '{}'::jsonb end;
$$;

revoke all on function public.rpg_collision_overrides(text) from public, anon;
grant execute on function public.rpg_collision_overrides(text) to authenticated;

create or replace function public.rpg_admin_save_collision(
  p_room_id text,
  p_add jsonb default '[]'::jsonb,
  p_remove jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_cell jsonb;
  v_count integer;
begin
  if not public.rpg_is_admin() then
    raise exception 'Hanya owner/admin yang dapat mengubah collision.';
  end if;
  if not exists (select 1 from public.rpg_rooms where id = p_room_id) then
    raise exception 'Room tidak ditemukan.';
  end if;
  if jsonb_typeof(p_add) <> 'array' or jsonb_typeof(p_remove) <> 'array' then
    raise exception 'Format collision tidak valid.';
  end if;
  if jsonb_array_length(p_add) + jsonb_array_length(p_remove) > 4000 then
    raise exception 'Terlalu banyak sel collision.';
  end if;

  for v_cell in select value from jsonb_array_elements(p_add)
  loop
    if jsonb_typeof(v_cell) <> 'array' or jsonb_array_length(v_cell) <> 2 then
      raise exception 'Sel collision harus [x,y].';
    end if;
    if (v_cell->>0)::int < 0 or (v_cell->>0)::int > 256
       or (v_cell->>1)::int < 0 or (v_cell->>1)::int > 256 then
      raise exception 'Koordinat collision di luar batas.';
    end if;
  end loop;
  for v_cell in select value from jsonb_array_elements(p_remove)
  loop
    if jsonb_typeof(v_cell) <> 'array' or jsonb_array_length(v_cell) <> 2 then
      raise exception 'Sel collision harus [x,y].';
    end if;
    if (v_cell->>0)::int < 0 or (v_cell->>0)::int > 256
       or (v_cell->>1)::int < 0 or (v_cell->>1)::int > 256 then
      raise exception 'Koordinat collision di luar batas.';
    end if;
  end loop;

  select * into c from public.rpg_characters where user_id = auth.uid();
  insert into public.rpg_collision_overrides(room_id, add_cells, remove_cells, updated_by, updated_at)
  values (p_room_id, p_add, p_remove, c.user_id, now())
  on conflict (room_id) do update
    set add_cells = excluded.add_cells,
        remove_cells = excluded.remove_cells,
        updated_by = excluded.updated_by,
        updated_at = now();

  if c.id is not null then
    insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
    values (c.id, null, 'collision_edit',
            c.name || ' memperbarui collision room ' || p_room_id || '.',
            jsonb_build_object('room_id', p_room_id,
                               'add', jsonb_array_length(p_add),
                               'remove', jsonb_array_length(p_remove)));
  end if;

  return public.rpg_collision_overrides(p_room_id);
end;
$$;

revoke all on function public.rpg_admin_save_collision(text, jsonb, jsonb) from public, anon;
grant execute on function public.rpg_admin_save_collision(text, jsonb, jsonb) to authenticated;
