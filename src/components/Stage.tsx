import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
import { Crown, SpeakerHigh } from '@phosphor-icons/react';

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

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  ribbon: boolean;
  tilt: number;
  tiltSpeed: number;
  rot: number;
  vrot: number;
  swayPhase: number;
  swayFreq: number;
  drag: number;
  gravity: number;
  life: number;
  maxLife: number;
  color: string;
}

const CHAMPIONSHIP_PALETTE = ['#F59E0B', '#FBBF24', '#FDE68A', '#FAF8F5', '#10B981'];

function ChampionshipConfettiCanvas({ triggerKey, className }: { triggerKey: number; className: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<ConfettiPiece[]>([]);
  const rafRef = useRef<number>(0);
  const startLoopRef = useRef<(() => void) | null>(null);
  const lastTriggerRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    let lastTime = 0;

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, Math.round(canvas.clientWidth || rect.width || (typeof window !== 'undefined' ? window.innerWidth : 1920)));
      const cssH = Math.max(1, Math.round(canvas.clientHeight || rect.height || (typeof window !== 'undefined' ? window.innerHeight : 1080)));
      const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w: cssW, h: cssH };
    };

    syncCanvasSize();
    window.addEventListener('resize', syncCanvasSize);

    const step = (now: number) => {
      rafRef.current = 0;
      if (!visible) return;
      const motionQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
      if (motionQuery?.matches) {
        particlesRef.current = [];
        const { w, h } = syncCanvasSize();
        ctx.clearRect(0, 0, w, h);
        return;
      }

      const dt = lastTime ? Math.min(2.2, Math.max(0.4, (now - lastTime) / 16.667)) : 1;
      lastTime = now;

      const { w, h } = syncCanvasSize();
      ctx.clearRect(0, 0, w, h);

      const list = particlesRef.current;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const p = list[i];
        p.life += dt;
        const dragFactor = Math.pow(p.drag, dt);
        p.vx *= dragFactor;
        p.vy = p.vy * dragFactor + p.gravity * dt;
        p.x += (p.vx + Math.sin(p.life * p.swayFreq + p.swayPhase) * 0.45) * dt;
        p.y += p.vy * dt;
        p.tilt += p.tiltSpeed * dt;
        p.rot += p.vrot * dt;

        const lifeProgress = p.life / p.maxLife;
        const alpha = lifeProgress > 0.72 ? Math.max(0, 1 - (lifeProgress - 0.72) / 0.28) : 1;
        if (alpha <= 0.01 || p.y > h + 48 || p.life >= p.maxLife) {
          list.splice(i, 1);
          continue;
        }

        const scaleY = Math.cos(p.tilt);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.abs(scaleY) < 0.14 ? (scaleY < 0 ? -0.14 : 0.14) : scaleY);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }

      if (list.length > 0 && visible) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        lastTime = 0;
        ctx.clearRect(0, 0, w, h);
      }
    };

    const startLoop = () => {
      if (!visible || rafRef.current !== 0 || particlesRef.current.length === 0) return;
      lastTime = 0;
      rafRef.current = window.requestAnimationFrame(step);
    };
    startLoopRef.current = startLoop;

    const onVisibility = () => {
      visible = document.visibilityState === 'visible';
      if (!visible && rafRef.current !== 0) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      } else if (visible && particlesRef.current.length > 0) {
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    if (particlesRef.current.length > 0) startLoop();

    return () => {
      startLoopRef.current = null;
      if (rafRef.current !== 0) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', syncCanvasSize);
    };
  }, []);

  useEffect(() => {
    if (!triggerKey || triggerKey === lastTriggerRef.current) return;
    lastTriggerRef.current = triggerKey;
    const motionQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
    if (motionQuery?.matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const w = Math.max(320, canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1920));
    const h = Math.max(240, canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1080));
    const scaleFactor = Math.max(0.75, Math.min(1.4, Math.hypot(w, h) / 1600));
    const spawn: ConfettiPiece[] = [];

    const makePiece = (x: number, y: number, vx: number, vy: number, isRibbon: boolean, maxLife: number): ConfettiPiece => ({
      x,
      y,
      vx,
      vy,
      w: isRibbon ? 7 + Math.random() * 4 : 8 + Math.random() * 5,
      h: isRibbon ? 16 + Math.random() * 10 : 6 + Math.random() * 5,
      ribbon: isRibbon,
      tilt: Math.random() * Math.PI * 2,
      tiltSpeed: (Math.random() > 0.5 ? 1 : -1) * (0.09 + Math.random() * 0.12),
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.1,
      swayPhase: Math.random() * Math.PI * 2,
      swayFreq: 0.06 + Math.random() * 0.06,
      drag: isRibbon ? 0.981 : 0.985,
      gravity: (isRibbon ? 0.24 : 0.3) * scaleFactor,
      life: 0,
      maxLife,
      color: CHAMPIONSHIP_PALETTE[Math.floor(Math.random() * CHAMPIONSHIP_PALETTE.length)]
    });

    // Dual angled side cannons (bottom-left and bottom-right)
    const cannonCount = 56;
    for (let i = 0; i < cannonCount; i += 1) {
      const speedL = (16 + Math.random() * 14) * scaleFactor;
      const angleL = (-66 + Math.random() * 40) * (Math.PI / 180);
      spawn.push(makePiece(w * 0.04, h * 0.93, Math.cos(angleL) * speedL, Math.sin(angleL) * speedL, i % 2 === 0, 175 + Math.random() * 55));

      const speedR = (16 + Math.random() * 14) * scaleFactor;
      const angleR = (-154 + Math.random() * 40) * (Math.PI / 180);
      spawn.push(makePiece(w * 0.96, h * 0.93, Math.cos(angleR) * speedR, Math.sin(angleR) * speedR, i % 2 === 1, 175 + Math.random() * 55));
    }

    // High-altitude celebratory shower across top
    const showerCount = 68;
    for (let i = 0; i < showerCount; i += 1) {
      const x = w * (0.05 + Math.random() * 0.9);
      const y = -16 - Math.random() * h * 0.2;
      const vx = (Math.random() - 0.5) * 3.8 * scaleFactor;
      const vy = (2.6 + Math.random() * 4.4) * scaleFactor;
      spawn.push(makePiece(x, y, vx, vy, i % 3 !== 0, 210 + Math.random() * 70));
    }

    const combined = [...particlesRef.current, ...spawn];
    particlesRef.current = combined.length > 380 ? combined.slice(combined.length - 380) : combined;
    startLoopRef.current?.();
  }, [triggerKey]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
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
  previewForceShowStandings?: boolean;
  previewRedAlert?: string | null;
  previewCue?: string | null;
  previewMissionPassed?: MissionPassedPayload | null;
  previewWinnerReveal?: WinnerRevealPayload | null;
  previewConfettiBurstId?: number;
  previewEventStartsAt?: number | null;
}

