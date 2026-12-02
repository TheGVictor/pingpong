alter table public.players
  add column if not exists photo_url text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'players_photo_url_len_chk'
      and conrelid = 'public.players'::regclass
  ) then
    alter table public.players
      add constraint players_photo_url_len_chk
      check (char_length(photo_url) <= 250000);
  end if;
end $$;
