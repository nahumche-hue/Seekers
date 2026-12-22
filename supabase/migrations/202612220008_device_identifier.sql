alter table public.game_players
  add column if not exists device_id text;

create unique index if not exists game_players_game_device_uidx
  on public.game_players(game_id, device_id)
  where device_id is not null;
