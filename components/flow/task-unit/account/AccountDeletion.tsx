import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {DailyDialog} from '../daily/DailyDialog';
import {downloadText} from '../migration/client';
import {receiveBackupDocument,type RequestBackup} from '../export/backup';
import type {TuActiveStore} from '../../../../lib/flow/task-unit/store/create-store';
import {prepared,type PreparedErasure,type ErasureCall,type ErasureTicket,type ExportChoice} from '../../../../lib/flow/task-unit/store/account-erasure';
import {ConfirmationWord,erasureError} from './AccountRemovalResult';

export {AccountRemovalResult,canErase,ConfirmationWord,erasureError,LegacyAccountTextExport} from './AccountRemovalResult';
export {erasureText} from './account-text-export';
export type ErasureAccess={owner:string;store:TuActiveStore;call:ErasureCall;commit:(ticket:ErasureTicket,text:string)=>void;isCurrent:()=>boolean};
type Version=Pick<PreparedErasure,'epoch'|'cursor'>;
export function authorizePrepared(owner:string,reply:unknown,exported:Version|null,current:()=>boolean){
  if(!current())throw Error('session-changed');
  const info=prepared(reply);
  if(exported&&(info.cursor!==exported.cursor||info.epoch!==exported.epoch))throw Error('changed');
  return {owner,info};
}
export function AccountDeletion({access,backup,today,close}:{access:ErasureAccess;backup?:RequestBackup;today:string;close:()=>void}){
  const {owner,store,call}=access;
  const [confirm,setConfirm]=useState(''),[ready,setReady]=useState<{owner:string;info:PreparedErasure}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const unsent=useSyncExternalStore(store.subscribeStatus,store.getHasUnsent,store.getHasUnsent);
  const active=useRef<AbortController|null>(null);useEffect(()=>()=>active.current?.abort(),[]);
  async function begin(kind:'text'|'backup'|'skip'){
    if(active.current||!access.isCurrent()||store.readOnly)return;
    const control=new AbortController();active.current=control;setBusy(true);setError('');setConfirm('');setReady(null);
    function check(){if(control.signal.aborted||!access.isCurrent())throw Error('session-changed');}
    try{
      if(kind==='text')await store.flush();
      check();const choice:ExportChoice=kind==='skip'?'skip':'downloaded';
      const reply=await call({kind:'prepare',exportChoice:choice},control.signal);check();
      let exported:Version|null=null;
      if(kind==='text'){
        if(!backup)throw Error('unavailable');
        const document=await receiveBackupDocument(backup,control.signal,owner);check();
        const {info}=authorizePrepared(owner,reply,document,access.isCurrent);
        exported=store.account;authorizePrepared(owner,reply,exported,access.isCurrent);
        const tasks=store.getTasks().map(t=>store.getTask(t.id)??t);
        const rows={folders:[...store.getFolders()],tasks,repeats:[...store.getRepeats()],occurrences:[...store.getOccurrences()],dayMemos:[...store.getDayMemos()],
          dayRecords:tasks.flatMap(t=>store.getDayRecords(t.id)),recordNotes:[...store.getRecordNotes()]};
        const {downloadAccountText}=await import('./account-text-export');
        await downloadAccountText({document,rows,local:store.localUnsentText(),today,owner,call,proof:info.proof},control.signal,check);
      }else if(kind==='backup'){
        if(!backup)throw Error('unavailable');
        const document=await receiveBackupDocument(backup,control.signal,owner);check();
        exported={epoch:document.epoch,cursor:document.cursor};
        authorizePrepared(owner,reply,exported,access.isCurrent);
        downloadText('FlowMe-개인백업-'+today+'.json',JSON.stringify(document,null,2)+'\n','application/json;charset=utf-8');
      }
      check();setReady(authorizePrepared(owner,reply,exported,access.isCurrent));
    }catch(e){if(!control.signal.aborted)setError(erasureError(e instanceof Error?e.message:''));}
    finally{active.current=null;if(!control.signal.aborted)setBusy(false);}
  }
  function erase(){
    if(!ready||ready.owner!==owner||!access.isCurrent()||confirm!=='지우기'||store.readOnly)return;
    if(Date.parse(ready.info.expiresAt)<=Date.now()){setReady(null);setConfirm('');setError(erasureError('expired'));return;}
    try{access.commit({owner,proof:ready.info.proof,expiresAt:ready.info.expiresAt},confirm);}
    catch{setError('이 기기에 삭제 확인 정보를 보관할 수 없어 요청을 보내지 않았습니다.');}
  }
  return <DailyDialog title="계정 지우기" close={close}>
    <p>계정을 지우면 로그인할 수 없고 내 폴더, 할 일, 진행 기록, 메모와 예전 글이 영구 삭제됩니다. 내가 공개한 Flow도 내려갑니다.</p>
    <p>다른 사람이 이미 가져간 폴더는 그 사람에게 남습니다. 출처에는 ‘작성자가 지운 Flow’라고 표시됩니다.</p>
    {unsent&&<p role="status">아직 이 기기에만 있는 변경이 있습니다. 글 파일에는 이 기기에 남은 원문도 함께 담습니다. 개인 백업에는 서버에 저장된 내용이 들어갑니다.</p>}
    {!ready?<><button type="button" disabled={busy||store.readOnly} onClick={()=>void begin('text')}>먼저 글로 내보내기</button>
      {backup&&<button type="button" disabled={busy||store.readOnly} onClick={()=>void begin('backup')}>개인 백업 파일로 받기</button>}
      <button type="button" disabled={busy||store.readOnly} onClick={()=>void begin('skip')}>내보내지 않고 계속</button>
      {busy&&<p role="status">계정 내용을 확인하고 있습니다.</p>}</>:
      <><p>할 일 {ready.info.counts.tasks}개 · 폴더 {ready.info.counts.folders}개 · 반복 {ready.info.counts.repeats}개 · 하루 메모 {ready.info.counts.dayMemos}개 · 공개 Flow {ready.info.counts.publishedFlows}개 · 예전 글 {ready.info.counts.legacyDocuments}개</p>
        <ConfirmationWord value={confirm} set={setConfirm} busy={store.readOnly} submit={erase} label="내 계정 영구 삭제"/>
        <button type="button" onClick={()=>{setReady(null);setConfirm('');}}>다시 내보내기</button></>}
    {error&&<p role="alert">{error}</p>}</DailyDialog>;
}
