'use client';
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuRepeat, TuOccurrence } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { addDays, isTuDate, localToday, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { newBatchId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { detachOccurrence, getDraft, occurrenceOf, remainingEnd, setOccurrence, shiftedRule, splitSeries, stopSeries } from '../../../../lib/flow/task-unit/repeat/commands';
import { nextOccurrence, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { describeOccurrence, projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { RuleEditor, RepeatDialog } from './RuleEditor';
import styles from './Repeat.module.css';

type Edit='menu'|'title'|'date'|'time'|'progress'|'rule'|'stop'|'delete';
type Scope='title'|'date'|'time';
type RowProps={store:TuStore;repeat:TuRepeat;day:string;occurrence?:TuOccurrence;today?:string};
export function RepeatOccurrenceRow({store,repeat,day,occurrence,today=localToday()}:RowProps){
  const [edit,setEdit]=useState<Edit|null>(null),[scope,setScope]=useState<Scope|null>(null);
  const [value,setValue]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  const view=describeOccurrence(repeat,day,occurrence,today);
  const close=()=>{if(!lock.current){setEdit(null);setScope(null);setError('');}};
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{await action();setScope(null);setEdit(null);}catch(e){setError(e instanceof Error?e.message:'변경을 저장하지 못했습니다.');}
    finally{lock.current=false;setBusy(false);}
  }
  function open(kind:Edit){
    setEdit(kind);setError('');setScope(null);
    if(kind==='title')setValue(view.title);
    if(kind==='time')setValue(view.time?.slice(0,5)??'');
    if(kind==='date')setValue(day);
    if(kind==='progress')setValue(String(view.percent));
  }
  function saveEdit(){
    if(edit==='progress'){
      const percent=Number(value);if(value===''||!Number.isInteger(percent)||percent<0||percent>100)return;
      void run(()=>setOccurrence(store,repeat,day,{percent,status:percent===100?'done':'open'}));return;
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
      return setOccurrence(store,repeat,day,scope==='title'?{title_snapshot:value}:{time:value||null});
    });
  }
  const pastRule=Boolean(repeat.deleted_at || repeat.stopped_on && day>=repeat.stopped_on);
  const options:[Edit,string][]=[['title','제목 고치기'],['date','날짜 옮기기'],...(view.unit==='day'?[['time','시간 바꾸기'] as [Edit,string]]:[]),
    ['progress','진행률'],...(!pastRule?[['rule','반복 바꾸기'],['stop','반복 그만두기'],['delete','반복 지우기']] as [Edit,string][]:[])];
  const disabled=store.readOnly||busy;
  const status=view.status==='missed'?'하지 않음':view.status==='skipped'?'이번은 안 함':view.percent && view.percent<100?view.percent+'%':'';
  const editName=options.find(([key])=>key===edit)?.[1]??'반복 할 일';
  return <div className={styles.occ} data-tu-repeat={repeat.id} data-tu-occ-day={day} data-tu-occ-status={view.status}>
    <div className={styles.line}>
      <button type="button" className={styles.mark} aria-label={view.status==='done'?'끝냄 취소':'끝냄'} aria-pressed={view.status==='done'} disabled={disabled}
        onClick={()=>void run(()=>setOccurrence(store,repeat,day,{status:view.status==='done'?'open':'done',percent:view.status==='done'?0:100}))}>{view.status==='done'?'✓':''}</button>
      <button type="button" className={styles.title} disabled={disabled} onClick={()=>open('title')}>{view.title}</button>
      {view.time && <button className={styles.tag} type="button" disabled={disabled} onClick={()=>open('time')}>{view.time.slice(0,5)}</button>}
      <span className={styles.tag}>반복</span>{Boolean(status) && <span className={styles.tag}>{status}</span>}
      <button className={styles.more} type="button" aria-label="반복 할 일 메뉴" disabled={disabled} onClick={()=>open('menu')}>…</button>
    </div>
    {Boolean(repeat.checklist.length) && <ul className={styles.children}>{repeat.checklist.map(item=><li key={item.id}><label>
      <input type="checkbox" checked={view.doneIds.includes(item.id)} disabled={disabled} onChange={e=>{
        const done=e.currentTarget.checked;void run(()=>setOccurrence(store,repeat,day,{item:{id:item.id,done}}));
      }}/>{item.title}</label></li>)}</ul>}
    {(occurrence?occurrence.memo:repeat.memo) && <p className={styles.memo}>{occurrence?occurrence.memo:repeat.memo}</p>}
    {edit==='menu' && <RepeatDialog title="반복 할 일" close={close}><div className={styles.menu}>
      {options.map(([key,name])=><button key={key} type="button" disabled={disabled} onClick={()=>open(key)}>{name}</button>)}
      <button disabled={disabled} type="button" onClick={()=>void run(()=>setOccurrence(store,repeat,day,{status:view.status==='skipped'?'open':'skipped',percent:0}))}>
        {view.status==='skipped'?'다시 하기':'이번은 안 함'}</button>
    </div></RepeatDialog>}
    {edit==='rule' && <RuleEditor draft={{...getDraft(repeat),start_date:day,ends:remainingEnd(repeat,day)}} minDay={day}
      save={draft=>splitSeries(store,repeat,day,draft)} close={close}/>}
    {(edit==='title'||edit==='time'||edit==='date'||edit==='progress') && <RepeatDialog title={editName} close={close}>
      <form onSubmit={e=>{e.preventDefault();saveEdit();}}><label>{editName}<input type={edit==='title'?'text':edit==='progress'?'number':edit}
        min={edit==='progress'?0:undefined} max={edit==='progress'?100:undefined} required={edit!=='time'} value={value} onChange={e=>setValue(e.target.value)}/></label>
        {error && <p role="alert">{error}</p>}<footer><button type="button" onClick={close}>취소</button><button type="submit" disabled={disabled}>저장</button></footer></form>
    </RepeatDialog>}
    {scope && <RepeatDialog title="어느 회차를 바꿀까요?" close={close}><div className={styles.menu}>
      <button type="button" disabled={disabled} onClick={()=>scoped(false)}>이번만</button>
      {!pastRule && <button type="button" disabled={disabled} onClick={()=>scoped(true)}>이번부터 앞으로 모두</button>}
      <button type="button" disabled={busy} onClick={close}>취소</button>{error && <p role="alert">{error}</p>}
    </div></RepeatDialog>}
    {(edit==='stop'||edit==='delete') && <RepeatDialog title={editName} close={close}><p>지난 회차의 기록은 남습니다.</p><footer>
      <button type="button" onClick={close}>취소</button><button type="button" disabled={disabled} onClick={()=>void run(()=>edit==='stop'?stopSeries(store,repeat,day,today):
        store.commitOps([{kind:'repeat.delete',id:repeat.id,at:Date.now(),opId:newOpId(),deleteBatch:newBatchId(),base:repeat.seq}]))}>{editName}</button>
      </footer>{error && <p role="alert">{error}</p>}</RepeatDialog>}
    {!edit && !scope && error && <p role="alert">{error}</p>}
  </div>;
}

type ListProps={store:TuStore;from:string;to:string;unit?:TuUnit;folderId?:string|null;repeatId?:string;today?:string};
export function RepeatList({store,from,to,unit,folderId,repeatId,today=localToday()}:ListProps){
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const rows=useMemo(()=>projectRepeats(repeats.filter(r=>(folderId===undefined||r.folder_id===folderId) && (!repeatId||r.id===repeatId) && (!unit||repeatUnit(r.rule)===unit)),
    occurrences,from,to,today),[repeats,occurrences,from,to,unit,folderId,repeatId,today]);
  return <>{rows.map(r=><RepeatOccurrenceRow key={r.repeat.id+r.day} store={store} repeat={r.repeat} day={r.day} occurrence={r.occurrence} today={today}/>)}</>;
}

export function FolderRepeats({store,folderId,today=localToday()}:{store:TuStore;folderId:string|null;today?:string}){
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const [editing,setEditing]=useState<{repeat:TuRepeat;day:string}|null>(null);
  const rows=useMemo(()=>repeats.flatMap(repeat=>{
    if(repeat.folder_id!==folderId || repeat.deleted_at || repeat.stopped_on && repeat.stopped_on<=today)return [];
    const unit=repeatUnit(repeat.rule),from=unit==='week'?startOfWeek(today):unit==='month'?today.slice(0,8)+'01':today;
    let day=nextOccurrence(repeat,from);
    const detached=new Set(occurrences.filter(o=>o.repeat_id===repeat.id && !o.deleted_at && o.status==='detached').map(o=>o.day));
    while(day && detached.has(day))day=day==='9999-12-31'?null:nextOccurrence(repeat,addDays(day,1));
    return day?[{repeat,day}]:[];
  }),[repeats,occurrences,folderId,today]);
  return <>{rows.map(({repeat,day})=><section key={repeat.id} className={styles.folder}><h3>
    <button type="button" disabled={store.readOnly} onClick={()=>setEditing({repeat,day})}>{ruleLabel(repeat.rule)}</button></h3>
    <RepeatOccurrenceRow store={store} repeat={repeat} occurrence={occurrenceOf(store,repeat.id,day)} day={day} today={today}/></section>)}
    {editing && <RuleEditor draft={{...getDraft(editing.repeat),start_date:editing.day,ends:remainingEnd(editing.repeat,editing.day)}} minDay={editing.day}
      save={row=>splitSeries(store,editing.repeat,editing.day,row)} close={()=>setEditing(null)}/>}</>;
}
