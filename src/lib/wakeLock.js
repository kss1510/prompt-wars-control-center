import { useEffect, useState } from 'react';

/**
 * Keeps the device screen awake using the Screen Wake Lock API while `enabled` is true.
 * Re-acquires automatically when the tab becomes visible again and releases cleanly on unmount.
 */
export function useWakeLock(enabled) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setActive(false);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      return;
    }

    let released = false;
    let sentinel = null;

    const handleRelease = () => {
      sentinel = null;
      if (!released) setActive(false);
    };

    const acquire = async () => {
      if (released) return;
      if (sentinel && !sentinel.released) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (released) {
          next.release().catch(() => {});
          return;
        }
        sentinel = next;
        sentinel.addEventListener?.('release', handleRelease);
        setActive(true);
      } catch {
        if (!released) setActive(false);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !released) {
        acquire();
      }
    };

    acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      released = true;
      setActive(false);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sentinel) {
        sentinel.removeEventListener?.('release', handleRelease);
        sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
  }, [enabled]);

  return active;
}

