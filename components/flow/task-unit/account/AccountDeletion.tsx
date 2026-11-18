import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import styles from './AccountDeletion.module.css';
import {DailyDialog} from '../daily/DailyDialog';
import {downloadText} from '../migration/client';
import {runMigrationWork} from '../migration/work';
import {receiveBackupDocument,type RequestBackup} from '../export/backup';
import type {BackupDocument,FlowBackupDocument} from '../../../../lib/flow/task-unit/server/backup-format';
import type {TuActiveStore} from '../../../../lib/flow/task-unit/store/create-store';
import {currentLegacyText,prepared,type PreparedErasure,type ErasureCall,type ErasureTicket,type ExportChoice,type LegacyTextDocument} from '../../../../lib/flow/task-unit/store/account-erasure';
import type {ErasurePhase} from './use-account-erasure';
import type {TuRows} from '../../../../lib/flow/task-unit/model/types';
import {isTuRows} from '../../../../lib/flow/task-unit/model/wire';
import {openTuDb} from '../../../../lib/flow/task-unit/store/idb';
import {readReturnedRecovery,type LocalText} from '../../../../lib/flow/task-unit/store/returned-recovery';
import {localToday} from '../../../../lib/flow/task-unit/compute/dates';

export type ErasureAccess={owner:string;store:TuActiveStore;call:ErasureCall;commit:(ticket:ErasureTicket,text:string)=>void;isCurrent:()=>boolean};
type Version=Pick<PreparedErasure,'epoch'|'cursor'>;
export function authorizePrepared(owner:string,reply:unknown,exported:Version|null,current:()=>boolean){
  if(!current())throw Error('session-changed');
  const info=prepared(reply);
  if(exported&&(info.cursor!==exported.cursor||info.epoch!==exported.epoch))throw Error('changed');
  return {owner,info};
}
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function erasureText(main:string,local:LocalText[],backup:BackupDocument|FlowBackupDocument,owner:string,current:LegacyTextDocument[]){
  const frames=backup.tables.tu_migrations_v1,reviews=backup.tables.tu_review_items_v1;
  const textParts=[main];
  const restoreText=(raw:unknown)=>{
    if(typeof raw!=='string')throw Error('invalid-response');
    return raw.replaceAll(backup.ownerRef,owner);
  };
  const activeId=backup.tables.tu_accounts_v1[0]?.migration_id;
  if(activeId!=null&&!frames.some(frame=>frame.id===activeId))throw Error('invalid-response');
  if(current.length){
    textParts.push('## 현재 옛 화면 원문');
    for(const doc of current)textParts.push('### '+doc.title,doc.text);
  }
  for(const frame of frames){
    const snapshot=frame.snapshot;
    if(!record(snapshot)||!record(snapshot.account)||!record(snapshot.account.space)||!record(snapshot.account.space.text))throw Error('invalid-response');
    const text=snapshot.account.space.text;
    if(!Array.isArray(text.documents)||!Array.isArray(text.flows))throw Error('invalid-response');
    const docs=[...text.documents,...text.flows];
    if(!docs.length)continue;
    textParts.push('## 옮기기 전 원문'+(frames.length>1?' · '+restoreText(frame.committed_at):''));
    for(const doc of docs){
      if(!record(doc)||!Array.isArray(doc.lines))throw Error('invalid-response');
      textParts.push('### '+restoreText(doc.title),doc.lines.map(line=>restoreText(record(line)?line.text:null)).join('\n'));
    }
  }
  const open=reviews.filter(row=>row.state==='open');
  if(open.length)textParts.push('## 확인할 것',...open.map(row=>restoreText(row.raw)));
  if(local.length)textParts.push('## 이 기기에 남은 원문',...local.map(r=>r.text));
  return textParts.join('\n\n')+'\n';
}
type TextFile={document:BackupDocument|FlowBackupDocument;rows:TuRows;local:LocalText[];today:string;owner:string;call:ErasureCall;proof?:string};
async function downloadAccountText({document,rows,local,today,owner,call,proof}:TextFile,signal:AbortSignal,check:()=>void){
  const source={rows,scope:{kind:'all' as const},today};
  const result=await runMigrationWork({kind:'export',owner,source,format:'text',omit:false},signal);
  check();if(result.format!=='text')throw Error('invalid-response');
  const reply=await call(proof?{kind:'text',proof}:{kind:'text'},signal);check();
  const current=currentLegacyText(reply,owner,document);
  downloadText('FlowMe-'+today+'.txt',erasureText(result.text,local,document,owner,current));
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
      const document=await receiveBackupDocument(backup,control.signal,owner);check();
      if(document.state!==state)throw Error('changed');
      const t=document.tables;
      const rows:unknown=JSON.parse(JSON.stringify({tasks:t.tu_tasks_v1,folders:t.tu_folders_v1,dayRecords:t.tu_day_records_v1,
        dayMemos:t.tu_day_memos_v1,repeats:t.tu_repeats_v1,occurrences:t.tu_occurrences_v1}).replaceAll(document.ownerRef,owner));
      if(!isTuRows(rows))throw Error('invalid-response');
      const local=await readReturnedRecovery(owner,id=>openTuDb(id,window.indexedDB),window.localStorage,liveText?.());check();
      if(local.incomplete)throw Error('device-incomplete');
      await downloadAccountText({document,rows,local:local.entries,today:localToday(),owner,call},control.signal,check);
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
        const rows={folders:[...store.getFolders()],tasks,repeats:[...store.getRepeats()],occurrences:[...store.getOccurrences()],dayMemos:[...store.getDayMemos()],dayRecords:tasks.flatMap(t=>[...store.getDayRecords(t.id)])};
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
      <><p>할 일 {ready.info.counts.tasks}개 · 폴더 {ready.info.counts.folders}개 · 반복 {ready.info.counts.repeats}개 · 그날 메모 {ready.info.counts.dayMemos}개 · 공개 Flow {ready.info.counts.publishedFlows}개 · 예전 글 {ready.info.counts.legacyDocuments}개</p>
        <ConfirmationWord value={confirm} set={setConfirm} busy={store.readOnly} submit={erase} label="내 계정 영구 삭제"/>
        <button type="button" onClick={()=>{setReady(null);setConfirm('');}}>다시 내보내기</button></>}
    {error&&<p role="alert">{error}</p>}</DailyDialog>;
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

