-- ===========================================================================
-- JETRO RPG: Roadster Chronicles
-- ===========================================================================
-- Persistent multiplayer social RPG layered on the existing JMKH identity.
--
-- * No new auth system: every player is an approved public.profiles member.
-- * PostgreSQL stores durable state only. Movement is never written here;
--   it travels over Supabase Realtime Presence/Broadcast.
-- * Every currency, XP, reward, purchase, exchange and trade is mutated by a
--   SECURITY DEFINER RPC. Clients cannot write balances or inventory directly.
-- * Fictional positions (jabatan), Rupiah, USD, JET Coins and stocks are game
--   content. They are not real money, investments, or employment.
--
-- Run after migration 40. Safe to re-run: tables use IF NOT EXISTS and seeds
-- use ON CONFLICT DO UPDATE.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.rpg_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_hub_admin();
$$;

create or replace function public.rpg_assert_member()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_access_hub() then
    raise exception 'Akun belum disetujui admin.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.rpg_assert_admin()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.rpg_is_admin() then
    raise exception 'Aksi ini hanya untuk admin JMKH.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.rpg_is_admin() from public, anon;
revoke all on function public.rpg_assert_member() from public, anon, authenticated;
revoke all on function public.rpg_assert_admin() from public, anon, authenticated;
grant execute on function public.rpg_is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Configuration and content tables
-- ---------------------------------------------------------------------------
create table if not exists public.rpg_config (
  key text primary key,
  value jsonb not null,
  description text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.rpg_divisions (
  key text primary key,
  name text not null,
  description text not null default '',
  color text not null default '#2d6ba8',
  emblem text not null default '',
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_positions (
  key text primary key,
  title text not null,
  rank integer not null unique,
  parent_key text references public.rpg_positions(key) on delete set null,
  division_key text references public.rpg_divisions(key) on delete set null,
  career_xp integer not null default 0,
  perks jsonb not null default '[]'::jsonb,
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_items (
  id text primary key,
  name text not null,
  description text not null default '',
  slot text not null,
  sheet text,
  tintable boolean not null default false,
  default_color text not null default '',
  colors jsonb not null default '[]'::jsonb,
  rarity text not null default 'common',
  price bigint not null default 0,
  currency text not null default 'IDR',
  unlock_level integer not null default 1,
  career_rank integer not null default 1,
  collection text not null default 'basic',
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.rpg_quests (
  id text primary key,
  title text not null,
  description text not null default '',
  category text not null default 'side',
  difficulty text not null default 'easy',
  goal_key text not null,
  goal_target integer not null default 1,
  reward_xp integer not null default 0,
  reward_rupiah bigint not null default 0,
  reward_jet integer not null default 0,
  career_xp integer not null default 0,
  auto_approve boolean not null default true,
  period text not null default 'once',
  sort integer not null default 0,
  active boolean not null default true
);

create table if not exists public.rpg_achievements (
  id text primary key,
  title text not null,
  description text not null default '',
  metric text not null,
  threshold integer not null default 1,
  reward_xp integer not null default 0,
  reward_rupiah bigint not null default 0,
  reward_jet integer not null default 0,
  icon text not null default 'star',
  active boolean not null default true
);

create table if not exists public.rpg_titles (
  key text primary key,
  name text not null,
  description text not null default '',
  requirement jsonb not null default '{}'::jsonb,
  active boolean not null default true
);

create table if not exists public.rpg_daily_prizes (
  key text primary key,
  label text not null,
  weight integer not null default 1 check (weight > 0),
  rewards jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  sort integer not null default 0
);

create table if not exists public.rpg_rooms (
  id text primary key,
  name text not null,
  subtitle text not null default '',
  kind text not null default 'public',
  min_rank integer not null default 1,
  sort integer not null default 0,
  active boolean not null default true
);

create table if not exists public.rpg_stocks (
  ticker text primary key,
  name text not null,
  currency text not null default 'IDR',
  base_price numeric(16,4) not null,
  volatility numeric(8,5) not null default 0.02,
  sector text not null default '',
  active boolean not null default true
);

create table if not exists public.rpg_stock_prices (
  ticker text primary key references public.rpg_stocks(ticker) on delete cascade,
  price numeric(16,4) not null,
  previous_price numeric(16,4) not null,
  change_pct numeric(10,4) not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.rpg_fx_rates (
  pair text primary key,
  rate numeric(16,6) not null,
  source text not null default 'game',
  updated_at timestamptz not null default now()
);

create table if not exists public.rpg_events (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  name text not null,
  description text not null default '',
  room_id text references public.rpg_rooms(id) on delete set null,
  starts_at timestamptz,
  ends_at timestamptz,
  cadence text not null default 'event',
  rewards jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null default '',
  kind text not null default 'info',
  active boolean not null default true,
  pinned boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

-- ---------------------------------------------------------------------------
-- 2. Player state
-- ---------------------------------------------------------------------------
create table if not exists public.rpg_characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references public.profiles(id) on delete cascade,
  name text not null,
  appearance jsonb not null default '{}'::jsonb,
  division_key text references public.rpg_divisions(key) on delete set null,
  position_key text references public.rpg_positions(key) on delete set null,
  position_locked boolean not null default false,
  career_rank integer not null default 1,
  career_xp integer not null default 0,
  level integer not null default 1,
  xp bigint not null default 0,
  rupiah bigint not null default 0,
  usd numeric(16,2) not null default 0,
  jet integer not null default 0,
  active_title text references public.rpg_titles(key) on delete set null,
  room_id text not null default 'plaza' references public.rpg_rooms(id),
  played_seconds bigint not null default 0,
  banned_until timestamptz,
  ban_reason text not null default '',
  muted_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint rpg_characters_name_len check (char_length(btrim(name)) between 3 and 24),
  constraint rpg_characters_career_rank check (career_rank between 1 and 99),
  constraint rpg_characters_level check (level between 1 and 100),
  constraint rpg_characters_money check (rupiah >= 0 and usd >= 0 and jet >= 0)
);

create table if not exists public.rpg_inventory (
  id bigserial primary key,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  item_id text not null references public.rpg_items(id) on delete cascade,
  color text not null default '',
  acquired_at timestamptz not null default now(),
  unique (character_id, item_id, color)
);

create table if not exists public.rpg_equipment (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  slot text not null,
  item_id text not null references public.rpg_items(id) on delete cascade,
  color text not null default '',
  updated_at timestamptz not null default now(),
  primary key (character_id, slot)
);

create table if not exists public.rpg_quest_progress (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  quest_id text not null references public.rpg_quests(id) on delete cascade,
  period_key text not null,
  progress integer not null default 0,
  completed_at timestamptz,
  claimed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (character_id, quest_id, period_key)
);

create table if not exists public.rpg_achievement_unlocks (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  achievement_id text not null references public.rpg_achievements(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (character_id, achievement_id)
);

create table if not exists public.rpg_character_titles (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  title_key text not null references public.rpg_titles(key) on delete cascade,
  granted_at timestamptz not null default now(),
  granted_by uuid references public.profiles(id) on delete set null,
  primary key (character_id, title_key)
);

create table if not exists public.rpg_character_metrics (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  metric text not null,
  value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (character_id, metric)
);

create table if not exists public.rpg_room_visits (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  room_id text not null references public.rpg_rooms(id) on delete cascade,
  first_visit_at timestamptz not null default now(),
  last_visit_at timestamptz not null default now(),
  visits integer not null default 1,
  primary key (character_id, room_id)
);

create table if not exists public.rpg_daily_spins (
  id bigserial primary key,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  spin_date date not null,
  prize_key text not null references public.rpg_daily_prizes(key) on delete restrict,
  prize jsonb not null default '{}'::jsonb,
  jackpot boolean not null default false,
  created_at timestamptz not null default now(),
  unique (character_id, spin_date)
);

-- ---------------------------------------------------------------------------
-- 3. Economy ledger
-- ---------------------------------------------------------------------------
create table if not exists public.rpg_transactions (
  id bigserial primary key,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  kind text not null,
  currency text not null,
  amount numeric(18,2) not null,
  balance_after numeric(18,2) not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_fx_transactions (
  id bigserial primary key,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  side text not null,
  amount_from numeric(18,2) not null,
  currency_from text not null,
  amount_to numeric(18,2) not null,
  currency_to text not null,
  rate numeric(16,6) not null,
  spread_bps integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_stock_orders (
  id bigserial primary key,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  ticker text not null references public.rpg_stocks(ticker) on delete cascade,
  side text not null,
  shares integer not null,
  price numeric(16,4) not null,
  fee numeric(18,4) not null default 0,
  total numeric(18,4) not null,
  currency text not null,
  created_at timestamptz not null default now(),
  constraint rpg_stock_orders_side check (side in ('buy','sell')),
  constraint rpg_stock_orders_shares check (shares > 0)
);

create table if not exists public.rpg_portfolios (
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  ticker text not null references public.rpg_stocks(ticker) on delete cascade,
  shares integer not null default 0,
  avg_cost numeric(16,4) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (character_id, ticker)
);

create table if not exists public.rpg_stock_history (
  id bigserial primary key,
  ticker text not null references public.rpg_stocks(ticker) on delete cascade,
  price numeric(16,4) not null,
  recorded_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. Social, guilds, moderation, audit
-- ---------------------------------------------------------------------------
create table if not exists public.rpg_guilds (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  name text not null,
  division_key text references public.rpg_divisions(key) on delete set null,
  description text not null default '',
  emblem text not null default '',
  color text not null default '#2d6ba8',
  leader_id uuid references public.rpg_characters(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_guild_members (
  guild_id uuid not null references public.rpg_guilds(id) on delete cascade,
  character_id uuid not null unique references public.rpg_characters(id) on delete cascade,
  role text not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (guild_id, character_id)
);

create table if not exists public.rpg_activity_log (
  id bigserial primary key,
  character_id uuid references public.rpg_characters(id) on delete set null,
  guild_id uuid references public.rpg_guilds(id) on delete set null,
  kind text not null,
  message text not null default '',
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_chat_messages (
  id bigserial primary key,
  room_id text not null references public.rpg_rooms(id) on delete cascade,
  character_id uuid not null references public.rpg_characters(id) on delete cascade,
  body text not null,
  kind text not null default 'chat',
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint rpg_chat_body_len check (char_length(body) between 1 and 300)
);

create table if not exists public.rpg_private_messages (
  id bigserial primary key,
  sender_id uuid not null references public.rpg_characters(id) on delete cascade,
  recipient_id uuid not null references public.rpg_characters(id) on delete cascade,
  body text not null,
  read_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint rpg_dm_body_len check (char_length(body) between 1 and 300),
  constraint rpg_dm_no_self check (sender_id <> recipient_id)
);

create table if not exists public.rpg_reports (
  id bigserial primary key,
  reporter_id uuid references public.rpg_characters(id) on delete set null,
  target_type text not null default 'message',
  target_id text not null,
  reason text not null default '',
  status text not null default 'open',
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.rpg_admin_audit (
  id bigserial primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null default '',
  target_id text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. Indexes
-- ---------------------------------------------------------------------------
create index if not exists rpg_characters_level_idx on public.rpg_characters (level desc, xp desc);
create index if not exists rpg_characters_wealth_idx on public.rpg_characters (rupiah desc);
create index if not exists rpg_characters_career_idx on public.rpg_characters (career_rank desc, career_xp desc);
create index if not exists rpg_characters_room_idx on public.rpg_characters (room_id);
create index if not exists rpg_inventory_character_idx on public.rpg_inventory (character_id);
create index if not exists rpg_chat_room_idx on public.rpg_chat_messages (room_id, created_at desc);
create index if not exists rpg_dm_sender_idx on public.rpg_private_messages (sender_id, created_at desc);
create index if not exists rpg_dm_recipient_idx on public.rpg_private_messages (recipient_id, created_at desc);
create index if not exists rpg_activity_guild_idx on public.rpg_activity_log (guild_id, created_at desc);
create index if not exists rpg_stock_history_idx on public.rpg_stock_history (ticker, recorded_at desc);

-- ---------------------------------------------------------------------------
-- 6. Row Level Security
-- ---------------------------------------------------------------------------
alter table public.rpg_config enable row level security;
alter table public.rpg_divisions enable row level security;
alter table public.rpg_positions enable row level security;
alter table public.rpg_items enable row level security;
alter table public.rpg_quests enable row level security;
alter table public.rpg_achievements enable row level security;
alter table public.rpg_titles enable row level security;
alter table public.rpg_daily_prizes enable row level security;
alter table public.rpg_rooms enable row level security;
alter table public.rpg_stocks enable row level security;
alter table public.rpg_stock_prices enable row level security;
alter table public.rpg_fx_rates enable row level security;
alter table public.rpg_events enable row level security;
alter table public.rpg_announcements enable row level security;
alter table public.rpg_characters enable row level security;
alter table public.rpg_inventory enable row level security;
alter table public.rpg_equipment enable row level security;
alter table public.rpg_quest_progress enable row level security;
alter table public.rpg_achievement_unlocks enable row level security;
alter table public.rpg_character_titles enable row level security;
alter table public.rpg_character_metrics enable row level security;
alter table public.rpg_room_visits enable row level security;
alter table public.rpg_daily_spins enable row level security;
alter table public.rpg_transactions enable row level security;
alter table public.rpg_fx_transactions enable row level security;
alter table public.rpg_stock_orders enable row level security;
alter table public.rpg_portfolios enable row level security;
alter table public.rpg_stock_history enable row level security;
alter table public.rpg_guilds enable row level security;
alter table public.rpg_guild_members enable row level security;
alter table public.rpg_activity_log enable row level security;
alter table public.rpg_chat_messages enable row level security;
alter table public.rpg_private_messages enable row level security;
alter table public.rpg_reports enable row level security;
alter table public.rpg_admin_audit enable row level security;

-- Readable game content (approved members only).
do $$
declare
  t text;
begin
  foreach t in array array[
    'rpg_config','rpg_divisions','rpg_positions','rpg_items','rpg_quests','rpg_daily_prizes',
    'rpg_achievements','rpg_titles','rpg_rooms','rpg_stocks','rpg_stock_prices',
    'rpg_fx_rates','rpg_events','rpg_announcements','rpg_guilds'
  ]
  loop
    execute format('drop policy if exists "rpg_content_read" on public.%I', t);
    execute format(
      'create policy "rpg_content_read" on public.%I for select to authenticated using (public.can_access_hub())',
      t
    );
  end loop;
end;
$$;

-- Own character row only. Public profile data is exposed through a view.
drop policy if exists "rpg_character_read_own" on public.rpg_characters;
create policy "rpg_character_read_own"
  on public.rpg_characters for select to authenticated
  using (user_id = auth.uid() or public.rpg_is_admin());

drop policy if exists "rpg_inventory_read_own" on public.rpg_inventory;
create policy "rpg_inventory_read_own"
  on public.rpg_inventory for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_equipment_read_own" on public.rpg_equipment;
create policy "rpg_equipment_read_own"
  on public.rpg_equipment for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_quests_read_own" on public.rpg_quest_progress;
create policy "rpg_quests_read_own"
  on public.rpg_quest_progress for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_achievements_read_own" on public.rpg_achievement_unlocks;
create policy "rpg_achievements_read_own"
  on public.rpg_achievement_unlocks for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_titles_read_own" on public.rpg_character_titles;
create policy "rpg_titles_read_own"
  on public.rpg_character_titles for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_metrics_read_own" on public.rpg_character_metrics;
create policy "rpg_metrics_read_own"
  on public.rpg_character_metrics for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_spins_read_own" on public.rpg_daily_spins;
create policy "rpg_spins_read_own"
  on public.rpg_daily_spins for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()) or public.rpg_is_admin());

drop policy if exists "rpg_visits_read_own" on public.rpg_room_visits;
create policy "rpg_visits_read_own"
  on public.rpg_room_visits for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_tx_read_own" on public.rpg_transactions;
create policy "rpg_tx_read_own"
  on public.rpg_transactions for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()) or public.rpg_is_admin());

drop policy if exists "rpg_fx_read_own" on public.rpg_fx_transactions;
create policy "rpg_fx_read_own"
  on public.rpg_fx_transactions for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()) or public.rpg_is_admin());

drop policy if exists "rpg_orders_read_own" on public.rpg_stock_orders;
create policy "rpg_orders_read_own"
  on public.rpg_stock_orders for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()) or public.rpg_is_admin());

drop policy if exists "rpg_portfolio_read_own" on public.rpg_portfolios;
create policy "rpg_portfolio_read_own"
  on public.rpg_portfolios for select to authenticated
  using (character_id in (select id from public.rpg_characters where user_id = auth.uid()));

drop policy if exists "rpg_guild_members_read" on public.rpg_guild_members;
create policy "rpg_guild_members_read"
  on public.rpg_guild_members for select to authenticated
  using (public.can_access_hub());

drop policy if exists "rpg_activity_read" on public.rpg_activity_log;
create policy "rpg_activity_read"
  on public.rpg_activity_log for select to authenticated
  using (public.can_access_hub());

drop policy if exists "rpg_chat_read_room" on public.rpg_chat_messages;
create policy "rpg_chat_read_room"
  on public.rpg_chat_messages for select to authenticated
  using (
    public.can_access_hub()
    and deleted_at is null
    and (
      public.rpg_is_admin()
      or room_id = (select room_id from public.rpg_characters where user_id = auth.uid())
    )
  );

drop policy if exists "rpg_dm_read_own" on public.rpg_private_messages;
create policy "rpg_dm_read_own"
  on public.rpg_private_messages for select to authenticated
  using (
    deleted_at is null
    and (
      sender_id in (select id from public.rpg_characters where user_id = auth.uid())
      or recipient_id in (select id from public.rpg_characters where user_id = auth.uid())
    )
  );

drop policy if exists "rpg_reports_read_own" on public.rpg_reports;
create policy "rpg_reports_read_own"
  on public.rpg_reports for select to authenticated
  using (
    reporter_id in (select id from public.rpg_characters where user_id = auth.uid())
    or public.rpg_is_admin()
  );

drop policy if exists "rpg_audit_read_admin" on public.rpg_admin_audit;
create policy "rpg_audit_read_admin"
  on public.rpg_admin_audit for select to authenticated
  using (public.rpg_is_admin());

-- No direct writes from clients: all mutations go through RPCs below.
-- Scope the revoke strictly to RPG tables; the existing JMKH tables keep
-- their current grants and policies.
do $$
declare
  t text;
begin
  foreach t in array array[
    'rpg_config','rpg_divisions','rpg_positions','rpg_items','rpg_quests','rpg_daily_prizes',
    'rpg_achievements','rpg_titles','rpg_rooms','rpg_stocks','rpg_stock_prices',
    'rpg_fx_rates','rpg_events','rpg_announcements','rpg_characters',
    'rpg_inventory','rpg_equipment','rpg_quest_progress','rpg_achievement_unlocks',
    'rpg_character_titles','rpg_character_metrics','rpg_room_visits',
    'rpg_transactions','rpg_fx_transactions','rpg_stock_orders','rpg_portfolios',
    'rpg_stock_history','rpg_guilds','rpg_guild_members','rpg_activity_log','rpg_daily_prizes','rpg_daily_spins',
    'rpg_chat_messages','rpg_private_messages','rpg_reports','rpg_admin_audit'
  ]
  loop
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end;
$$;

grant select on public.rpg_config, public.rpg_divisions, public.rpg_positions,
  public.rpg_items, public.rpg_quests, public.rpg_achievements, public.rpg_titles,
  public.rpg_rooms, public.rpg_stocks, public.rpg_stock_prices,
  public.rpg_fx_rates, public.rpg_events, public.rpg_announcements,
  public.rpg_guilds, public.rpg_guild_members, public.rpg_activity_log, public.rpg_daily_prizes
  to authenticated;
grant select on public.rpg_daily_spins to authenticated;

-- Public, column-limited character profile for the world and org chart.
create or replace view public.rpg_characters_public
with (security_invoker = false) as
select
  c.id,
  c.name,
  c.appearance,
  c.division_key,
  c.position_key,
  c.career_rank,
  c.level,
  c.xp,
  c.active_title,
  c.room_id,
  c.created_at,
  c.last_seen_at
from public.rpg_characters c
where public.can_access_hub()
  and (c.banned_until is null or c.banned_until < now());

grant select on public.rpg_characters_public to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Updated-at trigger
-- ---------------------------------------------------------------------------
create or replace function public.rpg_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists rpg_characters_touch on public.rpg_characters;
create trigger rpg_characters_touch
  before update on public.rpg_characters
  for each row execute function public.rpg_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 8. Internal helpers
-- ---------------------------------------------------------------------------
create or replace function public.rpg_period_key(p_period text)
returns text
language sql
stable
as $$
  select case p_period
    when 'daily' then to_char(((now() at time zone 'UTC') + interval '7 hours')::date, 'YYYY-MM-DD')
    when 'weekly' then to_char(((now() at time zone 'UTC') + interval '7 hours')::date, 'IYYY-IW')
    when 'monthly' then to_char(((now() at time zone 'UTC') + interval '7 hours')::date, 'YYYY-MM')
    else 'once'
  end;
$$;

create or replace function public.rpg_level_for_xp(p_xp bigint)
returns integer
language sql
immutable
as $$
  select greatest(1, least(100, floor((sqrt(1 + 4 * ((p_xp + 50)::numeric / 25.0)) - 1) / 2)::integer));
$$;

create or replace function public.rpg_character()
returns public.rpg_characters
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
begin
  perform public.rpg_assert_member();
  select * into c from public.rpg_characters where user_id = auth.uid();
  if c.id is null then
    raise exception 'Karakter belum dibuat.' using errcode = 'P0002';
  end if;
  if c.banned_until is not null and c.banned_until > now() then
    raise exception 'Karakter sedang dibatasi sampai %.', c.banned_until using errcode = '42501';
  end if;
  return c;
end;
$$;

revoke all on function public.rpg_character() from public, anon;
grant execute on function public.rpg_character() to authenticated;

create or replace function public.rpg_set_metric(p_character uuid, p_metric text, p_value bigint)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.rpg_character_metrics(character_id, metric, value, updated_at)
  values (p_character, p_metric, greatest(0, p_value), now())
  on conflict (character_id, metric) do update
    set value = greatest(public.rpg_character_metrics.value, excluded.value),
        updated_at = now();
$$;

revoke all on function public.rpg_set_metric(uuid, text, bigint) from public, anon, authenticated;

create or replace function public.rpg_bump_metric(p_character uuid, p_metric text, p_delta bigint)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.rpg_character_metrics(character_id, metric, value, updated_at)
  values (p_character, p_metric, greatest(0, p_delta), now())
  on conflict (character_id, metric) do update
    set value = greatest(0, public.rpg_character_metrics.value + p_delta),
        updated_at = now();
$$;

revoke all on function public.rpg_bump_metric(uuid, text, bigint) from public, anon, authenticated;

create or replace function public.rpg_grant_titles(p_character uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.rpg_character_titles(character_id, title_key)
  select c.id, t.key
  from public.rpg_characters c, public.rpg_titles t
  where c.id = p_character
    and t.active
    and (
      (t.requirement ? 'rank' and c.career_rank >= coalesce((t.requirement->>'rank')::integer, 0))
      or (
        t.requirement ? 'metric'
        and coalesce((select m.value from public.rpg_character_metrics m
                      where m.character_id = c.id and m.metric = t.requirement->>'metric'), 0)
            >= coalesce((t.requirement->>'value')::bigint, 0)
      )
    )
  on conflict (character_id, title_key) do nothing;
$$;

revoke all on function public.rpg_grant_titles(uuid) from public, anon, authenticated;

-- Grant XP and currency, level up, optionally promote a fictional position.
create or replace function public.rpg_grant(
  p_character uuid,
  p_xp integer,
  p_rupiah bigint,
  p_jet integer,
  p_career integer,
  p_reason text,
  p_usd numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_xp bigint;
  v_level integer;
  v_career integer;
  v_rank integer;
  v_pos text;
  v_auto boolean;
  v_old_level integer;
  v_old_rank integer;
begin
  select * into c from public.rpg_characters where id = p_character for update;
  if c.id is null then
    raise exception 'Karakter tidak ditemukan.';
  end if;
  v_old_level := c.level;
  v_old_rank := c.career_rank;
  v_xp := c.xp + greatest(0, p_xp);
  v_level := public.rpg_level_for_xp(v_xp);
  v_career := c.career_xp + greatest(0, p_career);

  select coalesce((value #>> '{}')::boolean, true) into v_auto
    from public.rpg_config where key = 'career_auto_promote';
  v_auto := coalesce(v_auto, true);

  v_rank := c.career_rank;
  if v_auto then
    select coalesce(max(rank), v_rank) into v_rank
      from public.rpg_positions
     where active and career_xp <= v_career;
  end if;

  update public.rpg_characters
     set xp = v_xp,
         level = v_level,
         career_xp = v_career,
         career_rank = v_rank,
         rupiah = rupiah + greatest(0, p_rupiah),
         usd = usd + greatest(0, coalesce(p_usd, 0)),
         jet = jet + greatest(0, p_jet),
         position_key = case
           when position_locked then position_key
           else (select key from public.rpg_positions where active and rank = v_rank limit 1)
         end,
         updated_at = now()
   where id = p_character
   returning * into c;

  if p_rupiah > 0 then
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (p_character, p_reason, 'IDR', p_rupiah, c.rupiah, jsonb_build_object('xp', p_xp, 'jet', p_jet));
  end if;
  if coalesce(p_usd, 0) > 0 then
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (p_character, p_reason, 'USD', p_usd, c.usd, jsonb_build_object('xp', p_xp, 'rupiah', p_rupiah));
  end if;
  if p_jet > 0 then
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (p_character, p_reason, 'JET', p_jet, c.jet, jsonb_build_object('xp', p_xp, 'rupiah', p_rupiah));
  end if;

  if v_level > v_old_level then
    perform public.rpg_bump_metric(p_character, 'level', v_level - v_old_level);
    insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
    select p_character, gm.guild_id, 'level_up',
           c.name || ' naik ke level ' || v_level || '.',
           jsonb_build_object('level', v_level)
      from public.rpg_guild_members gm where gm.character_id = p_character;
  end if;
  if v_rank > v_old_rank then
    select title into v_pos from public.rpg_positions where rank = v_rank and active limit 1;
    insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
    select p_character, gm.guild_id, 'promotion',
           c.name || ' mendapat jabatan fiktif ' || coalesce(v_pos, 'baru') || '.',
           jsonb_build_object('rank', v_rank)
      from public.rpg_guild_members gm where gm.character_id = p_character;
  end if;

  perform public.rpg_grant_titles(p_character);

  return jsonb_build_object(
    'character', to_jsonb(c),
    'level_up', v_level > v_old_level,
    'promoted', v_rank > v_old_rank,
    'rank', v_rank
  );
end;
$$;

revoke all on function public.rpg_grant(uuid, integer, bigint, integer, integer, text, numeric) from public, anon, authenticated;

-- Quest/achievement tracking. Only known action names are accepted by the
-- caller-facing wrapper below.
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
begin
  c := public.rpg_character();

  if p_action = 'visit' then
    insert into public.rpg_room_visits(character_id, room_id, visits)
    values (c.id, coalesce(p_target, c.room_id), 1)
    on conflict (character_id, room_id) do update
      set visits = public.rpg_room_visits.visits + 1, last_visit_at = now();
    update public.rpg_characters set room_id = coalesce(p_target, room_id), last_seen_at = now() where id = c.id;
    perform public.rpg_bump_metric(c.id, 'visit_count', 1);
  elsif p_action = 'chat' then
    perform public.rpg_bump_metric(c.id, 'chat_count', 1);
  elsif p_action = 'emote' then
    perform public.rpg_bump_metric(c.id, 'emote_count', 1);
  elsif p_action = 'exchange' then
    perform public.rpg_bump_metric(c.id, 'exchange_count', 1);
  elsif p_action = 'stock_trade' then
    perform public.rpg_bump_metric(c.id, 'stock_trades', 1);
  elsif p_action = 'sit_chair' then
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
  for q in
    select * from public.rpg_quests
     where active
       and (goal_key = p_action or goal_key = p_action || ':' || coalesce(p_target, ''))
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
        v_grant := public.rpg_grant(c.id, q.reward_xp, q.reward_rupiah, q.reward_jet, q.career_xp, 'quest:' || q.id);
        v_rewarded := v_rewarded || jsonb_build_object('quest_id', q.id, 'grant', v_grant);
        perform public.rpg_bump_metric(c.id, 'quests_completed', 1);
        if q.category in ('group','corporate') then
          perform public.rpg_bump_metric(c.id, 'group_quests', 1);
        end if;
      end if;
    end if;
  end loop;

  -- Achievements.
  for a in select * from public.rpg_achievements where active loop
    select coalesce(value, 0) into v_metric
      from public.rpg_character_metrics where character_id = c.id and metric = a.metric;
    if coalesce(v_metric, 0) >= a.threshold
       and not exists (select 1 from public.rpg_achievement_unlocks u where u.character_id = c.id and u.achievement_id = a.id) then
      insert into public.rpg_achievement_unlocks(character_id, achievement_id) values (c.id, a.id);
      v_grant := public.rpg_grant(c.id, a.reward_xp, a.reward_rupiah, a.reward_jet, 0, 'achievement:' || a.id);
      v_unlocked := v_unlocked || jsonb_build_object('achievement_id', a.id, 'title', a.title, 'grant', v_grant);
      insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
      select c.id, gm.guild_id, 'achievement',
             c.name || ' membuka achievement ' || a.title || '.',
             jsonb_build_object('achievement', a.id)
        from public.rpg_guild_members gm where gm.character_id = c.id;
    end if;
  end loop;

  perform public.rpg_grant_titles(c.id);
  return jsonb_build_object('completed', v_completed, 'rewarded', v_rewarded, 'achievements', v_unlocked);
end;
$$;

revoke all on function public.rpg_track_internal(text, text) from public, anon, authenticated;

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
begin
  c := public.rpg_character();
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

create or replace function public.rpg_daily_spin()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_today date := ((now() at time zone 'UTC') + interval '7 hours')::date;
  v_key text;
  v_label text;
  v_rewards jsonb;
  v_roll numeric;
  v_total integer;
  v_grant jsonb;
  v_jackpot boolean;
  v_item text;
  v_color text;
  v_title text;
begin
  c := public.rpg_character();
  if exists (select 1 from public.rpg_daily_spins where character_id = c.id and spin_date = v_today) then
    raise exception 'Spin harian hari ini sudah dipakai.';
  end if;

  select coalesce(sum(weight), 0) into v_total from public.rpg_daily_prizes where active;
  if v_total <= 0 then
    raise exception 'Hadiah harian belum tersedia.';
  end if;
  v_roll := random() * v_total;

  select p.key, p.label, p.rewards into v_key, v_label, v_rewards
  from (
    select key, label, rewards,
           sum(weight) over (order by sort, key) as cume
    from public.rpg_daily_prizes where active
  ) p
  where p.cume >= v_roll
  order by p.cume
  limit 1;

  if v_key is null then
    raise exception 'Hadiah harian tidak dapat dipilih.';
  end if;

  v_jackpot := v_key = 'jackpot';
  insert into public.rpg_daily_spins(character_id, spin_date, prize_key, prize, jackpot)
  values (c.id, v_today, v_key, jsonb_build_object('key', v_key, 'label', v_label, 'rewards', v_rewards), v_jackpot);

  v_grant := public.rpg_grant(
    c.id,
    coalesce((v_rewards->>'xp')::integer, 0),
    coalesce((v_rewards->>'rupiah')::bigint, 0),
    coalesce((v_rewards->>'jet')::integer, 0),
    coalesce((v_rewards->>'career_xp')::integer, 0),
    'daily_spin:' || v_key,
    coalesce((v_rewards->>'usd')::numeric, 0)
  );

  v_item := nullif(v_rewards->>'item', '');
  if v_item is not null then
    v_color := coalesce(v_rewards->>'color', '');
    insert into public.rpg_inventory(character_id, item_id, color)
    values (c.id, v_item, v_color) on conflict do nothing;
  end if;
  v_title := nullif(v_rewards->>'title', '');
  if v_title is not null then
    insert into public.rpg_character_titles(character_id, title_key)
    values (c.id, v_title) on conflict do nothing;
  end if;

  perform public.rpg_track_internal('daily_spin', null);
  select * into c from public.rpg_characters where id = c.id;

  return jsonb_build_object(
    'ok', true,
    'prize', jsonb_build_object('key', v_key, 'label', v_label, 'rewards', v_rewards),
    'jackpot', v_jackpot,
    'grant', v_grant,
    'character', to_jsonb(c),
    'canSpin', false,
    'nextAt', ((date_trunc('day', (now() at time zone 'UTC') + interval '7 hours') + interval '1 day' - interval '7 hours') at time zone 'UTC'),
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', p.key, 'label', p.label, 'weight', p.weight, 'rewards', p.rewards
      ) order by p.sort, p.key)
      from public.rpg_daily_prizes p where p.active
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.rpg_daily_spin() from public, anon;
grant execute on function public.rpg_daily_spin() to authenticated;


-- ---------------------------------------------------------------------------
-- 9. Public RPCs
-- ---------------------------------------------------------------------------
create or replace function public.rpg_bootstrap()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_profile jsonb;
  v_guild jsonb;
begin
  perform public.rpg_assert_member();

  select jsonb_build_object(
    'id', p.id, 'email', p.email, 'role', p.role, 'status', p.status,
    'display_name', p.display_name, 'nickname', p.nickname, 'bidang', p.bidang
  ) into v_profile
  from public.profiles p where p.id = auth.uid();

  select * into c from public.rpg_characters where user_id = auth.uid();

  if c.id is not null then
    select jsonb_build_object(
      'id', g.id, 'key', g.key, 'name', g.name, 'color', g.color,
      'emblem', g.emblem, 'description', g.description, 'leader_id', g.leader_id,
      'member_role', gm.role
    ) into v_guild
    from public.rpg_guild_members gm join public.rpg_guilds g on g.id = gm.guild_id
    where gm.character_id = c.id;
  end if;

  return jsonb_build_object(
    'profile', v_profile,
    'character', case when c.id is null then null else to_jsonb(c) end,
    'inventory', coalesce((select jsonb_agg(to_jsonb(i) order by i.acquired_at) from public.rpg_inventory i where i.character_id = c.id), '[]'::jsonb),
    'equipment', coalesce((select jsonb_agg(to_jsonb(e)) from public.rpg_equipment e where e.character_id = c.id), '[]'::jsonb),
    'quests', coalesce((select jsonb_agg(to_jsonb(qp)) from public.rpg_quest_progress qp where qp.character_id = c.id), '[]'::jsonb),
    'achievements', coalesce((select jsonb_agg(to_jsonb(a)) from public.rpg_achievement_unlocks a where a.character_id = c.id), '[]'::jsonb),
    'titles', coalesce((select jsonb_agg(to_jsonb(t)) from public.rpg_character_titles t where t.character_id = c.id), '[]'::jsonb),
    'titleCatalog', coalesce((select jsonb_agg(to_jsonb(t) order by t.key) from public.rpg_titles t where t.active), '[]'::jsonb),
    'position', (select to_jsonb(p) from public.rpg_positions p where p.key = c.position_key),
    'metrics', coalesce((select jsonb_object_agg(m.metric, m.value) from public.rpg_character_metrics m where m.character_id = c.id), '{}'::jsonb),
    'guild', v_guild,
    'activity', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.created_at desc)
      from (select al.* from public.rpg_activity_log al
            join public.rpg_guild_members gm on gm.guild_id = al.guild_id
            where gm.character_id = c.id
            order by al.created_at desc limit 20) a
    ), '[]'::jsonb),
    'division', (select to_jsonb(d) from public.rpg_divisions d where d.key = c.division_key),
    'config', coalesce((select jsonb_object_agg(key, value) from public.rpg_config), '{}'::jsonb),
    'careerLevels', coalesce((select jsonb_agg(to_jsonb(l) order by l.rank) from public.rpg_positions l where l.active), '[]'::jsonb),
    'divisions', coalesce((select jsonb_agg(to_jsonb(d) order by d.sort) from public.rpg_divisions d where d.active), '[]'::jsonb),
    'stocks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ticker', s.ticker, 'name', s.name, 'currency', s.currency,
        'sector', s.sector, 'price', sp.price, 'previous_price', sp.previous_price,
        'change_pct', sp.change_pct, 'updated_at', sp.updated_at,
        'history', coalesce((
          select jsonb_agg(h.price order by h.recorded_at)
          from (select price, recorded_at from public.rpg_stock_history
                where ticker=s.ticker order by recorded_at desc limit 24) h
        ), '[]'::jsonb)
      ) order by s.ticker)
      from public.rpg_stocks s join public.rpg_stock_prices sp on sp.ticker = s.ticker
      where s.active
    ), '[]'::jsonb),
    'portfolio', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ticker', p.ticker, 'shares', p.shares, 'avg_cost', p.avg_cost,
        'price', sp.price, 'currency', s.currency
      ))
      from public.rpg_portfolios p
      join public.rpg_stocks s on s.ticker = p.ticker
      join public.rpg_stock_prices sp on sp.ticker = p.ticker
      where p.character_id = c.id and p.shares > 0
    ), '[]'::jsonb),
    'fx', (select to_jsonb(f) from public.rpg_fx_rates f where f.pair = 'USDIDR'),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from public.rpg_events e where e.active), '[]'::jsonb),
    'announcements', coalesce((select jsonb_agg(to_jsonb(a) order by a.pinned desc, a.created_at desc) from public.rpg_announcements a where a.active and (a.expires_at is null or a.expires_at > now())), '[]'::jsonb),
    'guilds', coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'key',g.key,'name',g.name,'color',g.color,'emblem',g.emblem)) from public.rpg_guilds g), '[]'::jsonb),
    'dailySpin', jsonb_build_object(
      'canSpin', case when c.id is null then false else not exists (
        select 1 from public.rpg_daily_spins where character_id = c.id
        and spin_date = ((now() at time zone 'UTC') + interval '7 hours')::date
      ) end,
      'today', ((now() at time zone 'UTC') + interval '7 hours')::date,
      'lastSpin', case when c.id is null then null else (
        select to_jsonb(s) from public.rpg_daily_spins s
        where s.character_id = c.id order by s.spin_date desc limit 1
      ) end,
      'nextAt', ((date_trunc('day', (now() at time zone 'UTC') + interval '7 hours') + interval '1 day' - interval '7 hours') at time zone 'UTC')
    ),
    'dailyPrizes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', p.key, 'label', p.label, 'weight', p.weight, 'rewards', p.rewards
      ) order by p.sort, p.key)
      from public.rpg_daily_prizes p where p.active
    ), '[]'::jsonb),
    'serverTime', now()
  );
