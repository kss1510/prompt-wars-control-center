import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUNDS, EVENT_DEFAULTS } from '../../src/data.js';
import {
  missingDeliverables, platformOptions, platformChoiceError, duplicatePlatformTeams, scoreError,
  teamSizeIssues, teamsWithoutRepresentative, normalizeNames, memberNamesError, buildLeaderboard, eventTiming, readinessChecks,
  parseRosterCsv, isRoundAccepting, isRoundClosed, toCsv
} from '../../src/lib/rules.js';

const platforms = [
  { id: 1, name: 'ChatGPT', is_active: true },
  { id: 2, name: 'Gemini', is_active: true },
  { id: 3, name: 'Claude', is_active: true },
  { id: 4, name: 'Fourth', is_active: true }
];

test('every round lists its required deliverables and the overall maximum is 130', () => {
  assert.equal(ROUNDS.reduce((n, r) => n + r.max, 0), 130);
  const required = Object.fromEntries(ROUNDS.map(r => [r.id, r.fields.filter(f => f.required).map(f => f.key)]));
  assert.deepEqual(required, {
    1: ['prompt_text', 'output_text', 'chat_url'],
    2: ['prompt_text', 'output_text', 'analysis_text'],
    3: ['prompt_text', 'output_text', 'artifact_filename', 'demo_details', 'chat_url'],
    4: ['prompt_text', 'initial_plan', 'revised_plan', 'risks_mitigation', 'chat_url']
  });
});

test('missingDeliverables reports per-round gaps and rejects localhost evidence or chat links', () => {
  const chat_url = 'https://chatgpt.com/share/demo-123';
  assert.deepEqual(missingDeliverables(1, { title: 't', prompt_text: 'p', output_text: 'o', chat_url }), []);
  assert.match(missingDeliverables(1, { title: 't', prompt_text: 'p', output_text: 'o' })[0], /chat share link/);
  assert.match(missingDeliverables(1, { title: 't', prompt_text: 'p', output_text: 'o', chat_url: 'http://localhost:3000/c' })[0], /localhost link/);
  assert.match(missingDeliverables(1, { title: 't', prompt_text: 'p', output_text: 'o', chat_url: 'chatgpt.com/share/x' })[0], /http/);
  assert.equal(missingDeliverables(4, { title: 't', prompt_text: 'p', initial_plan: 'i' }).length, 3);
  const forge = { title: 't', prompt_text: 'p', output_text: 'o', artifact_filename: 'a.html', demo_details: 'seat 3', chat_url };
  assert.deepEqual(missingDeliverables(3, forge), []);
  assert.match(missingDeliverables(3, { ...forge, evidence_url: 'http://localhost:5500' })[0], /localhost link/);
  assert.match(missingDeliverables(3, { ...forge, evidence_url: 'http://127.0.0.1/x' })[0], /localhost link/);
  assert.match(missingDeliverables(3, { ...forge, evidence_url: 'drive/shot.png' })[0], /http/);
  assert.match(missingDeliverables(2, { title: ' ', prompt_text: 'p', output_text: 'o', analysis_text: 'a' })[0], /title/);
  assert.deepEqual(missingDeliverables(2, { title: 't', prompt_text: 'p', output_text: 'o', analysis_text: 'a' }), []);
});

test('distinct platform selections across four rounds are accepted', () => {
  const selections = [];
  for (const [round, platform] of [[1, 1], [2, 2], [3, 3], [4, 4]]) {
    assert.equal(platformChoiceError({ platforms, selections, teamId: 7, roundId: round, platformId: platform }), null);
    selections.push({ team_id: 7, round_id: round, platform_id: platform });
  }
  assert.deepEqual(duplicatePlatformTeams(selections), []);
});

test('duplicate platform for the same team is rejected with the round it was used in', () => {
  const selections = [{ team_id: 7, round_id: 1, platform_id: 1 }];
  assert.match(platformChoiceError({ platforms, selections, teamId: 7, roundId: 2, platformId: 1 }), /already used ChatGPT in Round 1/);
  // Another team is unaffected; re-confirming the same round is fine.
  assert.equal(platformChoiceError({ platforms, selections, teamId: 8, roundId: 2, platformId: 1 }), null);
  assert.equal(platformChoiceError({ platforms, selections, teamId: 7, roundId: 1, platformId: 1 }), null);
  assert.deepEqual(duplicatePlatformTeams([...selections, { team_id: 7, round_id: 3, platform_id: 1 }]), [7]);
});

