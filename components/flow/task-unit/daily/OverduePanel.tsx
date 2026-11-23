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
import { bulkOps } from '../../../../lib/flow/task-unit/compute/overdue-bulk';
import { snack, usePreview } from '../today/preview-context';
import { QuickDayList } from '../today/D4Parts';
import { doneText, monthDay, movedText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import d4 from '../today/TodayD4.module.css';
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
  async function run(build:()=>TuOp[],message:string,d4Snack?:(target:TuCommandUndoTarget)=>Parameters<typeof snack>[0]){
    if(lock.current || store.readOnly)return;
    lock.current=true;setBusy(true);setNotice('');setUndo(null);
    try {
      const ops=build();
      if(ops.length){
        const target={firstOpId:ops[0].opId};
        await store.commitOps(checkCommand(ops));
        if(d4Snack && store.canUndoCommand(target))snack(d4Snack(target));
        else if(store.canUndoCommand(target)){setNotice(message);setUndo(target);}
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
  if(preview)return <OverdueD4 items={[...model.items,...model.older]} total={model.total} busy={busy} readOnly={store.readOnly}
    folderOf={item=>{const row=item.kind==='task'?store.getTask(item.id):null;const f=row?.folder_id?store.getFolders().find(x=>x.id===row.folder_id && !x.deleted_at):null;return f?.title??null;}}
    similarOf={item=>{const row=item.kind==='task'?store.getTask(item.id):null;return row && !row.deleted_at?similarOpenTask(row,store.getTasks()):null;}}
    notice={notice}
    move={(items,day)=>{
      for(const item of items){const row=item.kind==='task'&&store.getTask(item.id);const max=row&&flows?.limit(row);
        if(row&&max&&day>max&&flows?.move(row,{do_unit:'day',do_date:day,do_time:row.do_time}))return Promise.resolve();}
      return run(()=>bulkOps(items,item=>changes(item,{do_unit:'day',do_date:day,do_time:timeOf(item)})),'옮겼습니다.',
        target=>({text:movedText(day,items.length),sub:items.length===1?'“'+items[0].title+'”':'“'+items[0].title+'” 외 '+(items.length-1)+'건',view:day,undo:target}));
    }}
    done={item=>{
      if(item.kind==='repeat'){const repeat=store.getRepeats().find(r=>r.id===item.id && !r.deleted_at);if(!repeat||!item.date)return;
        void setOccurrence(store,repeat,item.date,{status:'done',percent:100}).then(()=>snack({text:'밀린 일 '+doneText(item.title,true),undo:'last'}),()=>setNotice('저장하지 못했습니다.'));return;}
      void store.setDone(item.id,true,today).then(()=>snack({text:'밀린 일 '+doneText(item.title,true),undo:'last',redoDone:undefined}),()=>setNotice('저장하지 못했습니다.'));
    }}
    today={today}/>;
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

/**
 * today-v4 D (4th round, 11/23): every late item with a check; 고른 것 옮기기 ▾ sends the checked ones to one day, 날짜 ▾
 * one item; 오늘 · 내일 · 이번 주말 · 다음 주 월요일, then 날짜 고르기 (a month). One command per move (one 되돌리기).
 */
function OverdueD4({items,total,busy,readOnly,folderOf,similarOf,notice,move,done,today}:{items:readonly OverdueItem[];total:number;busy:boolean;readOnly:boolean;
  folderOf:(item:OverdueItem)=>string|null;similarOf:(item:OverdueItem)=>{title:string;do_unit:string;do_date:string|null}|null;notice:string;
  move:(items:readonly OverdueItem[],day:string)=>Promise<void>;done:(item:OverdueItem)=>void;today:string}){
  const key=(i:OverdueItem)=>i.kind+':'+i.id;
  const [checked,setChecked]=useState<ReadonlySet<string>>(()=>new Set()),[open,setOpen]=useState<string|null>(null);
  const live=new Set(items.map(key));
  const chosen=items.filter(i=>checked.has(key(i)));
  const all=items.length>0 && chosen.length===items.length;
  const toggle=(i:OverdueItem)=>setChecked(old=>{const next=new Set([...old].filter(k=>live.has(k)));if(!next.delete(key(i)))next.add(key(i));return next;});
  const send=(list:readonly OverdueItem[],day:string)=>{setOpen(null);void move(list,day).then(()=>setChecked(old=>new Set([...old].filter(k=>!list.some(i=>key(i)===k)))));};
  return <section className={styles.overdue+' '+v4.odp} aria-label="밀린 일" data-v4-overdue="d4">
    <div className={d4.odHead}><h2>밀린 일 {total}건</h2></div>
    {!items.length?<p className={d4.odEmpty}>밀린 일이 모두 정리됐어요.</p>:<div className={d4.odBody}>
      <div className={d4.lead}>
        <button type="button" className={d4.mini} disabled={readOnly} onClick={()=>setChecked(all?new Set():new Set(items.map(key)))}>{all?'선택 해제':'모두 선택'}</button>
        <button type="button" className={d4.mini} data-primary="" aria-expanded={open==='bulk'} disabled={readOnly||busy||!chosen.length} data-v4-bulk-move=""
          onClick={()=>setOpen(open==='bulk'?null:'bulk')}>고른 것 옮기기{chosen.length?' ('+chosen.length+')':''} ▾</button></div>
      {open==='bulk' && chosen.length>0 && <div className={d4.menuBox}><QuickDayList today={today} pick={day=>send(chosen,day)}/></div>}
      {items.map(item=>{
        const k=key(item),on=checked.has(k),folder=folderOf(item),similar=similarOf(item);
        const where=[item.date?monthDay(item.date):null,item.kind==='repeat'?'반복':folder].filter(Boolean).join(' · ');
        return <div key={k} className={d4.card} data-v4-overdue-row={item.id}>
          <div className={d4.cardHead}>
            <button type="button" role="checkbox" aria-checked={on} aria-label={item.title+' 선택'} className={d4.ocheck} disabled={readOnly} onClick={()=>toggle(item)}>
              <span className={d4.box} aria-hidden="true">{on?'✓':''}</span></button>
            <button type="button" className={d4.cardText} tabIndex={-1} disabled={readOnly} onClick={()=>toggle(item)}>
              <div className={d4.cardTitle}>{item.title}</div>{where && <div className={d4.cardSub}>{where}</div>}</button></div>
          <div className={d4.cardActions}>
            <button type="button" className={d4.mini} disabled={readOnly||busy} onClick={()=>done(item)}>끝냄</button>
            <button type="button" className={d4.mini} aria-expanded={open===k} disabled={readOnly||busy} data-v4-row-date="" onClick={()=>setOpen(open===k?null:k)}>날짜 ▾</button></div>
          {similar && <p className={d4.similar}>비슷한 일: {similar.title} ({similar.do_unit==='day'&&similar.do_date?Number(similar.do_date.slice(5,7))+'/'+Number(similar.do_date.slice(8)):groupTitle(similar.do_unit as 'day',similar.do_date)})</p>}
          {open===k && <div className={d4.menuBox}><QuickDayList today={today} pick={day=>send([item],day)}/></div>}
        </div>;})}
    </div>}
    {notice && <p role="status" className={d4.error}>{notice}</p>}
  </section>;
}
