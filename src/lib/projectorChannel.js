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

