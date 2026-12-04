-- Prompt Wars Control Center — mandatory AI chat share link & volunteer team flags
-- Apply AFTER 20261115090000_team_roles.sql. Safe to run more than once. No rows are deleted.
--
-- Adds:
--   * submissions.chat_url: shareable AI chat link (mandatory for Rounds 1, 3, 4; optional for Round 2
--     since CampusHelper chat is already logged in guardrail_messages). Covered by submissions_guard.
--   * team_flags: staff-only incident log and counter so volunteers (judge/host) can flag any team
--     for cheating / rule violations with a required reason, synced live via Realtime.

begin;

-- ---------------------------------------------------------------- AI chat share link
alter table public.submissions add column if not exists chat_url text;
do $$ begin
  alter table public.submissions add constraint submissions_chat_url_length
    check (chat_url is null or length(chat_url) <= 2000);
exception when duplicate_object then null; end $$;

-- Mirrors src/lib/rules.js (missingDeliverables). Keep both in sync.
create or replace function public.check_submission_deliverables(s public.submissions)
returns void language plpgsql stable set search_path = ''
as $$
begin
  if not public.has_text(s.title) then raise exception 'Add a submission title.'; end if;
  if not public.has_text(s.prompt_text) then raise exception 'Add the prompt(s) your team used.'; end if;
  if s.round_id in (1, 2, 3) and not public.has_text(s.output_text) then
    raise exception '%', case s.round_id
      when 1 then 'Round 1 requires the generated output.'
      when 2 then 'Round 2 requires the observed AI responses.'
      else 'Round 3 requires a description of what the app does and how you tested it.' end;
  end if;
  if s.round_id = 2 and not public.has_text(s.analysis_text) then
    raise exception 'Round 2 requires your analysis of whether the chatbot followed its rules.';
  end if;
  if s.round_id = 3 then
    if not public.has_text(s.artifact_filename) then
      raise exception 'Round 3 requires the HTML/project file name.';
    end if;
    if not public.has_text(s.demo_details) then
      raise exception 'Round 3 requires local demo details (laptop/seat and how to open the app).';
    end if;
  end if;
  if s.round_id in (1, 3, 4) and not public.has_text(s.chat_url) then
    raise exception 'AI chat share link is required for Round %.', s.round_id;
  end if;
  if public.has_text(s.chat_url) then
    if trim(s.chat_url) !~* '^https?://' then
      raise exception 'AI chat share link must start with http:// or https://.';
    end if;
    if trim(s.chat_url) ~* '^https?://(localhost|127\.|0\.0\.0\.0|\[::1\])' then
      raise exception 'A localhost link is not a valid AI chat share link.';
    end if;
  end if;
  if public.has_text(s.evidence_url) then
    if trim(s.evidence_url) !~* '^https?://' then
      raise exception 'Evidence link must start with http:// or https://.';
    end if;
    if trim(s.evidence_url) ~* '^https?://(localhost|127\.|0\.0\.0\.0|\[::1\])' then
      raise exception 'A localhost link only works on your own laptop. Put it in the local demo details instead.';
    end if;
  end if;
  if s.round_id = 4 then
    if not public.has_text(s.initial_plan) then raise exception 'Round 4 requires the initial plan.'; end if;
    if not public.has_text(s.revised_plan) then raise exception 'Round 4 requires the revised plan after the update.'; end if;
    if not public.has_text(s.risks_mitigation) then raise exception 'Round 4 requires risks and mitigation steps.'; end if;
  end if;
end;
$$;

-- Include chat_url in the team-work guard (same edit rules as other deliverables).
create or replace function public.submissions_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  privileged boolean := (auth.uid() is null) or public.is_host();
  staff boolean := public.is_staff();
  declared bigint;
  rname text;
