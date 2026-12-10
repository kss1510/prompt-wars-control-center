import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ROUNDS, DEFAULT_ROUND_4_UPDATE } from '../data';
import { LimelightNav } from '../components/ui/LimelightNav';
import { Stage } from '../components/Stage';
import { createProjectorAudio } from '../lib/projectorAudio';
import {
  openProjectorChannel,
  readProjectorSyncState,
  subscribeProjectorSyncStorage,
  writeProjectorSyncState
} from '../lib/projectorChannel';
import { computeTimerClock, resolveProjectorState, readRound4TwistDraft, isRetiredRound4Twist } from '../lib/projectorState';
import { isRoundAccepting, isRoundClosed } from '../lib/rules';
import { serverNow } from '../lib/clock';
import {
  ArrowCounterClockwise,
  ClockCountdown,
  Crown,
  Eye,
  EyeSlash,
  Lightning,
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

const ROUND_BGM_DECK = [
  {
    roundId: 1,
    code: 'R1',
    name: 'Prompt Golf',
    label: 'R1 · Prompt Golf',
    intro: { id: 'r1-intro', slot: 'intro', title: 'Stay', src: '/audio/r1-intro.mp3', loop: false },
    last30s: { id: 'r1-last-30s', slot: 'last30', title: 'Run Boy Run', src: '/audio/r1-last-30s.mp3', loop: false }
  },
  {
    roundId: 2,
    code: 'R2',
    name: 'Guardrail Challenge',
    label: 'R2 · Guardrail Challenge',
    intro: { id: 'r2-intro', slot: 'intro', title: 'Do I Wanna Know', src: '/audio/r2-intro.mp3', loop: false },
    last30s: { id: 'r2-last-30s', slot: 'last30', title: 'Avengers Theme', src: '/audio/r2-last-30s.mp3', loop: false }
  },
  {
    roundId: 3,
    code: 'R3',
    name: 'Artifact Forge',
    label: 'R3 · Artifact Forge',
    intro: { id: 'r3-intro', slot: 'intro', title: 'The Less I Know The Better', src: '/audio/r3-intro.mp3', loop: false },
    last30s: { id: 'r3-last-30s', slot: 'last30', title: '007 Theme', src: '/audio/r3-last-30s.mp3', loop: false }
  },
  {
    roundId: 4,
    code: 'R4',
    name: 'AI Survival Dilemma',
    label: 'R4 · AI Survival Dilemma',
    intro: { id: 'r4-intro', slot: 'intro', title: 'F1 Theme', src: '/audio/r4-intro.mp3', loop: false },
    last30s: { id: 'r4-last-30s', slot: 'last30', title: 'Mission: Impossible', src: '/audio/r4-last-30s.mp3', loop: false }
  }
];

const ALL_BGM_TRACKS = ROUND_BGM_DECK.flatMap(r => [r.intro, r.last30s]);

function formatSeconds(sec) {
  const safe = Math.max(0, Math.floor(Number(sec) || 0));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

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
  const [now, setNow] = useState(() => serverNow());
  const counting = Boolean(eventStartsAt && eventStartsAt > now);
  useEffect(() => {
    if (!eventStartsAt) return undefined;
    setNow(serverNow());
    if (eventStartsAt <= serverNow()) return undefined;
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
  const seenR4ReleaseRef = useRef(undefined);

  const [volume, setVolume] = useState(() => {
    const pct = Math.round((initialSync.volume ?? 0.8) * 100);
    if (pct > 0) prevVolumeRef.current = pct;
    return initialSync.muted ? 0 : pct;
  });
  const [viewOverride, setViewOverride] = useState('auto');
  const [forceShowStandings, setForceShowStandings] = useState(() => Boolean(initialSync.forceShowStandings));
  const [rulesCollapsed, setRulesCollapsed] = useState(() => Boolean(initialSync.rulesCollapsed));
  const [projectorState, setProjectorState] = useState(null);
  const [activeBgmTrack, setActiveBgmTrack] = useState(() => initialSync.activeBgmTrack || null);
  const [missingTracks, setMissingTracks] = useState({});
  const [trackProgress, setTrackProgress] = useState({ trackId: null, currentTime: 0, duration: 0 });
  const [autoTriggerLast30s, setAutoTriggerLast30s] = useState(true);
  const [activeCue, setActiveCue] = useState(null);
  const autoTriggeredKeysRef = useRef(new Set());
  const [previewAlert, setPreviewAlert] = useState(() => initialSync.redAlert?.text || null);
  const [missionPassed, setMissionPassed] = useState(() => initialSync.missionPassed || null);
  const [winnerReveal, setWinnerReveal] = useState(() => initialSync.winnerReveal || null);
  const [winnerCountdownNow, setWinnerCountdownNow] = useState(() => serverNow());
  const [confettiBurstId, setConfettiBurstId] = useState(() => Number(initialSync.confettiBurstId || 0));
  const lastBurstIdRef = useRef(Number(initialSync.confettiBurstId || 0));
  const [eventStartsAt, setEventStartsAt] = useState(() => initialSync.eventStartsAt ?? null);
  const [countdownInput, setCountdownInput] = useState('10');
  const [customAlertText, setCustomAlertText] = useState('');
  const [audioHint, setAudioHint] = useState('');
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
    localAudioRef.current.preloadTracks?.([...ALL_BGM_TRACKS, { src: '/sounds/fanfare.mp3' }]);
  }, []);

  // Verify each configured BGM MP3 exists in public/audio/ so missing files surface immediately on buttons.
  useEffect(() => {
    if (typeof fetch !== 'function') return undefined;
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        ALL_BGM_TRACKS.map(async (track) => {
          const filename = String(track.src || '').split('/').pop() || `${track.id}.mp3`;
          try {
            const res = await fetch(track.src, { method: 'HEAD' });
            const ct = res.headers.get('content-type') || '';
            if (!res.ok || ct.includes('text/html')) {
              return [track.id, filename];
            }
            return null;
          } catch {
            return [track.id, filename];
          }
        })
      );
      if (cancelled) return;
      const missingMap = {};
      for (const item of results) {
        if (item) missingMap[item[0]] = item[1];
      }
      setMissingTracks(missingMap);
    })();
    return () => { cancelled = true; };
  }, []);

  const nowSnapshot = serverNow();
  const previewState = useMemo(
    () =>
      resolveProjectorState({
        rounds: d.rounds,
        submissions: d.submissions,
        settings: d.settings,
        viewOverride,
        forceShowStandings,
        eventStartsAt,
        now: serverNow()
      }),
    [d.rounds, d.submissions, d.settings, viewOverride, forceShowStandings, eventStartsAt, deadlineEpoch]
  );
  const prevRound4ActiveRef = useRef(previewState.round4Active);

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
    if ('forceShowStandings' in sync) setForceShowStandings(Boolean(sync.forceShowStandings));
    if ('rulesCollapsed' in sync) setRulesCollapsed(Boolean(sync.rulesCollapsed));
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
    if ('confettiBurstId' in sync) {
      const nextBurst = Math.max(0, Number(sync.confettiBurstId) || 0);
      if (nextBurst > lastBurstIdRef.current) lastBurstIdRef.current = nextBurst;
      setConfettiBurstId(nextBurst);
    }
    if ('redAlert' in sync) {
      const nowTs = serverNow();
      window.clearTimeout(alertPreviewTimerRef.current);
      if (sync.redAlert?.text && (!sync.redAlert.expiresAt || sync.redAlert.expiresAt > nowTs)) {
        setPreviewAlert(sync.redAlert.text);
        if (sync.redAlert.expiresAt) {
          alertPreviewTimerRef.current = window.setTimeout(
            () => setPreviewAlert(null),
            Math.max(250, sync.redAlert.expiresAt - nowTs)
          );
        }
      } else {
        setPreviewAlert(null);
      }
    }
    if ('eventStartsAt' in sync) {
      setEventStartsAt(sync.eventStartsAt ?? null);
    }
    if ('activeBgmTrack' in sync) {
      setActiveBgmTrack(sync.activeBgmTrack || null);
    }
  }, []);

  const buildCurrentSyncSnapshot = useCallback(() => {
    const currentNow = serverNow();
    const currentClock = computeTimerClock(previewState.timerRound, currentNow);
    const existing = readProjectorSyncState(globalThis.localStorage, currentNow);
    const activeExistingAlert = existing.redAlert && (!existing.redAlert.expiresAt || existing.redAlert.expiresAt > currentNow)
      ? existing.redAlert
      : null;
    const syncedAlert = previewAlert
      ? (activeExistingAlert || { text: previewAlert, at: currentNow, expiresAt: currentNow + 20000 })
      : (existing.updatedAt > lastSyncAtRef.current ? activeExistingAlert : null);
    return {
      ...existing,
      viewOverride,
      forceShowStandings,
      rulesCollapsed,
      volume: volume > 0 ? volume / 100 : (prevVolumeRef.current || 80) / 100,
      muted: volume === 0,
      missionPassed,
      winnerReveal,
      confettiBurstId,
      redAlert: syncedAlert,
      eventStartsAt,
      activeBgmTrack,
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
  }, [activeBgmTrack, confettiBurstId, eventStartsAt, forceShowStandings, missionPassed, previewAlert, previewState.timerRound, rulesCollapsed, viewOverride, volume, winnerReveal]);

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
      } else if (msg.type === 'TRACK_MISSING' && msg.track) {
        const filename = String(msg.track.src || '').split('/').pop() || `${msg.track.id}.mp3`;
        setActiveBgmTrack(curr => (curr?.id === msg.track.id ? null : curr));
        setMissingTracks(curr => ({ ...curr, [msg.track.id]: filename }));
        writeProjectorSyncState({ activeBgmTrack: null }, globalThis.localStorage, serverNow());
        window.clearTimeout(audioHintTimerRef.current);
        setAudioHint(`Missing file: ${filename}`);
        audioHintTimerRef.current = window.setTimeout(() => setAudioHint(''), 5000);
      } else if (msg.type === 'AUDIO_BLOCKED' && msg.track) {
        const matched = ALL_BGM_TRACKS.find(t => t.id === msg.track.id) || msg.track;
        showAudioStatus('Audio blocked on /projector tab — playing locally here until /projector is clicked', 4500);
        setActiveBgmTrack(matched);
        localAudioRef.current?.unlock();
        localAudioRef.current?.setVolume(volumeRef.current / 100);
        localAudioRef.current?.playTrack?.(matched, {
          crossfadeMs: 1500,
          onProgress: (prog) => {
            setTrackProgress({
              trackId: prog.trackId || null,
              currentTime: Number(prog.currentTime || 0),
              duration: Number(prog.duration || 0)
            });
          },
          onEnded: () => {
            setActiveBgmTrack(curr => (curr?.id === matched.id ? null : curr));
            setTrackProgress(curr => (curr.trackId === matched.id ? { trackId: null, currentTime: 0, duration: 0 } : curr));
            writeProjectorSyncState({ activeBgmTrack: null }, globalThis.localStorage, serverNow());
          }
        });
      } else if (msg.type === 'TRACK_PROGRESS') {
        setTrackProgress({
          trackId: msg.trackId || null,
          currentTime: Number(msg.currentTime || 0),
          duration: Number(msg.duration || 0)
        });
      } else if (msg.type === 'PROJECTOR_STATE') {
        setProjectorState(msg.state || null);
        if (msg.state?.connected) {
          if (msg.state.audioUnlocked && localAudioRef.current?.getActiveTrackId?.()) {
            localAudioRef.current.fadeOutTrack(800);
          }
          if (localAudioRef.current?.isBgmPlaying?.()) {
            localAudioRef.current.pauseBgm({ fadeMs: 800 });
          }
          if (!pushedInitial) {
            pushedInitial = true;
            if (msg.state.activeTrackId) {
              const matched = ALL_BGM_TRACKS.find(t => t.id === msg.state.activeTrackId);
              if (matched) setActiveBgmTrack(matched);
            }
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
          if (typeof msg.state?.forceShowStandings === 'boolean') {
            setForceShowStandings(msg.state.forceShowStandings);
          }
          if ('missionPassed' in (msg.state || {})) {
            setMissionPassed(msg.state.missionPassed || null);
          }
          if ('winnerReveal' in (msg.state || {})) {
            setWinnerReveal(msg.state.winnerReveal || null);
          }
          if ('redAlertData' in (msg.state || {})) {
            const alertObj = msg.state.redAlertData;
            window.clearTimeout(alertPreviewTimerRef.current);
            if (alertObj?.text && (!alertObj.expiresAt || alertObj.expiresAt > serverNow())) {
              setPreviewAlert(alertObj.text);
              alertPreviewTimerRef.current = window.setTimeout(
                () => setPreviewAlert(null),
                Math.max(250, (alertObj.expiresAt || serverNow() + 20000) - serverNow())
              );
            } else {
              setPreviewAlert(null);
            }
          }
        }
      } else if (msg.type === 'TENSION_ENDED') {
        window.clearTimeout(cueTimerRef.current);
        setActiveCue(curr => (curr === 'tension' ? null : curr));
      } else if (msg.type === 'PROJECTOR_CLOSED') {
        pushedInitial = false;
        window.clearTimeout(cueTimerRef.current);
        setActiveCue(null);
        setTrackProgress({ trackId: null, currentTime: 0, duration: 0 });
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

  useEffect(() => {
    if (initialSyncRef.current?.viewOverride && initialSyncRef.current.viewOverride !== 'auto') {
      commitSyncPatch({ viewOverride: 'auto' }, { type: 'SET_VIEW', view: 'auto' });
    }
  }, [commitSyncPatch]);

  useEffect(() => {
    if (previewState.round4Active !== prevRound4ActiveRef.current) {
      prevRound4ActiveRef.current = previewState.round4Active;
      setForceShowStandings(false);
      commitSyncPatch({ forceShowStandings: false });
    }
  }, [commitSyncPatch, previewState.round4Active]);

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

  /** Schedules the pre-event/break countdown and switches away from non-clock overrides when idle. */
  const startEventCountdown = (targetMs) => {
    setEventStartsAt(targetMs);
    if (!previewState.openRound && viewOverride !== 'auto' && viewOverride !== 'timer') {
      setViewOverride('auto');
      commitSyncPatch({ eventStartsAt: targetMs, viewOverride: 'auto' });
      return;
    }
    commitSyncPatch({ eventStartsAt: targetMs });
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

  const stopLocalMissionAudio = useCallback((fadeMs = 900) => {
    const el = localMissionAudioRef.current;
    if (!el) return;
    localMissionAudioRef.current = null;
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
  }, []);

  const handleViewOverride = useCallback((nextView) => {
    window.clearTimeout(alertPreviewTimerRef.current);
    setViewOverride(nextView);
    setMissionPassed(null);
    setWinnerReveal(null);
    setPreviewAlert(null);
    setActiveCue(null);
    stopLocalMissionAudio();
    localAudioRef.current?.stopFanfare?.();
    localAudioRef.current?.stopSiren?.();
    commitSyncPatch(
      { viewOverride: nextView, missionPassed: null, winnerReveal: null, redAlert: null },
      { type: 'SET_VIEW', view: nextView, clearOverlays: true }
    );
  }, [commitSyncPatch, stopLocalMissionAudio]);

  const redAlertActive = connected ? Boolean(projectorState?.redAlert) : Boolean(previewAlert);
  const hasActiveStageOverlay = Boolean(missionPassed || winnerReveal || redAlertActive);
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
        finaleAudio.play()?.catch?.(() => { });
      } catch { /* ignore */ }
    }
  }, [commitSyncPatch, connected, stopLocalMissionAudio, topWinner, volume]);

  const handleReturnToStage = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Clear active cue/overlay and return the projector to the normal stage?')
    ) {
      return;
    }
    window.clearTimeout(cueTimerRef.current);
    window.clearTimeout(alertPreviewTimerRef.current);
    setMissionPassed(null);
    setWinnerReveal(null);
    setPreviewAlert(null);
    setActiveCue(null);
    stopLocalMissionAudio();
    localAudioRef.current?.stopFanfare?.();
    localAudioRef.current?.stopSiren?.();
    commitSyncPatch(
      { missionPassed: null, winnerReveal: null, redAlert: null },
      { type: 'CLEAR_STAGE_OVERLAYS' }
    );
  }, [commitSyncPatch, stopLocalMissionAudio]);

  const handleMuteAllToggle = useCallback(() => {
    if (volume === 0) {
      const restored = prevVolumeRef.current || 80;
      setVolume(restored);
      localAudioRef.current?.setVolume(restored / 100);
      if (localMissionAudioRef.current) {
        localMissionAudioRef.current.volume = restored / 100;
      }
      commitSyncPatch(
        { volume: restored / 100, muted: false },
        { type: 'SET_VOLUME', volume: restored / 100 }
      );
      showAudioStatus(`Audio unmuted (${restored}%)`, 2500);
      return;
    }
    window.clearTimeout(cueTimerRef.current);
    window.clearTimeout(alertPreviewTimerRef.current);
    prevVolumeRef.current = volume;
    setVolume(0);
    setActiveBgmTrack(null);
    setTrackProgress({ trackId: null, currentTime: 0, duration: 0 });
    setActiveCue(null);
    setPreviewAlert(null);
    showAudioStatus('All audio muted', 2500);
    stopLocalMissionAudio(600);
    localAudioRef.current?.muteAll({ fadeMs: 600 });
    commitSyncPatch(
      { volume: 0, muted: true, redAlert: null, activeBgmTrack: null },
      { type: 'MUTE_ALL', fadeMs: 600 }
    );
  }, [commitSyncPatch, showAudioStatus, stopLocalMissionAudio, volume]);

  const handleStopBgm = useCallback(() => {
    window.clearTimeout(cueTimerRef.current);
    setActiveBgmTrack(null);
    setTrackProgress({ trackId: null, currentTime: 0, duration: 0 });
    commitSyncPatch({ activeBgmTrack: null }, { type: 'STOP_TRACK', fadeMs: 1500 });
    localAudioRef.current?.fadeOutTrack?.(1500);
    localAudioRef.current?.pauseBgm?.({ fadeMs: 1500 });
    showAudioStatus('Fading out audio (1.5s)', 2000);
  }, [commitSyncPatch, showAudioStatus]);

  const handlePlayBgmTrack = useCallback((track) => {
    if (!track) return;
    if (activeBgmTrack?.id === track.id) {
      handleStopBgm();
      return;
    }
    if (volume === 0) {
      showAudioStatus('Stage is muted (0%) — raise Master Volume to hear BGM.');
    }
    window.clearTimeout(cueTimerRef.current);
    setActiveCue(null);
    setActiveBgmTrack(track);
    setTrackProgress({ trackId: track.id, currentTime: 0, duration: 0 });
    const playOnRemoteProjector = Boolean(connected && projectorState?.audioUnlocked);
    commitSyncPatch({ activeBgmTrack: track }, playOnRemoteProjector ? { type: 'PLAY_TRACK', track } : null);
    if (!playOnRemoteProjector) {
      if (connected && !projectorState?.audioUnlocked) {
        showAudioStatus('Playing locally — click Enable Audio on /projector to route to projector tab', 4000);
      }
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playTrack?.(track, {
        crossfadeMs: 1500,
        onProgress: (prog) => {
          setTrackProgress({
            trackId: prog.trackId || null,
            currentTime: Number(prog.currentTime || 0),
            duration: Number(prog.duration || 0)
          });
        },
        onEnded: () => {
          setActiveBgmTrack(curr => (curr?.id === track.id ? null : curr));
          setTrackProgress(curr => (curr.trackId === track.id ? { trackId: null, currentTime: 0, duration: 0 } : curr));
          commitSyncPatch({ activeBgmTrack: null });
        },
        onBlocked: () => {
          setActiveBgmTrack(curr => (curr?.id === track.id ? null : curr));
          setTrackProgress(curr => (curr.trackId === track.id ? { trackId: null, currentTime: 0, duration: 0 } : curr));
          commitSyncPatch({ activeBgmTrack: null });
          showAudioStatus('Browser blocked playback — click once on the page and retry', 4000);
        },
        onMissing: (missingTrack) => {
          const filename = String(missingTrack.src || '').split('/').pop() || `${missingTrack.id}.mp3`;
          setActiveBgmTrack(curr => (curr?.id === missingTrack.id ? null : curr));
          setTrackProgress(curr => (curr.trackId === missingTrack.id ? { trackId: null, currentTime: 0, duration: 0 } : curr));
          setMissingTracks(curr => ({ ...curr, [missingTrack.id]: filename }));
          commitSyncPatch({ activeBgmTrack: null });
          showAudioStatus(`Missing file: ${filename}`, 5000);
        }
      });
    }
  }, [activeBgmTrack?.id, commitSyncPatch, connected, handleStopBgm, projectorState?.audioUnlocked, showAudioStatus, volume]);

  const handleToggleBgm = useCallback(() => {
    if (activeBgmTrack) {
      handleStopBgm();
      return;
    }
    const currentRoundDeck = ROUND_BGM_DECK.find(r => r.roundId === (controlRound?.id || 1)) || ROUND_BGM_DECK[0];
    handlePlayBgmTrack(currentRoundDeck.intro);
  }, [activeBgmTrack, controlRound?.id, handlePlayBgmTrack, handleStopBgm]);

  const activeBgmTrackRef = useRef(activeBgmTrack);
  const handlePlayBgmTrackRef = useRef(handlePlayBgmTrack);
  activeBgmTrackRef.current = activeBgmTrack;
  handlePlayBgmTrackRef.current = handlePlayBgmTrack;

  const liveOpenRoundId = previewState.openRound?.id ?? null;
  const liveOpenRoundClosesAt = previewState.openRound?.closes_at ?? null;
  useEffect(() => {
    if (!autoTriggerLast30s || volume <= 0 || !liveOpenRoundId || !liveOpenRoundClosesAt) {
      return undefined;
    }
    const triggerKey = `${liveOpenRoundId}:${liveOpenRoundClosesAt}`;
    if (autoTriggeredKeysRef.current.has(triggerKey)) return undefined;

    const closesAtMs = new Date(liveOpenRoundClosesAt).getTime();
    if (!Number.isFinite(closesAtMs)) return undefined;

    const roundDeck = ROUND_BGM_DECK.find(r => r.roundId === liveOpenRoundId);
    if (!roundDeck?.last30s) return undefined;

    let timerId = null;
    let pollId = null;

    const checkAndFire = () => {
      const remMs = closesAtMs - serverNow();
      if (remMs <= 0 || autoTriggeredKeysRef.current.has(triggerKey)) {
        window.clearTimeout(timerId);
        window.clearInterval(pollId);
        return;
      }
      if (remMs <= 30_250) {
        autoTriggeredKeysRef.current.add(triggerKey);
        window.clearTimeout(timerId);
        window.clearInterval(pollId);
        if (activeBgmTrackRef.current?.id !== roundDeck.last30s.id) {
          handlePlayBgmTrackRef.current(roundDeck.last30s);
          showAudioStatus(`Auto-triggered ${roundDeck.code} Last 30s (${roundDeck.last30s.title}) at 00:30`, 4000);
        }
      }
    };

    const initialRemMs = closesAtMs - serverNow();
    if (initialRemMs <= 0) return undefined;
    if (initialRemMs <= 35_000) {
      checkAndFire();
      if (!autoTriggeredKeysRef.current.has(triggerKey)) {
        pollId = window.setInterval(checkAndFire, 250);
      }
    } else {
      const waitMs = Math.min(Math.max(100, initialRemMs - 30_000), 2147483647);
      timerId = window.setTimeout(() => {
        checkAndFire();
        if (!autoTriggeredKeysRef.current.has(triggerKey)) {
          pollId = window.setInterval(checkAndFire, 250);
        }
      }, waitMs);
    }

    return () => {
      window.clearTimeout(timerId);
      window.clearInterval(pollId);
    };
  }, [autoTriggerLast30s, liveOpenRoundClosesAt, liveOpenRoundId, showAudioStatus, volume]);

  const winnerRevealAt = Number(winnerReveal?.revealAt || 0);
  const winnerCountdownMsLeft = winnerReveal && winnerRevealAt > winnerCountdownNow ? winnerRevealAt - winnerCountdownNow : 0;
  const winnerCountdownSecs = winnerCountdownMsLeft > 0 ? Math.max(1, Math.ceil(winnerCountdownMsLeft / 1000)) : 0;

  useEffect(() => {
    if (!winnerRevealAt || winnerRevealAt <= serverNow()) {
      setWinnerCountdownNow(serverNow());
      return undefined;
    }
    setWinnerCountdownNow(serverNow());
    const id = window.setInterval(() => {
      const cur = serverNow();
      setWinnerCountdownNow(cur);
      if (cur >= winnerRevealAt) {
        window.clearInterval(id);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [winnerRevealAt]);

  const handleFanfare = useCallback(() => {
    if (winnerReveal) {
      const stillCounting = Number(winnerReveal.revealAt || 0) > serverNow();
      if (
        typeof window !== 'undefined' &&
        !window.confirm(
          stillCounting
            ? 'Cancel the Winner Reveal countdown and return the projector to the normal stage?'
            : 'Clear Winner Reveal and return the projector to the normal stage?'
        )
      ) {
        return;
      }
      setWinnerReveal(null);
      setActiveCue(null);
      localAudioRef.current?.stopFanfare?.();
      commitSyncPatch({ winnerReveal: null }, { type: 'CLEAR_WINNER_REVEAL' });
      return;
    }
    const targetName = topWinner.teamName || 'Rank #1 Team';
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Start 10s Winner Reveal countdown for Rank #1 (${targetName}) with Midnight City drop & confetti?`)
    ) {
      return;
    }
    const startedAt = serverNow();
    const countdownMs = 10500;
    const payload = {
      teamName: targetName,
      score: topWinner.score,
      hasScore: topWinner.hasScore,
      tied: Boolean(topWinner.tied),
      members: topWinner.members || [],
      at: startedAt,
      revealAt: startedAt + countdownMs,
      countdownMs
    };
    setActiveBgmTrack(null);
    setWinnerCountdownNow(startedAt);
    setWinnerReveal(payload);
    flashCue('fanfare', 12500);
    commitSyncPatch({ winnerReveal: payload, activeBgmTrack: null }, { type: 'WINNER_REVEAL', winner: payload });
    if (!connected) {
      showAudioStatus(STAGE_AUDIO_HINT);
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playFanfare();
    }
  }, [commitSyncPatch, connected, flashCue, showAudioStatus, topWinner, volume, winnerReveal]);

  const handleConfettiBurst = useCallback((event) => {
    event?.stopPropagation?.();
    const burstId = Math.max(Date.now(), lastBurstIdRef.current + 1);
    lastBurstIdRef.current = burstId;
    setConfettiBurstId(burstId);
    commitSyncPatch({ confettiBurstId: burstId }, { type: 'TRIGGER_CONFETTI', burstId });
    showAudioStatus('Championship confetti burst fired!', 2000);
  }, [commitSyncPatch, showAudioStatus]);

  const resolveAlertText = useCallback(() => {
    if (customAlertText.trim()) return customAlertText.trim();
    const liveTwist = ctx.briefFor(4)?.update_text;
    if (liveTwist && liveTwist.trim() && !isRetiredRound4Twist(liveTwist)) return liveTwist.trim();
    const draft = readRound4TwistDraft();
    if (draft && draft.trim()) return draft.trim();
    return DEFAULT_ROUND_4_UPDATE;
  }, [ctx, customAlertText]);

  const r4Brief = ctx.briefFor(4);
  const r4ReleasedAt = r4Brief?.update_released_at || null;
  const r4ReleaseText = r4Brief?.update_text || null;
  useEffect(() => {
    if (!(d.briefs || []).length) return;
    const prev = seenR4ReleaseRef.current;
    if (prev === undefined) {
      seenR4ReleaseRef.current = r4ReleasedAt;
      if (r4ReleasedAt && !isRetiredRound4Twist(r4ReleaseText)) {
        const ageMs = serverNow() - new Date(r4ReleasedAt).getTime();
        if (ageMs > -10000 && ageMs < 25000) {
          const text = String(r4ReleaseText || '').trim() || DEFAULT_ROUND_4_UPDATE;
          const nowTs = serverNow();
          window.clearTimeout(alertPreviewTimerRef.current);
          setPreviewAlert(text);
          alertPreviewTimerRef.current = window.setTimeout(() => setPreviewAlert(null), 20000);
          commitSyncPatch({ redAlert: { text, at: nowTs, expiresAt: nowTs + 20000 } });
        }
      }
      return;
    }
    if (r4ReleasedAt && r4ReleasedAt !== prev) {
      seenR4ReleaseRef.current = r4ReleasedAt;
      if (!isRetiredRound4Twist(r4ReleaseText)) {
        const text = String(r4ReleaseText || '').trim() || DEFAULT_ROUND_4_UPDATE;
        const nowTs = serverNow();
        window.clearTimeout(alertPreviewTimerRef.current);
        setPreviewAlert(text);
        alertPreviewTimerRef.current = window.setTimeout(() => setPreviewAlert(null), 20000);
        commitSyncPatch(
          { redAlert: { text, at: nowTs, expiresAt: nowTs + 20000 } },
          connected ? { type: 'TRIGGER_RED_ALERT', text } : null
        );
      }
    } else if (!r4ReleasedAt) {
      seenR4ReleaseRef.current = null;
    }
  }, [commitSyncPatch, connected, d.briefs, r4ReleaseText, r4ReleasedAt]);

  const handleRedAlert = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Trigger Red Alert siren and emergency banner across the projector stage?')
    ) {
      return;
    }
    const twist = resolveAlertText();
    const alertText = twist || DEFAULT_ROUND_4_UPDATE;
    const nowTs = serverNow();
    window.clearTimeout(alertPreviewTimerRef.current);
    setPreviewAlert(alertText);
    alertPreviewTimerRef.current = window.setTimeout(() => setPreviewAlert(null), 20000);
    commitSyncPatch(
      { redAlert: { text: alertText, at: nowTs, expiresAt: nowTs + 20000 } },
      { type: 'TRIGGER_RED_ALERT', text: alertText }
    );
    if (!connected) {
      showAudioStatus(STAGE_AUDIO_HINT);
      localAudioRef.current?.unlock();
      localAudioRef.current?.setVolume(volume / 100);
      localAudioRef.current?.playSiren();
    }
  }, [commitSyncPatch, connected, resolveAlertText, showAudioStatus, volume]);

  const handleClearRedAlert = useCallback(() => {
    window.clearTimeout(alertPreviewTimerRef.current);
    setPreviewAlert(null);
    localAudioRef.current?.stopSiren?.();
    commitSyncPatch({ redAlert: null }, { type: 'CLEAR_RED_ALERT' });
  }, [commitSyncPatch]);

  const handleTestAudio = useCallback(() => {
    if (volume === 0) {
      showAudioStatus('Stage output is muted (0%) — raise Master Volume first.');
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
      } else if (key === 'w') {
        event.preventDefault();
        handleFanfare();
      } else if (key === 'c') {
        event.preventDefault();
        handleConfettiBurst();
      } else if (key === 'r') {
        event.preventDefault();
        handleRedAlert();
      } else if (key === 'x') {
        event.preventDefault();
        handleMuteAllToggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleConfettiBurst, handleFanfare, handleMuteAllToggle, handleRedAlert, handleToggleBgm]);

  const onAirModeLabel = missionPassed
    ? 'Mission Passed'
    : winnerCountdownSecs > 0
      ? `Winner in ${winnerCountdownSecs}s`
      : winnerReveal
        ? 'Winner Reveal'
        : redAlertActive
          ? 'Red Alert'
          : viewOverride === 'auto'
            ? `Auto (${previewState.activeView})`
            : `Pinned (${previewState.activeView})`;

  const roundChoices = d.rounds.length ? d.rounds : ROUNDS;
  const rawMinutes = String(minutesInput ?? '').trim();
  const parsedRawMinutes = Number(rawMinutes);
  const parsedMinutes = rawMinutes !== '' && Number.isFinite(parsedRawMinutes)
    ? Math.max(1, Math.min(120, Math.round(parsedRawMinutes)))
    : (controlRound?.duration_minutes || 15);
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

      <section className="pc-card pc-onair" aria-label="On air status">
        <div className="pc-onair-bar">
          <div className="pc-onair-left">
            <span className="pc-status-strip">
              <span className={`pc-dot ${connected ? 'is-live' : ''}`} aria-hidden="true" />
              <span>
                On air · {onAirModeLabel}
                {previewState.hideStandings && !hasActiveStageOverlay ? ' · Standings hidden' : ''}
              </span>
            </span>
          </div>

          <div className="pc-onair-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="pc-btn-ghost"
              aria-label="Toggle Round Rules on stage"
              aria-expanded={!rulesCollapsed}
              onClick={() => {
                const next = !rulesCollapsed;
                setRulesCollapsed(next);
                commitSyncPatch({ rulesCollapsed: next }, { type: 'SET_RULES_COLLAPSED', collapsed: next });
              }}
            >
              <span>{rulesCollapsed ? 'Show stage rules' : 'Collapse stage rules'}</span>
            </button>

            {isHost && (
              <button
                type="button"
                className="pc-btn-ghost"
                disabled={saving}
                onClick={async () => {
                  const currentlyHidden = previewState.hideStandings;
                  if (currentlyHidden) {
                    setForceShowStandings(true);
                    commitSyncPatch({ forceShowStandings: true });
                    if (!d.settings.leaderboard_visible) {
                      await act(
                        () => api.updateSettings({ leaderboard_visible: true }),
                        previewState.round4Active
                          ? 'Standings manually shown on stage for Round 4.'
                          : 'Leaderboard is now visible.'
                      );
                    }
                  } else {
                    setForceShowStandings(false);
                    commitSyncPatch({ forceShowStandings: false });
                    if (!previewState.round4Active && d.settings.leaderboard_visible) {
                      await act(
                        () => api.updateSettings({ leaderboard_visible: false }),
                        'Leaderboard hidden from stage and students.'
                      );
                    }
                  }
                }}
              >
                {previewState.hideStandings ? <Eye size={15} weight="duotone" /> : <EyeSlash size={15} weight="duotone" />}
                <span>{previewState.hideStandings ? 'Show standings' : 'Hide standings'}</span>
              </button>
            )}
          </div>
        </div>
        {viewOverride === 'leaderboard' && previewState.hideStandings && (
          <p className="hint" style={{ marginTop: 10 }}>
            {previewState.round4Active
              ? 'Round 4 is active — standings are hidden until Round 4 closes or you click Show standings.'
              : 'Standings are currently hidden — stage shows Suspense until you click Show standings.'}
          </p>
        )}
      </section>

      <div className="pc-sticky-mode-pill">
        <LimelightNav
          items={VIEW_MODES}
          activeId={viewOverride}
          onChange={handleViewOverride}
          ariaLabel="Projector view override"
        />
      </div>

      <section className="pc-card pc-countdown-card" aria-label="Event Start Countdown">
        <div className="pc-countdown-row">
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
              const base = serverNow();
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
                if (Number.isFinite(mins) && mins > 0 && mins <= 1440) {
                  target = base + Math.round(mins * 60_000);
                }
              }
              if (target) {
                startEventCountdown(target);
              } else {
                showAudioStatus('Enter countdown minutes (1–1440) or HH:MM time.');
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
                    setCountdownInput(String(m));
                    startEventCountdown(serverNow() + m * 60_000);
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
                ? `Stage timer (${previewState.timerRound.name}): ${previewState.timerSubmittedCount} / ${d.teams.length} team${d.teams.length === 1 ? '' : 's'} submitted`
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
        <section className="pc-card pc-audio" aria-label="Audio and stage cues">
          {/* Part 1: Top Bar (Master Controls) */}
          <div className="pc-section-head">
            <h2>Audio &amp; Stage Cues</h2>
            <button type="button" className="pc-test-link" onClick={handleTestAudio}>
              <Waveform size={14} weight="duotone" />
              <span>Test Audio</span>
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
              Master Volume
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
            <button
              type="button"
              className={`pc-btn-danger-ghost ${volume === 0 ? 'is-muted' : ''}`}
              onClick={handleMuteAllToggle}
              aria-pressed={volume === 0}
            >
              {volume === 0 ? <SpeakerHigh size={15} weight="duotone" /> : <SpeakerSlash size={15} weight="duotone" />}
              <span>{volume === 0 ? 'Unmute' : 'Mute All'}</span>
            </button>
          </div>

          {audioHint && (
            <div className="pc-audio-hint" role="status">
              <span>{audioHint}</span>
            </div>
          )}

          {/* Part 2: Stage Cues (Clean 3-Column Grid + Red Alert Input + Return to Stage) */}
          <div className="pc-subsection" aria-label="Stage cues">
            <div className="pc-subsection-head">
              <span className="rubric-label">Stage Cues</span>
              <button
                type="button"
                className={`pc-btn-return ${hasActiveStageOverlay ? 'is-active' : ''}`}
                onClick={handleReturnToStage}
                disabled={!hasActiveStageOverlay}
              >
                <ArrowCounterClockwise size={14} weight="duotone" />
                <span>Return to Stage</span>
              </button>
            </div>

            <div className="pc-cues-grid pc-cues-grid-3">
              <button
                type="button"
                className={`pc-tile pc-tile-danger ${redAlertActive ? 'is-playing' : ''}`}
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

              <div className={`pc-tile pc-tile-winner ${winnerReveal || activeCue === 'fanfare' ? 'is-playing' : ''}`}>
                <button
                  type="button"
                  className="pc-tile-cover-btn"
                  onClick={handleFanfare}
                  aria-label="Toggle Winner Reveal on projector stage (W)"
                />
                <div className="pc-tile-winner-head">
                  <span className="pc-tile-left">
                    <Trophy size={20} weight="duotone" />
                    <span className="pc-tile-text">
                      <b>Winner Reveal</b>
                      <small>
                        {winnerCountdownSecs > 0
                          ? `Revealing in ${winnerCountdownSecs}s — click to cancel`
                          : winnerReveal
                            ? 'Live on stage — click to clear'
                            : '10s countdown · Beat drop'}
                      </small>
                    </span>
                  </span>
                  <div className="pc-tile-winner-actions">
                    {(winnerReveal || activeCue === 'fanfare') && <EqualizerBars />}
                    <button
                      type="button"
                      className="pc-confetti-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfettiBurst(e);
                      }}
                      title="Fire championship confetti burst (C)"
                      aria-label="Fire confetti burst (C)"
                    >
                      <span aria-hidden="true">🎉</span>
                      <span>Confetti</span>
                    </button>
                    <kbd className="pc-keycap" title="Toggle Winner Reveal (W)">W</kbd>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className={`pc-tile pc-tile-finale ${missionPassed ? 'is-playing' : ''}`}
                onClick={missionPassed ? handleReturnToStage : handleTriggerMissionPassed}
              >
                <span className="pc-tile-left">
                  <Crown size={20} weight="duotone" />
                  <span className="pc-tile-text">
                    <b>Mission Passed</b>
                    <small>{missionPassed ? 'Active — click to clear' : 'Finale "Respect +" cue'}</small>
                  </span>
                </span>
                {missionPassed && (
                  <span className="pc-tile-right">
                    <EqualizerBars />
                  </span>
                )}
              </button>
            </div>

            <div className="pc-alert-row">
              <input
                aria-label="Custom Red Alert announcement"
                maxLength={300}
                value={customAlertText}
                onChange={e => setCustomAlertText(e.target.value)}
                placeholder="Optional Red Alert message (defaults to Round 4 twist)…"
              />
              {redAlertActive && (
                <button type="button" className="pc-btn-ghost" onClick={handleClearRedAlert}>
                  <X size={15} weight="duotone" />
                  <span>Clear Alert</span>
                </button>
              )}
            </div>
          </div>

          {/* Part 3: 4-Round Stage BGM Deck */}
          <div className="pc-subsection pc-bgm-deck" aria-label="Event BGM Deck">
            <div className="pc-subsection-head">
              <div className="pc-bgm-title-wrap">
                <span className="rubric-label">Event BGM Deck</span>
                {activeBgmTrack ? (
                  <span className="pc-bgm-nowplaying" role="status">
                    <EqualizerBars />
                    <span>{activeBgmTrack.title}</span>
                    {trackProgress.trackId === activeBgmTrack.id && trackProgress.duration > 0 && (
                      <span className="pc-bgm-clock">
                        {formatSeconds(trackProgress.currentTime)} / {formatSeconds(trackProgress.duration)}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="pc-bgm-idle">Idle</span>
                )}
              </div>

              <div className="pc-bgm-header-actions">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoTriggerLast30s}
                  className={`pc-autotrig-toggle ${autoTriggerLast30s ? 'is-on' : ''}`}
                  onClick={() => setAutoTriggerLast30s(v => !v)}
                  title="Automatically trigger the running round's LAST 30S track when its timer reaches 00:30"
                >
                  <Lightning size={13} weight="fill" />
                  <span>Auto-trigger Last 30s at 00:30</span>
                  <span className="pc-autotrig-pill">{autoTriggerLast30s ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  className="pc-btn-ghost"
                  onClick={handleStopBgm}
                  disabled={!activeBgmTrack}
                >
                  <PauseCircle size={15} weight="duotone" />
                  <span>Stop / Fade Out</span>
                </button>
              </div>
            </div>

            <div className="pc-bgm-deck-list">
              {ROUND_BGM_DECK.map((roundDeck) => {
                const isPlayingInRound = activeBgmTrack?.id === roundDeck.intro.id || activeBgmTrack?.id === roundDeck.last30s.id;
                const isRoundActive = liveOpenRoundId === roundDeck.roundId || (!liveOpenRoundId && controlRound?.id === roundDeck.roundId) || isPlayingInRound;
                const pads = [
                  { badge: 'INTRO', track: roundDeck.intro },
                  { badge: 'LAST 30S', track: roundDeck.last30s }
                ];
                return (
                  <div
                    key={roundDeck.roundId}
                    className={`pc-bgm-round-card ${isRoundActive ? 'is-active' : ''}`}
                  >
                    <div className="pc-bgm-round-head">
                      <span className="pc-bgm-round-name">{roundDeck.label}</span>
                      {isRoundActive && (
                        <span className="pc-bgm-round-badge">ACTIVE</span>
                      )}
                    </div>

                    <div className="pc-bgm-pads">
                      {pads.map(({ badge, track }) => {
                        const isPlaying = activeBgmTrack?.id === track.id;
                        const missingFilename = missingTracks[track.id];
                        const hasProgress = isPlaying && trackProgress.trackId === track.id && trackProgress.duration > 0;
                        const progressPct = hasProgress
                          ? Math.min(100, Math.max(0, (trackProgress.currentTime / trackProgress.duration) * 100))
                          : 0;
                        const isLast30 = track.slot === 'last30';
                        return (
                          <button
                            key={track.id}
                            type="button"
                            className={`pc-bgm-pad ${isLast30 ? 'is-last30' : 'is-intro'} ${isPlaying ? 'is-playing' : ''} ${missingFilename ? 'is-missing' : ''}`}
                            onClick={() => handlePlayBgmTrack(track)}
                          >
                            <span className="pc-bgm-pad-top">
                              <span className={`pc-bgm-pad-badge ${isLast30 ? 'is-last30' : 'is-intro'}`}>
                                {badge}
                              </span>
                              <span className="pc-bgm-pad-status">
                                {missingFilename
                                  ? 'MISSING'
                                  : hasProgress
                                    ? `${formatSeconds(trackProgress.currentTime)} / ${formatSeconds(trackProgress.duration)}`
                                    : isPlaying
                                      ? 'PLAYING'
                                      : isLast30 && liveOpenRoundId === roundDeck.roundId && autoTriggerLast30s
                                        ? 'AUTO 00:30'
                                        : null}
                              </span>
                            </span>
                            <span className="pc-bgm-pad-title">
                              {isPlaying ? <EqualizerBars /> : <Play size={12} weight="fill" />}
                              <span>{missingFilename ? `Missing file: ${missingFilename}` : track.title}</span>
                            </span>
                            {isPlaying && (
                              <span className="pc-bgm-pad-bar" aria-hidden="true">
                                <span
                                  className="pc-bgm-pad-bar-fill"
                                  style={{ width: `${Math.max(4, progressPct)}%` }}
                                />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <div className="pc-preview-col" aria-label="Live 16:9 stage monitor preview">
          <Stage
            ctx={ctx}
            previewMode
            previewViewOverride={viewOverride}
            previewForceShowStandings={forceShowStandings}
            previewRulesCollapsed={rulesCollapsed}
            previewRedAlert={previewAlert}
            previewCue={activeCue}
            previewMissionPassed={missionPassed}
            previewWinnerReveal={winnerReveal}
            previewConfettiBurstId={confettiBurstId}
            previewEventStartsAt={eventStartsAt}
          />
        </div>
      </div>
    </div>
  );
}
