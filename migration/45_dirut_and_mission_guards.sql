-- ===========================================================================
-- JETRO RPG: Dirut-only office + mission anti-spam guards
-- ===========================================================================
-- 1. Only career rank 9 (Direktur Utama) may enter the Dirut office. Admins keep
--    their moderation bypass through public.rpg_is_admin().
-- 2. Repeated client actions inside a short cooldown still update metrics but
--    do not advance mission progress. Chat is limited to once every 10s,
--    emotes once every 5s, room visits once every 3s, and interactions once
--    every 4s per target.
-- 3. Quest claims and auto-approvals use row locks so rapid duplicate requests
--    cannot grant the same reward twice.
-- ===========================================================================

update public.rpg_rooms set min_rank = 9, updated_at = now() where id = 'dirut';

-- Move any lower-rank characters who were already inside the Dirut office back
-- to the Executive Floor. Admins can re-enter through the normal bypass.
update public.rpg_characters
   set room_id = 'executive', updated_at = now()
 where room_id = 'dirut' and career_rank < 9;

create table if not exists public.rpg_action_cooldowns (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  action text not null,
  target text not null default '',
  last_at timestamptz not null default now(),
  primary key (character_id, action, target)
);

alter table public.rpg_action_cooldowns enable row level security;
revoke all on public.rpg_action_cooldowns from public, anon, authenticated;

