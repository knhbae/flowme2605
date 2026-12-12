import { useWorkspaceTasks } from '../use-workspace-tasks';
import { useCallback,useEffect,useMemo, useRef,useState, useSyncExternalStore } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { nextOverdueWhen, orderOverdueWithSubtasks, OVERDUE_SAVE_FAILED, overdueMoveOps, watchOverdueRejection, type overdueList, type OverdueItem } from '../../../../lib/flow/task-unit/compute/overdue';
import { liveParentAndRoot, subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { useOptionalTaskActions } from '../actions/TaskActions';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuCommandUndoTarget,TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { detachOps } from '../../../../lib/flow/task-unit/repeat/commands';
import { DateSheet } from '../line/DateSheet';
import {useFlows} from '../flows/FlowContext';
import { similarOpenTask } from '../../../../lib/flow/task-unit/compute/today-v4';
import { bulkOps } from '../../../../lib/flow/task-unit/compute/overdue-bulk';
import { snack, usePreview } from '../today/preview-context';
import { useSendPhase } from '../today/use-send-phase';
import { sendNoticeText, startSendWatch, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { QuickDayList } from '../today/D4Parts';
import { doneText, monthDay, movedText, movingText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { undatedNotice } from '../v14-view';
import { V14_UI } from '../v14-flag';
import { setOccurrence } from '../../../../lib/flow/task-unit/repeat/commands';
import { DayHistory, useOverdue } from './overdue-core';
import { groupOverdueByFlow, type OverdueFlowGroup, type OverdueFlowInfo } from '../../../../lib/flow/task-unit/compute/overdue-flow';
import { anchorIsFixed, planAnchorName } from '../../../../lib/flow/task-unit/flow/anchor-fixed';
import { readAnchorName, suggestedAnchorName } from '../flow-public/anchor-name';
import { FlowDelaySheet, josa, v14Milestones } from '../flows/FlowDelaySheet';
import d4 from '../today/TodayD4.module.css';
import v4 from '../today/TuTodayV4.module.css';
import styles from './Daily.module.css';
import o from './Overdue.module.css';
import { useSheet } from '../today/sheet-focus';

export { DayHistory, useOverdue };
/**
 * Flow 흐름 v1 (12/1): opened as its own screen, pass `screen` ({ onClose, backLabel }): the panel then covers the app with
 * a ‹ 오늘 head (today-v4 only). Without it the panel draws where it is put (the drawer, the right column), as before.
 */
export type OverdueScreen={onClose:()=>void;backLabel?:string};
/**
 * next16b FIX 1 (12/9): 전체 미루기 saved. The notice never covers a sheet (its layer stays low), so the screen that finished
 * the change closes — the sheet, then the 밀린 일 screen (the phone's own screen) — and its 되돌리기 shows over 오늘.
 * Called only after a save; a failed one keeps both open with the sheet's error.
 */
export function delayDone(message:string,undo:TuCommandUndoTarget|undefined,close:{sheet:()=>void;screen?:OverdueScreen}){
  close.sheet();close.screen?.onClose();
  snack(undo?{text:message,undo}:{text:message});
}
export function OverduePanel({store,today,model,screen}:{store:TuStore;today:string;model:ReturnType<typeof overdueList> & {split?:boolean};screen?:OverdueScreen}) {
  const [delayFor,setDelayFor]=useState<OverdueFlowGroup<OverdueItem>|null>(null);
  const [older,setOlder]=useState(false),[menu,setMenu]=useState<string|null>(null),[picker,setPicker]=useState<string|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[undo,setUndo]=useState<TuCommandUndoTarget|null>(null);
  // 저장 믿음 (12/1, Codex FIX): the legacy notice ("밀린 일을 오늘로 옮겼습니다.") waits for the server like the shared one.
  const [noticeWatch,setNoticeWatch]=useState<SendWatch|null>(null);
  const noticePhase=useSendPhase(store,noticeWatch);
  const noticeText=noticeWatch?sendNoticeText(noticePhase,notice):notice;
  const flows=useFlows();
  const taskActions=useOptionalTaskActions();
  const preview=usePreview();
  const lock=useRef(false),mounted=useRef(true);
  const latestMove=useRef<string|null>(null);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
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
    return row && !row.deleted_at && row.status==='open'?overdueMoveOps(row,when,today,store.getTimeBlocks?.()):[];
  }
  function timeOf(item:OverdueItem) {
    if(item.kind==='task')return store.getTask(item.id)?.do_time??null;
    const occurrence=store.getOccurrences().find(o=>o.repeat_id===item.id && o.day===item.date && !o.deleted_at);
    return occurrence?occurrence.time:store.getRepeats().find(r=>r.id===item.id)?.time??null;
  }
  async function run(build:()=>TuOp[],message:string,d4Snack?:(target:TuCommandUndoTarget)=>Parameters<typeof snack>[0]){
    if(lock.current || store.readOnly)return;
    lock.current=true;setBusy(true);setNotice('');setUndo(null);setNoticeWatch(null);
    try {
      const ops=build();
      if(ops.length){
        const target={firstOpId:ops[0].opId};
        latestMove.current=target.firstOpId;
        const opIds=ops.map(op=>op.opId),entityIds=[...new Set(ops.map(op=>op.id))];
        const watch=startSendWatch(store,entityIds,ops[0].opId);
        await store.commitOps(checkCommand(ops));
        void watchOverdueRejection(store,opIds,entityIds).then(outcome=>{
          if(outcome!=='rejected' || store.closeSignal?.aborted)return;
          const current=mounted.current && latestMove.current===target.firstOpId;
          // The full-screen phone panel covers the shared snackbar while it is open.
          if(current){setUndo(null);setNoticeWatch(null);setNotice(preview && !screen?'':OVERDUE_SAVE_FAILED);}
          else if(mounted.current && preview && screen)setNotice(OVERDUE_SAVE_FAILED);
          if(preview || !current)snack({text:OVERDUE_SAVE_FAILED,rejectedMoveId:target.firstOpId});
        });
        if(d4Snack && store.canUndoCommand(target))snack(d4Snack(target));
        else if(store.canUndoCommand(target)){setNotice(message);setUndo(target);setNoticeWatch(watch);}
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
    const similar=preview && row && !row.deleted_at && !row.parent_id?similarOpenTask(row,store.getTasks()):null;
    return <div key={id} className={styles.row} data-overdue-sub-indent={item.groupedUnderParent?'':undefined}><div>{item.title}<small>{[
      item.kind==='repeat'?'놓친 회차':null,item.deadlineLate?'마감 지남':null,item.lateDays?item.lateDays+'일 밀림':null,
      item.postponed>=2?item.postponed+'번 미룸':null,
      item.parentId && !item.groupedUnderParent?subtaskTail(item.parentTitle??''):null].filter(Boolean).join(' · ')}</small></div>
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
        },'안 하기로 했습니다.')}>{item.kind==='repeat'?'이번은 안 함':'안 함'}</button></div>}
      {menu===id && picker===id && <DateSheet maxDay={row&&flows?.limit(row)} onAnchor={row?.folder_id&&flows?()=>flows.openRun(row.folder_id!,'anchor'):undefined} value={item.date} when={{do_unit:item.unit,do_date:item.date,do_time:timeOf(item)}}
        chooseWhen={move}/>}
    </div>;
  }
  // Flow 흐름 v1 + Rule A (12/4): resolve effective folder (root's folder for a subtask).
  const folderIdOf=(item:OverdueItem)=>{
    if(item.kind!=='task')return store.getRepeats().find(r=>r.id===item.id)?.folder_id??null;
    const row=store.getTask(item.id);
    if(!row)return null;
    if(!row.parent_id)return row.folder_id;
    const anc=liveParentAndRoot(new Map(store.getTasks().map(t=>[t.id,t])),row);
    return anc?(anc.root.folder_id??row.folder_id):row.folder_id;
  };
  const flowOf=(folderId:string):OverdueFlowInfo|null=>{
    const folder=store.getFolders().find(f=>f.id===folderId && !f.deleted_at);
    const source=folder?.source;
    const sourceImport=source && typeof source==='object' && !Array.isArray(source) && typeof source.import_id==='string'?source.import_id:null;
    const item=flows?.imports.find(i=>i.folderId===folderId && !i.undone)??null;
    if(!folder || !(item || sourceImport))return null;
    if(!item)return {importId:sourceImport!,title:folder.title,anchor:null,anchorName:'',fixed:true};
    // Codex 합친 후보 r2 FIX 1: a name the person typed (not the suggested one the import form saves by itself), or the
    // plan's 기준 날 (the import's copy, else the person's own published Flow). With neither, the anchor counts as fixed.
    const suggested=suggestedAnchorName(item.flow);
    const stored=readAnchorName(globalThis.localStorage,item.id);
    const typed=stored && stored!==suggested?stored:null;
    const own=flows?.state?.flows.find(f=>f.id===item.flowId)?.published?.planText;
    const planned=planAnchorName(item.flow.planText)??planAnchorName(own);
    const known=[typed,planned].filter((n):n is string=>!!n);
    // E261: a v1.4 import's 기준일 is its first 이정표 task (the server keeps no anchor it moves); none on a day: one by one.
    const anchor=item.v14?v14Milestones(item,store.getTasks())[0]?.do_date??null:item.anchor??null;
    return {importId:item.id,title:folder.title,anchor,anchorName:typed??planned??suggested,
      fixed:(!!item.v14 && !anchor) || !known.length || known.some(anchorIsFixed)};
  };
  if(preview)return <><OverdueD4 items={[...model.items,...model.older]} total={model.total} busy={busy} readOnly={store.readOnly}
    folderIdOf={folderIdOf} flowOf={flowOf} delay={setDelayFor} screen={screen}
    openDetail={taskActions?.openDetail} timeOf={timeOf}
    folderOf={item=>{const fid=folderIdOf(item);const f=fid?store.getFolders().find(x=>x.id===fid && !x.deleted_at):null;return f?.title??null;}}
    similarOf={item=>{const row=item.kind==='task'?store.getTask(item.id):null;return row && !row.deleted_at && !row.parent_id?similarOpenTask(row,store.getTasks()):null;}}
    notice={notice}
    move={(items,day)=>{
      for(const item of items){const row=item.kind==='task'&&store.getTask(item.id);const max=row&&flows?.limit(row);
        if(row&&max&&day>max&&flows?.move(row,{do_unit:'day',do_date:day,do_time:row.do_time}))return Promise.resolve();}
      return run(()=>bulkOps(items,item=>changes(item,{do_unit:'day',do_date:day,do_time:timeOf(item)})),'옮겼습니다.',
        target=>({text:movedText(day,items.length),pending:movingText(day,items.length),sub:items.length===1?'“'+items[0].title+'”':'“'+items[0].title+'” 외 '+(items.length-1)+'건',view:day,undo:target}));
    }}
    split={model.split}
    undate={item=>void run(()=>changes(item,{do_unit:'none',do_date:null,do_time:null}),'날짜 없이 두었습니다.',
      target=>({text:item.parentId?`'${item.title.trim() || '제목 없음'}' 날짜를 뺐어요. 위 할 일을 따라가요`:undatedNotice(item.title),undo:target}))}
    done={item=>{
      setNotice('');
      if(item.kind==='repeat'){const repeat=store.getRepeats().find(r=>r.id===item.id && !r.deleted_at);if(!repeat||!item.date)return;
        void setOccurrence(store,repeat,item.date,{status:'done',percent:100}).then(()=>snack({text:'밀린 일 '+doneText(item.title,true),undo:'last'}),()=>setNotice('저장하지 못했습니다.'));return;}
      void store.setDone(item.id,true,today).then(()=>snack({text:'밀린 일 '+doneText(item.title,true),undo:'last',redoDone:undefined}),()=>setNotice('저장하지 못했습니다.'));
    }}
    today={today}/>
    {delayFor && delayFor.anchor && <FlowDelaySheet key={delayFor.folderId} store={store} today={today} folderId={delayFor.folderId} title={delayFor.title}
      anchorName={delayFor.anchorName} anchor={delayFor.anchor} firstLate={delayFor.firstLate} onClose={()=>setDelayFor(null)}
      onDone={(message,undo)=>delayDone(message,undo,{sheet:()=>setDelayFor(null),screen})}/>}</>;
  return <section className={styles.overdue} aria-label="밀린 일"><h2>밀린 일 {model.total}개</h2>
    {model.items.length>1 && <button type="button" disabled={busy||store.readOnly} onClick={moveAll}>밀린 일을 모두 오늘로</button>}
    {model.items.map(entry)}
    {!!model.older.length && <><button type="button" aria-expanded={older} onClick={()=>setOlder(!older)}>오래 밀린 일 {model.older.length}개</button>{older && model.older.map(entry)}</>}
    {notice && <p role="status">{noticeText} {canUndo && undo && noticePhase!=='failed' && <button type="button" disabled={busy || store.readOnly} onClick={()=>{
      setUndo(null);void store.undo(undo).then(()=>setNotice('되돌리기를 요청했습니다.'),()=>setNotice('되돌리지 못했습니다.'));
    }}>되돌리기</button>}</p>}
  </section>;
}

