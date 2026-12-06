import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTimerClock, missingTeamsForRound, resolveProjectorState } from '../../src/lib/projectorState.js';
import { readProjectorSyncState, writeProjectorSyncState } from '../../src/lib/projectorChannel.js';
import { createProjectorAudio } from '../../src/lib/projectorAudio.js';

const baseRounds = (overrides = {}) => [1, 2, 3, 4].map(id => ({
  id,
  name: `Round ${id}`,
  status: 'upcoming',
  opens_at: null,
  closes_at: null,
  ...(overrides[id] || {})
}));

test('missingTeamsForRound lists teams without an active non-rejected submission', () => {
  const teams = [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }, { id: 3, name: 'Gamma' }];
  const subs = [
    { team_id: 1, round_id: 1, status: 'Submitted' },
    { team_id: 2, round_id: 1, status: 'Rejected' },
    { team_id: 3, round_id: 2, status: 'Submitted' }
  ];
  assert.deepEqual(missingTeamsForRound(teams, subs, 1).map(t => t.name), ['Beta', 'Gamma']);
  assert.deepEqual(missingTeamsForRound(teams, subs, 2).map(t => t.name), ['Alpha', 'Beta']);
});

test('projector auto-switches: open round -> timer, closed with unscored -> closed, scored -> leaderboard', () => {
  const now = Date.UTC(2026, 10, 1, 10, 0, 0);
  const open = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'open', closes_at: new Date(now + 300000).toISOString() } }),
    submissions: [{ team_id: 1, round_id: 1, status: 'Submitted' }],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(open.activeView, 'timer');
  assert.equal(open.timerSubmittedCount, 1);

  const closedJudging = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'closed', closes_at: new Date(now - 5000).toISOString() } }),
    submissions: [{ team_id: 1, round_id: 1, status: 'Submitted' }],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(closedJudging.activeView, 'closed');

  const betweenRounds = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'closed', closes_at: new Date(now - 60000).toISOString() } }),
    submissions: [{ team_id: 1, round_id: 1, status: 'Scored' }],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(betweenRounds.activeView, 'leaderboard');
});

test('projector auto-hides standings when Round 4 is active or leaderboard_visible is false', () => {
  const now = Date.UTC(2026, 10, 1, 10, 0, 0);

  const hiddenBySetting = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'closed', closes_at: new Date(now - 60000).toISOString() } }),
    submissions: [{ team_id: 1, round_id: 1, status: 'Scored' }],
    settings: { leaderboard_visible: false },
    viewOverride: 'leaderboard',
    now
  });
  assert.equal(hiddenBySetting.hideStandings, true);
  assert.equal(hiddenBySetting.activeView, 'suspense');

  const hiddenByRound4 = resolveProjectorState({
    rounds: baseRounds({ 4: { status: 'open', closes_at: new Date(now + 120000).toISOString() } }),
    submissions: [],
    settings: { leaderboard_visible: true },
    viewOverride: 'leaderboard',
    now
  });
  assert.equal(hiddenByRound4.round4Active, true);
  assert.equal(hiddenByRound4.hideStandings, true);
  assert.equal(hiddenByRound4.activeView, 'suspense');
});

test('createProjectorAudio handles missing Audio / AudioContext gracefully in headless env', () => {
  const audio = createProjectorAudio();
  audio.unlock();
  audio.setVolume(0.5);
  assert.equal(audio.getVolume(), 0.5);
  assert.equal(audio.toggleBgm(), false);
  audio.playTension();
  audio.playSiren();
  audio.playFanfare();
  audio.playWarningChime();
  audio.playTestBeep();
  audio.stopSiren();
  audio.muteAll();
  audio.dispose();
});