create or replace function public.rpg_track_internal(p_action text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  q public.rpg_quests;
  v_period text;
  v_progress integer;
  v_completed jsonb := '[]'::jsonb;
  v_rewarded jsonb := '[]'::jsonb;
  a public.rpg_achievements;
  v_metric bigint;
  v_unlocked jsonb := '[]'::jsonb;
  v_grant jsonb;
  v_rooms integer;
  v_rooms_today integer;
  v_rooms_week integer;
  v_items integer;
  v_items_week integer;
  v_quests integer;
  v_quests_week integer;
  v_cur integer;
  v_portfolio numeric;
  v_action text;
  v_target text;
  v_last timestamptz;
  v_cooldown interval;
  v_skip boolean := false;
begin
  c := public.rpg_character();
  -- Serialize tracking per character so two rapid requests cannot both pass
  -- the cooldown check or grant the same quest reward.
  perform 1 from public.rpg_characters where id = c.id for update;
  v_action := lower(btrim(coalesce(p_action, '')));
  v_target := nullif(btrim(coalesce(p_target, '')), '');
  v_cooldown := case
    when v_action = 'chat' then interval '10 seconds'
    when v_action = 'emote' then interval '5 seconds'
    when v_action = 'visit' then interval '3 seconds'
    when v_action = 'interact' then interval '4 seconds'
    when v_action in ('exchange', 'stock_trade') then interval '1 second'
    else interval '2 seconds'
  end;
  select last_at into v_last
    from public.rpg_action_cooldowns
   where character_id = c.id and action = v_action and target = coalesce(v_target, '')
   for update;
  if v_last is not null and v_last > now() - v_cooldown then
    v_skip := true;
  else
    insert into public.rpg_action_cooldowns(character_id, action, target, last_at)
    values (c.id, v_action, coalesce(v_target, ''), now())
    on conflict (character_id, action, target) do update set last_at = now();
  end if;

  if v_action = 'visit' then
    insert into public.rpg_room_visits(character_id, room_id, visits)
    values (c.id, coalesce(v_target, c.room_id), 1)
    on conflict (character_id, room_id) do update
      set visits = public.rpg_room_visits.visits + 1, last_visit_at = now();
    update public.rpg_characters set room_id = coalesce(v_target, room_id), last_seen_at = now() where id = c.id;
    perform public.rpg_bump_metric(c.id, 'visit_count', 1);
  elsif v_action = 'chat' then
    perform public.rpg_bump_metric(c.id, 'chat_count', 1);
  elsif v_action = 'emote' then
    perform public.rpg_bump_metric(c.id, 'emote_count', 1);
  elsif v_action = 'exchange' then
    perform public.rpg_bump_metric(c.id, 'exchange_count', 1);
  elsif v_action = 'stock_trade' then
    perform public.rpg_bump_metric(c.id, 'stock_trades', 1);
  elsif v_action = 'sit_chair' then
    perform public.rpg_set_metric(c.id, 'sat_dirut_chair', 1);
  end if;

  -- Recompute derived metrics.
  select count(*) into v_rooms from public.rpg_room_visits where character_id = c.id;
  select count(*) into v_rooms_today from public.rpg_room_visits
   where character_id = c.id and last_visit_at > now() - interval '24 hours';
  select count(*) into v_rooms_week from public.rpg_room_visits
   where character_id = c.id and last_visit_at > now() - interval '7 days';
  select count(*) into v_items from public.rpg_inventory where character_id = c.id;
  select count(*) into v_items_week from public.rpg_inventory
   where character_id = c.id and acquired_at > now() - interval '7 days';
  select count(distinct quest_id) into v_quests
    from public.rpg_quest_progress where character_id = c.id and claimed_at is not null;
  select count(distinct quest_id) into v_quests_week
    from public.rpg_quest_progress where character_id = c.id and claimed_at > now() - interval '7 days';
  select coalesce(sum(abs(amount)), 0)::numeric into v_portfolio
    from public.rpg_transactions where character_id = c.id and kind like 'stock%';
  perform public.rpg_set_metric(c.id, 'rooms_visited', v_rooms);
  perform public.rpg_set_metric(c.id, 'items_owned', v_items);
  perform public.rpg_set_metric(c.id, 'quests_completed', v_quests);
  perform public.rpg_set_metric(c.id, 'level', c.level);
  perform public.rpg_set_metric(c.id, 'career_rank', c.career_rank);
  perform public.rpg_set_metric(c.id, 'stock_trades', coalesce((select value from public.rpg_character_metrics where character_id=c.id and metric='stock_trades'), 0));
  perform public.rpg_set_metric(c.id, 'portfolio_value',
    coalesce((select sum(p.shares * sp.price * case when s.currency='USD' then fx.rate else 1 end)
      from public.rpg_portfolios p
      join public.rpg_stocks s on s.ticker=p.ticker
      join public.rpg_stock_prices sp on sp.ticker=p.ticker
      left join public.rpg_fx_rates fx on fx.pair='USDIDR'
      where p.character_id=c.id), 0)::bigint);

  -- Quest progress for matching active quests in the current period.
  -- Repeated actions inside the cooldown must not advance missions.
  if not v_skip then
  for q in
    select * from public.rpg_quests
     where active
       and (goal_key = v_action or goal_key = v_action || ':' || coalesce(v_target, ''))
  loop
    v_period := public.rpg_period_key(q.period);
    if q.goal_key = 'visit_rooms' then
      v_cur := case q.period when 'daily' then v_rooms_today when 'weekly' then v_rooms_week else v_rooms end;
      insert into public.rpg_quest_progress(character_id, quest_id, period_key, progress)
      values (c.id, q.id, v_period, least(q.goal_target, v_cur))
      on conflict (character_id, quest_id, period_key) do update
        set progress = greatest(public.rpg_quest_progress.progress, least(q.goal_target, v_cur)),
            updated_at = now()
      returning progress into v_progress;
    elsif q.goal_key = 'outfit' then
      v_cur := case q.period when 'weekly' then v_items_week else v_items end;
      insert into public.rpg_quest_progress(character_id, quest_id, period_key, progress)
      values (c.id, q.id, v_period, least(q.goal_target, v_cur))
      on conflict (character_id, quest_id, period_key) do update
        set progress = greatest(public.rpg_quest_progress.progress, least(q.goal_target, v_cur)),
            updated_at = now()
      returning progress into v_progress;
    elsif q.goal_key = 'quest_complete' then
      v_cur := case q.period when 'weekly' then v_quests_week else v_quests end;
      insert into public.rpg_quest_progress(character_id, quest_id, period_key, progress)
      values (c.id, q.id, v_period, least(q.goal_target, v_cur))
      on conflict (character_id, quest_id, period_key) do update
        set progress = greatest(public.rpg_quest_progress.progress, least(q.goal_target, v_cur)),
            updated_at = now()
      returning progress into v_progress;
    else
      insert into public.rpg_quest_progress(character_id, quest_id, period_key, progress)
      values (c.id, q.id, v_period, 1)
      on conflict (character_id, quest_id, period_key) do update
        set progress = least(q.goal_target, public.rpg_quest_progress.progress + 1),
            updated_at = now()
      returning progress into v_progress;
    end if;
    if v_progress >= q.goal_target then
      update public.rpg_quest_progress
         set completed_at = coalesce(completed_at, now())
       where character_id = c.id and quest_id = q.id and period_key = v_period;
      v_completed := v_completed || jsonb_build_object('quest_id', q.id, 'title', q.title);
      if q.auto_approve then
        update public.rpg_quest_progress
           set claimed_at = now()
         where character_id = c.id and quest_id = q.id and period_key = v_period and claimed_at is null;
        if found then
          v_grant := public.rpg_grant(c.id, q.reward_xp, q.reward_rupiah, q.reward_jet, q.career_xp, 'quest:' || q.id);
          v_rewarded := v_rewarded || jsonb_build_object('quest_id', q.id, 'grant', v_grant);
          perform public.rpg_bump_metric(c.id, 'quests_completed', 1);
          if q.category in ('group','corporate') then
            perform public.rpg_bump_metric(c.id, 'group_quests', 1);
          end if;
        end if;
      end if;
    end if;
  end loop;
  end if;

  -- Achievements.
  for a in select * from public.rpg_achievements where active loop
    select coalesce(value, 0) into v_metric
      from public.rpg_character_metrics where character_id = c.id and metric = a.metric;
    if coalesce(v_metric, 0) >= a.threshold
       and not exists (select 1 from public.rpg_achievement_unlocks u where u.character_id = c.id and u.achievement_id = a.id) then
      insert into public.rpg_achievement_unlocks(character_id, achievement_id) values (c.id, a.id)
      on conflict (character_id, achievement_id) do nothing;
      if found then
        v_grant := public.rpg_grant(c.id, a.reward_xp, a.reward_rupiah, a.reward_jet, 0, 'achievement:' || a.id);
        v_unlocked := v_unlocked || jsonb_build_object('achievement_id', a.id, 'title', a.title, 'grant', v_grant);
        insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
        select c.id, gm.guild_id, 'achievement',
               c.name || ' membuka achievement ' || a.title || '.',
               jsonb_build_object('achievement', a.id)
          from public.rpg_guild_members gm where gm.character_id = c.id;
      end if;
    end if;
  end loop;

  perform public.rpg_grant_titles(c.id);
  return jsonb_build_object('completed', v_completed, 'rewarded', v_rewarded, 'achievements', v_unlocked);
end;
$$;

revoke all on function public.rpg_track_internal(text, text) from public, anon, authenticated;

create or replace function public.rpg_claim_quest(p_quest_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  q public.rpg_quests;
  qp public.rpg_quest_progress;
  v_grant jsonb;
begin
  c := public.rpg_character();
  select * into q from public.rpg_quests where id = p_quest_id and active;
  if q.id is null then raise exception 'Quest tidak ditemukan.'; end if;
  select * into qp from public.rpg_quest_progress
   where character_id = c.id and quest_id = q.id and period_key = public.rpg_period_key(q.period)
   for update;
  if qp.quest_id is null or qp.completed_at is null then
    raise exception 'Quest belum selesai.';
  end if;
  if qp.claimed_at is not null then
    raise exception 'Reward quest sudah diambil.';
  end if;
  update public.rpg_quest_progress set claimed_at = now()
   where character_id = c.id and quest_id = q.id and period_key = qp.period_key
     and claimed_at is null;
  if not found then
    raise exception 'Reward quest sudah diambil.';
  end if;
  v_grant := public.rpg_grant(c.id, q.reward_xp, q.reward_rupiah, q.reward_jet, q.career_xp, 'quest:' || q.id);
  return v_grant;
end;
$$;

revoke all on function public.rpg_claim_quest(text) from public, anon;
grant execute on function public.rpg_claim_quest(text) to authenticated;
