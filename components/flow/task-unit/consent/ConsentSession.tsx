'use client';
import React,{useEffect,useRef,useState} from 'react';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {acceptance,ConsentBlocked,onConsentBlock,forgetSignup,signupPending,type ConsentState} from '../../../../lib/flow/task-unit/consent';
import {isTuOpenResult} from '../../../../lib/flow/task-unit/model/wire';
import {createTuTransport} from '../tu-transport';
import {ConsentFields,emptyChecks,Layer} from './ConsentFields';
import {consentClient,exitKey,type Exit} from './client';
import {ReadOnlyList} from './ReadOnlyList';
import css from './Consent.module.css';

function Paper({children}:{children:React.ReactNode}){
  return <main className={css.paper}>
    <header>FlowMe<p>해 본 사람의 계획을<br/><span>내 일정으로.</span></p></header>
    <section className={css.content}>{children}</section>
  </main>;
}
const contact=<b>wikiplans001@gmail.com</b>;
export function Contact({locked,back}:{locked:boolean;back:()=>void}){
  return <Paper><h1>{locked?'이 계정은 잠가 두었어요':'지금은 가입할 수 없어요'}</h1>
    <p>FlowMe 베타는 만 14세 이상만 쓸 수 있어요. {locked?'지금까지 쓴 내용은 지우지 않고 잠가 두었어요.':'개인공간을 만들지 않고 로그아웃했어요.'}</p>
    <div className={css.note}>{locked?<>쓴 내용을 받아 두거나 지우고 싶으면 {contact}로 알려 주세요. 본인이나 보호자 요청을 확인한 뒤 처리해요.</>:<>로그인 기록은 남아 있어요. {contact}로 삭제를 요청하면 확인 후 지워 드려요.</>}</div>
    <button className={css.secondary} onClick={back}>처음 화면으로</button>
  </Paper>;
}

