create extension if not exists pg_cron;

alter table public.games
  add column if not exists finished_at timestamptz,
  add column if not exists close_reason text;

alter table public.games
  drop constraint if exists games_close_reason_check;

alter table public.games
  add constraint games_close_reason_check
  check (close_reason is null or close_reason in (
    'lobby_timeout_insufficient_players',
    'all_players_left',
    'time_expired',
    'winner_eliminated'
  ));

alter table public.game_players
  drop constraint if exists game_players_status_check;

alter table public.game_players
  add constraint game_players_status_check
  check (status in ('active','eliminated','left'));

alter table public.game_players
  add column if not exists left_at timestamptz,
  add column if not exists distance_m double precision not null default 0
    check (distance_m >= 0);

create or replace function public.process_game_lifecycle()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  processed integer := 0;
  game_row record;
  player_count integer;
  winner_id uuid;
begin
  -- Close games whose entire membership left, regardless of their current phase.
  for game_row in
    select *
    from public.games
    where status in ('lobby','active')
      and not exists (
        select 1
        from public.game_players
        where game_id = games.id and status <> 'left'
      )
    for update skip locked
  loop
    update public.games
    set status = 'finished',
        finished_at = now(),
        close_reason = 'all_players_left',
        winner_player_id = null
    where id = game_row.id;
    processed := processed + 1;
  end loop;

  -- Expired lobbies either start or close based on the current player count.
  for game_row in
    select *
    from public.games
    where status = 'lobby'
      and not lobby_paused
      and lobby_started_at + interval '120 seconds' <= now()
    for update skip locked
  loop
    select count(*)
    into player_count
    from public.game_players
    where game_id = game_row.id and status <> 'left';

    if player_count >= 2 then
      update public.games
      set status = 'active',
          started_at = now()
      where id = game_row.id;

      insert into public.ammo_packages (game_id, lat, lng, amount, expires_at)
      select
        game_row.id,
        game_row.center_lat + sin(package.index * 2.4) * (12.0 / 111000.0),
        game_row.center_lng + cos(package.index * 2.4) * (12.0 / 82000.0),
        case when player_count <= 10 then 8 when player_count <= 25 then 6 else 4 end,
        now() + game_row.duration_seconds * interval '1 second'
      from generate_series(0, case when player_count <= 10 then 3 when player_count <= 25 then 5 else 7 end) as package(index);
    else
      update public.games
      set status = 'finished',
          finished_at = now(),
          close_reason = 'lobby_timeout_insufficient_players',
          winner_player_id = null
      where id = game_row.id;
    end if;

    processed := processed + 1;
  end loop;

  -- Finish active games at their server-defined duration and rank the winner.
  for game_row in
    select *
    from public.games
    where status = 'active'
      and started_at + duration_seconds * interval '1 second' <= now()
    for update skip locked
  loop
    select id
    into winner_id
    from public.game_players
    where game_id = game_row.id and status <> 'left'
    order by
      case status when 'active' then 0 else 1 end,
      hits asc,
      ammo desc,
      distance_m desc,
      id asc
    limit 1;

    update public.games
    set status = 'finished',
        finished_at = now(),
        close_reason = 'time_expired',
        winner_player_id = winner_id
    where id = game_row.id;

    processed := processed + 1;
  end loop;

  return processed;
end;
$$;

revoke all on function public.process_game_lifecycle() from public;
grant execute on function public.process_game_lifecycle() to service_role;

do $$
begin
  if exists (
    select 1
    from cron.job
    where jobname = 'process-game-lifecycle'
  ) then
    perform cron.unschedule('process-game-lifecycle');
  end if;

  perform cron.schedule(
    'process-game-lifecycle',
    '* * * * *',
    'select public.process_game_lifecycle()'
  );
end;
$$;