end;
$$;

revoke all on function public.rpg_bootstrap() from public, anon;
grant execute on function public.rpg_bootstrap() to authenticated;

create or replace function public.rpg_create_character(p_name text, p_appearance jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_name text;
  v_div text;
  v_guild uuid;
  v_start_rupiah bigint := 200000;
  v_start_usd numeric := 0;
  v_start_jet integer := 25;
  v_start_items text[] := array['face_classic','hair_short','top_tshirt','top_uniform','bottom_jeans','shoes_sneakers'];
begin
  perform public.rpg_assert_member();
  if exists (select 1 from public.rpg_characters where user_id = auth.uid()) then
    raise exception 'Karakter sudah ada.' using errcode = '23505';
  end if;

  v_name := btrim(coalesce(p_name, ''));
  if char_length(v_name) < 3 or char_length(v_name) > 24 then
    raise exception 'Nama karakter harus 3-24 karakter.';
  end if;
  if v_name ~ '[[:cntrl:]]' then
    raise exception 'Nama karakter mengandung karakter tidak valid.';
  end if;

  select coalesce((value #>> '{}')::bigint, 200000) into v_start_rupiah from public.rpg_config where key='starting_rupiah';
  select coalesce((value #>> '{}')::numeric, 0) into v_start_usd from public.rpg_config where key='starting_usd';
  select coalesce((value #>> '{}')::integer, 25) into v_start_jet from public.rpg_config where key='starting_jet';

  select d.key into v_div
    from public.profiles p join public.rpg_divisions d on d.key = p.bidang
   where p.id = auth.uid();
  v_div := coalesce(v_div, 'central');

  insert into public.rpg_characters(user_id, name, appearance, division_key, career_rank, career_xp, level, xp, rupiah, usd, jet, room_id, position_key)
  values (
    auth.uid(), v_name, coalesce(p_appearance, '{}'::jsonb), v_div, 1, 0, 1, 0,
    v_start_rupiah, v_start_usd, v_start_jet, 'plaza',
    (select key from public.rpg_positions where active and rank = 1 limit 1)
  ) returning * into c;

  insert into public.rpg_inventory(character_id, item_id, color)
  select c.id, i.id, ''
    from public.rpg_items i
   where i.id = any(v_start_items)
  on conflict do nothing;

  insert into public.rpg_equipment(character_id, slot, item_id, color)
  select c.id, i.slot, i.id, ''
    from public.rpg_items i
   where i.id = any(v_start_items)
     and i.id <> 'top_tshirt'
     and i.slot in ('face','hair','top','bottom','shoes')
  on conflict (character_id, slot) do update set item_id = excluded.item_id, color = excluded.color;

  insert into public.rpg_guild_members(guild_id, character_id, role)
  select g.id, c.id, 'member' from public.rpg_guilds g where g.division_key = v_div
  on conflict (character_id) do nothing;

  insert into public.rpg_guilds(key, name, division_key, description, emblem, color)
  select v_div, d.name, d.key, d.description, d.emblem, d.color
    from public.rpg_divisions d where d.key = v_div
  on conflict (key) do nothing;

  select g.id into v_guild from public.rpg_guilds g where g.division_key = v_div limit 1;
  if v_guild is not null then
    insert into public.rpg_guild_members(guild_id, character_id, role)
    values (v_guild, c.id, 'member') on conflict (character_id) do nothing;
  end if;

  insert into public.rpg_character_titles(character_id, title_key)
  values (c.id, 'fresh_grad') on conflict do nothing;
  perform public.rpg_grant_titles(c.id);

  insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
  values (c.id, 'starting_balance', 'IDR', v_start_rupiah, c.rupiah, '{}'::jsonb);

  insert into public.rpg_character_metrics(character_id, metric, value)
  values (c.id, 'level', 1), (c.id, 'career_rank', 1)
  on conflict do nothing;

  insert into public.rpg_room_visits(character_id, room_id) values (c.id, 'plaza') on conflict do nothing;

  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  values (c.id, v_guild, 'join', c.name || ' bergabung ke JETRO CITY.', jsonb_build_object('division', v_div));

  return to_jsonb(c);
end;
$$;

revoke all on function public.rpg_create_character(text, jsonb) from public, anon;
grant execute on function public.rpg_create_character(text, jsonb) to authenticated;

create or replace function public.rpg_update_appearance(p_appearance jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
begin
  c := public.rpg_character();
  if p_appearance is null or jsonb_typeof(p_appearance) <> 'object' then
    raise exception 'Appearance tidak valid.';
  end if;
  if pg_column_size(p_appearance) > 20000 then
    raise exception 'Appearance terlalu besar.';
  end if;
  update public.rpg_characters set appearance = p_appearance where id = c.id returning * into c;
  return to_jsonb(c);
end;
$$;

revoke all on function public.rpg_update_appearance(jsonb) from public, anon;
grant execute on function public.rpg_update_appearance(jsonb) to authenticated;

create or replace function public.rpg_enter_room(p_room_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  r public.rpg_rooms;
  v_min integer;
begin
  c := public.rpg_character();
  select * into r from public.rpg_rooms where id = p_room_id and active;
  if r.id is null then
    raise exception 'Ruangan tidak ditemukan.';
  end if;
  v_min := coalesce(r.min_rank, 1);
  if c.career_rank < v_min and not public.rpg_is_admin() then
    raise exception 'Jenjang karier belum cukup untuk masuk %.', r.name;
  end if;
  update public.rpg_characters set room_id = r.id, last_seen_at = now() where id = c.id returning * into c;
  insert into public.rpg_room_visits(character_id, room_id, visits)
  values (c.id, r.id, 1)
  on conflict (character_id, room_id) do update set last_visit_at = now(), visits = public.rpg_room_visits.visits + 1;
  return jsonb_build_object('character', to_jsonb(c), 'room', to_jsonb(r));
end;
$$;

revoke all on function public.rpg_enter_room(text) from public, anon;
grant execute on function public.rpg_enter_room(text) to authenticated;

create or replace function public.rpg_track(p_action text, p_target text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_target text := nullif(btrim(coalesce(p_target, '')), '');
begin
  perform public.rpg_assert_member();
  if v_action not in ('visit','chat','emote','interact','exchange','stock_trade','sit_chair','guild','event','learn','boardroom','report','hq_info','photo','quest_complete') then
    raise exception 'Aksi tidak dikenal.';
  end if;
  return public.rpg_track_internal(v_action, v_target);
end;
$$;

revoke all on function public.rpg_track(text, text) from public, anon;
grant execute on function public.rpg_track(text, text) to authenticated;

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
   where character_id = c.id and quest_id = q.id and period_key = public.rpg_period_key(q.period);
  if qp.quest_id is null or qp.completed_at is null then
    raise exception 'Quest belum selesai.';
  end if;
  if qp.claimed_at is not null then
    raise exception 'Reward quest sudah diambil.';
  end if;
  update public.rpg_quest_progress set claimed_at = now()
   where character_id = c.id and quest_id = q.id and period_key = qp.period_key;
  v_grant := public.rpg_grant(c.id, q.reward_xp, q.reward_rupiah, q.reward_jet, q.career_xp, 'quest:' || q.id);
  return v_grant;
end;
$$;

revoke all on function public.rpg_claim_quest(text) from public, anon;
grant execute on function public.rpg_claim_quest(text) to authenticated;

create or replace function public.rpg_equip(p_item_id text, p_color text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  i public.rpg_items;
  v_color text := coalesce(p_color, '');
begin
  c := public.rpg_character();
  select * into i from public.rpg_items where id = p_item_id and active;
  if i.id is null then raise exception 'Item tidak ditemukan.'; end if;
  if i.slot = 'effect' then raise exception 'Effect tidak dapat dipasang sebagai layer.'; end if;
  if not exists (select 1 from public.rpg_inventory where character_id=c.id and item_id=i.id and color = case when i.tintable then v_color else '' end) then
    raise exception 'Item belum dimiliki.';
  end if;
  insert into public.rpg_equipment(character_id, slot, item_id, color)
  values (c.id, i.slot, i.id, case when i.tintable then v_color else '' end)
  on conflict (character_id, slot) do update
    set item_id = excluded.item_id, color = excluded.color, updated_at = now();
  return jsonb_build_object('slot', i.slot, 'item_id', i.id, 'color', case when i.tintable then v_color else '' end);
end;
$$;

revoke all on function public.rpg_equip(text, text) from public, anon;
grant execute on function public.rpg_equip(text, text) to authenticated;

create or replace function public.rpg_buy_item(p_item_id text, p_color text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  i public.rpg_items;
  v_color text := coalesce(p_color, '');
  v_balance numeric;
  v_spend numeric;
begin
  c := public.rpg_character();
  select * into i from public.rpg_items where id = p_item_id and active;
  if i.id is null then raise exception 'Item tidak ditemukan.'; end if;
  if c.level < i.unlock_level then raise exception 'Level % dibutuhkan.', i.unlock_level; end if;
  if c.career_rank < i.career_rank then raise exception 'Jenjang karier belum cukup.'; end if;
  if not i.tintable then v_color := ''; end if;
  if exists (select 1 from public.rpg_inventory where character_id=c.id and item_id=i.id and color=v_color) then
    raise exception 'Item ini sudah dimiliki.';
  end if;
  if i.price > 0 then
    if i.currency = 'IDR' then
      if c.rupiah < i.price then raise exception 'Rupiah tidak cukup.'; end if;
      v_spend := i.price;
      update public.rpg_characters set rupiah = rupiah - i.price where id=c.id returning * into c;
      v_balance := c.rupiah;
    elsif i.currency = 'USD' then
      if c.usd < i.price then raise exception 'USD tidak cukup.'; end if;
      v_spend := i.price;
      update public.rpg_characters set usd = usd - i.price where id=c.id returning * into c;
      v_balance := c.usd;
    elsif i.currency = 'JET' then
      if c.jet < i.price then raise exception 'JET Coins tidak cukup.'; end if;
      v_spend := i.price;
      update public.rpg_characters set jet = jet - i.price::integer where id=c.id returning * into c;
      v_balance := c.jet;
    else
      raise exception 'Mata uang item tidak dikenal.';
    end if;
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (c.id, 'purchase', i.currency, -v_spend, v_balance, jsonb_build_object('item_id', i.id, 'color', v_color));
  end if;
  insert into public.rpg_inventory(character_id, item_id, color) values (c.id, i.id, v_color);
  perform public.rpg_track_internal('buy_item', i.id);
  return jsonb_build_object(
    'item', to_jsonb(i), 'color', v_color,
    'character', to_jsonb(c)
  );
end;
$$;

revoke all on function public.rpg_buy_item(text, text) from public, anon;
grant execute on function public.rpg_buy_item(text, text) to authenticated;

create or replace function public.rpg_exchange(p_side text, p_amount numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  f public.rpg_fx_rates;
  v_rate numeric;
  v_spread integer := 150;
  v_max_idr numeric := 10000000;
  v_max_usd numeric := 1000;
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_out numeric;
  v_side text := lower(coalesce(p_side, ''));
  v_from text;
  v_to text;
begin
  c := public.rpg_character();
  if v_amount <= 0 then raise exception 'Nominal harus lebih dari nol.'; end if;
  select * into f from public.rpg_fx_rates where pair = 'USDIDR';
  if f.rate is null then raise exception 'Kurs belum tersedia.'; end if;
  v_rate := f.rate;
  select coalesce((value #>> '{}')::integer, 150) into v_spread from public.rpg_config where key='exchange_spread_bps';
  select coalesce((value #>> '{}')::numeric, 10000000) into v_max_idr from public.rpg_config where key='max_exchange_rupiah';
  select coalesce((value #>> '{}')::numeric, 1000) into v_max_usd from public.rpg_config where key='max_exchange_usd';

  if v_side in ('to_usd','buy_usd','idr_to_usd') then
    if v_amount > v_max_idr then raise exception 'Maksimal penukaran Rp % per transaksi.', to_char(v_max_idr, 'FM999G999G999G999'); end if;
    if c.rupiah < v_amount then raise exception 'Rupiah tidak cukup.'; end if;
    v_out := round(v_amount / (v_rate * (1 + v_spread::numeric / 10000)), 2);
    v_from := 'IDR'; v_to := 'USD';
    update public.rpg_characters set rupiah = rupiah - v_amount, usd = usd + v_out where id=c.id returning * into c;
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (c.id, 'exchange_out', 'IDR', -v_amount, c.rupiah, jsonb_build_object('to','USD','rate',v_rate));
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (c.id, 'exchange_in', 'USD', v_out, c.usd, jsonb_build_object('from','IDR','rate',v_rate));
  elsif v_side in ('to_idr','sell_usd','usd_to_idr') then
    if v_amount > v_max_usd then raise exception 'Maksimal penukaran USD % per transaksi.', v_max_usd; end if;
    if c.usd < v_amount then raise exception 'USD tidak cukup.'; end if;
    v_out := round(v_amount * v_rate * (1 - v_spread::numeric / 10000), 2);
    v_from := 'USD'; v_to := 'IDR';
    update public.rpg_characters set usd = usd - v_amount, rupiah = rupiah + v_out where id=c.id returning * into c;
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (c.id, 'exchange_out', 'USD', -v_amount, c.usd, jsonb_build_object('to','IDR','rate',v_rate));
    insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
    values (c.id, 'exchange_in', 'IDR', v_out, c.rupiah, jsonb_build_object('from','USD','rate',v_rate));
  else
    raise exception 'Arah penukaran tidak valid.';
  end if;

  insert into public.rpg_fx_transactions(character_id, side, amount_from, currency_from, amount_to, currency_to, rate, spread_bps)
  values (c.id, v_side, v_amount, v_from, v_out, v_to, v_rate, v_spread);

  perform public.rpg_track_internal('exchange', null);
  return jsonb_build_object(
    'character', to_jsonb(c),
    'rate', v_rate,
    'spread_bps', v_spread,
    'fx', (select to_jsonb(x) from public.rpg_fx_rates x where x.pair='USDIDR')
  );
end;
$$;

revoke all on function public.rpg_exchange(text, numeric) from public, anon;
grant execute on function public.rpg_exchange(text, numeric) to authenticated;

create or replace function public.rpg_trade_stock(p_ticker text, p_side text, p_shares integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  s public.rpg_stocks;
  sp public.rpg_stock_prices;
  v_side text := lower(coalesce(p_side, ''));
  v_shares integer := coalesce(p_shares, 0);
  v_fee_bps integer := 25;
  v_price numeric;
  v_total numeric;
  v_fee numeric;
  v_pos public.rpg_portfolios;
  v_new_shares integer;
  v_new_avg numeric;
  v_balance numeric;
begin
  c := public.rpg_character();
  if v_side not in ('buy','sell') then raise exception 'Aksi saham tidak valid.'; end if;
  if v_shares <= 0 or v_shares > 100000 then raise exception 'Jumlah saham tidak valid.'; end if;
  select * into s from public.rpg_stocks where ticker = upper(p_ticker) and active;
  if s.ticker is null then raise exception 'Saham tidak ditemukan.'; end if;
  select * into sp from public.rpg_stock_prices where ticker = s.ticker;
  if sp.price is null then raise exception 'Harga saham belum tersedia.'; end if;
  select coalesce((value #>> '{}')::integer, 25) into v_fee_bps from public.rpg_config where key='trade_fee_bps';
  v_price := sp.price;
  v_total := round(v_price * v_shares, 2);
  v_fee := round(v_total * v_fee_bps / 10000, 2);

  if v_side = 'buy' then
    if s.currency = 'IDR' then
      if c.rupiah < v_total + v_fee then raise exception 'Rupiah tidak cukup.'; end if;
      update public.rpg_characters set rupiah = rupiah - (v_total + v_fee)::bigint where id=c.id returning * into c;
      v_balance := c.rupiah;
    else
      if c.usd < v_total + v_fee then raise exception 'USD tidak cukup.'; end if;
      update public.rpg_characters set usd = usd - (v_total + v_fee) where id=c.id returning * into c;
      v_balance := c.usd;
    end if;
    select * into v_pos from public.rpg_portfolios where character_id=c.id and ticker=s.ticker for update;
    if v_pos.character_id is null then
      insert into public.rpg_portfolios(character_id, ticker, shares, avg_cost)
      values (c.id, s.ticker, v_shares, (v_total + v_fee) / v_shares);
    else
      v_new_shares := v_pos.shares + v_shares;
      v_new_avg := ((v_pos.shares * v_pos.avg_cost) + v_total + v_fee) / v_new_shares;
      update public.rpg_portfolios set shares=v_new_shares, avg_cost=v_new_avg, updated_at=now()
       where character_id=c.id and ticker=s.ticker;
    end if;
  else
    select * into v_pos from public.rpg_portfolios where character_id=c.id and ticker=s.ticker for update;
    if v_pos.character_id is null or v_pos.shares < v_shares then
      raise exception 'Saham yang dimiliki tidak cukup.';
    end if;
    if s.currency = 'IDR' then
      update public.rpg_characters set rupiah = rupiah + (v_total - v_fee)::bigint where id=c.id returning * into c;
      v_balance := c.rupiah;
    else
      update public.rpg_characters set usd = usd + (v_total - v_fee) where id=c.id returning * into c;
      v_balance := c.usd;
    end if;
    v_new_shares := v_pos.shares - v_shares;
    if v_new_shares = 0 then
      delete from public.rpg_portfolios where character_id=c.id and ticker=s.ticker;
    else
      update public.rpg_portfolios set shares=v_new_shares, updated_at=now()
       where character_id=c.id and ticker=s.ticker;
    end if;
  end if;

  insert into public.rpg_stock_orders(character_id, ticker, side, shares, price, fee, total, currency)
  values (c.id, s.ticker, v_side, v_shares, v_price, v_fee, v_total, s.currency);
  insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
  values (c.id, 'stock_' || v_side, s.currency,
          case when v_side='buy' then -(v_total + v_fee) else (v_total - v_fee) end,
          v_balance,
          jsonb_build_object('ticker', s.ticker, 'shares', v_shares, 'price', v_price, 'fee', v_fee));
  perform public.rpg_track_internal('stock_trade', s.ticker);

  return jsonb_build_object(
    'character', to_jsonb(c),
    'order', jsonb_build_object('ticker', s.ticker, 'side', v_side, 'shares', v_shares, 'price', v_price, 'fee', v_fee, 'total', v_total, 'currency', s.currency),
    'portfolio', coalesce((select jsonb_agg(to_jsonb(p)) from public.rpg_portfolios p where p.character_id=c.id and p.shares>0), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.rpg_trade_stock(text, text, integer) from public, anon;
grant execute on function public.rpg_trade_stock(text, text, integer) to authenticated;

create or replace function public.rpg_chat_send(p_room_id text, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_body text := btrim(coalesce(p_body, ''));
  v_max integer := 200;
  v_limit integer := 30;
  v_count integer;
  v_id bigint;
begin
  c := public.rpg_character();
  if c.muted_until is not null and c.muted_until > now() then
    raise exception 'Kamu sedang dibisukan sampai %.', c.muted_until;
  end if;
  if c.room_id <> p_room_id and not public.rpg_is_admin() then
    raise exception 'Kamu tidak berada di ruangan ini.';
  end if;
  select coalesce((value #>> '{}')::integer, 200) into v_max from public.rpg_config where key='max_chat_length';
  select coalesce((value #>> '{}')::integer, 30) into v_limit from public.rpg_config where key='daily_chat_limit';
  if char_length(v_body) < 1 or char_length(v_body) > v_max then
    raise exception 'Pesan harus 1-% karakter.', v_max;
  end if;
  select count(*) into v_count from public.rpg_chat_messages
   where character_id=c.id and created_at > now() - interval '24 hours';
  if v_count >= v_limit then raise exception 'Batas pesan harian tercapai.'; end if;
  insert into public.rpg_chat_messages(room_id, character_id, body)
  values (c.room_id, c.id, v_body) returning id into v_id;
  perform public.rpg_track_internal('chat', null);
  return jsonb_build_object(
    'id', v_id, 'room_id', c.room_id, 'body', v_body,
    'character_id', c.id, 'name', c.name, 'division_key', c.division_key,
    'created_at', now()
  );
end;
$$;

revoke all on function public.rpg_chat_send(text, text) from public, anon;
grant execute on function public.rpg_chat_send(text, text) to authenticated;

create or replace function public.rpg_chat_history(p_room_id text, p_limit integer default 40)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row_json order by created_at), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', m.id, 'room_id', m.room_id, 'body', m.body, 'kind', m.kind,
      'character_id', m.character_id, 'name', c.name,
      'division_key', c.division_key, 'created_at', m.created_at
    ) as row_json, m.created_at
    from public.rpg_chat_messages m
    join public.rpg_characters c on c.id = m.character_id
    where m.room_id = p_room_id and m.deleted_at is null and public.can_access_hub()
      and (public.rpg_is_admin() or p_room_id = (select room_id from public.rpg_characters where user_id = auth.uid()))
    order by m.created_at desc
    limit greatest(1, least(100, coalesce(p_limit, 40)))
  ) s;
$$;

revoke all on function public.rpg_chat_history(text, integer) from public, anon;
grant execute on function public.rpg_chat_history(text, integer) to authenticated;

create or replace function public.rpg_dm_send(p_recipient uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  r public.rpg_characters;
  v_body text := btrim(coalesce(p_body, ''));
  v_id bigint;
begin
  c := public.rpg_character();
  if c.muted_until is not null and c.muted_until > now() then
    raise exception 'Kamu sedang dibisukan.';
  end if;
  select * into r from public.rpg_characters where id = p_recipient;
  if r.id is null then raise exception 'Penerima tidak ditemukan.'; end if;
  if r.id = c.id then raise exception 'Tidak dapat mengirim pesan ke diri sendiri.'; end if;
  if char_length(v_body) < 1 or char_length(v_body) > 300 then
    raise exception 'Pesan harus 1-300 karakter.';
  end if;
  insert into public.rpg_private_messages(sender_id, recipient_id, body)
  values (c.id, r.id, v_body) returning id into v_id;
  return jsonb_build_object(
    'id', v_id, 'sender_id', c.id, 'recipient_id', r.id, 'body', v_body,
    'sender_name', c.name, 'recipient_name', r.name, 'created_at', now()
  );
end;
$$;

revoke all on function public.rpg_dm_send(uuid, text) from public, anon;
grant execute on function public.rpg_dm_send(uuid, text) to authenticated;

create or replace function public.rpg_dm_history(p_other uuid, p_limit integer default 60)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row_json order by created_at), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', m.id, 'sender_id', m.sender_id, 'recipient_id', m.recipient_id,
      'body', m.body, 'read_at', m.read_at, 'created_at', m.created_at,
      'sender_name', s.name, 'recipient_name', r.name
    ) as row_json, m.created_at
    from public.rpg_private_messages m
    join public.rpg_characters s on s.id = m.sender_id
    join public.rpg_characters r on r.id = m.recipient_id
    where m.deleted_at is null
      and public.can_access_hub()
      and (
        (m.sender_id = (select id from public.rpg_characters where user_id=auth.uid()) and m.recipient_id = p_other)
        or (m.recipient_id = (select id from public.rpg_characters where user_id=auth.uid()) and m.sender_id = p_other)
      )
    order by m.created_at desc
    limit greatest(1, least(100, coalesce(p_limit, 60)))
  ) s;
$$;

revoke all on function public.rpg_dm_history(uuid, integer) from public, anon;
grant execute on function public.rpg_dm_history(uuid, integer) to authenticated;

create or replace function public.rpg_mark_dm_read(p_other uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.rpg_private_messages
     set read_at = now()
   where recipient_id = (select id from public.rpg_characters where user_id=auth.uid())
     and sender_id = p_other
     and read_at is null;
$$;

revoke all on function public.rpg_mark_dm_read(uuid) from public, anon;
grant execute on function public.rpg_mark_dm_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Read RPCs: org chart, guild, leaderboards, directory
-- ---------------------------------------------------------------------------
create or replace function public.rpg_org_chart()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'positions', coalesce((select jsonb_agg(to_jsonb(p) order by p.rank desc, p.sort) from public.rpg_positions p where p.active), '[]'::jsonb),
    'divisions', coalesce((select jsonb_agg(to_jsonb(d) order by d.sort) from public.rpg_divisions d where d.active), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'character_id', c.id, 'name', c.name, 'division_key', c.division_key,
        'position_key', c.position_key, 'level', c.level, 'career_rank', c.career_rank,
        'appearance', c.appearance, 'active_title', c.active_title
      ) order by c.career_rank desc, c.level desc)
      from public.rpg_characters c
      where public.can_access_hub()
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.rpg_org_chart() from public, anon;
grant execute on function public.rpg_org_chart() to authenticated;

create or replace function public.rpg_leaderboard(p_kind text default 'level', p_limit integer default 20)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with ranked as (
    select c.id, c.name, c.division_key, c.appearance, c.level, c.xp,
           c.career_rank, c.career_xp, c.rupiah, c.usd, c.active_title,
           case lower(coalesce(p_kind,'level'))
             when 'wealth' then (c.rupiah + coalesce(c.usd,0) * coalesce((select rate from public.rpg_fx_rates where pair='USDIDR'),16000))::bigint
             when 'career' then c.career_xp::bigint
             else c.xp
           end as score
    from public.rpg_characters c
    where public.can_access_hub()
      and (c.banned_until is null or c.banned_until < now())
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'rank', rnk, 'character_id', id, 'name', name, 'division_key', division_key,
    'appearance', appearance, 'level', level, 'career_rank', career_rank,
    'active_title', active_title, 'score', score, 'rupiah', rupiah
  ) order by rnk), '[]'::jsonb)
  from (
    select *, row_number() over (order by
      case when lower(coalesce(p_kind,'level'))='career' then career_rank else 0 end desc,
      score desc, xp desc, name asc) as rnk
    from ranked
    order by score desc
    limit greatest(1, least(100, coalesce(p_limit,20)))
  ) t;
$$;

revoke all on function public.rpg_leaderboard(text, integer) from public, anon;
grant execute on function public.rpg_leaderboard(text, integer) to authenticated;

create or replace function public.rpg_guild_board()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id, 'key', g.key, 'name', g.name, 'color', g.color, 'emblem', g.emblem,
    'description', g.description, 'division_key', g.division_key,
    'members', (select count(*) from public.rpg_guild_members gm where gm.guild_id=g.id),
    'score', coalesce((select sum(c.level) from public.rpg_guild_members gm join public.rpg_characters c on c.id=gm.character_id where gm.guild_id=g.id),0)
  ) order by coalesce((select sum(c.level) from public.rpg_guild_members gm join public.rpg_characters c on c.id=gm.character_id where gm.guild_id=g.id),0) desc, g.name), '[]'::jsonb)
  from public.rpg_guilds g
  where public.can_access_hub();
$$;

revoke all on function public.rpg_guild_board() from public, anon;
grant execute on function public.rpg_guild_board() to authenticated;

create or replace function public.rpg_directory(p_query text default '', p_limit integer default 40)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row_json order by name), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'character_id', c.id, 'name', c.name, 'division_key', c.division_key,
      'position_key', c.position_key, 'level', c.level, 'career_rank', c.career_rank,
      'room_id', c.room_id, 'active_title', c.active_title, 'appearance', c.appearance
    ) as row_json, c.name
    from public.rpg_characters c
    where public.can_access_hub()
      and (
        btrim(coalesce(p_query,'')) = ''
        or c.name ilike '%' || btrim(p_query) || '%'
        or coalesce(c.division_key,'') ilike '%' || btrim(p_query) || '%'
        or coalesce((select title from public.rpg_positions p where p.key=c.position_key),'') ilike '%' || btrim(p_query) || '%'
      )
    limit greatest(1, least(100, coalesce(p_limit, 40)))
  ) s;
$$;

revoke all on function public.rpg_directory(text, integer) from public, anon;
grant execute on function public.rpg_directory(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Narrative actions and moderation
-- ---------------------------------------------------------------------------
create or replace function public.rpg_corporate_action(p_action text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_action text := lower(coalesce(p_action,''));
  v_note text := btrim(coalesce(p_note,''));
  v_grant jsonb;
begin
  c := public.rpg_character();
  if v_action not in ('board_meeting','monthly_review','project_approval','emergency','training','town_hall','sit_chair','sign_documents','motivational_speech') then
    raise exception 'Aksi korporat tidak dikenal.';
  end if;
  if v_action in ('town_hall','motivational_speech') and c.career_rank < 9 and not public.rpg_is_admin() then
    raise exception 'Hanya Dirut (fiktif) atau admin yang dapat memulai town hall.';
  end if;
  if v_action = 'town_hall' and not public.rpg_is_admin() and exists (
    select 1 from public.rpg_announcements
     where title = 'Town Hall Roadster'
       and created_at > now() - make_interval(secs => coalesce((select (value #>> '{}')::integer from public.rpg_config where key='town_hall_cooldown_seconds'), 900))
  ) then
    raise exception 'Town hall masih dalam jeda.';
  end if;
  if char_length(v_note) > 500 then raise exception 'Catatan maksimal 500 karakter.'; end if;

  insert into public.rpg_activity_log(character_id, guild_id, kind, message, meta)
  select c.id, gm.guild_id, 'corporate', c.name || ' melakukan ' || v_action || '.',
         jsonb_build_object('action', v_action, 'note', v_note)
    from public.rpg_guild_members gm where gm.character_id = c.id;

  if v_action = 'sit_chair' then
    perform public.rpg_track_internal('sit_chair', null);
  elsif v_action in ('board_meeting','monthly_review') then
    perform public.rpg_track_internal('interact', 'boardroom');
  elsif v_action in ('project_approval','emergency') then
    perform public.rpg_track_internal('interact', 'report');
  elsif v_action = 'training' then
    perform public.rpg_track_internal('interact', 'learn');
  end if;

  if v_action = 'town_hall' then
    insert into public.rpg_announcements(title, body, kind, active, pinned, created_by)
    values ('Town Hall Roadster', coalesce(nullif(v_note,''), 'Town hall fiktif dimulai.'), 'event', true, true, auth.uid());
  end if;

  return jsonb_build_object('ok', true, 'action', v_action);
end;
$$;

revoke all on function public.rpg_corporate_action(text, text) from public, anon;
grant execute on function public.rpg_corporate_action(text, text) to authenticated;

create or replace function public.rpg_report(p_target_type text, p_target_id text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_id bigint;
begin
  c := public.rpg_character();
  if char_length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Alasan laporan terlalu pendek.'; end if;
  if char_length(p_reason) > 500 then raise exception 'Alasan maksimal 500 karakter.'; end if;
  insert into public.rpg_reports(reporter_id, target_type, target_id, reason)
  values (c.id, coalesce(p_target_type,'message'), coalesce(p_target_id,''), p_reason)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.rpg_report(text, text, text) from public, anon;
grant execute on function public.rpg_report(text, text, text) to authenticated;

create or replace function public.rpg_moderate_delete_message(p_message_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rpg_assert_admin();
  update public.rpg_chat_messages set deleted_at = now(), deleted_by = auth.uid()
   where id = p_message_id and deleted_at is null;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'chat.delete', 'message', p_message_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.rpg_moderate_delete_message(bigint) from public, anon;
grant execute on function public.rpg_moderate_delete_message(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Admin control centre
-- ---------------------------------------------------------------------------
create or replace function public.rpg_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.rpg_assert_admin();
  return jsonb_build_object(
    'characters', (select count(*) from public.rpg_characters),
    'active7d', (select count(*) from public.rpg_characters where last_seen_at > now() - interval '7 days'),
    'total_rupiah', (select coalesce(sum(rupiah),0) from public.rpg_characters),
    'total_usd', (select coalesce(sum(usd),0) from public.rpg_characters),
    'total_jet', (select coalesce(sum(jet),0) from public.rpg_characters),
    'messages24h', (select count(*) from public.rpg_chat_messages where created_at > now() - interval '24 hours'),
    'open_reports', (select count(*) from public.rpg_reports where status='open'),
    'guilds', (select count(*) from public.rpg_guilds),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'action', a.action, 'target_type', a.target_type,
        'target_id', a.target_id, 'details', a.details, 'created_at', a.created_at,
        'actor', (select coalesce(display_name,email) from public.profiles where id=a.actor_id)
      ) order by a.created_at desc)
      from (select * from public.rpg_admin_audit order by created_at desc limit 30) a
    ), '[]'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'level', t.level, 'rupiah', t.rupiah) order by t.level desc) from (select c.name, c.level, c.rupiah from public.rpg_characters c order by c.level desc limit 8) t), '[]'::jsonb),
    'divisions', coalesce((select jsonb_agg(to_jsonb(d) order by d.sort) from public.rpg_divisions d), '[]'::jsonb),
    'positions', coalesce((select jsonb_agg(to_jsonb(p) order by p.rank) from public.rpg_positions p), '[]'::jsonb),
    'careerLevels', coalesce((select jsonb_agg(to_jsonb(p) order by p.rank) from public.rpg_positions p where p.active), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from public.rpg_events e), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.rpg_admin_overview() from public, anon;
grant execute on function public.rpg_admin_overview() to authenticated;

create or replace function public.rpg_admin_search_members(p_query text default '')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'character_id', c.id, 'user_id', c.user_id, 'name', c.name,
    'email', p.email, 'division_key', c.division_key, 'position_key', c.position_key,
    'level', c.level, 'career_rank', c.career_rank, 'rupiah', c.rupiah,
    'usd', c.usd, 'jet', c.jet, 'banned_until', c.banned_until,
    'muted_until', c.muted_until, 'created_at', c.created_at
  ) order by c.created_at desc), '[]'::jsonb)
  from public.rpg_characters c
  join public.profiles p on p.id = c.user_id
  where public.rpg_is_admin()
    and (
      btrim(coalesce(p_query,'')) = ''
      or c.name ilike '%' || btrim(p_query) || '%'
      or p.email ilike '%' || btrim(p_query) || '%'
    )
  limit 100;
$$;

revoke all on function public.rpg_admin_search_members(text) from public, anon;
grant execute on function public.rpg_admin_search_members(text) to authenticated;

create or replace function public.rpg_admin_set_currency(p_character uuid, p_currency text, p_amount numeric, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_currency text := upper(coalesce(p_currency,''));
  v_amount numeric := coalesce(p_amount,0);
begin
  perform public.rpg_assert_admin();
  if v_currency not in ('IDR','USD','JET') then raise exception 'Mata uang tidak valid.'; end if;
  if v_amount < 0 then raise exception 'Nominal tidak valid.'; end if;
  if v_currency='IDR' then
    update public.rpg_characters set rupiah = v_amount::bigint where id=p_character returning * into c;
  elsif v_currency='USD' then
    update public.rpg_characters set usd = v_amount where id=p_character returning * into c;
  else
    update public.rpg_characters set jet = v_amount::integer where id=p_character returning * into c;
  end if;
  if c.id is null then raise exception 'Karakter tidak ditemukan.'; end if;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'economy.set', 'character', c.id::text,
          jsonb_build_object('currency', v_currency, 'amount', v_amount, 'reason', p_reason));
  insert into public.rpg_transactions(character_id, kind, currency, amount, balance_after, meta)
  values (c.id, 'admin_adjustment', v_currency, v_amount,
          case v_currency when 'IDR' then c.rupiah when 'USD' then c.usd else c.jet end,
          jsonb_build_object('by', auth.uid(), 'reason', p_reason));
  return to_jsonb(c);
end;
$$;

revoke all on function public.rpg_admin_set_currency(uuid, text, numeric, text) from public, anon;
grant execute on function public.rpg_admin_set_currency(uuid, text, numeric, text) to authenticated;

create or replace function public.rpg_admin_set_rank(p_character uuid, p_rank integer, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
  v_key text;
  v_title text;
begin
  perform public.rpg_assert_admin();
  if p_rank < 1 or p_rank > 99 then raise exception 'Rank tidak valid.'; end if;
  select key, title into v_key, v_title from public.rpg_positions where rank=p_rank and active limit 1;
  update public.rpg_characters
     set career_rank = p_rank,
         position_key = coalesce(v_key, position_key),
         position_locked = true
   where id=p_character returning * into c;
  if c.id is null then raise exception 'Karakter tidak ditemukan.'; end if;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'career.set_rank', 'character', c.id::text,
          jsonb_build_object('rank', p_rank, 'position', v_key, 'title', v_title, 'reason', p_reason));
  return to_jsonb(c);
end;
$$;

revoke all on function public.rpg_admin_set_rank(uuid, integer, text) from public, anon;
grant execute on function public.rpg_admin_set_rank(uuid, integer, text) to authenticated;

create or replace function public.rpg_admin_ban(p_character uuid, p_until timestamptz, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
begin
  perform public.rpg_assert_admin();
  update public.rpg_characters set banned_until = p_until, ban_reason = coalesce(p_reason,'')
   where id=p_character returning * into c;
  if c.id is null then raise exception 'Karakter tidak ditemukan.'; end if;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'moderation.ban', 'character', c.id::text,
          jsonb_build_object('until', p_until, 'reason', p_reason));
  return to_jsonb(c);
end;
$$;

revoke all on function public.rpg_admin_ban(uuid, timestamptz, text) from public, anon;
grant execute on function public.rpg_admin_ban(uuid, timestamptz, text) to authenticated;

create or replace function public.rpg_admin_set_config(p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rpg_assert_admin();
  insert into public.rpg_config(key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value=excluded.value, updated_at=now();
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'config.set', 'config', p_key, jsonb_build_object('value', p_value));
  return jsonb_build_object('ok', true, 'key', p_key, 'value', p_value);
end;
$$;

revoke all on function public.rpg_admin_set_config(text, jsonb) from public, anon;
grant execute on function public.rpg_admin_set_config(text, jsonb) to authenticated;

create or replace function public.rpg_admin_upsert_division(p_key text, p_name text, p_description text default '', p_color text default '#2d6ba8', p_active boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.rpg_divisions;
begin
  perform public.rpg_assert_admin();
  insert into public.rpg_divisions(key, name, description, color, active)
  values (p_key, p_name, p_description, p_color, p_active)
  on conflict (key) do update
    set name=excluded.name, description=excluded.description, color=excluded.color, active=excluded.active
  returning * into d;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'division.upsert', 'division', p_key, to_jsonb(d));
  return to_jsonb(d);
end;
$$;

revoke all on function public.rpg_admin_upsert_division(text, text, text, text, boolean) from public, anon;
grant execute on function public.rpg_admin_upsert_division(text, text, text, text, boolean) to authenticated;

create or replace function public.rpg_admin_upsert_position(
  p_key text, p_title text, p_rank integer, p_parent text default null,
  p_career_xp integer default 0, p_perks jsonb default '[]'::jsonb, p_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.rpg_positions;
begin
  perform public.rpg_assert_admin();
  insert into public.rpg_positions(key, title, rank, parent_key, career_xp, perks, active)
  values (p_key, p_title, p_rank, p_parent, p_career_xp, coalesce(p_perks,'[]'::jsonb), p_active)
  on conflict (key) do update
    set title=excluded.title, rank=excluded.rank, parent_key=excluded.parent_key,
        career_xp=excluded.career_xp, perks=excluded.perks, active=excluded.active
  returning * into p;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'position.upsert', 'position', p_key, to_jsonb(p));
  return to_jsonb(p);
end;
$$;

revoke all on function public.rpg_admin_upsert_position(text, text, integer, text, integer, jsonb, boolean) from public, anon;
grant execute on function public.rpg_admin_upsert_position(text, text, integer, text, integer, jsonb, boolean) to authenticated;

create or replace function public.rpg_admin_announce(p_title text, p_body text, p_kind text default 'info', p_pinned boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rpg_announcements;
begin
  perform public.rpg_assert_admin();
  insert into public.rpg_announcements(title, body, kind, pinned, created_by)
  values (p_title, p_body, coalesce(p_kind,'info'), coalesce(p_pinned,false), auth.uid())
  returning * into a;
  insert into public.rpg_admin_audit(actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'announcement.create', 'announcement', a.id::text, to_jsonb(a));
  return to_jsonb(a);
end;
$$;

revoke all on function public.rpg_admin_announce(text, text, text, boolean) from public, anon;
grant execute on function public.rpg_admin_announce(text, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 12b. Fictional market ticker
-- ---------------------------------------------------------------------------
create or replace function public.rpg_set_title(p_title_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rpg_characters;
begin
  c := public.rpg_character();
  if not exists (select 1 from public.rpg_character_titles where character_id=c.id and title_key=p_title_key) then
    raise exception 'Title belum dimiliki.';
  end if;
  update public.rpg_characters set active_title=p_title_key where id=c.id returning * into c;
  return to_jsonb(c);
end;
$$;

revoke all on function public.rpg_set_title(text) from public, anon;
grant execute on function public.rpg_set_title(text) to authenticated;
grant execute on function public.rpg_daily_status() to authenticated;
grant execute on function public.rpg_daily_spin() to authenticated;

create or replace function public.rpg_sync_fx_rate(p_rate numeric, p_source text default 'open.er-api.com')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.rpg_fx_rates;
  v_rate numeric := round(coalesce(p_rate, 0), 2);
  v_source text := left(coalesce(nullif(btrim(p_source), ''), 'open.er-api.com'), 80);
begin
  perform public.rpg_character();
  if v_rate < 10000 or v_rate > 25000 then
    raise exception 'Kurs di luar batas wajar.';
  end if;
  select * into f from public.rpg_fx_rates where pair = 'USDIDR' for update;
  if f.pair is null then
    insert into public.rpg_fx_rates(pair, rate, source, updated_at)
    values ('USDIDR', v_rate, v_source, now())
    returning * into f;
    return to_jsonb(f);
  end if;
  if f.updated_at > now() - interval '5 minutes' and f.source <> 'game' and not public.rpg_is_admin() then
    return to_jsonb(f);
  end if;
  update public.rpg_fx_rates
     set rate = v_rate, source = v_source, updated_at = now()
   where pair = 'USDIDR'
   returning * into f;
  return to_jsonb(f);
end;
$$;

revoke all on function public.rpg_sync_fx_rate(numeric, text) from public, anon;
grant execute on function public.rpg_sync_fx_rate(numeric, text) to authenticated;

create or replace function public.rpg_market_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'stocks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ticker', s.ticker, 'name', s.name, 'currency', s.currency,
        'sector', s.sector, 'price', sp.price, 'previous_price', sp.previous_price,
        'change_pct', sp.change_pct, 'updated_at', sp.updated_at,
        'history', coalesce((
          select jsonb_agg(h.price order by h.recorded_at)
          from (select price, recorded_at from public.rpg_stock_history
                where ticker=s.ticker order by recorded_at desc limit 24) h
        ), '[]'::jsonb)
      ) order by s.ticker)
      from public.rpg_stocks s join public.rpg_stock_prices sp on sp.ticker=s.ticker
      where s.active
    ), '[]'::jsonb),
    'fx', (select to_jsonb(f) from public.rpg_fx_rates f where f.pair='USDIDR'),
    'serverTime', now()
  );
$$;

revoke all on function public.rpg_market_snapshot() from public, anon;
grant execute on function public.rpg_market_snapshot() to authenticated;

create or replace function public.rpg_tick_market()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_old numeric;
  v_new numeric;
  v_change numeric;
begin
  for r in
    select s.ticker, s.volatility, p.price
      from public.rpg_stocks s join public.rpg_stock_prices p on p.ticker=s.ticker
     where s.active
  loop
    v_old := r.price;
    v_new := greatest(0.01, round(v_old * (1 + r.volatility * (random() * 2 - 1)), 4));
    v_change := round(((v_new - v_old) / v_old) * 100, 4);
    update public.rpg_stock_prices
       set price = v_new, previous_price = v_old, change_pct = v_change, updated_at = now()
     where ticker = r.ticker;
    insert into public.rpg_stock_history(ticker, price) values (r.ticker, v_new);
  end loop;
  delete from public.rpg_stock_history where recorded_at < now() - interval '30 days';
  return public.rpg_market_snapshot();
end;
$$;

revoke all on function public.rpg_tick_market() from public, anon, authenticated;

create or replace function public.rpg_market_refresh()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last timestamptz;
begin
  perform public.rpg_assert_member();
  select max(updated_at) into v_last from public.rpg_stock_prices;
  if v_last is null or v_last < now() - interval '45 seconds' then
    if pg_try_advisory_xact_lock(91741) then
      perform public.rpg_tick_market();
    end if;
  end if;
  return public.rpg_market_snapshot();
end;
$$;

revoke all on function public.rpg_market_refresh() from public, anon;
grant execute on function public.rpg_market_refresh() to authenticated;
grant execute on function public.rpg_sync_fx_rate(numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 13. Seeds
-- ---------------------------------------------------------------------------
insert into public.rpg_config (key, value, description) values
  ('starting_rupiah', '200000'::jsonb, 'Saldo Rupiah awal (fiktif)'),
  ('starting_usd', '0'::jsonb, 'Saldo USD awal (fiktif)'),
  ('starting_jet', '25'::jsonb, 'JET Coins awal'),
  ('exchange_spread_bps', '150'::jsonb, 'Spread kurs Rupiah/USD dalam basis poin'),
  ('trade_fee_bps', '25'::jsonb, 'Biaya transaksi saham dalam basis poin'),
  ('daily_chat_limit', '30'::jsonb, 'Batas pesan chat per 24 jam'),
  ('max_chat_length', '200'::jsonb, 'Panjang maksimal chat'),
  ('max_exchange_rupiah', '10000000'::jsonb, 'Maksimal Rupiah per penukaran'),
  ('max_exchange_usd', '1000'::jsonb, 'Maksimal USD per penukaran'),
  ('town_hall_cooldown_seconds', '900'::jsonb, 'Jeda town hall'),
  ('career_auto_promote', 'true'::jsonb, 'Promosi jabatan fiktif otomatis dari Career XP'),
  ('stocks_enabled', 'true'::jsonb, 'Aktifkan pasar saham fiktif')
on conflict (key) do update set value = excluded.value, description = excluded.description;

insert into public.rpg_divisions (key, name, description, color, emblem, sort) values
  ('bisnis', 'Bisnis', 'Strategi bisnis dan pertumbuhan Roadster.', '#2f6fb0', 'ui/icons/division_bisnis.png', 10),
  ('bisnis-support', 'Bisnis Support', 'Dukungan operasional dan layanan internal.', '#3f7a9a', 'ui/icons/division_bisnis-support.png', 20),
  ('finance', 'Finance', 'Keuangan, anggaran, dan analisis.', '#4b8a5a', 'ui/icons/division_finance.png', 30),
  ('risk', 'RISK', 'Risiko, kepatuhan, dan tata kelola.', '#a4633f', 'ui/icons/division_risk.png', 40),
  ('it', 'IT', 'Teknologi, data, dan sistem digital.', '#5a5aa8', 'ui/icons/division_it.png', 50),
  ('operation', 'Operation', 'Operasi jalan tol dan layanan.', '#b08a2f', 'ui/icons/division_operation.png', 60),
  ('engineering', 'Engineering', 'Teknik, konstruksi, dan pemeliharaan.', '#7a5a3f', 'ui/icons/division_engineering.png', 70),
  ('hukum', 'Hukum', 'Legal, kontrak, dan kepatuhan.', '#8a4a5a', 'ui/icons/division_hukum.png', 80),
  ('marcomm', 'Marcomm', 'Komunikasi, brand, dan hubungan masyarakat.', '#b05a7a', 'ui/icons/division_marcomm.png', 90),
  ('central', 'Roadster Central', 'Rumah bagi Roadster yang belum terhubung ke divisi.', '#2d6ba8', 'ui/icons/division_central.png', 100)
on conflict (key) do update
  set name=excluded.name, description=excluded.description, color=excluded.color,
      emblem=excluded.emblem, sort=excluded.sort, active=true;

insert into public.rpg_positions (key, title, rank, parent_key, career_xp, perks, sort) values
  ('intern', 'Intern / Roadster Trainee', 1, null, 0, '["Akses plaza","Emote dasar"]'::jsonb, 10),
  ('staff', 'Staff', 2, 'intern', 100, '["Akses guild hall","Seragam staff"]'::jsonb, 20),
  ('section_head', 'Section Head / Kepala Bagian', 3, 'staff', 300, '["Badge divisi","Quest divisi"]'::jsonb, 30),
  ('assistant_manager', 'Assistant Manager', 4, 'section_head', 700, '["Akses lounge eksekutif"]'::jsonb, 40),
  ('manager', 'Manager', 5, 'assistant_manager', 1500, '["Akses Executive Floor","Rapat direksi"]'::jsonb, 50),
  ('general_manager', 'General Manager', 6, 'manager', 3000, '["Podium town hall (undangan)"]'::jsonb, 60),
  ('senior_general_manager', 'Senior General Manager', 7, 'general_manager', 6000, '["Badge eksekutif"]'::jsonb, 70),
  ('director', 'Direktur', 8, 'senior_general_manager', 10000, '["Akses kantor Dirut","Executive Suit"]'::jsonb, 80),
  ('dirut', 'Direktur Utama', 9, 'director', 20000, '["Kursi Dirut","Town hall","Entrance effect"]'::jsonb, 90)
on conflict (key) do update
  set title=excluded.title, rank=excluded.rank, parent_key=excluded.parent_key,
      career_xp=excluded.career_xp, perks=excluded.perks, sort=excluded.sort, active=true;

insert into public.rpg_rooms (id, name, subtitle, kind, min_rank, sort) values
  ('plaza', 'Jetro Plaza', 'Jasa Marga Headquarters', 'public', 1, 10),
  ('academy', 'Training Academy', 'Roadster Learning Center', 'public', 1, 20),
  ('guild', 'Guild Hall', 'Divisi Roadster', 'public', 1, 30),
  ('shopping', 'Shopping District', 'Roadster Boutique', 'public', 1, 40),
  ('arcade', 'Arcade', 'Roadster Game Corner', 'public', 1, 50),
  ('legends', 'Hall of Legends', 'Roadster Memory Archive', 'public', 1, 60),
  ('hq_lobby', 'HQ Lobby', 'Lantai Dasar Jasa Marga', 'public', 1, 70),
  ('executive', 'Executive Floor', 'Direksi & Boardroom', 'executive', 5, 80),
  ('dirut', 'Dirut Office', 'The Final Boss Room', 'executive', 8, 90)
on conflict (id) do update
  set name=excluded.name, subtitle=excluded.subtitle, kind=excluded.kind,
      min_rank=excluded.min_rank, sort=excluded.sort, active=true;

insert into public.rpg_stocks (ticker, name, currency, base_price, volatility, sector) values
  ('RDSR', 'Roadster Mobility', 'IDR', 1250, 0.022, 'Transportasi'),
  ('JMTR', 'Jasa Marga Tollways', 'IDR', 4800, 0.012, 'Infrastruktur'),
  ('TRLB', 'TollRail Nusantara', 'IDR', 920, 0.028, 'Infrastruktur'),
  ('NUSA', 'Nusantara Infra', 'IDR', 2100, 0.018, 'Konstruksi'),
  ('ARCD', 'ArcadeWorks', 'USD', 12.50, 0.035, 'Hiburan'),
  ('KOPI', 'Roadster Coffee Co.', 'USD', 8.40, 0.028, 'Konsumen'),
  ('PIXL', 'PixelForge Studio', 'USD', 24.00, 0.040, 'Teknologi'),
  ('EVNT', 'EventSphere', 'USD', 5.60, 0.050, 'Event')
on conflict (ticker) do update
  set name=excluded.name, currency=excluded.currency, base_price=excluded.base_price,
      volatility=excluded.volatility, sector=excluded.sector, active=true;

insert into public.rpg_stock_prices (ticker, price, previous_price, change_pct)
select ticker, base_price, base_price, 0 from public.rpg_stocks
on conflict (ticker) do nothing;

insert into public.rpg_fx_rates (pair, rate, source) values
  ('USDIDR', 16000, 'game')
on conflict (pair) do nothing;

insert into public.rpg_titles (key, name, description, requirement) values
  ('fresh_grad', 'Fresh Grad', 'Baru saja masuk JETRO CITY.', '{"rank":1}'::jsonb),
  ('roadster', 'Roadster', 'Sudah menemukan jalan pulang.', '{"rank":2}'::jsonb),
  ('team_player', 'Team Player', 'Tiga quest kolaboratif selesai.', '{"metric":"group_quests","value":3}'::jsonb),
  ('market_wolf', 'Market Wolf', 'Sepuluh transaksi pasar fiktif.', '{"metric":"stock_trades","value":10}'::jsonb),
  ('career_climber', 'Career Climber', 'Mencapai jabatan Manager fiktif.', '{"rank":5}'::jsonb),
  ('the_final_boss', 'The Final Boss', 'Duduk di kursi Direktur Utama.', '{"metric":"sat_dirut_chair","value":1}'::jsonb),
  ('corporate_legend', 'Corporate Legend', 'Mencapai jenjang Direktur Utama.', '{"rank":9}'::jsonb)
on conflict (key) do update
  set name=excluded.name, description=excluded.description, requirement=excluded.requirement, active=true;

-- Generated from assets/jetro-rpg/content.json by scripts/generate_rpg_assets.py.
-- Items
insert into public.rpg_items (id, name, description, slot, sheet, tintable, default_color, colors, rarity, price, currency, unlock_level, career_rank, collection, active, sort) values
  ('face_classic', 'Classic Face', 'Mata dan senyum yang ramah.', 'face', 'face_classic', false, '', '[]'::jsonb, 'common', 0, 'IDR', 1, 1, 'starter', true, 10),
  ('face_round', 'Round Eyes', 'Tatapan bulat yang penuh rasa ingin tahu.', 'face', 'face_round', false, '', '[]'::jsonb, 'common', 12000, 'IDR', 1, 1, 'basic', true, 20),
  ('face_sleepy', 'Sleepy Eyes', 'Untuk yang baru bangun tapi tetap rapi.', 'face', 'face_sleepy', false, '', '[]'::jsonb, 'uncommon', 14000, 'IDR', 2, 1, 'basic', true, 30),
  ('face_sharp', 'Sharp Eyes', 'Fokus, tajam, siap rapat.', 'face', 'face_sharp', false, '', '[]'::jsonb, 'uncommon', 16000, 'IDR', 3, 2, 'basic', true, 40),
  ('face_friendly', 'Friendly Face', 'Senyum hangat khas Roadster.', 'face', 'face_friendly', false, '', '[]'::jsonb, 'common', 12000, 'IDR', 1, 1, 'basic', true, 50),
  ('face_freckles', 'Freckles', 'Bintik kecil yang bikin unik.', 'face', 'face_freckles', false, '', '[]'::jsonb, 'rare', 18000, 'IDR', 4, 2, 'basic', true, 60),
  ('hair_short', 'Short Crop', 'Potongan pendek sederhana.', 'hair', 'hair_short', true, 'dark_brown', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'common', 0, 'IDR', 1, 1, 'starter', true, 70),
  ('hair_long', 'Long Hair', 'Rambut panjang yang jatuh di bahu.', 'hair', 'hair_long', true, 'brown', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'common', 25000, 'IDR', 1, 1, 'basic', true, 80),
  ('hair_curly', 'Curly', 'Keriting lembut dengan volume.', 'hair', 'hair_curly', true, 'black', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'uncommon', 30000, 'IDR', 2, 1, 'basic', true, 90),
  ('hair_wavy', 'Wavy', 'Gelombang santai di ujung.', 'hair', 'hair_wavy', true, 'auburn', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'uncommon', 28000, 'IDR', 2, 1, 'basic', true, 100),
  ('hair_ponytail', 'Ponytail', 'Ekor kuda rapi untuk hari sibuk.', 'hair', 'hair_ponytail', true, 'dark_brown', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'rare', 35000, 'IDR', 3, 2, 'basic', true, 110),
  ('hair_bob', 'Bob Cut', 'Rapi dan modern.', 'hair', 'hair_bob', true, 'black', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'uncommon', 30000, 'IDR', 2, 1, 'basic', true, 120),
  ('hair_spiky', 'Spiky', 'Sedikit rebel, tetap sopan.', 'hair', 'hair_spiky', true, 'brown', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'rare', 32000, 'IDR', 3, 2, 'basic', true, 130),
  ('hair_buzz', 'Buzz Cut', 'Praktis dan cuaca-friendly.', 'hair', 'hair_buzz', true, 'black', '["black", "dark_brown", "brown", "auburn", "blonde", "silver", "blue", "pink"]'::jsonb, 'common', 15000, 'IDR', 1, 1, 'basic', true, 140),
  ('top_tshirt', 'Daily Tee', 'Kaos katun untuk hari santai.', 'top', 'top_tshirt', true, 'white', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 0, 'IDR', 1, 1, 'starter', true, 150),
  ('top_hoodie', 'Hoodie', 'Nyaman, hangat, dan sedikit misterius.', 'top', 'top_hoodie', true, 'navy', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 45000, 'IDR', 1, 1, 'casual', true, 160),
  ('top_jacket', 'Bomber Jacket', 'Jaket ringan untuk jalan sore.', 'top', 'top_jacket', true, 'black', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 70000, 'IDR', 3, 2, 'casual', true, 170),
  ('top_formal', 'Formal Shirt', 'Kemeja rapi dengan kancing.', 'top', 'top_formal', true, 'white', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 60000, 'IDR', 2, 2, 'corporate', true, 180),
  ('top_sweater', 'Sweater', 'Rajutan nyaman untuk ruang ber-AC.', 'top', 'top_sweater', true, 'green', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 55000, 'IDR', 2, 2, 'casual', true, 190),
  ('top_sport', 'Sport Jersey', 'Untuk yang semangat bergerak.', 'top', 'top_sport', true, 'blue', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 40000, 'IDR', 1, 1, 'casual', true, 200),
  ('top_polo', 'Polo Shirt', 'Sopan tapi tidak kaku.', 'top', 'top_polo', true, 'green', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 50000, 'IDR', 2, 2, 'corporate', true, 210),
  ('top_uniform', 'Roadster Uniform', 'Seragam biru-kuning JETRO Roadster.', 'top', 'top_uniform', false, '', '[]'::jsonb, 'rare', 0, 'IDR', 1, 1, 'starter', true, 220),
  ('top_executive', 'Executive Suit', 'Jas direksi dengan pin emas. Hanya untuk jenjang eksekutif.', 'top', 'top_executive', false, '', '[]'::jsonb, 'legendary', 0, 'IDR', 30, 8, 'executive', true, 230),
  ('bottom_jeans', 'Denim Jeans', 'Klasik, kuat, dan serbaguna.', 'bottom', 'bottom_jeans', true, 'navy', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 0, 'IDR', 1, 1, 'starter', true, 240),
  ('bottom_trousers', 'Trousers', 'Celana rapi untuk kerja.', 'bottom', 'bottom_trousers', true, 'black', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 32000, 'IDR', 1, 1, 'corporate', true, 250),
  ('bottom_shorts', 'Shorts', 'Santai untuk hari panas.', 'bottom', 'bottom_shorts', true, 'green', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 25000, 'IDR', 1, 1, 'casual', true, 260),
  ('bottom_skirt', 'Pleated Skirt', 'Lipit rapi dan nyaman.', 'bottom', 'bottom_skirt', true, 'navy', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 34000, 'IDR', 2, 1, 'casual', true, 270),
  ('bottom_formal', 'Formal Pants', 'Untuk rapat yang tidak terlalu formal.', 'bottom', 'bottom_formal', true, 'black', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 45000, 'IDR', 3, 2, 'corporate', true, 280),
  ('shoes_sneakers', 'Sneakers', 'Untuk jalan jauh di plaza.', 'shoes', 'shoes_sneakers', true, 'white', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 0, 'IDR', 1, 1, 'starter', true, 290),
  ('shoes_formal', 'Formal Shoes', 'Kilau sopan untuk lobby eksekutif.', 'shoes', 'shoes_formal', true, 'black', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 36000, 'IDR', 2, 2, 'corporate', true, 300),
  ('shoes_boots', 'Boots', 'Tahan cuaca dan sedikit bergaya.', 'shoes', 'shoes_boots', true, 'brown', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'rare', 48000, 'IDR', 3, 2, 'casual', true, 310),
  ('shoes_sandals', 'Sandals', 'Santai maksimal.', 'shoes', 'shoes_sandals', true, 'tan', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 18000, 'IDR', 1, 1, 'casual', true, 320),
  ('hat_cap', 'Roadster Cap', 'Topi biru dengan semangat jalan tol.', 'hat', 'hat_cap', true, 'blue', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 25000, 'IDR', 1, 1, 'accessory', true, 330),
  ('hat_beanie', 'Beanie', 'Hangat di ruang meeting yang dingin.', 'hat', 'hat_beanie', true, 'red', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 28000, 'IDR', 1, 1, 'accessory', true, 340),
  ('hat_bucket', 'Bucket Hat', 'Untuk hari santai di plaza.', 'hat', 'hat_bucket', true, 'green', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 30000, 'IDR', 2, 1, 'accessory', true, 350),
  ('hat_visor', 'Visor', 'Ringan dan sporty.', 'hat', 'hat_visor', true, 'white', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 22000, 'IDR', 1, 1, 'accessory', true, 360),
  ('face_acc_glasses', 'Round Glasses', 'Intelektual dan ramah.', 'face_acc', 'face_acc_glasses', false, '', '[]'::jsonb, 'common', 18000, 'IDR', 1, 1, 'accessory', true, 370),
  ('face_acc_sunglasses', 'Sunglasses', 'Untuk tampil tanpa banyak bicara.', 'face_acc', 'face_acc_sunglasses', false, '', '[]'::jsonb, 'rare', 26000, 'IDR', 3, 2, 'accessory', true, 380),
  ('face_acc_mask', 'Face Mask', 'Tetap sopan dan sedikit misterius.', 'face_acc', 'face_acc_mask', false, '', '[]'::jsonb, 'common', 15000, 'IDR', 1, 1, 'accessory', true, 390),
  ('back_backpack', 'Commuter Backpack', 'Muat laptop, botol, dan harapan.', 'back', 'back_backpack', true, 'black', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'common', 42000, 'IDR', 1, 1, 'accessory', true, 400),
  ('back_satchel', 'Toll-Road Satchel', 'Tas kecil untuk perjalanan singkat.', 'back', 'back_satchel', true, 'brown', '["white", "navy", "blue", "gold", "red", "green", "purple", "black"]'::jsonb, 'uncommon', 38000, 'IDR', 2, 2, 'accessory', true, 410),
  ('back_jetpack', 'Jetro Jetpack', 'Efek roket kosmetik. Tidak untuk terbang beneran.', 'back', 'back_jetpack', false, '', '[]'::jsonb, 'epic', 150, 'JET', 5, 3, 'special', true, 420),
  ('effect_sparkle', 'Sparkle Aura', 'Partikel bintang di sekitar karakter.', 'effect', null, false, '', '[]'::jsonb, 'rare', 250000, 'IDR', 4, 2, 'special', true, 430),
  ('effect_levelup', 'Level Up Halo', 'Halo emas saat kamu naik level.', 'effect', null, false, '', '[]'::jsonb, 'epic', 400000, 'IDR', 8, 4, 'special', true, 440)
on conflict (id) do update set name=excluded.name, description=excluded.description, slot=excluded.slot, sheet=excluded.sheet, tintable=excluded.tintable, default_color=excluded.default_color, colors=excluded.colors, rarity=excluded.rarity, price=excluded.price, currency=excluded.currency, unlock_level=excluded.unlock_level, career_rank=excluded.career_rank, collection=excluded.collection, active=excluded.active, sort=excluded.sort;

-- Quests
insert into public.rpg_quests (id, title, description, category, difficulty, goal_key, goal_target, reward_xp, reward_rupiah, reward_jet, career_xp, auto_approve, period, sort, active) values
  ('main_first_steps', 'Langkah Pertama', 'Masuk ke JETRO CITY dan hadir di Jetro Plaza.', 'main', 'easy', 'visit:plaza', 1, 50, 300, 2, 25, true, 'once', 10, true),
  ('main_hq_info', 'Mengenal Jasa Marga', 'Baca informasi di Kantor Pusat Jasa Marga.', 'main', 'easy', 'interact:hq_info', 1, 30, 250, 1, 20, true, 'once', 20, true),
  ('main_lobby', 'Masuk ke Lobby', 'Masuk ke lobby Kantor Pusat dan lihat struktur organisasi.', 'main', 'easy', 'visit:hq_lobby', 1, 40, 300, 1, 25, true, 'once', 30, true),
  ('main_meet_dirut', 'Bertemu Sang Dirut', 'Masuk ke kantor Direktur Utama. Butuh akses eksekutif.', 'main', 'hard', 'visit:dirut', 1, 100, 1000, 5, 80, true, 'once', 40, true),
  ('side_learn', 'Belajar di Academy', 'Gunakan terminal atau papan tulis di Training Academy.', 'side', 'easy', 'interact:learn', 1, 30, 200, 1, 15, true, 'once', 50, true),
  ('side_guild', 'Kunjungi Guild Hall', 'Datang ke Guild Hall divisi Roadster.', 'side', 'easy', 'visit:guild', 1, 30, 250, 1, 20, true, 'once', 60, true),
  ('side_shopping', 'Jelajah Butik', 'Kunjungi Shopping District.', 'side', 'easy', 'visit:shopping', 1, 25, 200, 1, 15, true, 'once', 70, true),
  ('side_arcade', 'Mampir Arcade', 'Kunjungi Arcade dan lihat papan skor.', 'side', 'easy', 'visit:arcade', 1, 25, 200, 1, 15, true, 'once', 80, true),
  ('side_fashion', 'Fashion Pertama', 'Beli satu item kosmetik dari butik.', 'side', 'easy', 'buy_item', 1, 40, 250, 2, 20, true, 'once', 90, true),
  ('side_exchange', 'Kenali Kurs', 'Tukar Rupiah ke USD di Jetro Exchange.', 'side', 'easy', 'exchange', 1, 35, 200, 1, 20, true, 'once', 100, true),
  ('side_market', 'Saham Pertama', 'Beli satu saham fiktif di Jetro Exchange.', 'side', 'easy', 'stock_trade', 1, 45, 300, 2, 25, true, 'once', 110, true),
  ('corp_boardroom', 'Rapat Perdana', 'Ikuti simulasi rapat di Executive Boardroom.', 'group', 'normal', 'interact:boardroom', 1, 60, 500, 3, 60, true, 'once', 120, true),
  ('corp_review', 'Tinjau Performa', 'Lihat laporan performa fiktif di lantai eksekutif.', 'group', 'easy', 'interact:report', 1, 35, 300, 1, 35, true, 'once', 130, true),
  ('secret_chair', 'Kursi Sang Bos', 'Duduk di kursi Direktur Utama. Hanya legenda yang berani.', 'secret', 'hard', 'sit_chair', 1, 150, 1500, 10, 120, true, 'once', 140, true),
  ('daily_checkin', 'Check-in Plaza', 'Hadir di Jetro Plaza hari ini.', 'daily', 'easy', 'visit:plaza', 1, 20, 150, 1, 10, true, 'daily', 200, true),
  ('daily_social', 'Sapa Roadster', 'Kirim satu pesan di chat lokal.', 'daily', 'easy', 'chat', 1, 20, 100, 1, 10, true, 'daily', 210, true),
  ('daily_emote', 'Ekspresikan Diri', 'Gunakan emote tiga kali.', 'daily', 'easy', 'emote', 3, 20, 120, 1, 10, true, 'daily', 220, true),
  ('daily_explore', 'Jalan-Jalan', 'Kunjungi dua ruangan berbeda hari ini.', 'daily', 'normal', 'visit_rooms', 2, 30, 200, 1, 15, true, 'daily', 230, true),
  ('daily_learn', 'Belajar Hari Ini', 'Interaksi dengan materi di Training Academy.', 'daily', 'easy', 'interact:learn', 1, 25, 180, 1, 10, true, 'daily', 240, true),
  ('weekly_explorer', 'Penjelajah Kota', 'Kunjungi keenam area utama JETRO CITY minggu ini.', 'weekly', 'hard', 'visit_rooms', 6, 120, 1200, 8, 80, true, 'weekly', 300, true),
  ('weekly_social', 'Social Butterfly', 'Kirim sepuluh pesan chat minggu ini.', 'weekly', 'normal', 'chat', 10, 80, 700, 5, 50, true, 'weekly', 310, true),
  ('weekly_quests', 'Quest Hunter', 'Selesaikan lima quest minggu ini.', 'weekly', 'normal', 'quest_complete', 5, 100, 1000, 6, 60, true, 'weekly', 320, true),
  ('weekly_style', 'Koleksi Gaya', 'Miliki tiga item kosmetik minggu ini.', 'weekly', 'normal', 'outfit', 3, 70, 600, 4, 40, true, 'weekly', 330, true),
  ('event_roadster_day', 'Roadster Day', 'Ikuti event komunitas Roadster yang sedang berlangsung.', 'event', 'normal', 'event', 1, 50, 500, 3, 30, true, 'once', 400, true)
on conflict (id) do update set title=excluded.title, description=excluded.description, category=excluded.category, difficulty=excluded.difficulty, goal_key=excluded.goal_key, goal_target=excluded.goal_target, reward_xp=excluded.reward_xp, reward_rupiah=excluded.reward_rupiah, reward_jet=excluded.reward_jet, career_xp=excluded.career_xp, auto_approve=excluded.auto_approve, period=excluded.period, sort=excluded.sort, active=excluded.active;

-- Achievements
insert into public.rpg_achievements (id, title, description, metric, threshold, reward_xp, reward_rupiah, reward_jet, icon, active) values
  ('first_steps', 'First Steps', 'Pertama kali masuk ke JETRO CITY.', 'visit_count', 1, 20, 200, 1, 'location', true),
  ('social_butterfly', 'Social Butterfly', 'Kirim 10 pesan chat.', 'chat_count', 10, 50, 400, 2, 'chat', true),
  ('explorer', 'Explorer', 'Kunjungi semua area utama JETRO CITY.', 'rooms_visited', 6, 80, 600, 3, 'star', true),
  ('fashion_icon', 'Fashion Icon', 'Miliki 5 item kosmetik.', 'items_owned', 5, 60, 500, 3, 'inventory', true),
  ('quest_hunter', 'Quest Hunter', 'Selesaikan 10 quest.', 'quests_completed', 10, 100, 900, 5, 'quest', true),
  ('veteran', 'Veteran', 'Capai level 10.', 'level', 10, 0, 1000, 5, 'exp', true),
  ('team_player', 'Team Player', 'Selesaikan 3 quest grup atau corporate.', 'group_quests', 3, 80, 700, 4, 'guild', true),
  ('legendary_roadster', 'Legendary Roadster', 'Capai level 30.', 'level', 30, 0, 5000, 20, 'achievement', true),
  ('market_wolf', 'Market Wolf', 'Lakukan 10 transaksi saham fiktif.', 'stock_trades', 10, 80, 800, 5, 'coin', true),
  ('career_climber', 'Career Climber', 'Capai jabatan Manager.', 'career_rank', 5, 60, 600, 3, 'guild', true),
  ('dirut_chair', 'The Final Boss', 'Duduk di kursi Direktur Utama.', 'sat_dirut_chair', 1, 120, 1200, 8, 'star', true),
  ('jet_tycoon', 'Jetro Tycoon', 'Portofolio saham mencapai Rp 1.000.000.', 'portfolio_value', 1000000, 150, 2000, 10, 'coin', true)
on conflict (id) do update set title=excluded.title, description=excluded.description, metric=excluded.metric, threshold=excluded.threshold, reward_xp=excluded.reward_xp, reward_rupiah=excluded.reward_rupiah, reward_jet=excluded.reward_jet, icon=excluded.icon, active=excluded.active;

-- Daily login wheel prizes (weights sum to 10000; jackpot = 1%).
insert into public.rpg_daily_prizes (key, label, weight, rewards, active, sort) values
  ('idr_5k', 'Rp 5.000', 3200, '{"rupiah": 5000}'::jsonb, true, 10),
  ('idr_15k', 'Rp 15.000', 2200, '{"rupiah": 15000}'::jsonb, true, 20),
  ('idr_50k', 'Rp 50.000', 1500, '{"rupiah": 50000}'::jsonb, true, 30),
  ('jet_2', '2 JET', 1000, '{"jet": 2}'::jsonb, true, 40),
  ('jet_5', '5 JET', 700, '{"jet": 5}'::jsonb, true, 50),
  ('usd_1', '$1', 500, '{"usd": 1}'::jsonb, true, 60),
  ('usd_5', '$5', 300, '{"usd": 5}'::jsonb, true, 70),
  ('xp_100', '100 XP', 500, '{"xp": 100, "career_xp": 25}'::jsonb, true, 80),
  ('jackpot', 'JACKPOT', 100, '{"rupiah": 1000000, "jet": 100, "career_xp": 250, "title": "jackpot_roadster", "item": "hat_cap", "color": "gold"}'::jsonb, true, 90)
on conflict (key) do update set label=excluded.label, weight=excluded.weight, rewards=excluded.rewards, active=excluded.active, sort=excluded.sort;

insert into public.rpg_titles (key, name, description, requirement) values
  ('jackpot_roadster', 'Jackpot Roadster', 'Menang jackpot 1% di roda harian.', '{"daily_jackpot":1}'::jsonb)
on conflict (key) do update set name=excluded.name, description=excluded.description, requirement=excluded.requirement, active=true;

insert into public.rpg_quests (id, title, description, category, difficulty, goal_key, goal_target, reward_xp, reward_rupiah, reward_jet, career_xp, auto_approve, period, sort, active) values
  ('daily_spin', 'Putar Roda Harian', 'Klaim spin harian dan menangkan hadiah acak.', 'daily', 'easy', 'daily_spin', 1, 20, 150, 1, 10, true, 'daily', 250, true)
on conflict (id) do update set title=excluded.title, description=excluded.description, category=excluded.category, difficulty=excluded.difficulty, goal_key=excluded.goal_key, goal_target=excluded.goal_target, reward_xp=excluded.reward_xp, reward_rupiah=excluded.reward_rupiah, reward_jet=excluded.reward_jet, career_xp=excluded.career_xp, auto_approve=excluded.auto_approve, period=excluded.period, sort=excluded.sort, active=excluded.active;

insert into public.rpg_events (key, name, description, room_id, cadence, rewards) values
  ('town_hall', 'Town Hall Roadster', 'Seluruh Roadster berkumpul mendengar arahan fiktif Dirut.', 'executive', 'weekly', '{"xp":50,"rupiah":500,"career_xp":40}'::jsonb),
  ('board_meeting', 'Executive Board Meeting', 'Rapat direksi membahas proyek fiktif dan jalan tol imajiner.', 'executive', 'weekly', '{"xp":40,"rupiah":400,"career_xp":60}'::jsonb),
  ('monthly_review', 'Monthly Performance Review', 'Tinjau KPI fiktif divisi. Tidak ada angka nyata di sini.', 'executive', 'monthly', '{"xp":30,"rupiah":300,"career_xp":35}'::jsonb),
  ('emergency', 'Emergency Coordination Challenge', 'Simulasi koordinasi darurat. Semua keputusan hanya permainan.', 'executive', 'event', '{"xp":60,"rupiah":600,"career_xp":50}'::jsonb),
  ('project_approval', 'Project Approval Simulation', 'Setujui proyek jalan tol fiktif dengan anggaran imajiner.', 'dirut', 'daily', '{"xp":35,"rupiah":350,"career_xp":30}'::jsonb),
  ('corporate_training', 'Corporate Training', 'Pelatihan korporat ringan di Training Academy.', 'academy', 'weekly', '{"xp":40,"rupiah":300,"career_xp":25}'::jsonb)
on conflict (key) do update
  set name=excluded.name, description=excluded.description, room_id=excluded.room_id,
      cadence=excluded.cadence, rewards=excluded.rewards, active=true;

insert into public.rpg_announcements (title, body, kind, pinned, active)
select 'Selamat datang di JETRO RPG', 'Jelajahi Jetro Plaza, masuk ke Kantor Pusat Jasa Marga, dan temui Roadster lain. Semua jabatan, Rupiah, USD, dan saham di sini adalah fiksi permainan.', 'info', true, true
where not exists (select 1 from public.rpg_announcements where title = 'Selamat datang di JETRO RPG');

insert into public.rpg_guilds (key, name, division_key, description, emblem, color)
select d.key, d.name, d.key, d.description, d.emblem, d.color from public.rpg_divisions d
on conflict (key) do update
  set name=excluded.name, description=excluded.description, emblem=excluded.emblem,
      color=excluded.color, division_key=excluded.division_key;

-- ---------------------------------------------------------------------------
-- 14. Realtime private-channel authorization (Supabase only)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'realtime' and c.relname = 'messages'
  ) and exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'realtime' and p.proname = 'topic'
  ) then
    execute 'alter table realtime.messages enable row level security';

    execute 'drop policy if exists "rpg_room_broadcast_read" on realtime.messages';
    execute $p$
      create policy "rpg_room_broadcast_read" on realtime.messages
      for select to authenticated
      using (
        public.can_access_hub()
        and (
          public.rpg_is_admin()
          or realtime.topic() = 'rpg:room:' || coalesce((select room_id from public.rpg_characters where user_id = auth.uid()), '')
          or realtime.topic() = 'rpg:world'
          or realtime.topic() = 'rpg:dm:' || auth.uid()::text
        )
      )
    $p$;

    execute 'drop policy if exists "rpg_room_broadcast_write" on realtime.messages';
    execute $p$
      create policy "rpg_room_broadcast_write" on realtime.messages
      for insert to authenticated
      with check (
        public.can_access_hub()
        and (
          realtime.topic() = 'rpg:room:' || coalesce((select room_id from public.rpg_characters where user_id = auth.uid()), '')
          or realtime.topic() = 'rpg:world'
        )
      )
    $p$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 15. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.rpg_bootstrap() to authenticated;
grant execute on function public.rpg_create_character(text, jsonb) to authenticated;
grant execute on function public.rpg_update_appearance(jsonb) to authenticated;
grant execute on function public.rpg_enter_room(text) to authenticated;
grant execute on function public.rpg_track(text, text) to authenticated;
grant execute on function public.rpg_claim_quest(text) to authenticated;
grant execute on function public.rpg_equip(text, text) to authenticated;
grant execute on function public.rpg_buy_item(text, text) to authenticated;
grant execute on function public.rpg_exchange(text, numeric) to authenticated;
grant execute on function public.rpg_trade_stock(text, text, integer) to authenticated;
grant execute on function public.rpg_chat_send(text, text) to authenticated;
grant execute on function public.rpg_chat_history(text, integer) to authenticated;
grant execute on function public.rpg_dm_send(uuid, text) to authenticated;
grant execute on function public.rpg_dm_history(uuid, integer) to authenticated;
grant execute on function public.rpg_mark_dm_read(uuid) to authenticated;
grant execute on function public.rpg_org_chart() to authenticated;
grant execute on function public.rpg_leaderboard(text, integer) to authenticated;
grant execute on function public.rpg_guild_board() to authenticated;
grant execute on function public.rpg_directory(text, integer) to authenticated;
grant execute on function public.rpg_corporate_action(text, text) to authenticated;
grant execute on function public.rpg_report(text, text, text) to authenticated;
grant execute on function public.rpg_moderate_delete_message(bigint) to authenticated;
grant execute on function public.rpg_admin_overview() to authenticated;
grant execute on function public.rpg_admin_search_members(text) to authenticated;
grant execute on function public.rpg_admin_set_currency(uuid, text, numeric, text) to authenticated;
grant execute on function public.rpg_admin_set_rank(uuid, integer, text) to authenticated;
grant execute on function public.rpg_admin_ban(uuid, timestamptz, text) to authenticated;
grant execute on function public.rpg_admin_set_config(text, jsonb) to authenticated;
grant execute on function public.rpg_admin_upsert_division(text, text, text, text, boolean) to authenticated;
grant execute on function public.rpg_admin_upsert_position(text, text, integer, text, integer, jsonb, boolean) to authenticated;
grant execute on function public.rpg_admin_announce(text, text, text, boolean) to authenticated;
