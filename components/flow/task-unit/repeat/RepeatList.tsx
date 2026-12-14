'use client';
import { taskActionLabel } from '../line/task-action-label';
import { Fragment, lazy, Suspense, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuRepeat, TuOccurrence } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { addDays, isTuDate, localToday, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { newBatchId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { detachOccurrence, getDraft, remainingEnd, setOccurrence, shiftedRule, splitSeries, stopSeries } from '../../../../lib/flow/task-unit/repeat/commands';
import { intervalSchedule,nextOccurrence, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import {useFlows} from '../flows/FlowContext';
import { useFirstCut } from '../FirstCut';
import { repeatReviewTarget } from '../loopa/MyFlowLine';
import { useReviewEntry } from '../loopa/notes-client';
import {originalWhen} from '../flows/run-model';
import { describeOccurrence, projectRepeats, repeatHistory } from '../../../../lib/flow/task-unit/repeat/projection';
import { roundMemos } from '../../../../lib/flow/task-unit/repeat/memo';
import { repeatEndLine, repeatRecords } from '../../../../lib/flow/task-unit/repeat/stop-day';
import { RuleEditor, RepeatDialog } from './RuleEditor';
import styles from './Repeat.module.css';
import { openOverdue, openRepeatDetail, usePreview, v4Part } from '../today/preview-context';
import { folderRepeatUsable } from '../../../../lib/flow/task-unit/compute/repeat-v12';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';

// repeat-edit v1.1 (preview accounts only): loaded lazily from the shared v4-parts chunk.
const RepeatRowV4 = v4Part('RepeatRowV4');
// 기록 종류 v3 (preview accounts): a repeat with a goal shows its occurrence's number (ring and chip), loaded lazily.
const OccurrenceRecord = lazy(() => import('../today/record/RecordSlots').then(m => ({ default: m.OccurrenceRecord })));
type Edit='menu'|'title'|'date'|'time'|'progress'|'rule'|'stop'|'delete';
type Scope='title'|'date'|'time';
type RowProps={store:TuStore;repeat:TuRepeat;day:string;occurrence?:TuOccurrence;today?:string;projected?:ReturnType<typeof describeOccurrence>;
  /** today-v4 past view: dates change only in 밀린 일; late: this is the repeat's latest missed occurrence (밀림). */
  past?:boolean;late?:boolean;
  /** Today inline mode (preview only): show a small ↻ mark instead of the full "반복" badge. */
  folderTag?:React.ReactNode; compactMark?:boolean; todayList?:boolean};
export function RepeatOccurrenceRow(props:RowProps){
  const preview=usePreview();
  if(preview)return <RepeatRowV4 {...props}/>;
  return <LegacyRepeatOccurrenceRow {...props}/>;
}
function LegacyRepeatOccurrenceRow({store,repeat,day,occurrence,today=localToday(),projected,past=false,late=false}:RowProps){
  const preview=false;
  const offerReview=useReviewEntry(),cut=useFirstCut(),flows=useFlows();
  const review=offerReview && repeatReviewTarget(repeat,occurrence,flows?.imports,cut);
  const [edit,setEdit]=useState<Edit|null>(null),[scope,setScope]=useState<Scope|null>(null);
  const [value,setValue]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  // r6 원칙 2 (Codex r5 1): every round editor here (제목·시간·진행률) keeps the round version it opened on and sends it.
  const seen=useRef(0);
  const view=projected??describeOccurrence(intervalSchedule(repeat,store.getOccurrences()),day,occurrence,today);
  const memos=roundMemos(repeat,occurrence);
  const recordUnit=view.unit==='week'||view.unit==='month'?view.unit:'day';
  const goalRow=preview && !!repeat.goal && (view.status==='open'||view.status==='done');
  const close=()=>{if(!lock.current){setEdit(null);setScope(null);setError('');}};
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{await action();setScope(null);setEdit(null);}catch(e){setError(e instanceof Error?e.message:'변경을 저장하지 못했습니다.');}
    finally{lock.current=false;setBusy(false);}
  }
  function open(kind:Edit){
    if(kind==='menu')offerReview?.(null);
    setEdit(kind);setError('');setScope(null);seen.current=seenSeq(occurrence);
    if(kind==='title')setValue(view.title);
    if(kind==='time')setValue(view.time?.slice(0,5)??'');
    if(kind==='date')setValue(day);
    if(kind==='progress')setValue(String(view.percent));
  }
  function saveEdit(){
    if(edit==='progress'){
      const percent=Number(value);if(value===''||!Number.isInteger(percent)||percent<0||percent>100)return;
      void run(()=>setOccurrence(store,repeat,day,{percent,status:percent===100?'done':'open'},seen.current));return;
    }
    if(edit!=='title' && edit!=='time' && edit!=='date')return;
    if(edit==='title' && !value.trim()){setError('제목을 적어 주세요.');return;}
    if(edit==='date' && !isTuDate(value)){setError('날짜를 골라 주세요.');return;}
    if(edit==='date'&&value===day ||edit==='time'&&value===(view.time?.slice(0,5)??'') ||edit==='title'&&value===view.title){close();return;}
    setScope(edit);setEdit(null);setError('');
  }
  function scoped(forward:boolean){
    if(!scope)return;
    void run(()=>{
      if(forward){
        const draft={...getDraft(repeat),start_date:scope==='date'?value:day,ends:remainingEnd(repeat,day)};
        if(scope==='title')draft.title=value;
        if(scope==='time')draft.time=value||null;
        if(scope==='date')draft.rule=shiftedRule(repeat.rule,day,value);
        return splitSeries(store,repeat,day,draft);
      }
      if(scope==='date')return detachOccurrence(store,repeat,day,{do_unit:'day',do_date:value,do_time:view.time},occurrence);
      return setOccurrence(store,repeat,day,scope==='title'?{title_snapshot:value}:{time:value||null},seen.current);
    });
  }
  const pastRule=Boolean(repeat.deleted_at || repeat.stopped_on && day>=repeat.stopped_on);
  const options:[Edit,string][]=preview?[
    // today-v4 (V12-6 for repeats): 자세히 first — a repeat's details are its editor, from this occurrence on.
    // Past view too (Codex P2 on 74549ac3): 자세히 first, the same as on 오늘; only 옮기기 is left out there.
    ...(!pastRule?[['rule','자세히'] as [Edit,string]]:[]),['title','제목 고치기'],...(!past?[['date','옮기기'] as [Edit,string]]:[]),
    ...(view.unit==='day'?[['time','시간 바꾸기'] as [Edit,string]]:[]),...(repeat.goal?[]:[['progress','진행률'] as [Edit,string]]),
    ...(!pastRule?[['stop','반복 그만두기'],['delete','반복 지우기']] as [Edit,string][]:[])]:
    [['title','제목 고치기'],['date','옮기기'],...(view.unit==='day'?[['time','시간 바꾸기'] as [Edit,string]]:[]),
    ['progress','진행률'],...(!pastRule?[['rule','반복 바꾸기'],['stop','반복 그만두기'],['delete','반복 지우기']] as [Edit,string][]:[])];
  const disabled=store.readOnly||busy;
  const status=view.status==='missed'?'하지 않음':view.status==='skipped'?'이번은 안 함':!goalRow && view.percent && view.percent<100?view.percent+'%':'';
  const editName=options.find(([key])=>key===edit)?.[1]??'반복 할 일';
  const mark=<button type="button" className={styles.mark} data-record-wait={goalRow?'o'+repeat.id+'/'+day:undefined} data-tu-check="" aria-label={taskActionLabel(view.title, view.status === 'done' ? '끝냄 취소' : '끝내기')} aria-pressed={view.status==='done'} disabled={disabled}
    onClick={()=>void run(async()=>{
      const done=view.status!=='done';
      await setOccurrence(store,repeat,day,{status:done?'done':'open',percent:done?100:0});
      if(done && repeat.folder_id)offerReview?.({target:'repeat',id:repeat.id,day,open:false});
    })}>{view.status==='done'?'✓':''}</button>;
  return <div className={styles.occ} data-tu-repeat={repeat.id} data-tu-occ-day={day} data-tu-occ-status={view.status}>
    <div className={styles.line}>
      {goalRow?<Suspense fallback={mark}><OccurrenceRecord part="ring" store={store} repeat={repeat} day={day} occurrence={occurrence} unit={recordUnit} today={today} disabled={disabled}/></Suspense>:mark}
      <button type="button" className={styles.title} disabled={disabled} onClick={()=>open('title')}>{view.title}</button>
      {view.time && <button className={styles.tag} type="button" disabled={disabled} onClick={()=>open('time')}>{view.time.slice(0,5)}</button>}
      <span className={styles.tag}>반복</span>{Boolean(status) && <span className={styles.tag}>{status}</span>}
      {goalRow && <Suspense fallback={null}><OccurrenceRecord part="chip" store={store} repeat={repeat} day={day} occurrence={occurrence} unit={recordUnit} today={today} disabled={disabled}/></Suspense>}
      {preview && late && <span className={styles.tag} data-v4-late="">밀림</span>}
      <button className={styles.more} type="button" data-tu-repeat-menu="" aria-label={taskActionLabel(view.title, '반복 할 일 메뉴')} disabled={disabled} onClick={()=>open('menu')}>…</button>
    </div>
    {Boolean(repeat.checklist.length) && <ul className={styles.children}>{repeat.checklist.map(item=><li key={item.id}><label>
      <input type="checkbox" checked={view.doneIds.includes(item.id)} disabled={disabled} onChange={e=>{
        const done=e.currentTarget.checked;void run(()=>setOccurrence(store,repeat,day,{item:{id:item.id,done}}));
      }}/>{item.title}</label></li>)}</ul>}
    {/* 답 8 (12/1): the series memo for every round, then this round's own memo under it. */}
    {memos.all && <p className={styles.memo}>{memos.all}</p>}
    {memos.once && <p className={styles.memo} data-tu-repeat-memo-once="">이번만 · {memos.once}</p>}
    {edit==='menu' && <RepeatDialog title="반복 할 일" close={close}><div className={styles.menu}>
      {review && <button type="button" disabled={disabled} onClick={()=>{close();offerReview({...review,open:true});}}>후기 쓰기</button>}
      {/* Past view: 자세히 first, then the note that sends date changes to 밀린 일 (the same order as other past rows). */}
      {options.map(([key,name],i)=><Fragment key={key}><button type="button" disabled={disabled} onClick={()=>open(key)}>{name}</button>
        {preview && past && i===0 && <p data-v4-past-note="">날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={()=>{close();openOverdue();}}>밀린 일 열기 ›</button></p>}</Fragment>)}
      <button disabled={disabled} type="button" onClick={()=>void run(()=>setOccurrence(store,repeat,day,{status:view.status==='skipped'?'open':'skipped',percent:0}))}>
        {view.status==='skipped'?'다시 하기':'이번은 안 함'}</button>
    </div></RepeatDialog>}
    {edit==='rule' && <RuleEditor draft={{...getDraft(repeat),start_date:day,ends:remainingEnd(repeat,day)}} minDay={day} forwardEdit
      sourceSeries={{repeat,occurrences:store.getOccurrences()}}
      save={draft=>splitSeries(store,repeat,day,draft)} close={close}/>}
    {(edit==='title'||edit==='time'||edit==='date'||edit==='progress') && <RepeatDialog title={editName} close={close}>
      <form onSubmit={e=>{e.preventDefault();saveEdit();}}><label>{editName}<input type={edit==='title'?'text':edit==='progress'?'number':edit}
        min={edit==='progress'?0:undefined} max={edit==='progress'?100:undefined} required={edit!=='time'} value={value} onChange={e=>setValue(e.target.value)}/></label>
        {error && <p role="alert">{error}</p>}<footer><button type="button" onClick={close}>취소</button><button type="submit" disabled={disabled}>저장</button></footer></form>
    </RepeatDialog>}
    {scope && <RepeatDialog title="반복 할 일 고치기" close={close}><div className={styles.menu}>
      <button type="button" disabled={disabled} onClick={()=>scoped(false)}>이번만</button>
      {!pastRule && <button type="button" disabled={disabled} onClick={()=>scoped(true)}>이번부터 앞으로 모두</button>}
      <button type="button" disabled={busy} onClick={close}>취소</button>{error && <p role="alert">{error}</p>}
    </div></RepeatDialog>}
    {(edit==='stop'||edit==='delete') && <RepeatDialog title={editName} close={close}><p>{repeatEndLine(edit,
      repeatRecords(repeat.id,store.getOccurrences(),store.getRecordNotes(),today,store.getTimeBlocks?.()??[]),day>today?day:today,today,repeat.start_date)}</p><footer>
      <button type="button" onClick={close}>취소</button><button type="button" disabled={disabled} onClick={()=>void run(()=>edit==='stop'?stopSeries(store,repeat,day,today):
        store.commitOps([{kind:'repeat.delete',id:repeat.id,at:Date.now(),opId:newOpId(),deleteBatch:newBatchId(),base:repeat.seq}]))}>{editName}</button>
      </footer>{error && <p role="alert">{error}</p>}</RepeatDialog>}
    {!edit && !scope && error && <p role="alert">{error}</p>}
  </div>;
}

type ListProps={store:TuStore;omitFolders?:ReadonlyMap<string,unknown>;hiddenFolders?:ReadonlySet<string>;from:string;to:string;unit?:TuUnit;folderId?:string|null;repeatId?:string;today?:string};
export function RepeatList({store,from,to,unit,folderId,repeatId,hiddenFolders,omitFolders,today=localToday()}:ListProps){
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const rows=useMemo(()=>projectRepeats(omitFolders?.size?repeats.filter(r=>!r.folder_id||!omitFolders.has(r.folder_id)):repeats,occurrences,from,to,today).filter(r=>(r.status!=='open'||!r.repeat.folder_id||!hiddenFolders?.has(r.repeat.folder_id))&&(folderId===undefined||r.repeat.folder_id===folderId) &&
    (!repeatId||r.repeat.id===repeatId) && (!unit||r.unit===unit)),[repeats,occurrences,from,to,unit,folderId,repeatId,today,hiddenFolders,omitFolders]);
  return <>{rows.map(r=><RepeatOccurrenceRow key={r.repeat.id+r.day} store={store} repeat={r.repeat} day={r.day} occurrence={r.occurrence} today={today} projected={r}/>)}</>;
}

export function FolderRepeats({store,folderId,today=localToday()}:{store:TuStore;folderId:string|null;today?:string}){
  const preview=usePreview();
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const flows=useFlows(),run=flows?.imports.find(i=>i.folderId===folderId&&!i.undone);
  const [editing,setEditing]=useState<{repeat:TuRepeat;day:string}|null>(null);
  const rows=useMemo(()=>{
    const history=repeatHistory(repeats,occurrences,today);
    const cards=new Map<string,{rule:TuRepeat;row:ReturnType<typeof history.owner>;active:boolean}>();
    for(const rule of repeats){
      if(rule.folder_id!==folderId || rule.deleted_at)continue;
      const unit=repeatUnit(rule.rule),from=unit==='week'?startOfWeek(today):unit==='month'?today.slice(0,8)+'01':today;
      const active=!rule.stopped_on || rule.stopped_on>today;
      const schedule=history.schedule(rule);
      let day=active?nextOccurrence(schedule,from):history.byRule.get(rule.id)?.has(from)?from:null;
      while(day){
        const row=history.owner(rule,day);
        // today-v4: after a tick the card moves on to the next open occurrence (never a detached one).
        if(folderRepeatUsable(row.occurrence?.status,preview)){
          const key=row.repeat.id+'|'+day;
          if(row.repeat.folder_id===folderId && (active || !cards.has(key)))cards.set(key,{rule,row,active});
          break;
        }
        day=active && day<'9999-12-31'?nextOccurrence(schedule,addDays(day,1)):null;
      }
    }
    return [...cards.values()];
  },[repeats,occurrences,folderId,today,preview]);
  function sourceWhen(id:string){const item=run?.items.find(i=>i.id===id);const step=item&&run?.flow.steps.find(s=>s.id===item.stepId);return step?'원래 '+originalWhen(step.when):'';}
  return <>{rows.map(({rule,row,active})=><section key={row.repeat.id+'|'+row.day} className={styles.folder} data-tu-repeat-card={preview?'':undefined}>{sourceWhen(rule.id)&&<small>{sourceWhen(rule.id)}</small>}<h3>
    <button type="button" disabled={store.readOnly || !active} onClick={()=>{if(preview)openRepeatDetail({repeatId:rule.id,day:row.day});else setEditing({repeat:rule,day:row.day});}}>{ruleLabel(rule.rule)}</button></h3>
    <RepeatOccurrenceRow store={store} {...row} today={today}/></section>)}
    {!preview && editing && <RuleEditor draft={{...getDraft(editing.repeat),start_date:editing.day,ends:remainingEnd(editing.repeat,editing.day)}} minDay={editing.day} forwardEdit
      sourceSeries={{repeat:editing.repeat,occurrences}}
      save={row=>splitSeries(store,editing.repeat,editing.day,row)} close={()=>setEditing(null)}/>}</>;
}
