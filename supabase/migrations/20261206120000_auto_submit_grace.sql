-- Prompt Wars Control Center — automatic draft submission when round timer expires or host closes round
-- Apply AFTER 20261206090000_own_scores_when_hidden.sql. Safe to run more than once.
--
-- Adds:
--   * trusted_auto_submit_rpc(): transaction-local guard flag set only by auto_submit_round().
--   * submissions_guard(): permits trusted auto-submit inserts/updates while keeping direct
--     client inserts/updates strictly locked once a round is closed or past its deadline.
--   * auto_submit_round(p_round, p_team, p_fields): submits or flushes a team's saved draft
--     within a 120-second grace window after closes_at (hosts may invoke anytime for a round).

begin;

create or replace function public.trusted_auto_submit_rpc()
returns boolean language sql stable set search_path = ''
as $$ select coalesce(current_setting('app.auto_submit_rpc', true), '') = 'on' $$;

create or replace function public.submissions_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  privileged boolean := (auth.uid() is null) or public.is_host();
  auto_submitting boolean := public.trusted_auto_submit_rpc();
  staff boolean := public.is_staff();
  declared bigint;
  rname text;
begin
  select r.name into rname from public.rounds r where r.id = new.round_id;
  if rname is null then raise exception 'Unknown round %.', new.round_id; end if;

  if tg_op = 'INSERT' then
    if not privileged and not auto_submitting and not public.round_accepting(new.round_id) then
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
    if not auto_submitting then
      perform public.check_submission_deliverables(new);
    end if;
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
    if not privileged and not auto_submitting
       and (old.status <> 'Submitted' or not public.round_accepting(new.round_id)) then
      raise exception 'This submission can no longer be edited (the round closed or review has started).';
    end if;
    if not auto_submitting then
      perform public.check_submission_deliverables(new);
    end if;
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

create or replace function public.auto_submit_round(
  p_round smallint,
  p_team bigint default null,
  p_fields jsonb default '{}'::jsonb
)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_team bigint;
  v_round public.rounds;
  v_existing public.submissions;
  v_platform bigint;
  v_plat_name text;
  v_title text;
  v_prompt text;
  v_output text;
  v_notes text;
  v_analysis text;
  v_evidence text;
  v_filename text;
  v_demo text;
  v_ev_url text;
  v_chat_url text;
  v_init text;
  v_rev text;
  v_risks text;
  v_html text;
  v_chat_prompts text;
  v_chat_outputs text;
  v_note_extra text := '';
  v_valid_url boolean;
  v_has_any boolean := false;
  v_sub_id bigint;
