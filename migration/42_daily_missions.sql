-- ===========================================================================
-- JETRO RPG: daily mission extras + 3-mission daily bonus
-- ===========================================================================
-- Adds two more rotating daily missions (arcade / photo) and a once-per-day
-- bonus that is only granted after three daily missions are claimed. All
-- rewards remain server-side and use the existing rpg_grant ledger.
-- ===========================================================================

insert into public.rpg_quests
  (id, title, description, category, difficulty, goal_key, goal_target,
   reward_xp, reward_rupiah, reward_jet, career_xp, auto_approve, period, sort, active)
values
  ('daily_arcade', 'Reflex Arcade', 'Selesaikan satu sesi Reflex Rush di Arcade.', 'daily', 'easy',
   'interact:arcade', 1, 25, 140, 1, 10, true, 'daily', 260, true),
  ('daily_photo', 'Momen Roadster', 'Ambil foto di Photo Spot Jetro Plaza.', 'daily', 'easy',
   'interact:photo', 1, 20, 130, 1, 10, true, 'daily', 270, true)
on conflict (id) do update set
  title = excluded.title,
  description = excluded.description,
  category = excluded.category,
  difficulty = excluded.difficulty,
  goal_key = excluded.goal_key,
  goal_target = excluded.goal_target,
  reward_xp = excluded.reward_xp,
  reward_rupiah = excluded.reward_rupiah,
  reward_jet = excluded.reward_jet,
  career_xp = excluded.career_xp,
  auto_approve = excluded.auto_approve,
  period = excluded.period,
  sort = excluded.sort,
  active = excluded.active;

create table if not exists public.rpg_daily_bonus_claims (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  claim_date date not null,
  granted jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (character_id, claim_date)
);

alter table public.rpg_daily_bonus_claims enable row level security;

drop policy if exists "rpg_daily_bonus_read_own" on public.rpg_daily_bonus_claims;
create policy "rpg_daily_bonus_read_own"
  on public.rpg_daily_bonus_claims for select to authenticated
  using (
    character_id in (select id from public.rpg_characters where user_id = auth.uid())
    or public.rpg_is_admin()
  );

revoke insert, update, delete on public.rpg_daily_bonus_claims from authenticated;
grant select on public.rpg_daily_bonus_claims to authenticated;

create or replace function public.rpg_daily_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_today date := ((now() at time zone 'UTC') + interval '7 hours')::date;
  v_daily_claimed integer;
  v_bonus_claimed boolean;
begin
  c := public.rpg_character();
  select count(*)::integer into v_daily_claimed
    from public.rpg_quest_progress qp
    join public.rpg_quests q on q.id = qp.quest_id
   where qp.character_id = c.id
     and q.period = 'daily'
     and qp.period_key = public.rpg_period_key('daily')
     and qp.claimed_at is not null;
  v_bonus_claimed := exists (
    select 1 from public.rpg_daily_bonus_claims b
     where b.character_id = c.id and b.claim_date = v_today
  );
  return jsonb_build_object(
    'canSpin', not exists (
      select 1 from public.rpg_daily_spins where character_id = c.id and spin_date = v_today
    ),
    'today', v_today,
    'lastSpin', (
      select to_jsonb(s) from public.rpg_daily_spins s
      where s.character_id = c.id order by s.spin_date desc limit 1
    ),
    'nextAt', ((date_trunc('day', (now() at time zone 'UTC') + interval '7 hours') + interval '1 day' - interval '7 hours') at time zone 'UTC'),
    'dailyClaimed', v_daily_claimed,
    'bonusClaimed', v_bonus_claimed,
    'bonusRequired', 3,
    'bonusRewards', jsonb_build_object('rupiah', 500, 'jet', 2, 'xp', 40, 'career_xp', 30),
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', p.key, 'label', p.label, 'weight', p.weight, 'rewards', p.rewards
      ) order by p.sort, p.key)
      from public.rpg_daily_prizes p where p.active
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.rpg_daily_status() from public, anon;
grant execute on function public.rpg_daily_status() to authenticated;

create or replace function public.rpg_daily_bonus()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_today date := ((now() at time zone 'UTC') + interval '7 hours')::date;
  v_daily_claimed integer;
  v_grant jsonb;
  v_char jsonb;
begin
  c := public.rpg_character();
  select count(*)::integer into v_daily_claimed
    from public.rpg_quest_progress qp
    join public.rpg_quests q on q.id = qp.quest_id
   where qp.character_id = c.id
     and q.period = 'daily'
     and qp.period_key = public.rpg_period_key('daily')
     and qp.claimed_at is not null;

  if v_daily_claimed < 3 then
    raise exception 'Selesaikan minimal 3 misi harian dulu.';
  end if;
  -- Claim the day first so two concurrent requests cannot both receive the
  -- grant. If another request already inserted the row, this one inserts
  -- nothing and FOUND stays false.
  insert into public.rpg_daily_bonus_claims(character_id, claim_date, granted)
  values (c.id, v_today, '{}'::jsonb)
  on conflict (character_id, claim_date) do nothing;
  if not found then
    raise exception 'Bonus harian hari ini sudah diambil.';
  end if;

  v_grant := public.rpg_grant(
    c.id, 40, 500, 2, 30, 'daily_bonus:' || v_today
  );
  update public.rpg_daily_bonus_claims
     set granted = v_grant
   where character_id = c.id and claim_date = v_today;

  select to_jsonb(x) into v_char
    from public.rpg_characters x where x.id = c.id;

  return jsonb_build_object(
    'ok', true,
    'grant', v_grant,
    'character', v_char,
    'bonus', jsonb_build_object(
      'required', 3, 'rupiah', 500, 'jet', 2, 'xp', 40, 'career_xp', 30
    )
  );
end;
$$;

revoke all on function public.rpg_daily_bonus() from public, anon;
grant execute on function public.rpg_daily_bonus() to authenticated;
