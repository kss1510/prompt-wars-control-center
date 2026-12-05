import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LimelightNav } from '../components/ui/LimelightNav';
import { Stage } from '../components/Stage';
import { createProjectorAudio } from '../lib/projectorAudio';
import {
  openProjectorChannel,
  readProjectorSyncState,
  subscribeProjectorSyncStorage,
  writeProjectorSyncState
} from '../lib/projectorChannel';
import { computeTimerClock, resolveProjectorState } from '../lib/projectorState';
import {
  ArrowCounterClockwise,
  ClockCountdown,
  Crown,
  EyeSlash,
  Heartbeat,
  MusicNotes,
  PauseCircle,
  ProjectorScreenChart,
  Ranking,
  Siren,
  Sparkle,
  SpeakerHigh,
  SpeakerSlash,
  Trophy,
  Waveform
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

export function ProjectorControl({ ctx }) {
  const { d } = ctx;
  const channelRef = useRef(null);
  const localAudioRef = useRef(null);
  const localMissionAudioRef = useRef(null);
  const projectorWinRef = useRef(null);
  const cueTimerRef = useRef(null);
  const alertPreviewTimerRef = useRef(null);
  const audioHintTimerRef = useRef(null);
  const prevVolumeRef = useRef(80);
  const initialSyncRef = useRef(null);
  if (!initialSyncRef.current) {
    initialSyncRef.current = readProjectorSyncState();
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
  const [audioHint, setAudioHint] = useState('');
  const [now, setNow] = useState(() => Date.now());

  if (!localAudioRef.current) {
    localAudioRef.current = createProjectorAudio();
    localAudioRef.current.setVolume(volume / 100);
  }

  // Tick live timer preview smoothly so timerSync and preview countdown never stall.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  const previewState = useMemo(
    () => resolveProjectorState({ rounds: d.rounds, submissions: d.submissions, settings: d.settings, viewOverride, now }),
    [d.rounds, d.submissions, d.settings, viewOverride, now]
  );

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
    const currentNow = Date.now();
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
        } catch { /* ignore */ }
        localMissionAudioRef.current = null;
      }
      localAudioRef.current?.dispose();
    };
  }, [applySyncSnapshot]);

  const send = useCallback((payload) => {
    channelRef.current?.postMessage(payload);
  }, []);

  const commitSyncPatch = useCallback((patch, channelMessage = null) => {
    const next = writeProjectorSyncState(patch);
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
    const clock = computeTimerClock(previewState.timerRound, Date.now());
    const nextTimerSync = timerRoundId
      ? {
          roundId: timerRoundId,
          status: timerRoundStatus,
          endsAt: clock.endsAt,
          remainingSeconds: clock.remainingSeconds,
          updatedAt: Date.now()
        }
      : null;
    const next = writeProjectorSyncState({ timerSync: nextTimerSync });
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
      at: Date.now()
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

  const handleRedAlert = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Trigger Red Alert siren and emergency banner across the projector stage?')
    ) {
      return;
    }
    const twist = ctx.briefFor(4)?.update_text || '';
    const alertText = twist || 'Check your team portal immediately — a new constraint has been released for Round 4!';
    const nowTs = Date.now();
    window.clearTimeout(alertPreviewTimerRef.current);
    setPreviewAlert(alertText);
    alertPreviewTimerRef.current = window.setTimeout(() => setPreviewAlert(null), 8000);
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
  }, [commitSyncPatch, connected, ctx, showAudioStatus, volume]);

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
                On air · {viewOverride === 'auto' ? 'Auto' : 'Pinned'}
                {previewState.hideStandings ? ' · Standings hidden' : ''}
              </span>
            </span>
          </div>

          <LimelightNav
            items={VIEW_MODES}
            activeId={viewOverride}
            onChange={handleViewOverride}
            ariaLabel="Projector view override"
          />
        </div>

        <div className="pc-countdown-row" aria-label="Event Start Countdown">
          <div className="pc-countdown-meta">
            <ClockCountdown size={16} weight="duotone" aria-hidden="true" />
            <span className="pc-countdown-label">Event Start Countdown</span>
            {(() => {
              if (!eventStartsAt) {
                return <span className="pc-countdown-readout">Not scheduled</span>;
              }
              const remMs = eventStartsAt - now;
              if (remMs <= 0) {
                return <span className="pc-countdown-readout is-live">ARENA LIVE</span>;
              }
              const totalSec = Math.ceil(remMs / 1000);
              const mins = Math.floor(totalSec / 60);
              const secs = totalSec % 60;
              return (
                <span className="pc-countdown-readout is-counting">
                  T-{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
                </span>
              );
            })()}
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

      <div className="pc-console-grid">
        <section className="pc-card pc-audio" aria-label="Audio controls">
        <div className="pc-section-head">
          <h2>Audio</h2>
          <div className="pc-section-actions">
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
            previewMissionPassed={missionPassed}
            previewWinnerReveal={winnerReveal}
          />
        </div>
      </div>
    </div>
  );
}
