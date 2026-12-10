import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTimerClock, missingTeamsForRound, resolveProjectorState, ROUND_4_DRAFT_KEY, readRound4TwistDraft } from '../../src/lib/projectorState.js';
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

  const forcedOpenInRound4 = resolveProjectorState({
    rounds: baseRounds({ 4: { status: 'open', closes_at: new Date(now + 120000).toISOString() } }),
    submissions: [],
    settings: { leaderboard_visible: true },
    viewOverride: 'leaderboard',
    forceShowStandings: true,
    now
  });
  assert.equal(forcedOpenInRound4.round4Active, true);
  assert.equal(forcedOpenInRound4.hideStandings, false);
  assert.equal(forcedOpenInRound4.activeView, 'leaderboard');
});

test('createProjectorAudio handles missing Audio / AudioContext gracefully in headless env', () => {
  const audio = createProjectorAudio();
  audio.unlock();
  audio.setVolume(0.5);
  assert.equal(audio.getVolume(), 0.5);
  assert.equal(audio.toggleBgm(), false);
  audio.playTension({ onEnded: () => {} });
  audio.fadeOutTension(50);
  audio.stopTension();
  audio.playSiren();
  audio.playFanfare();
  audio.playWarningChime();
  audio.playTestBeep();
  audio.stopSiren();
  audio.stopFanfare();
  let missingReported = null;
  audio.playTrack(
    { id: 'r1-intro', title: 'Stay', src: '/audio/r1-intro-stay.mp3' },
    { onMissing: (track) => { missingReported = track.id; } }
  );
  assert.equal(missingReported, 'r1-intro');
  assert.equal(audio.getActiveTrackId(), null);
  audio.fadeOutTrack(50);
  audio.muteAll();
  audio.dispose();
});

test('createProjectorAudio plays non-looping round tracks with progress, crossfade, and reset on end', () => {
  const created = [];
  const PrevAudio = globalThis.Audio;
  class MockAudio {
    constructor(src) {
      this.src = src;
      this.loop = true;
      this.volume = 1;
      this.currentTime = 0;
      this.duration = 30;
      this.paused = true;
      this.ended = false;
      this.listeners = new Map();
      created.push(this);
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter(item => item !== fn));
    }
    dispatch(type) {
      for (const fn of this.listeners.get(type) || []) fn();
    }
    play() {
      if (this.failWith) return Promise.reject(this.failWith);
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute() {}
    load() {}
  }
  globalThis.Audio = MockAudio;
  try {
    const audio = createProjectorAudio();
    const track = { id: 'r1-intro', slot: 'intro', title: 'The Less I Know The Better', src: '/audio/r1-intro.mp3', loop: false };
    audio.preloadTracks([track]);
    assert.equal(created.length, 1);

    audio.setVolume(0.65);
    let endedCount = 0;
    let lastProgress = null;
    audio.playTrack(track, {
      onProgress: (prog) => { lastProgress = prog; },
      onEnded: () => { endedCount += 1; }
    });
    assert.equal(created.length, 1, 'reuses preloaded cached Audio element without creating a new one');
    assert.equal(created[0].src, '/audio/r1-intro.mp3');
    assert.equal(created[0].loop, false);
    assert.equal(created[0].volume, 0.65);
    assert.equal(audio.getActiveTrackId(), 'r1-intro');

    created[0].currentTime = 12;
    created[0].dispatch('timeupdate');
    assert.deepEqual(lastProgress, { trackId: 'r1-intro', currentTime: 12, duration: 30 });

    created[0].ended = true;
    created[0].paused = true;
    created[0].dispatch('ended');
    assert.equal(endedCount, 1);
    assert.equal(audio.getActiveTrackId(), null);

    created[0].ended = false;
    audio.playTrack(track);
    assert.equal(audio.getActiveTrackId(), 'r1-intro');
    audio.fadeOutTrack(50);
    assert.equal(audio.getActiveTrackId(), null, 'clears active track id immediately when Stop/Fade starts');

    audio.dispose();
  } finally {
    globalThis.Audio = PrevAudio;
  }
});

