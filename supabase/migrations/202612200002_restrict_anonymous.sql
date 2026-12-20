create or replace function public.is_game_member(game uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((auth.jwt()->>'is_anonymous')::boolean, false) is false
    and exists(
      select 1
      from public.game_players
      where game_id = game
        and user_id = auth.uid()
    );
$$;
