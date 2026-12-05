import React from 'react';
import { RosterEditor, rosterRows, rosterArrays } from './components/roster.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, configured, demoMode } from './lib/supabase';
import { createSupabaseApi } from './lib/api';
import { createDemoApi } from './lib/demoApi';
import { MAX_TOTAL, EVENT_DEFAULTS } from './data';
import { buildLeaderboard, roundFor, normalizeNames, teamRegistrationError, isRoundAccepting, isRoundClosed } from './lib/rules';
import { serverNow, syncClockWithOrigin } from './lib/clock';
import { DemoBanner } from './components/ui';
import { SubmissionModal, ReviewModal, TeamModal, ImportModal } from './components/modals';
import { Overview } from './pages/Overview';
import { Submissions } from './pages/Submissions';
import { Tracker } from './pages/Tracker';
import { Leaderboard } from './pages/Leaderboard';
import { TeamsPage } from './pages/Teams';
import { RoundsPage } from './pages/Rounds';
import { PlatformsPage } from './pages/Platforms';
import { SettingsPage } from './pages/Settings';
import { ForgePage } from './pages/Forge';
import { ChatbotPage } from './pages/Chatbot';
import { MonitorPage } from './pages/Monitor';
import { Projector } from './pages/Projector';
import { ProjectorControl } from './pages/ProjectorControl';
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

