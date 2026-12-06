import {useCallback,useEffect,useState,useSyncExternalStore} from 'react';
import {isValidRecordValues} from '../../../../lib/flow/task-unit/model/record-extra';
import type {TuHeldCommand,TuStore} from '../../../../lib/flow/task-unit/model/store-port';
import type {NoteOp} from '../../../../lib/flow/task-unit/model/stage3';
import styles from './SaveSheet.module.css';
import {usePreview} from './preview-context';
import {useHeldNoteEditAccess} from './held-note-edit-access';

/** 자세히·옮기기 v1 (10): what a held note is called — a day's 기록 for preview accounts, 메모 as before for the others. */
const noteWord=(preview:boolean)=>preview?'기록':'메모';

type Props={store:TuStore;command:TuHeldCommand;text:string;copy:(text:string)=>Promise<boolean>;oldest:boolean;
  onDraftChange?:(cmdId:string,text:string|null)=>void};
type NoteConflictProps = Pick<Props,'store'|'command'|'text'|'onDraftChange'> & {
  op:Extract<NoteOp,{kind:'note.put'|'note.delete'}>;
  locked:boolean;
  setSaving:(saving:boolean)=>void;
  access:ReturnType<typeof useHeldNoteEditAccess>;
};

function NoteConflict({store,command,op,text,locked,setSaving,access,onDraftChange}:NoteConflictProps){
  const w=noteWord(usePreview());
  const read=()=>JSON.stringify(store.getSavedNote(op.target,op.id,op.day));
  const saved=JSON.parse(useSyncExternalStore(store.subscribe,read,read)) as ReturnType<TuStore['getSavedNote']>;
  const [edit,setEdit]=useState<{expected:string|null;text:string}|null>(null);
  const [message,setMessage]=useState('');
  const changed=edit!==null && edit.expected!==saved.expected;
  const next=edit?.text??text;
  const valid=!next || isValidRecordValues({note:next});
  const reviewMessage='저장된 '+w+(w==='기록'?'을':'를')+' 다시 확인해 주세요.';
  useEffect(()=>access.finish,[access.finish]);
  useEffect(()=>{if(locked){setEdit(null);setMessage('');}},[locked]);
  async function save(){
    if(!edit || changed || !valid || locked)return;
    const confirm=!next || next===text;
    if(confirm && !window.confirm(next?'먼저 저장된 '+w+(w==='기록'?'을':'를')+' 이 글로 덮어쓸까요?':'먼저 저장된 '+w+(w==='기록'?'을':'를')+' 지울까요?'))return;
    const draft=edit;
    setSaving(true);setEdit(null);setMessage('');
    try {
      await store.resolveHeldNote(command.cmdId,{expected:draft.expected,text:next,confirmed:confirm});
      onDraftChange?.(command.cmdId,null);
      access.finish();
    } catch (error) {
      if(error instanceof Error && error.message==='pending-note')access.finish();
      else {
        setEdit(draft);
        setMessage(error instanceof Error && error.message==='note-draft-limit'
          ? '가장 오래된 '+w+(w==='기록'?'을':'를')+' 먼저 복사하고 정리해 주세요.'
          : reviewMessage+' 입력한 글은 여기에 남아 있어요.');
      }
    } finally {
      setSaving(false);
    }
  }
  const primarySave=!!next && next!==text && !changed && valid;
  return <>
    <div className={styles.heldBlock} data-tu-held-block="saved">
      <strong className={styles.heldLabel}>먼저 저장된 {w}</strong>
      <p className={styles.heldSource}>{saved.text||'비어 있음'}</p>
    </div>
    <div className={styles.heldBlock} data-tu-held-block="mine">
      <strong className={styles.heldLabel}>내 글</strong>
      <p className={styles.heldSource}>{text||w+' 지우기'}</p>
    </div>
    {!locked && !command.previousEpoch && !store.readOnly && (edit ? <div className={styles.heldEdit}>
      <label>저장할 {w} <textarea value={edit.text} data-back-original={text} onChange={e=>{
        const value=e.target.value;
        setEdit({...edit,text:value});
        onDraftChange?.(command.cmdId,value && value!==text ? value : null);
      }}/></label>
      {!valid && <p role="status">한 줄에 300자까지 저장할 수 있어요.</p>}
      <div className={styles.heldActions}>
        {changed && <button type="button" className={styles.heldBtnSecondary} data-tu-held-btn="secondary" onClick={()=>setEdit({...edit,expected:saved.expected})}>새로 저장된 {w} 확인</button>}
        <button type="button" className={primarySave?styles.heldBtnPrimary:styles.heldBtnSecondary} data-tu-held-btn={primarySave?'primary':'secondary'} disabled={changed || !valid} onClick={()=>void save()}>{!next?w+' 지우기':next===text?'이 글로 덮어쓰기':'저장'}</button>
      </div>
    </div>:!command.superseded?.length && <div className={styles.heldActions}><button type="button" className={styles.heldBtnSecondary} data-tu-held-btn="secondary" disabled={access.busyElsewhere} onClick={()=>void access.open(()=>{
      setMessage('');setEdit({expected:saved.expected,text});
    }).catch(()=>setMessage(reviewMessage))}>비교하고 수정</button></div>)}
    {!locked && message && <p role="status">{message}</p>}
  </>;
}

