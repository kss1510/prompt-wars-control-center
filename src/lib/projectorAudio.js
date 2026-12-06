const TRACKS = {
  bgm: { src: '/sounds/bgm.mp3', loop: true },
  tension: { src: '/sounds/tension.mp3', loop: false },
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
      audio.preload = 'none';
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
      }
      players.set(key, audio);
      return audio;
    } catch {
      failed.add(key);
      return null;
    }
  };

  const safePlay = (key, { restart = true } = {}) => {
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
    setVolume(next) {
      volume = clampVolume(next);
      for (const audio of players.values()) {
        try { audio.volume = volume; } catch { /* ignore */ }
      }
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
      bgmPlaying = true;
      safePlay('bgm', { restart: false });
      onStateChange?.();
      return typeof window !== 'undefined';
    },
    pauseBgm() {
      stopSynthBgm();
      pauseKey('bgm', { reset: false });
      bgmPlaying = false;
      onStateChange?.();
    },
    playTension() {
      this.pauseBgm();
      safePlay('tension', { restart: true });
    },
    playSiren() {
      playPaAlertSequence();
    },
    stopSiren() {
      stopPaSpeech();
      pauseKey('siren', { reset: true });
    },
    playFanfare() {
      this.pauseBgm();
      safePlay('fanfare', { restart: true });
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
    muteAll() {
      stopAllSynth();
      for (const key of Object.keys(TRACKS)) pauseKey(key, { reset: true });
      bgmPlaying = false;
      onStateChange?.();
    },
    dispose() {
      this.muteAll();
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
