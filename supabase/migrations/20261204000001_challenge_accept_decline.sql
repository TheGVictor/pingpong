-- Migration: add acceptance tracking columns and declined status to challenges
alter table public.challenges
  add column if not exists acceptance_status text not null default 'pending',
  add column if not exists accepted_at timestamptz default null;

alter table public.challenges
  drop constraint if exists challenges_status_check;

alter table public.challenges
  add constraint challenges_status_check
  check (status in ('open', 'completed', 'declined', 'cancelled'));

alter table public.challenges
  drop constraint if exists challenges_acceptance_status_chk;

alter table public.challenges
  add constraint challenges_acceptance_status_chk
  check (acceptance_status in ('pending', 'accepted', 'declined'));