const api = demoMode ? createDemoApi() : configured ? createSupabaseApi(supabase) : null;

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
  const [session, setSession] = useState(null);
  const [authChecked, setAuthChecked] = useState(!api);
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
  const say = msg => { window.clearTimeout(noticeTimer.current); setNotice(msg); noticeTimer.current = window.setTimeout(() => setNotice(''), 4000); };
  const fail = err => { console.error(err); setError(err?.message || String(err)); };

  const loadData = useCallback(async ({ clearError = true } = {}) => {
    if (!api || !session?.user) return;
    setLoading(true);
    try { setD(await api.loadAll(session.user)); if (clearError) setError(''); }
    catch (e) { fail(e); }
    finally { setLoading(false); }
  }, [session?.user?.id]);

  useEffect(() => { syncClockWithOrigin(); }, []);
  useEffect(() => {
    if (!api) { setLoading(false); setAuthChecked(true); return; }
    api.auth.getSession().then(s => { setSession(s); setAuthChecked(true); if (!s) setLoading(false); });
    return api.auth.onChange(next => { setSession(next); setAuthChecked(true); if (!next) { setD(null); setLoading(false); setPage('overview'); } });
  }, []);
  useEffect(() => { if (session?.user) loadData(); }, [session?.user?.id, loadData]);
  // One score save emits several change events; coalesce in Supabase mode while keeping Demo mode near-instant.
  // Also refresh on focus/visibility recovery (and gentle 15s Supabase poll) so dropped Realtime updates
  // never leave a student's submit button stuck disabled after a round is extended.
  useEffect(() => {
    if (!session) return;
    let timer = null;
    let lastSyncAt = Date.now();
    const delay = api?.mode === 'demo' ? 40 : 600;
    const refresh = () => {
      lastSyncAt = Date.now();
      loadData({ clearError: false });
    };
    const stop = api.subscribe(() => { clearTimeout(timer); timer = setTimeout(refresh, delay); });
    const onResume = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastSyncAt >= 3000) refresh();
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    const poll = api.mode === 'supabase'
      ? window.setInterval(() => {
          if (document.visibilityState === 'visible' && Date.now() - lastSyncAt >= 12000) refresh();
        }, 15000)
      : null;
    return () => {
      clearTimeout(timer);
      if (poll) window.clearInterval(poll);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
      stop();
    };
  }, [session?.user?.id, loadData]);

  /** Host: re-run the AI judge for one submission now. */
  const autoScore = useCallback(async id => {
    if (!api) return;
    say('The AI judge is scoring this submission…');
    try { const r = await api.aiScore(id); if (r?.status === 'scored') say(`Scored by the AI judge${r.total != null ? `: ${r.total} points` : ''}.`); }
    catch (e) { setError(e.message); }
    finally { await loadData(); }
  }, [loadData]);

  // The host's open portal runs the AI judge: when a round closes, every unscored submission in it is
  // scored together in batches (a few AI requests per round — fits the free tier). Busy or failed
  // batches are retried on the next tick.
  const aiAttempts = useRef({});
  const aiRunning = useRef(false);
  useEffect(() => {
    if (!api || d?.profile?.role !== 'host' || !d?.settings?.ai_judging) return;
    const tick = async () => {
      const now = serverNow();
      for (const r of d.rounds || []) {
        if (isRoundAccepting(r, now)) aiAttempts.current[r.id] = 0;
      }
      if (aiRunning.current) return;
      const stale = now - 180000;
      const due = (d.rounds || []).filter(r => isRoundClosed(r, now) && (aiAttempts.current[r.id] || 0) < 8 && (d.submissions || []).some(s =>
        s.round_id === r.id && s.status !== 'Rejected' && (s.ai_status === 'pending' || s.ai_status === 'failed' || (s.ai_status === 'scoring' && new Date(s.updated_at || s.created_at).getTime() < stale))));
      if (!due.length) return;
      aiRunning.current = true;
      try {
        for (const r of due) {
          for (let batch = 0; batch < 4; batch++) {
            aiAttempts.current[r.id] = (aiAttempts.current[r.id] || 0) + 1;
            let res;
            try { res = await api.aiScoreRound(r.id); } catch { break; /* retried next tick */ }
            if (res?.scored) say(`AI judge scored ${res.scored} submission${res.scored === 1 ? '' : 's'} in Round ${r.id}.`);
            if (!res?.remaining) { aiAttempts.current[r.id] = 0; break; }
            await new Promise(ok => setTimeout(ok, 4000));
          }
        }
      } finally { aiRunning.current = false; loadData({ clearError: false }); }
    };
    const timer = setInterval(tick, 20000);
    tick();
    return () => clearInterval(timer);
  }, [d, loadData]);

  /** Run a write, show the database's message on failure, reload shared data on success. */
  const act = useCallback(async (fn, message) => {
    setSaving(true); setError('');
    try { const result = await fn(); if (message) say(message); await loadData(); notifyProjectorReload(); return result ?? true; }
    catch (e) { fail(e); return false; }
    finally { setSaving(false); }
  }, [loadData]);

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

  const ctx = useMemo(() => {
    const data = d || EMPTY;
    const profile = data.profile;
    const isHost = profile?.role === 'host';
    const isStaff = isHost || profile?.role === 'judge';
    const myTeamId = data.memberships.find(m => m.user_id === profile?.id)?.team_id ?? null;
    const scoresFor = id => data.scores.filter(s => s.submission_id === id).sort((a, b) => a.criterion_index - b.criterion_index);
    return {
      d: data, api, profile, isHost, isStaff, myTeamId, saving, act, setModal, setPage: navigatePage, demo: api?.mode === 'demo', userMeta: session?.user?.user_metadata || {},
      autoScore, reload: loadData,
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
  }, [d, saving, act, session, autoScore, loadData, navigatePage]);

  async function signOut() { await api.auth.signOut(); setError(''); }
  function resetDemo() { if (window.confirm('Reset all demo data in this browser?')) { api.reset(); api.auth.signOut(); } }

  if (isProjectorRoute && d && ctx.isStaff) return <Projector ctx={ctx} />;

  const rootBackdrop = (
    <TopographicLines
      className="fixed inset-0 -z-10 pointer-events-none bg-[#f5f2ec] text-[#1b1b1f]"
      levels={13}
      speed={1}
      scale={170}
      lineColor="#a8a29e"
      interactive={true}
    />
  );

  if (!api) return <>{rootBackdrop}<SetupScreen /></>;
  if (!authChecked) return <>{rootBackdrop}<div className="center-screen"><div className="spinner" /><p>Loading your event workspace…</p></div></>;
  if (!session) return <>{rootBackdrop}{api.mode === 'demo'
    ? <DemoPersonaScreen personas={api.personas()} pick={id => api.auth.signIn(id)} onReset={() => { api.reset(); say('Demo data reset.'); }} notice={notice} />
    : <AuthScreen api={api} />}</>;
  if (loading && !d) return <>{rootBackdrop}<div className="center-screen"><div className="spinner" /><p>Loading your event workspace…</p></div></>;
  if (error && !d) return <>{rootBackdrop}<div className="center-screen"><div className="auth-card"><ShieldCheck size={34} weight="duotone" /><h1>Account setup incomplete</h1><p>{error}</p><p>Sign out and sign in again. If this persists, ask the host to check the database setup and migrations.</p><button className="button primary" onClick={loadData}>Retry</button><button className="button" onClick={signOut}>Sign out</button></div></div></>;

  const { profile, isHost, isStaff } = ctx;

  const nav = NAV.filter(n => (!n.host || isHost) && (!n.staff || isStaff));
  const requestedPage = isControlRoute && isStaff ? 'projector-control' : page;
  const currentPage = nav.some(n => n.id === requestedPage) ? requestedPage : 'overview';
  const roleLabel = profile?.role || 'student';
  const userDisplay = ctx.demo ? profile?.full_name : session.user.email;
  return <div className={`app-shell ${currentPage === 'projector-control' ? 'is-projector-control' : ''}`}>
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
        {currentPage === 'overview' && <Overview ctx={ctx} />}
        {currentPage === 'tracker' && <Tracker ctx={ctx} />}
        {currentPage === 'monitor' && isStaff && <MonitorPage ctx={ctx} />}
        {currentPage === 'submissions' && <Submissions ctx={ctx} />}
        {currentPage === 'leaderboard' && <Leaderboard ctx={ctx} />}
        {currentPage === 'teams' && <TeamsPage ctx={ctx} />}
        {currentPage === 'rounds' && <RoundsPage ctx={ctx} />}
        {currentPage === 'platforms' && <PlatformsPage ctx={ctx} />}
        {currentPage === 'projector-control' && isStaff && <ProjectorControl ctx={ctx} />}
        {currentPage === 'settings' && <SettingsPage ctx={ctx} />}
        {currentPage === 'forge' && <ForgePage ctx={ctx} />}
        {currentPage === 'chatbot' && <ChatbotPage ctx={ctx} />}
        {loading && <div className="refresh-line"><ArrowsClockwise size={14} weight="duotone" /> Refreshing shared data…</div>}
      </main>
    </div>
    {modal?.type === 'submit' && <SubmissionModal ctx={ctx} {...modal} close={() => setModal(null)} />}
    {modal?.type === 'review' && <ReviewModal key={`${modal.submissionId}:${(d?.submissions || []).find(s => s.id === modal.submissionId)?.ai_status}`} ctx={ctx} submissionId={modal.submissionId} close={() => setModal(null)} />}
    {modal?.type === 'team' && <TeamModal ctx={ctx} close={() => setModal(null)} />}
    {modal?.type === 'import' && <ImportModal ctx={ctx} close={() => setModal(null)} />}
    <footer className="footer">Prompt Wars · {ctx.demo ? 'demo workspace (not real data)' : 'shared event workspace'} <span>·</span> 4 rounds <span>·</span> {MAX_TOTAL} possible points</footer>
    <ImmersiveOverlay phase={immersivePhase} />
  </div>;
}

