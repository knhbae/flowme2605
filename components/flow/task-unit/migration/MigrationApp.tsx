'use client';
import { useEffect,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import type { MigrationArchive,MigrationInfo,MigrationRequest,MigrationSource } from '../../../../lib/flow/task-unit/migration/session';
import { Preview } from './Preview';
import { previewInWorker,sourceDocuments,type PreviewResult } from './work';
import { Documents,Reviews,ReturnScreen } from './Archive';
import { browserDeviceLines } from './device';
import { useReturnWindow } from './return-window';
import './migration.css';
import { errorMessage,migrationClient,MigrationRefusal,returnDate,root,type MigrationClient,type MigrationSend } from './client';
type Commit=Extract<MigrationRequest,{kind:'commit'}>;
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
export function MigrationGate(props:Config){
  const client=useClient(props);
  return <main className="tuMigration">{client?<MigrationWorkspace client={client} owner={props.owner}/>:<p role="status">옮길 글을 열고 있습니다.</p>}</main>;
}
type Page={kind:'loading'}|{kind:'preview';source:MigrationSource;initial:PreviewResult}|{kind:'moved';info:MigrationInfo;archive:MigrationArchive}|{kind:'failed'};
export function MigrationWorkspace({client,owner}:{client:MigrationClient;owner:string}){
  const [page,setPage]=useState<Page>({kind:'loading'}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [params]=useState(()=>new URLSearchParams(typeof location==='undefined'?'':location.search));
  const [view,setView]=useState(()=>params.get('view')??'reviews');
  const [attempt,setAttempt]=useState(0),[uncertain,setUncertain]=useState<Commit|null>(null);
  const canReturn=useReturnWindow(page.kind==='moved'?page.info:null);
  const live=useRef(false),locked=useRef(false);
  useEffect(()=>{
    live.current=true;return ()=>{live.current=false;};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();let active=true;setPage({kind:'loading'});setError('');setUncertain(null);
    void (async()=>{
      const info=await client.info();
      if(info.state==='moved'&&info.id || info.id&&['archive','reviews'].includes(params.get('view')??'')){
        const archive=await client.archive();if(info.id!==archive.id)throw Error('migration-changed');
        if(active)setPage({kind:'moved',info,archive});
      }else{
        const source=await client.source();if(!active)return;
        const initial=await previewInWorker(owner,source,{},[],controller.signal);if(active)setPage({kind:'preview',source,initial});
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
  function finish(){if(live.current)window.location.assign('/alpha/tu');}
  async function sendCommit(request:Commit,check:boolean){
    await run(async()=>{
      if(check){
        const info=await client.info();if(info.state==='moved'){finish();return;}
        const source=await client.source();
        if(source.sourceToken!==request.sourceToken||source.revision!==request.expectedRevision){setUncertain(null);setAttempt(n=>n+1);throw Error('source-changed');}
        const scan=await browserDeviceLines(owner,sourceDocuments(source));if(!live.current)return;
        if(!scan.ok||JSON.stringify(scan.lines)!==JSON.stringify(request.deviceLines)){
          setUncertain(null);setAttempt(n=>n+1);throw Error('device-changed');
        }
      }
      try{
        await client.write(request);
        const result=await client.info();
        if(result.state!=='moved'||result.id!==request.id)throw Error('unconfirmed');
        finish();
      }catch(e){
        if(live.current){
          if(e instanceof MigrationRefusal&&e.message!=='unavailable'){setUncertain(null);setError(errorMessage(e));}
          else{setUncertain(request);setError('응답을 받지 못했습니다. 옮겨졌는지 다시 확인해 주세요.');}
        }
      }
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
  return <>{error&&<p role="alert">{error}</p>}{busy&&<p role="status"><progress aria-label="처리 중"/> 처리하고 있습니다.</p>}
    {page.kind==='loading'&&<p role="status">옮길 글을 읽고 있습니다.</p>}
    {uncertain?<><button type="button" disabled={busy} onClick={()=>void sendCommit(uncertain,true)}>옮긴 상태 확인하고 다시 시도</button><a href="/alpha/tu">오늘 화면 확인</a></>:
      page.kind==='preview'?<Preview key={page.source.sourceToken} source={page.source} initial={page.initial} {...{owner,busy}} refresh={()=>setAttempt(n=>n+1)} commit={request=>sendCommit(request,false)}/>:null}
    {error&&page.kind==='preview'&&!uncertain&&<button type="button" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>최신 원문으로 다시 미리 보기</button>}
    {page.kind==='failed'&&<button type="button" onClick={()=>setAttempt(n=>n+1)}>다시 읽기</button>}
    {page.kind==='moved'&&<><nav aria-label="옮긴 글"><a href="/alpha/tu">오늘</a><button type="button" aria-current={view==='reviews'?'page':undefined} onClick={()=>setView('reviews')}>확인할 것</button>
      <button type="button" aria-current={view==='archive'?'page':undefined} onClick={()=>setView('archive')}>예전 글</button>
      {canReturn&&<button type="button" aria-current={view==='return'?'page':undefined} onClick={()=>setView('return')}>옛 화면으로 돌아가기 · {returnDate(page.info)}까지</button>}</nav>
      {view==='archive'?<Documents archive={page.archive} params={params}/>:view==='return'?<ReturnScreen {...{client,owner}} info={page.info} returned={()=>{if(live.current)window.location.assign('/alpha');}}/>:
        <Reviews archive={page.archive} owner={owner} busy={busy||page.info.state!=='moved'} save={(row,decision)=>void mutate({kind:'review',id:page.archive.id,reviewId:row.id,decision})}
          device={lines=>void mutate({kind:'device',id:page.archive.id,lines})}/>}</>}
    {page.kind==='failed'&&<a href="/alpha">FlowMe로 돌아가기</a>}</>;
}
export function MigrationEntry({settings,...props}:Config&{settings:boolean}){
  const client=useClient(props);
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
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  useEffect(()=>{setSlot(settings?document.getElementById('tu-migration-settings'):null);},[settings]);
  if(settings&&state&&slot)return createPortal(<div className="tuMigrationLinks"><a href={root+'?view=reviews'}>확인할 것</a><a href={root+'?view=archive'}>예전 글 보기</a>
    {canReturn&&<a href={root+'?view=return'}>옛 화면으로 돌아가기 · {returnDate(state.info)}까지</a>}</div>,slot);
  if(!state||closed&&!state.device&&!state.unread)return null;
  const {counts,movedCount}=state.info;
  return <div className="tuMigrationBanner" aria-label="옮긴 글"><span>옮겨진 것 {movedCount??(counts?counts.tasks+counts.folders+counts.dayMemos:0)}개</span> · <a href={root+'?view=reviews'}>확인할 것 {state.remaining}개</a> · <a href={root+'?view=archive'}>예전 글 보기</a>
    {(state.device>0||state.unread)&&<a href={root+'?view=reviews'}>{state.unread?'기기에 남은 글 확인':'이 기기에 남은 글 '+state.device+'줄'}</a>}
    <button type="button" onClick={()=>{try{localStorage.setItem('flowme:tu:migration-banner:'+props.owner+':'+state.info.id,'1');}catch{}setClosed(true);}}>닫기</button></div>;
}
