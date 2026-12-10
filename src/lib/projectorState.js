import { isRoundAccepting, isRoundClosed } from './rules.js';

export const ROUND_4_DRAFT_KEY = 'pw-round4-twist-draft';
const RETIRED_R4_TWIST_RE = /\b(?:east\s+gate(?:\s+is)?(?:\s+now)?\s+flooded|block\s*b\s+exam(?:\s+hall)?s?|relocate\s+block\s*b)\b/i;

export function isRetiredRound4Twist(text) {
  return typeof text === 'string' && RETIRED_R4_TWIST_RE.test(text);
}

export function readRound4TwistDraft(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem?.(ROUND_4_DRAFT_KEY);
    if (!saved || !saved.trim()) return '';
    if (isRetiredRound4Twist(saved)) {
      storage?.removeItem?.(ROUND_4_DRAFT_KEY);
      return '';
    }
    return saved;
  } catch {
    return '';
  }
}
export const PROJECTOR_VIEW_KEY = 'pw-projector-view';
export const PROJECTOR_VOL_KEY = 'pw-projector-vol';
export const VALID_VIEWS = ['auto', 'timer', 'leaderboard', 'suspense'];

export function readProjectorView(fallback = 'auto') {
  try {
    const v = globalThis.localStorage?.getItem(PROJECTOR_VIEW_KEY);
    return VALID_VIEWS.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

export function writeProjectorView(view) {
  if (!VALID_VIEWS.includes(view)) return;
  try { globalThis.localStorage?.setItem(PROJECTOR_VIEW_KEY, view); } catch { /* ignore */ }
}

export function readProjectorVolume(fallback = 0.8) {
  try {
    const raw = globalThis.localStorage?.getItem(PROJECTOR_VOL_KEY);
    if (raw === null || raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
  } catch {
    return fallback;
  }
}

export function writeProjectorVolume(vol) {
  const n = Math.max(0, Math.min(1, Number(vol)));
  if (!Number.isFinite(n)) return;
  try { globalThis.localStorage?.setItem(PROJECTOR_VOL_KEY, String(n)); } catch { /* ignore */ }
}

/**
 * Teams that have not yet submitted an active (non-Rejected) entry for a round.
 */
export function missingTeamsForRound(teams = [], submissions = [], roundId) {
  const submitted = new Set(
    submissions
      .filter(s => s.round_id === Number(roundId) && s.status !== 'Rejected')
      .map(s => s.team_id)
  );
  return teams.filter(t => !submitted.has(t.id));
}

/**
 * Resolves what /projector should show based on live rounds, submissions, settings, and override.
 * Standings are always auto-hidden when Round 4 is active OR leaderboard_visible is false.
 */
export function resolveProjectorState({ rounds = [], submissions = [], settings = {}, viewOverride = 'auto', forceShowStandings = false, eventStartsAt = null, now = Date.now() }) {
  const openRound = rounds.find(r => isRoundAccepting(r, now)) || null;
  const round4 = rounds.find(r => r.id === 4) || null;
  const round4Active = isRoundAccepting(round4, now) || round4?.status === 'open';
  const hideStandings = forceShowStandings ? false : Boolean(round4Active || !settings?.leaderboard_visible);

  const startedRounds = rounds.filter(r => r.status !== 'upcoming');
  const latestStarted = startedRounds[startedRounds.length - 1] || null;
  const nextUpcomingRound = rounds.find(r => r.status === 'upcoming') || null;

  let closedRound = null;
  let closedRoundSubs = [];
  if (!openRound && latestStarted && isRoundClosed(latestStarted, now)) {
    closedRound = latestStarted;
    closedRoundSubs = submissions.filter(s => s.round_id === closedRound.id && s.status !== 'Rejected');
  }

  const closedRecentlyMs = closedRound?.closes_at ? now - new Date(closedRound.closes_at).getTime() : Infinity;
  const hasUnscored = closedRoundSubs.some(s => s.status !== 'Scored');
  const scoringInProgress = Boolean(closedRound && (hasUnscored || (closedRoundSubs.length === 0 && closedRecentlyMs >= 0 && closedRecentlyMs < 10000)));

  const preEvent = !openRound && startedRounds.length === 0;
  const countdownActive = Boolean(eventStartsAt && Number(eventStartsAt) > now);
  let autoView = hideStandings ? 'suspense' : 'leaderboard';
  if (openRound) autoView = 'timer';
  else if (scoringInProgress) autoView = 'closed';
  else if (preEvent || countdownActive) autoView = 'standby';

  let activeView = autoView;
  if (viewOverride === 'timer') activeView = 'timer';
  else if (viewOverride === 'suspense') activeView = 'suspense';
  else if (viewOverride === 'leaderboard') activeView = hideStandings ? 'suspense' : 'leaderboard';

  const timerRound = openRound || latestStarted || rounds[0] || null;
  const timerSubs = timerRound
    ? submissions.filter(s => s.round_id === timerRound.id && s.status !== 'Rejected')
    : [];

  let timerStatus = 'upcoming';
  let timerMsRemaining = (timerRound?.duration_minutes || 0) * 60000;
  if (isRoundAccepting(timerRound, now)) {
    timerStatus = 'open';
    timerMsRemaining = timerRound?.closes_at ? Math.max(0, new Date(timerRound.closes_at).getTime() - now) : 0;
  } else if (isRoundClosed(timerRound, now)) {
    timerStatus = 'closed';
    timerMsRemaining = 0;
  }

  return {
    autoView,
    activeView,
    openRound,
    nextUpcomingRound,
    timerRound,
    timerStatus,
    timerMsRemaining,
    timerSubmittedCount: new Set(timerSubs.map(s => s.team_id)).size,
    closedRound,
    closedSubsTotal: closedRoundSubs.length,
    closedSubsScored: closedRoundSubs.filter(s => s.status === 'Scored').length,
    round4Active,
    hideStandings,
    preEvent,
    countdownActive
  };
}

/**
 * Computes zero-drift countdown clock state from the target endsAt timestamp (closes_at)
 * or synced timer snapshot.
 */
export function computeTimerClock(timerRound, now = Date.now(), timerSync = null) {
  const roundOpen = isRoundAccepting(timerRound, now);
  const rawEndsAt = timerRound?.closes_at ? new Date(timerRound.closes_at).getTime() : null;
  const syncMatches = Boolean(timerSync && timerRound && timerSync.roundId === timerRound.id);
  const endsAt = Number.isFinite(rawEndsAt)
    ? rawEndsAt
    : (syncMatches && Number.isFinite(Number(timerSync.endsAt)) ? Number(timerSync.endsAt) : null);

  let msRemaining = 0;
  if (roundOpen && endsAt !== null) {
    msRemaining = Math.max(0, endsAt - now);
  } else if (syncMatches && timerSync.status === 'paused' && Number.isFinite(Number(timerSync.remainingSeconds))) {
    msRemaining = Math.max(0, Number(timerSync.remainingSeconds) * 1000);
  } else if (timerRound?.status === 'upcoming' && timerRound?.duration_minutes) {
    msRemaining = timerRound.duration_minutes * 60000;
  }

  const remainingSeconds = Math.ceil(msRemaining / 1000);
  const minutes = Math.floor(msRemaining / 60000);
  const seconds = Math.floor((msRemaining % 60000) / 1000);

  return {
    isRunning: roundOpen && msRemaining > 0,
    endsAt,
    msRemaining,
    remainingSeconds,
    minutes,
    seconds
  };
}
