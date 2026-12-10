// Pure event rules shared by the UI and demo mode. The database enforces the same rules
// independently (supabase/migrations/20261017090000_event_readiness.sql) — these exist for
// fast, friendly feedback, never as the security boundary.
import { ROUNDS, TIE_BREAK_ORDER, roundFieldLabel } from '../data.js';

export const roundFor = id => ROUNDS.find(r => r.id === Number(id));
const hasText = v => typeof v === 'string' && v.trim().length > 0;

/** Validate an optional/entered HTTP(S) URL field and reject localhost links. */
function urlIssue(value, label, localhostMsg) {
  if (!hasText(value)) return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return `${label} must start with http:// or https://.`;
  if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(trimmed)) return localhostMsg;
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) return `${label} must be a valid URL with a hostname.`;
  } catch {
    return `${label} must be a valid http:// or https:// URL.`;
  }
  return null;
}

/** Messages for missing/invalid deliverables (mirrors public.check_submission_deliverables). */
export function missingDeliverables(roundId, s, brief = null) {
  const out = [];
  const round = roundFor(roundId);
  if (!round) return ['Unknown round.'];
  if (!hasText(s.title)) out.push('Add a submission title.');
  for (const f of round.fields) {
    if (f.required && !hasText(s[f.key])) out.push(`${roundFieldLabel(f, brief)} is required.`);
  }
  const chatProblem = urlIssue(s.chat_url, 'AI chat share link', 'A localhost link is not a valid AI chat share link.');
  if (chatProblem) out.push(chatProblem);
  const evidenceProblem = urlIssue(s.evidence_url, 'Evidence link', 'A localhost link only works on your own laptop. Put it in the local demo details instead.');
  if (evidenceProblem) out.push(evidenceProblem);
  return out;
}

/**
 * Platform options for one team in one round.
 * selections: [{team_id, round_id, platform_id}] for that team (others are ignored).
 * Returns each active platform with `usedIn` (another round number or null) plus a summary message.
 */
export function platformOptions(platforms, selections, teamId, roundId) {
  const mine = selections.filter(s => s.team_id === teamId);
  const current = mine.find(s => s.round_id === roundId)?.platform_id ?? null;
  const options = platforms
    .filter(p => p.is_active || p.id === current)
    .map(p => {
      const used = mine.find(s => s.platform_id === p.id && s.round_id !== roundId);
      return { ...p, usedIn: used ? used.round_id : null, selected: p.id === current };
    });
  const available = options.filter(o => o.usedIn === null && o.is_active);
  let message = null;
  if (!available.length) message = 'No approved AI platform is left for your team in this round. Ask the host — the approved list may need another platform.';
  else if (available.length === 1 && !current) message = `Only ${available[0].name} is still available to your team, so it must be used in this round.`;
  return { options, available, current, message };
}

/** Error message if a team may not declare this platform for this round, else null. */
export function platformChoiceError({ platforms, selections, submissions = [], teamId, roundId, platformId, roundOpenOrUpcoming = true }) {
  if (!teamId) return 'You are not assigned to a team yet. Ask the event host.';
  if (!roundOpenOrUpcoming) return `Round ${roundId} is closed. Its AI platform can no longer be changed.`;
  const platform = platforms.find(p => p.id === platformId && p.is_active);
  if (!platform) return 'That AI platform is not on the approved list.';
  const used = selections.find(s => s.team_id === teamId && s.platform_id === platformId && s.round_id !== roundId);
  if (used) return `Your team already used ${platform.name} in Round ${used.round_id}. Each round needs a different AI platform.`;
  const current = selections.find(s => s.team_id === teamId && s.round_id === roundId)?.platform_id;
  const active = submissions.some(s => s.team_id === teamId && s.round_id === roundId && s.status !== 'Rejected');
  if (current && current !== platformId && active) return `Your team already submitted Round ${roundId} with its current platform. Ask a host if it must be corrected.`;
  return null;
}

