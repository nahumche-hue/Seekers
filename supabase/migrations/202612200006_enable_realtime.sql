alter table public.games replica identity full;
alter table public.game_players replica identity full;

alter publication supabase_realtime add table public.games;
alter publication supabase_realtime add table public.game_players;
