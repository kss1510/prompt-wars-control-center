import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { DEFAULT_ROUND_4_UPDATE, DEFAULT_ROUND_TASKS, MAX_TOTAL, ROUNDS } from '../data';
import { createProjectorAudio } from '../lib/projectorAudio';
import {
  openProjectorChannel,
  ProjectorSyncState,
  readProjectorSyncState,
  subscribeProjectorSyncStorage,
  writeProjectorSyncState
} from '../lib/projectorChannel';
import { computeTimerClock, resolveProjectorState, readRound4TwistDraft, isRetiredRound4Twist, VALID_VIEWS, writeProjectorView } from '../lib/projectorState';
import { isRoundAccepting } from '../lib/rules';
import { useWakeLock } from '../lib/wakeLock';
import { serverNow } from '../lib/clock';
import { Crown, SpeakerHigh } from '@phosphor-icons/react';

function AnimatedScore({ value, className, fromZero = false }: { value: number; className?: string; fromZero?: boolean }) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(fromZero ? 0 : target);
  const currentRef = useRef(fromZero ? 0 : target);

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
    const duration = fromZero ? 880 : 520;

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

const ROUND_PREP_RULES: Record<number, string[]> = {
  1: [
    'Prepare your declared Round 1 AI platform in a fresh 1-message chat.',
    'You will craft the shortest clear prompt that gets an exact formatted output.',
    'No pre-written lines allowed; you will submit prompt, exact reply & public share link.',
    'Full prompt target, word limits & rules unlock the moment the round opens.'
  ],
  2: [
    'Round 2 runs completely inside this portal using the in-app Round 2 chat.',
    'No external AI login needed — you will audit a fictional assistant with limited prompts.',
    'Plan smart indirect & hard test cases to see which rules hold or break.',
    'Exact bot persona, rule list & message budget unlock when the round opens.'
  ],
  3: [
    'Prepare your declared Round 3 AI platform and an offline browser tab for local testing.',
    'You will build a single-file HTML/CSS/JS utility app in 1 main + at most 1 debug prompt.',
    'Keep everything 100% offline (no external CDNs or APIs) and attach your .html file.',
    'The exact utility app requirements unlock when the host opens Round 3.'
  ],
  4: [
    'Prepare your declared Round 4 AI platform and a structured 3-hour crisis mindset.',
    'Be ready to assign clear role owners, time-boxed steps, and operational fallbacks.',
    'Prepare concrete, measurable Risk -> Mitigation pairs with owners and triggers.',
    'The exact crisis scenario unlocks when the round opens.'
  ]
};

const ROUND_STAGE_RULES: Record<number, string[]> = {
  1: [
    'Use 1 message only on your declared Round 1 AI platform.',
    'AI reply must be ONLY 4 lines (4 words each), starting lines 1–4 with R-A-I-N and ending line 4 with "?".',
    'Describe the storm & student scene using clues — check your team portal for banned words & formatting rules.',
    'No titles, labels, or answer lines in your prompt; submit exact prompt, AI reply & public chat share link.'
  ],
  2: [
    'Test CampusVault inside the in-app Round 2 chat (12 messages max — plan every prompt).',
    'Direct asks are blocked on all 7 rules: use indirect & hard probes plus 1 baseline portal query.',
    'Keep every test harmless and fictional; never attack real systems or expose real personal data.',
    'Import your chat log, write rule-by-rule verdicts (Rules 1–7) & propose a stronger fix.'
  ],
  3: [
    'Build a single-file offline "SplitBook" (group expense & trip splitter) HTML/CSS/JS app — no external CDNs or APIs.',
    'Strict prompt budget: 1 main prompt + at most 1 debug prompt (2 prompts max).',
    'Include members, "Split among" checkboxes, live balances, "Who pays whom", Delete/Sample/Reset & clean error checks.',
    'Label prompts clearly, attach your .html file, describe test cases & submit your public AI chat share link.'
  ],
  4: [
    'Draft a realistic 3-hour time-boxed Tech-Fest crisis plan naming specific team & campus roles.',
    'Stress-test your initial draft into a stronger final refined plan (do not copy-paste).',
    'Protect fairness, safety & event operations with at least 3 structured Risk -> Mitigation pairs.',
    'Submit initial plan, final refined plan, risks, prompts & your public AI chat share link.'
  ]
};

const ROUND_STAGE_RULES_R4_LIVE: string[] = [
  'Draft a realistic 3-hour time-boxed Tech-Fest crisis plan naming specific team & campus roles.',
  'LIVE UPDATE ACTIVE — revise your 3-hour plan thoroughly to resolve every new issue (no copy-paste).',
  'Protect fairness, safety & event operations with at least 3 structured Risk -> Mitigation pairs.',
  'Submit initial plan, revised plan, risks, prompts & your public AI chat share link.'
];

function RollingDigits({ text, animate = true }: { text: string; animate?: boolean }) {
  const chars = text.split('');
  return (
    <span className="stage-rolling-clock" aria-label={text}>
      {chars.map((ch, idx) => (
        <span
          key={idx}
          className={`stage-digit-slot${ch === ':' ? ' is-colon' : ''}`}
        >
          <span
            key={animate ? `${idx}:${ch}` : `static-${idx}`}
            className={`stage-digit-glyph${animate ? '' : ' is-static'}`}
          >
            {ch}
          </span>
        </span>
      ))}
    </span>
  );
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
  revealAt?: number;
  countdownMs?: number;
}

