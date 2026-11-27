import {useEffect,useRef,useState,type ComponentProps} from 'react';
import styles from './AccountDeletion.module.css';
import {DailyDialog} from '../daily/DailyDialog';
import type {RequestBackup} from '../export/backup';
import type {ErasureCall} from '../../../../lib/flow/task-unit/store/account-erasure';
import type {ErasurePhase} from './use-account-erasure';
import type {LocalText} from '../../../../lib/flow/task-unit/store/returned-recovery';

type DeletionForm=typeof import('./AccountDeletion')['AccountDeletion'];
export function AccountDeletionEntry(props:ComponentProps<DeletionForm>) {
  const [Form,setForm]=useState<DeletionForm|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let mounted=true;
    void import('./AccountDeletion').then(module=>{if(mounted)setForm(()=>module.AccountDeletion);},
      ()=>{if(mounted)setFailed(true);});
    return ()=>{mounted=false;};
  },[attempt]);
  if(Form)return <Form {...props}/>;
  return <DailyDialog title="계정 지우기" close={props.close}>
    {failed?<><p role="alert">계정 삭제 화면을 열지 못했습니다.</p>
      <button type="button" onClick={()=>{setFailed(false);setAttempt(n=>n+1);}}>다시 시도</button></>:
      <p role="status">계정 삭제 화면을 여는 중입니다.</p>}
  </DailyDialog>;
}

export function LegacyAccountTextExport({owner,state,backup,call,isCurrent,liveText}:{owner:string;state:'legacy'|'returned';backup:RequestBackup;call:ErasureCall;isCurrent:()=>boolean;liveText?:()=>LocalText[]}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  async function save(){
    if(active.current||!isCurrent())return;
    const control=new AbortController();active.current=control;setBusy(true);setError('');
    function check(){if(control.signal.aborted||!isCurrent())throw Error('session-changed');}
    try{
      const {downloadLegacyAccountText}=await import('./account-text-export');
      check();await downloadLegacyAccountText({owner,state,backup,call,liveText},control.signal,check);
    }catch(e){if(!control.signal.aborted)setError(erasureError(e instanceof Error?e.message:''));}
    finally{active.current=null;if(!control.signal.aborted)setBusy(false);}
  }
  return <><button type="button" disabled={busy} onClick={()=>void save()}>글로 내보내기</button>{error&&<p role="alert">{error}</p>}</>;
}
export function erasureError(reason:string){
  if(reason==='changed')return '그사이 계정 내용이 바뀌었습니다. 최신 글을 다시 확인하고 내보내 주세요.';
  if(reason==='reauth-required'||reason==='unauthenticated')return '본인 확인을 위해 다시 로그인한 뒤 진행해 주세요.';
  if(reason==='expired')return '확인 시간이 지났습니다. 다시 준비해 주세요.';
  if(reason==='data-hold')return '확인이 필요한 자료가 있어 지금은 계정을 지울 수 없습니다.';
  if(reason==='approval-required')return '아직 이 계정에서 삭제할 수 없습니다.';
  return '연결과 기기 저장 공간을 확인하고 다시 시도해 주세요.';
}
export function canErase(word:string,composing=false){return !composing&&word==='지우기';}
export function ConfirmationWord({value,set,busy=false,submit,label}:{value:string;set:(s:string)=>void;busy?:boolean;submit:()=>void;label:string}){
  const [composing,setComposing]=useState(false);
  return <><label>계속하려면 ‘지우기’를 직접 입력하세요.<input autoComplete="off" value={value} disabled={busy}
    onPaste={e=>e.preventDefault()} onDrop={e=>e.preventDefault()} onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} onChange={e=>set(e.target.value)}/></label>
    <button type="button" disabled={busy||!canErase(value,composing)} onClick={()=>{if(canErase(value,composing))submit();}}>{label}</button></>;
}
export function AccountRemovalResult({phase,reason,retry,back,repeat}:{phase:ErasurePhase;reason?:string;retry:()=>void;back?:()=>void;repeat?:(word:string)=>void}){
  const [word,setWord]=useState(''),[error,setError]=useState('');
  return <main className={styles.result} aria-label="계정 삭제 결과"><h1>{phase==='done'?'계정을 지웠습니다.':phase==='sending'?'계정 삭제를 요청했습니다.':phase==='cleaning'||phase==='cleanup-error'?'서버에서 계정을 지웠습니다.':'계정 삭제 결과 확인'}</h1>
    {phase==='done'?<><p>이 기기의 계정 사본과 로그인 정보도 정리했습니다.</p><a href="/alpha">FlowMe로 돌아가기</a></>:
    phase==='cleaning'?<p role="status">이 기기의 사본을 정리하고 있습니다.</p>:
    phase==='cleanup-error'?<><p>이 기기의 정리를 마치지 못했습니다. 같은 계정의 다른 탭을 닫고 다시 시도해 주세요.</p><button onClick={retry}>기기 사본 정리 다시 시도</button></>:
    phase==='sending'||phase==='checking'?<p role="status">삭제 결과를 확인하고 있습니다.</p>:<>
      <p>{phase==='expired'?'결과를 확인할 수 있는 시간이 지났습니다. 기기의 글은 보관했습니다.':phase==='unconfirmed'?'서버에서 삭제 완료가 확인되지 않았습니다. 이 기기의 글은 그대로 있습니다.':'응답을 받지 못했습니다. 연결된 뒤 결과를 다시 확인해 주세요. 이 기기의 글은 그대로 있습니다.'}</p>
      {reason&&['reauth-required','changed','data-hold','approval-required'].includes(reason)&&<p>{erasureError(reason)}</p>}
      <button onClick={retry}>삭제 결과 다시 확인</button>
      {repeat&&phase==='unconfirmed'&&!reason&&<ConfirmationWord value={word} set={setWord} label="삭제 요청 다시 하기" submit={()=>{try{repeat(word);}catch{setError('계정과 이 기기의 확인 정보를 다시 확인해 주세요.');}}}/>}{error&&<p role="alert">{error}</p>}
      {back&&<button onClick={back}>돌아가기</button>}</>}
  </main>;
}