test('createProjectorAudio fades out smoothly on muteAll, pauseBgm, and track tail without hard stops', async () => {
  const created = [];
  const PrevAudio = globalThis.Audio;
  class MockFadeAudio {
    constructor(src) {
      this.src = src;
      this.loop = true;
      this.volume = 1;
      this.currentTime = 0;
      this.duration = 30;
      this.paused = true;
      this.ended = false;
      this.listeners = new Map();
      created.push(this);
    }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter(item => item !== fn));
    }
    dispatch(type) {
      for (const fn of this.listeners.get(type) || []) fn();
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute() {}
    load() {}
  }
  globalThis.Audio = MockFadeAudio;
  try {
    const audio = createProjectorAudio();
    const track = { id: 'r1-intro', slot: 'intro', title: 'The Less I Know The Better', src: '/audio/r1-intro.mp3', loop: false };
    audio.setVolume(0.8);
    audio.playTrack(track);
    const el = created[0];
    assert.equal(el.paused, false);
    assert.equal(el.volume, 0.8);

    // Near natural end (last 2.5s), timeupdate smoothly tapers volume toward 0.
    el.currentTime = 28.75;
    el.dispatch('timeupdate');
    assert.ok(el.volume < 0.8 && el.volume > 0, `expected smooth tail fade volume, got ${el.volume}`);

    // muteAll fades smoothly over time rather than hard-pausing synchronously.
    el.currentTime = 5;
    el.volume = 0.8;
    audio.muteAll({ fadeMs: 120 });
    assert.equal(audio.getActiveTrackId(), null);
    assert.equal(el.paused, false, 'audio stays unpaused while fading down');

    await new Promise(resolve => setTimeout(resolve, 650));
    assert.equal(el.paused, true, 'audio pauses once fade completes');
    assert.equal(el.currentTime, 0);

    audio.dispose();
  } finally {
    globalThis.Audio = PrevAudio;
  }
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

  const betweenWithCountdown = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'closed', closes_at: new Date(now - 60000).toISOString() } }),
    submissions: [{ team_id: 1, round_id: 1, status: 'Scored' }],
    settings: { leaderboard_visible: true },
    eventStartsAt: now + 300000,
    now
  });
  assert.equal(betweenWithCountdown.countdownActive, true);
  assert.equal(betweenWithCountdown.autoView, 'standby');
  assert.equal(betweenWithCountdown.activeView, 'standby');

  const expiredCountdown = resolveProjectorState({
    rounds: baseRounds({ 1: { status: 'closed', closes_at: new Date(now - 60000).toISOString() } }),
    submissions: [{ team_id: 1, round_id: 1, status: 'Scored' }],
    settings: { leaderboard_visible: true },
    eventStartsAt: now - 1000,
    now
  });
  assert.equal(expiredCountdown.countdownActive, false);
  assert.equal(expiredCountdown.activeView, 'leaderboard');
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
      confettiBurstId: t0 + 500,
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
  assert.equal(hydrated.confettiBurstId, t0 + 500);
  assert.equal(hydrated.eventStartsAt, t0 + 600000);

  const expired = readProjectorSyncState(mockStorage, t0 + 6000);
  assert.equal(expired.redAlert, null);

  writeProjectorSyncState({ eventStartsAt: null, winnerReveal: null }, mockStorage, t0 + 7000);
  const cleared = readProjectorSyncState(mockStorage, t0 + 7000);
  assert.equal(cleared.eventStartsAt, null);
  assert.equal(cleared.winnerReveal, null);
});

test('projector Round 1 rules keep restricted word list hidden from the big screen', async () => {
  const { readFile } = await import('node:fs/promises');
  const stageSrc = await readFile(new URL('../../src/components/Stage.tsx', import.meta.url), 'utf8');
  const m = stageSrc.match(/const ROUND_STAGE_RULES[^=]*=\s*\{([\s\S]*?)\n\};/);
  assert.ok(m, 'ROUND_STAGE_RULES should exist in Stage.tsx');
  const r1RulesMatch = m[1].match(/1:\s*\[([\s\S]*?)\]/);
  assert.ok(r1RulesMatch, 'Round 1 stage rules must exist');
  const r1StageText = r1RulesMatch[1];
  assert.match(r1StageText, /R-A-I-N/);
  assert.doesNotMatch(r1StageText, /\b(?:rain|water|wet|college)\b/i);

  const prepMatch = stageSrc.match(/const ROUND_PREP_RULES[^=]*=\s*\{([\s\S]*?)\n\};/);
  assert.ok(prepMatch, 'ROUND_PREP_RULES should exist in Stage.tsx');
  assert.doesNotMatch(prepMatch[1], /R-A-I-N|CampusVault|SplitBook|Tech-Fest/i);
  assert.doesNotMatch(prepMatch[1], /\b(?:surprise|twist|mid-round|revised plan)\b/i);
  assert.doesNotMatch(m[1], /\b(?:surprise|twist|mid-round|revised plan)\b/i);
});