test('platform changes are blocked after submitting, after closing, for inactive platforms and without a team', () => {
  const selections = [{ team_id: 7, round_id: 1, platform_id: 1 }];
  const submissions = [{ team_id: 7, round_id: 1, status: 'Submitted' }];
  assert.match(platformChoiceError({ platforms, selections, submissions, teamId: 7, roundId: 1, platformId: 2 }), /already submitted/);
  assert.equal(platformChoiceError({ platforms, selections, submissions: [{ ...submissions[0], status: 'Rejected' }], teamId: 7, roundId: 1, platformId: 2 }), null);
  assert.match(platformChoiceError({ platforms, selections, teamId: 7, roundId: 2, platformId: 2, roundOpenOrUpcoming: false }), /closed/);
  assert.match(platformChoiceError({ platforms: [{ ...platforms[1], is_active: false }], selections, teamId: 7, roundId: 2, platformId: 2 }), /approved list/);
  assert.match(platformChoiceError({ platforms, selections, teamId: null, roundId: 2, platformId: 2 }), /not assigned/);
});

test('platformOptions explains when only one or no platform remains', () => {
  const three = platforms.slice(0, 3);
  const used = [{ team_id: 7, round_id: 1, platform_id: 1 }, { team_id: 7, round_id: 2, platform_id: 2 }];
  const r3 = platformOptions(three, used, 7, 3);
  assert.equal(r3.available.length, 1);
  assert.match(r3.message, /Only Claude is still available/);
  assert.equal(r3.options.find(o => o.id === 1).usedIn, 1);
  const r4 = platformOptions(three, [...used, { team_id: 7, round_id: 3, platform_id: 3 }], 7, 4);
  assert.equal(r4.available.length, 0);
  assert.match(r4.message, /No approved AI platform is left/);
});

test('scoreError enforces criterion count, integers and per-criterion maxima', () => {
  assert.equal(scoreError(1, [15, 5, 5]), null);
  assert.equal(scoreError(4, [15, 10, 10, 5]), null);
  assert.match(scoreError(1, [16, 5, 5]), /between 0 and 15/);
  assert.match(scoreError(1, [10, 5]), /exactly 3/);
  assert.match(scoreError(2, [1.5, 1, 1]), /whole number/);
  assert.match(scoreError(2, ['', 1, 1]), /whole number/);
  assert.match(scoreError(3, [-1, 1, 1]), /between 0/);
});

test('team size counts member names (3–4), not accounts, without hardcoding a team count', () => {
  const teams = Array.from({ length: 15 }, (_, i) => ({ id: i + 1, name: `T${i + 1}`,
    member_names: Array.from({ length: i < 10 ? 3 : 4 }, (_, m) => `P${i}-${m}`) }));
  assert.equal(teams.reduce((n, t) => n + t.member_names.length, 0), 50);
  assert.deepEqual(teamSizeIssues(teams, 3, 4), [], '10 teams of 3 + 5 teams of 4 = 50 participants');
  const odd = [{ ...teams[0], member_names: ['a', 'b', 'c', 'd', 'e'] }, { id: 99, name: 'Solo', member_names: ['x'] }, { id: 98, name: 'Empty' }];
  assert.deepEqual(teamSizeIssues(odd, 3, 4).map(i => i.message),
    ['T1 has 5 members (needs 3–4).', 'Solo has 1 member (needs 3–4).', 'Empty has 0 members (needs 3–4).']);
});

test('one representative account per team: teams without one are flagged', () => {
  const teams = [{ id: 1, name: 'Linked' }, { id: 2, name: 'Unlinked' }];
  assert.deepEqual(teamsWithoutRepresentative(teams, [{ team_id: 1, user_id: 'u1' }]).map(t => t.name), ['Unlinked']);
});

