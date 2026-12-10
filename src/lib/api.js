// Supabase implementation of the app's data API. Every write goes to the database, where
// RLS, triggers and RPCs are the security boundary. Demo mode (demoApi.js) has the same shape.
import { SUBMISSION_FIELDS } from '../data.js';
import { calibrateClock } from './clock.js';

const pick = (obj, keys) => Object.fromEntries(keys.filter(k => k in obj).map(k => [k, obj[k]]));
const clean = fields => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'string' ? (v.trim() || null) : v]));
async function run(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(friendly(error));
  return data;
}
// Surface the database's own explanation (raised by our triggers/RPCs) instead of SQL jargon.
function friendly(error) {
  const msg = error?.message || String(error);
  if (/row-level security/i.test(msg)) return 'You do not have permission to do that.';
  if (/permission denied/i.test(msg)) return 'You do not have permission to change that.';
  if (/duplicate key.*teams_name_key/i.test(msg)) return 'A team with that name already exists.';
  if (/duplicate key.*team_members_user_id_key/i.test(msg)) return 'That account already represents a team.';
  if (/duplicate key.*ai_platforms_name_key/i.test(msg)) return 'That AI platform is already on the list.';
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'Network problem — check the Wi-Fi connection and try again.';
  return msg;
}

const SUBMISSION_LIGHT_COLS = [
  'id', 'team_id', 'round_id', 'platform_id', 'title', 'prompt_text', 'output_text', 'notes',
  'analysis_text', 'evidence_text', 'artifact_filename', 'demo_details', 'evidence_url', 'chat_url',
  'initial_plan', 'revised_plan', 'risks_mitigation', 'status', 'rejection_reason',
  'demo_verified', 'demo_verified_by', 'demo_verified_at', 'submitted_by', 'reviewed_by',
  'created_at', 'updated_at', 'ai_status', 'ai_error', 'ai_model', 'ai_flagged', 'ai_scored_at'
].join(',');

