import React, { useState } from 'react';
import { MemberChips, RosterEditor, rosterRows, rosterArrays } from '../components/roster.jsx';
import { teamSizeIssues, teamsWithoutRepresentative, memberNamesError, teamRolesError, teamSizeLabel, toCsv } from '../lib/rules';
import { PageHead, Stat, Empty, Field, downloadFile } from '../components/ui';
import { DownloadSimple, Lock, LockOpen, PencilSimple, Trash, UploadSimple, UserCheck, Users, X } from '@phosphor-icons/react';

/** One account per team: a representative signs in and submits; everyone is listed by name. */
export function TeamsPage({ctx}){
  const {d,api,act,saving,isHost}=ctx;
  if(!isHost) return null;
  const {team_min_size:min,team_max_size:max,teams_locked:locked}=d.settings;
  const students=d.profiles.filter(p=>p.role==='student');
  const free=students.filter(p=>!d.memberships.some(m=>m.user_id===p.id));
  const issues=[...teamSizeIssues(d.teams,min,max).map(i=>i.message),...teamsWithoutRepresentative(d.teams,d.memberships).map(t=>`${t.name} has no representative account.`)];
  const people=d.teams.reduce((n,t)=>n+(t.member_names||[]).length,0);
  function exportRoster(){
    downloadFile('prompt-wars-roster.csv',toCsv([['team','name','email','role'],...d.teams.flatMap(t=>{
      const rep=d.profiles.find(p=>p.id===d.memberships.find(m=>m.team_id===t.id)?.user_id);
      const names=t.member_names||[];
      const roles=t.member_roles||[];
      // The representative's email goes on the first line, matching the import format.
      return names.length?names.map((n,i)=>[t.name,n,i===0?rep?.email||'':'',roles[i]||'']):[[t.name,'',rep?.email||'','']];
    })]));
  }
  return <><PageHead eyebrow="Workspace · Teams" title="Teams" desc={`Teams of ${teamSizeLabel(min, max)}. Only one person per team signs up — the representative, who submits for the team.`} actions={<>
    <button className="button" onClick={exportRoster}><DownloadSimple size={16} weight="duotone"/> Export roster</button>
    <button className="button" disabled={locked} onClick={()=>ctx.setModal({type:'import'})}><UploadSimple size={16} weight="duotone"/> Import roster</button>
    <button className="button primary" disabled={locked} onClick={()=>ctx.setModal({type:'team'})}><Users size={16} weight="duotone"/> Create team</button></>}/>
    <div className="stats"><Stat label="Teams" value={d.teams.length} foot={issues.length?`${issues.length} need${issues.length===1?'s':''} attention`:'All teams complete'} icon={Users}/><Stat label="Participants" value={people} foot="Member names across all teams" icon={Users}/><Stat label="Representative accounts" value={`${d.memberships.length}/${d.teams.length}`} foot={`${free.length} unlinked student account${free.length===1?'':'s'}`} icon={UserCheck}/>
      <div className="stat"><div className="stat-top"><span>Team status</span>{locked?<Lock size={18} weight="duotone"/>:<LockOpen size={18} weight="duotone"/>}</div><div className="stat-value">{locked?'Final':'Open'}</div>
        <button className="button small" disabled={saving} onClick={()=>window.confirm(locked?'Unlock teams? Changes to teams will be allowed again.':'Finalize teams? Teams, members and representatives will be frozen until a host unlocks them.')&&act(()=>api.setTeamsLocked(!locked),locked?'Teams unlocked.':'Teams finalized.')}>{locked?'Unlock teams':'Finalize teams'}</button></div></div>
    {issues.length>0&&<div className="alert info">Before finalizing: {issues.join(' ')}</div>}
    <div className="team-grid">{d.teams.map(t=><TeamCard key={t.id} ctx={ctx} team={t} free={free}/>)}{!d.teams.length&&<Empty text="No teams yet. Create a team or import the roster."/>}</div></>;
}