test('member names are trimmed, blank lines dropped, duplicates and oversize lists rejected', () => {
  assert.deepEqual(normalizeNames('  Asha Rao \n\n Bilal\r\nChitra '), ['Asha Rao', 'Bilal', 'Chitra']);
  assert.deepEqual(normalizeNames([' a ', '', null, 'b']), ['a', 'b']);
  assert.equal(memberNamesError(['Asha', 'Bilal', 'Chitra'], 4), null);
  assert.match(memberNamesError(['Asha', 'asha'], 4), /listed twice/);
  assert.match(memberNamesError(['a', 'b', 'c', 'd', 'e'], 4), /at most 4 members \(this list has 5\)/);
  assert.match(memberNamesError(['x'.repeat(81)], 4), /80 characters/);
});

test('leaderboard applies the confirmed tie-break: Round 4, then 3, 2, 1', () => {
  const teams = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }, { id: 4, name: 'D' }];
  const rows = [
    // A and B: 45 each; B is ahead on Round 3 (Round 4 equal at 0).
    { team_id: 1, round_id: 1, points: 20, scored: true }, { team_id: 1, round_id: 2, points: 25, scored: true },
    { team_id: 2, round_id: 1, points: 25, scored: true }, { team_id: 2, round_id: 3, points: 20, scored: true },
    // C and D: identical in every round -> genuinely tied, shared rank.
    { team_id: 3, round_id: 4, points: 30, scored: true }, { team_id: 4, round_id: 4, points: 30, scored: true }
  ];
  const board = buildLeaderboard(teams, rows);
  assert.deepEqual(board.map(r => [r.name, r.score, r.rank, r.tied]), [['B', 45, 1, false], ['A', 45, 2, false], ['C', 30, 3, true], ['D', 30, 3, true]]);
  assert.equal(board[0].aheadOn, 3, 'B wins the tie-break on Round 3');
  assert.deepEqual(board[1].rounds, { 1: 20, 2: 25, 3: 0, 4: 0 });
  assert.equal(board[0].scored, 2);
  const r4 = buildLeaderboard(teams.slice(0, 2), [
    { team_id: 1, round_id: 4, points: 10, scored: true }, { team_id: 1, round_id: 3, points: 30, scored: true },
    { team_id: 2, round_id: 4, points: 20, scored: true }, { team_id: 2, round_id: 3, points: 20, scored: true }]);
  assert.deepEqual(r4.map(r => [r.name, r.rank, r.aheadOn]), [['B', 1, 4], ['A', 2, undefined]], 'Round 4 is checked before Round 3');
});

test('the official two-hour window fits the 61 challenge minutes', () => {
  const t = eventTiming(EVENT_DEFAULTS, ROUNDS);
  assert.deepEqual(t, { windowMinutes: 120, challengeMinutes: 61, bufferMinutes: 59 });
});

test('round state helpers use the deadline, not just the status flag', () => {
  const now = Date.parse('2026-10-23T10:00:00Z');
  assert.equal(isRoundAccepting({ status: 'open', closes_at: '2026-10-23T10:05:00Z' }, now), true);
  assert.equal(isRoundAccepting({ status: 'open', closes_at: '2026-10-23T09:59:00Z' }, now), false);
  assert.equal(isRoundClosed({ status: 'open', closes_at: '2026-10-23T09:59:00Z' }, now), true);
  assert.equal(isRoundAccepting({ status: 'upcoming' }, now), false);
});

test('readiness checks flag missing fourth platform, unlocked teams and teams without an account', () => {
  const checks = readinessChecks({
    settings: EVENT_DEFAULTS, platforms: platforms.slice(0, 3), teams: [], memberships: [], profiles: [], rounds: ROUNDS
  });
  const failed = checks.filter(c => !c.ok).map(c => c.label);
  assert.ok(failed.includes('At least 4 approved AI platforms'));
  assert.ok(failed.includes('Teams finalized'));
  const teams = [{ id: 1, name: 'Nova', member_names: ['A'] }, { id: 2, name: 'Orbit', member_names: ['D', 'E', 'F', 'G'] }];
  const ready = readinessChecks({ settings: EVENT_DEFAULTS, platforms, teams, memberships: [{ team_id: 1, user_id: 'u1' }],
    profiles: [{ id: 'u1', role: 'student' }, { id: 'j', role: 'judge' }], rounds: ROUNDS });
  const repCheck = ready.find(c => c.label === 'Every team has its representative account');
  assert.equal(repCheck.ok, false);
  assert.match(repCheck.detail, /Missing: Orbit/);
  assert.ok(!ready.find(c => c.label === 'Every team has 2–4 members').ok, '1-member team does not meet the 2–4 member rule');
  const rangeReady = readinessChecks({ settings: { ...EVENT_DEFAULTS, team_min_size: 4, team_max_size: 5 }, platforms, teams, memberships: [{ team_id: 1, user_id: 'u1' }],
    profiles: [{ id: 'u1', role: 'student' }, { id: 'j', role: 'judge' }], rounds: ROUNDS });
  assert.ok(rangeReady.some(c => c.label === 'Every team has 4–5 members'));
  assert.ok(!failed.includes('Tie-break rule confirmed'), 'the confirmed tie-break is part of the defaults');
  assert.ok(checks.find(c => c.label.startsWith('Round durations')).ok);
});

