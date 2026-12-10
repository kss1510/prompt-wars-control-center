import React, { useEffect, useRef, useState } from 'react';
import { ROUNDS } from '../data';
import { toCsv, roundFor } from '../lib/rules';
import { clearAllSubmissionDrafts } from '../lib/submissionDrafts';
import { writeProjectorSyncState } from '../lib/projectorChannel';
import { PageHead, Field, Empty, fmtDate, downloadFile } from '../components/ui';
import { DownloadSimple, Eye, EyeSlash, FloppyDisk, Trash } from '@phosphor-icons/react';

// datetime-local wants local "YYYY-MM-DDTHH:mm".
const toLocalInput = v => {
  if (!v) return '';
  const d = new Date(v);
  if (!Number.isFinite(d.getTime())) return '';
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function SettingsPage({ctx}){
  const {d,api,act,saving,isHost}=ctx;
  if (!isHost) return null;
  const s=d.settings;
  const [form,setForm]=useState({event_name:s.event_name,venue:s.venue,starts_at:toLocalInput(s.starts_at),ends_at:toLocalInput(s.ends_at),team_min_size:s.team_min_size,team_max_size:s.team_max_size,tie_break_rule:s.tie_break_rule||''});
  const [dirty,setDirty]=useState(false);
  const [who,setWho]=useState('');
  const [formProblem,setFormProblem]=useState('');
  useEffect(()=>{
    if(!dirty) setForm({event_name:s.event_name,venue:s.venue,starts_at:toLocalInput(s.starts_at),ends_at:toLocalInput(s.ends_at),team_min_size:s.team_min_size,team_max_size:s.team_max_size,tie_break_rule:s.tie_break_rule||''});
  },[dirty,s.event_name,s.venue,s.starts_at,s.ends_at,s.team_min_size,s.team_max_size,s.tie_break_rule]);
  const set=(k,v)=>{setDirty(true);setFormProblem('');setForm(f=>({...f,[k]:v}));};
  async function save(e){
    e.preventDefault();
    if(saving) return;
    if(!form.event_name.trim()){ setFormProblem('Enter an event name.'); return; }
    if(!form.venue.trim()){ setFormProblem('Enter a venue.'); return; }
    const sMs=Date.parse(form.starts_at);
    const eMs=Date.parse(form.ends_at);
    if(!Number.isFinite(sMs)||!Number.isFinite(eMs)){ setFormProblem('Enter valid start and end times.'); return; }
    if(eMs<=sMs){ setFormProblem('The event must end after it starts.'); return; }
    const minSize=Number(form.team_min_size);
    const maxSize=Number(form.team_max_size);
    if(!Number.isInteger(minSize)||!Number.isInteger(maxSize)||minSize<1||maxSize>10||minSize>maxSize){
      setFormProblem('Team size limits must be 1–10 and minimum cannot exceed maximum.');
      return;
    }
    setFormProblem('');
    if(await act(()=>api.updateSettings({...form,event_name:form.event_name.trim(),venue:form.venue.trim(),starts_at:new Date(sMs).toISOString(),ends_at:new Date(eMs).toISOString(),team_min_size:minSize,team_max_size:maxSize,tie_break_rule:form.tie_break_rule.trim()||null}),'Event settings saved.')) setDirty(false);
  }
  async function backup(){
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    const full=(await ctx.loadFullBackup?.())||d;
    downloadFile(`prompt-wars-backup-${stamp}.json`,JSON.stringify({exported_at:new Date().toISOString(),mode:ctx.demo?'demo':'supabase',...full,board:ctx.board},null,2),'application/json');
  }
  function exportResults(){
    downloadFile('prompt-wars-results.csv',toCsv([['Rank','Team','Total',...ROUNDS.map(r=>`R${r.id}`),...ROUNDS.map(r=>`R${r.id} platform`),'Tied'],
      ...ctx.board.map(t=>[t.rank,t.name,t.score,...ROUNDS.map(r=>t.rounds[r.id]),...ROUNDS.map(r=>ctx.platformName(d.selections.find(x=>x.team_id===t.id&&x.round_id===r.id)?.platform_id)),t.tied?'yes':''])]));
  }
  const people=d.profiles.filter(p=>`${p.full_name||''} ${p.email||''}`.toLowerCase().includes(who.toLowerCase()));
  return <><PageHead eyebrow="Host" title="Event settings" desc="Official timing, team size, standings visibility, roles, exports and audit trail."/>
    <section className="panel"><div className="panel-title"><div><h2>Event</h2><p className="muted">Name, window used for the timing check, and team size limits.</p></div></div>
      <form onSubmit={save}><div className="form-grid"><Field label="Event name"><input value={form.event_name} onChange={e=>set('event_name',e.target.value)}/></Field><Field label="Venue"><input value={form.venue} onChange={e=>set('venue',e.target.value)}/></Field></div>
        <div className="form-grid"><Field label="Starts"><input type="datetime-local" value={form.starts_at} onChange={e=>set('starts_at',e.target.value)}/></Field><Field label="Ends"><input type="datetime-local" value={form.ends_at} onChange={e=>set('ends_at',e.target.value)}/></Field></div>
        <div className="form-grid"><Field label="Minimum team size"><input type="number" min="1" max="10" value={form.team_min_size} onChange={e=>set('team_min_size',e.target.value)}/></Field><Field label="Maximum team size"><input type="number" min="1" max="10" value={form.team_max_size} onChange={e=>set('team_max_size',e.target.value)}/></Field></div>
        <Field label="Tie-break rule (shown to everyone)" hint="Confirmed 18 Oct: Round 4 → 3 → 2 → 1. The leaderboard applies this order automatically; changing the order itself needs a code change."><input maxLength="500" value={form.tie_break_rule} onChange={e=>set('tie_break_rule',e.target.value)} placeholder="e.g. Higher Round 4 score, then higher Round 3 score"/></Field>
        {formProblem&&<div className="alert error" role="alert">{formProblem}</div>}
        <div className="modal-actions"><button className="button primary" disabled={saving}><FloppyDisk size={16} weight="duotone"/> Save settings</button></div></form></section>
    <AiSettings ctx={ctx}/>
    <section className="panel"><div className="panel-title"><div><h2>Standings visibility</h2><p className="muted">{s.leaderboard_visible?'Students can see the full leaderboard and all teams’ scores.':'Leaderboard is hidden from students — teams only see their own scores, while staff still see everything.'}</p></div>
      <button className="button" disabled={saving} onClick={()=>act(()=>api.updateSettings({leaderboard_visible:!s.leaderboard_visible}),s.leaderboard_visible?'Leaderboard hidden from students — teams can still view their own scores.':'Leaderboard scores are now visible to everyone.')}>{s.leaderboard_visible?<><EyeSlash size={16} weight="duotone"/> Hide from students</>:<><Eye size={16} weight="duotone"/> Show to students</>}</button></div></section>
    <section className="panel"><div className="panel-title"><div><h2>Backups and exports</h2><p className="muted">Download a backup before announcing winners. Exports contain participant names and emails — store them privately.</p></div></div>
      <div className="head-actions"><button className="button primary" onClick={backup}><DownloadSimple size={16} weight="duotone"/> Full JSON backup</button><button className="button" onClick={exportResults}><DownloadSimple size={16} weight="duotone"/> Results with platforms (CSV)</button></div></section>
    <section className="panel"><div className="panel-title"><div><h2>People and roles</h2><p className="muted">Promote judges here. Hosts cannot change their own role. Team members must be removed from their team before becoming staff.</p></div></div>
      <input className="search" aria-label="Search people" placeholder="Search name or email…" value={who} onChange={e=>setWho(e.target.value)}/>
      <div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Team</th><th>Role</th></tr></thead><tbody>{people.map(p=>{const team=d.memberships.find(m=>m.user_id===p.id);return <tr key={p.id}><td><b>{p.full_name||'—'}</b></td><td>{p.email}</td><td>{team?ctx.teamName(team.team_id):'—'}</td><td><select aria-label={`Role for ${p.full_name||p.email}`} value={p.role} disabled={saving||p.id===ctx.profile?.id} onChange={e=>window.confirm(`Change ${p.full_name||p.email} to ${e.target.value}?`)&&act(()=>api.setRole(p.id,e.target.value),'Role updated.')}><option value="student">student</option><option value="judge">judge</option><option value="host">host</option></select></td></tr>;})}</tbody></table></div></section>
    <section className="panel"><div className="panel-title"><div><h2>Audit log</h2><p className="muted">Latest 200 changes to teams, platforms, submissions, scores, rounds and roles.</p></div></div>
      <div className="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>{d.audit.map(a=><tr key={a.id}><td>{fmtDate(a.created_at)}</td><td>{ctx.personName(a.actor)}<small>{a.actor_role||'maintenance'}</small></td><td>{a.action} {a.table_name}</td><td><small>{describe(a,ctx)}{a.reason?` — reason: ${a.reason}`:''}</small></td></tr>)}{!d.audit.length&&<tr><td colSpan="4"><Empty text="No changes recorded yet."/></td></tr>}</tbody></table></div></section>
    <DatabaseCleanupSection ctx={ctx}/></>;
}

function describe(a,ctx){
  const row=a.new_data||a.old_data||{};
  if(a.table_name==='team_round_platforms') return `${ctx.teamName(row.team_id)} · Round ${row.round_id} → ${ctx.platformName(row.platform_id)}`;
  if(a.table_name==='scores') return `Submission ${row.submission_id} · criterion ${Number(row.criterion_index)+1}: ${a.old_data?.points??'—'} → ${a.new_data?.points??'—'}`;
  if(a.table_name==='submissions') return `${ctx.teamName(row.team_id)} · Round ${row.round_id} (${roundFor(row.round_id)?.name||''}) · ${a.old_data?.status&&a.old_data.status!==row.status?`${a.old_data.status} → `:''}${row.status}`;
  if(a.table_name==='profiles') return `${row.full_name||row.email}: ${a.old_data?.role||'—'} → ${a.new_data?.role||'—'}`;
  if(a.table_name==='team_members') return `${ctx.teamName(row.team_id)} · ${ctx.personName(row.user_id)}`;
  return row.name||'';
}

/** AI judge and Round 2 chatbot switches, queue status and a quick connection test. */
function AiSettings({ctx}){
  const {d,api,act,saving}=ctx;
  const s=d.settings;
  const [test,setTest]=useState('');
  const [testing,setTesting]=useState(false);
  const active=d.submissions.filter(x=>x.status!=='Rejected');
  const count=st=>active.filter(x=>x.ai_status===st).length;
  async function testAi(){
    if(testing) return;
    setTesting(true);
    setTest('Testing…');
    try {
      const r=await api.aiTest();
      const each=(r.results||[]).map(x=>`${x.model} ${x.ok?`✓ ${(x.ms/1000).toFixed(1)} s`:`✗ ${x.error}`}`).join(' · ');
      setTest(`Working ✓ — ${r.model} replied “${r.reply}”.${each?` Models: ${each}`:''}`);
    }
    catch(e){ setTest(`Not working: ${e.message}`); }
    finally{ setTesting(false); }
  }
  return <section className="panel" aria-label="AI judge settings"><div className="panel-title"><div><h2>AI judge &amp; Round 2 chatbot</h2>
      <p className="muted">When a round closes, the AI judge scores every team together (a few AI requests per round); scores count immediately. Any host or judge can override a score, and every change is audited. The Round 2 chatbot is built in (no AI calls, unlimited).{ctx.demo?' Demo mode uses a simulated judge (no real AI calls).':' The judge runs on Google Gemini (free tier) from the server; submissions are sent to Google for scoring.'}</p></div></div>
    <div className="head-actions">
      <button className="button" disabled={saving} onClick={()=>act(()=>api.updateSettings({ai_judging:!s.ai_judging}),s.ai_judging?'AI judging switched off — judges score manually.':'AI judging switched on.')}>{s.ai_judging?'Turn AI judging off':'Turn AI judging on'}</button>
      <button className="button" disabled={saving} onClick={()=>act(()=>api.updateSettings({ai_chatbot:!s.ai_chatbot}),s.ai_chatbot?'Round 2 chatbot switched off.':'Round 2 chatbot switched on.')}>{s.ai_chatbot?'Turn chatbot off':'Turn chatbot on'}</button>
      <button className="button" disabled={saving||testing} onClick={testAi}>{testing?'Testing…':'Test the AI connection'}</button>
    </div>
    <p className="muted">AI judging: <b>{s.ai_judging?'on':'off'}</b> · chatbot: <b>{s.ai_chatbot?'on':'off'}</b> · {count('scored')} scored, {count('pending')+count('scoring')} waiting for their round to close, {count('failed')} retrying. Keep this host page open during the event — it runs the AI judge when each round closes.</p>
    {test&&<p className={test.startsWith('Working')?'':'warn-text'} role="status">{test}</p>}
  </section>;
}

/** Host-only full competition cleanup protected by server-validated confirmation code. */
function DatabaseCleanupSection({ctx}){
  const {api,act,saving,isHost}=ctx;
  const [code,setCode]=useState('');
  const [problem,setProblem]=useState('');
  const inputRef=useRef(null);
  if (!isHost) return null;

  async function cleanUp(e){
    e.preventDefault();
    if (saving) return;
    const trimmed=code.trim();
    if (!trimmed){
      setProblem('Enter the host confirmation code.');
      inputRef.current?.focus();
      return;
    }
    if (!window.confirm('Complete database cleanup will permanently delete all teams, student accounts, submissions, scores, flags, Round 2 chats, and audit logs, and reset all 4 rounds to Upcoming. Host/judge accounts, round tasks, and AI platforms are kept. Continue?')) return;
    setProblem('');
    let failure='';
    const ok=await act(async()=>{
      try {
        await api.resetCompetition(trimmed);
      } catch (err) {
        failure = err?.message || 'Database cleanup failed.';
        throw err;
      }
      clearAllSubmissionDrafts();
      writeProjectorSyncState({
        eventStartsAt: null,
        missionPassed: null,
        winnerReveal: null,
        redAlert: null,
        activeBgmTrack: null,
        forceShowStandings: false
      });
    }, 'Database cleanup complete — ready for new teams.');
    if (ok){
      setCode('');
    } else {
      const codeProblem=/confirmation code/i.test(failure);
      setProblem(codeProblem||!failure?'Database cleanup was not run. Check the confirmation code and try again.':failure);
      inputRef.current?.focus();
    }
  }

  return <section className="panel" aria-labelledby="cleanup-heading">
    <div className="panel-title">
      <div>
        <h2 id="cleanup-heading">Complete database cleanup</h2>
        <p id="cleanup-summary" className="muted">Host only. Permanently wipes all teams, student logins, submissions, scores, flags, Round 2 chat, and audit logs, and resets all rounds to Upcoming for a fresh competition. Host/judge accounts, tasks, and AI platforms stay intact.</p>
      </div>
      <span className="tag">Host only</span>
    </div>
    <form onSubmit={cleanUp} aria-labelledby="cleanup-heading" noValidate>
      <div className="field">
        <label htmlFor="cleanup-code"><span>Host confirmation code</span></label>
        <input
          ref={inputRef}
          id="cleanup-code"
          name="confirmation_code"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          value={code}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? 'cleanup-summary cleanup-err' : 'cleanup-summary'}
          onChange={e=>{ setCode(e.target.value); if (problem) setProblem(''); }}
          placeholder="Enter host confirmation code"
        />
      </div>
      {problem&&<div id="cleanup-err" className="alert error" role="alert">{problem}</div>}
      <div className="modal-actions">
        <button type="submit" className="button danger" disabled={saving}><Trash size={16} weight="duotone"/> Clean up database &amp; reset competition</button>
      </div>
    </form>
  </section>;
}
