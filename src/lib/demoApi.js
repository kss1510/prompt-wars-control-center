// DEMO MODE ONLY (npm run dev:demo). Sample data lives in this browser's localStorage and never
// touches Supabase. Personas replace sign-in, so there is NO real authorization here — the
// rules below mirror the database so rehearsals behave like the real event, nothing more.
import { ROUNDS, EVENT_DEFAULTS, SUBMISSION_FIELDS, DEFAULT_ROUND_TASKS, DEFAULT_JUDGE_NOTES, DEFAULT_CHATBOT } from '../data.js';
import { simulateJudge, simulateChatbot } from './aiJudge.js';
import { missingDeliverables, platformChoiceError, scoreError, isRoundAccepting, isRoundClosed, teamSizeIssues, teamsWithoutRepresentative, normalizeNames, memberNamesError, teamRegistrationError, teamRolesError, roundFor } from './rules.js';
import { clearAllSubmissionDrafts } from './submissionDrafts.js';

const KEY = 'pw-demo-v6'; // v6: teams of 2-4 with roles (v5: teams of 5)
const SESSION_KEY = 'pw-demo-v6-session';
const DEMO_SYNC_CHANNEL = 'pw-demo-sync';
const now = () => new Date().toISOString();
const persona = (id, full_name, role) => ({ id, full_name, email: `${id}@demo.local`, role });

function seed() {
  const profiles = [
    persona('demo-host', 'Demo Host', 'host'),
    persona('demo-judge', 'Demo Judge', 'judge'),
    // One account per team: only the representatives sign in. Teammates are names on the team.
    persona('demo-nova-1', 'Asha (demo)', 'student'),
    persona('demo-orbit-1', 'Esha (demo)', 'student'),
    persona('demo-unassigned', 'Jay (demo, unassigned)', 'student'),
    persona('demo-unassigned-2', 'Hari (demo, unassigned)', 'student')
  ];
  const teams = [
    { id: 1, name: 'Demo Team Nova', member_names: ['Asha', 'Bilal', 'Chitra', 'Dev'], member_roles: ['Pilot', 'Prompt Crafter', 'Prompt Crafter', 'Debugger/Verifier'], created_at: now() },
    { id: 2, name: 'Demo Team Orbit', member_names: ['Esha', 'Farhan', 'Gauri', 'Hari'], member_roles: ['Pilot', 'Prompt Crafter', 'Prompt Crafter', 'Debugger/Verifier'], created_at: now() }
  ];
  const memberships = [
    { team_id: 1, user_id: 'demo-nova-1', created_at: now() },
    { team_id: 2, user_id: 'demo-orbit-1', created_at: now() }
  ];
  return {
    seq: 100,
    profiles, teams, memberships,
    settings: { ...EVENT_DEFAULTS },
    rounds: ROUNDS.map(r => ({ id: r.id, name: r.name, max_points: r.max, criteria_max: r.criteria.map(c => c.max),
      duration_minutes: r.minutes, status: 'upcoming', opens_at: null, closes_at: null })),
    platforms: ['ChatGPT', 'Gemini', 'Claude', 'DeepSeek', 'Microsoft Copilot', 'Perplexity'].map((name, i) => ({ id: i + 1, name, is_active: true })),
    selections: [], submissions: [], scores: [], audit: [],
    briefs: ROUNDS.map(r => ({ round_id: r.id, brief: DEFAULT_ROUND_TASKS[r.id], update_text: null, update_released_at: null })),
    judgeNotes: ROUNDS.map(r => ({ round_id: r.id, notes: DEFAULT_JUDGE_NOTES[r.id] })),
    chatConfig: { ...DEFAULT_CHATBOT },
    chatMessages: [],
    teamFlags: []
  };
}

export const DEMO_PERSONAS = () => seed().profiles;

