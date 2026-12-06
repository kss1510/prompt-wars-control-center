import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ROUNDS } from '../data';
import { LimelightNav } from '../components/ui/LimelightNav';
import { Stage } from '../components/Stage';
import { createProjectorAudio } from '../lib/projectorAudio';
import {
  openProjectorChannel,
  readProjectorSyncState,
  subscribeProjectorSyncStorage,
  writeProjectorSyncState
} from '../lib/projectorChannel';
import { computeTimerClock, resolveProjectorState, ROUND_4_DRAFT_KEY } from '../lib/projectorState';
import { isRoundAccepting, isRoundClosed } from '../lib/rules';
import { serverNow } from '../lib/clock';
import {
  ArrowCounterClockwise,
  ClockCountdown,
  Crown,
  Eye,
  EyeSlash,
  Heartbeat,
  MusicNotes,
  PauseCircle,
  Play,
  Plus,
  ProjectorScreenChart,
  Ranking,
  Siren,
  Sparkle,
  SpeakerHigh,
  SpeakerSlash,
  Stop,
  Trophy,
  Waveform,
  X
} from '@phosphor-icons/react';

const VIEW_MODES = [
  { id: 'auto', label: 'Auto', Icon: Sparkle },
  { id: 'timer', label: 'Timer', Icon: ClockCountdown },
  { id: 'leaderboard', label: 'Leaderboard', Icon: Ranking },
  { id: 'suspense', label: 'Suspense', Icon: EyeSlash }
];

function EqualizerBars() {
  return (
    <span className="pc-eq" aria-hidden="true">
      <span className="pc-eq-bar" />
      <span className="pc-eq-bar" />
      <span className="pc-eq-bar" />
    </span>
  );
}

function formatTimer(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeRemainingMs(round, at) {
  if (!round) return 0;
  if (isRoundAccepting(round, at) && round.closes_at) {
    return Math.max(0, new Date(round.closes_at).getTime() - at);
  }
  if (isRoundClosed(round, at)) return 0;
  return (round.duration_minutes || 0) * 60000;
}

/** Isolated 1Hz countdown clock when a round is active/visible so ticking does not re-render inputs in ProjectorControl. */
function SyncedClock({ round }) {
  const [now, setNow] = useState(() => serverNow());
  const running = Boolean(round && round.status === 'open' && computeRemainingMs(round, now) > 0);
  useEffect(() => {
    setNow(serverNow());
    if (!running) return undefined;
    const id = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setNow(serverNow());
      }
    }, 1000);
    const onVis = () => { if (document.visibilityState === 'visible') setNow(serverNow()); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [running, round?.id, round?.closes_at, round?.status]);
  return (
    <div className="pc-sync-clock" aria-label="Synced round countdown">
      {formatTimer(computeRemainingMs(round, now))}
    </div>
  );
}

