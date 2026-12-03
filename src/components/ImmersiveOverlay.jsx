import React from 'react';

/**
 * Pure GPU-composited letterbox bars for Immersive Mode.
 * Top and bottom solid black bars appear immediately in fullscreen without animating
 * in, then smoothly retract outward over ~1.75s without scaling the application.
 */
export function ImmersiveOverlay({ phase }) {
  if (phase === 'idle' || phase === 'active') return null;

  return (
    <div className={`immersive-overlay is-${phase}`} aria-hidden="true">
      <div className="immersive-bar immersive-bar-top" />
      <div className="immersive-bar immersive-bar-bottom" />
    </div>
  );
}