test('roster CSV: one line per person, email only for the representative; CSV output escapes quotes', () => {
  const { rows, errors } = parseRosterCsv('team,name,email\n Team One , Asha Rao ,A@x.edu\nTeam One,Bilal,\nTeam One,Chitra\nbad-line');
  assert.deepEqual(rows, [
    { team: 'Team One', name: 'Asha Rao', email: 'a@x.edu' },
    { team: 'Team One', name: 'Bilal' },
    { team: 'Team One', name: 'Chitra' }
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Line 5: expected "team,name,email"/);
  assert.equal(toCsv([['a"b', 1]]), '"a""b","1"');
});

test('self-registration validation mirrors the database: name, uniqueness and 3–4 members including the representative', async () => {
  const { teamRegistrationError } = await import('../../src/lib/rules.js');
  const base = { min: 3, max: 4, takenNames: ['Nova'] };
  assert.equal(teamRegistrationError({ ...base, teamName: 'Comet', names: ['Jay', 'Kiran', 'Leela'] }), null);
  assert.match(teamRegistrationError({ ...base, teamName: '  ', names: ['a', 'b', 'c'] }), /1–60 characters/);
  assert.match(teamRegistrationError({ ...base, teamName: 'x'.repeat(61), names: ['a', 'b', 'c'] }), /1–60 characters/);
  assert.match(teamRegistrationError({ ...base, teamName: 'nova', names: ['a', 'b', 'c'] }), /"nova" is already taken/);
  assert.match(teamRegistrationError({ ...base, teamName: 'Comet', names: ['Jay'] }), /need 3 to 4 members including you \(you entered 1\)/);
  assert.match(teamRegistrationError({ ...base, teamName: 'Comet', names: ['a', 'b', 'c', 'd', 'e'] }), /at most 4 members/);
  assert.match(teamRegistrationError({ ...base, teamName: 'Comet', names: ['Jay', 'jay', 'K'] }), /listed twice/);
});

test('team roles follow the approved proposal: Pilot, two Prompt Crafters, Debugger/Verifier, Strategist/Scribe', async () => {
  const { teamRolesError, rosterArrays, DEFAULT_ROLE_ORDER, teamRegistrationError } = await import('../../src/lib/rules.js');
  const four = ['A', 'B', 'C', 'D'];
  const five = ['A', 'B', 'C', 'D', 'E'];
  assert.equal(EVENT_DEFAULTS.team_min_size, 2);
  assert.equal(EVENT_DEFAULTS.team_max_size, 4);
  assert.equal(teamRolesError(five, DEFAULT_ROLE_ORDER), null);
  assert.match(teamRolesError(five, DEFAULT_ROLE_ORDER.slice(0, 4)), /Choose a role for every team member/);
  assert.match(teamRolesError(five, ['Pilot', 'Pilot', 'Prompt Crafter', 'Debugger/Verifier', 'Strategist/Scribe']), /one Pilot/);
  assert.match(teamRolesError(five, ['Pilot', 'Prompt Crafter', 'Prompt Crafter', 'Prompt Crafter', 'Strategist/Scribe']), /two Prompt Crafters/);
  assert.equal(teamRolesError(five, [], { required: false }), null, 'host tools may leave roles out');
  assert.deepEqual(rosterArrays([{ name: ' Asha ', role: 'Pilot' }, { name: '', role: 'Prompt Crafter' }, { name: 'Bilal', role: 'Prompt Crafter' }]),
    { names: ['Asha', 'Bilal'], roles: ['Pilot', 'Prompt Crafter'] });
  assert.match(teamRegistrationError({ teamName: 'Comet', names: four, roles: [], min: 2, max: 4 }), /Choose a role/);
  assert.match(teamRegistrationError({ teamName: 'Comet', names: ['A'], roles: ['Pilot'], min: 2, max: 4 }), /need 2 to 4 members/);
  assert.match(teamRegistrationError({ teamName: 'Comet', names: five, roles: DEFAULT_ROLE_ORDER, min: 2, max: 4 }), /at most 4 members/);
  for (const n of [2, 3, 4]) {
    assert.equal(teamRegistrationError({ teamName: 'Comet', names: four.slice(0, n), roles: DEFAULT_ROLE_ORDER.slice(0, n), min: 2, max: 4 }), null);
  }
});

test('canViewRubric hides rubrics from teams until the round closes, while staff always see them', async () => {
  const { canViewRubric } = await import('../../src/lib/rules.js');
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();
  assert.equal(canViewRubric({ status: 'upcoming', closes_at: null }, false), false);
  assert.equal(canViewRubric({ status: 'open', closes_at: future }, false), false);
  assert.equal(canViewRubric({ status: 'open', closes_at: past }, false), true);
  assert.equal(canViewRubric({ status: 'closed', closes_at: future }, false), true);
  assert.equal(canViewRubric({ status: 'upcoming', closes_at: null }, true), true);
});

test('server clock calibration corrects skewed browser clocks while ignoring minor jitter', async () => {
  const { calibrateClock, getClockOffsetMs, resetClockOffset, serverNow } = await import('../../src/lib/clock.js');
  resetClockOffset();
  try {
    // Sub-1.5s jitter is ignored cleanly.
    calibrateClock(Date.now() + 400);
    assert.equal(getClockOffsetMs(), 0);
    // Larger skew (e.g. client clock 2 minutes fast) calibrates serverNow().
    calibrateClock(Date.now() - 120_000);
    const diff = serverNow() - Date.now();
    assert.ok(diff <= -118_000 && diff >= -122_000, `expected ~-120s offset, got ${diff}ms`);
    // One-way Realtime commit_timestamp lag (e.g. 2.5s late) is ignored when ignoreNegativeUnderMs is set.
    resetClockOffset();
    calibrateClock(Date.now() - 2500, { minThresholdMs: 5000, ignoreNegativeUnderMs: 8000 });
    assert.equal(getClockOffsetMs(), 0);
  } finally {
    resetClockOffset();
  }
});

test('demoApi enforces renameTeam validation and preserves hostSetPlatform audit before-snapshot', async () => {
  const { createDemoApi } = await import('../../src/lib/demoApi.js');
  const store = new Map();
  const mockStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); }
  };
  const api = createDemoApi(mockStorage);
  await api.auth.signIn('demo-host');
  await assert.rejects(api.renameTeam(1, '   '), /1–60 characters/);
  await api.hostSetPlatform(1, 1, 1, 'Initial host set');
  await api.hostSetPlatform(1, 1, 2, 'Correction by host');
  const data = await api.loadAll();
  const entry = data.audit.find(a => a.table_name === 'team_round_platforms' && a.reason === 'Correction by host');
  assert.equal(entry?.old_data?.platform_id, 1);
  assert.equal(entry?.new_data?.platform_id, 2);
  api.close?.();
});

