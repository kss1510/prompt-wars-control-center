import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { MAX_TOTAL, ROUNDS } from '../data';
import { createProjectorAudio } from '../lib/projectorAudio';
import {
  openProjectorChannel,
  ProjectorSyncState,
  readProjectorSyncState,
  subscribeProjectorSyncStorage,
  writeProjectorSyncState
} from '../lib/projectorChannel';
import { computeTimerClock, resolveProjectorState, ROUND_4_DRAFT_KEY, VALID_VIEWS } from '../lib/projectorState';
import { isRoundAccepting } from '../lib/rules';
import { useWakeLock } from '../lib/wakeLock';
import { serverNow } from '../lib/clock';
import { Cpu, SpeakerHigh, Trophy } from '@phosphor-icons/react';

function AnimatedScore({ value, className }: { value: number; className?: string }) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);

  useEffect(() => {
    const startVal = currentRef.current;
    if (startVal === target) return undefined;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      currentRef.current = target;
      setDisplay(target);
      return undefined;
    }

    let raf = 0;
    const startTime = performance.now();
    const duration = 520;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(startVal + (target - startVal) * eased);
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        raf = window.requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setDisplay(target);
      }
    };

    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [target]);

  return <b className={className}>{display}</b>;
}

interface ConfettiCanvasProps {
  active: boolean;
}

function ConfettiCanvas({ active }: ConfettiCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const motionQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
    if (motionQuery?.matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let reduced = false;
    let visible = typeof document === 'undefined' || document.visibilityState === 'visible';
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
      raf = 0;
      if (!visible || reduced) return;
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

    const onVisibility = () => {
      visible = document.visibilityState === 'visible';
      if (visible && !reduced && raf === 0) raf = window.requestAnimationFrame(draw);
      else if ((!visible || reduced) && raf !== 0) { window.cancelAnimationFrame(raf); raf = 0; }
    };
    const onMotionChange = (e: MediaQueryListEvent) => {
      reduced = e.matches;
      if (reduced) {
        if (raf !== 0) { window.cancelAnimationFrame(raf); raf = 0; }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      } else if (visible && raf === 0) {
        raf = window.requestAnimationFrame(draw);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    motionQuery?.addEventListener?.('change', onMotionChange);
    if (visible) raf = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery?.removeEventListener?.('change', onMotionChange);
      window.removeEventListener('resize', resize);
    };
  }, [active]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="projector-confetti" aria-hidden="true" />;
}

function WinnerConfettiCanvas({ active, triggerKey }: { active: boolean; triggerKey: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof confetti?.create !== 'function') return;
    let instance: ReturnType<typeof confetti.create> | null = null;
    try {
      instance = confetti.create(canvas, { resize: true, useWorker: false });
    } catch {
      return;
    }

    const palette = ['#F59E0B', '#FFFFFF', '#FCD34D'];
    const fireSideCannons = (count: number, velocity: number, spread: number, scalar = 1) => {
      if (!instance) return;
      try {
        instance({
          particleCount: count,
          angle: 58,
          spread,
          startVelocity: velocity,
          scalar,
          origin: { x: 0.08, y: 0.88 },
          colors: palette,
          disableForReducedMotion: true
        });
        instance({
          particleCount: count,
          angle: 122,
          spread,
          startVelocity: velocity,
          scalar,
          origin: { x: 0.92, y: 0.88 },
          colors: palette,
          disableForReducedMotion: true
        });
      } catch {
        // Ignore headless canvas limitations gracefully.
      }
    };

    fireSideCannons(72, 58, 62, 1.05);
    const secondTimer = window.setTimeout(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fireSideCannons(46, 46, 70, 0.92);
      }
    }, 1200);

    return () => {
      window.clearTimeout(secondTimer);
      try { instance?.reset?.(); } catch { /* ignore */ }
    };
  }, [active, triggerKey]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="stage-winner-confetti-canvas" aria-hidden="true" />;
}

export interface MissionPassedPayload {
  mode?: string;
  teamName: string;
  score: number;
  hasScore?: boolean;
}

export interface WinnerRevealPayload {
  teamName: string;
  score: number;
  hasScore?: boolean;
  tied?: boolean;
  members?: string[];
  at?: number;
}

export interface StageProps {
  ctx: any;
  previewMode?: boolean;
  previewViewOverride?: string | null;
  previewRedAlert?: string | null;
  previewCue?: string | null;
  previewMissionPassed?: MissionPassedPayload | null;
  previewWinnerReveal?: WinnerRevealPayload | null;
}

