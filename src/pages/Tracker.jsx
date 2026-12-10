import React, { useMemo } from 'react';
import { ROUNDS } from '../data';
import { duplicatePlatformTeams } from '../lib/rules';
import { PageHead, Empty, StatusBadge, RoundState } from '../components/ui';

/** Team × round grid: declared platform and submission status, for fast event-day monitoring. */
export function Tracker({ctx}){
  const {d}=ctx;
  const dupes=useMemo(()=>duplicatePlatformTeams(d.selections),[d.selections]);
  const selectionMap=useMemo(()=>{
    const map=new Map();
    for(const s of d.selections) map.set(`${s.team_id}:${s.round_id}`,s.platform_id);
    return map;
  },[d.selections]);
  const submissionMap=useMemo(()=>{
    const map=new Map();
    for(const s of d.submissions) if(s.status!=='Rejected'&&!map.has(`${s.team_id}:${s.round_id}`)) map.set(`${s.team_id}:${s.round_id}`,s);
    return map;
  },[d.submissions]);
  const flagCounts=useMemo(()=>{
    const map=new Map();
    for(const f of d.teamFlags||[]) map.set(f.team_id,(map.get(f.team_id)||0)+1);
    return map;
  },[d.teamFlags]);
  const repSet=useMemo(()=>new Set(d.memberships.map(m=>m.team_id)),[d.memberships]);
  const cell=(teamId,roundId)=>({
    platform:selectionMap.get(`${teamId}:${roundId}`),
    sub:submissionMap.get(`${teamId}:${roundId}`)
  });
  const summary=ROUNDS.map(r=>{
    const cells=d.teams.map(t=>cell(t.id,r.id));
    return {r,submitted:cells.filter(c=>c.sub).length,noPlatform:cells.filter(c=>!c.platform).length,awaiting:cells.filter(c=>c.sub&&c.sub.status!=='Scored').length};
  });
  return <><PageHead eyebrow="Event day" title="Round tracker" desc="Which teams have declared a platform and submitted in each round. Click a submission to review it."/>
    {dupes.length>0&&<div className="alert error">Data problem: {dupes.map(ctx.teamName).join(', ')} reuse an AI platform. Correct it from the submission’s host tools.</div>}
    <div className="stats">{summary.map(({r,submitted,noPlatform,awaiting})=><div className="stat" key={r.id}><div className="stat-top"><span>R{r.id} · {r.name}</span></div><div className="stat-value">{submitted}/{d.teams.length}</div><div className="stat-foot">{awaiting} awaiting judging · {noPlatform} without platform<br/><RoundState round={ctx.roundRow(r.id)}/></div></div>)}</div>
    <section className="panel"><div className="table-wrap"><table className="tracker"><thead><tr><th>Team</th>{ROUNDS.map(r=><th key={r.id}>R{r.id} · {r.name}</th>)}</tr></thead><tbody>
      {d.teams.map(t=>{const flagCount=flagCounts.get(t.id)||0;const memberCount=(t.member_names||[]).length;return <tr key={t.id}><td><span className="team-name-ellipsis" title={t.name}>{t.name}</span><small>{memberCount} member{memberCount===1?'':'s'}{repSet.has(t.id)?'':' · no account linked'}{flagCount>0&&<> · <b className="warn-text">{flagCount} {flagCount===1?'flag':'flags'}</b></>}</small></td>
        {ROUNDS.map(r=>{const c=cell(t.id,r.id);return <td key={r.id} data-testid={`cell-${t.id}-${r.id}`}>
          <div className={c.platform?'':'warn-text'}>{c.platform?ctx.platformName(c.platform):'No platform'}</div>
          {c.sub?<button className="link-button" onClick={()=>ctx.setModal({type:'review',submissionId:c.sub.id})}><StatusBadge status={c.sub.status}/>{ctx.isFullyScored(c.sub)&&<b> {ctx.subTotal(c.sub.id)}</b>}</button>:<small className="muted">Not submitted</small>}
        </td>;})}</tr>;})}
      {!d.teams.length&&<tr><td colSpan="5"><Empty text="No teams yet."/></td></tr>}
    </tbody></table></div></section></>;
}
