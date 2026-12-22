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
  for game_row in
    select *
    from public.games
    where status in ('lobby','active')
      and not exists (
        select 1 from public.game_players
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
      set status = 'active', started_at = now()
      where id = game_row.id;

      insert into public.ammo_packages (game_id, lat, lng, amount, expires_at)
      select
        game_row.id,
        game_row.center_lat + sin(package.index * 2.4) * (12.0 / 111000.0),
        game_row.center_lng + cos(package.index * 2.4) * (12.0 / 82000.0),
        case when player_count <= 10 then 8 when player_count <= 25 then 6 else 4 end,
        now() + game_row.duration_seconds * interval '1 second'
      from generate_series(
        0,
        case when player_count <= 10 then 3 when player_count <= 25 then 5 else 7 end
      ) as package(index);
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