/** The 밀린 일 screen with its own state for the PC folder tab's right column (Flow 흐름 v1 7번): give it the store. */
export function OverdueSide({store,today,paused,screen}:{store:TuStore;today:string;paused?:ReadonlySet<string>;screen?:OverdueScreen}){
  const preview=usePreview();
  const model=useOverdue(store,today,paused,V14_UI && preview);
  return <OverduePanel store={store} today={today} model={model} screen={screen}/>;
}

/**
 * today-v4 D (4th round, 11/23) → Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 6번, 사용자 답 1): a Flow's late steps in one card per
 * Flow, each keeping its own day with a '밀림' mark and fixed one by one (끝냄 · 날짜 ▾) like any task; '전체 미루기 ›' only on
 * a Flow whose anchor can move (anchorIsFixed). 일반 · 반복 below; '골라 옮기기' shows the checks, 고른 것 옮기기 ▾ sends the
 * checked ones to one day. 오늘 · 내일 · 이번 주말 · 다음 주 월요일, then 날짜 고르기. One command per move (one 되돌리기).
 */
function OverdueD4({items,total,busy,readOnly,folderOf,folderIdOf,flowOf,delay,screen,similarOf,notice,move,done,undate,openDetail,timeOf,split=false,today}:{items:readonly OverdueItem[];total:number;busy:boolean;readOnly:boolean;
  folderOf:(item:OverdueItem)=>string|null;folderIdOf:(item:OverdueItem)=>string|null;flowOf:(folderId:string)=>OverdueFlowInfo|null;
  delay:(group:OverdueFlowGroup<OverdueItem>)=>void;screen?:OverdueScreen;
  similarOf:(item:OverdueItem)=>{title:string;do_unit:string;do_date:string|null}|null;notice:string;
  move:(items:readonly OverdueItem[],day:string)=>Promise<void>;done:(item:OverdueItem)=>void;
  /** 오늘 화면 정리 2 — D4: [날짜 빼기] on a one-off task row (the same move as '날짜 없이 두기'). */
  undate?:(item:OverdueItem)=>void;
  /** Rule A (12/4): opens parent detail from a standalone overdue subtask's '↳ 위 할 일 ›' button. */
  openDetail?:(id:string)=>void;
  timeOf?:(item:OverdueItem)=>string|null;
  /** D4 split on: 마감 지난 일 and today's '어제 못 한 일' are on the today screen, so this list holds the undated-due rest. */
  split?:boolean;today:string}){
  const key=(i:OverdueItem)=>i.kind+':'+i.id;
  const [checked,setChecked]=useState<ReadonlySet<string>>(()=>new Set()),[open,setOpen]=useState<string|null>(null),[picking,setPicking]=useState(false);
  const screenBox=useRef<HTMLDivElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): the screen takes focus as it opens and keeps Tab inside (a full screen: no lift).
  useSheet(screenBox,!!screen,true);
  const groupedRaw=groupOverdueByFlow(items,folderIdOf,flowOf);
  const groups=groupedRaw.flows.map(g=>({...g,items:orderOverdueWithSubtasks(g.items)}));
  const rest=orderOverdueWithSubtasks(groupedRaw.rest);
  const yesterday=addDays(today,-1);
  const flowCount=groups.reduce((n,g)=>n+g.items.length,0);
  const live=new Set(rest.map(key));
  const chosen=rest.filter(i=>checked.has(key(i)));
  const all=rest.length>0 && chosen.length===rest.length;
  const toggle=(i:OverdueItem)=>setChecked(old=>{const next=new Set([...old].filter(k=>live.has(k)));if(!next.delete(key(i)))next.add(key(i));return next;});
  const send=(list:readonly OverdueItem[],day:string)=>{setOpen(null);void move(list,day).then(()=>setChecked(old=>new Set([...old].filter(k=>!list.some(i=>key(i)===k)))));};
  const row=(item:OverdueItem,flowRow:boolean)=>{
    const k=key(item),on=checked.has(k),folder=folderOf(item),similar=similarOf(item),check=picking && !flowRow;
    const quick=!flowRow && item.kind==='task' && !!undate;
    const isSub=item.kind==='task' && !!item.parentId;
    const indented=isSub && !!item.groupedUnderParent;
    const dayWord=item.date?(item.date===yesterday?'어제':monthDay(item.date)):null;
    const hhmm=item.unit==='day' && timeOf ? timeOf(item)?.slice(0,5) ?? null : null;
    const whenWord=dayWord && hhmm ? `${dayWord} ${hhmm}` : dayWord;
    const where=flowRow?[item.date?'계획 '+monthDay(item.date):null,item.kind==='repeat'?'반복':null].filter(Boolean).join(' · ')
      :isSub ? (whenWord ?? '')
      :[dayWord,item.kind==='repeat'?'반복':folder].filter(Boolean).join(' · ');
    const parentLink=isSub && !indented && item.parentId
      ? (openDetail && !check
        ? <button type="button" className={o.parentLink} data-overdue-sub-parent={item.parentId} onClick={e=>{e.stopPropagation();openDetail(item.parentId!);}}>{subtaskTail(item.parentTitle??'')} ›</button>
        : <span className={o.parentLink} data-overdue-sub-parent={item.parentId}>{subtaskTail(item.parentTitle??'')} ›</span>)
      : null;
    const text=<><div className={d4.cardTitle}>{item.title}</div>{(where || parentLink || flowRow) && <div className={d4.cardSub}>{where}{where && parentLink ? ' · ' : null}{parentLink}{flowRow && <span className={o.late} data-overdue-late="">밀림</span>}</div>}</>;
    return <div key={k} className={d4.card+(indented?' '+o.subIndent:'')} data-v4-overdue-row={item.id} data-overdue-flow-row={flowRow?'':undefined}
      data-overdue-sub-indent={indented?'':undefined} data-overdue-sub-solo={isSub && !indented?'':undefined}>
      <div className={d4.cardHead}>
        {check && <button type="button" role="checkbox" aria-checked={on} aria-label={item.title+' 선택'} className={d4.ocheck} disabled={readOnly} onClick={()=>toggle(item)}>
          <span className={d4.box} aria-hidden="true">{on?'✓':''}</span></button>}
        {check?<button type="button" className={d4.cardText} tabIndex={-1} disabled={readOnly} onClick={()=>toggle(item)}>{text}</button>
          :<div className={d4.cardText+' '+o.text}>{text}</div>}</div>
      <div className={d4.cardActions+(check?'':' '+o.flat)}>
        {/* 오늘 화면 정리 2 — D4 (mockup s1d): a one-off task row gets [오늘로][날짜 빼기] in front. */}
        {quick && <><button type="button" className={d4.mini} data-primary="" disabled={readOnly||busy} data-overdue-today={item.id} onClick={()=>send([item],today)}>오늘로</button>
          <button type="button" className={d4.mini} disabled={readOnly||busy} data-overdue-undate={item.id} onClick={()=>undate!(item)}>날짜 빼기</button></>}
        <button type="button" className={d4.mini} disabled={readOnly||busy} onClick={()=>done(item)}>끝냄</button>
        <button type="button" className={d4.mini} aria-expanded={open===k} disabled={readOnly||busy} data-v4-row-date="" onClick={()=>setOpen(open===k?null:k)}>날짜 ▾</button></div>
      {similar && <p className={d4.similar+(check?'':' '+o.flatNote)}>비슷한 일: {similar.title} ({similar.do_unit==='day'&&similar.do_date?Number(similar.do_date.slice(5,7))+'/'+Number(similar.do_date.slice(8)):groupTitle(similar.do_unit as 'day',similar.do_date)})</p>}
      {open===k && <div className={d4.menuBox}><QuickDayList today={today} pick={day=>send([item],day)}/></div>}
    </div>;
  };
  const body=<section className={styles.overdue+' '+v4.odp+(screen?' '+o.screenBody:'')} aria-label="밀린 일" data-v4-overdue="d4" data-overdue-screen={screen?'':undefined}>
    {screen?<header className={o.screenHead}><button type="button" className={o.back} onClick={screen.onClose} data-overdue-back="">‹ {screen.backLabel??'오늘'}</button>
      <h2>밀린 일 {total}</h2><span className={o.headSpace} aria-hidden="true"/></header>
      :<div className={d4.odHead}><h2>밀린 일 {total}건</h2></div>}
    {notice && <p role="status" className={d4.error}>{notice}</p>}
    {!items.length?<p className={d4.odEmpty}>밀린 일이 모두 정리됐어요.</p>:<div className={d4.odBody}>
      {groups.length>0 && <>
        <p className={o.lead}>Flow 단계는 Flow별로 모았어요. 날짜는 그대로 두고 ‘밀림’으로 표시해요.</p>
        <h3 className={o.sech}>Flow 단계 {flowCount}</h3>
        {groups.map(g=><section key={g.folderId} className={o.gcard} aria-label={g.title} data-overdue-flow={g.importId}>
          <div className={o.gh}><b>{g.title}</b><span className={o.badge}>Flow</span></div>
          <p className={o.ghSub}>{g.anchor && g.anchorName?g.anchorName+' '+Number(g.anchor.slice(5,7))+'/'+Number(g.anchor.slice(8))+' 기준 · ':''}밀린 {g.items.length}</p>
          {g.items.map(item=>row(item,true))}
          {g.canDelay?<button type="button" className={o.gf} disabled={readOnly||busy} onClick={()=>delay(g)} data-overdue-delay={g.importId}>
              <span>전체 미루기</span><small>{g.anchorName}도 같이</small><span className={o.chev} aria-hidden="true">›</span></button>
            :g.fixed?<p className={o.gfNote} data-overdue-fixed="">{g.anchorName}{josa(g.anchorName,'은','는')} 그대로예요. 밀린 단계는 하나씩 옮겨 주세요.</p>:null}
        </section>)}
      </>}
      {rest.length>0 && <>
        {split && <p className={o.lead} data-overdue-split-note="">날짜가 지났고 마감이 없는 일이에요. 하나씩 정하거나 그냥 두세요.</p>}
        {/* today2 r1 P3: with split on, missed repeats have left this list for good (today's '놓친 반복' line), so the group is
            just the tasks; its number is the rows below. */}
        <div className={o.sechRow}><h3 className={o.sech} data-overdue-rest-head="">{split?'할 일':'일반·반복'} {rest.length}</h3>
          <button type="button" className={o.pick} aria-pressed={picking} disabled={readOnly} data-overdue-pick=""
            onClick={()=>{setPicking(!picking);setChecked(new Set());if(open==='bulk')setOpen(null);}}>{picking?'고르기 끝':'골라 옮기기'}</button></div>
        {picking && <div className={d4.lead}>
          <button type="button" className={d4.mini} disabled={readOnly} onClick={()=>setChecked(all?new Set():new Set(rest.map(key)))}>{all?'선택 해제':'모두 선택'}</button>
          <button type="button" className={d4.mini} data-primary="" aria-expanded={open==='bulk'} disabled={readOnly||busy||!chosen.length} data-v4-bulk-move=""
            onClick={()=>setOpen(open==='bulk'?null:'bulk')}>고른 것 옮기기{chosen.length?' ('+chosen.length+')':''} ▾</button></div>}
        {picking && open==='bulk' && chosen.length>0 && <div className={d4.menuBox}><QuickDayList today={today} pick={day=>send(chosen,day)}/></div>}
        {rest.map(item=>row(item,false))}
      </>}
    </div>}
  </section>;
  if(!screen)return body;
  return <div ref={screenBox} className={o.screen} role="dialog" aria-modal="true" aria-label="밀린 일"
    onKeyDown={e=>{if(e.key==='Escape' && !e.nativeEvent.isComposing && !e.defaultPrevented){e.preventDefault();screen.onClose();}}}>{body}</div>;
}
