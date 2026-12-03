import { isRoundAccepting, isRoundClosed } from './rules.js';

export const ROUND_4_DRAFT_KEY = 'pw-round4-twist-draft';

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
export function resolveProjectorState({ rounds = [], submissions = [], settings = {}, viewOverride = 'auto', now = Date.now() }) {
  const openRound = rounds.find(r => isRoundAccepting(r, now)) || null;
  const round4 = rounds.find(r => r.id === 4) || null;
  const round4Active = isRoundAccepting(round4, now) || round4?.status === 'open';
  const hideStandings = Boolean(round4Active || !settings?.leaderboard_visible);

  const startedRounds = rounds.filter(r => r.status !== 'upcoming');
  const latestStarted = startedRounds[startedRounds.length - 1] || null;

  let closedRound = null;
  let closedRoundSubs = [];
  if (!openRound && latestStarted && isRoundClosed(latestStarted, now)) {
    closedRound = latestStarted;
    closedRoundSubs = submissions.filter(s => s.round_id === closedRound.id && s.status !== 'Rejected');
  }

  const closedRecentlyMs = closedRound?.closes_at ? now - new Date(closedRound.closes_at).getTime() : Infinity;
  const hasUnscored = closedRoundSubs.some(s => s.status !== 'Scored');
  const scoringInProgress = Boolean(closedRound && (hasUnscored || (closedRoundSubs.length === 0 && closedRecentlyMs >= 0 && closedRecentlyMs < 10000)));

  let autoView = hideStandings ? 'suspense' : 'leaderboard';
  if (openRound) autoView = 'timer';
  else if (scoringInProgress) autoView = 'closed';

  let activeView = autoView;
  if (viewOverride === 'timer') activeView = 'timer';
  else if (viewOverride === 'suspense') activeView = 'suspense';
  else if (viewOverride === 'leaderboard') activeView = hideStandings ? 'suspense' : 'leaderboard';

  const timerRound = openRound || latestStarted || rounds[0] || null;
  const timerSubs = timerRound
    ? submissions.filter(s => s.round_id === timerRound.id && s.status !== 'Rejected')
    : [];

  return {
    autoView,
    activeView,
    openRound,
    timerRound,
    timerSubmittedCount: new Set(timerSubs.map(s => s.team_id)).size,
    closedRound,
    closedSubsTotal: closedRoundSubs.length,
    closedSubsScored: closedRoundSubs.filter(s => s.status === 'Scored').length,
    round4Active,
    hideStandings
  };
}

