import {useState,useSyncExternalStore} from 'react';
import {isValidRecordValues,recordNoteLine} from '../../../../lib/flow/task-unit/model/record-extra';
import type {TuHeldCommand,TuStore} from '../../../../lib/flow/task-unit/model/store-port';
import type {NoteOp} from '../../../../lib/flow/task-unit/model/stage3';
import styles from './TuToday.module.css';
import {usePreview} from './preview-context';

/** 자세히·옮기기 v1 (10): what a held note is called — a day's 기록 for preview accounts, 메모 as before for the others. */
const noteWord=(preview:boolean)=>preview?'기록':'메모';

type Props={store:TuStore;command:TuHeldCommand;text:string;copy:(text:string)=>Promise<boolean>;oldest:boolean};

function NoteConflict({store,command,op,text}:{store:TuStore;command:TuHeldCommand;op:Extract<NoteOp,{kind:'note.put'|'note.delete'}>;text:string}){
  const w=noteWord(usePreview());
  const read=()=>JSON.stringify(store.getSavedNote(op.target,op.id,op.day));
  const saved=JSON.parse(useSyncExternalStore(store.subscribe,read,read)) as ReturnType<TuStore['getSavedNote']>;
  const [edit,setEdit]=useState<{expected:string|null;text:string}|null>(null);
  const [sending,setSending]=useState(false);
  const [message,setMessage]=useState('');
  const changed=edit!==null && edit.expected!==saved.expected;
  const next=edit?.text??text;
  const valid=!next || isValidRecordValues({note:next});
  const canResend=!command.previousEpoch && !command.copyBeforeDiscard && !command.superseded?.length &&
    command.reason!=='legacy-note' && command.ops.length===1 && op.kind==='note.put' &&
    isValidRecordValues(op.values,{allowNull:false}) && Object.keys(op.values).length>0 &&
    typeof store.resendHeldNote==='function';
  const sentDisplay=op.kind==='note.put' ? (recordNoteLine(op.values)||text||w+' 지우기') : (text||w+' 지우기');
  async function resend(){
    if(!canResend || sending || !store.resendHeldNote)return;
    setSending(true);setMessage('');
    try {
      await store.resendHeldNote(command.cmdId);
      const still=store.getHeld().find(h=>h.cmdId===command.cmdId);
      if(!still)setMessage('저장됨');
      else if(still.reason==='kept-other')setMessage('먼저 저장된 '+w+(w==='기록'?'이':'가')+' 바뀌었어요. 비교하고 수정해 주세요.');
      else if(still.reason==='shape')setMessage('다시 보내지 못했어요. 원문은 그대로 남아 있어요.');
      else setMessage('다시 보내는 중이에요. 결과를 확인하고 있어요.');
    } catch {
      setMessage('다시 보내지 못했어요. 원문은 그대로 남아 있어요.');
    } finally {setSending(false);}
  }
  async function save(){
    if(!edit || changed || !valid || sending)return;
    const confirm=!next || next===text;
    if(confirm && !window.confirm(next?'먼저 저장된 '+w+(w==='기록'?'을':'를')+' 이 글로 덮어쓸까요?':'먼저 저장된 '+w+(w==='기록'?'을':'를')+' 지울까요?'))return;
    setSending(true);
    try {
      await store.resolveHeldNote(command.cmdId,{expected:edit.expected,text:next,confirmed:confirm});
      setEdit(null);
      const still=store.getHeld().find(h=>h.cmdId===command.cmdId);
      setMessage(still?'저장 요청을 보관했어요.':'저장됨');
    } catch (error) {setMessage(error instanceof Error && error.message==='note-draft-limit'
      ? '가장 오래된 '+w+(w==='기록'?'을':'를')+' 먼저 복사하고 정리해 주세요.'
      : '저장된 '+w+(w==='기록'?'을':'를')+' 다시 확인해 주세요. 입력한 글은 여기에 남아 있어요.');}
    finally {setSending(false);}
  }
  return <>
    <strong>먼저 저장된 {w}</strong><p className={styles.heldSource}>{saved.text||'비어 있음'}</p>
    <strong>내가 보낸 내용</strong><p className={styles.heldSource}>{sentDisplay}</p>
    {!command.previousEpoch && !store.readOnly && (edit ? <>
      <label>저장할 {w} <textarea value={edit.text} onChange={e=>setEdit({...edit,text:e.target.value})}/></label>
      {!valid && <p role="status">한 줄에 300자까지 저장할 수 있어요.</p>}
      {changed && <button type="button" onClick={()=>setEdit({...edit,expected:saved.expected})}>새로 저장된 {w} 확인</button>}
      <button type="button" disabled={changed || !valid || sending} onClick={()=>void save()}>{!next?w+' 지우기':next===text?'이 글로 덮어쓰기':'저장'}</button>
    </>:<>
      {canResend && <button type="button" disabled={sending} data-tu-resend-note="" onClick={()=>void resend()}>{sending?'다시 보내는 중...':'이 기록 다시 보내기'}</button>}
      <button type="button" disabled={sending} onClick={()=>{setMessage('');setEdit({expected:saved.expected,text});}}>비교하고 수정</button>
    </>)}
    {message && <p role="status">{message}</p>}
  </>;
}

export default function HeldNoteRecovery({store,command,text,copy,oldest}:Props){
  const op=command.ops[0];
  const w=noteWord(usePreview());
  const [copied,setCopied]=useState(false),[manual,setManual]=useState(false),[error,setError]=useState('');
  async function release(){
    if(!window.confirm('이 기기에 보관한 변경을 정리할까요?'))return;
    try {await store.discardHeld(command.cmdId,copied?text:undefined);} catch {setError('정리하지 못했어요. 가장 오래된 글부터 복사해 주세요.');}
  }
  return <div className={styles.held}>
    <strong>{op.kind==='note.undo'?'되돌리지 못한 '+w:'저장 못 한 '+w}</strong> {'day' in op && op.day}
    {command.copyBeforeDiscard?<><p>최근 10개보다 오래된 글이에요. 가장 오래된 글부터 복사한 뒤 정리할 수 있어요.</p>
      <p className={styles.heldSource}>{text||w+' 지우기'}</p></>
      :op.kind==='note.put'||op.kind==='note.delete'?<NoteConflict {...{store,command,op,text}}/>:
      <><p className={styles.heldSource}>{text||'빈 '+w}</p>
        {op.kind==='note.undo' && !command.previousEpoch && !command.superseded?.length && <button type="button" disabled={store.readOnly}
          onClick={()=>void store.retryHeld(command.cmdId).catch(()=>setError('되돌리기를 다시 보내지 못했어요.'))}>다시 시도</button>}</>}
    <button type="button" onClick={async()=>{
      if(!command.copyBeforeDiscard){await copy(text);return;}
      try{await navigator.clipboard.writeText(text);setCopied(true);}catch{setManual(true);}
    }}>글로 복사</button>
    {manual && <textarea aria-label="복사할 원문" value={text} readOnly autoFocus onFocus={e=>e.target.select()}
      onCopy={e=>{e.clipboardData.setData('text/plain',text);e.preventDefault();setCopied(true);}}/>}
    <button type="button" disabled={store.readOnly || !!command.copyBeforeDiscard && (!oldest || !copied)}
      onClick={()=>void release()}>{command.copyBeforeDiscard?'복사한 원문 정리':'이 변경 버리기'}</button>
    {error && <p role="status">{error}</p>}
  </div>;
}
