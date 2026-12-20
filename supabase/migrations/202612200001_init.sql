create extension if not exists pgcrypto;

create table public.games (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  creator_id uuid not null references auth.users(id),
  status text not null default 'lobby' check (status in ('lobby','active','finished')),
  duration_seconds integer not null check (duration_seconds between 300 and 3600),
  lobby_started_at timestamptz not null default now(),
  lobby_paused boolean not null default false,
  lobby_paused_at timestamptz,
  started_at timestamptz,
  center_lat double precision not null,
  center_lng double precision not null,
  initial_radius_m integer not null check (initial_radius_m between 200 and 1500),
  winner_player_id uuid,
  created_at timestamptz not null default now()
);

create table public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  display_name text not null check (char_length(display_name) between 1 and 24),
  status text not null default 'active' check (status in ('active','eliminated')),
  hits integer not null default 0 check (hits >= 0),
  ammo integer not null default 25 check (ammo >= 0),
  last_tag_at timestamptz,
  joined_at timestamptz not null default now(),
  unique(game_id,user_id)
);

create table public.player_locations (
  player_id uuid primary key references public.game_players(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy_m double precision not null,
  heading double precision,
  observed_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  shooter_id uuid not null references public.game_players(id),
  target_id uuid not null references public.game_players(id),
  accepted boolean not null,
  created_at timestamptz not null default now()
);

create table public.ammo_packages (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  amount integer not null check (amount between 1 and 8),
  expires_at timestamptz not null,
  claimed_by uuid references public.game_players(id),
  claimed_at timestamptz
);

create table public.game_events (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index game_players_game_id_idx on public.game_players(game_id);
create index player_locations_observed_idx on public.player_locations(observed_at);
create index ammo_packages_game_idx on public.ammo_packages(game_id, expires_at);

create or replace function public.is_game_member(game uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.game_players where game_id = game and user_id = auth.uid());
$$;

alter table public.games enable row level security;
alter table public.game_players enable row level security;
alter table public.player_locations enable row level security;
alter table public.tags enable row level security;
alter table public.ammo_packages enable row level security;
alter table public.game_events enable row level security;

create policy "members read games" on public.games for select
  using (public.is_game_member(id));
create policy "members read players" on public.game_players for select
  using (public.is_game_member(game_id));
create policy "members read ammo" on public.ammo_packages for select
  using (public.is_game_member(game_id));
create policy "members read tag outcome" on public.tags for select
  using (public.is_game_member(game_id));
create policy "members read events" on public.game_events for select
  using (public.is_game_member(game_id));

-- Exact locations are intentionally not selectable by clients. Only the service-role
-- edge function can read/write them.
create policy "no client location access" on public.player_locations for all
  using (false) with check (false);

-- A game cannot be joined through direct table writes; use the edge function.
create policy "no direct game writes" on public.games for all
  using (false) with check (false);
create policy "no direct player writes" on public.game_players for all
  using (false) with check (false);
