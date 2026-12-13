'use client';
import {useConsent} from '../consent/use-consent';
import {lazy as lazyGate,Suspense as PendingGate} from 'react';
const ConsentSession=lazyGate(()=>import('../consent/ConsentSession'));

import {useEffect,useRef,useState} from 'react';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {currentLegacyText,type LegacyTextDocument} from '../../../../lib/flow/task-unit/store/account-erasure';
import {watchFlowUser} from '../flow-public/Access';
import {downloadText,migrationClient} from '../migration/client';
import {createTuEndpointTransport} from '../tu-transport';
import '../migration/migration.css';

type Config=NonNullable<AlphaAuthConfig>;

export function OriginalDocuments({owner,config,current}:{owner:string;config:Config;current:()=>string|null}){
  const [documents,setDocuments]=useState<LegacyTextDocument[]|null>(null);
  const [error,setError]=useState(false),[attempt,retry]=useState(0),[index,select]=useState(0);
  useEffect(()=>{
    const controller=new AbortController(),{signal}=controller;
    const active=()=>!signal.aborted&&current()===owner;
    setError(false);setDocuments(null);
    void (async()=>{
      const auth=getAlphaBrowserClient(config).auth;
      const migration=migrationClient(createTuEndpointTransport('/api/alpha/tasks/migration',auth,owner,signal,active));
      const info=await migration.info();
      // 11/23 (old screen closed): an account not yet moved reads its original here too; the text read checks the same version.
      if(info.state!=='moved'&&info.state!=='legacy')throw Error('changed');
      const read=createTuEndpointTransport('/api/alpha/tasks/account',auth,owner,signal,active);
      const rows=currentLegacyText(await read({kind:'text'}),owner,info);
      if(active())setDocuments(rows);
    })().catch(()=>{if(active())setError(true);});
    return ()=>controller.abort();
  },[config,owner,current,attempt]);
  if(error)return <><p role="alert">예전 글을 읽지 못했습니다.</p><button onClick={()=>retry(n=>n+1)}>다시 읽기</button></>;
  if(!documents)return <p role="status">예전 글을 읽고 있습니다.</p>;
  const doc=documents[index];
  if(!doc)return <p>저장된 예전 글이 없습니다.</p>;
  return <>{documents.length>1&&<label>문서 선택<select value={index} onChange={event=>select(Number(event.target.value))}>
    {documents.map((item,i)=><option key={i} value={i}>{item.title||'제목 없는 글'}</option>)}</select></label>}
    <h2>{doc.title||'제목 없는 글'}</h2><pre aria-label="예전 글 원문">{doc.text}</pre>
    <button onClick={()=>{if(current()===owner)downloadText('예전 글.txt',doc.text);}}>이 문서 내려받기</button></>;
}

/** Manually enrolled accounts have no migration archive. The existing text-export
 * read returns the owner's original, including its raw JSON for older formats. */
export function AccountOriginal({config}:{config:Config|null}){
  const [owner,setOwner]=useState<string|null|undefined>(undefined);
  const live=useRef<string|null>(null),current=useRef(()=>live.current).current;
  const {pending,setAccepted}=useConsent(owner,config?.consentGate);
  useEffect(()=>{
    if(!config)return;
    try{
      const close=watchFlowUser(getAlphaBrowserClient(config).auth,window,id=>{if(id!==live.current)setAccepted(null);live.current=id;setOwner(id);});
      return ()=>{live.current=null;close();};
    }catch{setOwner(null);}
  },[config]);
  if(pending&&config&&owner)return <PendingGate fallback={<p>계정 확인 중…</p>}>
    <ConsentSession key={owner} config={config} owner={owner} onAccepted={fresh=>{
      if(live.current!==owner)return;
      if(fresh)window.location.replace('/alpha');
      else setAccepted(owner);
    }}/>
  </PendingGate>;
  return <main className="tuMigration"><h1>예전 글</h1>
    {config&&owner?<OriginalDocuments key={owner} owner={owner} config={config} current={current}/>:
      config&&owner===undefined?<p role="status">로그인을 확인하고 있습니다.</p>:<a href="/alpha/login">FlowMe 로그인</a>}
    <p><a href="/alpha">새 화면 열기</a></p></main>;
}
