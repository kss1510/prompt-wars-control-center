import { useCallback, useEffect, useRef, useState } from 'react';

const HOLD_MS = 1050;
const REVEAL_MS = 2400;
const SETTLE_MS = 60;

let sharedCtx = null;

function ensureAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return sharedCtx;
}

/** Unlock AudioContext inside a direct user click so subsequent reveal cues are permitted. */
export function unlockImmersiveAudio() {
  try {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume?.().catch(() => {});
    }
  } catch {
    // Ignore audio restrictions in headless or locked contexts.
  }
}

/**
 * Play a single, subtle Western-style desert wind whistle (~2.4s, non-looping).
 * Returns a cleanup callback that fades it out gently if fullscreen exits early.
 */
export function playWesternWindWhistle() {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return () => {};
    if (ctx.state === 'suspended') {
      ctx.resume?.().catch(() => {});
    }

    const now = ctx.currentTime;
    const duration = 3.1;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(1.0, now + 0.45);
    master.gain.setValueAtTime(1.0, now + 2.05);
    master.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    master.connect(ctx.destination);

    // Layer 1: Soft filtered desert wind noise
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < sampleCount; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.03 * white) / 1.03;
      data[i] = lastOut * 2.4;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.Q.setValueAtTime(3.6, now);
    windFilter.frequency.setValueAtTime(260, now);
    windFilter.frequency.exponentialRampToValueAtTime(640, now + 0.95);
    windFilter.frequency.exponentialRampToValueAtTime(220, now + duration);

    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.055, now);

    noise.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);

    // Layer 2: Subtle airy Western whistle contour with soft vibrato
    const whistleOsc = ctx.createOscillator();
    whistleOsc.type = 'sine';
    whistleOsc.frequency.setValueAtTime(523.25, now); // C5
    whistleOsc.frequency.exponentialRampToValueAtTime(659.25, now + 0.72); // E5
    whistleOsc.frequency.exponentialRampToValueAtTime(587.33, now + 1.35); // D5
    whistleOsc.frequency.exponentialRampToValueAtTime(440.0, now + duration); // A4

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(5.2, now);
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(7.5, now);
    lfo.connect(lfoDepth);
    lfoDepth.connect(whistleOsc.frequency);

    const whistleFilter = ctx.createBiquadFilter();
    whistleFilter.type = 'lowpass';
    whistleFilter.frequency.setValueAtTime(1150, now);

    const whistleGain = ctx.createGain();
    whistleGain.gain.setValueAtTime(0.0001, now);
    whistleGain.gain.exponentialRampToValueAtTime(0.022, now + 0.42);
    whistleGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.25);

    whistleOsc.connect(whistleFilter);
    whistleFilter.connect(whistleGain);
    whistleGain.connect(master);

    noise.start(now);
    noise.stop(now + duration + 0.05);
    whistleOsc.start(now);
    whistleOsc.stop(now + duration + 0.05);
    lfo.start(now);
    lfo.stop(now + duration + 0.05);

    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      try {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
        master.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        noise.stop(t + 0.14);
        whistleOsc.stop(t + 0.14);
        lfo.stop(t + 0.14);
      } catch {
        // Ignore nodes already stopped.
      }
    };
  } catch {
    return () => {};
  }
}

/**
 * Synchronizes native browser Fullscreen API state with the cinematic letterbox phases:
 * idle -> hold (instant solid black letterbox bars) -> reveal (1.75s smooth bar retraction) -> active.
 */
export function useImmersiveMode({ enabled = true } = {}) {
  const [isFullscreen, setIsFullscreen] = useState(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [phase, setPhase] = useState(() =>
    typeof document !== 'undefined' && document.fullscreenElement ? 'active' : 'idle'
  );

  const timersRef = useRef([]);
  const stopAudioRef = useRef(null);

  const clearSequence = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    if (stopAudioRef.current) {
      stopAudioRef.current();
      stopAudioRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined;

    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      clearSequence();

      if (!active) {
        setPhase('idle');
        return;
      }

      // First visible frame in fullscreen starts immediately in 'hold' with bars already in place.
      setPhase('hold');
      stopAudioRef.current = playWesternWindWhistle();

      const tReveal = window.setTimeout(() => {
        setPhase('reveal');
      }, HOLD_MS);

      const tActive = window.setTimeout(() => {
        setPhase('active');
      }, HOLD_MS + REVEAL_MS + SETTLE_MS);

      timersRef.current = [tReveal, tActive];
    };

    const onKeyDown = (e) => {
      if (
        e.key === 'Escape' &&
        document.fullscreenElement &&
        !document.querySelector('.modal-backdrop, .mobile-drawer-backdrop')
      ) {
        document.exitFullscreen?.().catch(() => {});
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
      clearSequence();
    };
  }, [enabled, clearSequence]);

  const toggleImmersive = useCallback(() => {
    if (!enabled || typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      return;
    }
    unlockImmersiveAudio();
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, [enabled]);

  return { isFullscreen, phase, toggleImmersive };
}

