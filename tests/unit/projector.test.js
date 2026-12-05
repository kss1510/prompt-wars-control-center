import test from 'node:test';
import assert from 'node:assert/strict';
import { missingTeamsForRound, resolveProjectorState } from '../../src/lib/projectorState.js';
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