type Props={owner:string;config:AlphaAuthConfig;onAccepted:(fresh:boolean)=>void;startTu?:boolean};
// Key this component by owner. Auth changes retire both the view and the in-flight token.
export default function ConsentSession({owner,config,onAccepted,startTu=true}:Props){
  const [checks,change]=useState(emptyChecks);
  const [state,setState]=useState<ConsentState|'loading'|'failed'>('loading');
  const [retry,setRetry]=useState(0),[asking,ask]=useState(false);
  const [message,say]=useState(''),[busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  const grant=useRef(onAccepted);
  grant.current=onAccepted;
  const current=(controller:AbortController)=>!controller.signal.aborted&&controller===active.current;
  const send=(controller:AbortController)=>consentClient(config,owner,controller.signal,()=>current(controller));
  // Other tabs receive only an invalidation. They must pull their own signed status.
  const channel=useRef<BroadcastChannel|null>(null);
  function changed(){
    try{channel.current?.postMessage('changed');}catch{/* focus/online also check */}
  }
  async function accept(controller:AbortController,fresh:boolean){
    if(await send(controller)(acceptance())!=='accepted'||!current(controller))throw Error();
    forgetSignup(localStorage,owner);
    changed();
    if(fresh&&startTu){
      const start=createTuTransport(getAlphaBrowserClient(config).auth,owner,controller.signal,()=>current(controller));
      const result=await start({kind:'start'});
      if(!isTuOpenResult(result)||!result.ok||!result.value.exists)throw Error();
    }
    if(current(controller))grant.current(fresh);
  }
  useEffect(()=>{
    const controller=new AbortController();
    active.current=controller;
    setState('loading');say('');
    const unwatch=onConsentBlock((id,block)=>{
      if(id===owner&&block.locked&&current(controller))setState('locked');
    });
    void (async()=>{
      const result=await send(controller)({kind:'status'});
      if(!current(controller))return;
      if(result==='accepted'){forgetSignup(localStorage,owner);grant.current(false);return;}
      if(result==='new'&&signupPending(localStorage,owner,Date.now())){
        const {data}=await getAlphaBrowserClient(config).auth.getSession();
        if(!current(controller)||data.session?.user.id!==owner)throw Error();
        if(data.session.user.app_metadata?.provider==='email'){
          await accept(controller,true);return;
        }
        forgetSignup(localStorage,owner);
      }
      setState(result);
    })().catch(error=>{
      if(current(controller))setState(error instanceof ConsentBlocked&&error.locked?'locked':'failed');
    });
    return ()=>{unwatch();controller.abort();};
  },[owner,config,retry]);

  useEffect(()=>{
    const controller=active.current;
    if(!controller||!current(controller)||state==='locked')return;
    let disposed=false,checking=false,again=false;
    const refresh=async()=>{
      if(disposed||!current(controller)||busy||state==='loading')return;
      if(checking){again=true;return;}
      checking=true;
      try{
        const result=await send(controller)({kind:'status'});
        if(disposed||!current(controller))return;
        if(result==='accepted'){forgetSignup(localStorage,owner);grant.current(false);}
        else setState(previous=>previous==='locked'?'locked':result);
      }catch{/* A failed status pull never releases the queue. */}
      finally{checking=false;if(again){again=false;void refresh();}}
    };
    const visible=()=>{if(!document.hidden)void refresh();};
    try{
      channel.current=new BroadcastChannel('flowme:consent:'+owner);
      channel.current.onmessage=refresh;
    }catch{/* optional, including private browsing */}
    window.addEventListener('online',refresh);
    window.addEventListener('focus',refresh);
    window.addEventListener('pageshow',refresh);
    document.addEventListener('visibilitychange',visible);
    return ()=>{
      disposed=true;channel.current?.close();channel.current=null;
      window.removeEventListener('online',refresh);
      window.removeEventListener('focus',refresh);
      window.removeEventListener('pageshow',refresh);
      document.removeEventListener('visibilitychange',visible);
    };
  },[state,owner,config,retry,busy]);

  const old=state==='existing';
  async function exit(reason:Exit){
    const auth=getAlphaBrowserClient(config).auth;
    const {data,error}=await auth.getSession();
    if(error||data.session?.user.id!==owner)throw Error();
    forgetSignup(localStorage,owner);
    const result=await auth.signOut({scope:'local'});
    if(result.error)throw result.error;
    try{sessionStorage.setItem(exitKey,reason);}catch{/* Sign-out has already completed. */}
    window.location.replace('/alpha/login');
  }
  async function act(action:'accept'|'under'|'logout'){
    const controller=active.current;
    if(!controller||busy||!current(controller))return;
    if(action==='accept'&&(!checks.age||!checks.terms))return;
    ask(false);setBusy(true);say('');
    try{
      if(action==='accept')await accept(controller,!old);
      else if(state==='new')await exit(action==='under'?'under':'declined');
      else if(old&&action==='under'){
        if(await send(controller)({kind:'lock'})!=='locked')throw Error();
        if(current(controller)){changed();setState('locked');}
      }else await exit('logout');
    }catch{
      if(current(controller))say('처리를 확인하지 못했어요. 다시 시도해 주세요.');
    }finally{if(current(controller))setBusy(false);}
  }
  if(state==='locked')return <Contact locked back={()=>void act('logout')}/>;
  if(state==='failed')return <Paper><h1>확인 상태를 불러오지 못했어요</h1>
    <button className={css.primary} onClick={()=>setRetry(n=>n+1)}>다시 시도</button>
    <button className={css.link} onClick={()=>void act('logout')}>로그아웃 · 다른 계정으로</button>
    <p role="status">{message}</p></Paper>;
  if(state==='loading'||state==='accepted')return <Paper><p role="status">계정 확인 중…</p></Paper>;
  const form=<>
    <h1>{old?'이용약관이 생겼어요':'처음 오셨네요'}</h1>
    <p>{old?'계속 쓰려면 한 번만 확인해 주세요. 확인 전에는 읽기만 할 수 있어요.':'시작하기 전에 두 가지만 확인할게요.'}</p>
    <ConsentFields value={checks} onChange={change} disabled={busy} variant={old?'existing':'google'}/>
    <button className={css.primary} disabled={busy||!checks.age||!checks.terms} onClick={()=>void act('accept')}>{old?'확인했어요':'시작하기'}</button>
    <div className={css.actions}>
      <button className={css.link} disabled={busy} onClick={()=>ask(true)}>만 14세 미만이에요</button>
      <button className={css.link} disabled={busy} onClick={()=>void act('logout')}>로그아웃 · 다른 계정으로</button>
    </div>
    <div role="status" className={css.status}>{message}</div>
    {asking&&<Layer title="만 14세 미만 확인" close={()=>ask(false)} sheet>
      <h2>만 14세 미만이신가요?</h2>
      <p>{old?'이 계정은 더 쓸 수 없게 잠가요. 쓴 내용은 지우지 않고, 연락 창구로 받거나 지울 수 있어요.':'가입을 멈추고 로그아웃해요. 개인공간은 만들지 않아요.'}</p>
      <button className={css.primary} onClick={()=>ask(false)}>돌아가기</button>
      <button className={css.link} onClick={()=>void act('under')}>네, 만 14세 미만이에요</button>
    </Layer>}
  </>;
  return old?<main className={css.existing}>
    <ReadOnlyList owner={owner} config={config} edit={()=>say('확인하면 고칠 수 있어요')}/>
    <section className={css.bottom}>{form}</section>
  </main>:<Paper>{form}</Paper>;
}
