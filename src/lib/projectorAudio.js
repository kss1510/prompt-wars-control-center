const TRACKS = {
  bgm: { src: '/sounds/bgm.mp3', loop: true },
  tension: { src: '/audio/r4-last-30s.mp3', loop: false },
  siren: { src: '/sounds/siren.mp3', loop: false },
  fanfare: { src: '/sounds/fanfare.mp3', loop: false }
};

const clampVolume = v => Math.max(0, Math.min(1, Number.isFinite(Number(v)) ? Number(v) : 0.8));

/**
 * Plays a short tone burst on a Web Audio API AudioContext.
 */
function playTone(ctx, { freq, startOffset = 0, duration = 0.18, volume = 0.5, type = 'sine' }, trackSet) {
  if (!ctx) return;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  const peak = Math.max(0.001, volume * 0.35);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  if (trackSet) {
    trackSet.add(osc);
    osc.onended = () => trackSet.delete(osc);
  }
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function playBellNote(ctx, { freq, startOffset = 0, duration = 0.45, volume = 0.5 }, trackSet) {
  if (!ctx) return;
  playTone(ctx, { freq, startOffset, duration, volume, type: 'sine' }, trackSet);
  playTone(ctx, { freq: freq * 2, startOffset, duration: duration * 0.65, volume: volume * 0.24, type: 'triangle' }, trackSet);
}

function selectCalmFemaleVoice(synth) {
  if (!synth || typeof synth.getVoices !== 'function') return null;
  const voices = synth.getVoices() || [];
  if (!voices.length) return null;
  const preferred = ['Google UK English Female', 'Samantha', 'Microsoft Zira'];
  for (const name of preferred) {
    const match = voices.find(v => v.name === name || v.name.includes(name));
    if (match) return match;
  }
  const enVoices = voices.filter(v => /^en/i.test(v.lang || ''));
  const femaleHint = /female|woman|zira|hazel|susan|libby|sonia|serena|kate|karen|moira|tessa|fiona|victoria|ava|allison|aria|jenny|sara|emma|clara/i;
  return enVoices.find(v => femaleHint.test(v.name || '')) || enVoices[0] || voices[0];
}

/**
 * Audio engine for /projector and /projector-control.
 * Plays public/sounds/*.mp3 when present, falling back gracefully to Web Audio cues if files are missing.
 */
export function createProjectorAudio() {
  const players = new Map();
  const failed = new Set();
  const pendingFallback = new Set();
  const activeOscillators = new Set();
  let customAudioEl = null;
  let customTrackId = null;
  let customFadeTimer = null;
  const activeFadeOuts = new Set();
  const trackCache = new Map();
  const trackHandlers = new WeakMap();
  const playerFadeTimers = new Map();
  let tensionFallbackTimer = null;
  let tensionPlaying = false;
  let tensionOnEnded = null;
  let bgmTimer = null;
  let paSpeechTimer = null;
  let volume = 0.8;
  let audioCtx = null;
  let bgmPlaying = false;
  let onStateChange = null;

  const ensureCtx = () => {
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      try { audioCtx = new Ctx(); } catch { return null; }
    }
    return audioCtx;
  };

  const withReadyCtx = fn => {
    const ctx = ensureCtx();
    if (!ctx) return;
    const run = () => {
      try { fn(ctx); } catch { /* ignore */ }
    };
    if (ctx.state === 'suspended') {
      ctx.resume().then(run).catch(() => {});
    } else {
      run();
    }
  };

  const stopSynthBgm = () => {
    if (bgmTimer !== null) {
      clearInterval(bgmTimer);
      bgmTimer = null;
    }
  };

  const stopPaSpeech = () => {
    if (paSpeechTimer !== null) {
      clearTimeout(paSpeechTimer);
      paSpeechTimer = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis?.cancel?.(); } catch { /* ignore */ }
    }
  };

  const stopCustomFadeTimer = () => {
    if (customFadeTimer !== null) {
      clearInterval(customFadeTimer);
      customFadeTimer = null;
    }
  };

  const detachTrackListeners = (el) => {
    if (!el) return;
    const handlers = trackHandlers.get(el);
    if (!handlers) return;
    if (typeof el.removeEventListener === 'function') {
      for (const [type, fn] of handlers) {
        try { el.removeEventListener(type, fn); } catch { /* ignore */ }
      }
    }
    trackHandlers.delete(el);
  };

  const attachTrackListeners = (el, pairs) => {
    detachTrackListeners(el);
    if (!el || typeof el.addEventListener !== 'function') return;
    for (const [type, fn] of pairs) {
      el.addEventListener(type, fn);
    }
    trackHandlers.set(el, pairs);
  };

  const cleanupAudioEl = (el, { disposeSrc = false } = {}) => {
    if (!el) return;
    detachTrackListeners(el);
    try {
      el.pause();
      el.currentTime = 0;
      if (disposeSrc) {
        el.removeAttribute('src');
        el.load?.();
      }
    } catch { /* ignore */ }
  };

  const stopAllFadeOuts = ({ disposeSrc = false } = {}) => {
    for (const entry of activeFadeOuts) {
      if (entry.timerId !== null) clearInterval(entry.timerId);
      cleanupAudioEl(entry.el, { disposeSrc });
    }
    activeFadeOuts.clear();
  };

  const cancelFadeOutForEl = (el) => {
    for (const entry of activeFadeOuts) {
      if (entry.el === el) {
        if (entry.timerId !== null) clearInterval(entry.timerId);
        activeFadeOuts.delete(entry);
      }
    }
  };

  const stopPlayerFade = (key) => {
    const id = playerFadeTimers.get(key);
    if (id !== undefined && id !== null) {
      clearInterval(id);
      playerFadeTimers.delete(key);
    }
  };

  const stopTensionTimers = () => {
    stopPlayerFade('tension');
    if (tensionFallbackTimer !== null) {
      clearTimeout(tensionFallbackTimer);
      tensionFallbackTimer = null;
    }
  };

  const fadeAudioElement = (el, { durationMs = 1000, steps = 20, setTimer, clearTimer, isStillCurrent, onComplete }) => {
    clearTimer();
    if (!el || el.paused || el.ended) {
      onComplete?.();
      return;
    }
    const startVol = Math.max(0, Math.min(1, el.volume));
    const effectiveSteps = Math.max(4, Math.min(steps, Math.round(durationMs / 25)));
    const intervalMs = Math.max(20, Math.round(durationMs / effectiveSteps));
    let step = 0;
    const timerId = setInterval(() => {
      step += 1;
      if (!isStillCurrent(el)) {
        clearTimer();
        return;
      }
      const ratio = Math.max(0, 1 - step / effectiveSteps);
      // Perceptual curve drops loudness promptly on fade start instead of hanging near full volume.
      try { el.volume = startVol * Math.pow(ratio, 2.4); } catch { /* ignore */ }
      if (step >= effectiveSteps) {
        clearTimer();
        onComplete?.();
      }
    }, intervalMs);
    setTimer(timerId);
  };

  const stopCustomTrackImmediate = () => {
    stopCustomFadeTimer();
    const el = customAudioEl;
    customAudioEl = null;
    customTrackId = null;
    cleanupAudioEl(el);
  };

  const fadeOutAndReleaseCustomTrack = (durationMs = 1500, onDone) => {
    stopCustomFadeTimer();
    const el = customAudioEl;
    customAudioEl = null;
    customTrackId = null;
    if (!el) {
      onDone?.();
      return;
    }
    if (el.paused || el.ended || durationMs <= 0) {
      cleanupAudioEl(el);
      onDone?.();
      return;
    }
    const entry = { el, timerId: null };
    activeFadeOuts.add(entry);
    fadeAudioElement(el, {
      durationMs,
      steps: 24,
      setTimer: (id) => { entry.timerId = id; },
      clearTimer: () => {
        if (entry.timerId !== null) {
          clearInterval(entry.timerId);
          entry.timerId = null;
        }
      },
      isStillCurrent: () => activeFadeOuts.has(entry),
      onComplete: () => {
        activeFadeOuts.delete(entry);
        cleanupAudioEl(el);
        onDone?.();
      }
    });
  };

  const fadeOutPlayerKey = (key, { durationMs = 1000, reset = true, onComplete } = {}) => {
    stopPlayerFade(key);
    if (key === 'tension') stopTensionTimers();
    const el = players.get(key);
    if (!el || el.paused || el.ended || durationMs <= 0) {
      pauseKey(key, { reset });
      if (el) {
        try { el.volume = volume; } catch { /* ignore */ }
      }
      onComplete?.();
      return;
    }
    fadeAudioElement(el, {
      durationMs,
      steps: 20,
      setTimer: (id) => { playerFadeTimers.set(key, id); },
      clearTimer: () => stopPlayerFade(key),
      isStillCurrent: (target) => players.get(key) === target && playerFadeTimers.has(key),
      onComplete: () => {
        stopPlayerFade(key);
        pauseKey(key, { reset });
        if (el) {
          try { el.volume = volume; } catch { /* ignore */ }
        }
        onComplete?.();
      }
    });
  };
  const stopAllSynth = () => {
    stopSynthBgm();
    stopPaSpeech();
    for (const osc of activeOscillators) {
      try { osc.stop(); } catch { /* ignore */ }
    }
    activeOscillators.clear();
  };

  const playPaAlertSequence = () => {
    stopPaSpeech();
    // Stage 1: Charming 4-note facility PA intercom chime (E5 -> C5 -> D5 -> G4)
    const chimeNotes = [
      { freq: 659.25, startOffset: 0.0, duration: 0.42 },
      { freq: 523.25, startOffset: 0.28, duration: 0.42 },
      { freq: 587.33, startOffset: 0.56, duration: 0.42 },
      { freq: 392.0, startOffset: 0.84, duration: 0.85 }
    ];
    withReadyCtx(ctx => {
      chimeNotes.forEach(n => playBellNote(ctx, { ...n, volume: volume * 0.72 }, activeOscillators));
    });

    // Stage 2: Calm female PA announcement ~600ms after the chime finishes
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function') {
      try { window.speechSynthesis?.getVoices?.(); } catch { /* ignore */ }
      paSpeechTimer = window.setTimeout(() => {
        paSpeechTimer = null;
        try {
          const synth = window.speechSynthesis;
          if (!synth) return;
          synth.cancel?.();
          const utterance = new SpeechSynthesisUtterance(
            'Attention players. Red alert is now active. Please await instructions from the host.'
          );
          const voice = selectCalmFemaleVoice(synth);
          if (voice) utterance.voice = voice;
          utterance.lang = voice?.lang || 'en-GB';
          utterance.rate = 0.88;
          utterance.pitch = 1.05;
          utterance.volume = clampVolume(volume);
          synth.speak(utterance);
        } catch { /* ignore */ }
      }, 1750);
    }
  };

  const playSynthFallback = key => {
    if (key === 'bgm') {
      stopSynthBgm();
      const pulse = () => {
        if (!bgmPlaying) return;
        withReadyCtx(ctx => {
          playTone(ctx, { freq: 196, startOffset: 0, duration: 0.9, volume: volume * 0.25, type: 'sine' }, activeOscillators);
          playTone(ctx, { freq: 293.66, startOffset: 0.08, duration: 0.8, volume: volume * 0.18, type: 'sine' }, activeOscillators);
        });
      };
      pulse();
      bgmTimer = setInterval(pulse, 1800);
      return;
    }
    if (key === 'tension') {
      withReadyCtx(ctx => {
        [0, 0.45, 0.9, 1.35].forEach(offset => {
          playTone(ctx, { freq: 110, startOffset: offset, duration: 0.2, volume: volume * 0.65, type: 'triangle' }, activeOscillators);
          playTone(ctx, { freq: 220, startOffset: offset + 0.14, duration: 0.12, volume: volume * 0.4, type: 'sine' }, activeOscillators);
        });
      });
      if (typeof window !== 'undefined') {
        if (tensionFallbackTimer !== null) clearTimeout(tensionFallbackTimer);
        tensionFallbackTimer = window.setTimeout(() => {
          tensionFallbackTimer = null;
          tensionPlaying = false;
          const cb = tensionOnEnded;
          tensionOnEnded = null;
          onStateChange?.();
          cb?.();
        }, 1800);
      }
      return;
    }
    if (key === 'siren') {
      playPaAlertSequence();
      return;
    }
    if (key === 'fanfare') {
      withReadyCtx(ctx => {
        const notes = [
          { freq: 523.25, startOffset: 0, duration: 0.18 },
          { freq: 659.25, startOffset: 0.15, duration: 0.18 },
          { freq: 783.99, startOffset: 0.3, duration: 0.2 },
          { freq: 1046.5, startOffset: 0.48, duration: 0.65 }
        ];
        notes.forEach(n => playTone(ctx, { ...n, volume: volume * 0.7, type: 'triangle' }, activeOscillators));
      });
    }
  };

  const getPlayer = key => {
    if (failed.has(key) || typeof Audio !== 'function') return null;
    if (players.has(key)) return players.get(key);
    const spec = TRACKS[key];
    if (!spec) return null;
    try {
      const audio = new Audio(spec.src);
      audio.loop = spec.loop;
      audio.preload = key === 'fanfare' ? 'auto' : 'none';
      audio.volume = volume;
      audio.addEventListener('playing', () => {
        pendingFallback.delete(key);
        if (key === 'bgm') {
          bgmPlaying = true;
          onStateChange?.();
        }
      });
      audio.addEventListener('error', () => {
        failed.add(key);
        if (pendingFallback.has(key)) {
          pendingFallback.delete(key);
          if (key !== 'bgm' || bgmPlaying) playSynthFallback(key);
        }
      });
      if (key === 'bgm') {
        audio.addEventListener('pause', () => {
          if (!bgmTimer) {
            bgmPlaying = false;
            onStateChange?.();
          }
        });
      } else if (key === 'tension') {
        audio.addEventListener('ended', () => {
          stopTensionTimers();
          tensionPlaying = false;
          const cb = tensionOnEnded;
          tensionOnEnded = null;
          onStateChange?.();
          cb?.();
        });
      }
      players.set(key, audio);
      return audio;
    } catch {
      failed.add(key);
      return null;
    }
  };

  const safePlay = (key, { restart = true } = {}) => {
    stopPlayerFade(key);
    const audio = getPlayer(key);
    if (!audio) {
      playSynthFallback(key);
      return true;
    }
    try {
      audio.volume = volume;
      if (restart) audio.currentTime = 0;
      pendingFallback.add(key);
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (pendingFallback.has(key)) {
            pendingFallback.delete(key);
            if (key !== 'bgm' || bgmPlaying) playSynthFallback(key);
          }
        });
      }
      return true;
    } catch {
      playSynthFallback(key);
      return true;
    }
  };

  const pauseKey = (key, { reset = false } = {}) => {
    pendingFallback.delete(key);
    const audio = players.get(key);
    if (!audio) return;
    try {
      audio.pause();
      if (reset) audio.currentTime = 0;
    } catch { /* ignore */ }
  };

  return {
    setListener(fn) { onStateChange = fn; },
    unlock() {
      const ctx = ensureCtx();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    },
    getVolume: () => volume,
    isBgmPlaying: () => bgmPlaying,
    isTensionPlaying: () => tensionPlaying,
    setVolume(next) {
      volume = clampVolume(next);
      for (const [key, audio] of players.entries()) {
        if (playerFadeTimers.has(key)) continue;
        try { audio.volume = volume; } catch { /* ignore */ }
      }
      if (customAudioEl && customFadeTimer === null) {
        try { customAudioEl.volume = volume; } catch { /* ignore */ }
      }
      onStateChange?.();
    },
    getActiveTrackId: () => customTrackId,
    preloadTracks(tracks = []) {
      if (typeof Audio !== 'function' || !Array.isArray(tracks)) return;
      for (const track of tracks) {
        if (!track?.src) continue;
        if (track.src === TRACKS.fanfare.src) {
          getPlayer('fanfare')?.load?.();
        }
        if (trackCache.has(track.src)) continue;
        try {
          const audio = new Audio(track.src);
          audio.preload = 'auto';
          audio.load?.();
          trackCache.set(track.src, audio);
        } catch { /* ignore */ }
      }
    },
    playTrack(track, { onEnded, onMissing, onBlocked, onProgress, crossfadeMs = 1500 } = {}) {
      if (!track || !track.src) return false;
      this.pauseBgm({ fadeMs: crossfadeMs });
      this.stopTension({ fadeMs: Math.min(crossfadeMs, 1000) });
      this.stopFanfare({ fadeMs: Math.min(crossfadeMs, 800) });
      if (typeof Audio !== 'function') {
        fadeOutAndReleaseCustomTrack(crossfadeMs);
        onMissing?.(track);
        return false;
      }
      try {
        let audio = trackCache.get(track.src) || null;
        if (audio && audio === customAudioEl) {
          stopCustomTrackImmediate();
        } else {
          fadeOutAndReleaseCustomTrack(crossfadeMs);
        }
        if (audio) {
          cancelFadeOutForEl(audio);
          detachTrackListeners(audio);
          try {
            audio.pause();
            audio.currentTime = 0;
          } catch { /* ignore */ }
        } else {
          audio = new Audio(track.src);
          trackCache.set(track.src, audio);
        }
        audio.loop = Boolean(track.loop);
        audio.preload = 'auto';
        audio.volume = volume;
        customAudioEl = audio;
        customTrackId = track.id;
        let reportedMissing = false;
        const emitProgress = () => {
          if (customAudioEl !== audio) return;
          const cur = Number(audio.currentTime || 0);
          const dur = Number.isFinite(audio.duration) ? Number(audio.duration) : 0;
          // Auto-fade natural track endings smoothly instead of cutting abruptly at EOF.
          if (!audio.loop && dur > 8 && cur > 0) {
            const rem = dur - cur;
            if (rem > 0 && rem <= 2.5) {
              const tailGain = Math.pow(Math.max(0, rem / 2.5), 2);
              try { audio.volume = volume * tailGain; } catch { /* ignore */ }
            }
          }
          onProgress?.({
            trackId: track.id,
            currentTime: cur,
            duration: dur
          });
        };
        const reportMissing = () => {
          if (reportedMissing || customAudioEl !== audio) return;
          reportedMissing = true;
          stopCustomTrackImmediate();
          onStateChange?.();
          onMissing?.(track);
        };
        const onEndedHandler = () => {
          if (customAudioEl === audio && !audio.loop) {
            stopCustomTrackImmediate();
            onStateChange?.();
            onEnded?.(track);
          }
        };
        attachTrackListeners(audio, [
          ['loadedmetadata', emitProgress],
          ['timeupdate', emitProgress],
          ['error', reportMissing],
          ['ended', onEndedHandler]
        ]);
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((err) => {
            if (customAudioEl !== audio) return;
            if (err?.name === 'NotAllowedError') {
              stopCustomTrackImmediate();
              onStateChange?.();
              onBlocked?.(track);
              return;
            }
            if (err?.name === 'AbortError') return;
            reportMissing();
          });
        }
        emitProgress();
        onStateChange?.();
        return true;
      } catch {
        stopCustomTrackImmediate();
        onStateChange?.();
        onMissing?.(track);
        return false;
      }
    },
    fadeOutTrack(durationMs = 1500, onDone) {
      if (!customAudioEl) {
        stopCustomFadeTimer();
        customTrackId = null;
        onStateChange?.();
        onDone?.();
        return;
      }
      // Clear active track id immediately so UI/sync reflects Stop right away while audio fades smoothly.
      fadeOutAndReleaseCustomTrack(durationMs, onDone);
      onStateChange?.();
    },
    toggleBgm() {
      if (bgmPlaying) {
        this.pauseBgm();
        return false;
      }
      return this.playBgm();
    },
    playBgm() {
      this.stopTension({ fadeMs: 1000 });
      this.stopFanfare({ fadeMs: 800 });
      fadeOutAndReleaseCustomTrack(1200);
      bgmPlaying = true;
      safePlay('bgm', { restart: false });
      onStateChange?.();
      return typeof window !== 'undefined';
    },
    pauseBgm({ fadeMs = 1200 } = {}) {
      stopSynthBgm();
      bgmPlaying = false;
      fadeOutPlayerKey('bgm', {
        durationMs: fadeMs,
        reset: false,
        onComplete: () => { onStateChange?.(); }
      });
      onStateChange?.();
    },
    playTension({ onEnded } = {}) {
      this.pauseBgm({ fadeMs: 1000 });
      this.stopFanfare({ fadeMs: 800 });
      fadeOutAndReleaseCustomTrack(1200);
      stopTensionTimers();
      tensionOnEnded = typeof onEnded === 'function' ? onEnded : null;
      tensionPlaying = true;
      safePlay('tension', { restart: true });
      onStateChange?.();
    },
    stopTension({ fadeMs = 1000 } = {}) {
      if (fadeMs > 0) {
        this.fadeOutTension(fadeMs);
        return;
      }
      stopTensionTimers();
      tensionPlaying = false;
      tensionOnEnded = null;
      pauseKey('tension', { reset: true });
      onStateChange?.();
    },
    fadeOutTension(durationMs = 1000, onDone) {
      tensionPlaying = false;
      tensionOnEnded = null;
      fadeOutPlayerKey('tension', {
        durationMs,
        reset: true,
        onComplete: () => {
          onStateChange?.();
          onDone?.();
        }
      });
      onStateChange?.();
    },
    playSiren() {
      playPaAlertSequence();
    },
    stopSiren() {
      stopPaSpeech();
      fadeOutPlayerKey('siren', { durationMs: 400, reset: true });
    },
    playFanfare() {
      this.pauseBgm({ fadeMs: 1000 });
      this.stopTension({ fadeMs: 1000 });
      fadeOutAndReleaseCustomTrack(1200);
      safePlay('fanfare', { restart: true });
    },
    stopFanfare({ fadeMs = 900 } = {}) {
      fadeOutPlayerKey('fanfare', { durationMs: fadeMs, reset: true });
    },
    playWarningChime() {
      withReadyCtx(ctx => {
        playTone(ctx, { freq: 587.33, startOffset: 0, duration: 0.25, volume, type: 'sine' }, activeOscillators);
        playTone(ctx, { freq: 440, startOffset: 0.22, duration: 0.4, volume, type: 'sine' }, activeOscillators);
      });
    },
    playTestBeep() {
      withReadyCtx(ctx => {
        playTone(ctx, { freq: 880, startOffset: 0, duration: 0.14, volume, type: 'triangle' }, activeOscillators);
        playTone(ctx, { freq: 1174.66, startOffset: 0.16, duration: 0.2, volume, type: 'triangle' }, activeOscillators);
      });
    },
    muteAll({ fadeMs = 600 } = {}) {
      stopAllSynth();
      stopTensionTimers();
      tensionPlaying = false;
      tensionOnEnded = null;
      bgmPlaying = false;
      if (fadeMs > 0) {
        fadeOutAndReleaseCustomTrack(fadeMs);
        for (const key of Object.keys(TRACKS)) {
          fadeOutPlayerKey(key, { durationMs: fadeMs, reset: true });
        }
      } else {
        stopAllFadeOuts();
        stopCustomTrackImmediate();
        for (const key of Object.keys(TRACKS)) {
          stopPlayerFade(key);
          pauseKey(key, { reset: true });
        }
      }
      onStateChange?.();
    },
    dispose() {
      this.muteAll({ fadeMs: 0 });
      stopAllFadeOuts({ disposeSrc: true });
      for (const cached of trackCache.values()) {
        cleanupAudioEl(cached, { disposeSrc: true });
      }
      trackCache.clear();
      for (const audio of players.values()) {
        try {
          audio.removeAttribute('src');
          audio.load();
        } catch { /* ignore */ }
      }
      players.clear();
      if (audioCtx && typeof audioCtx.close === 'function') {
        audioCtx.close().catch(() => {});
      }
      audioCtx = null;
    }
  };
}
