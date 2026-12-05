export const PROJECTOR_CHANNEL_NAME = 'prompt-wars-projector';

/**
 * Safely opens a BroadcastChannel when supported by the browser.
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