export function Stage({
  ctx,
  previewMode = false,
  previewViewOverride = null,
  previewRedAlert = null,
  previewCue = null,
  previewMissionPassed = null,
  previewWinnerReveal = null
}: StageProps) {
  const { d, board } = ctx;
  const initialSyncRef = useRef<ProjectorSyncState | null>(null);
  if (!initialSyncRef.current) {
    initialSyncRef.current = !previewMode ? readProjectorSyncState(globalThis.localStorage, serverNow()) : null;
  }
  const initialSync = initialSyncRef.current;

  const [audioUnlocked, setAudioUnlocked] = useState(previewMode);
  const [isFullscreen, setIsFullscreen] = useState(() =>
    !previewMode && typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [viewOverride, setViewOverride] = useState(() => (!previewMode && initialSync?.viewOverride) || 'auto');
  const [bgmPlaying, setBgmPlaying] = useState(false);
  const [muted, setMuted] = useState(() => (!previewMode ? Boolean(initialSync?.muted) : false));
  const [volume, setVolume] = useState(() => (!previewMode && typeof initialSync?.volume === 'number' ? initialSync.volume : 0.8));
  const [redAlert, setRedAlert] = useState<{ text: string; at: number } | null>(() =>
    !previewMode && initialSync?.redAlert ? { text: initialSync.redAlert.text, at: initialSync.redAlert.at } : null
  );
  const [missionPassed, setMissionPassed] = useState<MissionPassedPayload | null>(() =>
    !previewMode ? (initialSync?.missionPassed as MissionPassedPayload | null) || null : null
  );
  const [winnerReveal, setWinnerReveal] = useState<WinnerRevealPayload | null>(() =>
    !previewMode ? (initialSync?.winnerReveal as WinnerRevealPayload | null) || null : null
  );
  const [timerSync, setTimerSync] = useState<ProjectorSyncState['timerSync']>(() =>
    !previewMode ? initialSync?.timerSync || null : null
  );
  const [confettiActive, setConfettiActive] = useState(false);
  const [now, setNow] = useState(() => serverNow());
  const [scale, setScale] = useState(() => (previewMode ? 0.333 : 0.65));

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<ReturnType<typeof createProjectorAudio> | null>(null);
  const missionAudioRef = useRef<HTMLAudioElement | null>(null);
  const redAlertAudioRef = useRef<HTMLAudioElement | null>(null);
  const testSfxAudioRef = useRef<HTMLAudioElement | null>(null);
  const redAlertMissingRef = useRef(false);
  const channelRef = useRef<ReturnType<typeof openProjectorChannel> | null>(null);
  const alertTimerRef = useRef<number | undefined>(undefined);
  const warnedKeysRef = useRef<Set<string>>(new Set());
  const seenReleaseRef = useRef<string | null | undefined>(undefined);
  const syncUpdatedAtRef = useRef<number>(!previewMode ? initialSync?.updatedAt || 0 : 0);

  useWakeLock(!previewMode);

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

  const releaseAudioEl = (ref: React.MutableRefObject<HTMLAudioElement | null>) => {
    const el = ref.current;
    if (!el) return;
    ref.current = null;
    try {
      el.pause();
      el.currentTime = 0;
      el.removeAttribute('src');
      el.load?.();
    } catch { /* ignore */ }
  };

  const stopMissionAudio = useCallback(() => releaseAudioEl(missionAudioRef), []);

  const stopRedAlertAudio = useCallback(() => releaseAudioEl(redAlertAudioRef), []);

  const triggerRedAlert = useCallback((customText?: string | null) => {
    const alertText = getTwistText(customText);
    const nowTs = serverNow();
    window.clearTimeout(alertTimerRef.current);
    setRedAlert({ text: alertText, at: nowTs });
    if (!previewMode) {
      const next = writeProjectorSyncState({
        redAlert: { text: alertText, at: nowTs, expiresAt: nowTs + 20000 }
      }, globalThis.localStorage, nowTs);
      syncUpdatedAtRef.current = next.updatedAt;
      audioRef.current?.unlock();
      audioRef.current?.playSiren();
    }
    alertTimerRef.current = window.setTimeout(() => {
      setRedAlert(null);
      if (!previewMode) {
        const cleared = writeProjectorSyncState({ redAlert: null }, globalThis.localStorage, serverNow());
        syncUpdatedAtRef.current = cleared.updatedAt;
      }
    }, 20000);
  }, [getTwistText, previewMode]);

  const clearRedAlert = useCallback(() => {
    window.clearTimeout(alertTimerRef.current);
    setRedAlert(null);
    if (!previewMode) {
      audioRef.current?.stopSiren?.();
      stopRedAlertAudio();
      const cleared = writeProjectorSyncState({ redAlert: null }, globalThis.localStorage, serverNow());
      syncUpdatedAtRef.current = cleared.updatedAt;
    }
  }, [previewMode, stopRedAlertAudio]);

  const buildBoardWinnerPayload = useCallback((override?: Partial<WinnerRevealPayload> | null): WinnerRevealPayload => {
    const leader = board?.[0];
    const teamName = override?.teamName || leader?.name || 'PROMPT WARS CHAMPION';
    const score = typeof override?.score === 'number' ? override.score : Number(leader?.score || 0);
    const hasScore = override?.hasScore ?? score > 0;
    const tied = override?.tied ?? Boolean(leader?.tied);
    const members = Array.isArray(override?.members)
      ? override.members
      : Array.isArray(leader?.member_names)
        ? leader.member_names
        : [];
    return {
      teamName,
      score,
      hasScore,
      tied,
      members,
      at: override?.at || serverNow()
    };
  }, [board]);

  const triggerFanfare = useCallback((winnerPayload?: Partial<WinnerRevealPayload> | null) => {
    if (previewMode) return;
    const nowTs = serverNow();
    const payload = buildBoardWinnerPayload(winnerPayload);
    setWinnerReveal(payload);
    const next = writeProjectorSyncState({ winnerReveal: payload }, globalThis.localStorage, nowTs);
    syncUpdatedAtRef.current = next.updatedAt;
    audioRef.current?.unlock();
    audioRef.current?.playFanfare();
  }, [buildBoardWinnerPayload, previewMode]);

  const stopAllAudio = useCallback(() => {
    window.clearTimeout(alertTimerRef.current);
    if (!previewMode) {
      audioRef.current?.muteAll();
      stopMissionAudio();
      stopRedAlertAudio();
      releaseAudioEl(testSfxAudioRef);
      const cleared = writeProjectorSyncState({ redAlert: null }, globalThis.localStorage, serverNow());
      syncUpdatedAtRef.current = cleared.updatedAt;
    }
    setRedAlert(null);
    setConfettiActive(false);
  }, [previewMode, stopMissionAudio, stopRedAlertAudio]);

  const toggleFullscreen = useCallback(() => {
    if (previewMode || typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => { });
    } else {
      document.documentElement.requestFullscreen?.().catch(() => { });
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

  useEffect(() => {
    if (previewMode || typeof document === 'undefined') return undefined;
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [previewMode]);

  // Unlock background audio silently on first pointerdown/keydown on /projector.
  useEffect(() => {
    if (previewMode || typeof window === 'undefined' || audioUnlocked) return undefined;
    const unlockOnce = () => {
      audioRef.current?.unlock();
      setAudioUnlocked(true);
    };
    window.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
    window.addEventListener('keydown', unlockOnce, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, [audioUnlocked, previewMode]);

  // Tick timer smoothly at the displayed-second boundary (max 1Hz while open & visible, 0Hz when idle/hidden).
  const hasOpenRound = (d.rounds || []).some((r: any) => r.status === 'open');
  useEffect(() => {
    if (!hasOpenRound) {
      setNow(serverNow());
      return undefined;
    }
    let lastBucket = Math.floor(serverNow() / 1000);
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const cur = serverNow();
      const bucket = Math.floor(cur / 1000);
      if (bucket !== lastBucket) {
        lastBucket = bucket;
        setNow(cur);
      }
    };
    const id = window.setInterval(tick, previewMode ? 1000 : 250);
    const onVis = () => { if (document.visibilityState === 'visible') setNow(serverNow()); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [previewMode, hasOpenRound]);

  // Manage audio lifecycle safely in an effect (StrictMode-compatible) and dispose on unmount.
  useEffect(() => {
    if (previewMode) return;
    if (!audioRef.current) {
      audioRef.current = createProjectorAudio();
      audioRef.current.setVolume(muted ? 0 : volume);
    }
    const audio = audioRef.current;
    audio.setListener(() => {
      setBgmPlaying(audio.isBgmPlaying());
    });
    return () => {
      window.clearTimeout(alertTimerRef.current);
      stopMissionAudio();
      stopRedAlertAudio();
      releaseAudioEl(testSfxAudioRef);
      audio.setListener(null);
      audio.dispose();
      audioRef.current = null;
    };
  }, [previewMode, stopMissionAudio, stopRedAlertAudio]);

  const effectiveOutputVolume = muted ? 0 : Math.max(0, Math.min(1, volume));
  const isMissionActive = Boolean(missionPassed);
  const redAlertKey = redAlert ? (redAlert.at || 1) : 0;

  // Play /sounds/gta-san-andreas-mission-complete-sound-hq.mp3 when entering finale mode and stop on exit/unmount.
  useEffect(() => {
    if (previewMode) return undefined;
    if (!isMissionActive) {
      stopMissionAudio();
      return undefined;
    }
    stopMissionAudio();
    if (typeof Audio === 'function') {
      try {
        const finaleAudio = new Audio('/sounds/gta-san-andreas-mission-complete-sound-hq.mp3');
        finaleAudio.currentTime = 0;
        finaleAudio.volume = effectiveOutputVolumeRef.current;
        missionAudioRef.current = finaleAudio;
        finaleAudio.play()?.catch?.(() => { });
      } catch {
        // Ignore missing audio file or autoplay errors cleanly.
      }
    }
    return () => {
      stopMissionAudio();
    };
  }, [isMissionActive, previewMode, stopMissionAudio]);

  // Play optional /sounds/red-alert.mp3 when entering Red Alert and stop/reset on clear/unmount.
  useEffect(() => {
    if (previewMode) return undefined;
    if (!redAlertKey) {
      stopRedAlertAudio();
      return undefined;
    }
    stopRedAlertAudio();
    if (!redAlertMissingRef.current && typeof Audio === 'function') {
      try {
        const alertAudio = new Audio('/sounds/red-alert.mp3');
        alertAudio.addEventListener('error', () => { redAlertMissingRef.current = true; }, { once: true });
        alertAudio.currentTime = 0;
        alertAudio.volume = effectiveOutputVolumeRef.current;
        redAlertAudioRef.current = alertAudio;
        alertAudio.play()?.catch?.(() => { redAlertMissingRef.current = true; });
      } catch {
        redAlertMissingRef.current = true;
      }
    }
    return () => {
      stopRedAlertAudio();
    };
  }, [previewMode, redAlertKey, stopRedAlertAudio]);

  // Keep finale and red-alert audio volumes synced with master projector volume and mute state.
  useEffect(() => {
    if (!previewMode) {
      audioRef.current?.setVolume(effectiveOutputVolume);
    }
    if (missionAudioRef.current) {
      missionAudioRef.current.volume = effectiveOutputVolume;
    }
    if (redAlertAudioRef.current) {
      redAlertAudioRef.current.volume = effectiveOutputVolume;
    }
  }, [effectiveOutputVolume, previewMode]);

  // Watch Round 4 update_released_at for automatic Red Alert.
  useEffect(() => {
    if (previewMode) return;
    const releasedAt = r4Brief?.update_released_at || null;
    if (seenReleaseRef.current === undefined) {
      seenReleaseRef.current = releasedAt;
      if (releasedAt) {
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
  const activeMissionPassed = previewMode ? (previewMissionPassed ?? missionPassed) : missionPassed;
  const activeWinnerReveal = previewMode ? (previewWinnerReveal ?? winnerReveal) : winnerReveal;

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

  const applySyncSnapshot = useCallback((sync: ProjectorSyncState | null | undefined) => {
    if (previewMode || !sync || typeof sync !== 'object') return;
    const incomingAt = Number(sync.updatedAt || 0);
    if (incomingAt && incomingAt < syncUpdatedAtRef.current) return;
    if (incomingAt) syncUpdatedAtRef.current = incomingAt;

    if (sync.viewOverride && ['auto', 'timer', 'leaderboard', 'suspense'].includes(sync.viewOverride)) {
      setViewOverride(sync.viewOverride);
    }
    const nextMuted = Boolean(sync.muted);
    const nextVolume = typeof sync.volume === 'number' ? Math.max(0, Math.min(1, sync.volume)) : 0.8;
    setMuted(nextMuted);
    setVolume(nextVolume);
    audioRef.current?.setVolume(nextMuted ? 0 : nextVolume);

    if ('missionPassed' in sync) {
      setMissionPassed((sync.missionPassed as MissionPassedPayload | null) || null);
    }
    if ('winnerReveal' in sync) {
      setWinnerReveal((sync.winnerReveal as WinnerRevealPayload | null) || null);
    }
    if ('redAlert' in sync) {
      const nowTs = serverNow();
      if (sync.redAlert && (!sync.redAlert.expiresAt || sync.redAlert.expiresAt > nowTs)) {
        setRedAlert({ text: sync.redAlert.text, at: sync.redAlert.at });
        window.clearTimeout(alertTimerRef.current);
        if (sync.redAlert.expiresAt) {
          alertTimerRef.current = window.setTimeout(
            () => setRedAlert(null),
            Math.max(250, sync.redAlert.expiresAt - nowTs)
          );
        }
      } else {
        window.clearTimeout(alertTimerRef.current);
        setRedAlert(null);
      }
    }
    if ('timerSync' in sync) {
      setTimerSync(sync.timerSync || null);
    }
  }, [previewMode]);

  const broadcastState = useCallback(() => {
    if (previewMode) return;
    channelRef.current?.postMessage({
      type: 'PROJECTOR_STATE',
      state: {
        connected: true,
        audioUnlocked,
        isFullscreen,
        bgmPlaying,
        volume: muted ? 0 : volume,
        muted,
        viewOverride,
        activeView: state.activeView,
        autoView: state.autoView,
        hideStandings: state.hideStandings,
        redAlert: Boolean(redAlert),
        confetti: confettiActive || Boolean(winnerReveal),
        missionPassed,
        winnerReveal,
        syncUpdatedAt: syncUpdatedAtRef.current
      }
    });
  }, [previewMode, audioUnlocked, isFullscreen, bgmPlaying, volume, muted, viewOverride, state.activeView, state.autoView, state.hideStandings, redAlert, confettiActive, missionPassed, winnerReveal]);

  const broadcastStateRef = useRef(broadcastState);
  const triggerRedAlertRef = useRef(triggerRedAlert);
  const clearRedAlertRef = useRef(clearRedAlert);
  const triggerFanfareRef = useRef(triggerFanfare);
  const stopAllAudioRef = useRef(stopAllAudio);
  const toggleFullscreenRef = useRef(toggleFullscreen);
  const applySyncSnapshotRef = useRef(applySyncSnapshot);
  const effectiveOutputVolumeRef = useRef(effectiveOutputVolume);
  const reloadRef = useRef(ctx.reload);
  broadcastStateRef.current = broadcastState;
  triggerRedAlertRef.current = triggerRedAlert;
  clearRedAlertRef.current = clearRedAlert;
  triggerFanfareRef.current = triggerFanfare;
  stopAllAudioRef.current = stopAllAudio;
  toggleFullscreenRef.current = toggleFullscreen;
  applySyncSnapshotRef.current = applySyncSnapshot;
  effectiveOutputVolumeRef.current = effectiveOutputVolume;
  reloadRef.current = ctx.reload;

  // BroadcastChannel + localStorage sync listener (opened once per mount; disabled in previewMode).
  useEffect(() => {
    if (previewMode) return;
    const unsubscribeStorage = subscribeProjectorSyncStorage((next) => {
      applySyncSnapshotRef.current(next);
    });
    const channel = openProjectorChannel();
    channelRef.current = channel;
    if (!channel) {
      return () => {
        unsubscribeStorage();
      };
    }

    const onMessage = (event: MessageEvent) => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'PING':
          broadcastStateRef.current();
          break;
        case 'SYNC_STATE':
          if (msg.state) applySyncSnapshotRef.current(msg.state);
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
        case 'WINNER_REVEAL':
          triggerFanfareRef.current(msg.winner);
          break;
        case 'CLEAR_WINNER_REVEAL':
          setWinnerReveal(null);
          break;
        case 'CLEAR_STAGE_OVERLAYS':
          setWinnerReveal(null);
          setMissionPassed(null);
          break;
        case 'TEST_AUDIO':
          audioRef.current?.unlock();
          audioRef.current?.playTestBeep();
          break;
        case 'TEST_MISSION_PASSED_SFX':
          if (typeof Audio === 'function') {
            try {
              audioRef.current?.unlock();
              releaseAudioEl(testSfxAudioRef);
              const sfx = new Audio('/sounds/gta-san-andreas-mission-complete-sound-hq.mp3');
              sfx.currentTime = 0;
              sfx.volume = effectiveOutputVolumeRef.current;
              testSfxAudioRef.current = sfx;
              sfx.play()?.catch?.(() => { });
            } catch { /* ignore */ }
          }
          break;
        case 'TEST_RED_ALERT_SFX':
          audioRef.current?.unlock();
          audioRef.current?.playSiren();
          if (!redAlertMissingRef.current && typeof Audio === 'function') {
            try {
              releaseAudioEl(testSfxAudioRef);
              const sfx = new Audio('/sounds/red-alert.mp3');
              sfx.addEventListener('error', () => { redAlertMissingRef.current = true; }, { once: true });
              sfx.currentTime = 0;
              sfx.volume = effectiveOutputVolumeRef.current;
              testSfxAudioRef.current = sfx;
              sfx.play()?.catch?.(() => { redAlertMissingRef.current = true; });
            } catch { redAlertMissingRef.current = true; }
          }
          break;
        case 'MUTE_ALL':
          stopAllAudioRef.current();
          break;
        case 'SET_VOLUME': {
          const nextVol = Math.max(0, Math.min(1, Number(msg.volume)));
          setMuted(nextVol === 0);
          setVolume(nextVol);
          audioRef.current?.setVolume(nextVol);
          break;
        }
        case 'SET_VIEW':
          if (VALID_VIEWS.includes(msg.view)) {
            setViewOverride(msg.view);
          }
          break;
        case 'RELOAD_DATA':
          reloadRef.current?.({ clearError: false });
          break;
        case 'TOGGLE_FULLSCREEN':
          toggleFullscreenRef.current();
          break;
        case 'SET_MODE':
          if (msg.mode === 'mission-passed') {
            setMissionPassed({
              mode: 'mission-passed',
              teamName: msg.teamName || 'Prompt Wars Complete',
              score: typeof msg.score === 'number' ? msg.score : 0,
              hasScore: Boolean(msg.hasScore ?? (typeof msg.score === 'number' && msg.score > 0))
            });
          } else {
            setMissionPassed(null);
          }
          break;
        default:
          break;
      }
    };

    channel.addEventListener('message', onMessage);
    const onBeforeUnload = () => {
      try { channel.postMessage({ type: 'PROJECTOR_CLOSED' }); } catch { /* ignore */ }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    channel.postMessage({ type: 'REQUEST_STATE' });
    broadcastStateRef.current();

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      unsubscribeStorage();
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
  const timerOpen = isRoundAccepting(timerRound, now);
  const timerClosed = state.timerStatus === 'closed';
  const timerClock = computeTimerClock(timerRound, now, previewMode ? null : timerSync);
  const msRemaining = timerClock.msRemaining;
  const minutes = timerClock.minutes;
  const seconds = timerClock.seconds;
  const isFinal30Sec = timerOpen && msRemaining > 0 && msRemaining <= 30000;
  const isTwoMinWarning = timerOpen && msRemaining > 30000 && msRemaining <= 120000;
  const isFinal2MinBar = timerOpen && msRemaining > 0 && msRemaining <= 120000;
  const pctSubmitted = teamsTotal > 0 ? Math.min(100, (state.timerSubmittedCount / teamsTotal) * 100) : 0;
  const showWinnerBadge = (!previewMode && (confettiActive || Boolean(activeWinnerReveal))) || (previewMode && previewCue === 'fanfare');

  const defaultAlertFallback = 'Check your team portal immediately — a new constraint has been released for Round 4!';
  const customAlertText = activeAlert?.text && activeAlert.text !== defaultAlertFallback ? activeAlert.text : '';
  const redAlertHeadline = customAlertText || 'ATTENTION';
  const isLongAlertHeadline = redAlertHeadline.length > 26;

  const redAlertActive = Boolean(activeAlert && !activeMissionPassed);
  const winnerRevealActive = Boolean(activeWinnerReveal && !activeMissionPassed && !redAlertActive);
  const fullBleedClass = previewMode ? 'is-contained' : 'is-fullbleed';

  const liveLeaderScore = Number(board?.[0]?.score ?? 0);
  const displayWinnerScore = activeWinnerReveal
    ? (Number(activeWinnerReveal.score) > 0 ? Number(activeWinnerReveal.score) : liveLeaderScore)
    : 0;
  const resolvedWinnerScoreText = activeWinnerReveal
    ? `${displayWinnerScore} / ${MAX_TOTAL} PTS${activeWinnerReveal.tied ? ' · TIED' : ''}`
    : '';
  const resolvedWinnerMembers = activeWinnerReveal?.members?.length
    ? activeWinnerReveal.members.join(' · ')
    : '';

  const stageOverlays = (
    <>
      <AnimatePresence>
        {winnerRevealActive && activeWinnerReveal && (
          <motion.div
            key={`winner-reveal-${activeWinnerReveal.at || 'live'}`}
            className={`stage-winner-overlay ${fullBleedClass}`}
            role="status"
            aria-live="assertive"
            data-testid="projector-winner-reveal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
          >
            <div className="stage-winner-glow" aria-hidden="true" />
            <WinnerConfettiCanvas
              active={winnerRevealActive}
              triggerKey={Number(activeWinnerReveal.at || 1)}
            />
            <div className="stage-winner-top">
              <p className="stage-event-eyebrow">PROMPT WARS • ACM GITAM</p>
            </div>
            <div className="stage-winner-center">
              <motion.p
                className="stage-winner-badge"
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, ease: 'easeOut' }}
              >
                1ST PLACE · CHAMPIONS
              </motion.p>
              <motion.h1
                className="stage-winner-name"
                initial={{ opacity: 0, scale: 0.88, y: 24 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 280, damping: 24 }}
              >
                {activeWinnerReveal.teamName || 'CHAMPION'}
              </motion.h1>
              <motion.p
                className="stage-winner-score stage-tabular"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.14, ease: 'easeOut' }}
              >
                {resolvedWinnerScoreText}
              </motion.p>
              {resolvedWinnerMembers && (
                <motion.p
                  className="stage-winner-members"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.4, delay: 0.24, ease: 'easeOut' }}
                >
                  {resolvedWinnerMembers}
                </motion.p>
              )}
            </div>
            <div className="stage-winner-spacer" aria-hidden="true" />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {activeMissionPassed && (
          <motion.div
            key="mission-passed"
            className={`stage-finale-overlay ${fullBleedClass}`}
            role="status"
            aria-live="assertive"
            data-testid="projector-mission-passed"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
          >
            <div className="stage-finale-center">
              <motion.h1
                className="stage-finale-title"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
              >
                mission passed!
              </motion.h1>

              <motion.p
                className="stage-finale-respect"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4, delay: 0.3, ease: 'easeOut' }}
              >
                Respect + 99
              </motion.p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {redAlertActive && (
          <motion.div
            key="red-alert-overlay"
            className={`stage-sq-overlay ${fullBleedClass}`}
            role="alert"
            aria-live="assertive"
            data-testid="projector-red-alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.div
              key={`flash-${activeAlert?.at || 'preview'}`}
              className="stage-sq-flash"
              aria-hidden="true"
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
            />

            <motion.div
              className="stage-sq-hazard stage-sq-hazard-top"
              aria-hidden="true"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              exit={{ scaleX: 0 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            />
            <motion.div
              className="stage-sq-hazard stage-sq-hazard-bottom"
              aria-hidden="true"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              exit={{ scaleX: 0 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            />

            <div className="stage-sq-center">
              <motion.div
                className="stage-sq-status-pill"
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              >
                <motion.span
                  className="stage-sq-dot"
                  aria-hidden="true"
                  animate={{ opacity: [1, 0.15, 1] }}
                  transition={{ duration: 1.05, repeat: Infinity, ease: 'easeInOut' }}
                />
                <span>SYSTEM OVERRIDE // ARENA PAUSED</span>
              </motion.div>

              <motion.h1
                className={`stage-sq-headline ${isLongAlertHeadline ? 'is-custom' : ''}`}
                initial={{ opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.34, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
              >
                {redAlertHeadline}
              </motion.h1>

              <motion.p
                className="stage-sq-subtitle"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                STOP TYPING IMMEDIATELY — AWAIT HOST INSTRUCTIONS
              </motion.p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );

  const boardStatusText = state.openRound
    ? `ROUND ${String(state.openRound.id).padStart(2, '0')} • LIVE`
    : state.closedRound
      ? `ROUND ${String(state.closedRound.id).padStart(2, '0')} • FINALIZED`
      : 'STANDBY';
  const boardStatusTone = state.openRound
    ? 'is-live'
    : state.closedRound
      ? 'is-finalized'
      : 'is-standby';
  const isDenseBoard = board.length >= 7;

  return (
    <div
      ref={viewportRef}
      className={`stage-viewport ${previewMode ? 'is-preview' : 'is-fullscreen'} ${redAlertActive ? 'is-red-alert' : ''}`}
      onDoubleClick={!previewMode ? toggleFullscreen : undefined}
    >
      {!previewMode && <ConfettiCanvas active={confettiActive} />}

      {!previewMode && stageOverlays}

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
        className={`stage-canvas ${previewMode ? 'is-scaled' : 'is-native-fullscreen'}`}
        style={previewMode ? { transform: `translate(-50%, -50%) scale(${scale})` } : undefined}
      >
        {previewMode && stageOverlays}

        {showWinnerBadge && (
          <div className="stage-winner-badge stage-label" style={{ alignSelf: 'flex-end', marginBottom: 12 }}>
            <Trophy size={26} weight="duotone" />
            <span>Winner reveal</span>
          </div>
        )}

        <main className="stage-main">
          {state.activeView === 'timer' && (() => {
            const timerTone = timerClosed
              ? 'is-closed'
              : !timerOpen
                ? 'is-standby'
                : redAlertActive || isFinal30Sec
                  ? 'is-critical'
                  : isTwoMinWarning
                    ? 'is-warning'
                    : 'is-live';
            const timerStatusLabel = timerClosed
              ? 'ROUND CLOSED'
              : !timerOpen
                ? 'UPCOMING'
                : redAlertActive || isFinal30Sec
                  ? 'FINAL 30 SEC'
                  : isTwoMinWarning
                    ? 'FINAL 2 MIN'
                    : 'LIVE';
            const timerHeaderTitle = timerRound
              ? `ROUND ${String(timerRound.id).padStart(2, '0')} · ${timerRound.name}`
              : 'EVENT TIMER';
            const trackTone = timerClosed ? 'is-closed' : isFinal2MinBar ? 'is-warning' : 'is-live';
            return (
              <section className="stage-timer-view" data-testid="projector-timer">
                <div className="stage-timer-head">
                  <div className="stage-board-title-group">
                    <p className="stage-event-eyebrow">PROMPT WARS • ACM GITAM</p>
                    <h1 className="stage-board-title">{timerHeaderTitle}</h1>
                  </div>
                  <div className={`stage-board-status ${timerTone}`}>
                    <span className="stage-board-dot-wrap" aria-hidden="true">
                      {timerOpen && <span className="stage-board-dot-ping" />}
                      <span className="stage-board-status-dot" />
                    </span>
                    <span>{timerStatusLabel}</span>
                  </div>
                </div>

                <div className="stage-timer-center">
                  <div
                    className={`stage-timer ${timerTone}`}
                    aria-label="Round countdown"
                  >
                    {timerClosed ? '00:00' : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`}
                  </div>
                  {!timerOpen && (
                    <p className="stage-timer-substatus">
                      {timerClosed
                        ? 'Round closed — submissions locked'
                        : timerRound?.duration_minutes
                          ? `Ready · ${timerRound.duration_minutes} min — waiting to open`
                          : 'Waiting for round to open'}
                    </p>
                  )}
                  {timerRound?.id === 4 && r4Brief?.update_released_at && r4Brief?.update_text && (
                    <div className="stage-body stage-twist-strip">
                      <b>Breaking update:</b> {r4Brief.update_text}
                    </div>
                  )}
                </div>

                <div className="stage-progress-card">
                  <div className="stage-progress-head">
                    <span className="stage-progress-label">SUBMISSIONS</span>
                    <strong className="stage-progress-count stage-tabular">
                      {state.timerSubmittedCount} / {teamsTotal}
                    </strong>
                  </div>
                  <div className={`stage-progress-track ${trackTone}`}>
                    <span style={{ width: `${pctSubmitted}%` }} />
                  </div>
                </div>
              </section>
            );
          })()}

          {state.activeView === 'closed' && (
            <section className="stage-status-view" data-testid="projector-closed">
              <p className="stage-event-eyebrow">PROMPT WARS • ACM GITAM</p>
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

          {state.activeView === 'standby' && (
            <section className="stage-suspense-view" data-testid="projector-standby">
              <div className="stage-suspense-head">
                <p className="stage-event-eyebrow">PROMPT WARS • ACM GITAM</p>
                <div className="stage-board-status is-live is-slow-pulse">
                  <span className="stage-board-dot-wrap" aria-hidden="true">
                    <span className="stage-board-dot-ping" />
                    <span className="stage-board-status-dot" />
                  </span>
                  <span>STANDBY</span>
                </div>
              </div>

              <div className="stage-suspense-center">
                <h1 className="stage-suspense-title">EVENT STARTING SOON</h1>
                <p className="stage-suspense-subline">STAND BY FOR ROUND 01</p>
              </div>

              <div className="stage-suspense-spacer" aria-hidden="true" />
            </section>
          )}

          {state.activeView === 'suspense' && (
            <section className="stage-suspense-view" data-testid="projector-suspense">
              <div className="stage-suspense-glow" aria-hidden="true" />

              <div className="stage-suspense-head">
                <p className="stage-event-eyebrow">PROMPT WARS • ACM GITAM</p>
                <div className="stage-board-status is-warning is-slow-pulse">
                  <span className="stage-board-dot-wrap" aria-hidden="true">
                    <span className="stage-board-dot-ping" />
                    <span className="stage-board-status-dot" />
                  </span>
                  <span>STANDINGS LOCKED</span>
                </div>
              </div>

              <div className="stage-suspense-center">
                <h1 className="stage-suspense-title">FINAL REVEAL SOON</h1>
                <p className="stage-suspense-subline">FINAL RESULTS &amp; TIE-BREAKS ON STAGE</p>
              </div>

              <div className="stage-suspense-spacer" aria-hidden="true" />
            </section>
          )}

          {state.activeView === 'leaderboard' && (
            <section className={`stage-board-view ${isDenseBoard ? 'is-dense' : ''}`} data-testid="projector-leaderboard">
              <div className="stage-board-head">
                <div className="stage-board-title-group">
                  <p className="stage-event-eyebrow">PROMPT WARS • ACM GITAM</p>
                  <h1 className="stage-board-title">LIVE STANDINGS</h1>
                </div>
                <div className={`stage-board-status ${boardStatusTone}`}>
                  <span className="stage-board-dot-wrap" aria-hidden="true">
                    {boardStatusTone === 'is-live' && <span className="stage-board-dot-ping" />}
                    <span className="stage-board-status-dot" />
                  </span>
                  <span>{boardStatusText}</span>
                </div>
              </div>

              {board.length > 0 && (
                <div className="stage-board-cols" aria-hidden="true">
                  <span className="stage-col-rank">#</span>
                  <span>TEAM</span>
                  {ROUNDS.map((r) => (
                    <span key={r.id} className="stage-col-num">
                      R{r.id}
                    </span>
                  ))}
                  <span className="stage-col-total">TOTAL</span>
                </div>
              )}

              <div className="stage-board-list">
                {board.map((team: any) => {
                  const hasPoints = Number(team.score) > 0;
                  const rankTier = hasPoints && team.rank <= 3 ? `rank-${team.rank}` : 'rank-neutral';
                  const pct = Math.min(100, Math.max(0, (Number(team.score) / MAX_TOTAL) * 100));
                  return (
                    <motion.div
                      key={team.id}
                      layout
                      transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                      className={`stage-board-row ${rankTier}`}
                    >
                      <div
                        className="stage-board-fill"
                        style={{ width: `${pct}%` }}
                        aria-hidden="true"
                      />
                      <div className="stage-rank stage-tabular">
                        {String(team.rank)}
                      </div>
                      <div className="stage-team-col">
                        <strong className="stage-row-name" title={team.name}>
                          {team.name}
                        </strong>
                      </div>
                      {ROUNDS.map((r) => (
                        <div key={r.id} className="stage-round-cell stage-tabular">
                          {team.rounds[r.id]}
                        </div>
                      ))}
                      <div className="stage-score-col stage-tabular">
                        <AnimatedScore value={team.score} className="stage-score" />
                      </div>
                    </motion.div>
                  );
                })}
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

