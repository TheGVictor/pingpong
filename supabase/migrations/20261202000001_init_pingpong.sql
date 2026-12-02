-- Migration applied to Supabase project "pingpong" (pcmzsqoritvjuiymzkjw)
create table if not exists public.players (
  id bigint generated always as identity primary key,
  name text not null check (char_length(btrim(name)) between 2 and 50),
  nickname text not null default '' check (char_length(nickname) <= 30),
  color text not null default '#0f4c81' check (color ~ '^#[0-9a-fA-F]{6}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists players_name_key_uidx
  on public.players (lower(btrim(name)));

create table if not exists public.matches (
  id bigint generated always as identity primary key,
  player1_id bigint not null references public.players(id) on delete cascade,
  player2_id bigint not null references public.players(id) on delete cascade,
  score1 integer not null,
  score2 integer not null,
  notes text not null default '' check (char_length(notes) <= 120),
  played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint matches_distinct_players_chk check (player1_id <> player2_id),
  constraint matches_valid_scores_chk check (score1 >= 0 and score2 >= 0 and score1 <> score2)
);

create index if not exists matches_player1_id_idx
  on public.matches (player1_id);

create index if not exists matches_player2_id_idx
  on public.matches (player2_id);

create index if not exists matches_played_at_idx
  on public.matches (played_at desc, id desc);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.players enable row level security;
alter table public.matches enable row level security;
alter table public.settings enable row level security;

revoke all on public.players, public.matches, public.settings from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select, insert, update, delete on public.players, public.matches, public.settings to service_role;
grant usage, select on all sequences in schema public to service_role;

do $$
begin
  if not exists (
    select 1 from public.settings where key = 'championship_rules'
  ) then
    insert into public.settings (key, value)
    values (
      'championship_rules',
      '{"pointsToWin": 7, "pointsPerWin": 3, "winByTwo": false, "championshipName": "Campeonato de Ping Pong"}'::jsonb
    );
  end if;

  if not exists (
    select 1 from public.settings where key = 'initial_seed_done'
  ) and not exists (
    select 1 from public.players
  ) then
    insert into public.players (name, color) values
      ('Gabriel Sancinetti', '#0f4c81'),
      ('Harlen Mendes', '#e65100'),
      ('Leonardo Magalhães', '#00796b'),
      ('Iuri Hidalgo', '#6a1b9a'),
      ('Aneska Karina', '#c2185b'),
      ('Bruno Grun', '#2e7d32'),
      ('João Victor', '#d84315');

    insert into public.settings (key, value)
    values ('initial_seed_done', 'true'::jsonb);
  end if;
end $$;