test('resolveProjectorState computes accurate timerStatus and timerMsRemaining for upcoming, open, and expired rounds', () => {
  const now = Date.UTC(2026, 10, 1, 10, 0, 0);
  const upcoming = resolveProjectorState({
    rounds: baseRounds({ 1: { duration_minutes: 12 } }),
    submissions: [],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(upcoming.timerStatus, 'upcoming');
  assert.equal(upcoming.timerMsRemaining, 12 * 60000);
  assert.equal(upcoming.nextUpcomingRound?.id, 1);

  const open = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'open', duration_minutes: 12, closes_at: new Date(now + 185000).toISOString() } }),
    submissions: [],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(open.timerStatus, 'open');
  assert.equal(open.timerMsRemaining, 185000);
  assert.equal(open.nextUpcomingRound?.id, 2);

  // If closes_at already passed while status is still 'open', timerStatus must flip to 'closed'.
  const expired = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'open', duration_minutes: 12, closes_at: new Date(now - 2000).toISOString() } }),
    submissions: [],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(expired.timerStatus, 'closed');
  assert.equal(expired.timerMsRemaining, 0);
});

test('projector auto-switches to standby pre-event and supports manual overrides', () => {
  const now = Date.UTC(2026, 10, 1, 10, 0, 0);
  const pre = resolveProjectorState({
    rounds: baseRounds(),
    submissions: [],
    settings: { leaderboard_visible: true },
    now
  });
  assert.equal(pre.preEvent, true);
  assert.equal(pre.autoView, 'standby');
  assert.equal(pre.activeView, 'standby');

  const pinned = resolveProjectorState({
    rounds: baseRounds(),
    submissions: [],
    settings: { leaderboard_visible: true },
    viewOverride: 'leaderboard',
    now
  });
  assert.equal(pinned.activeView, 'leaderboard');
});

test('computeTimerClock derives zero-drift countdown from closes_at and paused timerSync', () => {
  const now = Date.UTC(2026, 10, 1, 10, 0, 0);
  const openRound = { id: 1, status: 'open', closes_at: new Date(now + 95000).toISOString() };
  const running = computeTimerClock(openRound, now);
  assert.equal(running.isRunning, true);
  assert.equal(running.minutes, 1);
  assert.equal(running.seconds, 35);
  assert.equal(running.remainingSeconds, 95);

  const pausedRound = { id: 1, status: 'paused', closes_at: null };
  const paused = computeTimerClock(pausedRound, now, { roundId: 1, status: 'paused', remainingSeconds: 42 });
  assert.equal(paused.isRunning, false);
  assert.equal(paused.minutes, 0);
  assert.equal(paused.seconds, 42);
});

test('projector sync snapshot persists to storage and expires stale red alerts', () => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); }
  };
  const t0 = 100000;
  writeProjectorSyncState(
    {
      viewOverride: 'timer',
      volume: 0.65,
      muted: true,
      redAlert: { text: 'Twist!', at: t0, expiresAt: t0 + 5000 },
      missionPassed: { mode: 'mission-passed', teamName: 'Alpha', score: 320, hasScore: true },
      winnerReveal: { teamName: 'Alpha', score: 124, hasScore: true, members: ['Asha', 'Bilal'] },
      eventStartsAt: t0 + 600000
    },
    mockStorage,
    t0
  );

  const hydrated = readProjectorSyncState(mockStorage, t0 + 1000);
  assert.equal(hydrated.viewOverride, 'timer');
  assert.equal(hydrated.volume, 0.65);
  assert.equal(hydrated.muted, true);
  assert.equal(hydrated.redAlert?.text, 'Twist!');
  assert.equal(hydrated.missionPassed?.teamName, 'Alpha');
  assert.equal(hydrated.winnerReveal?.score, 124);
  assert.equal(hydrated.eventStartsAt, t0 + 600000);

  const expired = readProjectorSyncState(mockStorage, t0 + 6000);
  assert.equal(expired.redAlert, null);

  writeProjectorSyncState({ eventStartsAt: null, winnerReveal: null }, mockStorage, t0 + 7000);
  const cleared = readProjectorSyncState(mockStorage, t0 + 7000);
  assert.equal(cleared.eventStartsAt, null);
  assert.equal(cleared.winnerReveal, null);
});

