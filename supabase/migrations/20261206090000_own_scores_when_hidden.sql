-- Prompt Wars Control Center — keep own team scores visible when leaderboard is hidden
-- Apply AFTER 20261204120000_strict_round_rubrics.sql. Safe to run more than once.
--
-- Changes:
--   * leaderboard_round_scores & leaderboard: when event_settings.leaderboard_visible = false,
--     staff (hosts/judges) still see all teams, while students only see their own team's rows.
--     When leaderboard_visible = true, all authenticated users see all teams.
--   * scores SELECT policy: students can always read scores for their own team's submissions
--     (never other teams' scores), even while public standings are hidden.

begin;

create or replace view public.leaderboard_round_scores with (security_invoker = false) as
with official as (
  select s.id, s.team_id, s.round_id, coalesce(sum(sc.points), 0)::integer as points
  from public.submissions s
  join public.rounds r on r.id = s.round_id
  left join public.scores sc on sc.submission_id = s.id
  where s.status = 'Scored'
  group by s.id, s.team_id, s.round_id, r.criteria_max
  having count(sc.id) = cardinality(r.criteria_max)
)
select t.id as team_id, t.name as team_name, r.id as round_id,
       coalesce(max(o.points), 0)::integer as points,
       bool_or(o.id is not null) as scored
from public.teams t
cross join public.rounds r
left join official o on o.team_id = t.id and o.round_id = r.id
where public.is_staff()
   or (select e.leaderboard_visible from public.event_settings e)
   or public.is_team_member(t.id)
group by t.id, t.name, r.id;

create or replace view public.leaderboard with (security_invoker = false) as
select t.id as team_id, t.name as team_name,
       coalesce((select sum(l.points) from public.leaderboard_round_scores l where l.team_id = t.id), 0)::integer as total_points,
       (select count(*) from public.submissions s where s.team_id = t.id and s.status <> 'Rejected')::integer as submission_count,
       (select count(*) from public.leaderboard_round_scores l where l.team_id = t.id and l.scored)::integer as scored_submissions
from public.teams t
where public.is_staff()
   or (select e.leaderboard_visible from public.event_settings e)
   or public.is_team_member(t.id);

drop policy if exists "read scores with submission access" on public.scores;
create policy "read scores with submission access" on public.scores for select to authenticated
using (
  public.is_staff()
  or exists (
    select 1 from public.submissions s
    where s.id = submission_id and public.is_team_member(s.team_id)
  )
);

do $$ begin
  alter view public.leaderboard_round_scores owner to postgres;
  alter view public.leaderboard owner to postgres;
exception when insufficient_privilege then null; end $$;

commit;