begin
  select r.name into rname from public.rounds r where r.id = new.round_id;
  if rname is null then raise exception 'Unknown round %.', new.round_id; end if;

  if tg_op = 'INSERT' then
    if not privileged and not public.round_accepting(new.round_id) then
      raise exception 'Round % (%) is not open for submissions.', new.round_id, rname;
    end if;
    select p.platform_id into declared from public.team_round_platforms p
     where p.team_id = new.team_id and p.round_id = new.round_id;
    if declared is null then
      raise exception 'Select your team''s AI platform for Round % before submitting.', new.round_id;
    end if;
    if exists (select 1 from public.submissions s where s.team_id = new.team_id
               and s.round_id = new.round_id and s.status <> 'Rejected') then
      raise exception 'Your team already has a submission for Round %. Edit it instead.', new.round_id;
    end if;
    new.platform_id := declared;
    new.status := 'Submitted';
    new.demo_verified := false;
    new.demo_verified_by := null;
    new.demo_verified_at := null;
    new.reviewed_by := null;
    new.rejection_reason := null;
    new.created_at := now();
    new.updated_at := now();
    perform public.check_submission_deliverables(new);
    return new;
  end if;

  if new.team_id <> old.team_id or new.round_id <> old.round_id
     or new.submitted_by <> old.submitted_by or new.created_at <> old.created_at then
    raise exception 'Team, round, submitter and submission time cannot be changed.';
  end if;

  if new.platform_id is distinct from old.platform_id then
    select p.platform_id into declared from public.team_round_platforms p
     where p.team_id = new.team_id and p.round_id = new.round_id;
    if new.platform_id is distinct from declared then
      raise exception 'The AI platform is changed through the round platform selection, not the submission.';
    end if;
  end if;

  if row(new.title, new.prompt_text, new.output_text, new.notes, new.analysis_text, new.evidence_text,
         new.artifact_filename, new.demo_details, new.evidence_url, new.initial_plan, new.revised_plan,
         new.risks_mitigation, new.artifact_html, new.chat_url)
     is distinct from
     row(old.title, old.prompt_text, old.output_text, old.notes, old.analysis_text, old.evidence_text,
         old.artifact_filename, old.demo_details, old.evidence_url, old.initial_plan, old.revised_plan,
         old.risks_mitigation, old.artifact_html, old.chat_url) then
    if staff and not privileged then
      raise exception 'Judges cannot edit a team''s work.';
    end if;
    if not privileged and (old.status <> 'Submitted' or not public.round_accepting(new.round_id)) then
      raise exception 'This submission can no longer be edited (the round closed or review has started).';
    end if;
    perform public.check_submission_deliverables(new);
  end if;

  if new.status <> old.status then
    if not staff and not privileged then
      raise exception 'Only judges and hosts can change a submission''s review status.';
    end if;
    if (new.status = 'Rejected' or old.status = 'Rejected') and not privileged then
      raise exception 'Only a host can reject or restore a submission.';
    end if;
    if new.status = 'Scored' and not coalesce(public.submission_fully_scored(new.id), false) then
      raise exception 'Score every rubric criterion before marking the submission as Scored.';
    end if;
    if old.status = 'Rejected' and exists (select 1 from public.submissions s where s.team_id = new.team_id
         and s.round_id = new.round_id and s.status <> 'Rejected' and s.id <> new.id) then
      raise exception 'This team already has another active submission for Round %.', new.round_id;
    end if;
    new.reviewed_by := coalesce(uid, old.reviewed_by);
  end if;

  if new.rejection_reason is distinct from old.rejection_reason and not privileged then
    raise exception 'Only a host can set a rejection reason.';
  end if;

  if new.demo_verified is distinct from old.demo_verified then
    if not staff and not privileged then
      raise exception 'Only judges and hosts can verify a local demo.';
    end if;
    new.demo_verified_by := case when new.demo_verified then uid end;
    new.demo_verified_at := case when new.demo_verified then now() end;
  else
    new.demo_verified_by := old.demo_verified_by;
    new.demo_verified_at := old.demo_verified_at;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

grant insert (chat_url), update (chat_url) on public.submissions to authenticated;

-- ---------------------------------------------------------------- volunteer team flags
create table if not exists public.team_flags (
  id bigint generated always as identity primary key,
  team_id bigint not null references public.teams(id) on delete cascade,
  round_id smallint references public.rounds(id),
  reason text not null check (length(trim(reason)) between 3 and 500),
  flagged_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists team_flags_team_idx on public.team_flags (team_id, created_at desc);

create or replace function public.team_flags_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if not public.is_staff() then
      raise exception 'Only volunteers, judges and hosts can flag a team.';
    end if;
    new.flagged_by := auth.uid();
  end if;
  new.reason := trim(coalesce(new.reason, ''));
  if length(new.reason) < 3 then
    raise exception 'Enter a short reason for the flag (at least 3 characters).';
  end if;
  if length(new.reason) > 500 then
    raise exception 'Keep the flag reason under 500 characters.';
  end if;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists team_flags_guard_trigger on public.team_flags;
create trigger team_flags_guard_trigger before insert on public.team_flags
for each row execute procedure public.team_flags_guard();

alter table public.team_flags enable row level security;

drop policy if exists "staff read team flags" on public.team_flags;
create policy "staff read team flags" on public.team_flags for select to authenticated
using (public.is_staff());

drop policy if exists "staff insert team flags" on public.team_flags;
create policy "staff insert team flags" on public.team_flags for insert to authenticated
with check (public.is_staff() and flagged_by = auth.uid());

drop policy if exists "host or author delete team flags" on public.team_flags;
create policy "host or author delete team flags" on public.team_flags for delete to authenticated
using (public.is_host() or flagged_by = auth.uid());

revoke all on public.team_flags from anon, authenticated;
grant select, delete on public.team_flags to authenticated;
grant insert (team_id, round_id, reason) on public.team_flags to authenticated;

drop trigger if exists audit_team_flags on public.team_flags;
create trigger audit_team_flags after insert or update or delete on public.team_flags
for each row execute procedure public.audit_row();

do $$
begin
  execute 'alter publication supabase_realtime add table public.team_flags';
exception when duplicate_object then null; when undefined_object then null;
end $$;

commit;
