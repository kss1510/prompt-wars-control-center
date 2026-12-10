-- Prompt Wars Control Center — clear Round 4 update_released_at when resetting Round 4 to upcoming
-- Safe to run more than once.

begin;

create or replace function public.host_update_round(p_round smallint, p_status text, p_minutes integer default null)
returns public.rounds language plpgsql security definer set search_path = ''
as $$
declare
  result public.rounds;
  existing public.rounds;
  next_opens timestamptz;
  next_closes timestamptz;
  next_duration smallint;
begin
  if not public.is_host() then raise exception 'Only a host can open or close rounds.'; end if;
  if p_minutes is not null and (p_minutes < 1 or p_minutes > 120) then
    raise exception 'Round duration must be between 1 and 120 minutes.';
  end if;

  select * into existing from public.rounds r where r.id = p_round;
  if existing.id is null then raise exception 'Unknown round %.', p_round; end if;

  if p_status = 'open' then
    next_opens := coalesce(case when existing.status = 'open' then existing.opens_at end, now());
    next_closes := now() + make_interval(mins => coalesce(p_minutes, existing.duration_minutes));
    if existing.status = 'open' and existing.opens_at is not null then
      next_duration := least(120, greatest(1, round(extract(epoch from (next_closes - next_opens)) / 60.0)::integer));
    else
      next_duration := coalesce(p_minutes, existing.duration_minutes);
    end if;
    update public.rounds r
       set status = 'open',
           opens_at = next_opens,
           closes_at = next_closes,
           duration_minutes = next_duration,
           updated_at = now()
     where r.id = p_round
     returning * into result;
  elsif p_status = 'closed' then
    update public.rounds r
       set status = 'closed',
           closes_at = case when r.closes_at is null or r.closes_at > now() then now() else r.closes_at end,
           updated_at = now()
     where r.id = p_round
     returning * into result;
  elsif p_status = 'upcoming' then
    update public.rounds r
       set status = 'upcoming',
           opens_at = null,
           closes_at = null,
           duration_minutes = coalesce(p_minutes, r.duration_minutes),
           updated_at = now()
     where r.id = p_round
     returning * into result;
    if p_round = 4 then
      update public.round_briefs
         set update_released_at = null,
             updated_at = now()
       where round_id = 4;
    end if;
  else
    raise exception 'Unknown round status %.', p_status;
  end if;
  return result;
end;
$$;

commit;