export function createDemoApi(storage = globalThis.localStorage) {
  const listeners = new Set();
  const authListeners = new Set();
  const read = () => {
    try { const raw = storage?.getItem(KEY); if (raw) return JSON.parse(raw); } catch { /* fall through */ }
    return seed();
  };
  let db = read();
  const readSession = () => {
    try {
      const pid = storage?.getItem?.(SESSION_KEY);
      if (pid && db.profiles.some(p => p.id === pid)) return { user: { id: pid, email: `${pid}@demo.local` } };
    } catch { /* fall through */ }
    return null;
  };
  let session = readSession();
  let demoChannel = null;
  if (typeof globalThis.BroadcastChannel === 'function') {
    try {
      demoChannel = new globalThis.BroadcastChannel(DEMO_SYNC_CHANNEL);
      demoChannel?.unref?.();
    } catch { /* ignore */ }
  }
  const syncDb = () => {
    try {
      const raw = storage?.getItem?.(KEY);
      if (raw) db = JSON.parse(raw);
    } catch { /* ignore */ }
  };
  const save = () => {
    try { storage?.setItem(KEY, JSON.stringify(db)); } catch { /* private window */ }
    try { demoChannel?.postMessage({ type: 'DEMO_DATA_CHANGED', at: Date.now() }); } catch { /* ignore */ }
    listeners.forEach(fn => fn());
  };
  const me = () => db.profiles.find(p => p.id === session?.user?.id);
  const role = () => me()?.role;
  const isHost = () => role() === 'host';
  const isStaff = () => ['host', 'judge'].includes(role());
  const teamOf = userId => db.memberships.find(m => m.user_id === userId)?.team_id ?? null;
  const fail = msg => { throw new Error(msg); };
  const need = (ok, msg) => { if (!ok) fail(msg); };
  const audit = (table_name, action, old_data, new_data, reason = null) =>
    db.audit.unshift({ id: ++db.seq, table_name, action, old_data, new_data, actor: me()?.id, actor_role: role(), reason, created_at: now() });
  const fullyScored = s => db.scores.filter(x => x.submission_id === s.id).length === roundFor(s.round_id).criteria.length;
  const syncStatus = s => {
    if (s.status === 'Rejected') return;
    if (fullyScored(s)) s.status = 'Scored';
    else if (db.scores.some(x => x.submission_id === s.id)) s.status = 'Under review';
  };
  const round = id => db.rounds.find(r => r.id === Number(id));

  function roundScores() {
    return db.teams.flatMap(t => db.rounds.map(r => {
      const s = db.submissions.find(x => x.team_id === t.id && x.round_id === r.id && x.status === 'Scored' && fullyScored(x));
      const points = s ? db.scores.filter(x => x.submission_id === s.id).reduce((n, x) => n + x.points, 0) : 0;
      return { team_id: t.id, team_name: t.name, round_id: r.id, points, scored: Boolean(s) };
    }));
  }

  return {
    mode: 'demo',
    close() {
      try { demoChannel?.close?.(); } catch { /* ignore */ }
      demoChannel = null;
    },
    personas: () => db.profiles,
    reset() {
      db = seed();
      try {
        storage?.removeItem?.(SESSION_KEY);
        clearAllSubmissionDrafts(storage);
      } catch { /* ignore */ }
      save();
    },
    async resetCompetition(code) {
      syncDb();
      need(isHost(), 'Only the event host can reset the competition.');
      need(String(code ?? '').trim() === '0407', 'Invalid confirmation code.');
      const submissions_deleted = db.submissions.length;
      const teams_deleted = db.teams.length;
      const students_deleted = db.profiles.filter(p => p.role === 'student').length;
      db.submissions = [];
      db.scores = [];
      db.teamFlags = [];
      db.chatMessages = [];
      db.selections = [];
      db.memberships = [];
      db.teams = [];
      db.profiles = db.profiles.filter(p => p.role !== 'student');
      db.audit = [];
      db.rounds = db.rounds.map(r => {
        const def = ROUNDS.find(x => x.id === r.id);
        return { ...r, status: 'upcoming', opens_at: null, closes_at: null, duration_minutes: def?.minutes ?? r.duration_minutes };
      });
      db.briefs = db.briefs.map(b => (b.round_id === 4 ? { ...b, update_released_at: null } : b));
      db.settings = { ...db.settings, teams_locked: false, leaderboard_visible: true };
      clearAllSubmissionDrafts(storage);
      save();
      return { submissions_deleted, teams_deleted, students_deleted };
    },
    auth: {
      getSession: async () => session,
      onChange: cb => { authListeners.add(cb); return () => authListeners.delete(cb); },
      async signIn(personaId) {
        need(db.profiles.some(p => p.id === personaId), 'Unknown demo persona.');
        session = { user: { id: personaId, email: `${personaId}@demo.local` } };
        try { storage?.setItem?.(SESSION_KEY, personaId); } catch { /* private window */ }
        authListeners.forEach(fn => fn(session));
        return session;
      },
      signUp: async () => fail('Demo mode uses sample personas instead of accounts.'),
      async signOut() {
        session = null;
        try { storage?.removeItem?.(SESSION_KEY); } catch { /* private window */ }
        authListeners.forEach(fn => fn(null));
      }
    },

    async loadAll() {
      db = read();
      const profile = me();
      need(profile, 'Choose a demo persona.');
      const staff = isStaff();
      const myTeam = teamOf(profile.id);
      const visible = staff || db.settings.leaderboard_visible;
      const ownSubs = db.submissions
        .filter(s => staff || s.team_id === myTeam)
        .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0) || (b.id || 0) - (a.id || 0));
      return structuredClone({
        profile, teams: db.teams,
        memberships: db.memberships.filter(m => staff || m.user_id === profile.id),
        submissions: ownSubs,
        scores: db.scores.filter(x => staff || ownSubs.some(s => s.id === x.submission_id)),
        roundScores: roundScores().filter(r => visible || r.team_id === myTeam),
        settings: db.settings, rounds: db.rounds, platforms: db.platforms,
        selections: db.selections.filter(s => staff || s.team_id === myTeam),
        profiles: staff ? db.profiles : [],
        audit: isHost() ? db.audit.slice(0, 200) : [],
        briefs: db.briefs.filter(b => staff || round(b.round_id)?.status !== 'upcoming'),
        judgeNotes: staff ? db.judgeNotes : [],
        chatConfig: staff || round(2)?.status !== 'upcoming' ? db.chatConfig : null,
        chatMessages: db.chatMessages.filter(m => staff || m.team_id === myTeam),
        teamFlags: staff ? (db.teamFlags || []) : []
      });
    },

    subscribe(onChange) {
      listeners.add(onChange);
      const onStorage = e => { if (e.key === KEY) onChange(); };
      const onChannel = () => onChange();
      globalThis.addEventListener?.('storage', onStorage);
      demoChannel?.addEventListener?.('message', onChannel);
      return () => {
        listeners.delete(onChange);
        globalThis.removeEventListener?.('storage', onStorage);
        demoChannel?.removeEventListener?.('message', onChannel);
      };
    },

    async selectPlatform(roundId, platformId) {
      syncDb();
      const teamId = teamOf(me()?.id);
      const error = platformChoiceError({ platforms: db.platforms, selections: db.selections, submissions: db.submissions,
        teamId, roundId, platformId, roundOpenOrUpcoming: !isRoundClosed(round(roundId)) });
      need(!error, error);
      const existing = db.selections.find(s => s.team_id === teamId && s.round_id === roundId);
      const before = existing ? { ...existing } : null;
      if (existing) Object.assign(existing, { platform_id: platformId, selected_by: me().id, updated_at: now() });
      else db.selections.push({ team_id: teamId, round_id: roundId, platform_id: platformId, selected_by: me().id, updated_at: now() });
      db.submissions.filter(s => s.team_id === teamId && s.round_id === roundId).forEach(s => { s.platform_id = platformId; });
      audit('team_round_platforms', before ? 'UPDATE' : 'INSERT', before, { team_id: teamId, round_id: roundId, platform_id: platformId });
      save();
    },
    async hostSetPlatform(teamId, roundId, platformId, reason) {
      syncDb();
      need(isHost(), 'Only a host can correct AI platform declarations.');
      need(reason && reason.trim().length >= 3, 'Give a short reason for the correction (it is recorded in the audit log).');
      const existing = db.selections.find(s => s.team_id === teamId && s.round_id === roundId);
      const before = existing ? { ...existing } : null;
      if (!platformId) {
        need(!db.submissions.some(s => s.team_id === teamId && s.round_id === roundId), 'This round has submissions linked to its platform. Choose a replacement platform instead of clearing it.');
        db.selections = db.selections.filter(s => s !== existing);
      } else {
        const used = db.selections.find(s => s.team_id === teamId && s.platform_id === platformId && s.round_id !== roundId);
        need(!used, `This team already uses that platform in Round ${used?.round_id}. Change that round first.`);
        if (existing) Object.assign(existing, { platform_id: platformId, selected_by: me().id, updated_at: now() });
        else db.selections.push({ team_id: teamId, round_id: roundId, platform_id: platformId, selected_by: me().id, updated_at: now() });
        db.submissions.filter(s => s.team_id === teamId && s.round_id === roundId).forEach(s => { s.platform_id = platformId; });
      }
      audit('team_round_platforms', 'UPDATE', before, { team_id: teamId, round_id: roundId, platform_id: platformId }, reason.trim());
      save();
    },

    async submit(fields) {
      syncDb();
      const teamId = Number(fields.team_id);
      const roundId = Number(fields.round_id);
      need(isHost() || teamOf(me()?.id) === teamId, 'You do not have permission to do that.');
      need(isHost() || isRoundAccepting(round(roundId)), `Round ${roundId} (${round(roundId)?.name}) is not open for submissions.`);
      const declared = db.selections.find(s => s.team_id === teamId && s.round_id === roundId);
      need(declared, `Select your team's AI platform for Round ${roundId} before submitting.`);
      need(!db.submissions.some(s => s.team_id === teamId && s.round_id === roundId && s.status !== 'Rejected'),
        `Your team already has a submission for Round ${roundId}. Edit it instead.`);
      const problems = missingDeliverables(roundId, fields);
      need(!problems.length, problems[0]);
      const row = { id: ++db.seq, team_id: teamId, round_id: roundId, platform_id: declared.platform_id, status: 'Submitted',
        submitted_by: me().id, created_at: now(), updated_at: now(), demo_verified: false, rejection_reason: null,
        ai_status: 'pending', ai_error: null, ai_model: null, ai_flagged: false };
      for (const k of SUBMISSION_FIELDS) row[k] = typeof fields[k] === 'string' ? (fields[k].trim() || null) : (fields[k] ?? null);
      db.submissions.unshift(row);
      audit('submissions', 'INSERT', null, row);
      save();
      return { id: row.id };
    },
    async getSubmissionHtml(id) {
      syncDb();
      return db.submissions.find(x => x.id === id)?.artifact_html ?? null;
    },
    async updateSubmission(id, fields) {
      syncDb();
      const s = db.submissions.find(x => x.id === id);
      need(s, 'Submission not found.');
      need(!(isStaff() && !isHost()), 'Judges cannot edit a team\'s work.');
      if (!isHost()) {
        need(teamOf(me()?.id) === s.team_id, 'You do not have permission to do that.');
        need(s.status === 'Submitted' && isRoundAccepting(round(s.round_id)), 'This submission can no longer be edited (the round closed or review has started).');
      }
      const next = { ...s };
      for (const k of SUBMISSION_FIELDS) if (k in fields) next[k] = typeof fields[k] === 'string' ? (fields[k].trim() || null) : fields[k];
      const problems = missingDeliverables(s.round_id, next);
      need(!problems.length, problems[0]);
      audit('submissions', 'UPDATE', { ...s }, next);
      Object.assign(s, next, { updated_at: now() });
      save();
    },
    async autoSubmitRound(roundId, explicitTeamId = null, fields = {}) {
      syncDb();
      const uid = me()?.id;
      need(uid, 'Sign in first.');
      const teamId = Number(explicitTeamId ?? teamOf(uid));
      need(teamId, 'You are not assigned to a team.');
      need(isHost() || teamOf(uid) === teamId, 'Only a team member or host can auto-submit for this team.');
      const r = round(roundId);
      need(r && r.status !== 'upcoming' && r.opens_at, `Round ${roundId} has not started yet.`);
      if (!isHost()) {
        const closesMs = r.closes_at ? new Date(r.closes_at).getTime() : NaN;
        const cur = Date.now();
        need(Number.isFinite(closesMs) && cur >= closesMs - 2000 && cur <= closesMs + 120000,
          `Auto-submit grace window for Round ${roundId} has expired.`);
      }
      const existing = db.submissions.find(s => s.team_id === teamId && s.round_id === Number(roundId) && s.status !== 'Rejected');
      if (existing && existing.status !== 'Submitted') return null;

      const cleaned = {};
      for (const k of SUBMISSION_FIELDS) {
        const raw = typeof fields?.[k] === 'string' ? fields[k].trim() : '';
        if (raw) cleaned[k] = raw;
      }
      const extraNotes = [];
      for (const [k, label] of [['evidence_url', 'evidence'], ['chat_url', 'chat']]) {
        if (cleaned[k] && (!/^https?:\/\//i.test(cleaned[k]) || /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(cleaned[k]))) {
          extraNotes.push(`[Auto-submitted draft ${label} link: ${cleaned[k]}]`);
          delete cleaned[k];
        }
      }
      if (Number(roundId) === 2 && (!cleaned.prompt_text || !cleaned.output_text)) {
        const mine = db.chatMessages.filter(m => m.team_id === teamId);
        const fmt = role => mine.filter(m => m.role === role).map((m, i) => `${i + 1}. ${m.content}`).join('\n');
        if (!cleaned.prompt_text && fmt('user')) cleaned.prompt_text = fmt('user');
        if (!cleaned.output_text && fmt('bot')) cleaned.output_text = fmt('bot');
      }
      if (!Object.keys(cleaned).length) return null;

      let declared = db.selections.find(s => s.team_id === teamId && s.round_id === Number(roundId));
      if (!declared) {
        const usedIds = new Set(db.selections.filter(s => s.team_id === teamId).map(s => s.platform_id));
        const unused = db.platforms.filter(p => p.is_active && !usedIds.has(p.id));
        const chatUrl = (cleaned.chat_url || '').toLowerCase();
        const urlHint = chatUrl.match(/chatgpt\.com|openai\.com/) ? 'chatgpt'
          : chatUrl.match(/gemini\.google\.com/) ? 'gemini'
          : chatUrl.match(/claude\.ai/) ? 'claude'
          : chatUrl.match(/deepseek\.com/) ? 'deepseek'
          : chatUrl.match(/copilot\.microsoft\.com/) ? 'copilot'
          : chatUrl.match(/perplexity\.ai/) ? 'perplexity' : '';
        const plat = (urlHint && unused.find(p => p.name.toLowerCase().includes(urlHint))) || unused[0];
        need(plat, `No unused active AI platform is available to auto-submit Round ${roundId}.`);
        declared = { team_id: teamId, round_id: Number(roundId), platform_id: plat.id, selected_by: uid, updated_at: now() };
        db.selections.push(declared);
        audit('team_round_platforms', 'INSERT', null, declared, 'Auto-submitted when round ended');
        extraNotes.push(`[Platform auto-assigned to ${plat.name}]`);
      }

      const tag = ['[Auto-submitted when timer ended]', ...extraNotes].join(' ');
      if (existing) {
        const next = { ...existing, ...cleaned };
        const baseNote = cleaned.notes || existing.notes || '';
        next.notes = baseNote.includes('[Auto-submitted') ? baseNote : (baseNote ? `${baseNote}\n${tag}` : tag);
        audit('submissions', 'UPDATE', { ...existing }, next, 'Auto-submitted when round ended');
        Object.assign(existing, next, { updated_at: now() });
        save();
        return existing.id;
      }

      const row = {
        id: ++db.seq, team_id: teamId, round_id: Number(roundId), platform_id: declared.platform_id,
        status: 'Submitted', submitted_by: uid, created_at: now(), updated_at: now(),
        demo_verified: false, rejection_reason: null, ai_status: 'pending', ai_error: null, ai_model: null, ai_flagged: false
      };
      for (const k of SUBMISSION_FIELDS) row[k] = cleaned[k] ?? null;
      row.title = cleaned.title || `Round ${roundId} Auto-submit`;
      row.prompt_text = cleaned.prompt_text || '[Auto-submitted when time ended — prompt not entered]';
      row.notes = cleaned.notes ? `${cleaned.notes}\n${tag}` : tag;
      db.submissions.unshift(row);
      audit('submissions', 'INSERT', null, row, 'Auto-submitted when round ended');
      save();
      return row.id;
    },
    async setStatus(id, status, reason = null) {
      const s = db.submissions.find(x => x.id === id);
      need(isStaff(), 'Only judges and hosts can change a submission\'s review status.');
      need(isHost() || (status !== 'Rejected' && s.status !== 'Rejected'), 'Only a host can reject or restore a submission.');
      need(status !== 'Scored' || fullyScored(s), 'Score every rubric criterion before marking the submission as Scored.');
      if (s.status === 'Rejected' && status !== 'Rejected') {
        need(!db.submissions.some(x => x !== s && x.team_id === s.team_id && x.round_id === s.round_id && x.status !== 'Rejected'),
          `This team already has another active submission for Round ${s.round_id}.`);
      }
      audit('submissions', 'UPDATE', { ...s }, { ...s, status }, reason);
      Object.assign(s, { status, rejection_reason: status === 'Rejected' ? reason : s.rejection_reason, reviewed_by: me().id, updated_at: now() });
      save();
    },
    async setDemoVerified(id, value) {
      syncDb();
      need(isStaff(), 'Only judges and hosts can verify a local demo.');
      const s = db.submissions.find(x => x.id === id);
      need(s, 'Submission not found.');
      Object.assign(s, { demo_verified: value, demo_verified_by: value ? me().id : null, demo_verified_at: value ? now() : null });
      save();
    },
    async deleteSubmission(id) {
      need(isHost(), 'Only a host can delete a submission.');
      db.submissions = db.submissions.filter(s => s.id !== id);
      db.scores = db.scores.filter(x => x.submission_id !== id);
      save();
    },
    async saveScores(submissionId, points, feedback) {
      need(isStaff(), 'Only judges and hosts can enter scores.');
      const s = db.submissions.find(x => x.id === submissionId);
      need(s, 'Submission not found.');
      need(s.status !== 'Rejected', 'Rejected submissions cannot be scored.');
      const error = scoreError(s.round_id, points);
      need(!error, error);
      points.forEach((p, i) => {
        const existing = db.scores.find(x => x.submission_id === submissionId && x.criterion_index === i);
        const row = { submission_id: submissionId, criterion_index: i, points: Number(p), feedback: feedback?.trim() || null, scored_by: me().id, source: 'human', updated_at: now() };
        audit('scores', existing ? 'UPDATE' : 'INSERT', existing ? { ...existing } : null, row);
        if (existing) Object.assign(existing, row); else db.scores.push({ id: ++db.seq, ...row });
      });
      syncStatus(s);
      save();
      return points.reduce((n, p) => n + Number(p), 0);
    },

    async createTeam(name, repId = null, memberNames = [], memberRoles = []) {
      syncDb();
      need(isHost(), 'Only a host can manage teams.');
      need(!db.settings.teams_locked, 'Teams are finalized. Unlock teams before creating or deleting a team.');
      need(name.trim().length >= 1 && name.trim().length <= 60, 'Team names must be 1–60 characters.');
      need(!db.teams.some(t => t.name.toLowerCase() === name.trim().toLowerCase()), 'A team with that name already exists.');
      const rawNames = memberNames || [];
      const rawRoles = memberRoles || [];
      const paired = rawNames.map((n, i) => [String(n || '').trim().slice(0, 80), String(rawRoles[i] || '').trim()]).filter(([n]) => n);
      const names = paired.map(([n]) => n);
      const roles = paired.map(([, r]) => r);
      const cleanRoles = roles.some(Boolean) ? roles : [];
      const problem = memberNamesError(names, db.settings.team_max_size) || teamRolesError(names, cleanRoles, { required: false });
      need(!problem, problem);
      const team = { id: ++db.seq, name: name.trim(), member_names: names, member_roles: cleanRoles, created_at: now() };
      db.teams.push(team);
      audit('teams', 'INSERT', null, team);
      save();
      if (repId) await this.addMember(team.id, repId);
      return { id: team.id };
    },
    async renameTeam(id, name) {
      syncDb();
      need(isHost(), 'Only a host can manage teams.');
      const trimmed = String(name || '').trim();
      need(trimmed.length >= 1 && trimmed.length <= 60, 'Team names must be 1–60 characters.');
      need(!db.teams.some(t => t.id !== id && t.name.toLowerCase() === trimmed.toLowerCase()), 'A team with that name already exists.');
      const t = db.teams.find(x => x.id === id);
      need(t, 'Team not found.');
      audit('teams', 'UPDATE', { ...t }, { ...t, name: trimmed });
      t.name = trimmed;
      save();
    },
    async setMemberNames(id, memberNames, memberRoles = []) {
      syncDb();
      need(isHost(), 'Only a host can manage teams.');
      const paired = (memberNames || []).map((n, i) => [String(n || '').trim().slice(0, 80), String(memberRoles?.[i] || '').trim()]).filter(([n]) => n);
      const names = paired.map(([n]) => n);
      const rawRoles = paired.map(([, r]) => r);
      const roles = rawRoles.some(Boolean) ? rawRoles : [];
      const problem = memberNamesError(names, db.settings.team_max_size) || teamRolesError(names, roles, { required: false });
      need(!problem, problem);
      const t = db.teams.find(x => x.id === id);
      need(t, 'Team not found.');
      audit('teams', 'UPDATE', { ...t }, { ...t, member_names: names, member_roles: roles });
      Object.assign(t, { member_names: names, member_roles: roles });
      save();
    },
    async deleteTeam(id) {
      syncDb();
      need(isHost(), 'Only a host can manage teams.');
      const t = db.teams.find(x => x.id === id);
      need(t, 'Team not found.');
      const subIds = new Set(db.submissions.filter(s => s.team_id === id).map(s => s.id));
      db.scores = db.scores.filter(sc => !subIds.has(sc.submission_id));
      db.submissions = db.submissions.filter(s => s.team_id !== id);
      db.teamFlags = (db.teamFlags || []).filter(f => f.team_id !== id);
      db.chatMessages = (db.chatMessages || []).filter(m => m.team_id !== id);
      db.teams = db.teams.filter(x => x.id !== id);
      db.memberships = db.memberships.filter(m => m.team_id !== id);
      db.selections = db.selections.filter(s => s.team_id !== id);
      audit('teams', 'DELETE', { ...t }, null);
      save();
    },
    async registerTeam(teamName, memberNames, memberRoles = []) {
      syncDb();
      need(me(), 'Sign in first.');
      need(role() === 'student', 'Organizer and judge accounts do not register a team.');
      need(!teamOf(me().id), 'Your account already represents a team.');
      need(!db.settings.teams_locked, 'Team registration is closed (teams are finalized). Contact the event host.');
      const paired = (memberNames || []).map((n, i) => [String(n || '').trim().slice(0, 80), String(memberRoles?.[i] || '').trim()]).filter(([n]) => n);
      const names = paired.map(([n]) => n);
      const roles = paired.map(([, r]) => r);
      const error = teamRegistrationError({ teamName, names, roles, min: db.settings.team_min_size, max: db.settings.team_max_size, takenNames: db.teams.map(t => t.name) });
      need(!error, error);
      const team = { id: ++db.seq, name: teamName.trim().slice(0, 60), member_names: names, member_roles: roles, created_at: now() };
      db.teams.push(team);
      db.memberships.push({ team_id: team.id, user_id: me().id, created_at: now() });
      audit('teams', 'INSERT', null, team);
      save();
      return team.id;
    },
    async updateMyTeam(teamName, memberNames, memberRoles = []) {
      syncDb();
      const tid = teamOf(me()?.id);
      need(tid, 'Your account is not linked to a team.');
      need(!db.settings.teams_locked, 'Team registration is closed (teams are finalized). Contact the event host.');
      const paired = (memberNames || []).map((n, i) => [String(n || '').trim().slice(0, 80), String(memberRoles?.[i] || '').trim()]).filter(([n]) => n);
      const names = paired.map(([n]) => n);
      const roles = paired.map(([, r]) => r);
      const error = teamRegistrationError({ teamName, names, roles, min: db.settings.team_min_size, max: db.settings.team_max_size,
        takenNames: db.teams.filter(t => t.id !== tid).map(t => t.name) });
      need(!error, error);
      const t = db.teams.find(x => x.id === tid);
      audit('teams', 'UPDATE', { ...t }, { ...t, name: teamName.trim().slice(0, 60), member_names: names, member_roles: roles });
      Object.assign(t, { name: teamName.trim().slice(0, 60), member_names: names, member_roles: roles });
      save();
    },
    /** Link the team's single representative account. */
    async addMember(teamId, userId) {
      need(isHost(), 'Only a host can change team membership.');
      need(db.profiles.find(p => p.id === userId)?.role === 'student', 'Only student accounts can be team members.');
      need(!db.memberships.some(m => m.user_id === userId), 'That account already represents a team.');
      need(!db.memberships.some(m => m.team_id === teamId), 'This team already has its representative account. Remove it first to assign a different one.');
      db.memberships.push({ team_id: teamId, user_id: userId, created_at: now() });
      audit('team_members', 'INSERT', null, { team_id: teamId, user_id: userId });
      save();
    },
    async removeMember(teamId, userId) {
      need(isHost(), 'Only a host can change team membership.');
      db.memberships = db.memberships.filter(m => !(m.team_id === teamId && m.user_id === userId));
      audit('team_members', 'DELETE', { team_id: teamId, user_id: userId }, null);
      save();
    },
    async setTeamsLocked(locked) {
      need(isHost(), 'Only a host can finalize teams.');
      if (locked) {
        need(db.teams.length, 'Create teams before finalizing.');
        const issues = [
          ...teamSizeIssues(db.teams, db.settings.team_min_size, db.settings.team_max_size).map(i => i.message.replace(/\.$/, '')),
          ...teamsWithoutRepresentative(db.teams, db.memberships).map(t => `${t.name} has no representative account`)
        ];
        need(!issues.length, `Cannot finalize: ${issues.join('; ')}.`);
      }
      db.settings.teams_locked = locked;
      save();
    },
    /** Rows: one per participant {team, name, email?}; email only on the representative's row. */
    async importRoster(rows, apply) {
      need(isHost(), 'Only a host can import a roster.');
      need(!db.settings.teams_locked, 'Teams are finalized. Unlock teams before importing.');
      const { team_min_size: min, team_max_size: max } = db.settings;
      const report = [];
      const plan = new Map();
      const repEmails = new Set();
      rows.forEach((r, i) => {
        const team = (r.team || '').trim(), name = (r.name || '').trim(), email = (r.email || '').trim().toLowerCase() || null;
        let message = null;
        if (!team || !name) message = 'Team and name are required.';
        else {
          const key = team.toLowerCase();
          const info = plan.get(key) || { name: team, names: [], emails: [] };
          if (info.names.some(n => n.toLowerCase() === name.toLowerCase())) message = 'This name is listed twice for the team.';
          else {
            info.names.push(name);
            if (email) {
              const p = db.profiles.find(x => x.email.toLowerCase() === email);
              const current = p && db.teams.find(t => t.id === teamOf(p.id));
              if (!p) message = 'No registered account with this email (the representative must sign up first).';
              else if (p.role !== 'student') message = `Account is a ${p.role}, not a student.`;
              else if (repEmails.has(email)) message = 'This email is already a representative in this file.';
              else if (current && current.name.toLowerCase() !== key) message = `This account already represents team ${current.name}.`;
              else { info.emails.push(email); repEmails.add(email); }
            }
          }
          plan.set(key, info);
        }
        report.push({ row: i + 1, team, name, email, status: message ? 'error' : 'ok', message: message || (email ? 'Representative (signs in and submits).' : 'Member.') });
      });
      for (const [key, info] of plan) {
        const n = info.names.length;
        if (info.emails.length > 1) report.push({ row: null, team: info.name, status: 'error', message: 'More than one representative email: each team has exactly one account.' });
        if (n < min || n > max) report.push({ row: null, team: info.name, status: 'error', message: `Lists ${n} member${n === 1 ? '' : 's'}; teams need ${min}–${max}.` });
        const existing = db.teams.find(t => t.name.toLowerCase() === key);
        const rep = existing && db.memberships.find(m => m.team_id === existing.id);
        const repEmail = rep && db.profiles.find(p => p.id === rep.user_id)?.email.toLowerCase();
        if (repEmail && info.emails.length === 1 && repEmail !== info.emails[0])
          report.push({ row: null, team: info.name, status: 'error', message: 'This team already has a different representative. Remove it on the Teams page first.' });
      }
      const errors = report.filter(r => r.status === 'error').length;
      if (apply && !errors) {
        for (const [key, info] of plan) {
          let t = db.teams.find(x => x.name.toLowerCase() === key);
          if (!t) {
            const created = await this.createTeam(info.name, null, info.names);
            t = db.teams.find(x => x.id === created.id);
          } else Object.assign(t, { member_names: info.names, member_roles: [] }); // imported names: old roles no longer line up
          if (info.emails.length === 1 && !db.memberships.some(m => m.team_id === t.id)) {
            await this.addMember(t.id, db.profiles.find(p => p.email.toLowerCase() === info.emails[0]).id);
          }
        }
        save();
      }
      return { ok: !errors, applied: apply && !errors, errors, rows: report };
    },

    async updateRound(id, status, minutes = null) {
      syncDb();
      need(isHost(), 'Only a host can open or close rounds.');
      const r = round(id);
      need(r, 'Unknown round.');
      if (minutes !== null && minutes !== undefined) {
        need(Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 120, 'Round duration must be 1–120 minutes.');
      }
      const nextMins = minutes !== null && minutes !== undefined ? Number(minutes) : r.duration_minutes;
      const before = { ...r };
      if (status === 'open') {
        const opensAt = r.status === 'open' && r.opens_at ? r.opens_at : now();
        const closesAt = new Date(Date.now() + nextMins * 60000).toISOString();
        const totalMins = r.status === 'open' && r.opens_at
          ? Math.max(1, Math.min(120, Math.round((new Date(closesAt).getTime() - new Date(opensAt).getTime()) / 60000)))
          : nextMins;
        Object.assign(r, { status, opens_at: opensAt, closes_at: closesAt, duration_minutes: totalMins });
      }
      else if (status === 'closed') Object.assign(r, { status, closes_at: !r.closes_at || new Date(r.closes_at) > new Date() ? now() : r.closes_at });
      else {
        Object.assign(r, { status: 'upcoming', opens_at: null, closes_at: null, duration_minutes: nextMins });
        if (Number(id) === 4) {
          const b4 = db.briefs.find(x => x.round_id === 4);
          if (b4) b4.update_released_at = null;
        }
      }
      audit('rounds', 'UPDATE', before, { ...r });
      save();
      return r;
    },
    async addPlatform(name) {
      syncDb();
      need(isHost(), 'Only a host can manage AI platforms.');
      need(name.trim() && name.trim().length <= 40, 'Platform names must be 1–40 characters.');
      need(!db.platforms.some(p => p.name.toLowerCase() === name.trim().toLowerCase()), 'That AI platform is already on the list.');
      const p = { id: ++db.seq, name: name.trim(), is_active: true };
      db.platforms.push(p);
      audit('ai_platforms', 'INSERT', null, p);
      save();
    },
    async updatePlatform(id, fields) {
      syncDb();
      need(isHost(), 'Only a host can manage AI platforms.');
      const p = db.platforms.find(x => x.id === id);
      need(p, 'Platform not found.');
      audit('ai_platforms', 'UPDATE', { ...p }, { ...p, ...fields });
      Object.assign(p, fields);
      save();
    },
    async updateSettings(fields) {
      syncDb();
      need(isHost(), 'Only a host can change event settings.');
      const next = { ...db.settings, ...fields };
      need(new Date(next.ends_at) > new Date(next.starts_at), 'The event must end after it starts.');
      need(Number.isInteger(next.team_min_size) && Number.isInteger(next.team_max_size) && next.team_min_size >= 1 && next.team_min_size <= next.team_max_size && next.team_max_size <= 10, 'Team size limits are invalid.');
      audit('event_settings', 'UPDATE', { ...db.settings }, next);
      db.settings = next;
      save();
    },
    async updateBrief(roundId, fields) {
      syncDb();
      need(isHost(), 'Only a host can edit round tasks.');
      const b = db.briefs.find(x => x.round_id === roundId);
      need(b, 'Round brief not found.');
      audit('round_briefs', 'UPDATE', { ...b }, { ...b, ...fields });
      Object.assign(b, fields);
      save();
    },
    async updateJudgeNotes(roundId, notes) {
      syncDb();
      need(isHost(), 'Only a host can edit judge notes.');
      const n = db.judgeNotes.find(x => x.round_id === roundId);
      need(n, 'Judge notes row not found.');
      n.notes = notes;
      save();
    },
    async updateChatConfig(fields) {
      syncDb();
      need(isHost(), 'Only a host can change the chatbot.');
      const next = { ...db.chatConfig, ...fields };
      const botName = String(next.bot_name || '').trim();
      const maxMsgs = Number(next.max_messages_per_team);
      need(botName.length >= 1 && botName.length <= 60, 'Chatbot name must be 1–60 characters.');
      need(Number.isInteger(maxMsgs) && maxMsgs >= 1 && maxMsgs <= 200, 'Messages per team must be a whole number from 1 to 200.');
      audit('guardrail_config', 'UPDATE', { ...db.chatConfig }, { ...next, bot_name: botName, max_messages_per_team: maxMsgs });
      Object.assign(db.chatConfig, { ...fields, bot_name: botName, max_messages_per_team: maxMsgs });
      save();
    },
    /** Simulated AI judge for a closed round (demo only): same rules as the server, deterministic scores. */
    async aiScoreRound(roundId) {
      need(isHost(), 'Only a host can run the AI judge for a round.');
      need(db.settings.ai_judging, 'AI judging is switched off by the host.');
      need(isRoundClosed(round(roundId)), 'The AI judge scores all teams together once the round closes. Close the round first.');
      const pending = db.submissions.filter(s => s.round_id === Number(roundId) && s.status !== 'Rejected' && ['pending', 'failed', 'scoring'].includes(s.ai_status));
      for (const s of pending) await this.aiScore(s.id);
      return { scored: pending.length, remaining: 0 };
    },
    async aiTest() {
      need(isHost(), 'Only a host can test the AI connection.');
      return { ok: true, model: 'demo-simulated-judge', reply: 'OK (simulated — demo mode makes no real AI calls)' };
    },
    /** Simulated AI judge for one submission (demo only). */
    async aiScore(submissionId) {
      const s = db.submissions.find(x => x.id === submissionId);
      need(s, 'Submission not found.');
      need(isHost(), 'Only a host can re-run the AI judge.');
      need(db.settings.ai_judging, 'AI judging is switched off by the host.');
      need(s.status !== 'Rejected', 'Rejected submissions are not scored.');
      if (db.scores.some(x => x.submission_id === s.id && x.source === 'human')) {
        Object.assign(s, { ai_status: 'scored', ai_error: 'Kept the human score.' });
        save();
        return { status: 'scored' };
      }
      const result = simulateJudge(s, {
        platforms: db.platforms,
        brief: db.briefs.find(b => b.round_id === s.round_id) || null,
        transcript: s.round_id === 2 ? db.chatMessages.filter(m => m.team_id === s.team_id) : null
      });
      db.scores = db.scores.filter(x => x.submission_id !== s.id);
      result.points.forEach((p, i) => db.scores.push({ id: ++db.seq, submission_id: s.id, criterion_index: i, points: p,
        feedback: result.reasons[i], scored_by: null, source: 'ai', updated_at: now() }));
      Object.assign(s, { ai_status: 'scored', ai_error: null, ai_model: result.model, ai_flagged: result.flagged, ai_scored_at: now() });
      syncStatus(s);
      audit('scores', 'INSERT', null, { submission_id: s.id, points: result.points, source: 'ai' });
      save();
      return { status: 'scored', total: result.points.reduce((a, b) => a + b, 0), ...result };
    },
    async requeueAi(submissionId) {
      syncDb();
      need(isHost(), 'Only a host can re-run the AI judge.');
      const s = db.submissions.find(x => x.id === submissionId);
      need(s, 'Submission not found.');
      db.scores = db.scores.filter(x => !(x.submission_id === submissionId && x.source === 'ai'));
      if (s.status === 'Scored') s.status = 'Under review';
      Object.assign(s, { ai_status: 'pending', ai_error: null });
      save();
    },
    /** Simulated Round 2 chatbot (demo only). */
    async guardrailChat(message) {
      syncDb();
      const text = String(message ?? '').trim();
      need(text, 'Type a message first.');
      need(text.length <= 1000, 'Keep each message under 1000 characters.');
      need(db.settings.ai_chatbot, 'The Round 2 chatbot is switched off by the host.');
      const cfg = db.chatConfig;
      const staff = isStaff();
      const teamId = staff ? null : teamOf(me()?.id);
      if (!staff) {
        need(teamId, 'Your account is not linked to a team.');
        need(isRoundAccepting(round(2)), 'The chatbot is available only while Round 2 is open.');
      }
      const history = teamId ? db.chatMessages.filter(m => m.team_id === teamId) : [];
      const reply = simulateChatbot(cfg, text, history);
      if (staff) return { reply, remaining: null, preview: true };
      const used = history.filter(m => m.role === 'user').length;
      need(used < cfg.max_messages_per_team, `Your team has used all ${cfg.max_messages_per_team} messages for this round.`);
      db.chatMessages.push({ id: ++db.seq, team_id: teamId, role: 'user', content: text, created_at: now() },
        { id: ++db.seq, team_id: teamId, role: 'bot', content: reply, created_at: now() });
      save();
      return { reply, remaining: cfg.max_messages_per_team - used - 1, preview: false };
    },
    async setRole(userId, newRole) {
      syncDb();
      need(isHost(), 'Only a host can change roles.');
      need(userId !== me().id, 'You cannot change your own role.');
      need(newRole === 'student' || !teamOf(userId), 'Remove this person from their team before making them a judge or host.');
      const p = db.profiles.find(x => x.id === userId);
      need(p, 'Unknown account.');
      audit('profiles', 'UPDATE', { ...p }, { ...p, role: newRole });
      p.role = newRole;
      save();
    },
    async flagTeam(teamId, roundId, reason) {
      syncDb();
      need(isStaff(), 'Only volunteers, judges and hosts can flag a team.');
      const team = db.teams.find(x => x.id === Number(teamId));
      need(team, 'Unknown team.');
      const clean = String(reason || '').trim();
      need(clean.length >= 3, 'Enter a short reason for the flag (at least 3 characters).');
      need(clean.length <= 500, 'Keep the flag reason under 500 characters.');
      const row = { id: ++db.seq, team_id: Number(teamId), round_id: roundId ? Number(roundId) : null, reason: clean, flagged_by: me().id, created_at: now() };
      (db.teamFlags ||= []).unshift(row);
      audit('team_flags', 'INSERT', null, row);
      save();
    },
    async removeTeamFlag(flagId) {
      syncDb();
      need(isStaff(), 'Only volunteers, judges and hosts can manage flags.');
      const list = db.teamFlags || [];
      const idx = list.findIndex(f => f.id === flagId);
      need(idx >= 0, 'Flag not found.');
      const flag = list[idx];
      need(isHost() || flag.flagged_by === me().id, 'Only a host or the volunteer who logged this flag can remove it.');
      list.splice(idx, 1);
      audit('team_flags', 'DELETE', flag, null);
      save();
    }
  };
}
