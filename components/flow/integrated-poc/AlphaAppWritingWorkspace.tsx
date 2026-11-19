'use client';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {AlphaAuthConfig} from '@/lib/flow/integrated-poc/alpha-auth/config';
import {createAlphaAppWritingAccountReader,type VerifiedAlphaSession} from '@/lib/flow/integrated-poc/alpha-auth/account-access';
import {ALPHA_MEMO_BODY_PROFILE} from '@/lib/flow/integrated-poc/alpha-persistence/memo-cohort';
import {ALPHA_REA_NEW_ITEMS_PROFILE} from '@/lib/flow/integrated-poc/alpha-persistence/rea-text-edit';
import type {AlphaAuthenticatedWritingPorts} from '@/lib/flow/integrated-poc/alpha-sync/authenticated-writing-shell';
import {createAlphaDocumentWritingRequest} from '@/lib/flow/integrated-poc/alpha-sync/app-writing-transport';
import {AlphaAuthenticatedWritingWorkspace} from './AlphaAuthenticatedWritingWorkspace';
import styles from './AlphaAuthPanel.module.css';

type Read=Awaited<ReturnType<ReturnType<typeof createAlphaAppWritingAccountReader>['read']>>;
type WritingProps={config:AlphaAuthConfig;session:VerifiedAlphaSession|null;email:string;onSignOut:()=>unknown;legacy:React.ReactNode};
type AccountNotice={heading:string;showWithEditor?:true;links:{href:string;label:string}[]};

async function readAccountEntry(identity:VerifiedAlphaSession, signal:AbortSignal):Promise<AccountNotice|null>{
 const response=await fetch('/api/alpha/account',{headers:{Authorization:'Bearer '+identity.accessToken,'X-Flowme-Owner':identity.userId},
  cache:'no-store',credentials:'same-origin',redirect:'error',signal});
 if(response.status===204)return null;
 if(!response.ok)throw Error('unavailable');
 const data=await response.json();
 if(data?.owner!==identity.userId||typeof data.heading!=='string'||(data.showWithEditor!==undefined&&data.showWithEditor!==true)||!Array.isArray(data.links)||!data.links.length||
    !data.links.every((link:Record<string,unknown>|null)=>typeof link?.label==='string'&&typeof link.href==='string'&&
      link.href.startsWith('/alpha/')&&new URL(link.href,location.origin).origin===location.origin))throw Error('invalid-response');
 return data;
}

export default function AccountWriting(props:WritingProps){
 const owner=props.session?.userId;
 const login=useMemo(()=>({owner}),[owner]);
 const session=useRef(props.session);session.current=props.session;
 const [attempt,retry]=useState(0);
 const [entry,setEntry]=useState<{login:typeof login;notice:AccountNotice|null|'failed'}|null>(null);
 useEffect(()=>{
  const identity=session.current;
  if(!identity||identity.userId!==login.owner)return;
  const controller=new AbortController();
  void readAccountEntry(identity,controller.signal).then(notice=>{
   if(!controller.signal.aborted)setEntry({login,notice});
  }).catch(()=>{if(!controller.signal.aborted)setEntry({login,notice:'failed'});});
  return ()=>controller.abort();
 },[login,attempt]);
 const notice=entry?.login===login?entry.notice:undefined;
 const withEditor=notice&&notice!=='failed'&&notice.showWithEditor;
 const admitted=!owner||notice===null||withEditor;
 let content:React.ReactNode;
 if(!notice)content=<p role="status">계정을 확인하고 있습니다.</p>;
 else if(notice==='failed')content=<><p role="alert">계정을 확인하지 못했습니다.</p>
  <button type="button" onClick={()=>{setEntry(null);retry(n=>n+1);}}>다시 확인</button></>;
 else content=<><h1>{notice.heading}</h1><nav aria-label="내 계정">{notice.links.map((link,i)=>
  <a key={link.href} href={link.href} className={i===0?styles.returnLink:styles.back}>{link.label}</a>)}</nav></>;
 const gate=<main className={styles.page}><header className={styles.header}><span className={styles.brand}>FlowMe</span></header>
  <section className={styles.panel}>{content}{notice&&<button type="button" className={styles.secondary} onClick={()=>void props.onSignOut()}>로그아웃 · 계정 바꾸기</button>}</section></main>;
 // The writing host stays in the same position across account checks so it can keep an unsent draft.
 return <>{withEditor&&<aside aria-label={notice.heading} style={{padding:'8px 16px',background:'var(--flowme-b-paper)',borderBottom:'1px solid var(--flowme-b-line)'}}>
  <strong>{notice.heading}</strong> · <a href={notice.links[0].href} style={{textDecoration:'underline'}}>{notice.links[0].label}</a>
 </aside>}<AlphaAppWritingWorkspace {...props} session={admitted?props.session:null} legacy={admitted?props.legacy:gate}/></>;
}
/** Normal app connector, not another login or persistent checkpoint store. Once
 * mounted, the accepted wrapper alone owns close/dirty/session transitions. */
