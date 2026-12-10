import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { MemberChips, RosterEditor, rosterRows, rosterArrays } from '../components/roster.jsx';
import { ROUNDS, MAX_TOTAL } from '../data';
import { readinessChecks, isRoundAccepting, isRoundClosed, roundFor, normalizeNames, teamRegistrationError, formatTeamSize } from '../lib/rules';
import { useDeadlineTick } from '../lib/clock';
import { PageHead, Stat, Empty, StatusBadge, RoundState, Field } from '../components/ui';
import { PlatformPicker } from '../components/PlatformPicker';
import { ArrowUpRight, CaretDown, CheckCircle, ClipboardText, Eye, EyeSlash, FilePlus, Pulse, Trophy, UserCheck, Users, WarningCircle } from '@phosphor-icons/react';

const VenomButton = lazy(() => import('@/components/venom-button').then(m => ({ default: m.VenomButton })));

export function Overview({ctx}){
  const {d,profile,api,act,saving,isHost,isStaff,myTeamId}=ctx;
  const first=profile?.full_name?.split(' ')[0];
  const hidden=!d.settings.leaderboard_visible;
  const studentHidden=hidden&&!isStaff;
  const previewBoard=studentHidden?(myTeamId?ctx.board.filter(t=>t.id===myTeamId):[]):ctx.board.slice(0,5);
  return <>
    <PageHead eyebrow="Event dashboard" title={`Welcome${first?', '+first:''}`} desc="Track the four rounds, your submissions and the standings."
      actions={!isStaff&&ctx.myTeamId?<button className="button primary" onClick={()=>ctx.setModal({type:'submit'})}><FilePlus size={16} weight="duotone"/> New submission</button>:null}/>
    {isHost&&<HostReadiness ctx={ctx}/>}
    {isStaff?<StaffSummary ctx={ctx}/>:<MyTeam ctx={ctx}/>}
    <section className="panel"><div className="panel-title"><div><h2>Leaderboard preview</h2><p className="muted">Only fully scored, non-rejected submissions count.</p></div><div className="head-actions">{isHost&&<button className="button small" disabled={saving} onClick={()=>act(()=>api.updateSettings({leaderboard_visible:hidden}),hidden?'Leaderboard scores are now visible to everyone.':'Leaderboard hidden from students — teams can still view their own scores.')}>{hidden?<><Eye size={14} weight="duotone"/> Show scores</>:<><EyeSlash size={14} weight="duotone"/> Hide scores</>}</button>}<button className="text-button" onClick={()=>ctx.setPage('leaderboard')}>Full leaderboard <ArrowUpRight size={15} weight="duotone"/></button></div></div>
      {studentHidden&&<div className="alert info">{myTeamId?'Leaderboard scores have been hidden by the host. Only your team’s scores are shown below.':'Leaderboard scores have been hidden by the host until the results announcement.'}</div>}
      {hidden&&isStaff&&<div className="alert info">Hidden from students right now — teams only see their own scores.</div>}
      {(!studentHidden||myTeamId)&&<MiniBoard board={previewBoard} hideRank={studentHidden}/>}</section>
  </>;
}

function readinessAction(check, ctx) {
  if (check.ok) return null;
  if (check.label === 'No unlinked student accounts') {
    return (
      <button type="button" className="button small checklist-action" onClick={() => ctx.setPage('teams')}>
        Link accounts
      </button>
    );
  }
  if (check.label === 'Teams finalized') {
    return (
      <button
        type="button"
        className="button small checklist-action"
        disabled={ctx.saving}
        onClick={() =>
          window.confirm('Finalize teams? Teams, members and representatives will be frozen until a host unlocks them.') &&
          ctx.act(() => ctx.api.setTeamsLocked(true), 'Teams finalized.')
        }
      >
        Lock teams
      </button>
    );
  }
  return null;
}

function ReadinessRow({check,ctx}){
  const action=readinessAction(check,ctx);
  return <li className={check.ok?'ok':'todo'}><div className="checklist-main">{check.ok?<CheckCircle size={16} weight="duotone"/>:<WarningCircle size={16} weight="duotone"/>}<div><b>{check.label}</b><p className="muted">{check.detail}</p></div></div>{action}</li>;
}

