'use client';
import { useEffect,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import type { MigrationArchive,MigrationInfo,MigrationRequest,MigrationSource,ReviewDecision } from '../../../../lib/flow/task-unit/migration/session';
import { MigrationSteps,Preview } from './Preview';
import { previewInWorker,sourceDocuments,type PreviewResult } from './work';
import { usePreview } from '../today/preview-context';
import { Documents,Reviews,ReturnScreen } from './Archive';
import { inBatches } from '../../../../lib/flow/task-unit/compute/today-v4';
import { browserDeviceLines } from './device';
import { useReturnWindow } from './return-window';
import './migration.css';
import { errorMessage,migrationClient,returnDate,root,type MigrationClient,type MigrationSend } from './client';
import {attemptMigrationCommit,type CommitAttempt,type CommitOutcome} from './commit';
import type {RequestBackup} from '../export/backup';
import {OLD_SCREEN_CLOSED_NOTICE,takeOldScreenNotice,useOldScreenClosed} from '../old-screen';
type Config={owner:string;transport:(signal:AbortSignal)=>MigrationSend};
function useClient({owner,transport}:Config){
  const [client,setClient]=useState<MigrationClient|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setClient(migrationClient(transport(controller.signal)));
    return ()=>controller.abort();
  },[owner,transport]);
  return client;
}
export function MigrationGate(props:Config&{backup:RequestBackup;preview?:boolean}){
  const client=useClient(props);
  return <main className="tuMigration" data-tu-preview={props.preview?'today-v4':undefined}>{client?<MigrationWorkspace client={client} owner={props.owner} backup={props.backup} preview={props.preview}/>:<p role="status">옮길 글을 열고 있습니다.</p>}</main>;
}
type Page={kind:'loading'}|{kind:'preview';epoch:number;source:MigrationSource;initial:PreviewResult}|{kind:'moved';info:MigrationInfo;archive:MigrationArchive}|{kind:'failed'};
type Submission=CommitAttempt&{status:CommitOutcome|'sending'|'checking'};
export function CommitStatus({submission,retry,refresh}:{submission:Submission;retry:()=>void;refresh:()=>void}){
  const {status,total}=submission,oldClosed=useOldScreenClosed();
  return <><MigrationSteps phase="commit"/>
    {(status==='sending'||status==='confirmed')&&<div role="status"><h1>{status==='confirmed'?'옮겼습니다':'옮기는 중이에요'}</h1>
      {total>0&&<progress aria-label="옮겨진 할 일" max={total} value={status==='confirmed'?total:0}/>}
      <p>할 일 {total}개 중 {status==='confirmed'?total:0}개 확인</p></div>}
    {status==='checking'&&<p role="status">옮긴 상태를 확인하고 있습니다.</p>}
    {status==='refused'&&<><p role="alert">옮기지 못했습니다. 아무것도 바뀌지 않았습니다.</p>
      <button type="button" onClick={retry}>다시 하기</button>{!oldClosed&&<a href="/alpha/old">옛 화면으로</a>}</>}
    {status==='uncertain'&&<><p role="alert">옮겨졌는지 확인하지 못했습니다. 연결한 뒤 다시 확인해 주세요.</p>
      <button type="button" onClick={retry}>옮긴 상태 확인하고 다시 시도</button><a href="/alpha">오늘 화면 확인</a></>}
    {status==='changed'&&<><p role="alert">옮길 글이나 계정 상태가 달라졌습니다. 최신 내용을 확인해 주세요.</p>
      <button type="button" onClick={refresh}>최신 원문으로 다시 미리 보기</button><a href="/alpha">오늘 화면 확인</a></>}
  </>;
}
export function MigrationWorkspace({client,owner,backup,preview=false}:{client:MigrationClient;owner:string;backup:RequestBackup;preview?:boolean}){
  const [page,setPage]=useState<Page>({kind:'loading'}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [params]=useState(()=>new URLSearchParams(typeof location==='undefined'?'':location.search));
  const [view,setView]=useState(()=>params.get('view')??'reviews');
  const [attempt,setAttempt]=useState(0),[submission,setSubmission]=useState<Submission|null>(null);
  const canReturn=useReturnWindow(page.kind==='moved'?page.info:null);
  const live=useRef(false),locked=useRef(false);
  useEffect(()=>{
    live.current=true;return ()=>{live.current=false;};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();let active=true;setPage({kind:'loading'});setError('');setSubmission(null);
    void (async()=>{
      const info=await client.info();
      if(!active)return;
      if(info.state==='moved'&&!info.id){window.location.assign('/alpha');return;}
      if(info.state==='moved' || info.id&&['archive','reviews'].includes(params.get('view')??'')){
        const archive=await client.archive();if(info.id!==archive.id)throw Error('migration-changed');
        if(active)setPage({kind:'moved',info,archive});
      }else{
        const source=await client.source();if(!active)return;
        const initial=await previewInWorker(owner,source,{},[],controller.signal);if(active)setPage({kind:'preview',epoch:info.epoch,source,initial});
      }
    })().catch(e=>{if(active){setPage({kind:'failed'});setError(errorMessage(e));}});
    return ()=>{active=false;controller.abort();};
  },[client,attempt,params,owner]);
  async function run(work:()=>Promise<void>){
    if(locked.current)return;
    locked.current=true;setBusy(true);setError('');
    try{await work();}catch(e){if(live.current)setError(errorMessage(e));}
    finally{locked.current=false;if(live.current)setBusy(false);}
  }
  useEffect(()=>{
    if(submission?.status==='confirmed')window.location.assign('/alpha');
  },[submission]);
  async function sendCommit(pending:CommitAttempt,previous:'initial'|'refused'|'uncertain'){
    await run(async()=>{
      setSubmission({...pending,status:previous==='initial'?'sending':'checking'});
      const status=await attemptMigrationCommit(client,pending,previous,async source=>{
        const scan=await browserDeviceLines(owner,sourceDocuments(source));
        return live.current&&scan.ok&&JSON.stringify(scan.lines)===JSON.stringify(pending.request.deviceLines);
      });
      if(live.current)setSubmission({...pending,status});
    });
  }
  async function mutate(request:Extract<MigrationRequest,{kind:'device'|'review'}>){
    await run(async()=>{
      await client.write(request);
      const archive=await client.archive();
      if(archive.id!==request.id)throw Error('session-changed');
      if(live.current)setPage(prev=>prev.kind==='moved'?{...prev,archive}:prev);
    });
  }
  // today-v4 preview: apply each card's recommendation through the same review save, one item at a time.
  async function bulk(id:string,items:{row:{id:string};decision:ReviewDecision}[],progress?:(done:number,total:number)=>void){
    await run(async()=>{
      // Through the existing save path, one review at a time, in batches of 20 with progress after each batch.
      try{let done=0;for(const batch of inBatches(items,20)){for(const {row,decision} of batch)await client.write({kind:'review',id,reviewId:row.id,decision});
        done+=batch.length;progress?.(done,items.length);}}
      finally{
        const archive=await client.archive();
        if(archive.id===id&&live.current)setPage(prev=>prev.kind==='moved'?{...prev,archive}:prev);
      }
    });
  }
  return <>{error&&<p role="alert">{error}</p>}{busy&&!submission&&<p role="status"><progress aria-label="처리 중"/> 처리하고 있습니다.</p>}
    {page.kind==='loading'&&<p role="status">옮길 글을 읽고 있습니다.</p>}
    {submission?<CommitStatus submission={submission} retry={()=>void sendCommit(submission,submission.status==='refused'?'refused':'uncertain')} refresh={()=>setAttempt(n=>n+1)}/>:
      page.kind==='preview'?<Preview key={page.source.sourceToken} source={page.source} initial={page.initial} {...{owner,busy}} refresh={()=>setAttempt(n=>n+1)} commit={(request,total)=>sendCommit({request,total,epoch:page.epoch},'initial')}/>:null}
    {page.kind==='failed'&&<button type="button" onClick={()=>setAttempt(n=>n+1)}>다시 읽기</button>}
    {page.kind==='moved'&&<>{preview?<nav aria-label="옮긴 글" className="tuV4MigNav"><a href="/alpha" className="tuV4Back">‹ 오늘</a>
      {view==='reviews'?<button type="button" className="tuV4Quiet" onClick={()=>setView('archive')}>예전 글 보기</button>:
        <button type="button" className="tuV4Quiet" onClick={()=>setView('reviews')}>확인할 것 보기</button>}</nav>:
      <nav aria-label="옮긴 글"><a href="/alpha">오늘</a><button type="button" aria-current={view==='reviews'?'page':undefined} onClick={()=>setView('reviews')}>확인할 것</button>
      <button type="button" aria-current={view==='archive'?'page':undefined} onClick={()=>setView('archive')}>예전 글</button>
      {canReturn&&<button type="button" aria-current={view==='return'?'page':undefined} onClick={()=>setView('return')}>옛 화면으로 돌아가기 · {returnDate(page.info)}까지</button>}</nav>}
      {view==='archive'?<Documents archive={page.archive} {...{params,owner,backup}}/>:view==='return'?<ReturnScreen {...{client,owner}} info={page.info} returned={()=>{if(live.current)window.location.assign('/alpha/old');}}/>:
        <Reviews archive={page.archive} owner={owner} busy={busy||page.info.state!=='moved'} save={(row,decision)=>void mutate({kind:'review',id:page.archive.id,reviewId:row.id,decision})}
          device={lines=>void mutate({kind:'device',id:page.archive.id,lines})}
          preview={preview} bulk={preview?(items,progress)=>bulk(page.archive.id,items,progress):undefined}/>}
      {preview&&canReturn&&view!=='return'&&<p className="tuV4ReturnLine"><button type="button" onClick={()=>setView('return')}>옛 화면으로 돌아가기 · {returnDate(page.info)}까지</button></p>}</>}
    {page.kind==='failed'&&<a href="/alpha">FlowMe로 돌아가기</a>}</>;
}
export function MigrationEntry({settings,onLink,...props}:Config&{settings:boolean;
  /** today-v4 D (11/23): the band becomes the top bar's "예전 화면의 글 N개 ›" link (gone once everything is checked). */
  onLink?:(link:{href:string;count:number}|null)=>void}){
  const client=useClient(props);
  const preview=usePreview();
  const [state,setState]=useState<{info:MigrationInfo;remaining:number;device:number;unread:boolean}|null>(null),[closed,setClosed]=useState(false);
  useEffect(()=>{
    if(!client)return;const controller=new AbortController();let active=true;
    void (async()=>{
      const info=await client.info();if(info.state!=='moved'||!info.id)return;
      let scan=await browserDeviceLines(props.owner,[],controller.signal),device=0,remaining=info.openReviews;
      if(scan.lines.length||remaining===undefined){
        const archive=await client.archive();if(archive.id!==info.id)return;
        scan=await browserDeviceLines(props.owner,archive.documents,controller.signal);
        const key=(r:{doc_id:string;line_index:number;raw:string})=>JSON.stringify([r.doc_id,r.line_index,r.raw]);
        const known=new Set(archive.reviews.filter(r=>r.source==='device').map(key));
        device=scan.lines.filter(l=>!known.has(key(l))).length;
        remaining=archive.reviews.filter(r=>r.state==='open').length;
      }
      let hidden=false;try{hidden=localStorage.getItem('flowme:tu:migration-banner:'+props.owner+':'+info.id)==='1';}catch{}
      if(active){setClosed(hidden);setState({info,remaining,device,unread:!scan.ok});}
    })().catch(()=>{/* The writing view stays available offline. Migration pages offer a retry. */});
    return ()=>{active=false;controller.abort();};
  },[client,props.owner]);
  const canReturn=useReturnWindow(state?.info??null);
  const linkCount=state?state.remaining+state.device:0;
  useEffect(()=>{if(!onLink || settings)return;onLink(state && (linkCount>0 || state.unread)?{href:root+'?view=reviews',count:linkCount}:null);},[onLink,settings,state,linkCount]);
  // 11/23: arriving from a closed old-screen address (/alpha?old=closed) shows one line here, once, above the banner.
  const oldClosed=useOldScreenClosed(),[oldNotice,setOldNotice]=useState(false);
  useEffect(()=>{if(!settings&&oldClosed&&takeOldScreenNotice())setOldNotice(true);},[settings,oldClosed]);
  const [slots,setSlots]=useState<{top:HTMLElement|null;bottom:HTMLElement|null}|null>(null);
  useEffect(()=>{setSlots(settings?{top:document.getElementById('tu-migration-settings'),bottom:document.getElementById('tu-migration-return')}:null);},[settings]);
  if(settings)return <>{state&&slots?.top&&createPortal(<div className="tuMigrationLinks"><a href={root+'?view=reviews'}>확인할 것</a>
    <a href={root+'?view=archive'}>예전 글 보기</a></div>,slots.top)}
    {state&&slots?.bottom&&canReturn&&createPortal(<div className="tuMigrationLinks"><a href={root+'?view=return'}>옛 화면으로 돌아가기 · {returnDate(state.info)}까지</a></div>,slots.bottom)}</>;
  const notice=oldNotice?<div className="tuMigrationBanner" role="status" data-old-screen-closed=""><span>{OLD_SCREEN_CLOSED_NOTICE}</span>
    <button type="button" aria-label="닫기" onClick={()=>setOldNotice(false)}>✕</button></div>:null;
  // D4 link mode: the band is the top bar's link; the one-time old-screen notice still shows here.
  if(onLink && !settings)return notice;
  if(!state||closed&&!state.device&&!state.unread)return notice;
  const close=()=>{try{localStorage.setItem('flowme:tu:migration-banner:'+props.owner+':'+state.info.id,'1');}catch{}setClosed(true);};
  // today-v4 (V10): one compact line; the lines left on this device stay in it until checked.
  if(preview)return <>{notice}<div className="tuMigrationBanner" aria-label="옮긴 글" data-v4-migration-banner=""><a href={root+'?view=reviews'}>예전 화면에서 옮겨 왔어요 · 확인할 것 {state.remaining}개
    {(state.device>0||state.unread)?' · '+(state.unread?'기기에 남은 글 확인':'이 기기에 남은 글 '+state.device+'줄'):''} ›</a>
    <button type="button" aria-label="닫기" onClick={close}>✕</button></div></>;
  const {counts,movedCount}=state.info;
  return <>{notice}<div className="tuMigrationBanner" aria-label="옮긴 글"><span>옮겨진 것 {movedCount??(counts?counts.tasks+counts.folders+counts.dayMemos:0)}개</span> · <a href={root+'?view=reviews'}>확인할 것 {state.remaining}개</a> · <a href={root+'?view=archive'}>예전 글 보기</a>
    {(state.device>0||state.unread)&&<a href={root+'?view=reviews'}>{state.unread?'기기에 남은 글 확인':'이 기기에 남은 글 '+state.device+'줄'}</a>}
    <button type="button" onClick={()=>{try{localStorage.setItem('flowme:tu:migration-banner:'+props.owner+':'+state.info.id,'1');}catch{}setClosed(true);}}>닫기</button></div></>;
}