test('auto-submit draft collector recovers live/local drafts and Round 2 chat without touching scored entries', async () => {
  const { buildAutoSubmitPayload } = await import('../../src/lib/submissionDrafts.js');
  assert.equal(buildAutoSubmitPayload({ roundId: 1, teamId: 1 }), null);
  assert.equal(buildAutoSubmitPayload({ roundId: 1, teamId: 1, existing: { id: 9, status: 'Scored' }, liveDraft: { roundId: 1, teamId: 1, form: { title: 'x' } } }), null);
  const r2 = buildAutoSubmitPayload({ roundId: 2, teamId: 5, chatMessages: [{ team_id: 5, role: 'user', content: 'Hi bot' }, { team_id: 5, role: 'bot', content: 'Hello!' }] });
  assert.deepEqual(r2, { prompt_text: '1. Hi bot', output_text: '1. Hello!' });
  const r1 = buildAutoSubmitPayload({ roundId: 1, teamId: 1, liveDraft: { roundId: 1, teamId: 1, form: { title: 'Partial', prompt_text: 'Haiku prompt' } } });
  assert.deepEqual(r1, { title: 'Partial', prompt_text: 'Haiku prompt' });
});

test('parseRosterCsv handles quoted fields and demoApi cleans blank roles, matches chat_url platform, and clears drafts on reset', async () => {
  const parsed = parseRosterCsv('team,name,email\n"Team, One","Asha Rao",asha@gitam.in\n"Team, One","Bilal Khan",');
  assert.equal(parsed.errors.length, 0);
  assert.deepEqual(parsed.rows, [
    { team: 'Team, One', name: 'Asha Rao', email: 'asha@gitam.in' },
    { team: 'Team, One', name: 'Bilal Khan' }
  ]);
  const brokenCsv = parseRosterCsv('team,name,email\n\nAlpha,\n"Beta,Sam,');
  assert.match(brokenCsv.errors[0], /^Line 3:/);
  assert.match(brokenCsv.errors[1], /^Line 4: unclosed quote/);
  assert.match(scoreError(1, ['   ', 4, 4]) || '', /whole number/);

  const store = new Map([['pw-forge-draft', '<html>draft</html>'], ['pw-sub-draft-1-1', '{"title":"t"}']]);
  const storage = {
    get length() { return store.size; },
    key: i => [...store.keys()][i] ?? null,
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: k => store.delete(k)
  };
  const { createDemoApi } = await import('../../src/lib/demoApi.js');
  const api = createDemoApi(storage);
  await api.auth.signIn('demo-host');
  await api.updateRound(1, 'open', 10);
  await api.updateRound(1, 'closed');
  await api.autoSubmitRound(1, 1, { title: 'Auto', prompt_text: 'p', chat_url: 'https://claude.ai/share/abc' });
  const data = await api.loadAll();
  const sel = data.selections.find(s => s.team_id === 1 && s.round_id === 1);
  assert.equal(data.platforms.find(p => p.id === sel?.platform_id)?.name, 'Claude');

  api.reset();
  assert.equal(storage.getItem('pw-forge-draft'), null);
  assert.equal(storage.getItem('pw-sub-draft-1-1'), null);

  // Host-only resetCompetition requires code 0407, wipes competition state, and preserves host/judge personas.
  await api.auth.signIn('demo-judge');
  await assert.rejects(() => api.resetCompetition('0407'), /Only the event host/);
  await api.auth.signIn('demo-host');
  await api.updateRound(1, 'open', 20);
  await assert.rejects(() => api.resetCompetition('1234'), /Invalid confirmation code/);
  const summary = await api.resetCompetition(' 0407 ');
  assert.equal(summary.teams_deleted, 2);
  const cleaned = await api.loadAll();
  assert.equal(cleaned.teams.length, 0);
  assert.equal(cleaned.submissions.length, 0);
  assert.equal(cleaned.rounds.every(r => r.status === 'upcoming'), true);
  assert.deepEqual(cleaned.rounds.map(r => r.duration_minutes), [12, 13, 18, 18]);
  assert.deepEqual(cleaned.profiles.map(p => p.role).sort(), ['host', 'judge']);

  // Reset demo data, submit & score a team, lock teams, and verify host can still edit & delete that team.
  api.reset();
  await api.auth.signIn('demo-host');
  await api.updateRound(1, 'open', 10);
  await api.hostSetPlatform(1, 1, 1, 'Setup for test');
  await api.submit({ team_id: 1, round_id: 1, title: 'Sub 1', prompt_text: 'p', output_text: 'o', chat_url: 'https://chatgpt.com/share/t1' });
  await api.updateRound(1, 'closed');
  await api.setTeamsLocked(true);
  await api.setMemberNames(1, ['Asha', 'Bilal', 'Chitra'], ['Pilot', 'Prompt Crafter', 'Debugger/Verifier']);
  assert.deepEqual((await api.loadAll()).teams.find(t => t.id === 1).member_names, ['Asha', 'Bilal', 'Chitra']);
  await api.deleteTeam(1);
  assert.equal((await api.loadAll()).teams.some(t => t.id === 1), false);
  assert.equal((await api.loadAll()).submissions.some(s => s.team_id === 1), false);
  api.close?.();
});
