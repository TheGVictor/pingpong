-- Migration: add doubles_matches and challenges tables
create table if not exists public.doubles_matches (
  id bigint generated always as identity primary key,
  team1_player1_id bigint not null references public.players(id) on delete cascade,
  team1_player2_id bigint not null references public.players(id) on delete cascade,
  team2_player1_id bigint not null references public.players(id) on delete cascade,
  team2_player2_id bigint not null references public.players(id) on delete cascade,
  score1 integer not null,
  score2 integer not null,
  notes text not null default '' check (char_length(notes) <= 120),
  played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint doubles_matches_valid_scores_chk check (score1 >= 0 and score2 >= 0 and score1 <> score2)
);

create index if not exists doubles_matches_played_at_idx
  on public.doubles_matches (played_at desc, id desc);

create table if not exists public.challenges (
  id bigint generated always as identity primary key,
  challenger_id bigint not null references public.players(id) on delete cascade,
  challenged_id bigint not null references public.players(id) on delete cascade,
  message text not null default '' check (char_length(message) <= 120),
  status text not null default 'open' check (status in ('open', 'completed', 'cancelled')),
  match_id bigint references public.matches(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz default null,
  constraint challenges_distinct_players_chk check (challenger_id <> challenged_id)
);

create index if not exists challenges_status_idx
  on public.challenges (status, created_at desc);

alter table public.doubles_matches enable row level security;
alter table public.challenges enable row level security;

revoke all on public.doubles_matches, public.challenges from anon, authenticated;
grant select, insert, update, delete on public.doubles_matches, public.challenges to service_role;
grant usage, select on all sequences in schema public to service_role;
