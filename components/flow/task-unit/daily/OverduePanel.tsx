import { useWorkspaceTasks } from '../use-workspace-tasks';
import { useCallback,useMemo, useRef,useState, useSyncExternalStore } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { nextOverdueWhen, overdueItem, overdueList, overdueMoveOps, type OverdueItem } from '../../../../lib/flow/task-unit/compute/overdue';
import { groupTitle, shortDay } from '../../../../lib/flow/task-unit/compute/workspace';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuCommandUndoTarget,TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { detachOps } from '../../../../lib/flow/task-unit/repeat/commands';
import { repeatUnit } from '../../../../lib/flow/task-unit/repeat/engine';
import { missedRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { DateSheet } from '../line/DateSheet';
import {useFlows} from '../flows/FlowContext';
import { similarOpenTask } from '../../../../lib/flow/task-unit/compute/today-v4';
import { bulkMessage, bulkOps, bulkWhen, groupOverdue, needsSkipConfirm, showAllToToday, type BulkAction, type OverdueGroupKey } from '../../../../lib/flow/task-unit/compute/overdue-bulk';
import { usePreview } from '../today/preview-context';
import v4 from '../today/TuTodayV4.module.css';
import styles from './Daily.module.css';

export function useOverdue(store:TuStore,today:string,paused?:ReadonlySet<string>) {
  const tasks=useWorkspaceTasks(store);
  const repeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  return useMemo(()=>{
    const missed:OverdueItem[]=[];
    for(const {repeat,day,occurrence} of missedRepeats(repeats,occurrences,today)){
        if(repeat.folder_id&&paused?.has(repeat.folder_id))continue;
        const item=overdueItem({id:repeat.id,title:occurrence?.title_snapshot??repeat.title,
          do_date:day,do_unit:repeatUnit(repeat.rule),due_date:null,postpone_count:0},today,'repeat');
        if(item)missed.push(item);
    }
    return overdueList(paused?.size?tasks.filter(t=>!t.folder_id||!paused.has(t.folder_id)):tasks,today,missed);
  },[tasks,repeats,occurrences,today,paused]);
}
export function OverduePanel({store,today,model}:{store:TuStore;today:string;model:ReturnType<typeof useOverdue>}) {
  const [older,setOlder]=useState(false),[menu,setMenu]=useState<string|null>(null),[picker,setPicker]=useState<string|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[undo,setUndo]=useState<TuCommandUndoTarget|null>(null);
  // today-v4 (v11): groups opened past their first rows, and the 고르기 selection (null = not selecting).
  const [opened,setOpened]=useState<ReadonlySet<OverdueGroupKey>>(()=>new Set()),[picked,setPicked]=useState<ReadonlySet<string>|null>(null);
  const flows=useFlows();
  const preview=usePreview();
  const lock=useRef(false);
  const subscribe=useCallback((notify:()=>void)=>{
    const rows=store.subscribe(notify),status=store.subscribeStatus(notify);return ()=>{rows();status();};
  },[store]);
  const eligible=()=>!!undo && store.canUndoCommand(undo);
  const canUndo=useSyncExternalStore(subscribe,eligible,eligible);
  function changes(item:OverdueItem,when:TuWhen):TuOp[]{
    if(item.kind==='repeat'){
      const repeat=store.getRepeats().find(row=>row.id===item.id && !row.deleted_at);
      if(!repeat || !item.date)return [];
      return detachOps(store,repeat,item.date,when);
    }
    const row=store.getTask(item.id);
    return row && !row.deleted_at && row.status==='open'?overdueMoveOps(row,when,today):[];
  }
  function timeOf(item:OverdueItem) {
    if(item.kind==='task')return store.getTask(item.id)?.do_time??null;
    const occurrence=store.getOccurrences().find(o=>o.repeat_id===item.id && o.day===item.date && !o.deleted_at);
    return occurrence?occurrence.time:store.getRepeats().find(r=>r.id===item.id)?.time??null;
  }
  async function run(build:()=>TuOp[],message:string){
    if(lock.current || store.readOnly)return;
    lock.current=true;setBusy(true);setNotice('');setUndo(null);
    try {
      const ops=build();
      if(ops.length){
        const target={firstOpId:ops[0].opId};
        await store.commitOps(checkCommand(ops));
        if(store.canUndoCommand(target)){setNotice(message);setUndo(target);}
        else setNotice('항목의 상태가 바뀌었습니다.');
      }
      setMenu(null);setPicker(null);
    }catch(error){setNotice(error instanceof RangeError?error.message:'변경을 저장하지 못했습니다.');}finally{lock.current=false;setBusy(false);}
  }
  function moveAll(){
    for(const item of model.items){
      const row=item.kind==='task'&&store.getTask(item.id);
      const max=row&&flows?.limit(row);
      if(row&&max&&today>max&&flows?.move(row,{do_unit:'day',do_date:today,do_time:row.do_time}))return;
    }
    void run(()=>model.items.flatMap(item=>changes(item,{do_unit:'day',do_date:today,do_time:timeOf(item)})),'밀린 일을 오늘로 옮겼습니다.');
  }
  function skipOps(item:OverdueItem):TuOp[]{
    const head={id:item.id,opId:newOpId(),at:Date.now()};
    if(item.kind==='repeat' && item.date){
      const occurrence=store.getOccurrences().find(row=>row.repeat_id===item.id && row.day===item.date);
      return [{...head,kind:'occ.put',day:item.date,base:occurrence?.seq??0,value:{status:'skipped'}}];
    }
    const row=store.getTask(item.id);return row?[{...head,kind:'task.set',group:'done',base:row.seq,value:{status:'skipped',percent:0,done_on:null}}]:[];
  }
  // One command for the whole set (one 되돌리기 restores every item); the per-item paths are the existing ones.
  function bulk(items:readonly OverdueItem[],action:BulkAction,group?:string){
    if(!items.length || busy)return;
    if(action==='skip' && needsSkipConfirm(items.length) && !window.confirm(items.length+'개를 안 하기로 할까요?'))return;
    if(action==='today'||action==='tomorrow')for(const item of items){
      const row=item.kind==='task'&&store.getTask(item.id);const max=row&&flows?.limit(row);const day=bulkWhen(action,today).do_date!;
      if(row&&max&&day>max&&flows?.move(row,{do_unit:'day',do_date:day,do_time:row.do_time}))return;
    }
    void run(()=>bulkOps(items,item=>{
      if(action==='skip')return skipOps(item);
      const when=bulkWhen(action,today);
      return changes(item,when.do_unit==='day'?{...when,do_time:timeOf(item)}:when);
    }),bulkMessage(action,items.length,group)).then(()=>setPicked(null));
  }
  function entry(item:OverdueItem) {
    const id=item.kind+item.id,primary=nextOverdueWhen(item,today);
    const row=item.kind==='task'?store.getTask(item.id):null;
    function move(when:TuWhen){if(row&&flows?.move(row,when)){setMenu(null);setPicker(null);return;}void run(()=>changes(item,when),'하는 때를 바꿨습니다.');}
    if(primary.do_unit==='day')primary.do_time=timeOf(item);
    const label={day:'오늘로',week:'이번 주로',month:'이번 달로',year:'올해로',none:'날짜 없이 두기'}[primary.do_unit];
    // today-v4: point out a near-identical open task in the same folder. Display only; nothing is merged.
    const similar=preview && row && !row.deleted_at?similarOpenTask(row,store.getTasks()):null;
    return <div key={id} className={styles.row}><div>{item.title}<small>{[
      item.kind==='repeat'?'놓친 회차':null,item.deadlineLate?'마감 지남':null,item.lateDays?item.lateDays+'일 밀림':null,
      item.postponed>=2?item.postponed+'번 미룸':null].filter(Boolean).join(' · ')}</small></div>
      <div className={styles.actions}><button type="button" disabled={busy||store.readOnly} onClick={()=>move(primary)}>{label}</button>
        <button type="button" aria-label={item.title+' 밀린 일 메뉴'} aria-expanded={menu===id} disabled={store.readOnly || busy} onClick={()=>{setMenu(menu===id?null:id);setPicker(null);}}>…</button></div>
      {similar && <p className={v4.hint}>비슷한 일: {similar.title} ({similar.do_unit==='day'&&similar.do_date?Number(similar.do_date.slice(5,7))+'/'+Number(similar.do_date.slice(8)):groupTitle(similar.do_unit,similar.do_date)})</p>}
      {menu===id && <div className={styles.rowControls}>
        <button type="button" disabled={busy} onClick={()=>move({do_unit:'day',do_date:today,do_time:timeOf(item)})}>오늘로</button>
        <button type="button" onClick={()=>setPicker(picker===id?null:id)}>날짜 정하기</button>
        <button type="button" disabled={busy} onClick={()=>void run(()=>changes(item,{do_unit:'none',do_date:null,do_time:null}),'날짜 없이 두었습니다.')}>날짜 없이 두기</button>
        <button type="button" disabled={busy} onClick={()=>void run(()=>{
          const head={id:item.id,opId:newOpId(),at:Date.now()};
          if(item.kind==='repeat' && item.date){
            const occurrence=store.getOccurrences().find(row=>row.repeat_id===item.id && row.day===item.date);
            return [{...head,kind:'occ.put',day:item.date,base:occurrence?.seq??0,value:{status:'skipped'}}];
          }
          const row=store.getTask(item.id);return row?[{...head,kind:'task.set',group:'done',base:row.seq,value:{status:'skipped',percent:0,done_on:null}}]:[];
        },'안 하기로 했습니다.')}>안 하기</button></div>}
      {menu===id && picker===id && <DateSheet maxDay={row&&flows?.limit(row)} onAnchor={row?.folder_id&&flows?()=>flows.openRun(row.folder_id!,'anchor'):undefined} value={item.date} when={{do_unit:item.unit,do_date:item.date,do_time:timeOf(item)}}
        chooseWhen={move}/>}
    </div>;
  }
  if(preview){
    // v11 (V11-7): grouped by how late (어제 · 이번 주 · 그 전), each group cleaned up at once; 고르기 for a few.
    const all=[...model.items,...model.older];
    const groups=groupOverdue(all);
    const key=(i:OverdueItem)=>i.kind+':'+i.id;
    const chosen=picked?all.filter(i=>picked.has(key(i))):[];
    const toggle=(i:OverdueItem)=>setPicked(old=>{const next=new Set(old);if(!next.delete(key(i)))next.add(key(i));return next;});
    const undoButton=canUndo && undo && <button type="button" disabled={busy || store.readOnly} onClick={()=>{
      setUndo(null);void store.undo(undo).then(()=>setNotice('되돌렸습니다.'),()=>setNotice('되돌리지 못했습니다.'));}}>되돌리기</button>;
    return <section className={styles.overdue+' '+v4.odp} aria-label="밀린 일" data-v4-overdue={picked?'pick':'groups'}>
      {picked?<div className={v4.odfix}><div className={v4.odh}><h2>밀린 일 고르기</h2><button type="button" onClick={()=>setPicked(null)}>취소</button></div>
        <p className={v4.odsub}>처리할 일을 고르세요.</p></div>
      :<><div className={v4.odh}><h2>밀린 일</h2><span className={v4.odc}>{model.total}</span></div>
        <p className={v4.odsub}>오래된 정도로 묶었습니다. 묶음마다 한 번에 처리할 수 있습니다.</p></>}
      {groups.map(g=>{
        const open=opened.has(g.key),big=!showAllToToday(g.items.length,open);
        const rows=picked||open?g.items:big?[]:g.items.slice(0,3);
        return <div key={g.key} className={v4.og} data-v4-group={g.key}>
          <div className={v4.gh}>{g.label}<span>{g.items.length}개</span></div>
          {!picked&&<div className={v4.ga}>
            {big?<button type="button" onClick={()=>setOpened(o=>new Set(o).add(g.key))}>{g.items.length}개 펼치기</button>
              :<button type="button" disabled={busy||store.readOnly} onClick={()=>bulk(g.items,'today',g.label)}>모두 오늘로</button>}
            <button type="button" disabled={busy||store.readOnly} onClick={()=>bulk(g.items,'undated',g.label)}>모두 날짜 없이</button>
            <button type="button" disabled={store.readOnly} onClick={()=>setPicked(new Set())}>고르기</button></div>}
          {picked?rows.map(item=><button type="button" key={key(item)} role="checkbox" aria-checked={picked.has(key(item))} className={v4.pickRow} onClick={()=>toggle(item)}>
              <span className={v4.sq} aria-hidden="true"/><span className={v4.pt}>{item.title}</span><span className={v4.pd}>{item.date?Number(item.date.slice(5,7))+'/'+Number(item.date.slice(8)):''}</span></button>)
            :rows.map(entry)}
          {!picked&&!big&&!open&&g.items.length>rows.length&&<button type="button" className={v4.morex} onClick={()=>setOpened(o=>new Set(o).add(g.key))}>{g.items.length-rows.length}개 더 보기 ›</button>}
        </div>;})}
      {picked&&<div className={v4.selbar} data-v4-selbar="">
        <div className={v4.sc}><span><b>{chosen.length}개</b> 고름</span>
          <button type="button" onClick={()=>setPicked(chosen.length?new Set():new Set(all.map(key)))}>{chosen.length?'고른 것 풀기':'모두 고르기'}</button></div>
        <div className={v4.bb}>
          <button type="button" className={v4.pri} disabled={!chosen.length||busy} onClick={()=>bulk(chosen,'today')}>오늘로</button>
          <button type="button" disabled={!chosen.length||busy} onClick={()=>bulk(chosen,'tomorrow')}>내일로</button>
          <button type="button" disabled={!chosen.length||busy} onClick={()=>bulk(chosen,'undated')}>날짜 없이</button>
          <button type="button" disabled={!chosen.length||busy} onClick={()=>bulk(chosen,'skip')}>안 하기</button></div></div>}
      {notice&&<div role="status" className={v4.hintToast} data-tu-overdue-toast=""><span>{notice}</span>{undoButton}</div>}
    </section>;
  }
  return <section className={styles.overdue} aria-label="밀린 일"><h2>밀린 일 {model.total}개</h2>
    {model.items.length>1 && <button type="button" disabled={busy||store.readOnly} onClick={moveAll}>밀린 일을 모두 오늘로</button>}
    {model.items.map(entry)}
    {!!model.older.length && <><button type="button" aria-expanded={older} onClick={()=>setOlder(!older)}>오래 밀린 일 {model.older.length}개</button>{older && model.older.map(entry)}</>}
    {notice && <p role="status">{notice} {canUndo && undo && <button type="button" disabled={busy || store.readOnly} onClick={()=>{
      setUndo(null);void store.undo(undo).then(()=>setNotice('되돌리기를 요청했습니다.'),()=>setNotice('되돌리지 못했습니다.'));
    }}>되돌리기</button>}</p>}
  </section>;
}
export function DayHistory({entries,today,day}:{entries:readonly {title:string;record:TuDayRecord}[];today:string;day:string}) {
  if(day>=today)return null;
  const delayed=entries.filter(({record})=>!record.deleted_at && record.moved_unit!==null && !(record.percent && record.percent>0) && !record.late_days);
  const other=entries.filter(entry=>!entry.record.deleted_at && !delayed.includes(entry));
  const destination=(r:TuDayRecord)=>r.moved_to? r.moved_unit==='day'?shortDay(r.moved_to):groupTitle(r.moved_unit??'day',r.moved_to):'날짜 없음';
  return <div className={styles.history}>{other.map(({title,record})=><p key={record.task_id}>→ {title}
    {record.percent!==null && (record.percent>0 || !record.moved_unit)?' · '+record.percent+'%까지 함':record.moved_unit?' → '+destination(record):''}
    {record.late_days?' ('+record.late_days+'일 밀린 뒤)':''}{record.memo?' · '+record.memo:''}</p>)}
    {!!delayed.length && <details><summary>이날 미룬 일 {delayed.length}</summary>{delayed.map(({title,record})=><p key={record.task_id}>{title} → {destination(record)}</p>)}</details>}
  </div>;
}
