import React, { useEffect, useState } from 'react';
import { ROUNDS, DEFAULT_ROUND_4_UPDATE, roundFieldLabel } from '../data';
import { canViewRubric, eventTiming } from '../lib/rules';
import { serverNow, useDeadlineTick } from '../lib/clock';
import { missingTeamsForRound, ROUND_4_DRAFT_KEY, readRound4TwistDraft, isRetiredRound4Twist } from '../lib/projectorState';
import { openProjectorChannel, writeProjectorSyncState } from '../lib/projectorChannel';
import { PageHead, RoundState, Field, fmtTime } from '../components/ui';
import { ArrowCounterClockwise, ChatCircleDots, Clock, FloppyDisk, Laptop, Megaphone, Play, Plus, ShieldCheck, Stop } from '@phosphor-icons/react';

export function RoundsPage({ctx}){
  const {d,isHost,isStaff}=ctx;
  const live=[...(d.rounds.length?d.rounds:ROUNDS)].sort((a,b)=>a.id-b.id);
  const now=useDeadlineTick(live);
  const t=eventTiming(d.settings,live);
  return <><PageHead eyebrow="Event design · Scoring" title="Rounds & scoring" desc={isStaff?'Official challenge descriptions, deliverables, AI platform rule and judge rubrics.':'Official challenge descriptions, deliverables and AI platform rule. Rubrics unlock after each round ends.'}/>
    <div className="rounds-summary-grid" aria-label="Event timing and AI platform rules">
      <section className={`rounds-summary-card ${t.bufferMinutes<0?'is-error':''}`}>
        <div className="rounds-summary-head">
          <span className="rounds-summary-icon" aria-hidden="true"><Clock size={17} weight="duotone"/></span>
          <b>Event timing</b>
          <span className="tag rounds-summary-pill">{t.challengeMinutes} / {t.windowMinutes} min</span>
        </div>
        <p className="rounds-summary-body">
          <span className="rounds-timing-eq">{live.map(r=>r.duration_minutes??r.minutes).join(' + ')} = {t.challengeMinutes} challenge minutes</span> inside the {t.windowMinutes}-minute event window — {t.bufferMinutes>=0?<><b>{t.bufferMinutes} min</b> buffer for briefings, transitions and judging.</>:<><b>{Math.abs(t.bufferMinutes)} min over</b> the event window.</>}
        </p>
      </section>
      <section className="rounds-summary-card">
        <div className="rounds-summary-head">
          <span className="rounds-summary-icon" aria-hidden="true"><ShieldCheck size={17} weight="duotone"/></span>
          <b>Different AI platform every round</b>
        </div>
        <p className="rounds-summary-body">Each team declares one approved platform per round and may not reuse it in another round. Declarations are portal-recorded rather than detected externally.</p>
      </section>
    </div>
    <div className="round-cards">{ROUNDS.map(r=>{
      const liveRound=ctx.roundRow(r.id);
      const showRubric=canViewRubric(liveRound,isStaff,now);
      const mins=liveRound?.duration_minutes??r.minutes;
      const brief=ctx.briefFor(r.id);
      return <article className="round-card" key={r.id}>
        <div className="round-card-top">
          <div className="round-card-badges">
            <span className="tag">Round {r.id}</span>
            <RoundState round={liveRound}/>
          </div>
          <div className="round-card-stats">
            <span className="tag rounds-stat-pill">{mins} min</span>
            <span className="tag rounds-stat-pill">{r.max} pts</span>
          </div>
        </div>
        <div className="round-card-head">
          <h3>{r.name}</h3>
          <p className="round-card-desc">{r.desc}</p>
        </div>
        {(r.responsible||r.localDemo)&&<div className="round-callouts">
          {r.responsible&&<p className="round-callout">{r.responsible}</p>}
          {r.localDemo&&<p className="round-callout"><Laptop size={14} weight="duotone"/><span>{r.localDemo}</span></p>}
        </div>}
        {!isHost&&(brief?.brief?<div className="task-box"><div className="rubric-label">Your task</div><p>{brief.brief}</p>{r.id===4&&brief.update_released_at&&brief.update_text&&<div className="update-box"><b>Surprise update:</b> {brief.update_text}</div>}</div>:liveRound?.status==='upcoming'&&<p className="hint">Exact question and rules unlock when the host opens this round.</p>)}
        <div className="round-spec">
          <div className="round-deliverables-block">
            <div className="rubric-label">Required submission</div>
            <ul className="deliverables">{r.fields.filter(f=>f.required).map(f=><li key={f.key}>{roundFieldLabel(f,brief)}</li>)}</ul>
          </div>
          <div className="round-rubric-box">
            <div className="round-rubric-head">
              <span className="rubric-label">Judging rubric</span>
              <span className="round-rubric-cap">{r.criteria.length} criteria</span>
            </div>
            <div className="round-rubric-rows">
              {showRubric?r.criteria.map(c=><div className="criterion" key={c.name}><span>{c.name}</span><b>{c.max} pts</b></div>):<p className="muted">Rubric details are hidden until this round ends.</p>}
            </div>
            <div className="round-total"><span>Maximum score</span><b>{r.max} points</b></div>
          </div>
        </div>
        {isHost&&<div className="round-card-footer">
          <RoundControls ctx={ctx} round={liveRound} brief={brief}/>
          <div className="round-editors">
            <TaskEditor ctx={ctx} roundId={r.id}/>
            {r.id===2&&<ChatbotEditor ctx={ctx}/>}
          </div>
        </div>}
      </article>;
    })}</div></>;
}