/** True when every round of every team uses distinct platforms (data integrity check). */
export function duplicatePlatformTeams(selections) {
  const seen = new Map();
  const dupes = new Set();
  for (const s of selections) {
    const key = `${s.team_id}:${s.platform_id}`;
    if (seen.has(key)) dupes.add(s.team_id);
    seen.set(key, true);
  }
  return [...dupes];
}

/** Error for a criterion score list, else null (mirrors validate_score_rubric/save_scores). */
export function scoreError(roundId, points) {
  const round = roundFor(roundId);
  if (!round) return 'Unknown round.';
  if (points.length !== round.criteria.length) return `This round needs exactly ${round.criteria.length} criterion scores.`;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const c = round.criteria[i];
    if (String(p ?? '').trim() === '' || !Number.isInteger(Number(p))) return `Enter a whole number for “${c.name}”.`;
    if (Number(p) < 0 || Number(p) > c.max) return `“${c.name}” must be between 0 and ${c.max}.`;
  }
  return null;
}

export const isRoundAccepting = (round, now = Date.now()) =>
  Boolean(round) && round.status === 'open' && (!round.closes_at || now < new Date(round.closes_at).getTime());
export const isRoundClosed = (round, now = Date.now()) =>
  Boolean(round) && (round.status === 'closed' || (round.closes_at && now >= new Date(round.closes_at).getTime()));
export const canViewRubric = (round, isStaff, now = Date.now()) =>
  Boolean(isStaff || isRoundClosed(round, now));

/**
 * One account per team: only the representative signs in. Every participant is recorded by name
 * in team.member_names, and that list is what the size rule counts (mirrors public.teams_guard).
 */
export const normalizeNames = list => {
  const out = [];
  for (const raw of Array.isArray(list) ? list : String(list || '').split(/\r?\n/)) {
    const name = String(raw ?? '').trim();
    if (name) out.push(name);
  }
  return out;
};

/** Error for a team's member-name list, else null. */
export function memberNamesError(names, max) {
  if (names.some(n => n.length > 80)) return 'Member names must be at most 80 characters.';
  if (new Set(names.map(n => n.toLowerCase())).size !== names.length) return 'A member name is listed twice in this team.';
  if (names.length > max) return `A team can have at most ${max} members (this list has ${names.length}).`;
  return null;
}

/**
 * Self-registration check (mirrors public.validate_team_details): team name 1–60 characters, not
 * already taken, and min–max member names including the representative. Returns an error or null.
 */
export function teamRegistrationError({ teamName, names, roles, min, max, takenNames = [] }) {
  const name = (teamName || '').trim();
  if (!name || name.length > 60) return 'Team name must be 1–60 characters.';
  if (takenNames.some(t => t.toLowerCase() === name.toLowerCase())) return `The team name "${name}" is already taken. Choose another.`;
  const problem = memberNamesError(names, max);
  if (problem) return problem;
  if (names.length < min || names.length > max) return `Teams need ${min} to ${max} members including you (you entered ${names.length}).`;
  if (roles !== undefined) return teamRolesError(names, roles);
  return null;
}

/**
 * Team roles from the approved event proposal: Pilot, two Prompt Crafters, Debugger/Verifier and
 * Strategist/Scribe. A role may not be used more often than its slots, so a team of 5 has exactly
 * this mix and a smaller team leaves a role open. Mirrors public.team_roles_error.
 */
export const TEAM_ROLES = [
  { name: 'Pilot', slots: 1 },
  { name: 'Prompt Crafter', slots: 2 },
  { name: 'Debugger/Verifier', slots: 1 },
  { name: 'Strategist/Scribe', slots: 1 }
];
export const DEFAULT_ROLE_ORDER = ['Pilot', 'Prompt Crafter', 'Prompt Crafter', 'Debugger/Verifier', 'Strategist/Scribe'];

/** Role problems for a member list, or null. `required` (self-registration) means every member needs a
 *  role; otherwise (host tools) roles may also be left out entirely. */