/** Call one of this site's server functions (api/*.js on Vercel) with the user's session token. */
async function callServer(supabase, path, body, { timeoutMs } = {}) {
  const { data } = await supabase.auth.getSession();
  const limit = timeoutMs ?? (path.includes('ai-score') ? 65_000 : 35_000);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), limit) : null;
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data?.session?.access_token || ''}` },
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {})
    });
    const dateHdr = res.headers?.get?.('date');
    if (dateHdr) calibrateClock(dateHdr);
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('The request timed out — check the Wi-Fi connection and try again.');
    }
    throw new Error('Network problem — check the Wi-Fi connection and try again.');
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || `The server could not complete this (${res.status}).`), { status: res.status });
  return json;
}

export function createSupabaseApi(supabase) {
  return {
    mode: 'supabase',
    auth: {
      getSession: async () => (await supabase.auth.getSession()).data.session,
      onChange: cb => {
        const { subscription } = supabase.auth.onAuthStateChange((_e, session) => cb(session)).data;
        return () => subscription.unsubscribe();
      },
      signIn: async (email, password) => (await run(supabase.auth.signInWithPassword({ email, password }))).session,
      // `details` (team_name, other_members or account_type) is saved with the account so the team can be
      // registered right after sign-in, even when email confirmation delays the first session.
      signUp: async (email, password, fullName, details = {}) => run(supabase.auth.signUp({ email, password, options: { data: { full_name: fullName, ...details } } })),
      signOut: () => supabase.auth.signOut()
    },

    async loadAll(user, { includeHtml = true } = {}) {
      const subCols = includeHtml ? '*' : SUBMISSION_LIGHT_COLS;
      const results = await Promise.all([
        supabase.from('profiles').select('id,full_name,email,role').eq('id', user.id).single(),
        supabase.from('teams').select('id,name,member_names,member_roles,created_at').order('name'),
        supabase.from('team_members').select('team_id,user_id,created_at').order('created_at'),
        supabase.from('submissions').select(subCols).order('created_at', { ascending: false }),
        supabase.from('scores').select('id,submission_id,criterion_index,points,feedback,scored_by,source,updated_at'),
        supabase.from('leaderboard_round_scores').select('team_id,team_name,round_id,points,scored'),
        supabase.from('event_settings').select('*').single(),
        supabase.from('rounds').select('*').order('id'),
        supabase.from('ai_platforms').select('id,name,is_active').order('name'),
        supabase.from('team_round_platforms').select('team_id,round_id,platform_id,selected_by,updated_at'),
        supabase.from('round_briefs').select('*').order('round_id'),
        supabase.from('guardrail_config').select('*'),
        supabase.from('guardrail_messages').select('id,team_id,role,content,created_at').order('id')
      ]);
      for (const r of results) if (r.error) throw new Error(friendly(r.error));
      const [p, teams, memberships, submissions, scores, roundScores, settings, rounds, platforms, selections, briefs, chatConfigRows, chatMessages] = results.map(r => r.data);
      const staff = ['host', 'judge'].includes(p.role);
      const [profiles, teamFlags, audit, judgeNotes] = await Promise.all([
        staff ? run(supabase.from('profiles').select('id,full_name,email,role').order('full_name')) : Promise.resolve([]),
        staff ? run(supabase.from('team_flags').select('id,team_id,round_id,reason,flagged_by,created_at').order('created_at', { ascending: false })) : Promise.resolve([]),
        p.role === 'host' ? run(supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(200)) : Promise.resolve([]),
        // Judge notes are private (RLS: staff only) - teams simply get an empty list.
        staff ? run(supabase.from('round_judge_notes').select('*').order('round_id')) : Promise.resolve([])
      ]);
      return { profile: p, teams, memberships, submissions, scores, roundScores, settings, rounds, platforms, selections, profiles, audit,
        briefs, judgeNotes, chatConfig: chatConfigRows?.[0] || null, chatMessages, teamFlags };
    },

    /** Targeted partial refresh for Realtime table changes to avoid 17-query reload storms. */
    async loadTables(user, tables, currentData, opts = {}) {
      if (!currentData?.profile || !tables?.length) return this.loadAll(user, opts);
      const subCols = opts.includeHtml === false ? SUBMISSION_LIGHT_COLS : '*';
      const set = new Set(tables);
      const role = currentData.profile.role;
      const staff = ['host', 'judge'].includes(role);
      const host = role === 'host';
      const need = new Set();
      if (set.has('guardrail_messages')) need.add('chatMessages');
      if (set.has('team_flags') && staff) need.add('teamFlags');
      if (set.has('round_briefs')) need.add('briefs');
      if (set.has('guardrail_config')) need.add('chatConfig');
      if (set.has('ai_platforms')) need.add('platforms');
      if (set.has('team_round_platforms')) need.add('selections');
      if (set.has('rounds')) { need.add('rounds'); need.add('briefs'); need.add('chatConfig'); }
      if (set.has('event_settings')) { need.add('settings'); need.add('scores'); need.add('roundScores'); }
      if (set.has('teams') || set.has('team_members')) {
        need.add('teams'); need.add('memberships'); need.add('roundScores');
        if (staff) need.add('profiles');
      }
      if (set.has('submissions') || set.has('scores')) {
        need.add('submissions'); need.add('scores'); need.add('roundScores');
        if (host) need.add('audit');
      }
      if (set.has('round_judge_notes') && staff) need.add('judgeNotes');
      if (!need.size) return currentData;
      const queries = {
        teams: () => run(supabase.from('teams').select('id,name,member_names,member_roles,created_at').order('name')),
        memberships: () => run(supabase.from('team_members').select('team_id,user_id,created_at').order('created_at')),
        submissions: () => run(supabase.from('submissions').select(subCols).order('created_at', { ascending: false })),
        scores: () => run(supabase.from('scores').select('id,submission_id,criterion_index,points,feedback,scored_by,source,updated_at')),
        roundScores: () => run(supabase.from('leaderboard_round_scores').select('team_id,team_name,round_id,points,scored')),
        settings: () => run(supabase.from('event_settings').select('*').single()),
        rounds: () => run(supabase.from('rounds').select('*').order('id')),
        platforms: () => run(supabase.from('ai_platforms').select('id,name,is_active').order('name')),
        selections: () => run(supabase.from('team_round_platforms').select('team_id,round_id,platform_id,selected_by,updated_at')),
        briefs: () => run(supabase.from('round_briefs').select('*').order('round_id')),
        chatConfig: async () => (await run(supabase.from('guardrail_config').select('*')))?.[0] || null,
        chatMessages: () => run(supabase.from('guardrail_messages').select('id,team_id,role,content,created_at').order('id')),
        profiles: () => run(supabase.from('profiles').select('id,full_name,email,role').order('full_name')),
        teamFlags: () => run(supabase.from('team_flags').select('id,team_id,round_id,reason,flagged_by,created_at').order('created_at', { ascending: false })),
        audit: () => run(supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(200)),
        judgeNotes: () => run(supabase.from('round_judge_notes').select('*').order('round_id'))
      };
      const keys = [...need];
      const values = await Promise.all(keys.map(k => queries[k]()));
      const patch = {};
      keys.forEach((k, i) => { patch[k] = values[i]; });
      return { ...currentData, ...patch };
    },

    subscribe(onChange, onStatus) {
      const channel = supabase.channel('prompt-wars-live');
      const handleEvent = payload => {
        if (payload?.commit_timestamp) {
          calibrateClock(payload.commit_timestamp, { minThresholdMs: 5000, ignoreNegativeUnderMs: 8000 });
        }
        onChange(payload);
      };
      for (const table of ['submissions', 'scores', 'teams', 'team_members', 'team_round_platforms', 'rounds', 'ai_platforms', 'event_settings',
        'round_briefs', 'guardrail_messages', 'guardrail_config', 'team_flags']) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table }, handleEvent);
      }
      channel.subscribe(status => { onStatus?.(status); });
      return () => supabase.removeChannel(channel);
    },

    selectPlatform: (roundId, platformId) => run(supabase.rpc('select_round_platform', { p_round: roundId, p_platform: platformId })),
    hostSetPlatform: (teamId, roundId, platformId, reason) =>
      run(supabase.rpc('host_set_round_platform', { p_team: teamId, p_round: roundId, p_platform: platformId, p_reason: reason })),

    submit: fields => run(supabase.from('submissions').insert(clean(pick(fields, ['team_id', 'round_id', ...SUBMISSION_FIELDS]))).select('id').single()),
    getSubmissionHtml: async id => (await run(supabase.from('submissions').select('artifact_html').eq('id', id).maybeSingle()))?.artifact_html ?? null,
    updateSubmission: (id, fields) => run(supabase.from('submissions').update(clean(pick(fields, SUBMISSION_FIELDS))).eq('id', id).select('id').single()),
    autoSubmitRound: (roundId, teamId = null, fields = {}) => run(supabase.rpc('auto_submit_round', { p_round: roundId, p_team: teamId, p_fields: clean(pick(fields || {}, SUBMISSION_FIELDS)) })),
    setStatus: (id, status, rejection_reason = null) =>
      run(supabase.from('submissions').update(status === 'Rejected' ? { status, rejection_reason } : { status }).eq('id', id).select('id').single()),
    setDemoVerified: (id, value) => run(supabase.from('submissions').update({ demo_verified: value }).eq('id', id).select('id').single()),
    deleteSubmission: id => run(supabase.from('submissions').delete().eq('id', id)),
    saveScores: (submissionId, points, feedback) =>
      run(supabase.rpc('save_scores', { p_submission: submissionId, p_points: points.map(Number), p_feedback: feedback || null })),

    /** One account per team: `repId` is the representative; everyone is listed in `memberNames`. */
    async createTeam(name, repId = null, memberNames = [], memberRoles = []) {
      const team = await run(supabase.from('teams').insert({ name: name.trim(), member_names: memberNames, member_roles: memberRoles }).select('id').single());
      if (repId) await run(supabase.from('team_members').insert({ team_id: team.id, user_id: repId }));
      return team;
    },
    setMemberNames: (id, names, roles = []) => run(supabase.rpc('host_update_team', { p_team: id, p_member_names: names, p_member_roles: roles })),
    /** Representative self-service (enforced by the database until teams are finalized). */
    registerTeam: (teamName, names, roles) => run(supabase.rpc('register_team', { p_team_name: teamName, p_member_names: names, p_member_roles: roles })),
    updateMyTeam: (teamName, names, roles) => run(supabase.rpc('update_my_team', { p_team_name: teamName, p_member_names: names, p_member_roles: roles })),
    renameTeam: (id, name) => run(supabase.rpc('host_update_team', { p_team: id, p_name: name.trim() })),
    deleteTeam: id => run(supabase.rpc('host_delete_team', { p_team: id })),
    addMember: (teamId, userId) => run(supabase.rpc('host_set_team_representative', { p_team: teamId, p_user: userId })),
    removeMember: (teamId, _userId) => run(supabase.rpc('host_set_team_representative', { p_team: teamId, p_user: null })),
    setTeamsLocked: locked => run(supabase.rpc('host_set_teams_locked', { p_locked: locked })),
    importRoster: (rows, apply) => run(supabase.rpc('host_import_roster', { p_rows: rows, p_apply: apply })),

    updateRound: async (id, status, minutes = null) => {
      const row = await run(supabase.rpc('host_update_round', { p_round: id, p_status: status, p_minutes: minutes }));
      if (row?.updated_at) calibrateClock(row.updated_at);
      return row;
    },
    addPlatform: name => run(supabase.from('ai_platforms').insert({ name: name.trim() })),
    updatePlatform: (id, fields) => run(supabase.from('ai_platforms').update(pick(fields, ['name', 'is_active'])).eq('id', id)),
    updateSettings: fields => run(supabase.from('event_settings').update(
      pick(fields, ['event_name', 'venue', 'starts_at', 'ends_at', 'team_min_size', 'team_max_size', 'leaderboard_visible', 'tie_break_rule', 'ai_judging', 'ai_chatbot'])).eq('id', true)),

    // Round tasks, private judge notes and the Round 2 chatbot (host-editable).
    updateBrief: (roundId, fields) => run(supabase.from('round_briefs').update(pick(fields, ['brief', 'update_text', 'update_released_at'])).eq('round_id', roundId)),
    updateJudgeNotes: (roundId, notes) => run(supabase.from('round_judge_notes').update({ notes }).eq('round_id', roundId)),
    updateChatConfig: fields => run(supabase.from('guardrail_config').update(pick(fields, ['bot_name', 'persona', 'rules', 'max_messages_per_team'])).eq('id', true)),
    // AI runs on the server (api/*.js) so the Gemini key and the service key never reach the browser.
    aiScore: submissionId => callServer(supabase, '/api/ai-score', { submissionId }),
    aiScoreRound: roundId => callServer(supabase, '/api/ai-score-round', { roundId }),
    aiTest: () => callServer(supabase, '/api/ai-test', {}),
    guardrailChat: message => callServer(supabase, '/api/guardrail-chat', { message }),
    requeueAi: id => run(supabase.rpc('host_requeue_ai', { p_submission: id })),
    setRole: (userId, role) => run(supabase.rpc('host_set_role', { p_user: userId, p_role: role })),
    flagTeam: (teamId, roundId, reason) => run(supabase.from('team_flags').insert({ team_id: teamId, round_id: roundId || null, reason: String(reason || '').trim() })),
    removeTeamFlag: flagId => run(supabase.from('team_flags').delete().eq('id', flagId)),
    resetCompetition: code => run(supabase.rpc('host_reset_competition', { p_code: String(code ?? '').trim() }))
  };
}