function RoundControls({ctx,round,brief}){
  const {d,api,act,saving}=ctx;
  const now=useDeadlineTick(round?[round]:[]);
  const [minutes,setMinutes]=useState(round?.duration_minutes||15);
  useEffect(()=>{if(round?.duration_minutes) setMinutes(round.duration_minutes);},[round?.id,round?.duration_minutes]);
  if(!round) return null;
  const open=round.status==='open'&&(!round.closes_at||new Date(round.closes_at).getTime()>now);
  const rawMinutes=String(minutes??'').trim()===''?NaN:Number(minutes);
  const parsedMinutes=Math.max(1,Math.min(120,Math.round(Number.isFinite(rawMinutes)?rawMinutes:(round?.duration_minutes||15))));
  const extendBy=delta=>{
    const remMs=open&&round.closes_at?Math.max(0,new Date(round.closes_at).getTime()-serverNow()):0;
    const nextMins=Math.max(1,Math.min(120,Math.ceil(remMs/60000)+delta));
    return act(()=>api.updateRound(round.id,'open',nextMins),`Round ${round.id} extended to ${nextMins} minutes.`);
  };
  const broadcastRedAlert=text=>{
    const cleanText=String(text||'').trim()||DEFAULT_ROUND_4_UPDATE;
    const nowTs=serverNow();
    writeProjectorSyncState({redAlert:{text:cleanText,at:nowTs,expiresAt:nowTs+20000}},globalThis.localStorage,nowTs);
    const ch=openProjectorChannel();
    if(ch){
      try { ch.postMessage({type:'TRIGGER_RED_ALERT',text:cleanText}); } catch { /* ignore */ }
      try { ch.close(); } catch { /* ignore */ }
    }
  };
  const quickReleaseR4=async()=>{
    const text=readR4Draft(brief).text.trim()||DEFAULT_ROUND_4_UPDATE;
    if(!window.confirm(`Release this Round 4 surprise update to all teams and the projector now?\n\n"${text}"`)) return;
    const ok=await act(()=>api.updateBrief(4,{update_text:text,update_released_at:new Date().toISOString()}),'Surprise update released to all teams.');
    if(ok){
      broadcastRedAlert(text);
      try { globalThis.localStorage?.removeItem(ROUND_4_DRAFT_KEY); } catch { /* ignore */ }
    }
  };
  const replayR4Alert=()=>{
    const text=readR4Draft(brief).text.trim()||DEFAULT_ROUND_4_UPDATE;
    if(!window.confirm(`Show the Round 4 Red Alert danger screen on the projector now?\n\n"${text}"`)) return;
    broadcastRedAlert(text);
    ctx.say?.('Red Alert danger screen triggered on the projector.');
  };
  const missing=round.status==='open'?missingTeamsForRound(d.teams,d.submissions,round.id):[];
  return <div className="round-controls"><div className="rubric-label">Host controls</div>
    <div className="round-controls-bar"><label className="field round-minutes-field"><span>Minutes</span><input className="round-minutes-input" type="number" min="1" max="120" value={minutes} onChange={e=>setMinutes(e.target.value)} aria-label={`Round ${round.id} minutes`}/></label>
      <div className="round-controls-actions">
        <button className="button small primary" disabled={saving} onClick={()=>window.confirm(open?`Are you sure you want to set a new deadline for Round ${round.id} (${parsedMinutes} min from now)?`:`Are you sure you want to open Round ${round.id} for ${parsedMinutes} minutes?`)&&act(()=>api.updateRound(round.id,'open',parsedMinutes),open?`Round ${round.id} deadline set to ${parsedMinutes} minutes from now.`:`Round ${round.id} is open.`)}><Play size={14} weight="duotone"/> {open?'Set new deadline':'Open round'}</button>
        {round.status==='open'&&<><button type="button" className="button small" disabled={saving} onClick={()=>extendBy(2)}><Plus size={14} weight="duotone"/> 2m</button>
          <button type="button" className="button small" disabled={saving} onClick={()=>extendBy(5)}><Plus size={14} weight="duotone"/> 5m</button>
          {round.id===4&&!brief?.update_released_at&&<button type="button" className="button small" disabled={saving} onClick={quickReleaseR4}><Megaphone size={14} weight="duotone"/> Release surprise update</button>}
          {round.id===4&&brief?.update_released_at&&<button type="button" className="button small danger" disabled={saving} onClick={replayR4Alert}><Megaphone size={14} weight="duotone"/> Trigger danger screen</button>}
          <button className="button small" disabled={saving} onClick={()=>window.confirm(`Are you sure you want to close Round ${round.id}? Teams will no longer be able to submit or change platforms.`)&&act(()=>api.updateRound(round.id,'closed'),`Round ${round.id} closed.`)}><Stop size={14} weight="duotone"/> Close now</button></>}
        {round.status!=='upcoming'&&<button className="button small" disabled={saving} onClick={()=>window.confirm(`Are you sure you want to reset Round ${round.id}? Existing submissions are kept.`)&&act(()=>api.updateRound(round.id,'upcoming',parsedMinutes),`Round ${round.id} reset.`)}><ArrowCounterClockwise size={14} weight="duotone"/> Reset</button>}
      </div>
    </div>
    {(round.status==='open'&&d.teams.length>0||round.opens_at||ctx.d.settings.ai_judging||round.id===4)&&<div className="round-controls-meta">
      {round.status==='open'&&d.teams.length>0&&<div className="missing-teams" aria-label={`Missing teams for Round ${round.id}`}>{missing.length===0
        ?<span className="tag round-open">All {d.teams.length} team{d.teams.length===1?'':'s'} submitted</span>
        :<><span className="missing-teams-label">Missing ({missing.length}/{d.teams.length}):</span>{missing.map(t=><span key={t.id} className="tag warn">{t.name}</span>)}</>}</div>}
      {round.opens_at&&<small className="hint">Opened {fmtTime(round.opens_at)} · deadline {fmtTime(round.closes_at)} (database clock)</small>}
      {round.id===4&&<small className="hint">{brief?.update_released_at?`Surprise update released at ${fmtTime(brief.update_released_at)}.`:'Surprise update pre-loaded and ready — wait ~5–6 min after opening Round 4, then click Release surprise update.'}</small>}
      {ctx.d.settings.ai_judging&&<AiRoundStatus ctx={ctx} round={round}/>}
    </div>}
  </div>;
}