export function Stage({
  ctx,
  previewMode = false,
  previewViewOverride = null,
  previewForceShowStandings = false,
  previewRedAlert = null,
  previewCue = null,
  previewMissionPassed = null,
  previewWinnerReveal = null,
  previewConfettiBurstId = 0,
  previewEventStartsAt = null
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
  const [viewOverride, setViewOverride] = useState('auto');
  const [forceShowStandings, setForceShowStandings] = useState(() =>
    !previewMode ? Boolean(initialSync?.forceShowStandings) : false
  );
  const [bgmPlaying, setBgmPlaying] = useState(false);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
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
  const [eventStartsAt, setEventStartsAt] = useState<number | null>(() =>
    !previewMode ? (initialSync?.eventStartsAt ?? null) : null
  );
  const [timerSync, setTimerSync] = useState<ProjectorSyncState['timerSync']>(() =>
    !previewMode ? initialSync?.timerSync || null : null
  );
  const [confettiTriggerKey, setConfettiTriggerKey] = useState(0);
  const [flashingTeamIds, setFlashingTeamIds] = useState<Record<string, boolean>>({});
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
  const lastConfettiBurstIdRef = useRef<number>(previewMode ? Number(previewConfettiBurstId || 0) : Number(initialSync?.confettiBurstId || 0));
  const lastWinnerRevealKeyRef = useRef<number>(0);
  const prevScoresRef = useRef<Map<string | number, number> | null>(null);

  const fireConfettiBurst = useCallback(() => {
    setConfettiTriggerKey(v => v + 1);
  }, []);

  useWakeLock(!previewMode);

  // Prevent white/beige body strip along projector edges on non-16:9 screens.
  useEffect(() => {
    if (previewMode || typeof document === 'undefined') return undefined;
    document.documentElement.classList.add('is-projector-body');
    document.body.classList.add('is-projector-body');
    return () => {
      document.documentElement.classList.remove('is-projector-body');
      document.body.classList.remove('is-projector-body');
    };
  }, [previewMode]);

  // Flash leaderboard rows briefly when a team's total score changes live.
  useEffect(() => {
    if (!Array.isArray(board)) return undefined;
    const prev = prevScoresRef.current;
    const nextMap = new Map<string | number, number>();
    const changed: (string | number)[] = [];
    for (const team of board) {
      const score = Number(team.score || 0);
      nextMap.set(team.id, score);
      if (prev && prev.has(team.id) && prev.get(team.id) !== score) {
        changed.push(team.id);
      }
    }
    prevScoresRef.current = nextMap;
    if (!changed.length) return undefined;
    setFlashingTeamIds((curr) => {
      const next = { ...curr };
      for (const id of changed) next[String(id)] = true;
      return next;
    });
    const timer = window.setTimeout(() => {
      setFlashingTeamIds((curr) => {
        const next = { ...curr };
        for (const id of changed) delete next[String(id)];
        return next;
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [board]);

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

  const releaseAudioEl = (ref: React.MutableRefObject<HTMLAudioElement | null>, fadeMs = 800) => {
    const el = ref.current;
    if (!el) return;
    ref.current = null;
    const finalize = () => {
      try {
        el.pause();
        el.currentTime = 0;
        el.removeAttribute('src');
        el.load?.();
      } catch { /* ignore */ }
    };
    if (fadeMs <= 0 || el.paused || el.ended || typeof window === 'undefined') {
      finalize();
      return;
    }
    const startVol = Math.max(0, Math.min(1, Number(el.volume ?? 0.8)));
    const steps = 18;
    const stepMs = Math.max(20, Math.round(fadeMs / steps));
    let step = 0;
    const id = window.setInterval(() => {
      step += 1;
      const ratio = Math.max(0, 1 - step / steps);
      try { el.volume = startVol * Math.pow(ratio, 2.4); } catch { /* ignore */ }
      if (step >= steps) {
        window.clearInterval(id);
        finalize();
      }
    }, stepMs);
  };

  const stopMissionAudio = useCallback((fadeMs = 900) => releaseAudioEl(missionAudioRef, fadeMs), []);

  const stopRedAlertAudio = useCallback((fadeMs = 800) => releaseAudioEl(redAlertAudioRef, fadeMs), []);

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

  const stopAllAudio = useCallback((fadeMs = 600) => {
    window.clearTimeout(alertTimerRef.current);
    if (!previewMode) {
      audioRef.current?.muteAll({ fadeMs });
      stopMissionAudio(fadeMs);
      stopRedAlertAudio(fadeMs);
      releaseAudioEl(testSfxAudioRef, fadeMs);
      const cleared = writeProjectorSyncState({ redAlert: null }, globalThis.localStorage, serverNow());
      syncUpdatedAtRef.current = cleared.updatedAt;
    }
    setRedAlert(null);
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
      document.documentElement.requestFullscreen?.().catch(() => { });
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

  const effectiveEventStartsAt = previewMode ? (previewEventStartsAt ?? eventStartsAt) : eventStartsAt;

  // Tick timer smoothly at the displayed-second boundary (max 1Hz while open or pre-event countdown active & visible).
  const hasOpenRound = (d.rounds || []).some((r: any) => r.status === 'open');
  const hasPreEventCountdown = Boolean(effectiveEventStartsAt && effectiveEventStartsAt > Date.now());
  useEffect(() => {
    if (!hasOpenRound && !hasPreEventCountdown) {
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
  }, [previewMode, hasOpenRound, hasPreEventCountdown]);

  // Manage audio lifecycle safely in an effect (StrictMode-compatible) and dispose on unmount.
  useEffect(() => {
    if (previewMode) return;
    if (!audioRef.current) {
      audioRef.current = createProjectorAudio();
      audioRef.current.setVolume(muted ? 0 : volume);
    }
    const audio = audioRef.current;
    audio.preloadTracks?.([
      { src: '/audio/r1-intro.mp3' },
      { src: '/audio/r1-last-30s.mp3' },
      { src: '/audio/r2-intro.mp3' },
      { src: '/audio/r2-last-30s.mp3' },
      { src: '/audio/r3-intro.mp3' },
      { src: '/audio/r3-last-30s.mp3' },
      { src: '/audio/r4-intro.mp3' },
      { src: '/audio/r4-last-30s.mp3' }
    ]);
    audio.setListener(() => {
      setBgmPlaying(audio.isBgmPlaying());
      setActiveTrackId(audio.getActiveTrackId?.() || null);
    });
    return () => {
      window.clearTimeout(alertTimerRef.current);
      stopMissionAudio(0);
      stopRedAlertAudio(0);
      releaseAudioEl(testSfxAudioRef, 0);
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
  const effectiveForceShowStandings = previewMode ? Boolean(previewForceShowStandings) : forceShowStandings;
  const activeAlert = previewMode ? (previewRedAlert ? { text: getTwistText(previewRedAlert) } : redAlert) : redAlert;
  const activeMissionPassed = previewMode ? (previewMissionPassed ?? missionPassed) : missionPassed;
  const activeWinnerReveal = previewMode ? (previewWinnerReveal ?? winnerReveal) : winnerReveal;

  const state = useMemo(
    () =>
      resolveProjectorState({
        rounds: d.rounds,
        submissions: d.submissions,
        settings: d.settings,
        viewOverride: effectiveViewOverride,
        forceShowStandings: effectiveForceShowStandings,
        now
      }),
    [d.rounds, d.submissions, d.settings, effectiveViewOverride, effectiveForceShowStandings, now]
  );

  const prevRound4ActiveRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!d.rounds?.length) return;
    if (prevRound4ActiveRef.current === null) {
      prevRound4ActiveRef.current = state.round4Active;
      return;
    }
    if (state.round4Active !== prevRound4ActiveRef.current) {
      prevRound4ActiveRef.current = state.round4Active;
      setForceShowStandings(false);
    }
  }, [d.rounds?.length, state.round4Active]);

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
    if ('forceShowStandings' in sync) {
      setForceShowStandings(Boolean(sync.forceShowStandings));
    }
    const nextMuted = Boolean(sync.muted);
    const nextVolume = typeof sync.volume === 'number' ? Math.max(0, Math.min(1, sync.volume)) : 0.8;
    setMuted(nextMuted);
    setVolume(nextVolume);
    if (nextMuted) {
      audioRef.current?.muteAll({ fadeMs: 600 });
      stopMissionAudio(600);
      stopRedAlertAudio(600);
    } else {
      audioRef.current?.setVolume(nextVolume);
    }

    if ('missionPassed' in sync) {
      setMissionPassed((sync.missionPassed as MissionPassedPayload | null) || null);
    }
    if ('winnerReveal' in sync) {
      const nextWinner = (sync.winnerReveal as WinnerRevealPayload | null) || null;
      setWinnerReveal(nextWinner);
      if (!nextWinner) audioRef.current?.stopFanfare?.();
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
    if ('eventStartsAt' in sync) {
      setEventStartsAt(sync.eventStartsAt ?? null);
    }
    if ('confettiBurstId' in sync) {
      const nextBurstId = Number(sync.confettiBurstId || 0);
      if (nextBurstId > lastConfettiBurstIdRef.current) {
        lastConfettiBurstIdRef.current = nextBurstId;
        fireConfettiBurst();
      }
    }
  }, [fireConfettiBurst, previewMode]);

  const broadcastState = useCallback(() => {
    if (previewMode) return;
    channelRef.current?.postMessage({
      type: 'PROJECTOR_STATE',
      state: {
        connected: true,
        audioUnlocked,
        isFullscreen,
        bgmPlaying,
        activeTrackId,
        volume: muted ? 0 : volume,
        muted,
        viewOverride,
        forceShowStandings,
        activeView: state.activeView,
        autoView: state.autoView,
        hideStandings: state.hideStandings,
        redAlert: Boolean(redAlert),
        confetti: Boolean(winnerReveal),
        missionPassed,
        winnerReveal,
        syncUpdatedAt: syncUpdatedAtRef.current
      }
    });
  }, [previewMode, audioUnlocked, isFullscreen, bgmPlaying, activeTrackId, volume, muted, viewOverride, forceShowStandings, state.activeView, state.autoView, state.hideStandings, redAlert, missionPassed, winnerReveal]);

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
          else audioRef.current?.pauseBgm({ fadeMs: 1200 });
          break;
        case 'PLAY_TENSION':
          audioRef.current?.unlock();
          audioRef.current?.setVolume(effectiveOutputVolumeRef.current);
          audioRef.current?.playTension({
            onEnded: () => {
              try { channel.postMessage({ type: 'TENSION_ENDED' }); } catch { /* ignore */ }
            }
          });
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
        case 'TRIGGER_CONFETTI': {
          const nextBurstId = Number(msg.burstId || Date.now());
          if (nextBurstId > lastConfettiBurstIdRef.current) {
            lastConfettiBurstIdRef.current = nextBurstId;
            fireConfettiBurst();
          }
          break;
        }
        case 'CLEAR_WINNER_REVEAL':
          setWinnerReveal(null);
          audioRef.current?.stopFanfare?.();
          break;
        case 'CLEAR_STAGE_OVERLAYS':
          setWinnerReveal(null);
          setMissionPassed(null);
          setRedAlert(null);
          window.clearTimeout(alertTimerRef.current);
          stopMissionAudio();
          stopRedAlertAudio();
          audioRef.current?.stopFanfare?.();
          audioRef.current?.stopSiren?.();
          audioRef.current?.fadeOutTension?.(1000);
          break;
        case 'PLAY_TRACK':
          if (msg.track?.src) {
            audioRef.current?.unlock();
            audioRef.current?.setVolume(effectiveOutputVolumeRef.current);
            setActiveTrackId(msg.track.id || null);
            let lastProgressAt = 0;
            audioRef.current?.playTrack?.(msg.track, {
              crossfadeMs: 1500,
              onProgress: (prog: { trackId: string; currentTime: number; duration: number }) => {
                const nowMs = Date.now();
                if (nowMs - lastProgressAt < 250) return;
                lastProgressAt = nowMs;
                try { channel.postMessage({ type: 'TRACK_PROGRESS', ...prog }); } catch { /* ignore */ }
              },
              onEnded: () => {
                setActiveTrackId(null);
                writeProjectorSyncState({ activeBgmTrack: null }, globalThis.localStorage, serverNow());
                try { channel.postMessage({ type: 'TRACK_PROGRESS', trackId: null, currentTime: 0, duration: 0 }); } catch { /* ignore */ }
              },
              onBlocked: (track: any) => {
                setActiveTrackId(null);
                setAudioUnlocked(false);
                writeProjectorSyncState({ activeBgmTrack: null }, globalThis.localStorage, serverNow());
                try { channel.postMessage({ type: 'AUDIO_BLOCKED', track }); } catch { /* ignore */ }
              },
              onMissing: (track: any) => {
                setActiveTrackId(null);
                writeProjectorSyncState({ activeBgmTrack: null }, globalThis.localStorage, serverNow());
                try { channel.postMessage({ type: 'TRACK_MISSING', track }); } catch { /* ignore */ }
              }
            });
          }
          break;
        case 'STOP_TRACK':
          setActiveTrackId(null);
          audioRef.current?.fadeOutTrack?.(msg.fadeMs || 1500, () => {
            try { channel.postMessage({ type: 'TRACK_PROGRESS', trackId: null, currentTime: 0, duration: 0 }); } catch { /* ignore */ }
          });
          audioRef.current?.fadeOutTension?.(msg.tensionFadeMs || 1000);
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
          setMuted(true);
          stopAllAudioRef.current(msg.fadeMs ?? 600);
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
            writeProjectorView(msg.view);
            if (msg.clearOverlays) {
              setWinnerReveal(null);
              setMissionPassed(null);
              setRedAlert(null);
              window.clearTimeout(alertTimerRef.current);
              stopMissionAudio();
              stopRedAlertAudio();
              audioRef.current?.stopFanfare?.();
              audioRef.current?.stopSiren?.();
            }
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
      else if (key === 'c') { e.preventDefault(); fireConfettiBurst(); }
      else if (key === 'x') { e.preventDefault(); stopAllAudio(); }
      else if (key === 'f') { e.preventDefault(); toggleFullscreen(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fireConfettiBurst, previewMode, stopAllAudio, toggleFullscreen, triggerFanfare, triggerRedAlert]);

  const timerRound = state.timerRound;
  const timerOpen = isRoundAccepting(timerRound, now);
  const timerClosed = state.timerStatus === 'closed';
  const timerClock = computeTimerClock(timerRound, now, previewMode ? null : timerSync);
  const msRemaining = timerClock.msRemaining;
  const minutes = timerClock.minutes;
  const seconds = timerClock.seconds;
  const isFinal30Sec = timerOpen && msRemaining > 0 && msRemaining <= 30000;
  const isFinal60Sec = timerOpen && msRemaining > 0 && msRemaining <= 60000;
  const isFinal10Sec = timerOpen && msRemaining > 0 && msRemaining <= 10000;
  const isTwoMinWarning = timerOpen && msRemaining > 60000 && msRemaining <= 120000;
  const isFinal2MinBar = timerOpen && msRemaining > 0 && msRemaining <= 120000;
  const pctSubmitted = teamsTotal > 0 ? Math.min(100, (state.timerSubmittedCount / teamsTotal) * 100) : 0;

  const submittedTeamIds = useMemo(() => {
    const targetRoundId = timerRound?.id;
    if (!targetRoundId) return new Set<string | number>();
    return new Set(
      (d.submissions || [])
        .filter((s: any) => s.round_id === targetRoundId && s.status !== 'Rejected')
        .map((s: any) => s.team_id)
    );
  }, [d.submissions, timerRound?.id]);

  const defaultAlertFallback = 'Check your team portal immediately — a new constraint has been released for Round 4!';
  const customAlertText = activeAlert?.text && activeAlert.text !== defaultAlertFallback ? activeAlert.text : '';
  const redAlertHeadline = customAlertText || 'ATTENTION';
  const isLongAlertHeadline = redAlertHeadline.length > 26;

  const redAlertActive = Boolean(activeAlert && !activeMissionPassed);
  const winnerRevealActive = Boolean(activeWinnerReveal && !activeMissionPassed && !redAlertActive);
  const anyOverlayActive = Boolean(winnerRevealActive || activeMissionPassed || redAlertActive);
  const fullBleedClass = previewMode ? 'is-contained' : 'is-fullbleed';

  useEffect(() => {
    if (!previewMode) return;
    const nextBurstId = Number(previewConfettiBurstId || 0);
    if (nextBurstId > lastConfettiBurstIdRef.current) {
      lastConfettiBurstIdRef.current = nextBurstId;
      fireConfettiBurst();
    }
  }, [fireConfettiBurst, previewConfettiBurstId, previewMode]);

  useEffect(() => {
    if (!winnerRevealActive || !activeWinnerReveal) {
      lastWinnerRevealKeyRef.current = 0;
      return;
    }
    const revealKey = Number(activeWinnerReveal.at || 1);
    if (lastWinnerRevealKeyRef.current !== revealKey) {
      lastWinnerRevealKeyRef.current = revealKey;
      fireConfettiBurst();
    }
  }, [activeWinnerReveal, fireConfettiBurst, winnerRevealActive]);

  const liveLeaderScore = Number(board?.[0]?.score ?? 0);
  const displayWinnerScore = activeWinnerReveal
    ? (Number(activeWinnerReveal.score) > 0 ? Number(activeWinnerReveal.score) : liveLeaderScore)
    : 0;
  const resolvedWinnerName = activeWinnerReveal?.teamName || board?.[0]?.name || 'CHAMPION';
  const resolvedWinnerMembers = activeWinnerReveal?.members?.length
    ? activeWinnerReveal.members.join(' · ')
    : Array.isArray(board?.[0]?.member_names)
      ? board[0].member_names.join(' · ')
      : '';
  const podiumSecond = board?.[1] && board[1].name !== resolvedWinnerName ? board[1] : null;
  const podiumThird = board?.[2] && board[2].name !== resolvedWinnerName ? board[2] : null;
  const hasSingleRunnerUp = Boolean(podiumSecond && !podiumThird);

  const CHOREOGRAPHY_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

  const ambientEmbers = useMemo(
    () => Array.from({ length: 18 }, (_, i) => ({
      id: i,
      left: `${6 + ((i * 19) % 88)}%`,
      delay: `${(i * 0.37) % 4.5}s`,
      duration: `${4.2 + (i % 4) * 1.1}s`,
      size: `${3 + (i % 3) * 1.5}px`
    })),
    []
  );

  const renderPodiumShowcase = (heroTeamName: string, heroScore: number, heroTied: boolean, heroMembers: string) => {
    const heroDelay = podiumThird ? 0.56 : podiumSecond ? 0.38 : 0.16;
    const secondDelay = podiumThird ? 0.36 : 0.18;
    const thirdDelay = 0.16;

    return (
      <div className="stage-winner-center">
        <motion.p
          className="stage-winner-badge"
          initial={{ opacity: 0, y: -14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, delay: 0.05, ease: CHOREOGRAPHY_EASE }}
        >
          1ST PLACE · CHAMPIONS
        </motion.p>

        <motion.div
          className="stage-podium-hero"
          initial={{ opacity: 0, scale: 0.92, y: 26 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.62, delay: heroDelay, ease: CHOREOGRAPHY_EASE }}
        >
          <div className="stage-podium-shimmer" aria-hidden="true" />
          <div className="stage-podium-crown" aria-hidden="true">
            <Crown size={34} weight="duotone" />
          </div>
          <div className="stage-podium-rank-pill is-gold">#1 CHAMPION</div>
          <h1 className="stage-winner-name">
            {heroTeamName || 'CHAMPION'}
          </h1>
          <motion.p
            className="stage-winner-score stage-tabular"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: heroDelay + 0.12, ease: CHOREOGRAPHY_EASE }}
          >
            <AnimatedScore value={heroScore} />
            <span> / {MAX_TOTAL} PTS{heroTied ? ' · TIED' : ''}</span>
          </motion.p>
          {heroMembers && (
            <motion.p
              className="stage-winner-members"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.45, delay: heroDelay + 0.2, ease: CHOREOGRAPHY_EASE }}
            >
              {heroMembers}
            </motion.p>
          )}
        </motion.div>

        {(podiumSecond || podiumThird) && (
          <div className={`stage-podium-runners ${hasSingleRunnerUp ? 'is-single' : ''}`}>
            {podiumSecond && (
              <motion.div
                className="stage-podium-card is-silver"
                initial={{ opacity: 0, y: 22, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.52, delay: secondDelay, ease: CHOREOGRAPHY_EASE }}
              >
                <span className="stage-podium-card-rank">#2 · 2ND PLACE</span>
                <strong className="stage-podium-card-name" title={podiumSecond.name}>{podiumSecond.name}</strong>
                <span className="stage-podium-card-score stage-tabular">
                  <AnimatedScore value={Number(podiumSecond.score || 0)} /> / {MAX_TOTAL} PTS
                </span>
              </motion.div>
            )}
            {podiumThird && (
              <motion.div
                className="stage-podium-card is-bronze"
                initial={{ opacity: 0, y: 22, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.52, delay: thirdDelay, ease: CHOREOGRAPHY_EASE }}
              >
                <span className="stage-podium-card-rank">#3 · 3RD PLACE</span>
                <strong className="stage-podium-card-name" title={podiumThird.name}>{podiumThird.name}</strong>
                <span className="stage-podium-card-score stage-tabular">
                  <AnimatedScore value={Number(podiumThird.score || 0)} /> / {MAX_TOTAL} PTS
                </span>
              </motion.div>
            )}
          </div>
        )}
      </div>
    );
  };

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
            transition={{ duration: 0.35, ease: CHOREOGRAPHY_EASE }}
          >
            <div className="stage-winner-glow" aria-hidden="true" />
            <div className="stage-winner-embers" aria-hidden="true">
              {ambientEmbers.map((ember) => (
                <span
                  key={ember.id}
                  className="stage-winner-ember"
                  style={{
                    left: ember.left,
                    width: ember.size,
                    height: ember.size,
                    animationDelay: ember.delay,
                    animationDuration: ember.duration
                  }}
                />
              ))}
            </div>
            <div className="stage-winner-top">
              <p className="stage-event-eyebrow">PROMPT WARS · ACM GITAM</p>
            </div>
            {renderPodiumShowcase(
              resolvedWinnerName,
              displayWinnerScore,
              Boolean(activeWinnerReveal.tied),
              resolvedWinnerMembers
            )}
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
            transition={{ duration: 0.35, ease: CHOREOGRAPHY_EASE }}
          >
            <div className="stage-finale-backdrop" aria-hidden="true">
              <div className="stage-winner-glow" />
              {renderPodiumShowcase(
                activeMissionPassed.teamName || resolvedWinnerName,
                activeMissionPassed.hasScore ? Number(activeMissionPassed.score || 0) : displayWinnerScore,
                Boolean(activeWinnerReveal?.tied),
                resolvedWinnerMembers
              )}
            </div>
            <motion.div
              className="stage-finale-banner"
              initial={{ opacity: 0, scale: 0.88, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.45, ease: CHOREOGRAPHY_EASE }}
            >
              <div className="stage-finale-center">
                <h1 className="stage-finale-title">MISSION PASSED</h1>
                <p className="stage-finale-respect">RESPECT +</p>
              </div>
            </motion.div>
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
            transition={{ duration: 0.25, ease: CHOREOGRAPHY_EASE }}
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
              transition={{ duration: 0.25, ease: CHOREOGRAPHY_EASE }}
            />
            <motion.div
              className="stage-sq-hazard stage-sq-hazard-bottom"
              aria-hidden="true"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              exit={{ scaleX: 0 }}
              transition={{ duration: 0.25, ease: CHOREOGRAPHY_EASE }}
            />

            <div className="stage-sq-center">
              <motion.div
                className="stage-sq-status-pill"
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.08, ease: CHOREOGRAPHY_EASE }}
              >
                <motion.span
                  className="stage-sq-dot"
                  aria-hidden="true"
                  animate={{ opacity: [1, 0.15, 1] }}
                  transition={{ duration: 1.05, repeat: Infinity, ease: 'easeInOut' }}
                />
                <span>⚠ SYSTEM OVERRIDE // RED ALERT TWIST</span>
              </motion.div>

              <motion.h1
                className={`stage-sq-headline ${isLongAlertHeadline ? 'is-custom' : ''}`}
                initial={{ opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.34, delay: 0.14, ease: CHOREOGRAPHY_EASE }}
              >
                {redAlertHeadline}
              </motion.h1>

              <motion.p
                className="stage-sq-subtitle"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.32, delay: 0.24, ease: CHOREOGRAPHY_EASE }}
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
    ? 'LIVE ARENA'
    : state.closedRound
      ? 'FINALIZED'
      : 'STANDBY';
  const boardStatusTone = state.openRound
    ? 'is-live'
    : state.closedRound
      ? 'is-finalized'
      : 'is-standby';
  const isDenseBoard = board.length >= 7;

  const preEventMs = effectiveEventStartsAt ? Math.max(0, effectiveEventStartsAt - now) : 0;
  const preEventTotalSec = Math.ceil(preEventMs / 1000);
  const preEventMins = Math.floor(preEventTotalSec / 60);
  const preEventSecs = preEventTotalSec % 60;
  const hasScheduledStart = Boolean(effectiveEventStartsAt && preEventMs > 0);

  const isSplitTimerView = state.activeView === 'timer' || state.activeView === 'standby';

  const activeRoundPillText = state.activeView === 'closed'
    ? `ROUND ${String(state.closedRound?.id || '').padStart(2, '0')} · JUDGING`
    : state.activeView === 'suspense'
      ? 'FINALE LOCKED'
      : state.activeView === 'leaderboard'
        ? 'OVERALL STANDINGS'
        : timerRound
          ? `ROUND ${String(timerRound.id).padStart(2, '0')} · ${timerRound.name}`
          : 'LIVE ROUND';

  const headerTelemetryText = isSplitTimerView
    ? (state.activeView === 'standby' && hasScheduledStart
        ? 'DOORS OPEN'
        : timerOpen
          ? `${state.timerSubmittedCount} / ${teamsTotal} SUBMITTED`
          : timerClosed
            ? 'ROUND CLOSED'
            : 'READY')
    : state.activeView === 'closed'
      ? `${state.closedSubsScored} / ${state.closedSubsTotal || teamsTotal} SCORED`
      : state.activeView === 'suspense'
        ? 'STANDINGS LOCKED'
        : boardStatusText;

  const headerStatusTone = isSplitTimerView
    ? (timerClosed
      ? 'is-closed'
      : !timerOpen
        ? 'is-standby'
        : redAlertActive || isFinal60Sec
          ? 'is-critical'
          : isTwoMinWarning
            ? 'is-warning'
            : 'is-live')
    : state.activeView === 'closed' || state.activeView === 'suspense'
      ? 'is-warning'
      : boardStatusTone;

  const renderBroadcastHeader = () => (
    <header className="stage-broadcast-header">
      <div className="stage-broadcast-brand">
        <span className="stage-broadcast-emblem" aria-hidden="true">PW</span>
        <div className="stage-broadcast-brand-copy">
          <strong className="stage-broadcast-title">PROMPT WARS</strong>
          <span className="stage-broadcast-org">ACM STUDENT CHAPTER · GITAM</span>
        </div>
      </div>

      <div className="stage-broadcast-center">
        <span className="stage-broadcast-round-pill">{activeRoundPillText}</span>
      </div>

      <div className="stage-broadcast-telemetry">
        <div className={`stage-board-status stage-tabular ${headerStatusTone}`}>
          <span className="stage-board-dot-wrap" aria-hidden="true">
            {(headerStatusTone === 'is-live' || headerStatusTone === 'is-critical') && <span className="stage-board-dot-ping" />}
            <span className="stage-board-status-dot" />
          </span>
          <span>{headerTelemetryText}</span>
        </div>
      </div>
    </header>
  );

  return (
    <div
      ref={viewportRef}
      className={`stage-viewport ${previewMode ? 'is-preview' : 'is-fullscreen'} ${redAlertActive ? 'is-red-alert' : ''}`}
      onDoubleClick={!previewMode ? toggleFullscreen : undefined}
    >
      {!previewMode && stageOverlays}
      {!previewMode && (
        <ChampionshipConfettiCanvas
          triggerKey={confettiTriggerKey}
          className="stage-confetti-canvas is-fullbleed"
        />
      )}

      {!previewMode && !audioUnlocked && (
        <div
          role="button"
          tabIndex={0}
          className="projector-unlock-overlay"
          onClick={enableAudioAndFullscreen}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enableAudioAndFullscreen(); } }}
          data-testid="projector-unlock"
        >
          <SpeakerHigh size={18} weight="duotone" aria-hidden="true" />
          <span className="projector-unlock-label">Click to Enable Audio &amp; Fullscreen</span>
          <button type="button" className="projector-unlock-mini-btn" onClick={enableAudioOnly}>
            Audio only
          </button>
        </div>
      )}

      <div
        className={`stage-canvas stage-obsidian-frame ${previewMode ? 'is-scaled' : 'is-native-fullscreen'}`}
        style={previewMode ? { transform: `translate(-50%, -50%) scale(${scale})` } : undefined}
      >
        <div className="stage-obsidian-grid" aria-hidden="true" />
        {previewMode && stageOverlays}
        {previewMode && (
          <ChampionshipConfettiCanvas
            triggerKey={confettiTriggerKey}
            className="stage-confetti-canvas is-contained"
          />
        )}

        {!anyOverlayActive && (
          <div className="stage-broadcast-shell">
            {renderBroadcastHeader()}

            <main className="stage-main">
              {isSplitTimerView && (() => {
                const showPreEventClock = state.activeView === 'standby' && hasScheduledStart;
                const timerTone = showPreEventClock
                  ? 'is-standby'
                  : timerClosed
                    ? 'is-closed'
                    : !timerOpen
                      ? 'is-standby'
                      : redAlertActive || isFinal60Sec
                        ? 'is-critical'
                        : isTwoMinWarning
                          ? 'is-warning'
                          : 'is-live';
                const trackTone = timerClosed ? 'is-closed' : isFinal30Sec ? 'is-critical' : isFinal2MinBar ? 'is-warning' : 'is-live';
                const mm = showPreEventClock
                  ? String(preEventMins).padStart(2, '0')
                  : timerClosed
                    ? '00'
                    : String(minutes).padStart(2, '0');
                const ss = showPreEventClock
                  ? String(preEventSecs).padStart(2, '0')
                  : timerClosed
                    ? '00'
                    : String(seconds).padStart(2, '0');
                const roundObjective = timerRound?.tagline || timerRound?.name || 'LIVE CHALLENGE TIMER';
                return (
                  <section
                    className="stage-split-view"
                    data-testid={state.activeView === 'standby' ? 'projector-standby' : 'projector-timer'}
                  >
                    <div className={`stage-split-left ${isFinal30Sec ? 'is-final-30' : ''}`}>
                      <div className="stage-timer-center">
                        <div
                          className={`stage-timer ${timerTone} ${isFinal30Sec ? 'is-final-30' : ''} ${isFinal10Sec ? 'is-final-10' : ''}`}
                          aria-label={showPreEventClock ? 'Pre-event countdown' : 'Round countdown'}
                        >
                          <span>{mm}</span>
                          <span className="stage-timer-colon">:</span>
                          <span>{ss}</span>
                        </div>
                        {showPreEventClock ? (
                          <p className="stage-timer-substatus">EVENT STARTING SOON · DOORS OPEN</p>
                        ) : !timerOpen ? (
                          timerClosed ? (
                            <p className="stage-timer-substatus">ROUND CLOSED — SUBMISSIONS LOCKED</p>
                          ) : (
                            <span className="stage-timer-ready-pill">READY</span>
                          )
                        ) : null}
                        {timerRound?.id === 4 && r4Brief?.update_released_at && r4Brief?.update_text && (
                          <div className="stage-body stage-twist-strip">
                            <b>BREAKING UPDATE:</b> {r4Brief.update_text}
                          </div>
                        )}
                      </div>

                      <div className="stage-timer-bottom">
                        <div className="stage-progress-card">
                          <div className="stage-progress-head">
                            <span className="stage-progress-label">{roundObjective}</span>
                            <strong className="stage-progress-count stage-tabular">
                              {state.timerSubmittedCount} / {teamsTotal} SUBMITTED
                            </strong>
                          </div>
                          <div className={`stage-progress-track ${trackTone} ${isFinal30Sec ? 'is-pulse' : ''}`}>
                            <span style={{ width: `${pctSubmitted}%` }} />
                          </div>
                        </div>
                      </div>
                    </div>

                    <aside className="stage-split-right" aria-label="Live standings panel">
                      <div className="stage-split-panel-head">
                        <span className="stage-split-panel-title">LIVE STANDINGS</span>
                        <span className="stage-split-panel-sub">
                          {state.hideStandings
                            ? 'LOCKED'
                            : board.length > 6
                              ? `TOP 6 OF ${board.length} TEAMS`
                              : `${board.length} TEAMS`}
                        </span>
                      </div>

                      {state.hideStandings ? (
                        <div className="stage-split-locked">
                          <strong>STANDINGS LOCKED</strong>
                          <p>Final round scores stay hidden until the stage reveal.</p>
                        </div>
                      ) : (
                        <div className="stage-split-list">
                          {board.slice(0, 6).map((team: any, idx: number) => {
                            const hasPoints = Number(team.score) > 0;
                            const rankLabel = String(idx + 1).padStart(2, '0');
                            const rankTier = hasPoints && team.rank <= 3 ? `rank-${team.rank}` : 'rank-neutral';
                            const isSubmitted = submittedTeamIds.has(team.id);
                            const isFlashing = Boolean(flashingTeamIds[String(team.id)]);
                            return (
                              <motion.div
                                key={team.id}
                                layout
                                transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                                className={`stage-split-row ${rankTier} ${isFlashing ? 'is-score-flash' : ''}`}
                              >
                                <span className={`stage-rank-pill ${rankTier} stage-tabular`}>
                                  {rankLabel}
                                </span>
                                <div className="stage-split-team">
                                  <strong title={team.name}>{team.name}</strong>
                                  {team.aheadOn && <span className="stage-tb-chip">TB R{team.aheadOn}</span>}
                                </div>
                                <span className={`stage-sub-pill ${isSubmitted ? 'is-submitted' : 'is-prompting'}`}>
                                  {isSubmitted ? 'SUBMITTED' : 'PROMPTING'}
                                </span>
                                <AnimatedScore value={team.score} className="stage-split-score stage-tabular" />
                              </motion.div>
                            );
                          })}
                          {!board.length && (
                            <div className="stage-split-locked">No teams registered yet.</div>
                          )}
                        </div>
                      )}
                    </aside>
                  </section>
                );
              })()}

              {state.activeView === 'closed' && (
                <section className="stage-suspense-view" data-testid="projector-closed">
                  <div className="stage-suspense-glow" aria-hidden="true" />
                  <div className="stage-broadcast-card">
                    <span className="stage-suspense-pill">
                      ROUND {String(state.closedRound?.id || '').padStart(2, '0')} CLOSED · AI JUDGE SCORING
                    </span>
                    <h1 className="stage-suspense-title">EVALUATING SUBMISSIONS</h1>
                    <p className="stage-suspense-subline stage-tabular">
                      {state.closedSubsTotal > 0
                        ? `${state.closedSubsScored} OF ${state.closedSubsTotal} SUBMISSIONS SCORED`
                        : 'SCORING ACROSS THE OFFICIAL RUBRIC'}
                    </p>
                    <div className="stage-pulse-track" aria-hidden="true">
                      <span
                        className="stage-pulse-fill"
                        style={state.closedSubsTotal > 0 ? { width: `${Math.max(12, Math.round((state.closedSubsScored / state.closedSubsTotal) * 100))}%`, animation: 'none' } : undefined}
                      />
                    </div>
                  </div>
                </section>
              )}

              {state.activeView === 'suspense' && (
                <section className="stage-suspense-view" data-testid="projector-suspense">
                  <div className="stage-suspense-glow" aria-hidden="true" />
                  <div className="stage-broadcast-card is-suspense">
                    <span className="stage-suspense-pill">FINAL SCORES LOCKED</span>
                    <h1 className="stage-suspense-title">CALCULATING CHAMPIONSHIP STANDINGS...</h1>
                    <p className="stage-suspense-subline">FINAL RESULTS &amp; TIE-BREAKS ON STAGE</p>
                    <div className="stage-pulse-track" aria-hidden="true">
                      <span className="stage-pulse-fill is-indeterminate" />
                    </div>
                  </div>
                </section>
              )}

              {state.activeView === 'leaderboard' && (
                <section className={`stage-board-view ${isDenseBoard ? 'is-dense' : ''}`} data-testid="projector-leaderboard">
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
                    {board.map((team: any, idx: number) => {
                      const hasPoints = Number(team.score) > 0;
                      const rankLabel = String(idx + 1).padStart(2, '0');
                      const rankTier = hasPoints && team.rank <= 3 ? `rank-${team.rank}` : 'rank-neutral';
                      const pct = Math.min(100, Math.max(0, (Number(team.score) / MAX_TOTAL) * 100));
                      const isFlashing = Boolean(flashingTeamIds[String(team.id)]);
                      return (
                        <motion.div
                          key={team.id}
                          layout
                          transition={{ type: 'spring', stiffness: 320, damping: 32 }}
                          className={`stage-board-row ${rankTier} ${isFlashing ? 'is-score-flash' : ''}`}
                        >
                          <div
                            className="stage-board-fill"
                            style={{ width: `${pct}%` }}
                            aria-hidden="true"
                          />
                          <div className="stage-rank stage-tabular">
                            <span className={`stage-rank-pill ${rankTier}`}>{rankLabel}</span>
                          </div>
                          <div className="stage-team-col">
                            <strong className="stage-row-name" title={team.name}>
                              {team.name}
                            </strong>
                            {team.aheadOn && (
                              <span className="stage-tb-chip">TB R{team.aheadOn}</span>
                            )}
                          </div>
                          {ROUNDS.map((r) => (
                            <div key={r.id} className={`stage-round-cell stage-tabular ${Number(team.rounds[r.id]) === 0 ? 'is-zero' : ''}`}>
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
        )}
      </div>
    </div>
  );
}

export default Stage;