export function teamRolesError(names, roles = [], { required = true } = {}) {
  const list = (roles || []).map(r => String(r || '').trim());
  if (!required && list.every(r => !r)) return null;
  if (list.length !== names.length || list.some(r => !r)) return 'Choose a role for every team member.';
  const unknown = list.find(r => !TEAM_ROLES.some(x => x.name === r));
  if (unknown) return `"${unknown}" is not a team role.`;
  for (const { name, slots } of TEAM_ROLES) {
    const used = list.filter(r => r === name).length;
    if (used > slots) return `A team has ${slots === 1 ? 'one' : 'two'} ${name}${slots === 1 ? '' : 's'} (this list has ${used}).`;
  }
  return null;
}

/** Name + role rows → parallel arrays, dropping rows with no name (a role alone is not a member). */
export function rosterArrays(rows) {
  const kept = rows.map(r => ({ name: String(r.name || '').trim(), role: String(r.role || '').trim() })).filter(r => r.name);
  return { names: kept.map(r => r.name), roles: kept.map(r => r.role) };
}

/** Format a min–max team size bound cleanly (single number when min === max, otherwise range). */
export const formatTeamSize = (min, max) => (min === max ? `${min}` : `${min}–${max}`);

/** Format a team-size count label such as "5 members" or "4–5 members". */
export const teamSizeLabel = (min, max) => `${formatTeamSize(min, max)} member${min === 1 && max === 1 ? '' : 's'}`;

/** Team-size problems against the configured limits (counting member names). */
export function teamSizeIssues(teams, min, max) {
  const needed = formatTeamSize(min, max);
  return teams.map(t => ({ team: t, size: (t.member_names || []).length }))
    .filter(x => x.size < min || x.size > max)
    .map(x => ({ ...x, message: `${x.team.name} has ${x.size} member${x.size === 1 ? '' : 's'} (needs ${needed}).` }));
}

/** Teams that have no representative account yet. */
export const teamsWithoutRepresentative = (teams, memberships) =>
  teams.filter(t => !memberships.some(m => m.team_id === t.id));

/**
 * Leaderboard from authoritative per-round rows ({team_id, round_id, points, scored}).
 * Equal totals share a rank and are flagged as tied — no invented tie-break is applied.
 */
export function buildLeaderboard(teams, roundRows) {
  const rows = teams.map(t => {
    const mine = roundRows.filter(r => r.team_id === t.id);
    const rounds = Object.fromEntries(ROUNDS.map(r => [r.id, Number(mine.find(x => x.round_id === r.id)?.points || 0)]));
    return {
      ...t,
      rounds,
      score: Object.values(rounds).reduce((a, b) => a + b, 0),
      scored: mine.filter(x => x.scored).length
    };
  }).sort((a, b) => b.score - a.score || tieBreak(a, b) || a.name.localeCompare(b.name));
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    row.rank = prev && prev.score === row.score && !tieBreak(prev, row) ? prev.rank : i + 1;
    // Equal points but separated by the tie-break: note which round decided it.
    if (prev && prev.score === row.score && row.score > 0 && tieBreak(prev, row)) {
      prev.aheadOn = prev.aheadOn || TIE_BREAK_ORDER.find(r => prev.rounds[r] !== row.rounds[r]);
    }
  });
  // Still tied only when equal on points and on every tie-break round.
  rows.forEach(row => { row.tied = row.score > 0 && rows.some(r => r !== row && r.score === row.score && !tieBreak(r, row)); });
  return rows;
}

/** Organizer-confirmed tie-break (18 Oct 2026): higher Round 4, then Round 3, 2, 1. */
function tieBreak(a, b) {
  for (const r of TIE_BREAK_ORDER) if (a.rounds[r] !== b.rounds[r]) return b.rounds[r] - a.rounds[r];
  return 0;
}

/** Event window vs. challenge time (all minutes). */
export function eventTiming(settings, rounds) {
  const startMs = settings?.starts_at ? new Date(settings.starts_at).getTime() : NaN;
  const endMs = settings?.ends_at ? new Date(settings.ends_at).getTime() : NaN;
  const rawWindow = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.round((endMs - startMs) / 60000) : 0;
  const windowMinutes = Number.isFinite(rawWindow) ? rawWindow : 0;
  const challengeMinutes = (rounds || []).reduce((n, r) => n + Number(r.duration_minutes ?? r.minutes ?? 0), 0);
  return { windowMinutes, challengeMinutes, bufferMinutes: windowMinutes - challengeMinutes };
}