test('readRound4TwistDraft and readProjectorSyncState purge retired Flood/Block B twist drafts', () => {
  const store = new Map([
    [
      ROUND_4_DRAFT_KEY,
      'East Gate is now flooded too and power is out in Block B exam halls. Reroute entry via North Gate, relocate Block B exams, and update your 3-hour plan.'
    ]
  ]);
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); }
  };
  assert.equal(readRound4TwistDraft(mockStorage), '');
  assert.equal(store.has(ROUND_4_DRAFT_KEY), false);

  const t0 = 100000;
  writeProjectorSyncState(
    { redAlert: { text: 'East Gate is now flooded too and Block B exam halls lost power.', at: t0, expiresAt: t0 + 10000 } },
    mockStorage,
    t0
  );
  const hydrated = readProjectorSyncState(mockStorage, t0 + 1000);
  assert.equal(hydrated.redAlert, null);

  mockStorage.setItem(ROUND_4_DRAFT_KEY, 'Custom Tech-Fest update');
  assert.equal(readRound4TwistDraft(mockStorage), 'Custom Tech-Fest update');
});

test('projector leaderboard renders classic # / TEAM / R1-R4 / TOTAL cards with shared aligned grid', async () => {
  const { readFile } = await import('node:fs/promises');
  const stageSrc = await readFile(new URL('../../src/components/Stage.tsx', import.meta.url), 'utf8');
  const cssSrc = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');
  assert.match(stageSrc, /stage-board-cols/);
  assert.match(stageSrc, /stage-col-rank">#<\/span>/);
  assert.match(stageSrc, /stage-col-team">TEAM<\/span>/);
  assert.match(stageSrc, /stage-col-total stage-tabular">TOTAL<\/span>/);
  assert.match(stageSrc, /stage-board-fill/);
  assert.match(cssSrc, /\.stage-board-cols[\s\S]*grid-template-columns:\s*var\(--board-classic-cols\)/);
  assert.match(cssSrc, /\.stage-board-row[\s\S]*grid-template-columns:\s*var\(--board-classic-cols\)/);
  assert.match(cssSrc, /\.stage-board-row\.rank-1/);
  assert.match(cssSrc, /\.stage-board-row\.rank-2/);
  assert.match(cssSrc, /\.stage-board-row\.rank-3/);
});

test('Round 4 Danger screen syncs from Rounds, avoids clock-skew drops, and scales dense twists without clipping', async () => {
  const { readFile } = await import('node:fs/promises');
  const stageSrc = await readFile(new URL('../../src/components/Stage.tsx', import.meta.url), 'utf8');
  const roundsSrc = await readFile(new URL('../../src/pages/Rounds.jsx', import.meta.url), 'utf8');
  const ctrlSrc = await readFile(new URL('../../src/pages/ProjectorControl.jsx', import.meta.url), 'utf8');
  const cssSrc = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');

  assert.match(roundsSrc, /writeProjectorSyncState\(/);
  assert.match(roundsSrc, /TRIGGER_RED_ALERT/);
  assert.match(roundsSrc, /Trigger danger screen/);
  assert.match(stageSrc, /isDenseAlertHeadline/);
  assert.match(stageSrc, /if \(previewMode \|\| !\(d\.briefs \|\| \[\]\)\.length\) return;/);
  assert.match(stageSrc, /ageMs > -10000 && ageMs < 25000/);
  assert.match(stageSrc, /timerRound\?\.id === 4 && !roundIsUpcoming/);
  assert.match(ctrlSrc, /seenR4ReleaseRef/);
  assert.match(cssSrc, /\.stage-alert-glow\s*\{[\s\S]*inset:\s*0;/);
  assert.match(cssSrc, /\.stage-sq-headline\.stage-sq-headline--blend\.is-custom\.is-dense/);
});


