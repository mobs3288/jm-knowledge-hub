-- ===========================================================================
-- JETRO RPG: one shared world map
-- ===========================================================================
-- Adds the composed Jetro City map as a real room and moves existing
-- characters into it. Players still visit districts through the shared map;
-- rpg_stamp_room records those zone visits without changing the room.
-- ===========================================================================

insert into public.rpg_rooms (id, name, subtitle, kind, min_rank, sort, active)
values ('world', 'Jetro City', 'Shared World', 'public', 1, 0, true)
on conflict (id) do update
  set name = excluded.name,
      subtitle = excluded.subtitle,
      kind = excluded.kind,
      min_rank = excluded.min_rank,
      sort = excluded.sort,
      active = true;

update public.rpg_characters set room_id = 'world', updated_at = now()
 where room_id <> 'world';
