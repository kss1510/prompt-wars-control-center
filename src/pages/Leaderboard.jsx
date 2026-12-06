import React from 'react';
import { ROUNDS, MAX_TOTAL, TIE_BREAK_TEXT } from '../data';
import { toCsv } from '../lib/rules';
import { PageHead, Stat, Empty, downloadFile } from '../components/ui';
import { DownloadSimple, Eye, EyeSlash, Medal, Pulse, Trophy, Users } from '@phosphor-icons/react';

export function Leaderboard({ctx}){
  const {d,board,api,act,saving,isHost,isStaff,myTeamId}=ctx;
  const hidden=!d.settings.leaderboard_visible;
  const studentHidden=hidden&&!isStaff;
  const rows=studentHidden?(myTeamId?board.filter(t=>t.id===myTeamId):[]):board;
  const myRow=rows[0]||null;
  const anyTie=!studentHidden&&rows.some(t=>t.tied);
  const pending=d.submissions.filter(s=>s.status!=='Scored'&&s.status!=='Rejected').length;
  function exportBoard(){
    downloadFile('prompt-wars-leaderboard.csv',toCsv([
      ['Rank','Team','Total points',...ROUNDS.map(r=>`Round ${r.id} (${r.max})`),'Rounds scored','Tied'],
      ...rows.map(t=>[studentHidden?'Hidden':t.rank,t.name,t.score,...ROUNDS.map(r=>t.rounds[r.id]),t.scored,studentHidden?'':(t.tied?'yes':'')])
    ]));
  }
  const toggleVisibility=()=>act(
    ()=>api.updateSettings({leaderboard_visible:hidden}),
    hidden?'Leaderboard scores are now visible to everyone.':'Leaderboard hidden from students — teams can still view their own scores.'
  );
  return <><PageHead title="Leaderboard" desc="Cumulative standings from fully scored, non-rejected submissions (database-computed)."
      actions={<>
        {isHost&&<button className={`button ${hidden?'primary':''}`} disabled={saving} onClick={toggleVisibility}>
          {hidden?<><Eye size={16} weight="duotone"/> Show leaderboard scores</>:<><EyeSlash size={16} weight="duotone"/> Hide leaderboard scores</>}
        </button>}
        <button className="button" onClick={exportBoard}><DownloadSimple size={16} weight="duotone"/> Export CSV</button>
      </>}/>
    {hidden&&isStaff&&<div className="alert info">Leaderboard scores are hidden from students right now — teams only see their own scores, while staff see full standings.</div>}
    {studentHidden&&<div className="alert info">{myTeamId?'Leaderboard scores have been hidden by the host. Only your team’s scores are shown below.':'Leaderboard scores have been hidden by the host until the results announcement.'}</div>}
    <div className="stats">
      {studentHidden
        ?<Stat label="Your team score" value={myRow?.score??0} foot={myRow?`${myRow.name} · ${myRow.scored}/${ROUNDS.length} rounds scored`:'Standings hidden'} icon={Trophy}/>
        :<Stat label="Current leader" value={board[0]?.score??0} foot={board[0]?.score?`${board[0].name}${board[0].tied?' (tied)':''}`:'No scores yet'} icon={Trophy}/>}
      <Stat label="Teams" value={d.teams.length} foot="Registered teams" icon={Users}/>
      <Stat label="Maximum points" value={MAX_TOTAL} foot="25 + 30 + 35 + 40" icon={Medal}/>
      {isStaff&&<Stat label="Pending reviews" value={pending} foot="Submitted or under review" icon={Pulse}/>}
    </div>
    <section className="panel"><div className="panel-title"><div><h2>{studentHidden?'Your team’s standing':'Overall ranking'}</h2><p className="muted">Tie-break (applied automatically): {TIE_BREAK_TEXT}</p></div>{anyTie&&<span className="status rejected">Tie present</span>}</div>
      <div className="table-wrap"><table><thead><tr><th>Rank</th><th>Team</th><th>Points</th><th>Progress</th><th>Rounds scored</th></tr></thead><tbody>{rows.map(t=><tr key={t.id}><td>{studentHidden?'—':<>{String(t.rank)}{t.tied&&<small> tied</small>}</>}</td><td><span className="team-name-ellipsis" title={t.name}>{t.name}</span>{!studentHidden&&t.aheadOn&&<small>Ahead on tie-break (Round {t.aheadOn})</small>}</td><td><b>{t.score} / {MAX_TOTAL}</b></td><td><div className="progress"><span style={{width:`${Math.min(100,t.score/MAX_TOTAL*100)}%`}}/></div></td><td>{t.scored}/{ROUNDS.length}</td></tr>)}{!rows.length&&<tr><td colSpan="5"><Empty text={studentHidden?'No scores to show yet — other teams’ scores are hidden.':'No teams yet.'}/></td></tr>}</tbody></table></div></section>
    <section className="panel"><div className="panel-title"><div><h2>Round-by-round points</h2><p className="muted">A round counts only when every criterion is scored.</p></div></div><div className="table-wrap"><table><thead><tr><th>Team</th>{ROUNDS.map(r=><th key={r.id}>R{r.id} / {r.max}</th>)}<th>Total</th></tr></thead><tbody>{rows.map(t=><tr key={t.id}><td><span className="team-name-ellipsis" title={t.name}>{t.name}</span></td>{ROUNDS.map(r=><td key={r.id}>{t.rounds[r.id]}</td>)}<td><b>{t.score}</b></td></tr>)}{!rows.length&&<tr><td colSpan={ROUNDS.length+2}><Empty text={studentHidden?'Other teams’ scores are hidden.':'No teams yet.'}/></td></tr>}</tbody></table></div></section></>;
}
