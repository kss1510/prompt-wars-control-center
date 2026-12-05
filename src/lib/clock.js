import { useEffect, useState } from 'react';

// Offset between authoritative server/database UTC time and local Date.now().
// Only applied when skew exceeds 1.5s so normal network jitter never shifts demo/test clocks.
let clockOffsetMs = 0;

export function serverNow() {
  return Date.now() + clockOffsetMs;
}

/**
 * Adjust the client-to-server clock offset from a trusted server timestamp
 * (ISO string, Date, or epoch ms). Ignores sub-1.5s network jitter.
 */
export function calibrateClock(serverTime) {
  if (serverTime === null || serverTime === undefined || serverTime === '') return clockOffsetMs;
  const targetMs = typeof serverTime === 'number' ? serverTime : new Date(serverTime).getTime();
  if (!Number.isFinite(targetMs) || targetMs <= 0) return clockOffsetMs;
  const delta = targetMs - Date.now();
  clockOffsetMs = Math.abs(delta) > 1500 ? delta : 0;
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

/** Returns calibrated serverNow() and re-renders at `intervalMs` while mounted. */
export function useSyncedNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    setNow(serverNow());
    const id = window.setInterval(() => setNow(serverNow()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
