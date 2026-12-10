-- Prompt Wars Control Center — host-only full competition cleanup RPC with confirmation code.
-- Safe to run more than once.

begin;

create or replace function public.host_reset_competition(p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  submissions_deleted integer := 0;
  teams_deleted integer := 0;
  students_deleted integer := 0;
begin
  if not public.is_host() then
    raise exception 'Only the event host can reset the competition.';
  end if;
  if coalesce(trim(p_code), '') <> '0407' then
    raise exception 'Invalid confirmation code.';
  end if;

  -- Unlock teams and restore leaderboard visibility before deleting teams so guard triggers allow it.
  update public.event_settings
     set teams_locked = false,
         leaderboard_visible = true,
         updated_at = now()
   where id = true;

  -- Clear submissions (cascades scores), volunteer flags, Round 2 chat, and declared AI platforms.
  -- Explicit WHERE clauses satisfy Supabase pg-safeupdate on hosted projects.
  delete from public.submissions where id is not null;
  get diagnostics submissions_deleted = row_count;
  delete from public.team_flags where id is not null;
  delete from public.guardrail_messages where id is not null;
  delete from public.team_round_platforms where team_id is not null;

  -- Clear teams and representative memberships.
  delete from public.team_members where team_id is not null;
  delete from public.teams where id is not null;
  get diagnostics teams_deleted = row_count;

  -- Delete student accounts (cascades student profiles); keeps host and judge accounts intact.
  delete from auth.users u
  using public.profiles p
  where u.id = p.id
    and p.role = 'student';
  get diagnostics students_deleted = row_count;

  -- Reset all 4 rounds back to Upcoming with default durations and hide any released Round 4 twist.
  update public.rounds
     set status = 'upcoming',
         opens_at = null,
         closes_at = null,
         duration_minutes = case id
           when 1 then 12
           when 2 then 13
           when 3 then 18
           when 4 then 18
           else duration_minutes
         end,
         updated_at = now()
   where id between 1 and 4;

  update public.round_briefs
     set update_released_at = null,
         updated_at = now()
   where round_id = 4;

  -- Clear audit entries after the deletes/updates above finish.
  delete from public.audit_log where id is not null;

  return jsonb_build_object(
    'submissions_deleted', submissions_deleted,
    'teams_deleted', teams_deleted,
    'students_deleted', students_deleted
  );
end;
$$;

revoke all on function public.host_reset_competition(text) from public, anon;
grant execute on function public.host_reset_competition(text) to authenticated;

-- Also ensure host_set_teams_locked satisfies Supabase pg-safeupdate (requires WHERE on UPDATE).
create or replace function public.host_set_teams_locked(p_locked boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  settings public.event_settings;
  problems text;
begin
  if not public.is_host() then raise exception 'Only a host can finalize teams.'; end if;
  select * into settings from public.event_settings;
  if p_locked then
    if not exists (select 1 from public.teams) then raise exception 'Create teams before finalizing.'; end if;
    select string_agg(issue, '; ' order by issue) into problems from (
      select format('%s has %s member%s (needs %s–%s)', t.name, cardinality(t.member_names),
                    case when cardinality(t.member_names) = 1 then '' else 's' end,
                    settings.team_min_size, settings.team_max_size) as issue
      from public.teams t
      where cardinality(t.member_names) not between settings.team_min_size and settings.team_max_size
      union all
      select format('%s has no representative account', t.name)
      from public.teams t
      where not exists (select 1 from public.team_members m where m.team_id = t.id)
    ) issues;
    if problems is not null then
      raise exception 'Cannot finalize: %.', problems;
    end if;
  end if;
  update public.event_settings set teams_locked = p_locked, updated_at = now() where id = true;
end;
$$;

commit;