function HostReadiness({ctx}){
  const [showPassed,setShowPassed]=useState(false);
  const checks=readinessChecks({settings:ctx.d.settings,platforms:ctx.d.platforms,teams:ctx.d.teams,memberships:ctx.d.memberships,profiles:ctx.d.profiles,rounds:ctx.d.rounds.length?ctx.d.rounds:ROUNDS});
  const todos=checks.filter(c=>!c.ok);
  const passed=checks.filter(c=>c.ok);
  const open=todos.length;
  return <section className="panel"><div className="panel-title"><div><h2>Event readiness</h2><p className="muted">{open?`${open} item${open===1?'':'s'} need${open===1?'s':''} attention before the event.`:'Everything is ready.'}</p></div></div>
    <div className="checklist">
      {todos.length>0&&<ul className="checklist-list">{todos.map(c=><ReadinessRow key={c.label} check={c} ctx={ctx}/>)}</ul>}
      {passed.length>0&&<div className="checklist-passed-wrap">
        <button type="button" className="checklist-passed-toggle" aria-expanded={showPassed} onClick={()=>setShowPassed(v=>!v)}>
          <span className="checklist-passed-label"><CheckCircle size={15} weight="duotone"/><span>{passed.length} check{passed.length===1?'':'s'} passed</span></span>
          <CaretDown size={14} weight="bold" className="checklist-chevron"/>
        </button>
        <div className={`checklist-collapse${showPassed?' is-open':''}`} aria-hidden={!showPassed}>
          <div className="checklist-collapse-inner">
            <ul className="checklist-list checklist-passed">{passed.map(c=><ReadinessRow key={c.label} check={c} ctx={ctx}/>)}</ul>
          </div>
        </div>
      </div>}
    </div>
  </section>;
}

function StaffSummary({ctx}){
  const {d}=ctx;
  const active=d.submissions.filter(s=>s.status!=='Rejected');
  const awaiting=active.filter(s=>s.status!=='Scored');
  const people=d.teams.reduce((n,t)=>n+(t.member_names||[]).length,0);
  return <>
    <div className="stats">
      <Stat label="Participants" value={people} foot={`${d.memberships.length} of ${d.teams.length} team${d.teams.length===1?'':'s'} linked`} icon={Users}/>
      <Stat label="Teams" value={d.teams.length} foot={d.settings.teams_locked?'Finalized':'Not finalized yet'} icon={Users}/>
      <Stat label="Awaiting judging" value={awaiting.length} foot={`${active.length} active submission${active.length===1?'':'s'}`} icon={ClipboardText}/>
      <Stat label="Leader" value={ctx.board[0]?.score??0} foot={ctx.board[0]?.score?`${ctx.board[0].name}${ctx.board[0].tied?' (tied)':''}`:'No scored submissions yet'} icon={Trophy}/>
    </div>
    <div className="content-grid">
      <section className="panel"><div className="panel-title"><div><h2>Rounds</h2><p className="muted">Submissions per round · cumulative points</p></div><button className="text-button" onClick={()=>ctx.setPage('tracker')}>Round tracker <ArrowUpRight size={15} weight="duotone"/></button></div>
        <div className="round-list">{ROUNDS.map(r=>{const n=active.filter(s=>s.round_id===r.id).length;return <div className="round-row" key={r.id}><span className="round-number">{String(r.id)}</span><div><b>{r.name}</b><p className="muted">{n}/{d.teams.length} team{d.teams.length===1?'':'s'} submitted · <RoundState round={ctx.roundRow(r.id)}/></p></div><strong>{r.max} pts</strong></div>;})}</div></section>
      <section className="panel"><div className="panel-title"><div><h2>Judging queue</h2><p className="muted">Oldest first</p></div></div>
        {[...awaiting].sort((a,b)=>new Date(a.created_at||0)-new Date(b.created_at||0)||(a.id||0)-(b.id||0)).slice(0,6).map(s=><button className="activity-row as-button" key={s.id} onClick={()=>ctx.setModal({type:'review',submissionId:s.id})}><span className="activity-icon"><Pulse size={16} weight="duotone"/></span><div><b>{ctx.teamName(s.team_id)}</b><p className="muted">Round {s.round_id} · {roundFor(s.round_id)?.name||''} · {ctx.platformName(s.platform_id)}</p></div><StatusBadge status={s.status}/></button>)}
        {!awaiting.length&&<Empty text="Nothing waiting for judges."/>}</section>
    </div>
  </>;
}

