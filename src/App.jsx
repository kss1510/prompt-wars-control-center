import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { RosterEditor, rosterRows, rosterArrays } from './components/roster.jsx';
import { supabase, configured } from './lib/supabase';
import { createSupabaseApi } from './lib/api';
import { MAX_TOTAL, EVENT_DEFAULTS } from './data';
import { buildLeaderboard, roundFor, teamRegistrationError, isRoundAccepting, isRoundClosed } from './lib/rules';
import { serverNow, syncClockWithOrigin, useDeadlineTick } from './lib/clock';
import { buildAutoSubmitPayload, clearSubDraft, submissionDraftKey } from './lib/submissionDrafts';
import { clearForgeDraft } from './lib/forgeDraft';
import { DemoBanner } from './components/ui';
import { Overview } from './pages/Overview';
import { TopographicLines } from './components/ui/topographic-lines';
import { Sidebar, MobileTopBar } from './components/Sidebar';
import { ImmersiveOverlay } from './components/ImmersiveOverlay';
import { useWakeLock } from './lib/wakeLock';
import { useImmersiveMode } from './lib/immersiveMode';
import { notifyProjectorReload } from './lib/projectorChannel';
import {
  ArrowsClockwise,
  ChatCircleDots,
  CheckCircle,
  ClipboardText,
  Code,
  Cpu,
  Flag,
  GearSix,
  GridFour,
  MagicWand,
  ProjectorScreenChart,
  ShieldCheck,
  SquaresFour,
  Trophy,
  Users,
  X
} from '@phosphor-icons/react';