export function AlphaAppWritingWorkspace({config,session,email,onSignOut,legacy}:WritingProps){
 const request=useRef(globalThis.fetch).current;
 const [admission,setAdmission]=useState<{identity:VerifiedAlphaSession;result:Read}|null>(null);
 const [ports,setPorts]=useState<AlphaAuthenticatedWritingPorts|null>(null);
 const inputLifetime=useRef(false);
 const legacyLifetime=useRef<string|null>(null);
 useEffect(()=>{
  if(!session||ports||legacyLifetime.current===session.userId)return;
  let current=true;const identity=session;
  void createAlphaAppWritingAccountReader(config,identity,request).read().then(result=>{
   if(!current)return;
   if(result.ok&&(result.kind==='legacy'||result.kind==='missing'))legacyLifetime.current=identity.userId;
   setAdmission({identity,result});
  });
  return()=>{current=false;};
 },[config,request,session?.userId,session?.accessToken,ports]);
 if(ports)return <AlphaAuthenticatedWritingWorkspace config={config} session={session} ports={ports} email={email} onSignOut={onSignOut} legacy={legacy}/>;
 if(!session||legacyLifetime.current===session.userId)return <>{legacy}</>;
 const exact=admission&&admission.identity.userId===session.userId&&admission.identity.accessToken===session.accessToken;
 const result=exact?admission.result:null;
 if(!result)return <p role="status">계정과 열 수 있는 문서를 확인하고 있습니다.</p>;
 if(!result.ok)return <section><p role="alert">계정 자료를 확인하지 못해 작성 화면을 열지 않았습니다. 기존 자료는 변경하지 않았습니다.</p><button type="button" onClick={()=>void onSignOut()}>로그아웃</button></section>;
 if(result.kind==='legacy'||result.kind==='missing')return <>{legacy}</>;
 const choose=(documentId:string)=>{
  if(inputLifetime.current||ports||!exact||!result.documents.some(doc=>doc.id===documentId))return;
  inputLifetime.current=true;
  const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  setPorts({scope:'local-alpha-auth-writing/1',request,documentRequest:createAlphaDocumentWritingRequest(config,request),documentId,inputOwnerId:'app-'+crypto.randomUUID(),entityIds:Object.freeze(Array.from({length:128},()=>crypto.randomUUID())),requestId:()=>crypto.randomUUID(),today,textProfile:result.kind==='memo'?ALPHA_MEMO_BODY_PROFILE:'rea-body-progress/1',...(result.kind==='rea'?{newItemsProfile:ALPHA_REA_NEW_ITEMS_PROFILE}:{}),supportMode:'authenticated-app'});
 };
 return <main><header><h1>열 문서를 선택하세요</h1><button type="button" onClick={()=>void onSignOut()}>로그아웃</button></header>
  <nav aria-label="작성할 문서"><ul>{result.documents.map(doc=><li key={doc.id}><button type="button" onClick={()=>choose(doc.id)}>{doc.title||'제목 없는 글'}</button></li>)}</ul></nav>
  {!result.documents.length&&<p role="status">현재 계정에 이 작성 경로로 열 수 있는 문서가 없습니다. 기존 자료를 변환하거나 새 사본을 만들지 않았습니다.</p>}
  <p>선택한 기존 문서에서 이어 씁니다. 미확인 저장 복구를 위한 브라우저 영속 보관은 아직 연결되지 않았습니다.</p>
 </main>;
}
