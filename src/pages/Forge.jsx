import React, { useEffect, useRef, useState } from 'react';
import { PageHead } from '../components/ui';
import { ArtifactWorkbench } from '../components/ArtifactWorkbench';
import { FORGE_DRAFT_KEY, readForgeDraft } from '../lib/forgeDraft';
import { Laptop } from '@phosphor-icons/react';

export { FORGE_DRAFT_KEY, readForgeDraft };

/** Round 3 workspace: check and preview the team's HTML while building it. Drafts stay in this browser. */
export function ForgePage({ctx}){
  const [html,setHtml]=useState(readForgeDraft);
  const latestRef=useRef(html);
  const dirtyRef=useRef(false);
  latestRef.current=html;
  const updateHtml = v => { dirtyRef.current = true; setHtml(v); };
  useEffect(()=>{
    if (!dirtyRef.current) return;
    const id=window.setTimeout(()=>{
      try { localStorage.setItem(FORGE_DRAFT_KEY,html); dirtyRef.current = false; } catch { /* private window */ }
    },250);
    return ()=>window.clearTimeout(id);
  },[html]);
  useEffect(()=>{
    const flush=()=>{ if (!dirtyRef.current) return; try { localStorage.setItem(FORGE_DRAFT_KEY,latestRef.current); dirtyRef.current = false; } catch { /* private window */ } };
    window.addEventListener('pagehide',flush);
    return ()=>{ window.removeEventListener('pagehide',flush); flush(); };
  },[]);
  return <><PageHead eyebrow="Round 3 · Artifact forge" title="HTML checker & preview" desc="Paste or load your single-file app. The checker explains errors in plain language and runs your app in a safe preview."/>
    <div className="alert info"><Laptop size={16} weight="duotone"/><span>This is a <b>checker, not an AI</b>: it reads your code and points out problems, but never writes code for you, so it does not count as an AI platform. Your draft stays in this browser until you submit it with your Round 3 entry.</span></div>
    <section className="panel"><ArtifactWorkbench value={html} onChange={updateHtml} label="Your HTML file"/>
      {!ctx.isStaff&&ctx.myTeamId&&<p className="hint">When you submit Round 3, this draft is offered in the submission form.</p>}</section></>;
}