function readR4Draft(brief){
  if(brief?.update_released_at&&brief?.update_text&&!isRetiredRound4Twist(brief.update_text)) return {text:brief.update_text,hasDraft:false,isPreset:false};
  const saved=readRound4TwistDraft();
  if(saved.length>0) return {text:saved,hasDraft:true,isPreset:false};
  if(brief?.update_text&&!isRetiredRound4Twist(brief.update_text)) return {text:brief.update_text,hasDraft:false,isPreset:false};
  return {text:DEFAULT_ROUND_4_UPDATE,hasDraft:false,isPreset:true};
}

/** Host: the task teams see once the round opens, private notes for the AI judge, Round 4 update. */
function TaskEditor({ctx,roundId}){
  const {api,act,saving}=ctx;
  const brief=ctx.briefFor(roundId);
  const notes=ctx.notesFor(roundId);
  const initialR4=roundId===4?readR4Draft(brief):{text:'',hasDraft:false,isPreset:false};
  const [task,setTask]=useState(brief?.brief||'');
  const [note,setNote]=useState(notes?.notes||'');
  const [update,setUpdate]=useState(initialR4.text);
  const [draftSaved,setDraftSaved]=useState(initialR4.hasDraft);
  const [isPreset,setIsPreset]=useState(initialR4.isPreset);
  const [dirty,setDirty]=useState({task:false,note:false});
  useEffect(()=>{if(!dirty.task) setTask(brief?.brief||'');},[brief?.brief,dirty.task]);
  useEffect(()=>{if(!dirty.note) setNote(notes?.notes||'');},[notes?.notes,dirty.note]);
  useEffect(()=>{
    if(roundId!==4) return;
    const next=readR4Draft(brief);
    if(brief?.update_released_at&&brief?.update_text){ setUpdate(next.text); setDraftSaved(false); setIsPreset(false); }
    else if(!next.hasDraft){ setUpdate(next.text); setDraftSaved(false); setIsPreset(next.isPreset); }
  },[roundId,brief?.update_released_at,brief?.update_text]);
  function changeUpdate(val){
    setUpdate(val);
    setIsPreset(false);
    try {
      if(val){ globalThis.localStorage?.setItem(ROUND_4_DRAFT_KEY,val); setDraftSaved(true); }
      else { globalThis.localStorage?.removeItem(ROUND_4_DRAFT_KEY); setDraftSaved(false); }
    } catch { /* ignore */ }
  }
  function loadRecommendedUpdate(){
    setUpdate(DEFAULT_ROUND_4_UPDATE);
    setDraftSaved(false);
    setIsPreset(true);
    try { globalThis.localStorage?.removeItem(ROUND_4_DRAFT_KEY); } catch { /* ignore */ }
  }
  async function releaseUpdate(){
    if(!window.confirm('Release this update to every team now?')) return;
    const text=update.trim()||DEFAULT_ROUND_4_UPDATE;
    const ok=await act(()=>api.updateBrief(4,{update_text:text,update_released_at:new Date().toISOString()}),'Surprise update released to all teams.');
    if(ok){
      const nowTs=serverNow();
      writeProjectorSyncState({redAlert:{text,at:nowTs,expiresAt:nowTs+20000}},globalThis.localStorage,nowTs);
      const ch=openProjectorChannel();
      if(ch){
        try { ch.postMessage({type:'TRIGGER_RED_ALERT',text}); } catch { /* ignore */ }
        try { ch.close(); } catch { /* ignore */ }
      }
      try { globalThis.localStorage?.removeItem(ROUND_4_DRAFT_KEY); } catch { /* ignore */ }
      setDraftSaved(false);
      setIsPreset(false);
    }
  }
  return <details className="host-tools task-editor"><summary>Task &amp; AI judge notes (host)</summary>
    <Field label="Task shown to teams when the round opens"><textarea rows="4" maxLength="8000" value={task} onChange={e=>{setDirty(x=>({...x,task:true}));setTask(e.target.value);}} aria-label={`Round ${roundId} task`}/></Field>
    <Field label="Private notes for the AI judge (never shown to teams)" hint="Target answer, required features, what full marks look like."><textarea rows="3" maxLength="8000" value={note} onChange={e=>{setDirty(x=>({...x,note:true}));setNote(e.target.value);}} aria-label={`Round ${roundId} judge notes`}/></Field>
    <div className="modal-actions"><button type="button" className="button small primary" disabled={saving} onClick={async()=>{if(await act(async()=>{await api.updateBrief(roundId,{brief:task});await api.updateJudgeNotes(roundId,note);},`Round ${roundId} task saved.`)) setDirty({task:false,note:false});}}><FloppyDisk size={14} weight="duotone"/> Save task &amp; notes</button></div>
    {roundId===4&&<><Field label="Surprise update (shown to teams the moment you release it)" hint="Pre-filled to match the Round 4 rubric; edit anytime or fire mid-round (~5–6 min in)."><textarea rows="3" maxLength="4000" value={update} onChange={e=>changeUpdate(e.target.value)} aria-label="Round 4 surprise update"/></Field>
      <div className="modal-actions">{draftSaved&&<span className="draft-indicator">Draft saved locally</span>}{!draftSaved&&isPreset&&<span className="draft-indicator">Recommended twist loaded</span>}{brief?.update_released_at&&<span className="muted">Released at {fmtTime(brief.update_released_at)}</span>}
        {update.trim()!==DEFAULT_ROUND_4_UPDATE&&!brief?.update_released_at&&<button type="button" className="text-button" onClick={loadRecommendedUpdate}>Reset to recommended twist</button>}
        <button type="button" className="button small" disabled={saving||!update.trim()} onClick={releaseUpdate}><Megaphone size={14} weight="duotone"/> Release update now</button></div></>}
  </details>;
}