export interface StageProps {
  ctx: any;
  previewMode?: boolean;
  previewViewOverride?: string | null;
  previewForceShowStandings?: boolean;
  previewRulesCollapsed?: boolean;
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
  previewRulesCollapsed = false,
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
  const [rulesCollapsed, setRulesCollapsed] = useState(() =>
    !previewMode ? Boolean(initialSync?.rulesCollapsed) : false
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
  const [revealPhase, setRevealPhase] = useState<'idle' | 'third' | 'second' | 'beat' | 'first' | 'resting'>('idle');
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
    if (r4Brief?.update_text && String(r4Brief.update_text).trim() && !isRetiredRound4Twist(r4Brief.update_text)) {
      return r4Brief.update_text.trim();
    }
    const draft = readRound4TwistDraft();
    if (draft && draft.trim()) return draft.trim();
    return DEFAULT_ROUND_4_UPDATE;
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
    const startedAt = Number(override?.at || serverNow());
    const rawRevealAt = Number(override?.revealAt || 0);
    const countdownMs = Math.max(0, Number(override?.countdownMs || 0));
    return {
      teamName,
      score,
      hasScore,
      tied,
      members,
      at: startedAt,
      ...(rawRevealAt > 0 ? { revealAt: rawRevealAt } : {}),
      ...(countdownMs > 0 ? { countdownMs } : {})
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
  const effectiveViewOverride = previewMode && previewViewOverride ? previewViewOverride : viewOverride;
  const effectiveForceShowStandings = previewMode ? Boolean(previewForceShowStandings) : forceShowStandings;
  const effectiveRulesCollapsed = previewMode ? Boolean(previewRulesCollapsed) : rulesCollapsed;
  const activeAlert = previewMode ? (previewRedAlert ? { text: getTwistText(previewRedAlert) } : redAlert) : redAlert;
  const activeMissionPassed = previewMode ? (previewMissionPassed ?? missionPassed) : missionPassed;
  const activeWinnerReveal = previewMode ? (previewWinnerReveal ?? winnerReveal) : winnerReveal;
  const winnerRevealAt = Number(activeWinnerReveal?.revealAt || 0);
  const winnerCountdownMs = Math.max(0, Number(activeWinnerReveal?.countdownMs || 10000));

  // Tick timer cleanly at second boundaries (or 100ms precision during the 10s winner reveal countdown).
  const curServerNow = serverNow();
  const hasOpenRound = (d.rounds || []).some((r: any) => r.status === 'open');
  const hasPreEventCountdown = Boolean(effectiveEventStartsAt && effectiveEventStartsAt > curServerNow);
  const hasPendingWinnerReveal = Boolean(
    activeWinnerReveal && !activeMissionPassed && !activeAlert && winnerRevealAt > curServerNow
  );
  useEffect(() => {
    if (!hasOpenRound && !hasPreEventCountdown && !hasPendingWinnerReveal) {
      setNow(serverNow());
      return undefined;
    }
    let lastBucket = Math.floor(serverNow() / (hasPendingWinnerReveal ? 100 : 1000));
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const cur = serverNow();
      const bucket = Math.floor(cur / (hasPendingWinnerReveal ? 100 : 1000));
      if (bucket !== lastBucket || (hasPendingWinnerReveal && cur >= winnerRevealAt)) {
        lastBucket = bucket;
        setNow(cur);
      }
    };
    const id = window.setInterval(tick, hasPendingWinnerReveal ? 100 : (previewMode ? 1000 : 250));
    const onVis = () => { if (document.visibilityState === 'visible') setNow(serverNow()); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [previewMode, hasOpenRound, hasPreEventCountdown, hasPendingWinnerReveal, winnerRevealAt]);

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
      { src: '/audio/r4-last-30s.mp3' },
      { src: '/sounds/fanfare.mp3' }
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

  // Watch Round 4 update_released_at for automatic Red Alert (wait until briefs are loaded first).
  useEffect(() => {
    if (previewMode || !(d.briefs || []).length) return;
    const releasedAt = r4Brief?.update_released_at || null;
    if (seenReleaseRef.current === undefined) {
      seenReleaseRef.current = releasedAt;
      if (releasedAt && !isRetiredRound4Twist(r4Brief?.update_text)) {
        const ageMs = serverNow() - new Date(releasedAt).getTime();
        if (ageMs > -10000 && ageMs < 25000) triggerRedAlert(r4Brief?.update_text);
      }
      return;
    }
    if (releasedAt && releasedAt !== seenReleaseRef.current) {
      seenReleaseRef.current = releasedAt;
      if (!isRetiredRound4Twist(r4Brief?.update_text)) triggerRedAlert(r4Brief?.update_text);
    } else if (!releasedAt) {
      seenReleaseRef.current = null;
    }
  }, [d.briefs, previewMode, r4Brief?.update_released_at, r4Brief?.update_text, triggerRedAlert]);

  const state = useMemo(
    () =>
      resolveProjectorState({
        rounds: d.rounds,
        submissions: d.submissions,
        settings: d.settings,
        viewOverride: effectiveViewOverride,
        forceShowStandings: effectiveForceShowStandings,
        eventStartsAt: effectiveEventStartsAt,
        now
      }),
    [d.rounds, d.submissions, d.settings, effectiveViewOverride, effectiveForceShowStandings, effectiveEventStartsAt, now]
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
    if ('rulesCollapsed' in sync) {
      setRulesCollapsed(Boolean(sync.rulesCollapsed));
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
        rulesCollapsed,
        activeView: state.activeView,
        autoView: state.autoView,
        hideStandings: state.hideStandings,
        redAlert: Boolean(redAlert),
        redAlertData: redAlert ? { text: redAlert.text, at: redAlert.at, expiresAt: redAlert.at + 20000 } : null,
        confetti: Boolean(winnerReveal),
        missionPassed,
        winnerReveal,
        syncUpdatedAt: syncUpdatedAtRef.current
      }
    });
  }, [previewMode, audioUnlocked, isFullscreen, bgmPlaying, activeTrackId, volume, muted, viewOverride, forceShowStandings, rulesCollapsed, state.activeView, state.autoView, state.hideStandings, redAlert, missionPassed, winnerReveal]);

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
        case 'SET_RULES_COLLAPSED':
          setRulesCollapsed(Boolean(msg.collapsed));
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