function MyTeam({ctx}){
  const {d,myTeam,myTeamId}=ctx;
  const now=useDeadlineTick(d.rounds);
  if(!myTeam) return <RegisterTeam ctx={ctx}/>;
  const names=myTeam.member_names||[];
  return <>
    <TeamDetails ctx={ctx} team={myTeam} names={names} roles={myTeam.member_roles||[]}/>
    <div className="alert info"><b>AI platform rule:</b> your team must use a <b>different approved AI platform in every round</b>. Choose it before submitting; once you submit (or the round closes) it is locked.</div>
    <div className="round-cards">{ROUNDS.map(r=>{
      const live=ctx.roundRow(r.id);
      const sub=d.submissions.find(s=>s.team_id===myTeamId&&s.round_id===r.id&&s.status!=='Rejected');
      const rejected=d.submissions.find(s=>s.team_id===myTeamId&&s.round_id===r.id&&s.status==='Rejected');
      const accepting=isRoundAccepting(live, now);
      return <article className="round-card" key={r.id} data-testid={`round-card-${r.id}`}>
        <div className="round-card-top"><span className="tag">Round {r.id} · {r.max} pts</span><RoundState round={live}/></div>
        <h3>{r.name}</h3><p>{r.desc}</p>
        {ctx.briefFor(r.id)?.brief?<div className="task-box"><div className="rubric-label">Your task</div><p>{ctx.briefFor(r.id).brief}</p>{r.id===4&&ctx.briefFor(r.id).update_released_at&&ctx.briefFor(r.id).update_text&&<div className="update-box"><b>Surprise update:</b> {ctx.briefFor(r.id).update_text}</div>}</div>:live?.status==='upcoming'&&<p className="hint">Exact question and rules unlock when the host opens this round.</p>}
        {r.id===2&&accepting&&d.chatConfig&&<button className="button small" onClick={()=>ctx.setPage('chatbot')}>Open the Round 2 chatbot</button>}
        <PlatformPicker ctx={ctx} teamId={myTeamId} roundId={r.id} compact/>
        {sub&&d.settings.ai_judging&&['pending','scoring','failed'].includes(sub.ai_status)&&!ctx.isFullyScored(sub)&&<p className="hint">{sub.ai_status==='scoring'?'The AI judge is scoring this round…':isRoundClosed(live, now)?(sub.ai_status==='failed'?'Round closed — AI judge retrying shortly.':'Round closed — the AI judge is queued to score this entry.'):'Submitted. The AI judge scores every team when the round closes.'}</p>}
        {sub?<div className="round-sub"><StatusBadge status={sub.status}/>{ctx.isFullyScored(sub)&&<b>{ctx.subTotal(sub.id)} / {r.max}</b>}
            <button className="button small" onClick={()=>ctx.setModal({type:'review',submissionId:sub.id})}>View</button>
            {accepting&&sub.status==='Submitted'&&<button className="button small" onClick={()=>ctx.setModal({type:'submit',submissionId:sub.id})}>Edit</button>}</div>
          :<div className="round-sub">{rejected&&<span className="warn-text">Previous entry rejected{rejected.rejection_reason?`: ${rejected.rejection_reason}`:''}.</span>}
            <button className="button small primary" disabled={!accepting} onClick={()=>ctx.setModal({type:'submit',roundId:r.id})}>{accepting?'Submit work':live?.status==='upcoming'?'Opens soon':'Closed'}</button></div>}
      </article>;})}</div>
  </>;
}

function MiniBoard({board,hideRank=false}){return <div className="table-wrap"><table><thead><tr><th>Rank</th><th>Team</th><th>Points</th><th>Progress</th></tr></thead><tbody>{board.map(t=><tr key={t.id}><td>{hideRank?'—':<>{String(t.rank)}{t.tied&&<small> (tied)</small>}</>}</td><td><span className="team-name-ellipsis" title={t.name}>{t.name}</span></td><td><b>{t.score} / {MAX_TOTAL}</b></td><td><div className="progress"><span style={{width:`${Math.min(100,t.score/MAX_TOTAL*100)}%`}}/></div></td></tr>)}{!board.length&&<tr><td colSpan="4"><Empty text="No teams yet."/></td></tr>}</tbody></table></div>}
export { MiniBoard };

