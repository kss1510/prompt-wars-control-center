import React, { useEffect, useMemo, useRef, useState } from 'react';
import { checkArtifact, previewDocument, MAX_ARTIFACT_CHARS } from '../lib/artifactCheck';
import { CheckCircle, Info, Play, UploadSimple, Warning, WarningCircle } from '@phosphor-icons/react';

const ICON = { error: WarningCircle, warning: Warning, info: Info };

/**
 * Round 3 helper: paste or load a single-file HTML app, get plain-language checks, and run it in a
 * locked-down preview. The iframe gets scripts but NOT same-origin access, so the app cannot read
 * the portal's sign-in session or call the database as the viewer.
 */
export function ArtifactWorkbench({value,onChange,readOnly,label='HTML file'}){
  const [checked,setChecked]=useState(readOnly?value:null);
  const [preview,setPreview]=useState(false);
  const [frameKey,setFrameKey]=useState(0);
  const [fileError,setFileError]=useState('');
  const readerRef=useRef(null);
  const effectiveChecked=readOnly?value:checked;
  const result=useMemo(()=>effectiveChecked===null||effectiveChecked===undefined?null:checkArtifact(effectiveChecked),[effectiveChecked]);
  const previewSource=readOnly?value:checked;
  const previewSrcDoc=useMemo(()=>(preview&&previewSource?previewDocument(previewSource):''),[preview,previewSource]);
  useEffect(()=>()=>{try{readerRef.current?.abort();}catch{}},[]);
  useEffect(()=>{
    if(readOnly) return;
    if(!value){ setChecked(null); setPreview(false); }
    else if(checked!==null && checked!==value){ setChecked(null); setPreview(false); }
  },[value,readOnly]);
  function load(e){
    const file=e.target.files?.[0]; e.target.value='';
    if(!file) return;
    setFileError('');
    if(file.size>MAX_ARTIFACT_CHARS*2){ setFileError('That file is too large for the portal. Keep it under 300,000 characters.'); return; }
    try{readerRef.current?.abort();}catch{}
    const reader=new FileReader();
    readerRef.current=reader;
    reader.onload=()=>{
      const text=String(reader.result||'');
      if(text.length>MAX_ARTIFACT_CHARS){ setFileError(`That file is ${text.length.toLocaleString()} characters; the limit is ${MAX_ARTIFACT_CHARS.toLocaleString()}.`); }
      onChange?.(text);
      setChecked(text);
    };
    reader.readAsText(file);
  }
  function run(){setChecked(value||'');setPreview(true);setFrameKey(k=>k+1);}
  function handleKeyDown(e){
    if(e.key!=='Tab') return;
    e.preventDefault();
    const el=e.currentTarget;
    const start=el.selectionStart??0;
    const end=el.selectionEnd??start;
    const next=el.value.slice(0,start)+'  '+el.value.slice(end);
    onChange?.(next);
    window.requestAnimationFrame(()=>{ try{ el.setSelectionRange(start+2,start+2); }catch{} });
  }
  return <div className="workbench">
    {!readOnly&&<div className="workbench-bar">
      <label className="button small file-button"><UploadSimple size={14} weight="duotone"/> Load .html file<input type="file" accept=".html,.htm,text/html" onChange={load} aria-label="Load HTML file"/></label>
      <button type="button" className="button small primary" onClick={run} disabled={!value?.trim()}><Play size={14} weight="duotone"/> Check &amp; preview</button>
      <small className="muted">{(value||'').length.toLocaleString()} / {MAX_ARTIFACT_CHARS.toLocaleString()} characters</small>
    </div>}
    {fileError&&<div className="alert error" role="alert">{fileError}</div>}
    {!readOnly&&<label className="field">{label?<span>{label}</span>:null}<textarea aria-label={label||'HTML file contents'} className="code" spellCheck="false" value={value||''} onChange={e=>onChange?.(e.target.value)} onKeyDown={handleKeyDown} placeholder={'<!DOCTYPE html>\n<html>\n  …paste your single-file app here…\n</html>'}/></label>}
    {result&&<div className={`checker ${result.ok?'ok':'bad'}`} role="status" aria-label="Checker result">
      <div className="checker-head">{result.ok?<CheckCircle size={16} weight="duotone"/>:<WarningCircle size={16} weight="duotone"/>}<b>Checker:</b> {result.summary}</div>
      {result.issues.length>0&&<ul>{result.issues.map((i,n)=>{const Icon=ICON[i.level]||Info;return <li key={n} className={i.level}><Icon size={14} weight="duotone"/><span>{i.line?<b>Line {i.line}: </b>:null}{i.message}</span></li>;})}</ul>}
    </div>}
    {readOnly&&!preview&&<button type="button" className="button small" onClick={()=>{setPreview(true);setFrameKey(k=>k+1);}}><Play size={14} weight="duotone"/> Run app preview</button>}
    {previewSrcDoc&&<div className="preview-wrap">
      <div className="preview-bar"><span>Live preview (sandboxed{readOnly?'':' — saved data resets on reload'})</span><button type="button" className="text-button" onClick={()=>setFrameKey(k=>k+1)}>Reload</button></div>
      <iframe key={frameKey} title="App preview" className="preview-frame" sandbox="allow-scripts allow-forms allow-modals" referrerPolicy="no-referrer" srcDoc={previewSrcDoc}/>
    </div>}
  </div>;
}