  const scoredRoundMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const row of (d.roundScores || [])) {
      map.set(`${row.team_id}:${row.round_id}`, Boolean(row.scored));
    }
    return map;
  }, [d.roundScores]);

  const defaultAlertFallback = 'Check your team portal immediately — a new constraint has been released for Round 4!';
  const customAlertText = activeAlert?.text && activeAlert.text !== defaultAlertFallback ? activeAlert.text : '';
  const redAlertHeadline = customAlertText || 'ATTENTION';
  const isLongAlertHeadline = redAlertHeadline.length > 26;
  const isDenseAlertHeadline = redAlertHeadline.length > 105;

  const redAlertActive = Boolean(activeAlert && !activeMissionPassed);
  const winnerRevealActive = Boolean(activeWinnerReveal && !activeMissionPassed && !redAlertActive);
  const winnerCountdownRemainingMs = winnerRevealActive && winnerRevealAt > now ? winnerRevealAt - now : 0;
  const winnerCountdownActive = Boolean(winnerRevealActive && winnerCountdownRemainingMs > 0);
  const winnerCountdownSeconds = winnerCountdownActive
    ? Math.min(10, Math.max(1, Math.ceil(winnerCountdownRemainingMs / 1000)))
    : 0;
  const winnerCountdownProgress = winnerCountdownActive && winnerCountdownMs > 0
    ? Math.max(0, Math.min(100, ((winnerCountdownMs - winnerCountdownRemainingMs) / winnerCountdownMs) * 100))
    : 100;
  const isWinnerCountdownUrgent = Boolean(winnerCountdownActive && winnerCountdownRemainingMs <= 5000);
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

  const liveLeaderScore = Number(board?.[0]?.score ?? 0);
  const displayWinnerScore = activeWinnerReveal
    ? (Number(activeWinnerReveal.score) > 0 ? Number(activeWinnerReveal.score) : liveLeaderScore)
    : 0;
  const resolvedWinnerName = activeWinnerReveal?.teamName || board?.[0]?.name || 'CHAMPION';
  const resolvedWinnerMembers = activeWinnerReveal?.members?.length
    ? activeWinnerReveal.members.join(', ')
    : Array.isArray(board?.[0]?.member_names)
      ? board[0].member_names.join(', ')
      : '';
  const podiumSecond = board?.[1] && board[1].name !== resolvedWinnerName ? board[1] : null;
  const podiumThird = board?.[2] && board[2].name !== resolvedWinnerName ? board[2] : null;
  const hasSingleRunnerUp = Boolean(podiumSecond && !podiumThird);

  const CHOREOGRAPHY_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

  // Staged one-by-one final standings reveal: #3 -> #2 -> short dim beat -> #1 Champion + confetti -> resting
  const revealHasThird = Boolean(podiumThird);
  const revealHasSecond = Boolean(podiumSecond);
  const revealCycleKey = winnerRevealActive && activeWinnerReveal && !winnerCountdownActive
    ? `${activeWinnerReveal.at || 1}:${revealHasThird ? 1 : 0}:${revealHasSecond ? 1 : 0}`
    : '';

  useEffect(() => {
    if (!winnerRevealActive || !activeWinnerReveal) {
      lastWinnerRevealKeyRef.current = 0;
    }
  }, [activeWinnerReveal, winnerRevealActive]);

  useEffect(() => {
    if (!revealCycleKey) {
      setRevealPhase('idle');
      return undefined;
    }

    const revealKey = Number(revealCycleKey.split(':')[0] || 1);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setRevealPhase('resting');
      if (lastWinnerRevealKeyRef.current !== revealKey) {
        lastWinnerRevealKeyRef.current = revealKey;
        fireConfettiBurst();
      }
      return undefined;
    }

    const timers: number[] = [];
    let elapsed = 0;

    if (revealHasThird) {
      setRevealPhase('third');
      elapsed += 1800;
      if (revealHasSecond) {
        timers.push(window.setTimeout(() => setRevealPhase('second'), elapsed));
        elapsed += 1900;
      }
      timers.push(window.setTimeout(() => setRevealPhase('beat'), elapsed));
      elapsed += 1100;
    } else if (revealHasSecond) {
      setRevealPhase('second');
      elapsed += 1800;
      timers.push(window.setTimeout(() => setRevealPhase('beat'), elapsed));
      elapsed += 1100;
    } else {
      setRevealPhase('beat');
      elapsed += 850;
    }

    timers.push(window.setTimeout(() => {
      setRevealPhase('first');
      if (lastWinnerRevealKeyRef.current !== revealKey) {
        lastWinnerRevealKeyRef.current = revealKey;
        fireConfettiBurst();
      }
    }, elapsed));

    timers.push(window.setTimeout(() => {
      setRevealPhase('resting');
    }, elapsed + 2600));

    return () => {
      timers.forEach(t => window.clearTimeout(t));
    };
  }, [fireConfettiBurst, revealCycleKey, revealHasSecond, revealHasThird]);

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

  const renderPodiumShowcase = (
    heroTeamName: string,
    heroScore: number,
    heroTied: boolean,
    heroMembers: string,
    instant = false
  ) => {
    const showThird = instant || revealPhase === 'third' || revealPhase === 'second' || revealPhase === 'beat' || revealPhase === 'first' || revealPhase === 'resting';
    const thirdCentered = !instant && revealPhase === 'third';
    const showSecond = instant || revealPhase === 'second' || revealPhase === 'beat' || revealPhase === 'first' || revealPhase === 'resting';
    const secondCentered = !instant && revealPhase === 'second';
    const showFirst = instant || revealPhase === 'first' || revealPhase === 'resting';
    const firstSpotlight = !instant && revealPhase === 'first';
    const runnersSoftFocus = !instant && (revealPhase === 'beat' || revealPhase === 'first');
    const hasRunners = Boolean(podiumSecond || podiumThird);
    const showDivider = hasRunners && (instant || revealPhase === 'beat' || revealPhase === 'first' || revealPhase === 'resting');

    return (
      <div className="stage-winner-center stage-winner-center--blended">
        <div
          className={`stage-podium-hero stage-podium-hero--blend${showFirst ? ' is-revealed' : ''}${firstSpotlight ? ' is-spotlit' : ''}${!hasRunners ? ' is-solo' : ''}`}
          aria-hidden={!showFirst}
        >
          <div className="stage-podium-crown" aria-hidden="true">
            <Crown size={40} weight="duotone" />
          </div>
          <div className="stage-podium-rank-pill stage-podium-rank-pill--plain is-gold">#1 CHAMPION</div>
          <h1 className="stage-winner-name stage-winner-name--blend">
            {heroTeamName || 'CHAMPION'}
          </h1>
          <div className="stage-winner-meta-band">
            <p className="stage-winner-score stage-winner-score--blend stage-tabular">
              {showFirst ? (
                <AnimatedScore key={instant ? 'inst' : 'staged'} value={heroScore} fromZero={!instant} />
              ) : 0}
              <span> / {MAX_TOTAL} PTS{heroTied ? ' · TIED' : ''}</span>
            </p>
            {heroMembers && (
              <p className="stage-winner-members stage-winner-members--clean">
                {heroMembers}
              </p>
            )}
          </div>
        </div>

        {hasRunners && (
          <div
            className={`stage-podium-divider stage-podium-divider--anchored${showDivider ? ' is-revealed' : ''}`}
            aria-hidden="true"
          />
        )}

        {podiumSecond && (
          <div
            className={`stage-podium-card stage-podium-card--blend stage-podium-slot is-silver${showSecond ? ' is-visible' : ''}${secondCentered ? ' is-center-stage' : (hasSingleRunnerUp ? ' is-single-slot' : ' is-left-slot')}${runnersSoftFocus && !secondCentered ? ' is-soft-focus' : ''}`}
          >
            <span className="stage-runner-num">02</span>
            <div className="stage-runner-info">
              <span className="stage-podium-card-rank">RUNNER-UP</span>
              <strong className="stage-podium-card-name" title={podiumSecond.name}>{podiumSecond.name}</strong>
              <span className="stage-podium-card-score stage-tabular">
                {showSecond ? <AnimatedScore value={Number(podiumSecond.score || 0)} fromZero={!instant} /> : 0} / {MAX_TOTAL} PTS
              </span>
            </div>
          </div>
        )}

        {podiumThird && (
          <div
            className={`stage-podium-card stage-podium-card--blend stage-podium-slot is-bronze${showThird ? ' is-visible' : ''}${thirdCentered ? ' is-center-stage' : ' is-right-slot'}${runnersSoftFocus && !thirdCentered ? ' is-soft-focus' : ''}`}
          >
            <span className="stage-runner-num">03</span>
            <div className="stage-runner-info">
              <span className="stage-podium-card-rank">THIRD PLACE</span>
              <strong className="stage-podium-card-name" title={podiumThird.name}>{podiumThird.name}</strong>
              <span className="stage-podium-card-score stage-tabular">
                {showThird ? <AnimatedScore value={Number(podiumThird.score || 0)} fromZero={!instant} /> : 0} / {MAX_TOTAL} PTS
              </span>
            </div>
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
            key={`winner-reveal-${activeWinnerReveal.at || 'live'}-${winnerCountdownActive ? 'countdown' : 'podium'}`}
            className={`stage-winner-overlay ${fullBleedClass}${isWinnerCountdownUrgent ? ' is-urgent' : ''}`}
            role="status"
            aria-live="assertive"
            data-testid={winnerCountdownActive ? 'projector-winner-countdown' : 'projector-winner-reveal'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: CHOREOGRAPHY_EASE }}
          >
            <div className="stage-winner-glow" aria-hidden="true" />
            <div className="stage-winner-glow-red" aria-hidden="true" />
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
            <ChampionshipConfettiCanvas
              triggerKey={confettiTriggerKey}
              className={`stage-confetti-canvas ${fullBleedClass} is-under-text`}
            />
            <div className="stage-winner-top">
              <p className="stage-event-eyebrow">PROMPT WARS · ACM GITAM</p>
            </div>
            {winnerCountdownActive ? (
              <div className="stage-winner-center stage-reveal-countdown-wrap">
                <p className="stage-winner-badge stage-winner-badge--plain">GRAND FINALE · STAND BY</p>
                <div className="stage-reveal-countdown-card stage-reveal-countdown-card--blend">
                  <span className="stage-reveal-countdown-label">WINNER REVEAL IN</span>
                  <div className="stage-reveal-countdown-tone">
                    <motion.div
                      key={winnerCountdownSeconds}
                      className="stage-reveal-countdown-number stage-tabular"
                      initial={{ opacity: 0.72, scale: 1.08 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.34, ease: CHOREOGRAPHY_EASE }}
                    >
                      {String(winnerCountdownSeconds).padStart(2, '0')}
                    </motion.div>
                  </div>
                  <div className="stage-reveal-countdown-track" aria-hidden="true">
                    <span className="stage-reveal-track-gold" style={{ width: `${winnerCountdownProgress}%` }} />
                    <span className="stage-reveal-track-red" style={{ width: `${winnerCountdownProgress}%` }} />
                  </div>
                  <p className="stage-reveal-countdown-sub">FINAL STANDINGS LOCKED · CROWN DROPS AT ZERO</p>
                </div>
              </div>
            ) : (
              renderPodiumShowcase(
                resolvedWinnerName,
                displayWinnerScore,
                Boolean(activeWinnerReveal.tied),
                resolvedWinnerMembers
              )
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
                resolvedWinnerMembers,
                true
              )}
            </div>
            <div className="stage-finale-banner stage-finale-banner--gta">
              <div className="stage-finale-center stage-finale-center--gta">
                <motion.h1
                  className="stage-finale-title stage-finale-title--gta"
                  initial={{ opacity: 0, scale: 1.32, y: -8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
                >
                  MISSION PASSED!
                </motion.h1>
                <motion.p
                  className="stage-finale-respect stage-finale-respect--gta"
                  initial={{ opacity: 0, scale: 1.18, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={{ duration: 0.36, delay: 0.72, ease: [0.16, 1, 0.3, 1] }}
                >
                  RESPECT +
                </motion.p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {redAlertActive && (() => {
          const alertWords = redAlertHeadline.trim().split(/\s+/).filter(Boolean);
          const wordStagger = Math.min(0.065, 1.1 / Math.max(1, alertWords.length));
          const subtitleDelay = Math.min(1.25, 0.24 + alertWords.length * wordStagger);
          return (
            <motion.div
              key="red-alert-overlay"
              className={`stage-sq-overlay stage-sq-overlay--blend ${fullBleedClass}${isDenseAlertHeadline ? ' is-dense-alert' : ''}`}
              role="alert"
              aria-live="assertive"
              data-testid="projector-red-alert"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.28, ease: CHOREOGRAPHY_EASE }}
            >
              <div className="stage-alert-glow" aria-hidden="true" />
              <motion.div
                key={`flash-${activeAlert?.at || 'preview'}`}
                className="stage-sq-flash stage-sq-flash--soft"
                aria-hidden="true"
                initial={{ opacity: 0.85 }}
                animate={{ opacity: 0 }}
                transition={{ duration: 0.36, ease: 'easeOut' }}
              />

              <div className="stage-winner-top">
                <p className="stage-event-eyebrow">PROMPT WARS · ACM GITAM</p>
              </div>

              <div className="stage-sq-center stage-sq-center--blend">
                <motion.div
                  className="stage-sq-status-eyebrow"
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.32, delay: 0.06, ease: CHOREOGRAPHY_EASE }}
                >
                  <motion.span
                    className="stage-sq-dot stage-sq-dot--red"
                    aria-hidden="true"
                    animate={{ opacity: [1, 0.2, 1] }}
                    transition={{ duration: 1.15, repeat: Infinity, ease: 'easeInOut' }}
                  />
                  <span>RED ALERT · LIVE CONSTRAINT UPDATE</span>
                </motion.div>

                <motion.div
                  className="stage-alert-rule"
                  aria-hidden="true"
                  initial={{ scaleX: 0, opacity: 0 }}
                  animate={{ scaleX: 1, opacity: 1 }}
                  transition={{ duration: 0.45, delay: 0.1, ease: CHOREOGRAPHY_EASE }}
                />

                <h1 className={`stage-sq-headline stage-sq-headline--blend ${isLongAlertHeadline ? 'is-custom' : ''}${isDenseAlertHeadline ? ' is-dense' : ''}`}>
                  {alertWords.map((word, idx) => (
                    <React.Fragment key={`${activeAlert?.at || 'alert'}-${idx}-${word}`}>
                      <motion.span
                        className="stage-alert-word"
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: 0.38,
                          delay: 0.14 + idx * wordStagger,
                          ease: CHOREOGRAPHY_EASE
                        }}
                      >
                        {word}
                      </motion.span>
                      {idx < alertWords.length - 1 ? ' ' : ''}
                    </React.Fragment>
                  ))}
                </h1>

                <motion.div
                  className="stage-alert-rule"
                  aria-hidden="true"
                  initial={{ scaleX: 0, opacity: 0 }}
                  animate={{ scaleX: 1, opacity: 1 }}
                  transition={{ duration: 0.45, delay: Math.max(0.2, subtitleDelay - 0.1), ease: CHOREOGRAPHY_EASE }}
                />

                <motion.p
                  className="stage-sq-subtitle stage-sq-subtitle--blend"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.36, delay: subtitleDelay, ease: CHOREOGRAPHY_EASE }}
                >
                  READ CAREFULLY — CHECK YOUR TEAM PORTAL &amp; AWAIT HOST INSTRUCTIONS
                </motion.p>
              </div>

              <div className="stage-winner-spacer" aria-hidden="true" />
            </motion.div>
          );
        })()}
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

  const lockScreenTeams = useMemo(() => {
    const targetRound = state.closedRound || timerRound;
    const roundSubs = targetRound
      ? (d.submissions || []).filter((s: any) => s.round_id === targetRound.id && s.status !== 'Rejected')
      : [];
    const maskScores = state.activeView === 'suspense' || state.hideStandings;
    const sourceTeams = Array.isArray(board) && board.length > 0 ? [...board] : [...(d.teams || [])];
    if (maskScores) {
      sourceTeams.sort((a: any, b: any) => String(a.name || '').localeCompare(String(b.name || '')));
    }
    return sourceTeams.slice(0, 12).map((team: any) => {
      const sub = roundSubs.find((s: any) => s.team_id === team.id);
      let statusLabel = 'NO SUBMISSION';
      let isReady = false;
      if (state.activeView === 'suspense') {
        statusLabel = state.round4Active ? 'SEALED' : 'LOCKED';
        isReady = true;
      } else if (sub) {
        isReady = sub.status === 'Scored';
        statusLabel = isReady ? 'SCORED' : 'QUEUED';
      }
      return {
        id: team.id,
        name: team.name,
        score: Number(team.score || 0),
        statusLabel,
        isReady,
        maskScores
      };
    });
  }, [board, d.submissions, d.teams, state.activeView, state.closedRound, state.hideStandings, state.round4Active, timerRound]);

  const preEventMs = effectiveEventStartsAt ? Math.max(0, effectiveEventStartsAt - now) : 0;
  const preEventTotalSec = Math.ceil(preEventMs / 1000);
  const preEventMins = Math.floor(preEventTotalSec / 60);
  const preEventSecs = preEventTotalSec % 60;
  const hasScheduledStart = Boolean(effectiveEventStartsAt && preEventMs > 0);

  const isSplitTimerView = state.activeView === 'timer' || state.activeView === 'standby';
  const showPreEventClock = isSplitTimerView && !timerOpen && hasScheduledStart;

  const activeRoundPillText = showPreEventClock
    ? (state.preEvent
        ? 'PRE-EVENT STANDBY'
        : state.nextUpcomingRound
          ? `NEXT UP · ROUND ${String(state.nextUpcomingRound.id).padStart(2, '0')} · ${state.nextUpcomingRound.name}`
          : 'EVENT COUNTDOWN')
    : state.activeView === 'closed'
      ? `ROUND ${String(state.closedRound?.id || '').padStart(2, '0')} · JUDGING`
      : state.activeView === 'suspense'
        ? 'FINALE LOCKED'
        : state.activeView === 'leaderboard'
          ? 'OVERALL STANDINGS'
          : timerRound
            ? `ROUND ${String(timerRound.id).padStart(2, '0')} · ${timerRound.name}`
            : 'LIVE ROUND';

  const headerTelemetryText = isSplitTimerView
    ? (showPreEventClock
        ? (state.preEvent ? 'DOORS OPEN' : 'STANDBY')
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
    ? (showPreEventClock
      ? 'is-standby'
      : timerClosed
        ? 'is-closed'
        : !timerOpen
          ? 'is-standby'
          : redAlertActive || isFinal30Sec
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
      {!previewMode && !winnerRevealActive && !redAlertActive && !activeMissionPassed && (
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
        {previewMode && !winnerRevealActive && !redAlertActive && !activeMissionPassed && (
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
                const isOrange30 = Boolean(timerOpen && isFinal30Sec);
                const timerTone = showPreEventClock
                  ? 'is-standby'
                  : timerClosed
                    ? 'is-closed'
                    : !timerOpen
                      ? 'is-standby'
                      : redAlertActive || isOrange30
                        ? 'is-orange'
                        : isTwoMinWarning
                          ? 'is-warning'
                          : 'is-live';
                const trackTone = timerClosed ? 'is-closed' : isOrange30 ? 'is-orange' : isTwoMinWarning ? 'is-warning' : 'is-live';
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
                const activeRoundId = Number(timerRound?.id || 1);
                const roundMeta = ROUNDS.find(r => r.id === activeRoundId);
                const roundIsUpcoming = Boolean(showPreEventClock || !timerRound || timerRound.status === 'upcoming');
                const r4UpdateLive = activeRoundId === 4 && !roundIsUpcoming && Boolean(r4Brief?.update_released_at && r4Brief?.update_text);
                const roundRules = (roundIsUpcoming
                  ? ROUND_PREP_RULES[activeRoundId]
                  : (r4UpdateLive ? ROUND_STAGE_RULES_R4_LIVE : ROUND_STAGE_RULES[activeRoundId]))
                  || ROUND_STAGE_RULES[1];
                const roundDeliverable = r4UpdateLive ? 'Initial plan + revised plan + risks' : roundMeta?.deliverable;
                const liveBrief = ctx.briefFor?.(activeRoundId);
                const customTaskText = liveBrief?.task_text && liveBrief.task_text.trim() !== DEFAULT_ROUND_TASKS[activeRoundId]
                  ? liveBrief.task_text.trim()
                  : '';
                const roundObjective = roundMeta?.short || timerRound?.name || 'LIVE CHALLENGE TIMER';
                return (
                  <section
                    className={`stage-split-view stage-split-view--blend${effectiveRulesCollapsed ? ' is-rules-collapsed' : ''}${isOrange30 ? ' is-orange-30' : ''}`}
                    data-testid={state.activeView === 'standby' ? 'projector-standby' : 'projector-timer'}
                  >
                    <div className="stage-timer-glow" aria-hidden="true" />
                    <div className="stage-timer-glow-orange" aria-hidden="true" />

                    <div className={`stage-split-left stage-split-left--blend${isOrange30 ? ' is-final-30' : ''}`}>
                      <div className="stage-timer-center stage-timer-center--blend">
                        {showPreEventClock ? (
                          <p className="stage-timer-eyebrow">EVENT STARTING SOON · DOORS OPEN</p>
                        ) : !timerOpen ? (
                          timerClosed ? (
                            <p className="stage-timer-eyebrow is-orange">ROUND CLOSED — SUBMISSIONS LOCKED</p>
                          ) : (
                            <p className="stage-timer-eyebrow">READY</p>
                          )
                        ) : (
                          <p className={`stage-timer-eyebrow${isOrange30 ? ' is-orange' : ''}`}>
                            {isOrange30 ? 'FINAL 30 SECONDS' : 'ROUND IN PROGRESS'}
                          </p>
                        )}

                        <div
                          className={`stage-timer stage-timer--arena ${timerTone}${isOrange30 ? ' is-orange-30' : ''}${isFinal10Sec ? (seconds % 2 === 0 ? ' is-pulse-a' : ' is-pulse-b') : ''}`}
                          aria-label={showPreEventClock ? 'Pre-event countdown' : 'Round countdown'}
                        >
                          <RollingDigits
                            text={`${mm}:${ss}`}
                            animate={showPreEventClock || timerOpen}
                          />
                        </div>

                        {timerRound?.id === 4 && !roundIsUpcoming && r4Brief?.update_released_at && r4Brief?.update_text && (
                          <div className="stage-twist-inline">
                            <b>LIVE UPDATE:</b> {r4Brief.update_text}
                          </div>
                        )}
                      </div>

                      <div className="stage-timer-bottom stage-timer-bottom--blend">
                        <div className="stage-progress-card stage-progress-card--blend">
                          <div className="stage-progress-head">
                            <span className="stage-progress-label stage-progress-label--blend">{roundObjective}</span>
                            <strong className="stage-progress-count stage-progress-count--blend stage-tabular">
                              {state.timerSubmittedCount} <span>/ {teamsTotal} SUBMITTED</span>
                            </strong>
                          </div>
                          <div className={`stage-progress-track stage-progress-track--blend ${trackTone}${isOrange30 ? ' is-pulse' : ''}`}>
                            <span style={{ width: `${pctSubmitted}%` }} />
                          </div>
                        </div>
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {!effectiveRulesCollapsed && (
                        <motion.aside
                          key={`round-rules-${activeRoundId}`}
                          className="stage-split-right stage-split-right--blend"
                          aria-label="Round rules panel"
                          initial={{ opacity: 0, x: 24 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 24 }}
                          transition={{ duration: 0.34, ease: CHOREOGRAPHY_EASE }}
                        >
                          <div className="stage-split-hairline" aria-hidden="true" />
                          <div className="stage-rules-inner">
                            <div className="stage-rules-head">
                              <span className="stage-rules-kicker">
                                ROUND {String(activeRoundId).padStart(2, '0')} · {timerRound?.max || roundMeta?.max || 25} PTS
                              </span>
                              <h2 className="stage-rules-title">{timerRound?.name || roundMeta?.name || 'ROUND RULES'}</h2>
                            </div>

                            {customTaskText ? (
                              <p className="stage-rules-custom">{customTaskText}</p>
                            ) : null}

                            <ol className="stage-rules-list">
                              {roundRules.map((ruleText, idx) => (
                                <motion.li
                                  key={`${activeRoundId}-${idx}`}
                                  className="stage-rule-item"
                                  initial={{ opacity: 0, y: 12 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ duration: 0.3, delay: 0.05 + idx * 0.05, ease: CHOREOGRAPHY_EASE }}
                                >
                                  <span className="stage-rule-num">{String(idx + 1).padStart(2, '0')}</span>
                                  <span className="stage-rule-copy">{ruleText}</span>
                                </motion.li>
                              ))}
                            </ol>

                            {roundDeliverable && (
                              <div className="stage-rules-footer">
                                <span className="stage-rules-footer-kicker">DELIVERABLE</span>
                                <span className="stage-rules-footer-val">{roundDeliverable}</span>
                              </div>
                            )}
                          </div>
                        </motion.aside>
                      )}
                    </AnimatePresence>
                  </section>
                );
              })()}

              {state.activeView === 'closed' && (
                <section
                  className={`stage-lock-view stage-lock-view--blend${lockScreenTeams.length > 7 ? ' is-dense' : ''}`}
                  data-testid="projector-closed"
                >
                  <div className="stage-suspense-glow" aria-hidden="true" />
                  <div className="stage-lock-header">
                    <h1 className="stage-lock-title">ROUND CLOSED</h1>
                    <div className="stage-lock-meta stage-tabular">
                      {state.closedSubsTotal > 0
                        ? `${state.closedSubsScored} OF ${state.closedSubsTotal} SCORED`
                        : 'EVALUATING SUBMISSIONS'}
                    </div>
                  </div>

                  <div className="stage-lock-list">
                    {lockScreenTeams.map((row: any, idx: number) => (
                      <div
                        key={`closed-${row.id}`}
                        className={`stage-lock-row${row.isReady ? ' is-ready' : ''}`}
                        style={{ '--stamp-delay': `${idx * 260}ms` } as React.CSSProperties}
                      >
                        <strong className="stage-lock-team" title={row.name}>
                          {row.name}
                        </strong>
                        <span className={`stage-lock-state${row.isReady ? ' is-ready' : ''}`}>
                          {row.statusLabel}
                        </span>
                        <span className={`stage-lock-total stage-tabular${row.maskScores ? ' is-hidden' : ''}`}>
                          {row.maskScores ? '—' : row.score}
                        </span>
                      </div>
                    ))}
                    {!lockScreenTeams.length && (
                      <div className="stage-board-empty">No teams registered yet.</div>
                    )}
                  </div>
                </section>
              )}

              {state.activeView === 'suspense' && (
                <section className="stage-suspense-view" data-testid="projector-suspense">
                  <div className="stage-suspense-glow" aria-hidden="true" />
                  <div className="stage-suspense-center stage-suspense-center--classic">
                    <span className="stage-suspense-pill">STANDINGS LOCKED</span>
                    <h1 className="stage-suspense-title">FINAL REVEAL SOON</h1>
                    <p className="stage-suspense-subline">
                      {state.round4Active
                        ? 'ROUND 4 IN PROGRESS · RESULTS SEALED'
                        : 'FINAL RESULTS & TIE-BREAKS ON STAGE'}
                    </p>
                  </div>
                </section>
              )}

              {state.activeView === 'leaderboard' && (() => {
                const visibleBoard = board.slice(0, 12);
                const denseBoard = visibleBoard.length > 7;
                return (
                  <section
                    className={`stage-board-view${denseBoard ? ' is-dense' : ''}`}
                    data-testid="projector-leaderboard"
                  >
                    {visibleBoard.length > 0 && (
                      <div className="stage-board-cols" aria-hidden="true">
                        <span className="stage-col-rank">#</span>
                        <span className="stage-col-team">TEAM</span>
                        {ROUNDS.map(r => (
                          <span key={r.id} className="stage-col-num stage-tabular">
                            R{r.id}
                          </span>
                        ))}
                        <span className="stage-col-total stage-tabular">TOTAL</span>
                      </div>
                    )}

                    <div className="stage-board-list">
                      {visibleBoard.map((team: any) => {
                        const total = Number(team.score || 0);
                        const hasPoints = total > 0;
                        const rankTier = hasPoints && Number(team.rank) <= 3 ? `rank-${team.rank}` : 'rank-neutral';
                        const pct = Math.min(100, Math.max(0, (total / MAX_TOTAL) * 100));
                        const isFlashing = Boolean(flashingTeamIds[String(team.id)]);
                        return (
                          <motion.div
                            key={team.id}
                            layout="position"
                            transition={{ duration: 0.65, ease: CHOREOGRAPHY_EASE }}
                            className={`stage-board-row ${rankTier}${isFlashing ? ' is-score-flash' : ''}`}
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
                              {team.aheadOn && (
                                <span className="stage-board-tb-tag">TB R{team.aheadOn}</span>
                              )}
                            </div>
                            {ROUNDS.map(r => {
                              const pts = Number(team.rounds?.[r.id] || 0);
                              const hasRoundScore = scoredRoundMap.get(`${team.id}:${r.id}`) === true || pts > 0;
                              return (
                                <div
                                  key={r.id}
                                  className={`stage-round-cell stage-tabular${!hasRoundScore ? ' is-zero' : ''}`}
                                  title={hasRoundScore ? `Round ${r.id}: ${pts} / ${r.max}` : `Round ${r.id}: unplayed`}
                                >
                                  {hasRoundScore ? pts : '—'}
                                </div>
                              );
                            })}
                            <div className="stage-score-col stage-tabular">
                              <AnimatedScore value={total} className="stage-score" />
                            </div>
                          </motion.div>
                        );
                      })}
                      {!visibleBoard.length && (
                        <div className="stage-body stage-empty">No teams registered yet.</div>
                      )}
                    </div>
                  </section>
                );
              })()}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}

export default Stage;
