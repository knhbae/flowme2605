'use client';
import { useEffect,useMemo,useRef,useState } from 'react';
import type {RequestBackup} from '../export/backup';
import type { DeviceLine,MigrationArchive,MigrationChanges,MigrationInfo,ReviewDecision,SavedReview } from '../../../../lib/flow/task-unit/migration/session';
import { isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import { browserDeviceLines,checkReturnWrites } from './device';
import { useReturnWindow } from './return-window';
import { destinations,downloadText,errorMessage,originalText,reasons,returnDate,root,type MigrationClient } from './client';
import { LegacySeriesOriginal } from './LegacySeriesOriginal';
import { isPreservedSetting } from '../../../../lib/flow/task-unit/migration/types';
import { PreservedOriginal,preservedTitle } from './PreservedOriginal';

function PersonalAuthoringDownload({owner,archiveId,backup}:{owner:string;archiveId:string;backup:RequestBackup}){
  const pending=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  useEffect(()=>()=>{pending.current?.abort();},[owner,archiveId,backup]);
  async function download(){
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;setBusy(true);setMessage('');
    try{
      const {personalAuthoringOriginal}=await import('./personal-authoring-backup');
      const original=await personalAuthoringOriginal(backup,controller.signal,owner,archiveId);
      if(controller.signal.aborted)return;
      if(original===null)setMessage('옮긴 날에 보관된 개인 Flow와 실행·반복 기록이 없습니다.');
      else downloadText('FlowMe-개인-Flow-실행-반복-원본.json',original,'application/json');
    }catch{
      if(!controller.signal.aborted)setMessage('원본을 받지 못했습니다. 계정과 연결 상태를 확인한 뒤 다시 눌러 주세요.');
    }finally{
      if(pending.current===controller){pending.current=null;if(!controller.signal.aborted)setBusy(false);}
    }
  }
  return <><button type="button" disabled={busy} onClick={()=>void download()}>개인 Flow와 실행·반복 원본 내려받기</button>
    {(busy||message)&&<p role="status">{busy?'원본을 불러오고 있습니다.':message}</p>}</>;
}
export function Documents({archive,params,owner,backup}:{archive:MigrationArchive;params:URLSearchParams;owner:string;backup:RequestBackup}){
  const [selected,select]=useState(()=>params.get('doc')??archive.documents[0]?.id);
  const current=archive.documents.find(d=>d.id===selected);
  const series=archive.reviews.filter(row=>row.reason==='legacy-series-preserved').sort((a,b)=>a.line_index-b.line_index);
  const settings=archive.reviews.filter(row=>isPreservedSetting(row.reason));
  const ledger=useMemo(()=>new Map(archive.ledger.filter(r=>r.doc_id===current?.id).map(r=>[r.line_index,r])),[archive,current]);
  const line=params.get('line');
  useEffect(()=>{if(line!==null&&current?.id===params.get('doc'))document.getElementById('tu-archive-line-'+line)?.scrollIntoView({block:'center'});},[line,current,params]);
  return <><h1>예전 글</h1><p>옮긴 날의 원문입니다.</p>
    <button type="button" onClick={()=>downloadText('FlowMe-예전-글.txt',originalText(archive.documents,series.map(r=>r.raw),settings.map(r=>({title:preservedTitle(r),raw:r.raw}))))}>예전 글 전체 내려받기</button>
    <PersonalAuthoringDownload key={JSON.stringify([owner,archive.id])} owner={owner} archiveId={archive.id} backup={backup}/>
    {series.length>0&&<section><h2>예전 반복 일정 {series.length}개</h2>
      {series.map(row=><LegacySeriesOriginal key={row.id} row={row} documents={archive.documents}/>)}</section>}
    {settings.length>0&&<section><h2>예전 실행 기록과 설정</h2>{settings.map(row=><PreservedOriginal key={row.id} row={row} documents={archive.documents}/>)}</section>}
    <nav aria-label="예전 문서">{archive.documents.map(d=><button type="button" key={d.id} aria-current={d.id===selected?'page':undefined} onClick={()=>select(d.id)}>{d.title||'제목 없는 문서'}</button>)}</nav>
    {current?<><h2>{current.title}</h2><button type="button" onClick={()=>downloadText((current.title||'예전 글')+'.txt',current.lines.map(l=>l.text).join('\n'))}>이 문서 내려받기</button>
      <ol className="tuOriginal">{current.lines.map((l,i)=>{const r=ledger.get(i),task=r?.dest_id&&['task','subtask','task-memo','field'].includes(r.dest);
        return <li key={l.id} id={'tu-archive-line-'+i} data-highlight={String(i)===line&&current.id===params.get('doc')||undefined}>{task?<a href={'/alpha?'+new URLSearchParams({task:r.dest_id!})} title="새 화면의 할 일 보기">{l.text||' '}</a>:<span title={r?destinations[r.dest]:undefined}>{l.text||' '}</span>}</li>;
      })}</ol></>:<p>읽을 문서를 골라 주세요.</p>}</>;
}
function Entry({row,archive,busy,save}:{row:SavedReview;archive:MigrationArchive;busy:boolean;save:(r:SavedReview,d:ReviewDecision)=>void}){
  const [kind,setKind]=useState<ReviewDecision['kind']|''>(''),[day,setDay]=useState(''),[folder,setFolder]=useState('');
  const doc=archive.documents.find(d=>d.id===row.doc_id);
  const decision:ReviewDecision|null=kind==='day'?(isTuDate(day)?{kind,day}:null):kind==='folder'?(folder?{kind,folderId:folder}:null):kind?{kind}:null;
  if(row.reason==='legacy-series-preserved'||isPreservedSetting(row.reason))return <li>{row.reason==='legacy-series-preserved'?
    <><LegacySeriesOriginal row={row} documents={archive.documents}/><p>{reasons[row.reason]}</p></>:
    <PreservedOriginal row={row} documents={archive.documents}/>}
    {row.state==='open'&&<button type="button" disabled={busy} onClick={()=>save(row,{kind:'keep'})}>예전 글에 그대로 두기</button>}</li>;
  if(row.reason==='duplicate-folder')return <li>
    <p>{doc?.title||'제목 없는 문서'} · {row.line_index+1}째 줄</p><pre>{row.raw}</pre><p>{reasons[row.reason]}</p>
    <label>할 일을 둘 폴더 <select value={folder} onChange={e=>setFolder(e.target.value)}><option value="">폴더 고르기</option>
      {archive.folders.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>
    <button type="button" disabled={!folder||busy} onClick={()=>save(row,{kind:'folder',folderId:folder})}>선택한 폴더로 옮기기</button>
    {row.state==='open'&&<button type="button" disabled={busy} onClick={()=>save(row,{kind:'keep'})}>현재 폴더에 두기</button>}
  </li>;
  return <li><p>{doc?.title??'기기에 남은 글'} · {row.line_index+1}째 줄</p><pre>{row.raw}</pre><p>{reasons[row.reason]}</p>
    <label>이 줄을 둘 곳 <select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="">고르기</option>
      <option value="day">이 날로</option><option value="folder">이 폴더로</option>{row.source==='migration'&&<option value="memo">메모로 두기</option>}{row.state!=='kept'&&<option value="keep">그대로 두기</option>}</select></label>
    {kind==='day'&&<input aria-label="둘 날짜" type="date" value={day} onChange={e=>setDay(e.target.value)}/>}
    {kind==='folder'&&<select aria-label="둘 폴더" value={folder} onChange={e=>setFolder(e.target.value)}><option value="">폴더 고르기</option>{archive.folders.map(f=><option value={f.id} key={f.id}>{f.title}</option>)}</select>}
    <button type="button" disabled={busy||!decision} onClick={()=>decision&&save(row,decision)}>선택 저장</button></li>;
}
export function Reviews({archive,owner,busy,save,device}:{archive:MigrationArchive;owner:string;busy:boolean;save:(r:SavedReview,d:ReviewDecision)=>void;device:(lines:DeviceLine[])=>void}){
  const [scan,setScan]=useState<Awaited<ReturnType<typeof browserDeviceLines>>|null>(null);
  useEffect(()=>{
    const controller=new AbortController();setScan(null);
    void browserDeviceLines(owner,archive.documents,controller.signal).then(next=>{if(!controller.signal.aborted)setScan(next);});
    return ()=>controller.abort();
  },[archive,owner]);
  const key=(r:DeviceLine)=>JSON.stringify([r.doc_id,r.line_index,r.raw]);
  const known=new Set(archive.reviews.filter(r=>r.source==='device').map(key));
  const left=(scan?.lines??[]).filter(l=>!known.has(key(l)));
  const kept=archive.reviews.filter(r=>r.state==='kept'),open=archive.reviews.filter(r=>r.state==='open');
  return <><h1>확인할 것 {open.length}개</h1>{!scan&&<p role="status">기기에 남은 글을 확인하고 있습니다.</p>}{scan&&!scan.ok&&<p role="alert">기기에 남은 글을 모두 읽지 못했습니다. 기기의 저장 설정을 확인해 주세요.</p>}
    {left.length>0&&<section><h2>이 기기에 남은 글 {left.length}줄</h2><ul>{left.map(l=><li key={key(l)}><pre>{l.raw}</pre></li>)}</ul>
      <button type="button" disabled={busy||!scan?.ok} onClick={()=>device(left)}>확인할 것에 넣기</button></section>}
    <ul>{open.map(row=><Entry key={row.id} {...{row,archive,busy,save}}/>)}</ul>
    <details><summary>그대로 둔 것 {kept.length}개</summary><ul>{kept.map(row=><Entry key={row.id} {...{row,archive,busy,save}}/>)}</ul></details></>;
}
export function ReturnScreen({info,client,owner,returned}:{info:MigrationInfo;client:MigrationClient;owner:string;returned:()=>void}){
  const canReturn=useReturnWindow(info);
  const [changes,setChanges]=useState<MigrationChanges|null>(null),[downloaded,setDownloaded]=useState(false),[confirmed,setConfirmed]=useState(false);
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true;setChanges(null);setDownloaded(false);setConfirmed(false);
    if(canReturn)void client.changes().then(next=>{if(active&&next.id===info.id)setChanges(next);}).catch(e=>{if(active)setMessage(errorMessage(e));});
    return ()=>{active=false;};},[client,info,attempt,canReturn]);
  async function restore(){
    if(busy||!confirmed||!downloaded||!changes||!canReturn||!info.id)return;
    setBusy(true);setMessage('');
    try{
      const state=await client.info();
      if(state.state==='returned'&&state.id===info.id){returned();return;}
      if(state.legacyClosed)throw Error('return-closed');
      if(!state.canReturn||state.id!==info.id)throw Error('return-expired');
      await checkReturnWrites(owner);
      const latest=await client.changes();
      if(latest.id!==info.id||latest.cursor!==changes.cursor||latest.digest!==changes.digest){setChanges(latest);setDownloaded(false);setConfirmed(false);setMessage('그동안 글이 바뀌었습니다. 최신 파일을 다시 받아 주세요.');return;}
      await client.write({kind:'return',id:info.id,expectedCursor:latest.cursor,exportDigest:latest.digest});
      const result=await client.info();if(result.state!=='returned')throw Error('unconfirmed');returned();
    }catch(e){setMessage(errorMessage(e));}finally{setBusy(false);}
  }
  return <><h1>옛 화면으로 돌아가기</h1>{!canReturn?<p>{info.legacyClosed?errorMessage(Error('return-closed')):'돌아갈 수 있는 기한이 지났습니다. 예전 글은 계속 볼 수 있습니다.'}</p>:<>
    <p>{returnDate(info)}까지 돌아갈 수 있습니다. 옮긴 뒤 새로 쓴 글과 바꾼 내용을 먼저 파일로 받으세요. 옛 화면에서는 옮기기 전의 글이 열립니다.</p>
    {changes&&<><h2>옮긴 뒤 바뀐 글</h2><pre>{changes.text.split('\n전체 기록\n')[0]||'바뀐 글이 없습니다.'}</pre>
      <button type="button" disabled={busy} onClick={()=>{try{downloadText('FlowMe-옮긴-뒤-바뀐-글.txt',changes.text);setDownloaded(true);}catch(e){setMessage(errorMessage(e));}}}>새로 쓴 글 내려받기</button>
      <label><input type="checkbox" checked={confirmed} disabled={!downloaded||busy} onChange={e=>setConfirmed(e.target.checked)}/>파일을 받았습니다</label>
      <button type="button" disabled={!confirmed||busy} onClick={()=>void restore()}>옛 화면으로 돌아가기</button></>}</>}
    {message&&<p role="alert">{message}</p>}{canReturn&&<button type="button" disabled={busy} onClick={()=>{setMessage('');setAttempt(n=>n+1);}}>바뀐 글 다시 읽기</button>}
    <a href={root+'?view=archive'}>예전 글 보기</a></>;
}
