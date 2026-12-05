import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { MAX_TOTAL, ROUNDS } from '../data';
import { WavesShaderBackground } from './ui/WavesShaderBackground';
import { createProjectorAudio } from '../lib/projectorAudio';
import { openProjectorChannel } from '../lib/projectorChannel';
import {
  readProjectorView,
  readProjectorVolume,
  resolveProjectorState,
  ROUND_4_DRAFT_KEY,
  VALID_VIEWS,
  writeProjectorView,
  writeProjectorVolume
} from '../lib/projectorState';
import { useWakeLock } from '../lib/wakeLock';
import { serverNow } from '../lib/clock';
import { Cpu, EyeSlash, SpeakerHigh, Trophy } from '@phosphor-icons/react';

interface ConfettiCanvasProps {
  active: boolean;
}

function ConfettiCanvas({ active }: ConfettiCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const colors = ['#51f0a8', '#3ddc97', '#65d5ce', '#ffcc7d', '#f54a88', '#fde047'];
    const pieces = Array.from({ length: 140 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.6,
      w: 7 + Math.random() * 7,
      h: 5 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 3.2,
      vy: 2.2 + Math.random() * 3.8,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.16,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy = Math.min(p.vy + 0.03, 6.5);
        p.vx += Math.sin(p.y * 0.02) * 0.04;
        p.rot += p.vrot;
        if (p.y > canvas.height + 24) {
          p.y = -18;
          p.x = Math.random() * canvas.width;
          p.vy = 2.2 + Math.random() * 3.5;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      raf = window.requestAnimationFrame(draw);
    };

    raf = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [active]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="projector-confetti" aria-hidden="true" />;
}

export interface StageProps {
  ctx: any;
  previewMode?: boolean;
  previewViewOverride?: string | null;
  previewRedAlert?: string | null;
  previewCue?: string | null;
}

export function Stage({
  ctx,
  previewMode = false,
  previewViewOverride = null,
  previewRedAlert = null,
  previewCue = null
}: StageProps) {
  const { d, board } = ctx;
  const [audioUnlocked, setAudioUnlocked] = useState(previewMode);
  const [viewOverride, setViewOverride] = useState(() => readProjectorView('auto'));
  const [bgmPlaying, setBgmPlaying] = useState(false);
  const [volume, setVolume] = useState(() => readProjectorVolume(0.8));
  const [redAlert, setRedAlert] = useState<{ text: string; at: number } | null>(null);
  const [confetti, setConfetti] = useState(false);
  const [now, setNow] = useState(() => serverNow());
  const [scale, setScale] = useState(() => (previewMode ? 0.333 : 0.65));

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<ReturnType<typeof createProjectorAudio> | null>(null);
  const channelRef = useRef<ReturnType<typeof openProjectorChannel> | null>(null);
  const alertTimerRef = useRef<number | undefined>(undefined);
  const confettiTimerRef = useRef<number | undefined>(undefined);
  const warnedKeysRef = useRef<Set<string>>(new Set());
  const seenReleaseRef = useRef<string | null | undefined>(undefined);

  useWakeLock(!previewMode);

  if (!previewMode && !audioRef.current) {
    audioRef.current = createProjectorAudio();
    audioRef.current.setVolume(volume);
  }

  // Scale the fixed 1920x1080 stage canvas cleanly to fit its container.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setScale(Math.min(rect.width / 1920, rect.height / 1080));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const r4Brief = ctx.briefFor(4);
  const teamsTotal = d.teams.length;

  const getTwistText = useCallback((customText?: string | null) => {
    if (customText && String(customText).trim()) return String(customText).trim();
    if (r4Brief?.update_text && String(r4Brief.update_text).trim()) return r4Brief.update_text.trim();
    try {
      const draft = globalThis.localStorage?.getItem(ROUND_4_DRAFT_KEY);
      if (draft && draft.trim()) return draft.trim();
    } catch { /* ignore */ }
    return 'Check your team portal immediately — a new constraint has been released for Round 4!';
  }, [r4Brief?.update_text]);

  const triggerRedAlert = useCallback((customText?: string | null) => {
    window.clearTimeout(alertTimerRef.current);
    setRedAlert({ text: getTwistText(customText), at: Date.now() });
    if (!previewMode) {
      audioRef.current?.unlock();
      audioRef.current?.playSiren();
    }
    alertTimerRef.current = window.setTimeout(() => setRedAlert(null), 20000);
  }, [getTwistText, previewMode]);

  const clearRedAlert = useCallback(() => {
    window.clearTimeout(alertTimerRef.current);
    setRedAlert(null);
    if (!previewMode) audioRef.current?.stopSiren?.();
  }, [previewMode]);

  const triggerFanfare = useCallback(() => {
    if (previewMode) return;
    window.clearTimeout(confettiTimerRef.current);
    setConfetti(true);
    audioRef.current?.unlock();
    audioRef.current?.playFanfare();
    confettiTimerRef.current = window.setTimeout(() => setConfetti(false), 12000);
  }, [previewMode]);

  const stopAllAudio = useCallback(() => {
    window.clearTimeout(alertTimerRef.current);
    window.clearTimeout(confettiTimerRef.current);
    if (!previewMode) audioRef.current?.muteAll();
    setRedAlert(null);
    setConfetti(false);
  }, [previewMode]);

  const toggleFullscreen = useCallback(() => {
    if (previewMode || typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, [previewMode]);

  const enableAudioOnly = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (previewMode) return;
    audioRef.current?.unlock();
    setAudioUnlocked(true);
  }, [previewMode]);

  const enableAudioAndFullscreen = useCallback(() => {
    if (previewMode) return;
    audioRef.current?.unlock();
    setAudioUnlocked(true);
    if (typeof document !== 'undefined' && !document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, [previewMode]);

  // Tick timer smoothly.
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), previewMode ? 1000 : 250);
    return () => window.clearInterval(id);
  }, [previewMode]);

  // Sync audio state listener and dispose on unmount (disabled in previewMode).
  useEffect(() => {
    if (previewMode) return;
    const audio = audioRef.current;
    if (!audio) return;
    audio.setListener(() => {
      setBgmPlaying(audio.isBgmPlaying());
      setVolume(audio.getVolume());
    });
    return () => {
      window.clearTimeout(alertTimerRef.current);
      window.clearTimeout(confettiTimerRef.current);
      audio.dispose();
      audioRef.current = null;
    };
  }, [previewMode]);

  // Watch Round 4 update_released_at for automatic Red Alert.
  useEffect(() => {
    const releasedAt = r4Brief?.update_released_at || null;
    if (seenReleaseRef.current === undefined) {
      seenReleaseRef.current = releasedAt;
      if (!previewMode && releasedAt) {
        const ageMs = serverNow() - new Date(releasedAt).getTime();
        if (ageMs >= 0 && ageMs < 15000) triggerRedAlert(r4Brief?.update_text);
      }
      return;
    }
    if (releasedAt && releasedAt !== seenReleaseRef.current) {
      seenReleaseRef.current = releasedAt;
      triggerRedAlert(r4Brief?.update_text);
    } else if (!releasedAt) {
      seenReleaseRef.current = null;
    }
  }, [previewMode, r4Brief?.update_released_at, r4Brief?.update_text, triggerRedAlert]);

  const effectiveViewOverride = previewMode && previewViewOverride ? previewViewOverride : viewOverride;
  const activeAlert = previewMode ? (previewRedAlert ? { text: getTwistText(previewRedAlert) } : redAlert) : redAlert;

  const state = useMemo(
    () => resolveProjectorState({ rounds: d.rounds, submissions: d.submissions, settings: d.settings, viewOverride: effectiveViewOverride, now }),
    [d.rounds, d.submissions, d.settings, effectiveViewOverride, now]
  );

  // Two-minute warning chime when countdown hits 02:00 (disabled in previewMode).
  useEffect(() => {
    if (previewMode) return;
    const open = state.openRound;
    if (!open?.closes_at) return;
    const ms = new Date(open.closes_at).getTime() - now;
    if (ms > 0 && ms <= 120000) {
      const key = `${open.id}:${open.closes_at}`;
      if (!warnedKeysRef.current.has(key)) {
        warnedKeysRef.current.add(key);
        audioRef.current?.playWarningChime();
      }
    }
  }, [state.openRound, now, previewMode]);

  const broadcastState = useCallback(() => {
    if (previewMode) return;
    channelRef.current?.postMessage({
      type: 'PROJECTOR_STATE',
      state: {
        connected: true,
        audioUnlocked,
        bgmPlaying,
        volume,
        viewOverride,
        activeView: state.activeView,
        autoView: state.autoView,
        hideStandings: state.hideStandings,
        redAlert: Boolean(redAlert),
        confetti
      }
    });
  }, [previewMode, audioUnlocked, bgmPlaying, volume, viewOverride, state.activeView, state.autoView, state.hideStandings, redAlert, confetti]);

  const broadcastStateRef = useRef(broadcastState);
  const triggerRedAlertRef = useRef(triggerRedAlert);
  const clearRedAlertRef = useRef(clearRedAlert);
  const triggerFanfareRef = useRef(triggerFanfare);
  const stopAllAudioRef = useRef(stopAllAudio);
  const reloadRef = useRef(ctx.reload);
  broadcastStateRef.current = broadcastState;
  triggerRedAlertRef.current = triggerRedAlert;
  clearRedAlertRef.current = clearRedAlert;
  triggerFanfareRef.current = triggerFanfare;
  stopAllAudioRef.current = stopAllAudio;
  reloadRef.current = ctx.reload;

  // BroadcastChannel remote listener (opened once per mount; disabled in previewMode).
  useEffect(() => {
    if (previewMode) return;
    const channel = openProjectorChannel();
    channelRef.current = channel;
    if (!channel) return;

    const onMessage = (event: MessageEvent) => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'PING':
          broadcastStateRef.current();
          break;
        case 'TOGGLE_BGM':
          audioRef.current?.unlock();
          audioRef.current?.toggleBgm();
          break;
        case 'SET_BGM':
          audioRef.current?.unlock();
          if (msg.playing) audioRef.current?.playBgm();
          else audioRef.current?.pauseBgm();
          break;
        case 'PLAY_TENSION':
          audioRef.current?.unlock();
          audioRef.current?.playTension();
          break;
        case 'TRIGGER_RED_ALERT':
          triggerRedAlertRef.current(msg.text);
          break;
        case 'CLEAR_RED_ALERT':
          clearRedAlertRef.current();
          break;
        case 'PLAY_FANFARE':
          triggerFanfareRef.current();
          break;
        case 'TEST_AUDIO':
          audioRef.current?.unlock();
          audioRef.current?.playTestBeep();
          break;
        case 'MUTE_ALL':
          stopAllAudioRef.current();
          break;
        case 'SET_VOLUME':
          writeProjectorVolume(msg.volume);
          audioRef.current?.setVolume(msg.volume);
          break;
        case 'SET_VIEW':
          if (VALID_VIEWS.includes(msg.view)) {
            writeProjectorView(msg.view);
            setViewOverride(msg.view);
          }
          break;
        case 'RELOAD_DATA':
          reloadRef.current?.({ clearError: false });
          break;
        default:
          break;
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'pw-projector-view' && VALID_VIEWS.includes(e.newValue || '')) {
        setViewOverride(e.newValue as string);
      } else if (e.key === 'pw-projector-vol' && e.newValue !== null) {
        const nextVol = Number(e.newValue);
        if (Number.isFinite(nextVol)) audioRef.current?.setVolume(nextVol);
      }
    };

    channel.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    const onBeforeUnload = () => {
      try { channel.postMessage({ type: 'PROJECTOR_CLOSED' }); } catch { /* ignore */ }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    broadcastStateRef.current();

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('storage', onStorage);
      channel.removeEventListener('message', onMessage);
      channel.close();
      channelRef.current = null;
    };
  }, [previewMode]);

  // Keep /projector-control updated whenever state changes.
  useEffect(() => {
    if (!previewMode) broadcastState();
  }, [previewMode, broadcastState]);

  // Single-screen keyboard shortcuts (disabled in previewMode).
  useEffect(() => {
    if (previewMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const key = e.key.toLowerCase();
      if (key === 'm') { e.preventDefault(); audioRef.current?.toggleBgm(); }
      else if (key === 't') { e.preventDefault(); audioRef.current?.playTension(); }
      else if (key === 'r') { e.preventDefault(); triggerRedAlert(); }
      else if (key === 'w') { e.preventDefault(); triggerFanfare(); }
      else if (key === 'x') { e.preventDefault(); stopAllAudio(); }
      else if (key === 'f') { e.preventDefault(); toggleFullscreen(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewMode, stopAllAudio, toggleFullscreen, triggerFanfare, triggerRedAlert]);

  const timerRound = state.timerRound;
  const timerOpen = state.timerStatus === 'open';
  const timerClosed = state.timerStatus === 'closed';
  const msRemaining = state.timerMsRemaining;
  const minutes = Math.floor(msRemaining / 60000);
  const seconds = Math.floor((msRemaining % 60000) / 1000);
  const isTwoMinWarning = timerOpen && msRemaining > 0 && msRemaining <= 120000;
  const isFinalMinute = timerOpen && msRemaining > 0 && msRemaining <= 60000;
  const pctSubmitted = teamsTotal > 0 ? Math.min(100, (state.timerSubmittedCount / teamsTotal) * 100) : 0;
  const showWinnerBadge = (!previewMode && confetti) || (previewMode && previewCue === 'fanfare');

  return (
    <div
      ref={viewportRef}
      className={`stage-viewport ${previewMode ? 'is-preview' : 'is-fullscreen'}`}
    >
      {previewMode ? (
        <div className="stage-waves-mini" aria-hidden="true" />
      ) : (
        <WavesShaderBackground className="stage-waves-fixed" />
      )}
      <div className={previewMode ? 'stage-scrim-mini' : 'stage-scrim'} aria-hidden="true" />

      {!previewMode && <ConfettiCanvas active={confetti} />}

      {!previewMode && !audioUnlocked && (
        <div
          role="button"
          tabIndex={0}
          className="projector-unlock-overlay"
          onClick={enableAudioAndFullscreen}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enableAudioAndFullscreen(); } }}
          data-testid="projector-unlock"
        >
          <div className="projector-unlock-card">
            <SpeakerHigh size={44} weight="duotone" />
            <h1>Click to Enable Audio &amp; Fullscreen</h1>
            <p>Unlocks browser sound playback and enters wall-display mode.</p>
            <button type="button" className="button small" onClick={enableAudioOnly}>
              Enable audio without fullscreen
            </button>
          </div>
        </div>
      )}

      <div
        className={`stage-canvas ${activeAlert ? 'has-red-alert' : ''}`}
        style={{ transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        <AnimatePresence>
          {activeAlert && (
            <motion.div
              className="stage-cin-overlay"
              role="alert"
              data-testid="projector-red-alert"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            >
              <motion.div
                className="stage-cin-vignette"
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0.68, 1, 0.68] }}
                transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }}
              />

              <motion.div
                className="stage-cin-bar stage-cin-bar-top"
                aria-hidden="true"
                initial={{ y: -72 }}
                animate={{ y: 0 }}
                exit={{ y: -72 }}
                transition={{ duration: 0.4, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
              >
                <motion.div
                  className="stage-cin-ticker-track"
                  animate={{ x: ['0%', '-50%'] }}
                  transition={{ duration: 22, repeat: Infinity, ease: 'linear' }}
                >
                  <span>
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                  </span>
                  <span>
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                  </span>
                </motion.div>
              </motion.div>

              <div className="stage-cin-center">
                <div className="stage-cin-shapes" aria-hidden="true">
                  <svg className="stage-cin-glyph" viewBox="0 0 56 56" width="56" height="56">
                    <motion.path
                      d="M 28 8 A 20 20 0 1 1 27.99 8 Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1 }}
                      transition={{ duration: 0.55, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </svg>
                  <svg className="stage-cin-glyph" viewBox="0 0 56 56" width="56" height="56">
                    <motion.path
                      d="M 28 8 L 49 46 L 7 46 Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1 }}
                      transition={{ duration: 0.55, delay: 0.45, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </svg>
                  <svg className="stage-cin-glyph" viewBox="0 0 56 56" width="56" height="56">
                    <motion.path
                      d="M 9 9 H 47 V 47 H 9 Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1 }}
                      transition={{ duration: 0.55, delay: 0.6, ease: [0.22, 1, 0.36, 1] }}
                    />
                  </svg>
                </div>

                <motion.div
                  className="stage-cin-laser"
                  aria-hidden="true"
                  initial={{ scaleX: 0, opacity: 0 }}
                  animate={{ scaleX: 1, opacity: 1 }}
                  transition={{ duration: 0.55, delay: 0.35, ease: [0.22, 1, 0.36, 1] }}
                />

                <div className="stage-cin-mask">
                  <motion.p
                    className="stage-cin-eyebrow"
                    initial={{ y: '100%', opacity: 0 }}
                    animate={{ y: '0%', opacity: 1 }}
                    transition={{ duration: 0.45, delay: 0.5, ease: [0.22, 1, 0.36, 1] }}
                  >
                    ATTENTION PLAYERS
                  </motion.p>
                </div>

                <div className="stage-cin-mask">
                  <motion.h2
                    className="stage-cin-headline"
                    initial={{ y: '100%', opacity: 0 }}
                    animate={{ y: '0%', opacity: 1 }}
                    transition={{ duration: 0.5, delay: 0.62, ease: [0.22, 1, 0.36, 1] }}
                  >
                    RED ALERT
                  </motion.h2>
                </div>

                <div className="stage-cin-mask">
                  <motion.p
                    className="stage-cin-subtitle"
                    initial={{ y: '100%', opacity: 0 }}
                    animate={{ y: '0%', opacity: 1 }}
                    transition={{ duration: 0.45, delay: 0.76, ease: [0.22, 1, 0.36, 1] }}
                  >
                    Follow host instructions immediately
                  </motion.p>
                </div>

                {activeAlert.text &&
                  activeAlert.text !== 'Check your team portal immediately — a new constraint has been released for Round 4!' && (
                    <motion.p
                      className="stage-body stage-cin-twist"
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.88, ease: [0.22, 1, 0.36, 1] }}
                    >
                      {activeAlert.text}
                    </motion.p>
                  )}

                <motion.div
                  className="stage-cin-waveform"
                  aria-hidden="true"
                  initial={{ opacity: 0, scaleY: 0.4 }}
                  animate={{ opacity: 1, scaleY: 1 }}
                  transition={{ duration: 0.45, delay: 0.84, ease: [0.22, 1, 0.36, 1] }}
                >
                  {[0.38, 0.72, 0.96, 0.54, 0.88, 1.0, 0.68, 0.92, 0.48, 0.82, 0.62, 0.34].map((peak, i) => (
                    <motion.span
                      key={i}
                      className="stage-cin-wave-bar"
                      animate={{ scaleY: [0.24, peak] }}
                      transition={{
                        type: 'spring',
                        stiffness: 160,
                        damping: 14,
                        repeat: Infinity,
                        repeatType: 'mirror',
                        delay: i * 0.08
                      }}
                    />
                  ))}
                </motion.div>
              </div>

              <motion.div
                className="stage-cin-bar stage-cin-bar-bottom"
                aria-hidden="true"
                initial={{ y: 72 }}
                animate={{ y: 0 }}
                exit={{ y: 72 }}
                transition={{ duration: 0.4, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
              >
                <motion.div
                  className="stage-cin-ticker-track"
                  animate={{ x: ['-50%', '0%'] }}
                  transition={{ duration: 22, repeat: Infinity, ease: 'linear' }}
                >
                  <span>
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                  </span>
                  <span>
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                    ATTENTION PLAYERS &nbsp;·&nbsp; RED ALERT PROTOCOL &nbsp;·&nbsp; AWAIT HOST INSTRUCTIONS &nbsp;·&nbsp;&nbsp;
                  </span>
                </motion.div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <header className="stage-top">
          <div className="stage-brand">
            <span className="stage-logo">PW</span>
            <div>
              <strong className="stage-brand-title">
                {d.settings.event_name || 'Prompt Wars: AI Survival Arena'}
              </strong>
              <span className="stage-label stage-brand-sub">
                {d.settings.venue || 'ACM GITAM AI/ML Domain'}
              </span>
            </div>
          </div>
          {showWinnerBadge && (
            <div className="stage-winner-badge stage-label">
              <Trophy size={26} weight="duotone" />
              <span>Winner reveal</span>
            </div>
          )}
        </header>

        <main className="stage-main">
          {state.activeView === 'timer' && (
            <section className="stage-timer-view" data-testid="projector-timer">
              <p className="stage-label stage-eyebrow">
                {timerRound ? `Round ${timerRound.id} · ${timerRound.name}` : 'Event timer'}
              </p>
              <div
                className={`stage-timer ${isFinalMinute ? 'critical' : isTwoMinWarning ? 'warning' : ''} ${!timerOpen ? 'idle' : ''}`}
                aria-label="Round countdown"
              >
                {timerClosed ? '00:00' : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`}
              </div>
              {!timerOpen && (
                <p className="stage-body stage-substatus">
                  {timerClosed
                    ? 'Round closed'
                    : timerRound?.duration_minutes
                      ? `Ready · ${timerRound.duration_minutes} min — waiting to open`
                      : 'Waiting for round to open'}
                </p>
              )}
              <div className="stage-progress-card">
                <div className="stage-progress-head">
                  <span className="stage-label">Submissions</span>
                  <strong className="stage-body stage-tabular">
                    {state.timerSubmittedCount} / {teamsTotal} teams submitted
                  </strong>
                </div>
                <div className="stage-progress-track">
                  <span style={{ width: `${pctSubmitted}%` }} />
                </div>
              </div>
              {timerRound?.id === 4 && r4Brief?.update_released_at && r4Brief?.update_text && (
                <div className="stage-body stage-twist-strip">
                  <b>Breaking update:</b> {r4Brief.update_text}
                </div>
              )}
            </section>
          )}

          {state.activeView === 'closed' && (
            <section className="stage-status-view" data-testid="projector-closed">
              <div className="stage-label stage-status-pill">
                <Cpu size={28} weight="duotone" />
                <span>Round {state.closedRound?.id || ''}</span>
              </div>
              <h1 className="stage-title stage-balance">Round closed — AI judge scoring</h1>
              <p className="stage-body stage-status-desc">
                {state.closedSubsTotal > 0
                  ? `${state.closedSubsScored} of ${state.closedSubsTotal} submissions scored`
                  : 'Evaluating submissions across the official rubric'}
              </p>
            </section>
          )}

          {state.activeView === 'suspense' && (
            <section className="stage-status-view suspense" data-testid="projector-suspense">
              <div className="stage-label stage-status-pill suspense">
                <EyeSlash size={28} weight="duotone" />
                <span>Standings locked</span>
              </div>
              <h1 className="stage-title stage-balance">Standings hidden — final reveal soon</h1>
              <p className="stage-body stage-status-desc">
                Final results and tie-breaks will be revealed on stage.
              </p>
            </section>
          )}

          {state.activeView === 'leaderboard' && (
            <section className="stage-board-view" data-testid="projector-leaderboard">
              <div className="stage-board-head">
                <h1 className="stage-heading stage-balance">Leaderboard</h1>
                <div className="stage-label stage-max-pill stage-tabular">
                  <Trophy size={24} weight="duotone" />
                  <span>Max {MAX_TOTAL} pts</span>
                </div>
              </div>
              <div className="stage-board-list">
                {board.map((team: any) => (
                  <div
                    key={team.id}
                    className={`stage-board-row ${team.rank === 1 && team.score > 0 ? 'leader' : ''}`}
                  >
                    <div className="stage-rank stage-tabular">
                      {String(team.rank)}
                    </div>
                    <div className="stage-team-col">
                      <strong className="stage-row-name" title={team.name}>
                        {team.name}
                      </strong>
                      <div className="stage-round-chips stage-tabular">
                        {ROUNDS.map((r) => (
                          <span key={r.id}>
                            R{r.id}: {team.rounds[r.id]}
                          </span>
                        ))}
                        {team.tied && <span className="tied">Tied</span>}
                      </div>
                    </div>
                    <div className="stage-bar-col">
                      <div className="stage-mini-bar">
                        <span style={{ width: `${Math.min(100, (team.score / MAX_TOTAL) * 100)}%` }} />
                      </div>
                    </div>
                    <div className="stage-score-col stage-tabular">
                      <b className="stage-score">{team.score}</b>
                      <small className="stage-body">/ {MAX_TOTAL}</small>
                    </div>
                  </div>
                ))}
                {!board.length && (
                  <div className="stage-body stage-empty">No teams registered yet.</div>
                )}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

export default Stage;

