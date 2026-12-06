import { useEffect, useState } from 'react';

// Offset between authoritative server/database UTC time and local Date.now().
// Only applied when skew exceeds 1.5s so normal network jitter never shifts demo/test clocks.
let clockOffsetMs = 0;

export function serverNow() {
  return Date.now() + clockOffsetMs;
}

/**
 * Adjust the client-to-server clock offset from a trusted server timestamp
 * (ISO string, Date, or epoch ms). Ignores minor network jitter.
 */
export function calibrateClock(serverTime, { minThresholdMs = 1500, ignoreNegativeUnderMs = 0 } = {}) {
  if (serverTime === null || serverTime === undefined || serverTime === '') return clockOffsetMs;
  const targetMs = typeof serverTime === 'number' ? serverTime : new Date(serverTime).getTime();
  if (!Number.isFinite(targetMs) || targetMs <= 0) return clockOffsetMs;
  const delta = targetMs - Date.now();
  // One-way delivery timestamps (e.g. Realtime commit_timestamp) arrive delayed by network latency,
  // making delta negative on accurate clocks; ignore small negative deltas when requested.
  if (delta < 0 && ignoreNegativeUnderMs > 0 && -delta < ignoreNegativeUnderMs) return clockOffsetMs;
  clockOffsetMs = Math.abs(delta) > minThresholdMs ? delta : 0;
  return clockOffsetMs;
}

export function getClockOffsetMs() {
  return clockOffsetMs;
}

export function resetClockOffset() {
  clockOffsetMs = 0;
}

/**
 * Calibrate against the deployed origin's HTTP Date header once on startup.
 * Skipped on localhost where the web server shares the host machine's clock.
 */
export async function syncClockWithOrigin() {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return clockOffsetMs;
  const host = window.location?.hostname || '';
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return clockOffsetMs;
  try {
    const reqAt = Date.now();
    const res = await fetch(`${window.location.origin}/`, { method: 'HEAD', cache: 'no-store' });
    const dateHdr = res.headers?.get?.('date');
    if (dateHdr) {
      const rttHalf = Math.round((Date.now() - reqAt) / 2);
      const serverMs = new Date(dateHdr).getTime() + rttHalf;
      calibrateClock(serverMs);
    }
  } catch { /* ignore network errors */ }
  return clockOffsetMs;
}

/** Returns calibrated serverNow() and re-renders at `intervalMs` while mounted (pausing while tab is hidden). */
export function useSyncedNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    setNow(serverNow());
    const tick = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setNow(serverNow());
      }
    };
    const id = window.setInterval(tick, intervalMs);
    const onVis = () => {
      if (document.visibilityState === 'visible') setNow(serverNow());
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
  }, [intervalMs]);
  return now;
}

/**
 * Returns calibrated serverNow() and re-renders ONLY when a round's opens_at or closes_at
 * boundary is crossed (or when the tab wakes up), avoiding 1Hz re-renders in forms and tables.
 */
export function useDeadlineTick(rounds) {
  const [tick, setTick] = useState(0);
  const key = Array.isArray(rounds)
    ? rounds.map(r => `${r?.id}:${r?.status}:${r?.opens_at || ''}:${r?.closes_at || ''}`).join('|')
    : '';
  useEffect(() => {
    const list = Array.isArray(rounds) ? rounds : (rounds ? [rounds] : []);
    const now = serverNow();
    const upcoming = [];
    for (const r of list) {
      if (!r) continue;
      for (const ts of [r.opens_at, r.closes_at]) {
        if (!ts) continue;
        const ms = new Date(ts).getTime();
        if (Number.isFinite(ms) && ms > now) upcoming.push(ms);
      }
    }
    let timer = null;
    if (upcoming.length) {
      const waitMs = Math.max(80, Math.min(Math.min(...upcoming) - now + 80, 2147483647));
      timer = window.setTimeout(() => setTick(v => v + 1), waitMs);
    }
    const onVis = () => {
      if (document.visibilityState === 'visible') setTick(v => v + 1);
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
  }, [key, tick]);
  return serverNow();
}