const Submissions = lazy(() => import('./pages/Submissions').then(m => ({ default: m.Submissions })));
const Tracker = lazy(() => import('./pages/Tracker').then(m => ({ default: m.Tracker })));
const Leaderboard = lazy(() => import('./pages/Leaderboard').then(m => ({ default: m.Leaderboard })));
const TeamsPage = lazy(() => import('./pages/Teams').then(m => ({ default: m.TeamsPage })));
const RoundsPage = lazy(() => import('./pages/Rounds').then(m => ({ default: m.RoundsPage })));
const PlatformsPage = lazy(() => import('./pages/Platforms').then(m => ({ default: m.PlatformsPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then(m => ({ default: m.SettingsPage })));
const ForgePage = lazy(() => import('./pages/Forge').then(m => ({ default: m.ForgePage })));
const ChatbotPage = lazy(() => import('./pages/Chatbot').then(m => ({ default: m.ChatbotPage })));
const MonitorPage = lazy(() => import('./pages/Monitor').then(m => ({ default: m.MonitorPage })));
const Projector = lazy(() => import('./pages/Projector').then(m => ({ default: m.Projector })));
const ProjectorControl = lazy(() => import('./pages/ProjectorControl').then(m => ({ default: m.ProjectorControl })));
const SubmissionModal = lazy(() => import('./components/modals').then(m => ({ default: m.SubmissionModal })));
const ReviewModal = lazy(() => import('./components/modals').then(m => ({ default: m.ReviewModal })));
const TeamModal = lazy(() => import('./components/modals').then(m => ({ default: m.TeamModal })));
const ImportModal = lazy(() => import('./components/modals').then(m => ({ default: m.ImportModal })));
const VenomButton = lazy(() => import('@/components/venom-button').then(m => ({ default: m.VenomButton })));

const isDemoBuild = import.meta.env.VITE_DEMO_MODE === '1';
const demoApiPromise = isDemoBuild ? import('./lib/demoApi').then(m => m.createDemoApi()) : null;
const supabaseApi = !isDemoBuild && configured ? createSupabaseApi(supabase) : null;

const NAV = [
  { id: 'overview', label: 'Overview', icon: SquaresFour, group: 'Live' },
  { id: 'tracker', label: 'Round tracker', icon: GridFour, staff: true, group: 'Live' },
  { id: 'monitor', label: 'Team monitor', icon: Flag, staff: true, group: 'Live' },
  { id: 'submissions', label: 'Submissions', icon: ClipboardText, staff: true, group: 'Live' },
  { id: 'leaderboard', label: 'Leaderboard', icon: Trophy, group: 'Live' },
  { id: 'teams', label: 'Teams', icon: Users, host: true, group: 'Setup' },
  { id: 'rounds', label: 'Rounds & scoring', icon: MagicWand, group: 'Setup' },
  { id: 'platforms', label: 'AI platforms', icon: Cpu, group: 'Setup' },
  { id: 'settings', label: 'Event settings', icon: GearSix, host: true, group: 'Setup' },
  { id: 'chatbot', label: 'Round 2 chatbot', icon: ChatCircleDots, group: 'Tools' },
  { id: 'forge', label: 'Round 3 checker', icon: Code, group: 'Tools' },
  { id: 'projector-control', label: 'Projector control', icon: ProjectorScreenChart, staff: true, group: 'Tools' }
];
const EMPTY = { teams: [], memberships: [], submissions: [], scores: [], roundScores: [], settings: EVENT_DEFAULTS, rounds: [], platforms: [], selections: [], profiles: [], audit: [], briefs: [], judgeNotes: [], chatConfig: null, chatMessages: [], teamFlags: [] };

export default function App() {
  const [api, setApi] = useState(() => supabaseApi);
  const [session, setSession] = useState(null);
  const [authChecked, setAuthChecked] = useState(!isDemoBuild && !supabaseApi);
  const [d, setD] = useState(null);
  const [pathname, setPathname] = useState(() => window.location.pathname || '/');
  const [page, setPage] = useState(() => window.location.pathname === '/projector-control' ? 'projector-control' : 'overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => { try { return localStorage.getItem('pw-sidebar-collapsed') === '1'; } catch { return false; } });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [previewAuthScreen, setPreviewAuthScreen] = useState(false);

  const dRef = useRef(d);
  const sessionRef = useRef(session);
  const modalRef = useRef(modal);
  const liveDraftRef = useRef(null);
  const autoSubmittedRef = useRef(new Set());
  const autoSubmitBusyRef = useRef(new Set());
  const autoScoringIdsRef = useRef(new Set());
  const loadSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(null);
  const queuedDeferredRef = useRef(null);
  const lastSuccessSyncRef = useRef(Date.now());
  dRef.current = d;
  sessionRef.current = session;
  modalRef.current = modal;

  useEffect(() => {
    if (!demoApiPromise) return;
    let cancelled = false;
    demoApiPromise.then(inst => {
      if (!cancelled) setApi(inst);
    });
    return () => { cancelled = true; };
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem('pw-sidebar-collapsed', next ? '1' : '0'); } catch { }
      return next;
    });
  }, []);

  const navigatePage = useCallback(nextId => {
    const nextPath = nextId === 'projector-control' ? '/projector-control' : '/';
    if (window.location.pathname !== nextPath) window.history.pushState(null, '', nextPath);
    setPathname(nextPath);
    setPage(nextId);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const next = window.location.pathname || '/';
      setPathname(next);
      if (next === '/projector-control') setPage('projector-control');
      else if (next === '/') setPage(cur => cur === 'projector-control' ? 'overview' : cur);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Each confirmation gets its own 4 seconds; a newer message cancels the older message's timer.
  const noticeTimer = useRef(null);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const say = useCallback(msg => {
    window.clearTimeout(noticeTimer.current);
    setNotice(msg);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 4000);
  }, []);
  const fail = useCallback(err => { console.error(err); setError(err?.message || String(err)); }, []);

  const loadData = useCallback(async ({ clearError = true, tables = null } = {}, deferred = null) => {
    const user = sessionRef.current?.user;
    if (!api || !user) {
      deferred?.resolve();
      return;
    }
    if (inFlightRef.current) {
      const prev = queuedRef.current;
      const nextTables = tables === null || (prev && prev.tables === null)
        ? null
        : [...new Set([...(prev?.tables || []), ...tables])];
      queuedRef.current = { clearError: Boolean(prev?.clearError || clearError), tables: nextTables };
      if (!queuedDeferredRef.current) {
        let resolve;
        const promise = new Promise(r => { resolve = r; });
        queuedDeferredRef.current = { promise, resolve };
      }
      return queuedDeferredRef.current.promise;
    }
    inFlightRef.current = true;
    const seq = ++loadSeqRef.current;
    // Defer 300 KB Round 3 HTML blobs until someone opens ReviewModal or edits that submission.
    const includeHtml = false;
    setLoading(true);
    try {
      const data = tables?.length && api.loadTables && dRef.current
        ? await api.loadTables(user, tables, dRef.current, { includeHtml })
        : await api.loadAll(user, { includeHtml });
      if (seq === loadSeqRef.current && sessionRef.current?.user?.id === user.id) {
        setD(data);
        lastSuccessSyncRef.current = Date.now();
        if (clearError) setError('');
      }
    } catch (e) {
      if (seq === loadSeqRef.current) fail(e);
    } finally {
      inFlightRef.current = false;
      if (seq === loadSeqRef.current) setLoading(false);
      deferred?.resolve();
      const nextJob = queuedRef.current;
      const nextDeferred = queuedDeferredRef.current;
      if (nextJob && sessionRef.current?.user) {
        queuedRef.current = null;
        queuedDeferredRef.current = null;
        await loadData(nextJob, nextDeferred);
      } else {
        queuedRef.current = null;
        queuedDeferredRef.current = null;
        nextDeferred?.resolve();
      }
    }
  }, [api, fail]);

  useEffect(() => { syncClockWithOrigin(); }, []);
  useEffect(() => {
    if (!api) {
      if (!isDemoBuild) { setLoading(false); setAuthChecked(true); }
      return;
    }
    let active = true;
    api.auth.getSession().then(s => {
      if (!active) return;
      setSession(s);
      setAuthChecked(true);
      if (!s) setLoading(false);
    });
    const unsub = api.auth.onChange(next => {
      const prevUid = sessionRef.current?.user?.id ?? null;
      const nextUid = next?.user?.id ?? null;
      if (prevUid !== nextUid) {
        loadSeqRef.current++;
        queuedRef.current = null;
        queuedDeferredRef.current?.resolve();
        queuedDeferredRef.current = null;
      }
      setSession(next);
      setAuthChecked(true);
      setPreviewAuthScreen(false);
      if (!next) { setD(null); setLoading(false); setPage('overview'); }
    });
    return () => { active = false; unsub?.(); };
  }, [api]);
  useEffect(() => { if (api && session?.user) loadData(); }, [api, session?.user?.id, loadData]);

  // Warm up role-relevant lazy chunks on idle after initial data renders so navigation feels instant.
  const loadedRole = d?.profile?.role;
  useEffect(() => {
    if (!loadedRole || typeof window === 'undefined') return;
    const warm = () => {
      import('./pages/Rounds');
      import('./pages/Leaderboard');
      import('./components/modals');
      if (loadedRole === 'host' || loadedRole === 'judge') {
        import('./pages/Submissions');
        import('./pages/Tracker');
        import('./pages/ProjectorControl');
      }
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 1500 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(warm, 300);
    return () => window.clearTimeout(id);
  }, [loadedRole]);

  // Coalesce Realtime bursts into selective table refreshes with jitter to avoid 60-client thundering herds,
  // and recover cleanly on focus/visibility/online/reconnect.
  useEffect(() => {
    if (!api || !session) return;
    let timer = null;
    let rtSubscribed = api.mode === 'demo';
    const dirtyTables = new Set();

    const flushDirty = () => {
      const tables = dirtyTables.size ? [...dirtyTables] : null;
      dirtyTables.clear();
      loadData({ clearError: false, tables });
    };
    const refreshFull = () => {
      clearTimeout(timer);
      dirtyTables.clear();
      loadData({ clearError: false });
    };
    const stop = api.subscribe(
      payload => {
        if (payload?.table) dirtyTables.add(payload.table);
        const role = dRef.current?.profile?.role;
        const delay = api.mode === 'demo' ? 40 : (role === 'student' ? 450 + Math.floor(Math.random() * 650) : 300);
        clearTimeout(timer);
        timer = setTimeout(flushDirty, delay);
      },
      status => {
        const wasConnected = rtSubscribed;
        rtSubscribed = status === 'SUBSCRIBED';
        if (rtSubscribed && !wasConnected && Date.now() - lastSuccessSyncRef.current >= 2000) {
          refreshFull();
        }
      }
    );
    const onResume = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastSuccessSyncRef.current >= 3000) refreshFull();
    };
    const onOnline = () => {
      if (Date.now() - lastSuccessSyncRef.current >= 1500) refreshFull();
    };
    window.addEventListener('focus', onResume);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onResume);
    const poll = api.mode === 'supabase'
      ? window.setInterval(() => {
          const minGap = rtSubscribed ? 40000 : 12000;
          if (document.visibilityState === 'visible' && Date.now() - lastSuccessSyncRef.current >= minGap) refreshFull();
        }, 15000)
      : null;
    return () => {
      clearTimeout(timer);
      if (poll) window.clearInterval(poll);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onResume);
      stop();
    };
  }, [api, session?.user?.id, loadData]);

  /** Host: re-run the AI judge for one submission now. */
  const autoScore = useCallback(async id => {
    if (!api || autoScoringIdsRef.current.has(id)) return;
    autoScoringIdsRef.current.add(id);
    say('The AI judge is scoring this submission…');
    try { const r = await api.aiScore(id); if (r?.status === 'scored') say(`Scored by the AI judge${r.total != null ? `: ${r.total} points` : ''}.`); }
    catch (e) { setError(e.message); }
    finally { autoScoringIdsRef.current.delete(id); await loadData(); }
  }, [api, loadData, say]);

  // The host's open portal runs the AI judge: when a round closes, every unscored submission in it is
  // scored together in batches (a few AI requests per round — fits the free tier). Busy or failed
  // batches are retried on the next tick.
  const aiAttempts = useRef({});
  const aiRunning = useRef(false);
  const aiTickRef = useRef(null);
  const runAiTick = useCallback(async () => {
    const cur = dRef.current;
    if (!api || cur?.profile?.role !== 'host' || !cur?.settings?.ai_judging) return;
    const now = serverNow();
    for (const r of cur.rounds || []) {
      if (isRoundAccepting(r, now)) aiAttempts.current[r.id] = 0;
    }
    if (aiRunning.current) return;
    const stale = now - 180000;
    const due = (cur.rounds || []).filter(r => {
      if (!isRoundClosed(r, now) || (aiAttempts.current[r.id] || 0) >= 8) return false;
      // Leave a 2.5s grace window right after round close so student auto-submits arrive before batch 1.
      const closesMs = r.closes_at ? new Date(r.closes_at).getTime() : NaN;
      if (Number.isFinite(closesMs) && now >= closesMs && now - closesMs < 2500) return false;
      return (cur.submissions || []).some(s =>
        s.round_id === r.id && s.status !== 'Rejected' && (s.ai_status === 'pending' || s.ai_status === 'failed' || (s.ai_status === 'scoring' && new Date(s.updated_at || s.created_at).getTime() < stale)));
    });
    if (!due.length) return;
    aiRunning.current = true;
    try {
      for (const r of due) {
        for (let batch = 0; batch < 4; batch++) {
          if (!dRef.current?.settings?.ai_judging) break;
          let res;
          try { res = await api.aiScoreRound(r.id); }
          catch { aiAttempts.current[r.id] = (aiAttempts.current[r.id] || 0) + 1; break; /* retried next tick */ }
          if (res?.scored) {
            aiAttempts.current[r.id] = 0;
            say(`AI judge scored ${res.scored} submission${res.scored === 1 ? '' : 's'} in Round ${r.id}.`);
          } else {
            aiAttempts.current[r.id] = (aiAttempts.current[r.id] || 0) + 1;
            break;
          }
          if (!res?.remaining) { aiAttempts.current[r.id] = 0; break; }
          await new Promise(ok => setTimeout(ok, 4000));
        }
      }
    } finally { aiRunning.current = false; loadData({ clearError: false }); }
  }, [api, loadData, say]);
  aiTickRef.current = runAiTick;

  const isHostAiOn = Boolean(api && d?.profile?.role === 'host' && d?.settings?.ai_judging);
  useEffect(() => {
    if (!isHostAiOn) return;
    const timer = setInterval(() => { aiTickRef.current?.(); }, 20000);
    aiTickRef.current?.();
    return () => clearInterval(timer);
  }, [isHostAiOn]);

  // Auto-submit any unsaved team draft (modal open, closed draft, Round 2 chat, or Round 3 checker) when timer expires or host closes round.
  const deadlineNow = useDeadlineTick(d?.rounds);

  // Trigger promptly when a round closes or a submission enters pending/failed without resetting the 20s interval.
  // Give a brief 2.5s grace window right after round close so student auto-submits land before batch 1 goes to Gemini.
  const closedRoundSignature = (d?.rounds || []).map(r => `${r.id}:${r.status}:${isRoundClosed(r, deadlineNow) ? '1' : '0'}:${r.closes_at || ''}`).join('|');
  const pendingSubsCount = (d?.submissions || []).filter(s => s.status !== 'Rejected' && (s.ai_status === 'pending' || s.ai_status === 'failed')).length;
  useEffect(() => {
    if (!isHostAiOn || pendingSubsCount <= 0) return;
    const curNow = serverNow();
    const justClosedMs = (dRef.current?.rounds || [])
      .map(r => (r.closes_at ? curNow - new Date(r.closes_at).getTime() : -1))
      .find(age => age >= 0 && age < 2600);
    if (justClosedMs !== undefined) {
      const id = window.setTimeout(() => aiTickRef.current?.(), Math.max(150, 2600 - justClosedMs));
      return () => window.clearTimeout(id);
    }
    aiTickRef.current?.();
  }, [isHostAiOn, closedRoundSignature, pendingSubsCount]);

  useEffect(() => {
    if (!api?.autoSubmitRound || !d?.profile || !session?.user) return;
    if (['host', 'judge'].includes(d.profile.role)) return;
    const myTeamId = d.memberships.find(m => m.user_id === d.profile.id)?.team_id ?? null;
    if (!myTeamId) return;

    const candidates = (d.rounds || []).filter(r => {
      if (!r || r.status === 'upcoming' || !r.opens_at || !r.closes_at) return false;
      const closesMs = new Date(r.closes_at).getTime();
      if (!Number.isFinite(closesMs)) return false;
      const withinGrace = r.status === 'closed'
        ? deadlineNow >= closesMs - 1500
        : deadlineNow >= closesMs;
      return withinGrace && deadlineNow <= closesMs + 120_000;
    });
    if (!candidates.length) return;

    const expectedUid = session.user.id;
    const toSubmit = candidates.filter(r => {
      const key = `${myTeamId}:${r.id}:${r.closes_at}`;
      return !autoSubmittedRef.current.has(key) && !autoSubmitBusyRef.current.has(key);
    });
    if (!toSubmit.length) return;

    (async () => {
      let submittedAny = false;
      for (const r of toSubmit) {
        if (sessionRef.current?.user?.id !== expectedUid) break;
        const key = `${myTeamId}:${r.id}:${r.closes_at}`;
        if (autoSubmittedRef.current.has(key) || autoSubmitBusyRef.current.has(key)) continue;
        const existing = (dRef.current?.submissions || []).find(s => s.team_id === myTeamId && s.round_id === r.id && s.status !== 'Rejected') || null;
        const payload = buildAutoSubmitPayload({
          roundId: r.id,
          teamId: myTeamId,
          existing,
          liveDraft: liveDraftRef.current,
          chatMessages: dRef.current?.chatMessages || []
        });
        autoSubmittedRef.current.add(key);
        if (!payload) continue;
        autoSubmitBusyRef.current.add(key);
        try {
          const subId = await api.autoSubmitRound(r.id, myTeamId, payload);
          if (subId && sessionRef.current?.user?.id === expectedUid) {
            const matchingLive = liveDraftRef.current && liveDraftRef.current.roundId === r.id && liveDraftRef.current.teamId === myTeamId;
            if (matchingLive) liveDraftRef.current.skipFlush?.();
            clearSubDraft(submissionDraftKey(existing, myTeamId, r.id));
            if (r.id === 3) clearForgeDraft();
            if (modalRef.current?.type === 'submit' && (matchingLive || modalRef.current.roundId === r.id || (existing && modalRef.current.submissionId === existing.id))) {
              setModal(null);
            }
            submittedAny = true;
            say(`Round ${r.id} time ended — your saved draft was automatically submitted.`);
          }
        } catch (err) {
          autoSubmittedRef.current.delete(key);
          console.error('Auto-submit failed:', err);
        } finally {
          autoSubmitBusyRef.current.delete(key);
        }
      }
      if (submittedAny && sessionRef.current?.user?.id === expectedUid) {
        await loadData({ clearError: false });
        notifyProjectorReload();
      }
    })();
  }, [api, d, session?.user?.id, deadlineNow, loadData, say]);

  /** Run a write, show the database's message on failure, reload shared data on success. */
  const act = useCallback(async (fn, message) => {
    setSaving(true); setError('');
    try { const result = await fn(); if (message) say(message); await loadData(); notifyProjectorReload(); return result ?? true; }
    catch (e) { fail(e); return false; }
    finally { setSaving(false); }
  }, [fail, loadData, say]);

  useWakeLock(Boolean(session && d?.profile?.role === 'host'));

  const isProjectorRoute = pathname === '/projector';
  const isControlRoute = pathname === '/projector-control';
  const isProtectedRoute = isProjectorRoute || isControlRoute;
  const { isFullscreen, phase: immersivePhase, toggleImmersive } = useImmersiveMode({ enabled: !isProjectorRoute });

  useEffect(() => {
    if (!authChecked) return;
    if (!session && isProtectedRoute) {
      window.history.replaceState(null, '', '/');
      setPathname('/');
      setPage('overview');
      return;
    }
    if (session && d && !['host', 'judge'].includes(d.profile?.role) && isProtectedRoute) {
      window.history.replaceState(null, '', '/');
      setPathname('/');
      setPage('overview');
    }
  }, [authChecked, session, d, isProtectedRoute]);

  const scoreRoundNow = useCallback(async roundId => {
    if (!api || aiRunning.current) return false;
    aiRunning.current = true;
    try { return await act(() => api.aiScoreRound(roundId), `AI judge ran for Round ${roundId}.`); }
    finally { aiRunning.current = false; }
  }, [api, act]);

  const loadFullBackup = useCallback(async () => {
    if (!api || !sessionRef.current?.user || api.mode === 'demo') return dRef.current;
    return api.loadAll(sessionRef.current.user, { includeHtml: true });
  }, [api]);

  const ctx = useMemo(() => {
    const data = d || EMPTY;
    const profile = data.profile;
    const isHost = profile?.role === 'host';
    const isStaff = isHost || profile?.role === 'judge';
    const myTeamId = data.memberships.find(m => m.user_id === profile?.id)?.team_id ?? null;
    const scoresFor = id => data.scores.filter(s => s.submission_id === id).sort((a, b) => a.criterion_index - b.criterion_index);
    return {
      d: data, api, profile, isHost, isStaff, myTeamId, saving, act, setModal, setPage: navigatePage, demo: api?.mode === 'demo', userMeta: session?.user?.user_metadata || {},
      autoScore, scoreRoundNow, loadFullBackup, reload: loadData,
      briefFor: id => data.briefs.find(b => b.round_id === Number(id)),
      notesFor: id => data.judgeNotes.find(b => b.round_id === Number(id)),
      myTeam: data.teams.find(t => t.id === myTeamId),
      teamName: id => data.teams.find(t => t.id === id)?.name || `Team ${id}`,
      platformName: id => data.platforms.find(p => p.id === id)?.name || '—',
      personName: id => data.profiles.find(p => p.id === id)?.full_name || (id === profile?.id ? profile.full_name : '') || '—',
      roundRow: id => data.rounds.find(r => r.id === Number(id)),
      scoresFor,
      subTotal: id => scoresFor(id).reduce((n, s) => n + Number(s.points), 0),
      isFullyScored: s => scoresFor(s.id).length === roundFor(s.round_id)?.criteria.length,
      board: buildLeaderboard(data.teams, data.roundScores)
    };
  }, [d, api, saving, act, session, autoScore, loadData, navigatePage]);

  async function signOut() { await api?.auth.signOut(); setError(''); }
  function resetDemo() { if (window.confirm('Reset all demo data in this browser?')) { api?.reset(); api?.auth.signOut(); } }

  if (isProjectorRoute && d && ctx.isStaff) return <MotionConfig reducedMotion="user"><Suspense fallback={<div className="center-screen"><div className="spinner" /><p>Loading stage display…</p></div>}><Projector ctx={ctx} /></Suspense></MotionConfig>;

  const rootBackdrop = (
    <TopographicLines
      className="topographic-bg"
      levels={13}
      speed={1}
      scale={170}
      lineColor="#a8a29e"
      interactive={true}
    />
  );

  if (!api) {
    if (isDemoBuild) return <MotionConfig reducedMotion="user">{rootBackdrop}<div className="center-screen"><div className="spinner" /><p>Loading demo workspace…</p></div></MotionConfig>;
    return <MotionConfig reducedMotion="user">{rootBackdrop}<SetupScreen /></MotionConfig>;
  }
  if (!authChecked) return <MotionConfig reducedMotion="user">{rootBackdrop}<div className="center-screen"><div className="spinner" /><p>Loading your event workspace…</p></div></MotionConfig>;
  if (!session) return <MotionConfig reducedMotion="user">{rootBackdrop}{api.mode === 'demo'
    ? (previewAuthScreen
        ? <AuthScreen api={api} demoPreview onBackToDemo={() => setPreviewAuthScreen(false)} />
        : <DemoPersonaScreen personas={api.personas()} pick={id => api.auth.signIn(id)} onReset={() => { api.reset(); say('Demo data reset.'); }} onPreviewSignIn={() => setPreviewAuthScreen(true)} notice={notice} />)
    : <AuthScreen api={api} />}</MotionConfig>;
  if (loading && !d) return <MotionConfig reducedMotion="user">{rootBackdrop}<div className="center-screen"><div className="spinner" /><p>Loading your event workspace…</p></div></MotionConfig>;
  if (error && !d) return <MotionConfig reducedMotion="user">{rootBackdrop}<div className="center-screen"><div className="auth-card"><ShieldCheck size={34} weight="duotone" /><h1>Account setup incomplete</h1><p>{error}</p><p>Sign out and sign in again. If this persists, ask the host to check the database setup and migrations.</p><button className="button primary" onClick={loadData}>Retry</button><button className="button" onClick={signOut}>Sign out</button></div></div></MotionConfig>;

  const { profile, isHost, isStaff } = ctx;

  const nav = NAV.filter(n => (!n.host || isHost) && (!n.staff || isStaff));
  const requestedPage = isControlRoute && isStaff ? 'projector-control' : page;
  const currentPage = nav.some(n => n.id === requestedPage) ? requestedPage : 'overview';
  const roleLabel = profile?.role || 'student';
  const userDisplay = ctx.demo ? profile?.full_name : session.user.email;
  return <MotionConfig reducedMotion="user"><div className={`app-shell ${currentPage === 'projector-control' ? 'is-projector-control' : ''}`}>
    {rootBackdrop}
    {ctx.demo && <DemoBanner onReset={resetDemo} onSwitch={signOut} />}
    <MobileTopBar nav={nav} currentPage={currentPage} navigatePage={navigatePage} onOpenDrawer={() => setMobileNavOpen(true)} roleLabel={roleLabel} isHost={isHost} signOut={signOut} />
    <div className={`layout ${sidebarCollapsed ? 'rail-collapsed' : ''}`}>
      <div className="rail-slot">
        <Sidebar
          nav={nav}
          currentPage={currentPage}
          navigatePage={navigatePage}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebarCollapsed}
          isFullscreen={isFullscreen}
          onToggleImmersive={toggleImmersive}
          mobileOpen={mobileNavOpen}
          setMobileOpen={setMobileNavOpen}
          roleLabel={roleLabel}
          isHost={isHost}
          userDisplay={userDisplay}
          demo={ctx.demo}
          signOut={signOut}
        />
      </div>
      <main className="main">
        {error && <div className="alert error" role="alert"><b>Action failed:</b> {error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={15} weight="duotone" /></button></div>}
        {notice && <div className="alert success" role="status"><CheckCircle size={17} weight="duotone" />{notice}</div>}
        <Suspense fallback={<div className="refresh-line"><ArrowsClockwise size={14} weight="duotone" /> Loading view…</div>}>
          {currentPage === 'overview' && <Overview ctx={ctx} />}
          {currentPage === 'tracker' && <Tracker ctx={ctx} />}
          {currentPage === 'monitor' && isStaff && <MonitorPage ctx={ctx} />}
          {currentPage === 'submissions' && <Submissions ctx={ctx} />}
          {currentPage === 'leaderboard' && <Leaderboard ctx={ctx} />}
          {currentPage === 'teams' && isHost && <TeamsPage ctx={ctx} />}
          {currentPage === 'rounds' && <RoundsPage ctx={ctx} />}
          {currentPage === 'platforms' && <PlatformsPage ctx={ctx} />}
          {currentPage === 'projector-control' && isStaff && <ProjectorControl ctx={ctx} />}
          {currentPage === 'settings' && isHost && <SettingsPage ctx={ctx} />}
          {currentPage === 'forge' && <ForgePage ctx={ctx} />}
          {currentPage === 'chatbot' && <ChatbotPage ctx={ctx} />}
        </Suspense>
        {loading && <div className="refresh-line"><ArrowsClockwise size={14} weight="duotone" /> Refreshing shared data…</div>}
      </main>
    </div>
    <Suspense fallback={null}>
      {modal?.type === 'submit' && <SubmissionModal ctx={ctx} {...modal} liveDraftRef={liveDraftRef} close={() => setModal(null)} />}
      {modal?.type === 'review' && <ReviewModal key={modal.submissionId} ctx={ctx} submissionId={modal.submissionId} close={() => setModal(null)} />}
      {modal?.type === 'team' && <TeamModal ctx={ctx} close={() => setModal(null)} />}
      {modal?.type === 'import' && <ImportModal ctx={ctx} close={() => setModal(null)} />}
    </Suspense>
    <footer className="footer">Prompt Wars · {ctx.demo ? 'demo workspace (not real data)' : 'shared event workspace'} <span>·</span> 4 rounds <span>·</span> {MAX_TOTAL} possible points</footer>
    <ImmersiveOverlay phase={immersivePhase} />
  </div></MotionConfig>;
}