function SetupScreen() { return <div className="center-screen"><div className="auth-card setup-card"><span className="logo large">PW</span><p className="eyebrow">AI Survival Arena</p><h1>Connect your event workspace</h1><p>This React app is ready for Supabase. Create a project, run the SQL setup, then add your project URL and publishable key to <code>.env</code>.</p><ol><li>Create a Supabase project at <a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">supabase.com/dashboard</a>.</li><li>In the SQL Editor run <code>supabase/schema.sql</code>, then each file in <code>supabase/migrations/</code> in order.</li><li>Copy <code>.env.example</code> to <code>.env</code> and fill in the Project URL and publishable key.</li><li>Restart <code>npm run dev</code>.</li></ol><div className="alert info">Want to rehearse first? Run <code>npm run dev:demo</code> for a local demo with sample data.</div><div className="alert info">Never put a Supabase service-role secret in a browser app.</div></div></div> }

function AuthScreen({ api }) {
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
    if (mode === 'signup' && kind === 'team') {
      const problem = teamRegistrationError({ teamName, names, roles, min, max });
      if (problem) { setError(problem); return; }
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
  return <div className="center-screen auth-bg"><div className="auth-card"><span className="logo large">PW</span><p className="eyebrow">ACM GITAM AI/ML Domain · Event workspace</p><h1>{signup ? 'Join Prompt Wars' : 'Welcome back'}</h1>
    <p className="muted">{signup ? (kind === 'team' ? 'One person per team registers: you sign in and submit for the whole team.' : 'For organizers and judges. The host gives your account its access after you sign up.') : 'Sign in to access your team’s event workspace.'}</p>
    {signup && <div className="segmented" role="radiogroup" aria-label="Account type"><button type="button" role="radio" aria-checked={kind === 'team'} className={kind === 'team' ? 'active' : ''} onClick={() => { setKind('team'); setError(''); }}>Register a team</button><button type="button" role="radio" aria-checked={kind === 'organizer'} className={kind === 'organizer' ? 'active' : ''} onClick={() => { setKind('organizer'); setError(''); }}>Organizer / judge</button></div>}
    {error && <div className="alert error" role="alert">{error}</div>}{notice && <div className="alert success">{notice}</div>}
    <form onSubmit={submit} noValidate={signup && kind === 'team'}>
      {signup && <label className="field"><span>{kind === 'team' ? 'Your full name (team representative)' : 'Full name'}</span><input required value={fullName} onChange={e => setFullName(e.target.value)} autoComplete="name" maxLength="80" /></label>}
      <label className="field"><span>Email</span><input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="field"><span>Password</span><input type="password" required minLength="8" autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>
      {signup && kind === 'team' && <>
        <label className="field"><span>Team name</span><input required maxLength="60" value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="e.g. Prompt Pioneers" /></label>
        <RosterEditor rows={rows} onChange={setRows} firstLabel="You (team representative)" firstName={fullName} hint={`Team size: ${names.length} including you (needs ${min}–${max}). Teammates don’t need accounts.`} />
      </>}
      <button disabled={saving} className="button primary full">{saving ? 'Please wait…' : signup ? (kind === 'team' ? 'Create account & register team' : 'Create account') : 'Sign in'}</button>
    </form>
    <p className="auth-switch">{signup ? 'Already registered?' : 'New to Prompt Wars?'} <button onClick={() => { setMode(signup ? 'signin' : 'signup'); setError(''); setNotice(''); }}>{signup ? 'Sign in' : 'Create account'}</button></p>
    <p className="security-note"><ShieldCheck size={14} weight="duotone" /> Judge and host access is given by the event host, never chosen at sign-up.</p></div></div>;
}

function DemoPersonaScreen({ personas, pick, onReset, notice }) {
  const group = role => personas.filter(p => p.role === role);
  return <div className="center-screen auth-bg"><div className="auth-card"><span className="logo large">PW</span><p className="eyebrow">Demo mode · Sample data only</p><h1>Choose a demo persona</h1><p className="muted">Rehearse the event workflow with fictional teams. Data stays in this browser and is never sent to Supabase. Personas are not real sign-in or authorization.</p>{notice && <div className="alert success">{notice}</div>}
    {['host', 'judge', 'student'].map(role => <div key={role} className="persona-group"><div className="rubric-label">{role}s</div>{group(role).map(p => <button key={p.id} className="button full persona" onClick={() => pick(p.id)}>{p.full_name}</button>)}</div>)}
    <button className="text-button" onClick={onReset}>Reset demo data</button></div></div>;
}
