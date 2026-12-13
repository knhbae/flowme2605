'use client';
import {useConsent} from '../consent/use-consent';
import {lazy as lazyGate,Suspense as PendingGate} from 'react';
const ConsentSession=lazyGate(()=>import('../consent/ConsentSession'));

import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import {originalText,readOriginal,type LegacyOriginal} from '../../../../lib/flow/task-unit/legacy-close/original';
import {watchFlowUser} from '../flow-public/Access';
import {downloadText,migrationClient} from '../migration/client';
import {snapshotDevice} from '../migration/device-snapshot';
import {runMigrationWork,type LegacyDeviceResult} from '../migration/work';
import {createTuEndpointTransport} from '../tu-transport';
import '../migration/migration.css';

type Config=NonNullable<AlphaAuthConfig>;
function loginError(){return '로그인을 마치지 못했습니다. 계정과 연결 상태를 확인해 주세요.';}
function Login({config}:{config:Config}){
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[google,setGoogle]=useState(false);
  const [mode,setMode]=useState<'login'|'reset'|'signup'>('login');
  useEffect(()=>{
    const abort=new AbortController();
    void fetch(config.url+'/auth/v1/settings',{headers:{apikey:config.publishableKey},signal:abort.signal,cache:'no-store',redirect:'error'})
      .then(async r=>r.ok?await r.json():null).then(v=>{if(!abort.signal.aborted)setGoogle(v?.external?.google===true);}).catch(()=>{});
    return ()=>abort.abort();
  },[config]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget,fields=new FormData(form);setBusy(true);setMessage('');
    try{
      const auth=getAlphaBrowserClient(config).auth,email=String(fields.get('email')).trim(),password=String(fields.get('password'));
      if(mode==='signup'&&password!==fields.get('again')){setMessage('두 비밀번호가 일치하지 않습니다.');return;}
      const {error}=mode==='reset'?await auth.resetPasswordForEmail(email,{redirectTo:config.redirectUrl}):
        mode==='signup'?await auth.signUp({email,password,options:{emailRedirectTo:config.redirectUrl}}):await auth.signInWithPassword({email,password});
      if(error)setMessage(loginError());
      else if(mode!=='login')setMessage('이메일로 받은 링크를 확인해 주세요.');
    }catch{setMessage(loginError());}finally{form.reset();setBusy(false);}
  }
  async function oauth(){setBusy(true);
    try{const {error}=await getAlphaBrowserClient(config).auth.signInWithOAuth({provider:'google',options:{redirectTo:config.redirectUrl}});if(error)throw error;}
    catch{setMessage(loginError());setBusy(false);}
  }
  return <section><h2>내 예전 글 읽기</h2><form onSubmit={submit}>
    <label>이메일<input type="email" name="email" autoComplete="username" required/></label>
    {mode!=='reset'&&<label>비밀번호<input type="password" name="password" autoComplete={mode==='signup'?'new-password':'current-password'} required minLength={mode==='signup'?8:undefined}/></label>}
    {mode==='signup'&&<label>비밀번호 확인<input type="password" name="again" required minLength={8} autoComplete="new-password"/></label>}
    <button disabled={busy}>{mode==='login'?'로그인':mode==='reset'?'복구 이메일 요청':'이메일로 가입'}</button></form>
    {mode==='login'?<>{google&&<button disabled={busy} onClick={oauth}>Google로 로그인</button>}
      <button disabled={busy} onClick={()=>setMode('reset')}>비밀번호 찾기</button>
      <button disabled={busy} onClick={()=>setMode('signup')}>이메일로 가입</button></>:<button disabled={busy} onClick={()=>setMode('login')}>로그인으로 돌아가기</button>}
    {message&&<p role="status">{message}</p>}</section>;
}
export function OriginalView({value,save,moved=false}:{value:LegacyOriginal;moved?:boolean;save:(name:string,text:string,type?:string)=>void}){
  const [index,setIndex]=useState(0),doc=value.documents[index]??value.documents[0];
  return <section><h2>저장된 글</h2>
    {value.documents.length>1&&<label>문서 선택<select value={index} onChange={e=>setIndex(Number(e.target.value))}>
      {value.documents.map((item,i)=><option key={i} value={i}>{item.title||'제목 없는 글'}</option>)}</select></label>}
    {doc&&<><h3>{doc.title||'제목 없는 글'}</h3><textarea readOnly aria-label="예전 글 원문" rows={8} value={originalText(doc)}/>
      <button onClick={()=>save('예전 글.txt',originalText(doc))}>이 문서 내려받기</button></>}
    {value.canPreview&&!doc&&<p>저장된 문서가 없습니다.</p>}
    {!value.canPreview&&<><p>이 형식의 글은 자동으로 옮길 수 없습니다. 저장된 원본 전체를 읽거나 내려받을 수 있습니다.</p>
      <textarea readOnly aria-label="전체 계정 원본" rows={8} value={value.raw}/></>}
    <button onClick={()=>save('예전 계정 원본.json',value.raw,'application/json')}>전체 계정 원본 내려받기</button>
    {moved?<p>이미 새 화면으로 옮긴 계정입니다. <a href="/alpha/migration?view=archive">옮긴 글 확인</a></p>:
      value.canPreview&&<p><a href="/alpha/migration">옮기기 미리 보기</a></p>}</section>;
}
function DeviceView({value,refresh,save}:{value:LegacyDeviceResult|null;refresh:()=>void;save:(name:string,text:string)=>void}){
  return <section><h2>기기에 남은 입력</h2>
    {!value?<p role="status">기기의 글을 확인하고 있습니다.</p>:<>
      {!value.complete&&<p role="status">기기에 남은 입력을 모두 확인하지 못했습니다. 글을 쓰던 탭에서도 확인해 주세요.</p>}
      {value.complete&&!value.drafts.length&&<p>이 기기에서 찾은 입력이 없습니다.</p>}
      {value.drafts.map((doc,i)=><div key={i}><h3>{doc.title||'제목 없는 글'}</h3>
        <textarea readOnly aria-label="기기 글 원문" rows={5} value={doc.raw}/>
        <button onClick={()=>save('기기에 남은 글.txt',doc.raw)}>기기 글 내려받기</button></div>)}</>}
    <button onClick={refresh}>기기 글 다시 읽기</button></section>;
}
function browserStorage(key:'localStorage'|'sessionStorage'){try{return window[key];}catch{return null;}}
function ReaderBody({config,owner,current}:{config:Config;owner:string;current:()=>string|null}){
  const [source,setSource]=useState<LegacyOriginal|null>(null),[state,setState]=useState('확인 중…'),[retry,setRetry]=useState(0);
  const [device,setDevice]=useState<LegacyDeviceResult|null>(null),[scan,setScan]=useState(0);
  const [moved,setMoved]=useState(false),[verified,setVerified]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();const active=()=>current()===owner&&!abort.signal.aborted;
    const call=createTuEndpointTransport('/api/alpha/tasks/legacy',getAlphaBrowserClient(config).auth,owner,abort.signal,active);
    const info=migrationClient(createTuEndpointTransport('/api/alpha/tasks/migration',getAlphaBrowserClient(config).auth,owner,abort.signal,active));
    void info.info().then(result=>{if(active())setMoved(result.state==='moved');}).catch(()=>{});
    void call({kind:'original'}).then(v=>{
      if(!active())return;
      const reply=v as {ok?:boolean;reason?:string;value?:{owner?:string;raw?:string}}|null;
      if(reply?.ok!==true){setVerified(reply?.reason==='no-source');setState(reply?.reason==='no-source'?'이 계정에 저장된 예전 글이 없습니다.':'저장된 글을 확인하지 못했습니다.');return;}
      if(reply.value?.owner!==owner||typeof reply.value.raw!=='string')throw Error('source-owner');
      setSource(readOriginal(reply.value.raw,owner));setVerified(true);setState('');
    }).catch(()=>{if(active())setState('저장된 글을 확인하지 못했습니다.');});
    return ()=>abort.abort();
  },[owner,config,retry,current]);
  useEffect(()=>{
    if(!verified)return;
    const abort=new AbortController(),active=()=>current()===owner&&!abort.signal.aborted;
    void (async()=>{
      const stores=snapshotDevice(owner,browserStorage('localStorage'),browserStorage('sessionStorage'));
      const result=await runMigrationWork({kind:'legacy-device',owner,documents:[],stores},abort.signal);
      if(active())setDevice(result);
    })().catch(()=>{if(active())setDevice({complete:false,drafts:[]});});
    return ()=>abort.abort();
  },[owner,scan,current,verified]);
  function save(name:string,text:string,type?:string){if(current()===owner)downloadText(name,text,type);}
  return <>{source?<OriginalView value={source} moved={moved} save={save}/>:<section><p role="status">{state}</p>
    {state.includes('못했습니다')&&<button onClick={()=>setRetry(n=>n+1)}>다시 읽기</button>}</section>}
    {verified&&<DeviceView value={device} refresh={()=>setScan(n=>n+1)} save={save}/>}
    <p><a href="/alpha">오늘 열기</a></p></>;
}
export function LegacyReader({config}:{config:AlphaAuthConfig|null}){
  const hadOwner=useRef(false);
  const [owner,setOwner]=useState<string|null|undefined>(undefined),live=useRef<string|null>(null);
  const current=useRef(()=>live.current).current;
  const {pending,setAccepted}=useConsent(owner,config?.consentGate);
  useEffect(()=>{
    if(!config)return;
    try{
      const close=watchFlowUser(getAlphaBrowserClient(config).auth,window,id=>{
        // Only one listener should own signup and callback navigation. Never
        // mount a second login panel during an in-flight local sign-out.
        if(config.consentGate&&!id&&!hadOwner.current){window.location.replace('/alpha/login');return;}
        if(id)hadOwner.current=true;
        if(id!==live.current)setAccepted(null);
        live.current=id;setOwner(id);
      });
      return ()=>{live.current=null;close();};
    }
    catch{setOwner(null);}
  },[config]);
  if(pending&&config&&owner)return <PendingGate fallback={<p>계정 확인 중…</p>}>
    <ConsentSession key={owner} config={config} owner={owner} onAccepted={fresh=>{
      if(live.current!==owner)return;
      if(fresh)window.location.replace('/alpha');
      else setAccepted(owner);
    }}/>
  </PendingGate>;
  if(config?.consentGate&&owner===null)return <main className="tuMigration"><a href="/alpha/login">FlowMe 로그인</a></main>;
  return <main className="tuMigration"><h1>예전 글</h1><p>옛 화면에서는 새 글을 쓰거나 고칠 수 없습니다.</p>
    {!config?<p>로그인을 연결하지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>:owner===undefined?<p>로그인을 확인하고 있습니다.</p>:
      owner?<ReaderBody key={owner} owner={owner} current={current} config={config}/>:<Login config={config}/>}</main>;
}