/** Isolated event-start countdown readout so 1Hz ticks stay local and stop when live or hidden. */
function EventCountdownReadout({ eventStartsAt }) {
  const [now, setNow] = useState(() => Date.now());
  const counting = Boolean(eventStartsAt && eventStartsAt > now);
  useEffect(() => {
    if (!eventStartsAt) return undefined;
    setNow(Date.now());
    if (eventStartsAt <= Date.now()) return undefined;
    const id = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setNow(Date.now());
      }
    }, 1000);
    const onVis = () => { if (document.visibilityState === 'visible') setNow(Date.now()); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [eventStartsAt, counting]);

  if (!eventStartsAt) return <span className="pc-countdown-readout">Not scheduled</span>;
  const remMs = eventStartsAt - now;
  if (remMs <= 0) return <span className="pc-countdown-readout is-live">ARENA LIVE</span>;
  const totalSec = Math.ceil(remMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return (
    <span className="pc-countdown-readout is-counting">
      T-{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
    </span>
  );
}

export function ProjectorControl({ ctx }) {
  const { d, api, act, saving, isHost } = ctx;
  const channelRef = useRef(null);
  const localAudioRef = useRef(null);
  const localMissionAudioRef = useRef(null);
  const localTestSfxRef = useRef(null);
  const redAlertMissingRef = useRef(false);
  const projectorWinRef = useRef(null);
  const cueTimerRef = useRef(null);
  const alertPreviewTimerRef = useRef(null);
  const audioHintTimerRef = useRef(null);
  const prevVolumeRef = useRef(80);
  const initialSyncRef = useRef(null);
  if (!initialSyncRef.current) {
    initialSyncRef.current = readProjectorSyncState(globalThis.localStorage, serverNow());
  }
  const initialSync = initialSyncRef.current;
  const lastSyncAtRef = useRef(initialSync.updatedAt || 0);

  const [volume, setVolume] = useState(() => {
    const pct = Math.round((initialSync.volume ?? 0.8) * 100);
    if (pct > 0) prevVolumeRef.current = pct;
    return initialSync.muted ? 0 : pct;
  });
  const [viewOverride, setViewOverride] = useState(() => initialSync.viewOverride || 'auto');
  const [projectorState, setProjectorState] = useState(null);
  const [localBgm, setLocalBgm] = useState(false);
  const [activeCue, setActiveCue] = useState(null);
  const [previewAlert, setPreviewAlert] = useState(() => initialSync.redAlert?.text || null);
  const [missionPassed, setMissionPassed] = useState(() => initialSync.missionPassed || null);
  const [winnerReveal, setWinnerReveal] = useState(() => initialSync.winnerReveal || null);
  const [eventStartsAt, setEventStartsAt] = useState(() => initialSync.eventStartsAt ?? null);
  const [countdownInput, setCountdownInput] = useState('10');
  const [customAlertText, setCustomAlertText] = useState('');
  const [audioHint, setAudioHint] = useState('');
  const [fullscreenHint, setFullscreenHint] = useState('');
  const [selectedRoundId, setSelectedRoundId] = useState(null);
  const [minutesInput, setMinutesInput] = useState('');
  const [deadlineEpoch, setDeadlineEpoch] = useState(0);

  const viewRef = useRef(viewOverride);
  const volumeRef = useRef(volume);
  viewRef.current = viewOverride;
  volumeRef.current = volume;

  useEffect(() => {
    if (!localAudioRef.current) {
      localAudioRef.current = createProjectorAudio();
    }
    localAudioRef.current.setVolume(volumeRef.current / 100);
  }, []);

  const nowSnapshot = serverNow();
  const previewState = useMemo(
    () => resolveProjectorState({ rounds: d.rounds, submissions: d.submissions, settings: d.settings, viewOverride, now: serverNow() }),
    [d.rounds, d.submissions, d.settings, viewOverride, deadlineEpoch]
  );

  // Re-render once right after any open round's deadline expires so controls flip cleanly without 4Hz polling.
  useEffect(() => {
    const openCloses = (d.rounds || [])
      .filter(r => r.status === 'open' && r.closes_at)
      .map(r => new Date(r.closes_at).getTime())
      .filter(t => t > serverNow());
    if (!openCloses.length) return;
    const waitMs = Math.min(...openCloses) - serverNow() + 200;
    const id = window.setTimeout(() => setDeadlineEpoch(v => v + 1), Math.max(100, Math.min(waitMs, 2147483647)));
    return () => window.clearTimeout(id);
  }, [d.rounds, deadlineEpoch]);

  // Keep focus on a still-'open' round whose clock just expired until the host extends or closes it.
  const controlRound = useMemo(() => {
    if (selectedRoundId) {
      const found = d.rounds.find(r => r.id === Number(selectedRoundId));
      if (found) return found;
    }
    const stillMarkedOpen = d.rounds.find(r => r.status === 'open');
    return previewState.openRound || stillMarkedOpen || previewState.nextUpcomingRound || previewState.timerRound || d.rounds[0] || null;
  }, [d.rounds, selectedRoundId, previewState.openRound, previewState.nextUpcomingRound, previewState.timerRound]);

  const controlRoundOpen = isRoundAccepting(controlRound, nowSnapshot);
  const controlRoundClosed = isRoundClosed(controlRound, nowSnapshot);

  useEffect(() => {
    if (controlRound?.duration_minutes) {
      setMinutesInput(String(controlRound.duration_minutes));
    }
  }, [controlRound?.id, controlRound?.duration_minutes]);

  const applySyncSnapshot = useCallback((sync) => {
    if (!sync || typeof sync !== 'object') return;
    if (sync.updatedAt && sync.updatedAt < lastSyncAtRef.current) return;
    if (sync.updatedAt) lastSyncAtRef.current = sync.updatedAt;
    if (sync.viewOverride) setViewOverride(sync.viewOverride);
    if (typeof sync.volume === 'number') {
      const pct = Math.max(0, Math.min(100, Math.round(sync.volume * 100)));
      if (pct > 0) prevVolumeRef.current = pct;
      const nextVol = sync.muted ? 0 : pct;
      setVolume(nextVol);
      localAudioRef.current?.setVolume(nextVol / 100);
      if (localMissionAudioRef.current) {
        localMissionAudioRef.current.volume = nextVol / 100;
      }
    }
    if ('missionPassed' in sync) {
      setMissionPassed(sync.missionPassed || null);
    }
    if ('winnerReveal' in sync) {
      setWinnerReveal(sync.winnerReveal || null);
    }
    if ('redAlert' in sync) {
      setPreviewAlert(sync.redAlert?.text || null);
    }
    if ('eventStartsAt' in sync) {
      setEventStartsAt(sync.eventStartsAt ?? null);
    }
  }, []);

  const buildCurrentSyncSnapshot = useCallback(() => {
    const currentNow = serverNow();
    const currentClock = computeTimerClock(previewState.timerRound, currentNow);
    const existing = readProjectorSyncState(globalThis.localStorage, currentNow);
    return {
      ...existing,
      viewOverride,
      volume: volume > 0 ? volume / 100 : (prevVolumeRef.current || 80) / 100,
      muted: volume === 0,
      missionPassed,
      winnerReveal,
      redAlert: previewAlert ? (existing.redAlert || { text: previewAlert, at: currentNow, expiresAt: currentNow + 20000 }) : null,
      eventStartsAt,
      timerSync: previewState.timerRound
        ? {
            roundId: previewState.timerRound.id,
            status: previewState.timerRound.status,
            endsAt: currentClock.endsAt,
            remainingSeconds: currentClock.remainingSeconds,
            updatedAt: currentNow
          }
        : null,
      updatedAt: lastSyncAtRef.current || existing.updatedAt || currentNow
    };
  }, [eventStartsAt, missionPassed, previewAlert, previewState.timerRound, viewOverride, volume, winnerReveal]);

  const snapshotRef = useRef(buildCurrentSyncSnapshot);
  snapshotRef.current = buildCurrentSyncSnapshot;

  useEffect(() => {
    const channel = openProjectorChannel();
    channelRef.current = channel;

    const unsubscribeStorage = subscribeProjectorSyncStorage((next) => {
      applySyncSnapshot(next);
    });

    if (!channel) {
      return () => {
        unsubscribeStorage();
      };
    }

    let pushedInitial = false;
    const onMessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'REQUEST_STATE') {
        try {
          channel.postMessage({ type: 'SYNC_STATE', state: snapshotRef.current() });
        } catch { /* ignore */ }
      } else if (msg.type === 'SYNC_STATE' && msg.state) {
        applySyncSnapshot(msg.state);
      } else if (msg.type === 'PROJECTOR_STATE') {
        setProjectorState(msg.state || null);
        if (msg.state?.connected) {
          setLocalBgm(false);
          localAudioRef.current?.pauseBgm();
          if (!pushedInitial) {
            pushedInitial = true;
            if (msg.state.viewOverride !== viewRef.current) {
              channel.postMessage({ type: 'SET_VIEW', view: viewRef.current });
            }
            const targetVol = volumeRef.current / 100;
            if (typeof msg.state.volume !== 'number' || Math.abs(msg.state.volume - targetVol) > 0.01) {
              channel.postMessage({ type: 'SET_VOLUME', volume: targetVol });
            }
          }
          if (localMissionAudioRef.current) {
            try {
              localMissionAudioRef.current.pause();
              localMissionAudioRef.current.currentTime = 0;
            } catch { /* ignore */ }
          }
        }
        const incomingAt = Number(msg.state?.syncUpdatedAt || 0);
        if (incomingAt > lastSyncAtRef.current) {
          lastSyncAtRef.current = incomingAt;
          if (typeof msg.state?.volume === 'number') {
            const pct = Math.round(msg.state.volume * 100);
            if (pct > 0) prevVolumeRef.current = pct;
            setVolume(msg.state?.muted ? 0 : pct);
          }
          if (msg.state?.viewOverride) {
            setViewOverride(msg.state.viewOverride);
          }
          if ('missionPassed' in (msg.state || {})) {
            setMissionPassed(msg.state.missionPassed || null);
          }
          if ('winnerReveal' in (msg.state || {})) {
            setWinnerReveal(msg.state.winnerReveal || null);
          }
        }
      } else if (msg.type === 'PROJECTOR_CLOSED') {
        pushedInitial = false;
        setProjectorState(null);
      }
    };

    channel.addEventListener('message', onMessage);
    channel.postMessage({ type: 'PING' });
    const pingTimer = window.setInterval(() => {
      try { channel.postMessage({ type: 'PING' }); } catch { /* ignore */ }
    }, 3000);

    return () => {
      window.clearTimeout(cueTimerRef.current);
      window.clearTimeout(alertPreviewTimerRef.current);
      window.clearTimeout(audioHintTimerRef.current);
      window.clearInterval(pingTimer);
      unsubscribeStorage();
      channel.removeEventListener('message', onMessage);
      channel.close();
      channelRef.current = null;
      if (localMissionAudioRef.current) {
        try {
          localMissionAudioRef.current.pause();
          localMissionAudioRef.current.currentTime = 0;
          localMissionAudioRef.current.removeAttribute('src');
          localMissionAudioRef.current.load?.();
        } catch { /* ignore */ }
        localMissionAudioRef.current = null;
      }
      if (localTestSfxRef.current) {
        try {
          localTestSfxRef.current.pause();
          localTestSfxRef.current.currentTime = 0;
          localTestSfxRef.current.removeAttribute('src');
          localTestSfxRef.current.load?.();
        } catch { /* ignore */ }
        localTestSfxRef.current = null;
      }
      localAudioRef.current?.dispose();
      localAudioRef.current = null;
    };
  }, [applySyncSnapshot]);

  const send = useCallback((payload) => {
    channelRef.current?.postMessage(payload);
  }, []);

  const commitSyncPatch = useCallback((patch, channelMessage = null) => {
    const nowTs = serverNow();
    const next = writeProjectorSyncState(patch, globalThis.localStorage, nowTs);
    lastSyncAtRef.current = next.updatedAt;
    channelRef.current?.postMessage({ type: 'SYNC_STATE', state: next });
    if (channelMessage) {
      channelRef.current?.postMessage(channelMessage);
    }
    return next;
  }, []);

  // Broadcast live timer updates whenever Round tracker starts/pauses/resets/closes a round timer.
  const timerRoundId = previewState.timerRound?.id ?? null;
  const timerRoundStatus = previewState.timerRound?.status ?? null;
  const timerRoundClosesAt = previewState.timerRound?.closes_at ?? null;
  const timerRoundStartedAt = previewState.timerRound?.started_at ?? null;
  useEffect(() => {
    const nowTs = serverNow();
    const clock = computeTimerClock(previewState.timerRound, nowTs);
    const nextTimerSync = timerRoundId
      ? {
          roundId: timerRoundId,
          status: timerRoundStatus,
          endsAt: clock.endsAt,
          remainingSeconds: clock.remainingSeconds,
          updatedAt: nowTs
        }
      : null;
    const next = writeProjectorSyncState({ timerSync: nextTimerSync }, globalThis.localStorage, nowTs);
    lastSyncAtRef.current = next.updatedAt;
    channelRef.current?.postMessage({ type: 'SYNC_STATE', state: next });
  }, [timerRoundId, timerRoundStatus, timerRoundClosesAt, timerRoundStartedAt]);

  const flashCue = useCallback((cue, durationMs = 4500) => {
    window.clearTimeout(cueTimerRef.current);
    setActiveCue(cue);
    cueTimerRef.current = window.setTimeout(() => setActiveCue(null), durationMs);
  }, []);

  const connected = Boolean(projectorState?.connected);

  const showAudioStatus = useCallback((message, durationMs = 4000) => {
    window.clearTimeout(audioHintTimerRef.current);
    setAudioHint(message);
    if (durationMs > 0) {
      audioHintTimerRef.current = window.setTimeout(() => setAudioHint(''), durationMs);
    }
  }, []);

  const launchProjector = () => {
    try {
      const win = window.open('/projector', 'prompt-wars-projector');
      if (win) projectorWinRef.current = win;
    } catch {
      window.open('/projector', '_blank');
    }
  };

  const handleVolumeChange = (nextPct) => {
    const clamped = Math.max(0, Math.min(100, Number(nextPct)));
    if (clamped > 0) prevVolumeRef.current = clamped;
    setVolume(clamped);
    localAudioRef.current?.setVolume(clamped / 100);
    if (localMissionAudioRef.current) {
      localMissionAudioRef.current.volume = clamped / 100;
    }
    commitSyncPatch(
      { volume: clamped / 100, muted: clamped === 0 },
      { type: 'SET_VOLUME', volume: clamped / 100 }
    );
  };

  const handleQuickMuteToggle = () => {
    if (volume > 0) {
      prevVolumeRef.current = volume;
      handleVolumeChange(0);
    } else {
      handleVolumeChange(prevVolumeRef.current || 80);
    }
  };

  const handleViewOverride = (nextView) => {
    setViewOverride(nextView);
    commitSyncPatch({ viewOverride: nextView }, { type: 'SET_VIEW', view: nextView });
  };

  const bgmPlaying = connected ? Boolean(projectorState?.bgmPlaying) : localBgm;
  const redAlertActive = connected ? Boolean(projectorState?.redAlert) : Boolean(previewAlert);
  const topWinner = useMemo(() => {
    const leader = ctx.board?.[0];
    if (leader && Number(leader.score) > 0) {
      return {
        teamName: leader.name,
        score: Number(leader.score),
        hasScore: true,
        tied: Boolean(leader.tied),
        members: Array.isArray(leader.member_names) ? leader.member_names : []
      };
    }
    return {
      teamName: leader?.name || 'Prompt Wars Complete',
      score: 0,
      hasScore: false,
      tied: false,
      members: Array.isArray(leader?.member_names) ? leader.member_names : []
    };
  }, [ctx.board]);

  const STAGE_AUDIO_HINT = 'Open Launch Projector to play audio on the venue display';

  const stopLocalMissionAudio = useCallback(() => {
    const el = localMissionAudioRef.current;
    if (!el) return;
    try {
      el.pause();
      el.currentTime = 0;
    } catch { /* ignore */ }
  }, []);

  const handleTriggerMissionPassed = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Activate "Mission Passed (Finale)" overlay on the projector stage for ${topWinner.teamName}?`)
    ) {
      return;
    }
    const payload = {
      mode: 'mission-passed',
      teamName: topWinner.teamName,
      score: topWinner.score,
      hasScore: topWinner.hasScore
    };
    setMissionPassed(payload);
    commitSyncPatch({ missionPassed: payload }, { type: 'SET_MODE', ...payload });
    if (!connected && typeof Audio === 'function') {
      stopLocalMissionAudio();
      try {
        const finaleAudio = new Audio('/sounds/gta-san-andreas-mission-complete-sound-hq.mp3');
        finaleAudio.currentTime = 0;
        finaleAudio.volume = Math.max(0, Math.min(1, volume / 100));
        localMissionAudioRef.current = finaleAudio;
        finaleAudio.play()?.catch?.(() => {});
      } catch { /* ignore */ }
    }
  }, [commitSyncPatch, connected, stopLocalMissionAudio, topWinner, volume]);

  const handleClearMissionPassed = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Clear active finale / Winner Reveal overlay and return the projector to the normal stage?')
    ) {
      return;
    }
    setMissionPassed(null);
    setWinnerReveal(null);
    stopLocalMissionAudio();
    commitSyncPatch({ missionPassed: null, winnerReveal: null }, { type: 'CLEAR_STAGE_OVERLAYS' });
  }, [commitSyncPatch, stopLocalMissionAudio]);

  const handleMuteAll = useCallback(() => {
    window.clearTimeout(cueTimerRef.current);
    window.clearTimeout(alertPreviewTimerRef.current);
    setLocalBgm(false);
    setActiveCue(null);
    setPreviewAlert(null);
    showAudioStatus('All stage audio stopped', 2500);
    stopLocalMissionAudio();
    localAudioRef.current?.muteAll();
    commitSyncPatch({ redAlert: null }, { type: 'MUTE_ALL' });
  }, [commitSyncPatch, showAudioStatus, stopLocalMissionAudio]);

  const handleClearRedAlert = useCallback(() => {
    window.clearTimeout(alertPreviewTimerRef.current);
    setPreviewAlert(null);
    localAudioRef.current?.stopSiren?.();
    commitSyncPatch({ redAlert: null }, { type: 'CLEAR_RED_ALERT' });
  }, [commitSyncPatch]);

  const handleToggleBgm = useCallback(() => {
    send({ type: 'TOGGLE_BGM' });
    if (!connected) {
      showAudioStatus(STAGE_AUDIO_HINT);
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      const next = !localBgm;
      setLocalBgm(next);
      if (next) localAudioRef.current?.playBgm();
      else localAudioRef.current?.pauseBgm();
    }
  }, [connected, localBgm, send, showAudioStatus, volume]);

  const handleTension = useCallback(() => {
    flashCue('tension', 6000);
    send({ type: 'PLAY_TENSION' });
    if (!connected) {
      showAudioStatus(STAGE_AUDIO_HINT);
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playTension();
    }
  }, [connected, flashCue, send, showAudioStatus, volume]);

  const handleFanfare = useCallback(() => {
    if (winnerReveal) {
      if (
        typeof window !== 'undefined' &&
        !window.confirm('Clear Winner Reveal and return the projector to the normal stage?')
      ) {
        return;
      }
      setWinnerReveal(null);
      setActiveCue(null);
      commitSyncPatch({ winnerReveal: null }, { type: 'CLEAR_WINNER_REVEAL' });
      return;
    }
    const targetName = topWinner.teamName || 'Rank #1 Team';
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Reveal Rank #1 Winner (${targetName}) with Fanfare audio & confetti on the projector stage?`)
    ) {
      return;
    }
    const payload = {
      teamName: targetName,
      score: topWinner.score,
      hasScore: topWinner.hasScore,
      tied: Boolean(topWinner.tied),
      members: topWinner.members || [],
      at: serverNow()
    };
    setWinnerReveal(payload);
    flashCue('fanfare', 6000);
    commitSyncPatch({ winnerReveal: payload }, { type: 'WINNER_REVEAL', winner: payload });
    if (!connected) {
      showAudioStatus(STAGE_AUDIO_HINT);
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playFanfare();
    }
  }, [commitSyncPatch, connected, flashCue, showAudioStatus, topWinner, volume, winnerReveal]);

  const resolveAlertText = useCallback(() => {
    if (customAlertText.trim()) return customAlertText.trim();
    const liveTwist = ctx.briefFor(4)?.update_text;
    if (liveTwist && liveTwist.trim()) return liveTwist.trim();
    try {
      const draft = globalThis.localStorage?.getItem(ROUND_4_DRAFT_KEY);
      if (draft && draft.trim()) return draft.trim();
    } catch { /* ignore */ }
    return '';
  }, [ctx, customAlertText]);

  const handleRedAlert = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Trigger Red Alert siren and emergency banner across the projector stage?')
    ) {
      return;
    }
    const twist = resolveAlertText();
    const alertText = twist || 'Check your team portal immediately — a new constraint has been released for Round 4!';
    const nowTs = serverNow();
    window.clearTimeout(alertPreviewTimerRef.current);
    setPreviewAlert(alertText);
    alertPreviewTimerRef.current = window.setTimeout(() => setPreviewAlert(null), 20000);
    commitSyncPatch(
      { redAlert: { text: alertText, at: nowTs, expiresAt: nowTs + 20000 } },
      { type: 'TRIGGER_RED_ALERT', text: twist }
    );
    if (!connected) {
      showAudioStatus(STAGE_AUDIO_HINT);
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playSiren();
    }
  }, [commitSyncPatch, connected, resolveAlertText, showAudioStatus, volume]);

  const handleTestAudio = useCallback(() => {
    if (volume === 0) {
      showAudioStatus('Stage output is muted (0%) — raise Master output first.');
      return;
    }
    if (connected) {
      send({ type: 'TEST_AUDIO' });
      showAudioStatus(
        projectorState?.audioUnlocked
          ? `Test tone played on /projector stage (${volume}%)`
          : `Sent test tone (${volume}%) — click once inside /projector if audio is still blocked`
      );
      return;
    }
    localAudioRef.current?.unlock();
    localAudioRef.current?.setVolume(volume / 100);
    localAudioRef.current?.playTestBeep();
    showAudioStatus(`Local test tone played (${volume}%) — open Launch Projector to test venue speakers`);
  }, [connected, projectorState?.audioUnlocked, send, showAudioStatus, volume]);

  const stopLocalTestSfx = useCallback(() => {
    const el = localTestSfxRef.current;
    if (!el) return;
    try {
      el.pause();
      el.currentTime = 0;
    } catch { /* ignore */ }
    localTestSfxRef.current = null;
  }, []);

  const handleTestMissionPassedSfx = useCallback(() => {
    send({ type: 'TEST_MISSION_PASSED_SFX' });
    if (!connected && typeof Audio === 'function') {
      stopLocalTestSfx();
      try {
        const sfx = new Audio('/sounds/gta-san-andreas-mission-complete-sound-hq.mp3');
        sfx.currentTime = 0;
        sfx.volume = Math.max(0, Math.min(1, volume / 100));
        localTestSfxRef.current = sfx;
        sfx.play()?.catch?.(() => {});
      } catch { /* ignore */ }
    }
  }, [connected, send, stopLocalTestSfx, volume]);

  const handleTestRedAlertSfx = useCallback(() => {
    send({ type: 'TEST_RED_ALERT_SFX' });
    if (!connected) {
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playSiren();
      if (!redAlertMissingRef.current && typeof Audio === 'function') {
        stopLocalTestSfx();
        try {
          const sfx = new Audio('/sounds/red-alert.mp3');
          sfx.addEventListener('error', () => { redAlertMissingRef.current = true; }, { once: true });
          sfx.currentTime = 0;
          sfx.volume = Math.max(0, Math.min(1, volume / 100));
          localTestSfxRef.current = sfx;
          sfx.play()?.catch?.(() => { redAlertMissingRef.current = true; });
        } catch { redAlertMissingRef.current = true; }
      }
    }
  }, [connected, send, stopLocalTestSfx, volume]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'm') {
        event.preventDefault();
        handleToggleBgm();
      } else if (key === 't') {
        event.preventDefault();
        handleTension();
      } else if (key === 'w') {
        event.preventDefault();
        handleFanfare();
      } else if (key === 'r') {
        event.preventDefault();
        handleRedAlert();
      } else if (key === 'x') {
        event.preventDefault();
        handleMuteAll();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleFanfare, handleMuteAll, handleRedAlert, handleTension, handleToggleBgm]);

  const roundChoices = d.rounds.length ? d.rounds : ROUNDS;
  const parsedMinutes = Math.max(1, Math.min(120, Math.round(Number(minutesInput) || controlRound?.duration_minutes || 15)));
  const extendBy = async (deltaMins) => {
    if (!controlRound) return;
    const currentRemainingMins = Math.ceil(computeRemainingMs(controlRound, serverNow()) / 60000);
    const nextMins = Math.max(1, Math.min(120, currentRemainingMins + deltaMins));
    await act(
      () => api.updateRound(controlRound.id, 'open', nextMins),
      `Round ${controlRound.id} extended to ${nextMins} minutes.`
    );
  };

  return (
    <div className="pc-page">
      <header className="pc-header">
        <div className="pc-header-title">
          <h1>Projector control</h1>
          <span className={`pc-status ${connected ? 'is-live' : ''}`} role="status">
            <span className="pc-dot" aria-hidden="true" />
            <span>
              {connected
                ? projectorState.audioUnlocked
                  ? 'Live · Audio ready'
                  : 'Live · Audio standby'
                : 'No display connected'}
            </span>
          </span>
        </div>

        <div className="pc-header-actions">
          <button type="button" className="pc-btn-primary" onClick={launchProjector}>
            <ProjectorScreenChart size={17} weight="duotone" />
            <span>Launch Projector</span>
          </button>
        </div>
      </header>

      <section className="pc-card pc-onair" aria-label="On air status and mode">
        <div className="pc-onair-bar">
          <div className="pc-onair-left">
            <span className="pc-status-strip">
              <span className={`pc-dot ${connected ? 'is-live' : ''}`} aria-hidden="true" />
              <span>
                On air · {viewOverride === 'auto' ? `Auto (${previewState.activeView})` : `Pinned (${previewState.activeView})`}
                {previewState.hideStandings ? ' · Standings hidden' : ''}
              </span>
            </span>
            {isHost && (
              <button
                type="button"
                className="pc-btn-ghost"
                disabled={saving}
                onClick={() =>
                  act(
                    () => api.updateSettings({ leaderboard_visible: !d.settings.leaderboard_visible }),
                    d.settings.leaderboard_visible ? 'Leaderboard hidden from stage and students.' : 'Leaderboard is now visible.'
                  )
                }
              >
                {d.settings.leaderboard_visible ? <EyeSlash size={15} weight="duotone" /> : <Eye size={15} weight="duotone" />}
                <span>{d.settings.leaderboard_visible ? 'Hide standings' : 'Show standings'}</span>
              </button>
            )}
          </div>

          <LimelightNav
            items={VIEW_MODES}
            activeId={viewOverride}
            onChange={handleViewOverride}
            ariaLabel="Projector view override"
          />
        </div>
        {viewOverride === 'leaderboard' && previewState.hideStandings && (
          <p className="hint" style={{ marginTop: 10 }}>
            {previewState.round4Active
              ? 'Round 4 is active — standings stay locked on stage until Round 4 closes.'
              : 'Standings are currently hidden — stage shows Suspense until you click Show standings.'}
          </p>
        )}

        <div className="pc-countdown-row" aria-label="Event Start Countdown">
          <div className="pc-countdown-meta">
            <ClockCountdown size={16} weight="duotone" aria-hidden="true" />
            <span className="pc-countdown-label">Event Start Countdown</span>
            <EventCountdownReadout eventStartsAt={eventStartsAt} />
          </div>

          <form
            className="pc-countdown-controls"
            onSubmit={(e) => {
              e.preventDefault();
              const raw = countdownInput.trim();
              const base = Date.now();
              let target = null;
              const hhmm = /^(\d{1,2}):(\d{2})$/.exec(raw);
              if (hhmm) {
                const h = Number(hhmm[1]);
                const m = Number(hhmm[2]);
                if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
                  const dt = new Date(base);
                  dt.setHours(h, m, 0, 0);
                  if (dt.getTime() <= base) dt.setDate(dt.getDate() + 1);
                  target = dt.getTime();
                }
              } else {
                const mins = Number(raw);
                if (Number.isFinite(mins) && mins > 0) {
                  target = base + Math.round(mins * 60_000);
                }
              }
              if (target) {
                setEventStartsAt(target);
                commitSyncPatch({ eventStartsAt: target });
              }
            }}
          >
            <div className="pc-countdown-presets" role="group" aria-label="Countdown presets">
              {[5, 10, 15].map((m) => (
                <button
                  key={m}
                  type="button"
                  className="pc-btn-ghost"
                  onClick={() => {
                    const target = Date.now() + m * 60_000;
                    setCountdownInput(String(m));
                    setEventStartsAt(target);
                    commitSyncPatch({ eventStartsAt: target });
                  }}
                >
                  {m}m
                </button>
              ))}
            </div>
            <input
              type="text"
              className="pc-countdown-input"
              value={countdownInput}
              onChange={(e) => setCountdownInput(e.target.value)}
              placeholder="10 or 10:30"
              aria-label="Countdown minutes or HH:MM time"
            />
            <button type="submit" className="pc-btn-secondary">
              Start Countdown
            </button>
            <button
              type="button"
              className="pc-btn-ghost"
              disabled={!eventStartsAt}
              onClick={() => {
                setEventStartsAt(null);
                commitSyncPatch({ eventStartsAt: null });
              }}
            >
              Clear
            </button>
          </form>
        </div>
      </section>

      <section className="pc-card pc-round-sync" aria-label="Round and timer sync">
        <div className="pc-round-sync-head">
          <div className="pc-round-sync-info">
            <span className="rubric-label">Round &amp; stage timer sync</span>
            <div className="pc-round-sync-title">
              <b>{controlRound ? `Round ${controlRound.id} · ${controlRound.name}` : 'No round selected'}</b>
              <span className={`tag ${controlRoundOpen ? 'round-open' : controlRoundClosed ? 'round-closed' : ''}`}>
                {controlRoundOpen ? 'Open' : controlRoundClosed ? 'Closed' : 'Upcoming'}
              </span>
            </div>
            <small className="muted">
              {previewState.timerRound
                ? `Stage timer (${previewState.timerRound.name}): ${previewState.timerSubmittedCount} / ${d.teams.length} teams submitted`
                : 'Matches the live stage countdown clock.'}
            </small>
          </div>

          <SyncedClock round={controlRound} />
        </div>

        {isHost && controlRound && (
          <div className="pc-round-sync-controls">
            <select
              aria-label="Round to control"
              value={String(controlRound.id)}
              disabled={saving}
              onChange={e => setSelectedRoundId(Number(e.target.value))}
            >
              {roundChoices.map(r => (
                <option key={r.id} value={String(r.id)}>
                  R{r.id} · {r.name}
                </option>
              ))}
            </select>

            <label className="field compact">
              <span>Minutes</span>
              <input
                type="number"
                min="1"
                max="120"
                aria-label="Stage round minutes"
                value={minutesInput}
                disabled={saving}
                onChange={e => setMinutesInput(e.target.value)}
              />
            </label>

            <button
              type="button"
              className="button small primary"
              disabled={saving}
              onClick={() =>
                window.confirm(
                  controlRoundOpen
                    ? `Reset Round ${controlRound.id} deadline to ${parsedMinutes} minutes from now?`
                    : `Open Round ${controlRound.id} for ${parsedMinutes} minutes?`
                ) &&
                act(
                  () => api.updateRound(controlRound.id, 'open', parsedMinutes),
                  controlRoundOpen
                    ? `Round ${controlRound.id} deadline set to ${parsedMinutes} minutes.`
                    : `Round ${controlRound.id} opened (${parsedMinutes} min).`
                )
              }
            >
              <Play size={14} weight="duotone" />
              <span>{controlRoundOpen ? 'Set deadline' : 'Open round'}</span>
            </button>

            {controlRound.status === 'open' && (
              <>
                <button type="button" className="button small" disabled={saving} onClick={() => extendBy(2)}>
                  <Plus size={14} weight="duotone" /> 2m
                </button>
                <button type="button" className="button small" disabled={saving} onClick={() => extendBy(5)}>
                  <Plus size={14} weight="duotone" /> 5m
                </button>
                <button
                  type="button"
                  className="button small danger"
                  disabled={saving}
                  onClick={() =>
                    window.confirm(`Close Round ${controlRound.id} now?`) &&
                    act(() => api.updateRound(controlRound.id, 'closed'), `Round ${controlRound.id} closed.`)
                  }
                >
                  <Stop size={14} weight="duotone" />
                  <span>Close now</span>
                </button>
              </>
            )}
          </div>
        )}
      </section>

      <div className="pc-console-grid">
        <section className="pc-card pc-audio" aria-label="Audio controls">
          <div className="pc-section-head">
            <h2>Audio</h2>
            <div className="pc-section-actions">
              <button
                type="button"
                className={`pc-btn-ghost ${volume === 0 ? 'is-muted' : ''}`}
                onClick={handleQuickMuteToggle}
              >
                {volume === 0 ? <SpeakerSlash size={15} weight="duotone" /> : <SpeakerHigh size={15} weight="duotone" />}
                <span>{volume === 0 ? 'Unmute Stage' : 'Mute Stage'}</span>
              </button>
              <button type="button" className="pc-btn-ghost" onClick={handleTestAudio}>
                <Waveform size={15} weight="duotone" />
                <span>Test Audio</span>
              </button>
              <button
                type="button"
                className="pc-btn-danger-ghost"
                onClick={handleMuteAll}
              >
                <SpeakerSlash size={15} weight="duotone" />
                <span>Mute All</span>
              </button>
            </div>
          </div>

          <div className="pc-sfx-row" aria-label="Sound effect tests">
            <button type="button" className="pc-btn-ghost" onClick={handleTestMissionPassedSfx}>
              <Crown size={15} weight="duotone" />
              <span>Test Mission Passed SFX</span>
            </button>
            <button type="button" className="pc-btn-ghost" onClick={handleTestRedAlertSfx}>
              <Siren size={15} weight="duotone" />
              <span>Test Red Alert SFX</span>
            </button>
          </div>

          {audioHint && (
            <div className="pc-audio-hint" role="status">
              <span>{audioHint}</span>
            </div>
          )}

          <div className="pc-audio-grid">
            <button
              type="button"
              className={`pc-tile ${bgmPlaying ? 'is-playing' : ''}`}
              onClick={handleToggleBgm}
            >
              <span className="pc-tile-left">
                {bgmPlaying ? <PauseCircle size={20} weight="duotone" /> : <MusicNotes size={20} weight="duotone" />}
                <span className="pc-tile-text">
                  <b>{bgmPlaying ? 'Pause BGM' : 'BGM'}</b>
                  <small>{bgmPlaying ? 'Playing loop' : 'Background music'}</small>
                </span>
              </span>
              <span className="pc-tile-right">
                {bgmPlaying && <EqualizerBars />}
                <kbd className="pc-keycap">M</kbd>
              </span>
            </button>

            <button
              type="button"
              className={`pc-tile ${activeCue === 'tension' ? 'is-playing' : ''}`}
              onClick={handleTension}
            >
              <span className="pc-tile-left">
                <Heartbeat size={20} weight="duotone" />
                <span className="pc-tile-text">
                  <b>Tension</b>
                  <small>2-min countdown</small>
                </span>
              </span>
              <span className="pc-tile-right">
                {activeCue === 'tension' && <EqualizerBars />}
                <kbd className="pc-keycap">T</kbd>
              </span>
            </button>

            <button
              type="button"
              className={`pc-tile ${winnerReveal || activeCue === 'fanfare' ? 'is-playing' : ''}`}
              onClick={handleFanfare}
            >
              <span className="pc-tile-left">
                <Trophy size={20} weight="duotone" />
                <span className="pc-tile-text">
                  <b>Fanfare</b>
                  <small>{winnerReveal ? 'Winner live — click to return' : 'Winner reveal + confetti'}</small>
                </span>
              </span>
              <span className="pc-tile-right">
                {(winnerReveal || activeCue === 'fanfare') && <EqualizerBars />}
                <kbd className="pc-keycap">W</kbd>
              </span>
            </button>
          </div>

          <div className="pc-danger-row">
            <button
              type="button"
              className="pc-tile pc-tile-danger"
              onClick={handleRedAlert}
            >
              <span className="pc-tile-left">
                <Siren size={20} weight="duotone" />
                <span className="pc-tile-text">
                  <b>Red Alert</b>
                  <small>Siren + pulsing border</small>
                </span>
              </span>
              <span className="pc-tile-right">
                <kbd className="pc-keycap pc-keycap-danger">R</kbd>
              </span>
            </button>
          </div>

          <div className="pc-alert-row">
            <input
              aria-label="Custom Red Alert announcement"
              maxLength={300}
              value={customAlertText}
              onChange={e => setCustomAlertText(e.target.value)}
              placeholder="Optional stage Red Alert text (defaults to Round 4 twist)…"
            />
            {redAlertActive && (
              <button type="button" className="pc-btn-ghost" onClick={handleClearRedAlert}>
                <X size={15} weight="duotone" />
                <span>Clear Alert</span>
              </button>
            )}
          </div>

          <div className="pc-finale-row" aria-label="Event finale mode">
            <button
              type="button"
              className={`pc-tile pc-tile-finale ${missionPassed ? 'is-playing' : ''}`}
              onClick={missionPassed ? handleClearMissionPassed : handleTriggerMissionPassed}
            >
              <span className="pc-tile-left">
                <Crown size={20} weight="duotone" />
                <span className="pc-tile-text">
                  <b>Mission Passed (Finale)</b>
                  <small>
                    {missionPassed
                      ? 'Active on stage — click to return to normal stage'
                      : 'mission passed! · Respect + 99'}
                  </small>
                </span>
              </span>
              {missionPassed && (
                <span className="pc-tile-right">
                  <EqualizerBars />
                </span>
              )}
            </button>

            <button
              type="button"
              className={`pc-btn-finale-clear ${missionPassed || winnerReveal ? 'is-active' : ''}`}
              onClick={handleClearMissionPassed}
              disabled={!missionPassed && !winnerReveal}
            >
              <ArrowCounterClockwise size={15} weight="duotone" />
              <span>Clear / Return to Stage</span>
            </button>
          </div>

          <div className="pc-master-row">
            <button
              type="button"
              className="pc-mute-icon"
              onClick={handleQuickMuteToggle}
              title={volume > 0 ? 'Mute volume' : 'Restore volume'}
              aria-label={volume > 0 ? 'Mute volume' : 'Restore volume'}
            >
              {volume === 0 ? <SpeakerSlash size={17} weight="duotone" /> : <SpeakerHigh size={17} weight="duotone" />}
            </button>
            <label htmlFor="projector-volume" className="pc-master-label">
              Master output
            </label>
            <input
              id="projector-volume"
              className="pc-fader"
              type="range"
              min="0"
              max="100"
              value={volume}
              style={{ '--pc-vol': `${volume}%` }}
              onChange={(e) => handleVolumeChange(e.target.value)}
            />
            <span className="pc-master-pct">{volume}%</span>
          </div>
        </section>

        <div className="pc-preview-col" aria-label="Live 16:9 stage monitor preview">
          <Stage
            ctx={ctx}
            previewMode
            previewViewOverride={viewOverride}
            previewRedAlert={previewAlert}
            previewCue={activeCue}
            previewMissionPassed={missionPassed}
            previewWinnerReveal={winnerReveal}
          />
        </div>
      </div>
    </div>
  );
}