/** Shown to a signed-in representative whose team is not registered yet. */
function RegisterTeam({ctx}){
  const {d,api,act,saving,profile,userMeta}=ctx;
  const {team_min_size:min,team_max_size:max,teams_locked:locked}=d.settings;
  const organizer=userMeta.account_type==='organizer';
  const [showForm,setShowForm]=useState(!organizer);
  const [teamName,setTeamName]=useState(userMeta.team_name||'');
  const [rows,setRows]=useState(()=>rosterRows([profile?.full_name||'',...(userMeta.other_members||[])],userMeta.member_roles||[],max));
  const [problem,setProblem]=useState('');
  const tried=useRef(false);
  const {names,roles}=rosterArrays(rows);
  async function register(e){
    e?.preventDefault();
    if(saving) return;
    const error=teamRegistrationError({teamName,names,roles,min,max,takenNames:d.teams.map(t=>t.name)});
    setProblem(error||'');
    if(error) return;
    await act(()=>api.registerTeam(teamName.trim(),names,roles),'Team registered. You are its representative.');
  }
  // Teams entered at sign-up are registered automatically on first sign-in.
  useEffect(()=>{
    const exists=d.teams.some(t=>t.name.toLowerCase()===String(userMeta.team_name||'').trim().toLowerCase());
    if(!locked&&!organizer&&userMeta.team_name&&!exists&&!tried.current){ tried.current=true; register(); }
  },[]);
  if(locked) return <section className="panel"><Empty text="Team registration is closed because teams are finalized. Contact the event host if your team is missing."/></section>;
  if(!showForm) return <section className="panel"><Empty text="Organizer account: the host will give you judge or host access. You don’t need to register a team."/><p className="hint">Actually representing a team? <button className="text-button" onClick={()=>setShowForm(true)}>Register a team</button></p></section>;
  return <section className="panel" aria-label="Register your team"><div className="panel-title"><div><h2>Register your team</h2><p className="muted">You are the team’s one account: you choose the AI platform and submit for everyone. Teammates don’t sign up.</p></div><span className="tag">Step 1</span></div>
    <form onSubmit={register} noValidate>
      <Field label="Team name"><input maxLength="60" value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="e.g. Prompt Pioneers"/></Field>
      <RosterEditor rows={rows} onChange={setRows} firstLabel="You (team representative)" hint={`Team size: ${names.length} including you (needs ${formatTeamSize(min,max)}).`}/>
      {problem&&<div className="alert error" role="alert">{problem}</div>}
      <div className="overview-venom-actions">
        <span className="muted">Organizer or judge? Don’t register — ask the host for access.</span>
        <div className="overview-venom-wrap">
          <Suspense fallback={<button type="submit" className="button primary" disabled={saving}>{saving ? 'Registering…' : 'Register team'}</button>}>
            <VenomButton
              autoplay
              type="submit"
              disabled={saving}
              label={saving ? 'Registering…' : 'Register team'}
              cursor="native"
              height={120}
              strands={5}
              sense={130}
              reach={58}
              release={90}
            />
          </Suspense>
        </div>
      </div>
    </form></section>;
}

/** The representative's team card; details stay editable until the host finalizes teams. */
function TeamDetails({ctx,team,names,roles}){
  const {d,api,act,saving}=ctx;
  const {team_min_size:min,team_max_size:max,teams_locked:locked}=d.settings;
  const [editing,setEditing]=useState(false);
  const [teamName,setTeamName]=useState(team.name);
  const [rows,setRows]=useState(()=>rosterRows(names,roles,max));
  const [problem,setProblem]=useState('');
  useEffect(()=>{
    if(!editing){
      setTeamName(team.name);
      setRows(rosterRows(names,roles,max));
    }
  },[editing,team.name,names.join('\u0000'),roles.join('\u0000'),max]);
  const draft=rosterArrays(rows);
  async function save(e){
    e.preventDefault();
    if(saving) return;
    const error=teamRegistrationError({teamName,names:draft.names,roles:draft.roles,min,max,takenNames:d.teams.filter(t=>t.id!==team.id).map(t=>t.name)});
    setProblem(error||'');
    if(error) return;
    if(await act(()=>api.updateMyTeam(teamName.trim(),draft.names,draft.roles),'Team details saved.')) setEditing(false);
  }
  const reset=()=>{setTeamName(team.name);setRows(rosterRows(names,roles,max));};
  return <section className="panel"><div className="panel-title"><div><h2>{team.name}</h2><p className="muted">{names.length} member{names.length===1?'':'s'} · same team for all four rounds{locked?' · finalized':''}</p></div><span className="tag">Team</span></div>
    {editing?<form onSubmit={save} noValidate>
        <Field label="Team name"><input maxLength="60" value={teamName} onChange={e=>setTeamName(e.target.value)}/></Field>
        <RosterEditor rows={rows} onChange={setRows} firstLabel="You (team representative)" hint={`${draft.names.length} member${draft.names.length===1?'':'s'} including you (needs ${formatTeamSize(min,max)}).`}/>
        {problem&&<div className="alert error" role="alert">{problem}</div>}
        <div className="inline-form"><button className="button small primary" disabled={saving}>Save team details</button><button type="button" className="button small" onClick={()=>{setEditing(false);setProblem('');reset();}}>Cancel</button></div></form>
      :<><MemberChips names={names} roles={roles}/>
        {!locked&&<button className="button small" onClick={()=>{reset();setEditing(true);}}>Edit team details</button>}</>}
    <p className="hint"><UserCheck size={13} weight="duotone"/> You are signed in as your team’s <b>representative</b>: this one account chooses the AI platform and submits for the whole team.</p></section>;
}
