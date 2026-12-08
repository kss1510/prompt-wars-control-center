-- Prompt Wars Control Center — team size 2 to 4 members (updated from 5).
-- Apply AFTER 20261207120000_round_duration_on_open.sql. Safe to run more than once.

begin;

alter table public.event_settings
  alter column team_min_size set default 2,
  alter column team_max_size set default 4;

update public.event_settings
   set team_min_size = 2, team_max_size = 4, updated_at = now()
 where team_min_size = 5 and team_max_size = 5;

commit;