/** Host readiness checklist. Each item: {ok, label, detail}. */
export function readinessChecks({ settings, platforms, teams, memberships, profiles, rounds }) {
  const active = platforms.filter(p => p.is_active);
  const sizeIssues = teamSizeIssues(teams, settings.team_min_size, settings.team_max_size);
  const noRep = teamsWithoutRepresentative(teams, memberships);
  const students = profiles.filter(p => p.role === 'student');
  const unassigned = students.filter(p => !memberships.some(m => m.user_id === p.id));
  const timing = eventTiming(settings, rounds);
  return [
    { ok: active.length >= ROUNDS.length, label: `At least ${ROUNDS.length} approved AI platforms`,
      detail: `${active.length} active (${active.map(p => p.name).join(', ') || 'none'}). Each team needs a different platform in every round.` },
    { ok: teams.length > 0 && !sizeIssues.length, label: `Every team has ${teamSizeLabel(settings.team_min_size, settings.team_max_size)}`,
      detail: teams.length ? (sizeIssues.map(i => i.message).join(' ') || `${teams.length} team${teams.length === 1 ? '' : 's'} ready.`) : 'No teams yet.' },
    { ok: teams.length > 0 && !noRep.length, label: 'Every team has its representative account',
      detail: teams.length ? (noRep.length ? `Missing: ${noRep.map(t => t.name).join(', ')}.` : 'Each team has the one account that signs in and submits.') : 'No teams yet.' },
    { ok: !unassigned.length, label: 'No unlinked student accounts',
      detail: unassigned.length ? `${unassigned.length} account(s) not linked to a team: ${unassigned.slice(0, 5).map(p => p.full_name || p.email).join(', ')}${unassigned.length > 5 ? '…' : ''}. Link them as a representative, or ignore extra sign-ups.` : 'Every student account represents a team.' },
    { ok: settings.teams_locked, label: 'Teams finalized', detail: settings.teams_locked ? 'Membership is frozen.' : 'Lock teams before Round 1 starts.' },
    { ok: profiles.some(p => p.role === 'judge' || p.role === 'host'), label: 'Judges assigned', detail: `${profiles.filter(p => p.role === 'judge').length} judge account(s).` },
    { ok: timing.bufferMinutes >= 0, label: 'Round durations fit the event window',
      detail: `${timing.challengeMinutes} challenge minutes in a ${timing.windowMinutes}-minute window (${timing.bufferMinutes >= 0 ? `${timing.bufferMinutes} min for briefing, transitions, judging and results` : `${Math.abs(timing.bufferMinutes)} min over the event window`}).` },
    { ok: Boolean(settings.tie_break_rule), label: 'Tie-break rule confirmed', detail: settings.tie_break_rule || 'Not set — organizers must decide before announcing winners.' }
  ];
}

export const csvCell = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
export const toCsv = rows => rows.map(row => row.map(csvCell).join(',')).join('\r\n');

/**
 * Parse roster CSV: one line per participant, "team,name,email" (header optional). Put the email
 * only on the team representative's line — that is the one account that signs in and submits.
 */
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return { cells: out, unclosed: inQuotes };
}

export function parseRosterCsv(text) {
  const rows = [];
  const errors = [];
  let sawContent = false;
  String(text || '').split(/\r?\n/).forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line) return;
    const lineNo = i + 1;
    const { cells, unclosed } = splitCsvLine(line);
    if (unclosed) {
      errors.push(`Line ${lineNo}: unclosed quote in CSV.`);
      sawContent = true;
      return;
    }
    if (!sawContent && /^team$/i.test(cells[0]) && /^name$/i.test(cells[1] || '')) {
      sawContent = true;
      return;
    }
    sawContent = true;
    const [team, name, email] = cells;
    if (!team || !name) { errors.push(`Line ${lineNo}: expected "team,name,email" (email only for the representative).`); return; }
    rows.push(email ? { team, name, email: email.toLowerCase() } : { team, name });
  });
  return { rows, errors };
}