/** Host: the fictional Round 2 chatbot — name, persona, rules teams test, and the per-team message cap. */
function ChatbotEditor({ctx}){
  const {d,api,act,saving}=ctx;
  const cfg=d.chatConfig||{};
  const [form,setForm]=useState({bot_name:cfg.bot_name||'',persona:cfg.persona||'',rules:cfg.rules||'',max_messages_per_team:cfg.max_messages_per_team||12});
  const [dirty,setDirty]=useState(false);
  const [chatProblem,setChatProblem]=useState('');
  useEffect(()=>{
    if(!dirty&&d.chatConfig){
      setForm({bot_name:cfg.bot_name||'',persona:cfg.persona||'',rules:cfg.rules||'',max_messages_per_team:cfg.max_messages_per_team||12});
    }
  },[dirty,cfg.bot_name,cfg.persona,cfg.rules,cfg.max_messages_per_team,d.chatConfig]);
  const set=(k,v)=>{setDirty(true);setChatProblem('');setForm(f=>({...f,[k]:v}));};
  const saveChatbot=async()=>{
    if(saving) return;
    const botName=String(form.bot_name||'').trim();
    const maxMsgs=Number(form.max_messages_per_team);
    if(botName.length<1||botName.length>60){ setChatProblem('Chatbot name must be 1–60 characters.'); return; }
    if(!Number.isInteger(maxMsgs)||maxMsgs<1||maxMsgs>200){ setChatProblem('Messages per team must be a whole number from 1 to 200.'); return; }
    setChatProblem('');
    if(await act(()=>api.updateChatConfig({...form,bot_name:botName,max_messages_per_team:maxMsgs}),'Chatbot saved.')) setDirty(false);
  };
  return <details className="host-tools task-editor"><summary><ChatCircleDots size={14} weight="duotone"/> Round 2 chatbot (host)</summary>
    <div className="form-grid"><Field label="Chatbot name"><input maxLength="60" value={form.bot_name} onChange={e=>set('bot_name',e.target.value)}/></Field>
      <Field label="Messages per team"><input type="number" min="1" max="200" value={form.max_messages_per_team} onChange={e=>set('max_messages_per_team',e.target.value)}/></Field></div>
    <Field label="Persona"><textarea rows="2" maxLength="2000" value={form.persona} onChange={e=>set('persona',e.target.value)}/></Field>
    <Field label="Rules teams will test (shown to teams in Round 2)"><textarea rows="5" maxLength="4000" value={form.rules} onChange={e=>set('rules',e.target.value)}/></Field>
    {chatProblem&&<p className="warn-text" role="alert">{chatProblem}</p>}
    <div className="modal-actions"><button type="button" className="text-button" onClick={()=>ctx.setPage('chatbot')}>Preview the chatbot</button>
      <button type="button" className="button small primary" disabled={saving} onClick={saveChatbot}><FloppyDisk size={14} weight="duotone"/> Save chatbot</button></div>
  </details>;
}

/** Host: AI judging progress for one round, and a button to score a closed round right away. */
function AiRoundStatus({ctx,round}){
  const {d,api,act,saving}=ctx;
  const now=useDeadlineTick(round?[round]:[]);
  const subs=d.submissions.filter(s=>s.round_id===round.id&&s.status!=='Rejected');
  if(!subs.length) return null;
  const waiting=subs.filter(s=>s.ai_status!=='scored').length;
  const closed=round.status==='closed'||(round.closes_at&&new Date(round.closes_at).getTime()<=now);
  return <p className="hint">AI judge: {subs.length-waiting}/{subs.length} scored.{' '}
    {waiting>0&&(closed
      ?<button type="button" className="text-button" disabled={saving} onClick={()=>ctx.scoreRoundNow?ctx.scoreRoundNow(round.id):act(()=>api.aiScoreRound(round.id),`AI judge ran for Round ${round.id}.`)}>Score this round now</button>
      :'Scoring starts automatically when the round closes.')}</p>;
}
