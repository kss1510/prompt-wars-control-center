import { isRetiredRound4Twist } from './projectorState.js';

export const PROJECTOR_CHANNEL_NAME = 'prompt-wars-projector-sync';
export const PROJECTOR_SYNC_KEY = 'pw-projector-sync-v1';

export const DEFAULT_PROJECTOR_SYNC_STATE = {
  viewOverride: 'auto',
  forceShowStandings: false,
  rulesCollapsed: false,
  volume: 0.8,
  muted: false,
  missionPassed: null,
  winnerReveal: null,
  confettiBurstId: 0,
  redAlert: null,
  timerSync: null,
  eventStartsAt: null,
  activeBgmTrack: null,
  updatedAt: 0
};

/**
 * Safely opens the shared projector BroadcastChannel when supported by the browser.
 * Returns null in environments without BroadcastChannel (e.g. SSR or Node tests).
 */
export function openProjectorChannel() {
  if (typeof globalThis.BroadcastChannel !== 'function') return null;
  try {
    return new globalThis.BroadcastChannel(PROJECTOR_CHANNEL_NAME);
  } catch {
    return null;
  }
}

/** Notify any open /projector window to reload shared state immediately after a portal write. */
export function notifyProjectorReload() {
  const ch = openProjectorChannel();
  if (!ch) return;
  try { ch.postMessage({ type: 'RELOAD_DATA' }); } catch { /* ignore */ }
  try { ch.close(); } catch { /* ignore */ }
}

/**
 * Reads the persisted projector control snapshot from localStorage (dropping expired alerts).
 */
export function readProjectorSyncState(storage = globalThis.localStorage, now = Date.now()) {
  try {
    const raw = storage?.getItem?.(PROJECTOR_SYNC_KEY);
    if (!raw) return { ...DEFAULT_PROJECTOR_SYNC_STATE };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PROJECTOR_SYNC_STATE };
    const rawAlert = parsed.redAlert && (!parsed.redAlert.expiresAt || parsed.redAlert.expiresAt > now)
      ? parsed.redAlert
      : null;
    const alert = rawAlert && isRetiredRound4Twist(rawAlert.text) ? null : rawAlert;
    const vol = Number.isFinite(Number(parsed.volume))
      ? Math.max(0, Math.min(1, Number(parsed.volume)))
      : DEFAULT_PROJECTOR_SYNC_STATE.volume;
    const rawStartsAt = parsed.eventStartsAt === null || parsed.eventStartsAt === undefined
      ? null
      : Number(parsed.eventStartsAt);
    const eventStartsAt = Number.isFinite(rawStartsAt) && rawStartsAt > 0 ? rawStartsAt : null;
    return {
      ...DEFAULT_PROJECTOR_SYNC_STATE,
      ...parsed,
      viewOverride: ['auto', 'timer', 'leaderboard', 'suspense'].includes(parsed.viewOverride)
        ? parsed.viewOverride
        : 'auto',
      forceShowStandings: Boolean(parsed.forceShowStandings),
      rulesCollapsed: Boolean(parsed.rulesCollapsed),
      volume: vol,
      muted: Boolean(parsed.muted ?? vol === 0),
      winnerReveal: parsed.winnerReveal && typeof parsed.winnerReveal === 'object' ? parsed.winnerReveal : null,
      confettiBurstId: Math.max(0, Number(parsed.confettiBurstId) || 0),
      redAlert: alert,
      eventStartsAt,
      updatedAt: Number(parsed.updatedAt) || 0
    };
  } catch {
    return { ...DEFAULT_PROJECTOR_SYNC_STATE };
  }
}

/**
 * Merges and persists projector control state to localStorage so newly opened or refreshed
 * /projector windows hydrate instantaneously.
 */
export function writeProjectorSyncState(patch, storage = globalThis.localStorage, now = Date.now()) {
  const current = readProjectorSyncState(storage, now);
  const delta = typeof patch === 'function' ? patch(current) : patch;
  const next = {
    ...current,
    ...(delta || {}),
    updatedAt: Number(delta?.updatedAt) || now
  };
  try {
    storage?.setItem?.(PROJECTOR_SYNC_KEY, JSON.stringify(next));
  } catch { /* ignore private-browsing quota errors */ }
  return next;
}

/**
 * Subscribes to cross-tab localStorage updates for the projector sync snapshot.
 */
export function subscribeProjectorSyncStorage(onChange) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onStorage = (event) => {
    if (event.key === PROJECTOR_SYNC_KEY) {
      onChange(readProjectorSyncState());
    }
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
