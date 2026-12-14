-- ===========================================================================
-- JETRO RPG: shared Plaza room visit stamps
-- ===========================================================================
-- In shared-world mode all players stay in Jetro Plaza. Opening an activity
-- portal should still count as visiting that room for quests without moving
-- the character out of Plaza. This RPC records the visit, runs the normal
-- tracking logic, then restores the original room in the same transaction.
-- ===========================================================================

create or replace function public.rpg_stamp_room(p_room_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  r public.rpg_rooms;
  v_original text;
  v_result jsonb;
begin
  c := public.rpg_character();
  select * into r from public.rpg_rooms where id = p_room_id and active;
  if r.id is null then
    raise exception 'Ruangan tidak ditemukan.';
  end if;
  if c.career_rank < coalesce(r.min_rank, 1) and not public.rpg_is_admin() then
    raise exception 'Jenjang karier belum cukup untuk masuk %.', r.name;
  end if;
  v_original := c.room_id;
  v_result := public.rpg_track_internal('visit', p_room_id);
  update public.rpg_characters
     set room_id = v_original, last_seen_at = now()
   where id = c.id;
  return v_result;
end;
$$;

revoke all on function public.rpg_stamp_room(text) from public, anon;
grant execute on function public.rpg_stamp_room(text) to authenticated;
