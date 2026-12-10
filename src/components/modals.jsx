import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { RosterEditor, rosterRows, rosterArrays } from './roster.jsx';
import { ROUNDS, SUBMISSION_FIELDS, roundFieldLabel, roundFieldPlaceholder } from '../data';
import { canViewRubric, missingDeliverables, scoreError, isRoundAccepting, roundFor, parseRosterCsv, memberNamesError, teamRolesError, teamSizeLabel } from '../lib/rules';
import { autoChecks } from '../lib/autoChecks';
import { Field, Modal, RoundState, StatusBadge, fmtDate } from './ui';
import { PlatformPicker } from './PlatformPicker';
import { readForgeDraft, clearForgeDraft } from '../lib/forgeDraft';
import { submissionDraftKey, readSubDraft, writeSubDraft, clearSubDraft } from '../lib/submissionDrafts';
import { serverNow, useDeadlineTick } from '../lib/clock';
import { ArrowsClockwise, ChatCircleDots, CheckCircle, Info, Laptop, Robot, Warning, WarningCircle } from '@phosphor-icons/react';

const ArtifactWorkbench = lazy(() => import('./ArtifactWorkbench').then(m => ({ default: m.ArtifactWorkbench })));
export { PlatformPicker };

export function SubmissionModal({ctx,roundId:initialRound,teamId:initialTeam,submissionId,liveDraftRef,close}){
  const {d,api,act,saving,isHost,isStaff}=ctx;
  const existing=d.submissions.find(s=>s.id===submissionId);
  const [roundId,setRoundId]=useState(existing?.round_id??initialRound??1);
  const [teamId,setTeamId]=useState(existing?.team_id??initialTeam??ctx.myTeamId??d.teams[0]?.id);
  const draftKey=submissionDraftKey(existing,teamId,roundId);
  const [restoredDraft,setRestoredDraft]=useState(false);
  const [form,setForm]=useState(()=>{
    const saved=readSubDraft(submissionDraftKey(existing,existing?.team_id??initialTeam??ctx.myTeamId??d.teams[0]?.id,existing?.round_id??initialRound??1));
    if(saved) return existing?{...existing,...saved}:{title:'',...saved};
    return existing?{...existing}:{title:''};
  });
  const [problems,setProblems]=useState([]);
  const live=ctx.roundRow(roundId);
  const now=useDeadlineTick(live?[live]:[]);
  const round=roundFor(roundId);
  const showRubric=canViewRubric(live,isStaff,now);
  const declared=d.selections.find(s=>s.team_id===teamId&&s.round_id===roundId);
  const accepting=isHost||isRoundAccepting(live,now);
  const set=(k,v)=>{ userEditedRef.current=true; skipFlushRef.current=false; setForm(f=>({...f,[k]:v})); };
  const formRef=useRef(form);
  formRef.current=form;
  const keyRef=useRef(draftKey);
  keyRef.current=draftKey;
  const skipFlushRef=useRef(false);
  const userEditedRef=useRef(false);
  const saveTimerRef=useRef(null);
  const [forgeDraftText,setForgeDraftText]=useState(()=>readForgeDraft());
  const [htmlLoading,setHtmlLoading]=useState(false);

  if(liveDraftRef){
    liveDraftRef.current={
      teamId, roundId, existingId: existing?.id||null, form,
      skipFlush: ()=>{ skipFlushRef.current=true; userEditedRef.current=false; window.clearTimeout(saveTimerRef.current); }
    };
  }

  useEffect(()=>{
    const saved=readSubDraft(draftKey);
    userEditedRef.current=false;
    skipFlushRef.current=false;
    if(saved){
      setRestoredDraft(true);
      setForm(existing?{...existing,...saved}:{title:'',...saved});
    } else {
      setRestoredDraft(false);
    }
    if(roundId===3) setForgeDraftText(readForgeDraft());
  },[draftKey,roundId]);

  useEffect(()=>{
    if(!existing||existing.round_id!==3||existing.artifact_html!==undefined||!api?.getSubmissionHtml) return;
    let active=true;
    setHtmlLoading(true);
    api.getSubmissionHtml(existing.id).then(html=>{
      if(!active||html===null||html===undefined) return;
      setForm(f=>f.artifact_html?f:{...f,artifact_html:html});
    }).catch(()=>{}).finally(()=>{ if(active) setHtmlLoading(false); });
    return ()=>{ active=false; };
  },[api,existing?.id,existing?.round_id,existing?.artifact_html]);

  useEffect(()=>{
    if(!userEditedRef.current||skipFlushRef.current) return;
    saveTimerRef.current=window.setTimeout(()=>{
      const payload=Object.fromEntries(SUBMISSION_FIELDS.map(k=>[k,form[k]||'']).filter(([,v])=>v));
      writeSubDraft(draftKey,payload);
    },250);
    return ()=>window.clearTimeout(saveTimerRef.current);
  },[form,draftKey]);

  useEffect(()=>()=>{
    window.clearTimeout(saveTimerRef.current);
    if(liveDraftRef) liveDraftRef.current=null;
    if(skipFlushRef.current||!userEditedRef.current) return;
    const payload=Object.fromEntries(SUBMISSION_FIELDS.map(k=>[k,formRef.current[k]||'']).filter(([,v])=>v));
    writeSubDraft(keyRef.current,payload);
  },[]);

  function flushBeforeSwitch(){
    window.clearTimeout(saveTimerRef.current);
    if(userEditedRef.current&&!skipFlushRef.current){
      const payload=Object.fromEntries(SUBMISSION_FIELDS.map(k=>[k,formRef.current[k]||'']).filter(([,v])=>v));
      writeSubDraft(keyRef.current,payload);
    }
    userEditedRef.current=false;
  }

  function discardDraft(){
    window.clearTimeout(saveTimerRef.current);
    userEditedRef.current=false;
    clearSubDraft(draftKey);
    setRestoredDraft(false);
    setForm(existing?{...existing}:{title:''});
  }

  const task=ctx.briefFor(roundId);
  async function save(e){
    e.preventDefault();
    if(saving) return;
    const issues=missingDeliverables(roundId,form,task);
    if(!declared) issues.unshift(`Select your team's AI platform for Round ${roundId} before submitting.`);
    if(typeof form.artifact_html==='string'&&form.artifact_html.length>300_000){
      issues.push('HTML file exceeds the 300,000-character limit.');
    }
    setProblems(issues);
    if(issues.length) return;
    const ok=existing
      ? await act(()=>api.updateSubmission(existing.id,form),'Submission updated.')
      : await act(()=>api.submit({...form,team_id:teamId,round_id:roundId}),'Submission sent for review.');
    if(ok){
      skipFlushRef.current=true;
      userEditedRef.current=false;
      window.clearTimeout(saveTimerRef.current);
      clearSubDraft(draftKey);
      if(roundId===3) clearForgeDraft();
      close();
    }
  }
  const chat=d.chatMessages.filter(m=>m.team_id===teamId);
  function useChat(){
    const lines=role=>chat.filter(m=>m.role===role).map((m,i)=>`${i+1}. ${m.content}`).join('\n');
    userEditedRef.current=true;
    skipFlushRef.current=false;
    setForm(f=>({...f,prompt_text:lines('user'),output_text:lines('bot')}));
  }
  return <Modal title={existing?'Edit submission':'Submit team work'} close={close} wide><form onSubmit={save} noValidate>
    <div className="form-grid">
      <Field label="Team"><select value={teamId??''} disabled={!isHost||Boolean(existing)} onChange={e=>{const next=Number(e.target.value);flushBeforeSwitch();setTeamId(next);if(!existing)setForm({title:''});}}>{(isHost?d.teams:d.teams.filter(t=>t.id===ctx.myTeamId)).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      <Field label="Round"><select value={roundId} disabled={Boolean(existing)} onChange={e=>{const next=Number(e.target.value);flushBeforeSwitch();setRoundId(next);setProblems([]);if(!existing)setForm({title:''});}}>{ROUNDS.map(r=><option key={r.id} value={r.id}>{r.id}. {r.name} — {r.max} pts</option>)}</select></Field>
    </div>
    <div className="round-brief"><div className="round-brief-head"><b>{round.name}</b><RoundState round={live}/></div><p>{round.desc}</p>
      {round.responsible&&<p className="hint"><Warning size={13} weight="duotone"/> {round.responsible}</p>}
      {round.localDemo&&<div className="alert info"><Laptop size={16} weight="duotone"/> <span><b>Local demo rule:</b> {round.localDemo}</span></div>}
      <div className="rubric-label">Required deliverables</div><ul className="deliverables">{round.fields.filter(f=>f.required).map(f=><li key={f.key}>{roundFieldLabel(f,task)}</li>)}<li>A declared AI platform not used by your team in any other round</li></ul>
      <div className="rubric-label">Judging · Max {round.max} points</div><p className="muted">{showRubric?round.criteria.map(c=>`${c.name} (${c.max})`).join(' · '):'Rubric criteria are hidden until this round ends.'}</p>
    </div>
    {task?.brief&&<div className="task-box"><div className="rubric-label">Your task</div><p>{task.brief}</p>{roundId===4&&task.update_released_at&&task.update_text&&<div className="update-box"><b>Surprise update:</b> {task.update_text}</div>}</div>}
    <p className="hint"><CheckCircle size={13} weight="duotone"/> Your draft auto-saves in this browser and will auto-submit if time runs out.</p>
    {d.settings.ai_judging&&<p className="hint"><Robot size={13} weight="duotone"/> The AI judge scores every team together when the round closes. You can edit your submission until then.</p>}
    {restoredDraft&&<div className="alert info" role="status"><span>Unsaved draft restored from this browser.</span><button type="button" className="text-button" onClick={discardDraft}>Discard draft</button></div>}
    {roundId===2&&chat.length>0&&<button type="button" className="button small" onClick={useChat}><ChatCircleDots size={14} weight="duotone"/> Use our chatbot conversation ({chat.filter(m=>m.role==='user').length} test{chat.filter(m=>m.role==='user').length===1?'':'s'})</button>}
    {!accepting&&<div className="alert error">This round is not open for submissions{live?.status==='upcoming'?' yet':''}.</div>}
    {teamId&&(existing?<p className="muted">AI platform: <b>{ctx.platformName(existing.platform_id)}</b> (declared by your team; recorded with this submission)</p>:<PlatformPicker ctx={ctx} teamId={teamId} roundId={roundId}/>)}
    <p className="hint">The platform is what your team declares it used. The portal records and enforces the declaration; it cannot detect which AI tool was actually used.</p>
    <Field label="Submission title"><input maxLength="100" value={form.title||''} onChange={e=>set('title',e.target.value)} placeholder="e.g. Pomodoro timer v1"/></Field>
    {round.fields.map(f=>f.html
      ?<div key={f.key} className="field"><span>{roundFieldLabel(f,task)}</span>{htmlLoading&&<small className="muted">Loading attached HTML…</small>}{!form[f.key]&&forgeDraftText&&<button type="button" className="button small" onClick={()=>set(f.key,forgeDraftText)}>Use my draft from the HTML checker</button>}<Suspense fallback={<div className="muted">Loading HTML checker…</div>}><ArtifactWorkbench value={form[f.key]||''} onChange={v=>set(f.key,v)} label=""/></Suspense></div>
      :<Field key={f.key} label={`${roundFieldLabel(f,task)}${f.required?' *':''}`}>{f.long?<textarea value={form[f.key]||''} onChange={e=>set(f.key,e.target.value)} placeholder={roundFieldPlaceholder(f,task)}/>:<input value={form[f.key]||''} onChange={e=>set(f.key,e.target.value)} placeholder={roundFieldPlaceholder(f,task)}/>}</Field>)}
    {problems.length>0&&<div className="alert error" role="alert"><div><b>Please fix before submitting:</b><ul>{problems.map(p=><li key={p}>{p}</li>)}</ul></div></div>}
    <div className="modal-actions"><button type="button" className="button" onClick={close}>Cancel</button><button disabled={saving||!accepting||!teamId} className="button primary">{saving?'Saving…':existing?'Save changes':'Submit for review'}</button></div>
    {!teamId&&<p className="muted">You need an assigned team before submitting. Ask the event host.</p>}
  </form></Modal>;
}

export function ReviewModal({ctx,submissionId,close}){
  const {d,api,act,saving,isStaff,isHost}=ctx;
  const s=d.submissions.find(x=>x.id===submissionId);
  const round=roundFor(s?.round_id);
  const current=s?ctx.scoresFor(s.id):[];
  const teamFlags=s?(d.teamFlags||[]).filter(f=>f.team_id===s.team_id):[];
  const [points,setPoints]=useState(()=>round?round.criteria.map((_,i)=>current.find(x=>x.criterion_index===i)?.points??''):[]);
  const [feedback,setFeedback]=useState(current[0]?.feedback||'');
  const [scoreDirty,setScoreDirty]=useState(false);
  const [scoreProblem,setScoreProblem]=useState('');
  const [reason,setReason]=useState('');
  const [fixPlatform,setFixPlatform]=useState('');
  const [remoteHtml,setRemoteHtml]=useState({id:null,html:undefined});
  useEffect(()=>{
    if(!s||s.round_id!==3||s.artifact_html!==undefined||!api?.getSubmissionHtml) return;
    let active=true;
    api.getSubmissionHtml(s.id).then(html=>{
      if(active) setRemoteHtml({id:s.id,html:html??''});
    }).catch(()=>{ if(active) setRemoteHtml({id:s.id,html:''}); });
    return ()=>{ active=false; };
  },[api,s?.id,s?.round_id,s?.artifact_html]);
  const resolvedHtml=s?(s.artifact_html!==undefined?s.artifact_html:(remoteHtml.id===s.id?remoteHtml.html:undefined)):undefined;
  const subWithHtml=useMemo(()=>(s?(s.artifact_html!==undefined?s:{...s,artifact_html:resolvedHtml||''}):null),[s,resolvedHtml]);
  const scoresSignature=current.map(x=>`${x.criterion_index}:${x.points}:${x.feedback||''}`).join('|');
  useEffect(()=>{
    if(scoreDirty||!round) return;
    setPoints(round.criteria.map((_,i)=>current.find(x=>x.criterion_index===i)?.points??''));
    setFeedback(current[0]?.feedback||'');
  },[submissionId,scoresSignature,scoreDirty]);
  const r2Transcript=useMemo(()=>(s?.round_id===2?d.chatMessages.filter(m=>m.team_id===s.team_id):undefined),[d.chatMessages,s?.round_id,s?.team_id]);
  const liveRound=s?ctx.roundRow(s.round_id):null;
  const brief=s?ctx.briefFor(s.round_id):null;
  const peerSubs=useMemo(()=>(s?.round_id===1?d.submissions.filter(x=>x.round_id===1&&x.status!=='Rejected'):[]),[d.submissions,s?.round_id]);
  const subKey=subWithHtml?[subWithHtml.id,subWithHtml.updated_at,subWithHtml.platform_id,subWithHtml.chat_url,subWithHtml.prompt_text,subWithHtml.output_text,subWithHtml.analysis_text,subWithHtml.evidence_text,subWithHtml.initial_plan,subWithHtml.revised_plan,subWithHtml.risks_mitigation,subWithHtml.artifact_html].join('\0'):'';
  const facts=useMemo(()=>{
    if(!isStaff||!subWithHtml) return [];
    return autoChecks(subWithHtml,peerSubs,liveRound,{platforms:d.platforms,brief,transcript:r2Transcript});
  },[isStaff,subKey,peerSubs,liveRound?.closes_at,d.platforms,brief,r2Transcript]);
  if(!s) return <Modal title="Submission" close={close}><p>This submission is no longer available.</p></Modal>;
  const total=points.reduce((n,p)=>n+(Number(p)||0),0);
  const byAi=current.length>0&&current.every(x=>x.source==='ai');
  async function saveScores(e){
    e.preventDefault();
    if(saving) return;
    const problem=scoreError(s.round_id,points);
    setScoreProblem(problem||'');
    if(problem) return;
    if(await act(()=>api.saveScores(s.id,points.map(Number),feedback),'Scores saved. Leaderboard updated.')) setScoreDirty(false);
  }
  return <Modal title={s.title} close={close} wide>
    <div className="review-meta"><span><b>{ctx.teamName(s.team_id)}</b></span><span>Round {s.round_id} · {round.name}</span><span>AI platform: <b>{ctx.platformName(s.platform_id)}</b> <small className="muted">(team-declared)</small></span><StatusBadge status={s.status}/><span className="muted">Submitted {fmtDate(s.created_at)}{isStaff?` by ${ctx.personName(s.submitted_by)}`:''}</span></div>
    {s.status==='Rejected'&&<div className="alert error">Rejected{s.rejection_reason?`: ${s.rejection_reason}`:''}. It does not count toward the leaderboard.</div>}
    <AiJudgePanel ctx={ctx} s={s} round={round} current={current} byAi={byAi}/>
    {isStaff&&teamFlags.length>0&&<div className="alert error" aria-label="Volunteer flags"><Warning size={16} weight="duotone"/><div><b>{teamFlags.length} volunteer {teamFlags.length===1?'flag':'flags'} on {ctx.teamName(s.team_id)}</b><ul>{teamFlags.map(f=><li key={f.id}><b>{f.round_id?`R${f.round_id}`:'General'}:</b> {f.reason} <small className="muted">({ctx.personName(f.flagged_by)})</small></li>)}</ul></div></div>}
    {isStaff&&<AutoChecks facts={facts}/>}
    <div className="submission-preview">{round.fields.filter(f=>s[f.key]&&!f.html).map(f=><React.Fragment key={f.key}><h4>{roundFieldLabel(f,brief,isStaff).replace(' (optional)','')}</h4>{(f.url||f.key==='evidence_url')?<p><a href={s[f.key]} target="_blank" rel="noreferrer noopener">{s[f.key]}</a></p>:<p>{s[f.key]}</p>}</React.Fragment>)}</div>
    {round.id===3&&(resolvedHtml===undefined&&api?.getSubmissionHtml
      ?<p className="muted">Loading attached HTML…</p>
      :(resolvedHtml?<div className="panel-inset"><h4>Submitted app</h4><Suspense fallback={<div className="muted">Loading HTML preview…</div>}><ArtifactWorkbench value={resolvedHtml} readOnly/></Suspense></div>:<p className="muted">No HTML file attached — verify the app at the team’s laptop.</p>))}
    {round.localDemo&&<div className={`alert ${s.demo_verified?'success':'info'}`}><Laptop size={16} weight="duotone"/><span><b>Local demo:</b> {s.demo_details||'—'} · file <code>{s.artifact_filename||'—'}</code>. {s.demo_verified?`Verified by a judge ${fmtDate(s.demo_verified_at)}.`:'Not yet verified by a judge at the team’s laptop.'}</span>
      {isStaff&&<label className="check"><input type="checkbox" checked={Boolean(s.demo_verified)} disabled={saving} onChange={e=>act(()=>api.setDemoVerified(s.id,e.target.checked),e.target.checked?'Local demo marked as verified.':'Demo verification removed.')}/> Local demo verified</label>}</div>}
    {isStaff&&s.status!=='Rejected'&&<form className="score-rubric-form" onSubmit={saveScores} noValidate>
      <div className="score-rubric-head">
        <p className="rubric-label">{byAi?'Override the AI judge (optional)':'Scoring rubric'} · Max {round.max} points</p>
        <span className="tag score-max-pill">{round.criteria.length} criteria</span>
      </div>
      <div className="score-grid">{round.criteria.map((c,i)=><label key={c.name} className="score-criterion-card">
        <span className="score-criterion-title">{c.name}</span>
        <span className="score-criterion-input-row">
          <input type="number" inputMode="numeric" min="0" max={c.max} step="1" value={points[i]} onChange={e=>{setScoreDirty(true);setPoints(p=>p.map((x,j)=>j===i?e.target.value:x));}} aria-label={`${c.name} (max ${c.max})`}/>
          <span className="score-criterion-max">/ {c.max} pts</span>
        </span>
      </label>)}</div>
      <Field label="Judge feedback (optional)"><textarea rows="2" value={feedback} onChange={e=>{setScoreDirty(true);setFeedback(e.target.value);}} placeholder="Short feedback for the team…"/></Field>
      {scoreProblem&&<div className="alert error" role="alert">{scoreProblem}</div>}
      <div className="score-summary-bar">
        <div className="score-summary-total">
          <span className="muted">Entered total: <b>{total} / {round.max}</b></span>
          <small className="hint">Database recomputes official total on save</small>
        </div>
        <button disabled={saving} className="button primary">{saving?'Saving…':ctx.isFullyScored(s)?'Update scores':'Save scores'}</button>
      </div>
    </form>}
    {!isStaff&&ctx.isFullyScored(s)&&!byAi&&<div className="alert success"><CheckCircle size={16} weight="duotone"/> Scored {ctx.subTotal(s.id)} / {round.max}{current[0]?.feedback?` — “${current[0].feedback}”`:''}</div>}
    {isStaff&&s.status==='Submitted'&&<div className="modal-actions"><button className="button" disabled={saving} onClick={()=>act(()=>api.setStatus(s.id,'Under review'),'Marked as under review. The team can no longer edit it.')}>Mark under review</button></div>}
    {isHost&&<details className="host-tools"><summary>Host corrections (recorded in the audit log)</summary>
      <div className="form-grid"><Field label="Correct AI platform"><select value={fixPlatform} onChange={e=>setFixPlatform(e.target.value)}><option value="">Choose platform…</option>{d.platforms.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Reason"><input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Why this correction is needed"/></Field></div>
      <div className="modal-actions">
        <button className="button" disabled={saving||!fixPlatform||reason.trim().length<3} onClick={()=>act(()=>api.hostSetPlatform(s.team_id,s.round_id,Number(fixPlatform),reason),'AI platform corrected.')}>Apply platform correction</button>
        {s.status!=='Rejected'?<button className="button danger" disabled={saving||reason.trim().length<3} onClick={()=>window.confirm('Reject this submission? It will stop counting toward the leaderboard and the team may resubmit while the round is open.')&&act(()=>api.setStatus(s.id,'Rejected',reason.trim()),'Submission rejected.')}>Reject submission</button>
          :<button className="button" disabled={saving} onClick={()=>act(()=>api.setStatus(s.id,'Under review'),'Submission restored for review.')}>Restore submission</button>}
      </div><small className="hint">Platform corrections and rejections require a reason (min. 3 characters).</small></details>}
  </Modal>;
}

/** Create a team: one representative account (optional now, required to finalize) + every member's name. */
export function TeamModal({ctx,close}){
  const {d,api,act,saving}=ctx;
  const [name,setName]=useState('');
  const [rep,setRep]=useState('');
  const [rows,setRows]=useState(()=>rosterRows([],[],d.settings.team_max_size,{suggest:false}));
  const free=d.profiles.filter(p=>p.role==='student'&&!d.memberships.some(m=>m.user_id===p.id));
  const {names,roles}=rosterArrays(rows);
  const problem=memberNamesError(names,d.settings.team_max_size)||teamRolesError(names,roles,{required:false});
  async function save(e){e.preventDefault();if(saving||!name.trim()||problem)return;if(await act(()=>api.createTeam(name,rep||null,names,roles.some(Boolean)?roles:[]),'Team created.'))close();}
  return <Modal title="Create team" close={close}><form onSubmit={save}>
    <Field label="Team name"><input required maxLength="60" value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Prompt Pioneers"/></Field>
    <Field label="Representative account (signs in and submits)" hint="Only this person needs to sign up. You can link it later, but it is required before finalizing teams."><select value={rep} onChange={e=>setRep(e.target.value)}><option value="">Link later…</option>{free.map(p=><option key={p.id} value={p.id}>{p.full_name||p.email}{p.full_name?` — ${p.email}`:''}</option>)}</select></Field>
    <RosterEditor rows={rows} onChange={setRows} firstLabel="Representative" optionalRoles hint={`${names.length}/${d.settings.team_max_size} members, including the representative. Roles are optional here.`}/>
    {problem&&<div className="alert error" role="alert">{problem}</div>}
    {!problem&&names.length>0&&names.length<d.settings.team_min_size&&<p className="hint warn-text">Teams need {teamSizeLabel(d.settings.team_min_size, d.settings.team_max_size)} before finalizing.</p>}
    <div className="modal-actions"><button type="button" className="button" onClick={close}>Cancel</button><button disabled={saving||!name.trim()||Boolean(problem)} className="button primary">{saving?'Creating…':'Create team'}</button></div>
  </form></Modal>;
}

export function ImportModal({ctx,close}){
  const {api,act,saving}=ctx;
  const [text,setText]=useState('');
  const [report,setReport]=useState(null);
  const parsed=useMemo(()=>parseRosterCsv(text),[text]);
  async function run(apply){
    if(saving) return;
    const result=await act(()=>api.importRoster(parsed.rows,apply),apply?'Roster imported.':null);
    if(result&&result!==true) setReport(result);
    if(result?.applied) close();
  }
  return <Modal title="Import roster" close={close} wide>
    <p className="muted">One line per participant: <code>team,name,email</code>. Put the email <b>only on the representative’s line</b> — that person must have signed up, and theirs is the team’s one account. Each team needs its members listed (the size rule counts names). All-or-nothing: if any line has a problem, nothing changes.</p>
    <Field label="Roster CSV"><textarea rows="8" value={text} onChange={e=>{setText(e.target.value);setReport(null);}} placeholder={'team,name,email\nPrompt Pioneers,Asha Rao,asha@gitam.in\nPrompt Pioneers,Bilal Khan,\nPrompt Pioneers,Chitra Iyer,'}/></Field>
    {parsed.errors.map(e=><p key={e} className="warn-text">{e}</p>)}
    {report&&<div className="table-wrap"><table><thead><tr><th>Line</th><th>Team</th><th>Name</th><th>Result</th></tr></thead><tbody>{report.rows.map((r,i)=><tr key={i}><td>{r.row??'—'}</td><td>{r.team}</td><td>{r.name||'—'}{r.email&&<small>{r.email}</small>}</td><td className={r.status==='error'?'warn-text':''}>{r.message}</td></tr>)}</tbody></table></div>}
    <div className="modal-actions"><button className="button" onClick={close}>Cancel</button><button className="button" disabled={saving||!parsed.rows.length} onClick={()=>run(false)}>Check roster</button><button className="button primary" disabled={saving||!report?.ok} onClick={()=>run(true)}>Import {parsed.rows.length} row{parsed.rows.length===1?'':'s'}</button></div>
  </Modal>;
}

const FACT_ICON={ok:CheckCircle,warn:Warning,info:Info};
/** Advisory auto-checks shown to judges next to the rubric. */
function AutoChecks({facts}){
  return <div className="auto-checks" aria-label="Auto-checks"><div className="rubric-label">Auto-checks · Advisory, judges decide the score</div>
    <ul>{facts.map(f=>{const Icon=FACT_ICON[f.tone]||WarningCircle;return <li key={f.label} className={f.tone}><Icon size={14} weight="duotone"/><b>{f.label}:</b> <span>{f.value}</span></li>;})}</ul></div>;
}

/** What the AI judge decided (or is doing) for this submission. */
function AiJudgePanel({ctx,s,round,current,byAi}){
  const {d,api,act,saving,isStaff,isHost}=ctx;
  if(!d.settings.ai_judging&&!byAi) return null;
  if(s.status==='Rejected') return null;
  if(byAi&&ctx.isFullyScored(s)&&canViewRubric(ctx.roundRow(s.round_id),isStaff,serverNow())) return <div className="ai-panel" aria-label="AI judge result">
    <div className="ai-panel-head"><Robot size={16} weight="duotone"/><b>Scored by the AI judge</b><span className="muted">{s.ai_model||''}</span><b className="ai-total">{ctx.subTotal(s.id)} / {round.max}</b></div>
    {s.ai_flagged&&<div className="alert error"><Warning size={16} weight="duotone"/> The AI judge flagged a possible attempt to manipulate the scoring. It ignored that text{isStaff?'; a host may want to check this submission':''}.</div>}
    <ul className="ai-criteria">{round.criteria.map((c,i)=>{const sc=current.find(x=>x.criterion_index===i);return <li key={c.name}><span><b>{c.name}</b> <small className="muted">{sc?.points??'—'} / {c.max}</small></span><span>{sc?.feedback||''}</span></li>;})}</ul>
    {isHost&&<div className="modal-actions"><button className="button small" disabled={saving} onClick={()=>window.confirm('Re-run the AI judge for this submission? Its current AI scores are replaced.')&&act(async()=>{await api.requeueAi(s.id);return api.aiScore(s.id);},'AI judge re-ran.')}><ArrowsClockwise size={14} weight="duotone"/> Re-run AI judge</button></div>}
  </div>;
  if(current.length&&!byAi) return <p className="hint"><CheckCircle size={13} weight="duotone"/> Scored by a judge or host (overrides the AI judge).</p>;
  if(s.ai_status==='failed') return <div className="alert error" aria-label="AI judge result"><span><b>AI judge could not score yet:</b> {s.ai_error||'unknown problem'}. It is retried automatically while a host has the portal open.</span>
    {isHost&&<button className="button small" disabled={saving} onClick={()=>ctx.autoScore(s.id)}>Retry now</button>}</div>;
  return <div className="alert info" aria-label="AI judge result"><Robot size={16} weight="duotone"/><span>{s.ai_status==='scoring'?'The AI judge is scoring this round now…':'Waiting for the round to close — the AI judge then scores every team together. The score appears here automatically.'}</span></div>;
}
