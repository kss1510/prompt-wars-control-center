-- Prompt Wars Control Center — allow hosts to edit team details and delete teams at any time
-- (even after teams are finalized or after submissions/results exist), while keeping direct table
-- locks and student registration freezes intact. Safe to run more than once.

begin;

create or replace function public.trusted_host_team_rpc()
returns boolean language sql stable
as $$ select coalesce(current_setting('app.host_team_rpc', true), '') = 'on' $$;

create or replace function public.teams_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  settings public.event_settings;
  problem text;
begin
  if auth.uid() is not null and not public.is_host() and not public.trusted_team_rpc() then
    raise exception 'Only a host can manage teams.';
  end if;
  select * into settings from public.event_settings;
  if tg_op in ('INSERT','DELETE') and auth.uid() is not null and settings.teams_locked
     and not public.trusted_host_team_rpc() then
    raise exception 'Teams are finalized. Unlock teams before creating or deleting a team.';
  end if;
  if tg_op = 'DELETE' then return old; end if;

  new.member_roles := coalesce(new.member_roles, '{}');
  -- New names without new roles (e.g. a roster import): the old roles no longer line up, so drop them.
  if tg_op = 'UPDATE' and new.member_names is distinct from old.member_names
     and new.member_roles is not distinct from old.member_roles then
    new.member_roles := '{}';
  end if;
  -- Drop blank names, keeping each remaining name's role beside it.
  if cardinality(new.member_roles) > 0 then
    if cardinality(new.member_roles) <> cardinality(new.member_names) then
      raise exception 'Choose a role for every team member.';
    end if;
    select coalesce(array_agg(trim(x.n) order by x.i), '{}'), coalesce(array_agg(trim(coalesce(x.r, '')) order by x.i), '{}')
      into new.member_names, new.member_roles
      from unnest(new.member_names, new.member_roles) with ordinality as x(n, r, i)
     where trim(coalesce(x.n, '')) <> '';
  else
    new.member_names := coalesce(array(
      select trim(x.n) from unnest(new.member_names) with ordinality as x(n, i)
      where trim(coalesce(x.n, '')) <> '' order by x.i), '{}');
  end if;
  if exists (select 1 from unnest(new.member_names) n where length(n) > 80) then
    raise exception 'Member names must be at most 80 characters.';
  end if;
  if (select count(distinct lower(n)) from unnest(new.member_names) n) <> cardinality(new.member_names) then
    raise exception 'A member name is listed twice in this team.';
  end if;
  if cardinality(new.member_names) > settings.team_max_size then
    raise exception 'A team can have at most % members (this list has %).', settings.team_max_size, cardinality(new.member_names);
  end if;
  problem := public.team_roles_error(new.member_names, new.member_roles, false);
  if problem is not null then raise exception '%', problem; end if;
  if tg_op = 'UPDATE' and auth.uid() is not null and settings.teams_locked
     and not public.trusted_host_team_rpc()
     and (new.member_names is distinct from old.member_names
          or new.member_roles is distinct from old.member_roles
          or (public.trusted_team_rpc() and new.name is distinct from old.name)) then
    raise exception 'Teams are finalized. Unlock teams before changing members.';
  end if;
  if new.captain_id is not null and not exists (
       select 1 from public.team_members m where m.team_id = new.id and m.user_id = new.captain_id) then
    raise exception 'The captain must be a member of this team.';
  end if;
  return new;
end;
$$;

create or replace function public.team_members_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare settings public.event_settings;
begin
  if auth.uid() is not null and not public.is_host() and not public.trusted_team_rpc() then
    raise exception 'Only a host can change team membership.';
  end if;
  select * into settings from public.event_settings;
  if auth.uid() is not null and settings.teams_locked and not public.trusted_host_team_rpc() then
    raise exception 'Teams are finalized. A host must unlock teams before changing membership.';
  end if;
  if tg_op = 'DELETE' then
    update public.teams set captain_id = null where id = old.team_id and captain_id = old.user_id;
    return old;
  end if;
  if (select p.role from public.profiles p where p.id = new.user_id) <> 'student' then
    raise exception 'Only student accounts can be team members.';
  end if;
  if exists (select 1 from public.team_members m where m.team_id = new.team_id) then
    raise exception 'This team already has its representative account. Remove it first to assign a different one.';
  end if;
  return new;
end;
$$;

create or replace function public.host_update_team(
  p_team bigint,
  p_name text default null,
  p_member_names text[] default null,
  p_member_roles text[] default null
)
returns public.teams language plpgsql security definer set search_path = ''
as $$
declare
  result public.teams;
begin
  if not public.is_host() then raise exception 'Only a host can manage teams.'; end if;
  if p_name is not null and length(trim(p_name)) not between 1 and 60 then
    raise exception 'Team name must be 1–60 characters.';
  end if;

  perform set_config('app.host_team_rpc', 'on', true);
  update public.teams t
     set name = coalesce(nullif(trim(p_name), ''), t.name),
         member_names = coalesce(p_member_names, t.member_names),
         member_roles = case
           when p_member_names is not null then coalesce(p_member_roles, '{}')
           when p_member_roles is not null then p_member_roles
           else t.member_roles
         end
   where t.id = p_team
   returning * into result;
  perform set_config('app.host_team_rpc', '', true);

  if result.id is null then raise exception 'Team not found.'; end if;
  return result;
exception
  when unique_violation then
    perform set_config('app.host_team_rpc', '', true);
    raise exception 'The team name "%" is already taken. Choose another.', trim(p_name);
  when others then
    perform set_config('app.host_team_rpc', '', true);
    raise;
end;
$$;

create or replace function public.host_set_team_representative(p_team bigint, p_user uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_host() then raise exception 'Only a host can change team membership.'; end if;
  if not exists (select 1 from public.teams t where t.id = p_team) then
    raise exception 'Team not found.';
  end if;

  perform set_config('app.host_team_rpc', 'on', true);
  delete from public.team_members where team_id = p_team;
  if p_user is not null then
    insert into public.team_members (team_id, user_id) values (p_team, p_user);
  end if;
  perform set_config('app.host_team_rpc', '', true);
exception when others then
  perform set_config('app.host_team_rpc', '', true);
  raise;
end;
$$;

create or replace function public.host_delete_team(p_team bigint)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  removed_id bigint;
begin
  if not public.is_host() then raise exception 'Only a host can manage teams.'; end if;

  perform set_config('app.host_team_rpc', 'on', true);
  delete from public.submissions where team_id = p_team;
  delete from public.teams where id = p_team returning id into removed_id;
  perform set_config('app.host_team_rpc', '', true);

  if removed_id is null then raise exception 'Team not found.'; end if;
exception when others then
  perform set_config('app.host_team_rpc', '', true);
  raise;
end;
$$;

revoke all on function public.trusted_host_team_rpc(),
  public.host_update_team(bigint, text, text[], text[]),
  public.host_set_team_representative(bigint, uuid),
  public.host_delete_team(bigint) from public, anon, authenticated;
grant execute on function
  public.host_update_team(bigint, text, text[], text[]),
  public.host_set_team_representative(bigint, uuid),
  public.host_delete_team(bigint) to authenticated;

commit;