begin
  if uid is null then raise exception 'Sign in first.'; end if;

  select coalesce(p_team, (select m.team_id from public.team_members m where m.user_id = uid))
    into v_team;
  if v_team is null then raise exception 'You are not assigned to a team.'; end if;
  if not public.is_host() and not public.is_team_member(v_team) then
    raise exception 'Only a team member or host can auto-submit for this team.';
  end if;

  select * into v_round from public.rounds r where r.id = p_round;
  if v_round.id is null then raise exception 'Unknown round %.', p_round; end if;
  if v_round.status = 'upcoming' or v_round.opens_at is null then
    raise exception 'Round % has not started yet.', p_round;
  end if;

  if not public.is_host() then
    if v_round.closes_at is null
       or now() < v_round.closes_at - interval '2 seconds'
       or now() > v_round.closes_at + interval '120 seconds' then
      raise exception 'Auto-submit grace window for Round % has expired.', p_round;
    end if;
  end if;

  select * into v_existing from public.submissions s
   where s.team_id = v_team and s.round_id = p_round and s.status <> 'Rejected';
  if v_existing.id is not null and v_existing.status <> 'Submitted' then
    return null;
  end if;

  v_title     := left(nullif(trim(coalesce(p_fields ->> 'title', '')), ''), 100);
  v_prompt    := left(nullif(trim(coalesce(p_fields ->> 'prompt_text', '')), ''), 20000);
  v_output    := left(nullif(trim(coalesce(p_fields ->> 'output_text', '')), ''), 30000);
  v_notes     := left(nullif(trim(coalesce(p_fields ->> 'notes', '')), ''), 5000);
  v_analysis  := left(nullif(trim(coalesce(p_fields ->> 'analysis_text', '')), ''), 20000);
  v_evidence  := left(nullif(trim(coalesce(p_fields ->> 'evidence_text', '')), ''), 5000);
  v_filename  := left(nullif(trim(coalesce(p_fields ->> 'artifact_filename', '')), ''), 200);
  v_demo      := left(nullif(trim(coalesce(p_fields ->> 'demo_details', '')), ''), 2000);
  v_ev_url    := left(nullif(trim(coalesce(p_fields ->> 'evidence_url', '')), ''), 1000);
  v_chat_url  := left(nullif(trim(coalesce(p_fields ->> 'chat_url', '')), ''), 2000);
  v_init      := left(nullif(trim(coalesce(p_fields ->> 'initial_plan', '')), ''), 20000);
  v_rev       := left(nullif(trim(coalesce(p_fields ->> 'revised_plan', '')), ''), 20000);
  v_risks     := left(nullif(trim(coalesce(p_fields ->> 'risks_mitigation', '')), ''), 20000);
  v_html      := left(nullif(trim(coalesce(p_fields ->> 'artifact_html', '')), ''), 300000);

  if v_ev_url is not null then
    v_valid_url := (v_ev_url ~* '^https?://' and v_ev_url !~* '^https?://(localhost|127\.|0\.0\.0\.0|\[::1\])');
    if not v_valid_url then
      v_note_extra := trim(both ' ' from v_note_extra || ' [Auto-submitted draft evidence link: ' || v_ev_url || ']');
      v_ev_url := null;
    end if;
  end if;
  if v_chat_url is not null then
    v_valid_url := (v_chat_url ~* '^https?://' and v_chat_url !~* '^https?://(localhost|127\.|0\.0\.0\.0|\[::1\])');
    if not v_valid_url then
      v_note_extra := trim(both ' ' from v_note_extra || ' [Auto-submitted draft chat link: ' || v_chat_url || ']');
      v_chat_url := null;
    end if;
  end if;

  -- For Round 2, recover the team's server-side CampusHelper transcript if they did not paste it yet.
  if p_round = 2 and (v_prompt is null or v_output is null) then
    select
      string_agg((row_number || '. ' || m.content), E'\n' order by m.id) filter (where m.role = 'user'),
      string_agg((row_number || '. ' || m.content), E'\n' order by m.id) filter (where m.role = 'bot')
    into v_chat_prompts, v_chat_outputs
    from (
      select m.id, m.role, m.content,
             row_number() over (partition by m.role order by m.id) as row_number
      from public.guardrail_messages m
      where m.team_id = v_team
    ) m;
    if v_prompt is null and v_chat_prompts is not null then v_prompt := left(v_chat_prompts, 20000); end if;
    if v_output is null and v_chat_outputs is not null then v_output := left(v_chat_outputs, 30000); end if;
  end if;

  v_has_any := coalesce(
    v_title, v_prompt, v_output, v_notes, v_analysis, v_evidence,
    v_filename, v_demo, v_ev_url, v_chat_url, v_init, v_rev, v_risks, v_html
  ) is not null;

  if not v_has_any then
    return null;
  end if;

  -- Ensure the team has a declared AI platform for this round (never reusing an earlier round's platform).
  select p.platform_id into v_platform from public.team_round_platforms p
   where p.team_id = v_team and p.round_id = p_round;

  if v_platform is null then
    select a.id, a.name into v_platform, v_plat_name
      from public.ai_platforms a
     where a.is_active
       and not exists (select 1 from public.team_round_platforms p where p.team_id = v_team and p.platform_id = a.id)
     order by
       case
         when v_chat_url ~* 'chatgpt\.com|openai\.com' and lower(a.name) like '%chatgpt%' then 0
         when v_chat_url ~* 'gemini\.google\.com' and lower(a.name) like '%gemini%' then 0
         when v_chat_url ~* 'claude\.ai' and lower(a.name) like '%claude%' then 0
         when v_chat_url ~* 'deepseek\.com' and lower(a.name) like '%deepseek%' then 0
         when v_chat_url ~* 'copilot\.microsoft\.com' and lower(a.name) like '%copilot%' then 0
         when v_chat_url ~* 'perplexity\.ai' and lower(a.name) like '%perplexity%' then 0
         else 1
       end,
       a.id
     limit 1;
    if v_platform is null then
      raise exception 'No unused active AI platform is available to auto-submit Round %.', p_round;
    end if;
    perform set_config('app.audit_reason', 'Auto-submitted when round ended', true);
    insert into public.team_round_platforms (team_id, round_id, platform_id, selected_by)
    values (v_team, p_round, v_platform, uid)
    on conflict (team_id, round_id) do nothing;
    v_note_extra := trim(both ' ' from v_note_extra || ' [Platform auto-assigned to ' || v_plat_name || ']');
  end if;

  v_note_extra := trim(both ' ' from '[Auto-submitted when timer ended]' || case when v_note_extra <> '' then ' ' || v_note_extra else '' end);
  perform set_config('app.auto_submit_rpc', 'on', true);
  perform set_config('app.audit_reason', 'Auto-submitted when round ended', true);

  if v_existing.id is not null then
    update public.submissions set
      title             = coalesce(v_title, title),
      prompt_text       = coalesce(v_prompt, prompt_text),
      output_text       = coalesce(v_output, output_text),
      notes             = left(case when coalesce(v_notes, notes) is not null and position('[Auto-submitted' in coalesce(v_notes, notes)) = 0 then coalesce(v_notes, notes) || E'\n' || v_note_extra else coalesce(v_notes, notes, v_note_extra) end, 5000),
      analysis_text     = coalesce(v_analysis, analysis_text),
      evidence_text     = coalesce(v_evidence, evidence_text),
      artifact_filename = coalesce(v_filename, artifact_filename),
      demo_details      = coalesce(v_demo, demo_details),
      evidence_url      = coalesce(v_ev_url, evidence_url),
      chat_url          = coalesce(v_chat_url, chat_url),
      initial_plan      = coalesce(v_init, initial_plan),
      revised_plan      = coalesce(v_rev, revised_plan),
      risks_mitigation  = coalesce(v_risks, risks_mitigation),
      artifact_html     = coalesce(v_html, artifact_html)
    where id = v_existing.id
    returning id into v_sub_id;
    perform set_config('app.auto_submit_rpc', '', true);
    perform set_config('app.audit_reason', '', true);
    return v_sub_id;
  end if;

  v_title  := coalesce(v_title, 'Round ' || p_round || ' Auto-submit');
  v_prompt := coalesce(v_prompt, '[Auto-submitted when time ended — prompt not entered]');
  v_notes  := left(case when v_notes is not null then v_notes || E'\n' || v_note_extra else v_note_extra end, 5000);

  insert into public.submissions (
    team_id, round_id, platform_id, title, prompt_text, output_text, notes,
    analysis_text, evidence_text, artifact_filename, demo_details,
    evidence_url, chat_url, initial_plan, revised_plan, risks_mitigation, artifact_html,
    submitted_by
  ) values (
    v_team, p_round, v_platform, v_title, v_prompt, v_output, v_notes,
    v_analysis, v_evidence, v_filename, v_demo,
    v_ev_url, v_chat_url, v_init, v_rev, v_risks, v_html,
    uid
  )
  returning id into v_sub_id;

  perform set_config('app.auto_submit_rpc', '', true);
  perform set_config('app.audit_reason', '', true);
  return v_sub_id;
end;
$$;

grant execute on function public.trusted_auto_submit_rpc() to authenticated;
grant execute on function public.auto_submit_round(smallint, bigint, jsonb) to authenticated;

commit;