export default function HeldNoteRecovery({store,command,text,copy,oldest,onDraftChange}:Props){
  const op=command.ops[0];
  const w=noteWord(usePreview());
  const access=useHeldNoteEditAccess(store,command);
  const subscribeStatus=useCallback((fn:()=>void)=>store.subscribeStatus?store.subscribeStatus(fn):()=>{},[store]);
  const readPending=()=>store.heldNoteState?.(command.cmdId)??null;
  const pending=useSyncExternalStore(subscribeStatus,readPending,readPending);
  const [saving,setSaving]=useState(false);
  const locked=pending!==null || saving;
  const pendingMode=pending ?? (store.getStatus?.().stopped || (typeof navigator!=='undefined' && navigator.onLine===false) ? 'waiting' : 'sending');
  const [copied,setCopied]=useState(false),[manual,setManual]=useState(false),[error,setError]=useState('');
  useEffect(()=>{if(locked)setError('');},[locked]);
  async function release(){
    if(locked)return;
    try {
      await access.run(async()=>{
        if(window.confirm('이 기기에 보관한 변경을 정리할까요?')){
          await store.discardHeld(command.cmdId,copied?text:undefined);
          onDraftChange?.(command.cmdId,null);
        }
      });
    } catch {setError('정리하지 못했어요. 가장 오래된 글부터 복사해 주세요.');}
  }
  return <div className={styles.held} data-tu-held-note="">
    <div className={styles.heldHead} data-tu-held-head="">
      <strong>{op.kind==='note.undo'?'되돌리지 못한 '+w:'저장 못 한 '+w}</strong>
      {'day' in op && <span className={styles.heldDate}>{op.day}</span>}
    </div>
    {command.copyBeforeDiscard?<><p>최근 10개보다 오래된 글이에요. 가장 오래된 글부터 복사한 뒤 정리할 수 있어요.</p>
      <div className={styles.heldBlock} data-tu-held-block="mine">
        <strong className={styles.heldLabel}>내 글</strong>
        <p className={styles.heldSource}>{text||w+' 지우기'}</p>
      </div></>
      :op.kind==='note.put'||op.kind==='note.delete'?<NoteConflict {...{store,command,op,text,locked,setSaving,access,onDraftChange}}/>:
      <><div className={styles.heldBlock} data-tu-held-block="mine">
          <strong className={styles.heldLabel}>내 글</strong>
          <p className={styles.heldSource}>{text||'빈 '+w}</p>
        </div>
        {op.kind==='note.undo' && !command.previousEpoch && !command.superseded?.length && <div className={styles.heldActions}><button type="button" className={styles.heldBtnSecondary} data-tu-held-btn="secondary" disabled={store.readOnly}
          onClick={()=>void store.retryHeld(command.cmdId).catch(()=>setError('되돌리기를 다시 보내지 못했어요.'))}>다시 시도</button></div>}</>}
    {locked && <p role="status" data-tu-held-pending={pendingMode}>{pendingMode==='sending'?'보내는 중이에요':'연결되면 보내요'}</p>}
    <div className={styles.heldActions}>
      <button type="button" className={styles.heldBtnSecondary} data-tu-held-btn="secondary" onClick={async()=>{
        if(!command.copyBeforeDiscard){await copy(text);return;}
        try{await navigator.clipboard.writeText(text);setCopied(true);}catch{setManual(true);}
      }}>글로 복사</button>
      {!locked && <button type="button" className={styles.heldBtnSecondary} data-tu-held-btn="secondary" disabled={store.readOnly || access.busyElsewhere || !!command.copyBeforeDiscard && (!oldest || !copied)}
        onClick={()=>void release()}>{command.copyBeforeDiscard?'복사한 원문 정리':'이 변경 버리기'}</button>}
    </div>
    {manual && <textarea aria-label="복사할 원문" value={text} readOnly autoFocus onFocus={e=>e.target.select()}
      onCopy={e=>{e.clipboardData.setData('text/plain',text);e.preventDefault();setCopied(true);}}/>}
    {!locked && error && <p role="status">{error}</p>}
  </div>;
}