function TeamCard({ctx,team,free}){
  const {d,api,act,saving}=ctx;
  const {team_min_size:min,team_max_size:max,teams_locked:locked}=d.settings;
  const [renaming,setRenaming]=useState(false);
  const [name,setName]=useState(team.name);
  const [editing,setEditing]=useState(false);
  const names=team.member_names||[];
  const roles=team.member_roles||[];
  const [rows,setRows]=useState(()=>rosterRows(names,roles,max,{suggest:false}));
  const membership=d.memberships.find(m=>m.team_id===team.id);
  const rep=membership&&d.profiles.find(p=>p.id===membership.user_id);
  const draft=rosterArrays(rows);
  const problem=memberNamesError(draft.names,max)||teamRolesError(draft.names,draft.roles,{required:false});
  const ok=names.length>=min&&names.length<=max&&Boolean(rep);
  const subCount=d.submissions.filter(s=>s.team_id===team.id&&s.status!=='Rejected').length;
  return <article className="team-card" data-testid={`team-${team.name}`}>
    <div className="team-card-head"><span className={`tag ${ok?'':'warn'}`}>{names.length}/{max} members</span>
      {renaming?<form className="inline-form" onSubmit={async e=>{e.preventDefault();if(saving||!name.trim())return;if(await act(()=>api.renameTeam(team.id,name),'Team renamed.'))setRenaming(false);}}><input aria-label="Team name" value={name} maxLength="60" onChange={e=>setName(e.target.value)}/><button className="button small" disabled={saving||!name.trim()}>Save</button></form>
        :<b>{team.name}</b>}
      <span className="card-actions"><button className="icon-button" title="Rename team" aria-label={`Rename ${team.name}`} onClick={()=>{setName(team.name);setRenaming(!renaming);}}><PencilSimple size={14} weight="duotone"/></button>
        <button className="icon-button" title="Delete team" aria-label={`Delete ${team.name}`} disabled={saving} onClick={()=>window.confirm(subCount>0?`Delete ${team.name}? This will also permanently delete its ${subCount} submission${subCount===1?'':'s'}, scores, chats, and platform picks.`:`Delete ${team.name}?`)&&act(()=>api.deleteTeam(team.id),'Team deleted.')}><Trash size={14} weight="duotone"/></button></span></div>
    <p className="muted">{subCount} submission{subCount===1?'':'s'}{names.length<min||names.length>max?` · needs ${teamSizeLabel(min,max)}`:''}</p>

    <div className="rubric-label">Representative account</div>
    {rep?<div className="member-list"><div><span><UserCheck size={13} weight="duotone"/> {rep.full_name||rep.email} <small className="muted">{rep.email}</small></span>
      <button className="text-button danger" disabled={saving} onClick={()=>act(()=>api.removeMember(team.id,rep.id),'Representative unlinked.')} title="Unlink account" aria-label={`Unlink ${rep.full_name||rep.email}`}><X size={14} weight="duotone"/></button></div></div>
      :<Field label="Link representative account"><select defaultValue="" disabled={saving} onChange={e=>{const v=e.target.value;e.target.value='';if(v)act(()=>api.addMember(team.id,v),'Representative linked.');}}><option value="">Choose a signed-up account…</option>{free.map(u=><option key={u.id} value={u.id}>{u.full_name||u.email}{u.full_name?` — ${u.email}`:''}</option>)}</select></Field>}

    <div className="rubric-label">Members</div>
    {editing?<form onSubmit={async e=>{e.preventDefault();if(saving||problem)return;if(await act(()=>api.setMemberNames(team.id,draft.names,draft.roles.some(Boolean)?draft.roles:[]),'Members saved.'))setEditing(false);}}>
        <RosterEditor rows={rows} onChange={setRows} firstLabel="Representative" optionalRoles hint={`${draft.names.length}/${max} members. Roles are optional here; leave them all empty or give everyone one.`}/>
        {problem&&<p className="warn-text" role="alert">{problem}</p>}
        <div className="inline-form"><button className="button small primary" disabled={saving||Boolean(problem)}>Save members</button><button type="button" className="button small" onClick={()=>{setEditing(false);setRows(rosterRows(names,roles,max,{suggest:false}));}}>Cancel</button></div></form>
      :<><MemberChips names={names} roles={roles} empty="No members listed yet."/>
        <button className="button small" onClick={()=>{setRows(rosterRows(names,roles,max,{suggest:false}));setEditing(true);}}>Edit members</button></>}
  </article>;
}
