'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import {readAlphaCallback,type AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';

type Outcome={owner:string;recover:boolean}|null;
const reader='/alpha/tu/legacy';
export function LegacyCallback({config}:{config:AlphaAuthConfig|null}){
  const attempt=useRef<Promise<Outcome>|null>(null),recovery=useRef<string|null>(null),current=useRef<string|null>(null);
  const [owner,setOwner]=useState<string|null>(null),[message,setMessage]=useState('로그인을 확인하고 있습니다.'),[busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!config){setMessage('로그인을 연결하지 못했습니다.');return;}
    const auth=getAlphaBrowserClient(config).auth;
    let active=true;
    const sub=auth.onAuthStateChange((event,session)=>{
      current.current=session&&!session.user.is_anonymous?session.user.id:null;
      if(event==='PASSWORD_RECOVERY')recovery.current=session?.access_token??null;
      setOwner(previous=>previous===current.current?previous:null);
    }).data.subscription;
    if(!attempt.current){
      const value=readAlphaCallback(window.location.href,config);
      window.history.replaceState(null,'','/auth/callback');
      attempt.current=value?auth.exchangeCodeForSession(value.code,value.flowId?{flowId:value.flowId}:undefined).then(({error,data})=>{
        if(error||!data.session||data.session.user.is_anonymous)return null;
        return {owner:data.session.user.id,recover:recovery.current===data.session.access_token};
      }).catch(()=>null):Promise.resolve(null);
    }
    void attempt.current.then(result=>{
      if(!active)return;
      recovery.current=null;
      if(!result||result.owner!==current.current){setMessage('이 로그인 링크를 확인하지 못했습니다.');return;}
      if(result.recover){setMessage('새 비밀번호를 입력해 주세요.');setOwner(result.owner);}
      else window.location.replace(reader);
    });
    return ()=>{active=false;sub.unsubscribe();};
  },[config]);
  async function reset(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!owner||current.current!==owner||!config)return;
    const form=e.currentTarget,items=new FormData(form),password=String(items.get('password'));
    if(password!==items.get('again')){setMessage('두 비밀번호가 일치하지 않습니다.');return;}
    setBusy(true);
    try{const auth=getAlphaBrowserClient(config).auth;
      const session=(await auth.getSession()).data.session;
      if(session?.user.id!==owner||current.current!==owner)throw Error('session-changed');
      const {error,data}=await auth.updateUser({password});
      if(error||data.user?.id!==owner||current.current!==owner)throw Error('not-confirmed');
      window.location.replace(reader);
    }catch{setMessage('비밀번호를 바꾸지 못했습니다. 복구 링크를 다시 확인해 주세요.');}
    finally{form.reset();setBusy(false);}
  }
  return <main><h1>로그인 확인</h1><p role="status">{message}</p>{owner&&<form onSubmit={reset}>
    <label>새 비밀번호<input name="password" type="password" required minLength={8} autoComplete="new-password"/></label>
    <label>새 비밀번호 확인<input name="again" type="password" required minLength={8} autoComplete="new-password"/></label>
    <button disabled={busy}>비밀번호 바꾸기</button></form>}<a href={reader}>예전 글로 돌아가기</a></main>;
}