function SetupScreen() { return <div className="center-screen"><div className="auth-card setup-card"><span className="logo large">PW</span><p className="eyebrow">AI Survival Arena</p><h1>Connect your event workspace</h1><p>This React app is ready for Supabase. Create a project, run the SQL setup, then add your project URL and publishable key to <code>.env</code>.</p><ol><li>Create a Supabase project at <a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">supabase.com/dashboard</a>.</li><li>In the SQL Editor run <code>supabase/schema.sql</code>, then each file in <code>supabase/migrations/</code> in order.</li><li>Copy <code>.env.example</code> to <code>.env</code> and fill in the Project URL and publishable key.</li><li>Restart <code>npm run dev</code>.</li></ol><div className="alert info">Want to rehearse first? Run <code>npm run dev:demo</code> for a local demo with sample data.</div><div className="alert info">Never put a Supabase service-role secret in a browser app.</div></div></div> }

function AuthScreen({ api, demoPreview = false, onBackToDemo }) {
  const [mode, setMode] = useState('signin');
  const [kind, setKind] = useState('team');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [teamName, setTeamName] = useState('');
  const [rows, setRows] = useState(() => rosterRows([], [], EVENT_DEFAULTS.team_max_size));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { team_min_size: min, team_max_size: max } = EVENT_DEFAULTS;
  const { names, roles } = rosterArrays([{ name: fullName, role: rows[0]?.role }, ...rows.slice(1)]);
  const others = names.slice(fullName.trim() ? 1 : 0);
  async function submit(e) {
    e.preventDefault(); setError(''); setNotice('');
    if (demoPreview) {
      setNotice('Demo preview — real sign-in requires Supabase auth');
      return;
    }
    if (mode === 'signup') {
      if (!fullName.trim()) { setError('Enter your full name.'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter a valid email address.'); return; }
      if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
      if (kind === 'team') {
        const problem = teamRegistrationError({ teamName, names, roles, min, max });
        if (problem) { setError(problem); return; }
      }
    }
    setSaving(true);
    try {
      if (mode === 'signup') {
        const details = kind === 'team' ? { team_name: teamName.trim(), other_members: others, member_roles: roles } : { account_type: 'organizer' };
        const data = await api.auth.signUp(email.trim(), password, fullName.trim(), details);
        // With a session the app opens straight away and registers the team on the dashboard.
        if (!data?.session) setNotice(kind === 'team' ? 'Check your email to confirm your account, then sign in — your team is registered when you first sign in.' : 'Check your email to confirm your account, then sign in.');
      } else await api.auth.signIn(email.trim(), password);
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  const signup = mode === 'signup';
  const submitLabel = saving
    ? (signup ? 'Creating account...' : 'Please wait…')
    : signup
      ? (kind === 'team' ? 'Create account & register team' : 'Create account')
      : 'Sign in';
  return <div className="center-screen auth-bg"><div className="auth-card">
    {demoPreview && onBackToDemo && (
      <div className="demo-preview-back">
        <button type="button" className="text-button" onClick={onBackToDemo}>← Back to Demo Personas</button>
      </div>
    )}
    <span className="logo large">PW</span><p className="eyebrow">ACM GITAM AI/ML Domain · Event workspace</p><h1>{signup ? 'Join Prompt Wars' : 'Welcome back'}</h1>
    <p className="muted">{signup ? (kind === 'team' ? 'One person per team registers: you sign in and submit for the whole team.' : 'For organizers and judges. The host gives your account its access after you sign up.') : 'Sign in to access your team’s event workspace.'}</p>
    {signup && <div className="segmented" role="radiogroup" aria-label="Account type"><button type="button" role="radio" aria-checked={kind === 'team'} className={kind === 'team' ? 'active' : ''} onClick={() => { setKind('team'); setError(''); }}>Register a team</button><button type="button" role="radio" aria-checked={kind === 'organizer'} className={kind === 'organizer' ? 'active' : ''} onClick={() => { setKind('organizer'); setError(''); }}>Organizer / judge</button></div>}
    {error && <div className="alert error" role="alert">{error}</div>}{notice && <div className="alert success" role="status">{notice}</div>}
    <form onSubmit={submit} noValidate={(signup && kind === 'team') || demoPreview}>
      {signup && <label className="field"><span>{kind === 'team' ? 'Your full name (team representative)' : 'Full name'}</span><input required value={fullName} onChange={e => setFullName(e.target.value)} autoComplete="name" maxLength="80" /></label>}
      <label className="field"><span>Email</span><input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="field"><span>Password</span><input type="password" required minLength="8" autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>
      {signup && kind === 'team' && <>
        <label className="field"><span>Team name</span><input required maxLength="60" value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="e.g. Prompt Pioneers" /></label>
        <RosterEditor rows={rows} onChange={setRows} firstLabel="You (team representative)" firstName={fullName} hint={`Team size: ${names.length} including you (needs ${min}–${max}). Teammates don’t need accounts.`} />
      </>}
      <div className="auth-venom-wrap">
        <Suspense fallback={<button type="submit" disabled={saving} className="button primary full">{submitLabel}</button>}>
          <VenomButton
            autoplay
            type="submit"
            disabled={saving}
            label={submitLabel}
            cursor="native"
            height={146}
            strands={5}
            sense={150}
            reach={68}
            release={108}
          />
        </Suspense>
      </div>
    </form>
    <p className="auth-switch">{signup ? 'Already registered?' : 'New to Prompt Wars?'} <button onClick={() => { setMode(signup ? 'signin' : 'signup'); setError(''); setNotice(''); }}>{signup ? 'Sign in' : 'Create account'}</button></p>
    <p className="security-note"><ShieldCheck size={14} weight="duotone" /> Judge and host access is given by the event host, never chosen at sign-up.</p></div></div>;
}

function DemoPersonaScreen({ personas, pick, onReset, onPreviewSignIn, notice }) {
  const group = role => personas.filter(p => p.role === role);
  return <div className="center-screen auth-bg"><div className="auth-card"><span className="logo large">PW</span><p className="eyebrow">Demo mode · Sample data only</p><h1>Choose a demo persona</h1><p className="muted">Rehearse the event workflow with fictional teams. Data stays in this browser and is never sent to Supabase. Personas are not real sign-in or authorization.</p>{notice && <div className="alert success">{notice}</div>}
    {['host', 'judge', 'student'].map(role => <div key={role} className="persona-group"><div className="rubric-label">{role}s</div>{group(role).map(p => <button key={p.id} className="button full persona" onClick={() => pick(p.id)}>{p.full_name}</button>)}</div>)}
    <div className="demo-persona-footer">
      <button type="button" className="text-button" onClick={onReset}>Reset demo data</button>
      <button type="button" className="text-button" onClick={onPreviewSignIn}>Preview Sign-In page</button>
    </div>
  </div></div>;
}
