'use client';
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { batchTasks, checkCommand, convertToFolder, detachTask, transferTasks, type Destination, type TransferMode } from '../../../../lib/flow/task-unit/actions/commands';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuFolderUndoTarget, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { DateSheet, whenLabel } from '../line/DateSheet';
import { continueDay, continueDays, continueNote, continueOps, continuedCommand, shouldAskDone } from '../../../../lib/flow/task-unit/compute/task-detail';
import { LineMenu, LineMenuV4, type MenuAction, type QuickWhen } from '../today/LineMenu';
import { openOverdue, snack, usePreview, type Snack } from '../today/preview-context';
import { doneText, movedText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { addDays, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { MoveSheet } from '../today/MoveSheet';
import { insertLineBelow } from '../line/TuLineList';
import { followLine, lastEditEnd, recordTask } from '../line/TuLine';
// 기록 종류 v3 (preview accounts): the record sheet and the menu's 여기까지 row load only for them.
const RecordSheetFor = lazy(() => import('../today/record/RecordSlots').then(m => ({ default: m.RecordSheetFor })));
const RecordMenuRow = lazy(() => import('../today/record/RecordSlots').then(m => ({ default: m.RecordMenuRow })));
import v4 from '../today/TuTodayV4.module.css';
import {useFlows} from '../flows/FlowContext';
import { Toast } from '../today/Toast';
import { dropTarget, listenGestures } from './gestures';
import { deleteFolderForUndo,isFolderDeletionCurrent } from './folder-delete';
import sheet from '../today/TuToday.module.css';
import styles from './TaskActions.module.css';

type Transfer={ids:readonly string[];mode:TransferMode;direct:boolean;
  /** today-v4 D: opened from the menu's 날짜 고르기, so the month is shown at once. */
  calendar?:boolean};
type Notice={text:string;folderDelete?:TuFolderUndoTarget};
type Controls={openMenu:(id:string)=>void;childOf:string|null;memoId:string|null;closeMemo:(id:string)=>void;
  removeFolder:(id:string,withTasks:boolean)=>Promise<boolean>;
  beginSelect:()=>void;selecting:boolean;picking:boolean;selected:ReadonlySet<string>;moveGroup:(ids:readonly string[])=>void;
  /** A menu, move or progress sheet is open (the today-v4 + button hides). */
  modal:boolean;
  /** today-v4 (V11-2): the task shown in 자세히, and what that page does through the same paths as the menu. */
  detail:string|null;openDetail:(id:string)=>void;closeDetail:()=>void;
  setPercentFor:(id:string,percent:number)=>void;transfer:(id:string,mode:TransferMode)=>void;remove:(id:string)=>void};
const Context=createContext<Controls|null>(null);
export function useOptionalTaskActions(){return useContext(Context);}
export function useTaskActions(){const context=useContext(Context);if(!context)throw new Error('TaskActionsProvider');return context;}
export function TaskActionToast({store,notice,dismiss,failed}: {store:TuStore;notice:Notice;dismiss:()=>void;failed:()=>void}){
  const folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const held=useSyncExternalStore(store.subscribeStatus,store.getHeld,store.getHeld);
  const target=notice.folderDelete;
  const current=!target || isFolderDeletionCurrent(target,folders,held);
  useEffect(()=>{if(!current)dismiss();},[current,dismiss]);
  return current?<Toast message={notice.text} dismiss={dismiss} undo={()=>{dismiss();void store.undo(target).catch(failed);}}/>:null;
}
export function TaskActionsProvider({store,children}:{store:TuStore;children:ReactNode}){
  const flows=useFlows();
  const preview=usePreview();
  // Wide screens (V10-9): the ⋯ menu opens under its row, so the row it was opened from is kept.
  const [wide,setWide]=useState(false),[menuAnchor,setMenuAnchor]=useState<Element|null>(null),lastPress=useRef<Element|null>(null);
  const [menuInPast,setMenuInPast]=useState(false);
  useEffect(()=>{
    if(!preview)return;
    const q=matchMedia('(min-width: 700px)'),update=()=>setWide(q.matches);
    const down=(e:PointerEvent)=>{lastPress.current=e.target instanceof Element?e.target:null;};
    update();q.addEventListener('change',update);document.addEventListener('pointerdown',down,true);
    return ()=>{q.removeEventListener('change',update);document.removeEventListener('pointerdown',down,true);};
  },[preview]);
  const tasks=useSyncExternalStore(store.subscribe,store.getTasks,store.getTasks);
  const folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const [menu,setMenu]=useState<string|null>(null),[childOf,setChild]=useState<string|null>(null),[memoId,setMemo]=useState<string|null>(null);
  const [transfer,setTransfer]=useState<Transfer|null>(null),[selecting,setSelecting]=useState(false),[selected,setSelected]=useState<ReadonlySet<string>>(new Set());
  const [progress,setProgress]=useState<string|null>(null),[amount,setAmount]=useState(0),[record,setRecord]=useState<string|null>(null);
  const [lifted,setLifted]=useState<string|null>(null),[message,setMessage]=useState<Notice|null>(null),[error,setError]=useState('');
  // today-v4: a short notice with one action (알림 on a task without a time).
  const [hint,setHint]=useState<{text:string;label:string;run:()=>void;close?:string;dismiss?:()=>void}|null>(null);
  const [detail,setDetail]=useState<string|null>(null),[continuing,setContinuing]=useState<string|null>(null),[continuePick,setContinuePick]=useState(false);
  // A question that waits for an answer (100%) does not close by itself; plain notices close after 6 s.
  useEffect(()=>{if(!hint || hint.dismiss)return;const t=setTimeout(()=>setHint(null),6000);return ()=>clearTimeout(t);},[hint]);
  // The … menu was opened from a line being written (its edit ended a moment ago): a date change brings focus back to it.
  const fromEditing=useRef(false);
  const scope=useRef<HTMLDivElement>(null),busy=useRef(false);
  const dismiss=useCallback(()=>setMessage(null),[]);
  const task=tasks.find(r=>r.id===menu && !r.deleted_at);
  const current=transfer && tasks.find(r=>r.id===transfer.ids[0] && !r.deleted_at);
  useEffect(()=>{
    if(!selecting)return;
    const update=()=>{for(const button of scope.current?.querySelectorAll<HTMLElement>('[data-tu-select-line]')??[]){
      button.setAttribute('aria-pressed',String(selected.has(button.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine??'')));
    }};
    update();const el=scope.current;if(!el)return;
    const observer=new MutationObserver(update);observer.observe(el,{childList:true,subtree:true});return ()=>observer.disconnect();
  },[selecting,selected]);
  function cancel(){setMenu(null);setTransfer(null);setProgress(null);setRecord(null);setSelecting(false);setSelected(new Set());setLifted(null);setError('');}
  async function run(make:()=>TuOp[],success:string,d4?:(target:{firstOpId:string})=>Snack){
    if(busy.current || store.readOnly)return;
    setError('');busy.current=true;
    try{const ops=checkCommand(make());if(ops.length){await store.commitOps(ops);
      // today-v4 D: the shared 5 s notice ("11월 30일로 옮겼어요 · 보기", 되돌리기) instead of the toast.
      if(preview && d4)snack(d4({firstOpId:ops[0].opId}));else setMessage({text:success});}cancel();}
    catch(e){setError(e instanceof RangeError?e.message:'저장하지 못했습니다. 다시 시도해 주세요.');}
    finally{busy.current=false;}
  }
  async function removeFolder(folderId:string,withTasks:boolean){
    if(busy.current || store.readOnly)return false;
    busy.current=true;dismiss();setError('');
    try{
      const folderDelete=await deleteFolderForUndo(store,folderId,withTasks);
      setMessage({text:'이 기기에서 폴더를 지웠습니다.',folderDelete});
      return true;
    }catch{setError('폴더를 지우지 못했습니다.');return false;}
    finally{busy.current=false;}
  }
  function deliver(t:Transfer,d:Destination){
    if(flows&&t.mode==='move'){
      const dest=d.rowId?store.getTask(d.rowId):undefined;
      const when=d.when??dest;
      if(when?.do_date){
        for(const id of t.ids){const row=store.getTask(id);if(!row)continue;
          const max=flows.limit(row);
          const single=t.ids.length===1&&(dest?dest.folder_id===row.folder_id:d.folderId===undefined||d.folderId===row.folder_id)&&!d.parentId&&!dest?.parent_id;
          if((max&&when.do_date>max||single)&&flows.move(row,{do_unit:when.do_unit,do_date:when.do_date,do_time:d.when?.do_time===undefined?row.do_time:d.when.do_time})){cancel();return;}
        }
      }
    }
    const action=t.mode==='copy'?'복사했습니다.':'옮겼습니다.';
    const where=d.when?whenLabel({...d.when,do_time:d.when.do_time??null}):undefined;
    const prefix=d.when?.do_unit==='none'?'날짜 없음으로 ':d.when?.do_unit==='day'?where+'로 ':where?where+' 할 일로 ':'';
    const first=store.getTask(t.ids[0])?.title??'';
    const sub=t.ids.length===1?(first?'“'+first+'”':undefined):'“'+first+'” 외 '+(t.ids.length-1)+'건';
    const day=d.when?.do_unit==='day'&&d.when.do_date&&t.mode==='move'?d.when.do_date:null;
    void run(()=>transferTasks(store,t.ids,d,t.mode),prefix+action,
      target=>day?{text:movedText(day,t.ids.length),sub,view:day,undo:target}:{text:(prefix+action).replace('옮겼습니다.','옮겼어요').replace('복사했습니다.','복사했어요'),sub,undo:target});
  }
  function start(ids:readonly string[],mode:TransferMode='move'){
    if(!ids.length || store.readOnly)return;setMenu(null);setTransfer({ids:[...ids],mode,direct:false});dismiss();setError('');
  }
  function openMenu(id:string){if(store.readOnly)return;fromEditing.current=lastEditEnd.id===id && Date.now()-lastEditEnd.at<1500;
    const from=[lastPress.current,document.activeElement].map(el=>el instanceof Element?el.closest<HTMLElement>('[data-tu-line]'):null)
      .find(el=>el?.dataset.tuLine===id)??null;
    setMenuAnchor(from);setMenuInPast(!!from?.closest('[data-tu-scroll="past"]'));setMenu(id);setChild(null);setMemo(null);setError('');dismiss();}
  function choose(action:MenuAction){
    if(!task || store.readOnly)return;const id=task.id,base=task.seq;
    setMenu(null);
    if(action==='move' || action==='copy'){start([id],action);return;}
    if(action==='memo'){setMemo(id);return;}
    if(action==='child'){setChild(id);return;}
    if(action==='progress'){setAmount(task.percent);setProgress(id);return;}
    const h={id,at:Date.now(),opId:newOpId(),base};
    if(action==='skip'){
      const skipped=task.status!=='skipped';
      void run(()=>[{...h,kind:'task.set',group:'done',value:{status:skipped?'skipped':'open',percent:task.percent===100?0:task.percent,done_on:null}}],
        skipped?'안 하기로 했습니다.':'다시 하기로 했습니다.');return;
    }
    if(action==='notify'){void run(()=>[{...h,kind:'task.set',group:'notify',value:{notify_off:!task.notify_off}}],
      task.notify_off?'알림을 켰습니다.':'이 일의 알림을 껐습니다.');return;}
    if(action==='folder'){void run(()=>convertToFolder(store,task),'폴더로 만들었습니다.');return;}
    if(action==='detach'){void run(()=>detachTask(store,task),'하위 할 일을 따로 떼어 냈습니다.');return;}
    if(action==='delete')void run(()=>batchTasks(store,[id],'delete'),'지웠습니다.');
  }
  // today-v4 menu: the quick date row moves through the same path as 옮기기; 날짜 정하기 opens the move sheet.
  function quickWhen(quick:QuickWhen){
    if(!task || store.readOnly)return;
    if(quick==='pick'){start([task.id],'move');if(preview)setTransfer(old=>old?{...old,calendar:true}:old);return;}
    const day=localToday();
    const when=quick==='today'?{do_unit:'day' as const,do_date:day}:quick==='tomorrow'?{do_unit:'day' as const,do_date:addDays(day,1)}:
      {do_unit:'week' as const,do_date:addDays(startOfWeek(day),7)};
    setMenu(null);deliver({ids:[task.id],mode:'move',direct:false},{when});
    if(preview && fromEditing.current)followLine(task.id,when.do_unit,when.do_date);
  }
  function chooseV4(action:MenuAction|'done'|'below'|'detail'|'continue'){
    if(action==='below'){addBelow();return;}
    if(action==='detail'){if(task){setMenu(null);setDetail(task.id);}return;}
    if(action==='continue'){if(task){setMenu(null);setContinuing(task.id);}return;}
    // 기록 바꾸기: the record sheet for a goal or 진행률 task; a check task opens 자세히, where its record kind is chosen.
    if(action==='progress'){if(task && !store.readOnly){setMenu(null);if(recordTask(task))setRecord(task.id);else setDetail(task.id);}return;}
    if(action==='notify' && task && !(task.do_time && !task.parent_id)){
      const id=task.id;setMenu(null);
      setHint({text:'시간을 정한 일만 알림을 받을 수 있어요',label:'시간 정하기',run:()=>{setHint(null);start([id],'move');}});return;
    }
    if(action!=='done'){choose(action);return;}
    if(!task || store.readOnly)return;
    const done=task.status!=='done';setMenu(null);
    const title=task.title,id=task.id;
    // 기록 종류 v3: 끝냄 on a goal or 진행률 task is the ring (fills to the goal and ends; an ended one reopens with its number).
    if(preview && recordTask(task)){void import('../today/record/RecordSlots').then(m=>m.ringTask(store,id),()=>setError('저장하지 못했습니다. 다시 시도해 주세요.'));return;}
    void store.setDone(task.id,done,localToday()).then(()=>preview?snack({text:doneText(title,done),undo:'last',redoDone:done?id:undefined}):setMessage({text:done?'끝냈습니다.':'끝냄을 취소했습니다.'}),
      ()=>setError('저장하지 못했습니다. 다시 시도해 주세요.'));
  }
  // 아래에 할 일 추가: a new unsaved line right under the task (same day, folder and parent), focused inside the tap so
  // the phone keyboard opens. No keystroke is sent and the task itself is never written (title or deleted state).
  function addBelow(){
    if(!task || store.readOnly)return;
    const id=task.id;
    flushSync(()=>setMenu(null));
    if(!insertLineBelow(id))setError('이 줄 아래에 새 줄을 열지 못했습니다.');
  }
  function toggle(id:string){setSelected(before=>{const next=new Set(before);if(!next.delete(id))next.add(id);return next;});}
  function capture(e:MouseEvent){
    if(!(e.target instanceof Element) || e.target.closest('[data-tu-action-bar],[role="dialog"]'))return;
    if(transfer?.direct){
      const hit=dropTarget(e.target,store);if(!hit)return;
      e.preventDefault();e.stopPropagation();deliver(transfer,hit.target);return;
    }
    if(selecting){
      const id=e.target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine;if(!id || !store.getTask(id))return;
      e.preventDefault();e.stopPropagation();toggle(id);
    }
  }
  const live=useRef({selecting,transfer,menu,progress});
  live.current={selecting,transfer,menu,progress};
  const act=useRef({deliver,start,run});act.current={deliver,start,run};
  useEffect(()=>{
    const el=scope.current;if(!el)return;
    return listenGestures(el,{store,lift:setLifted,active:()=>!store.readOnly && !Object.values(live.current).some(Boolean),
      drop:(id,d)=>act.current.deliver({ids:[id],mode:'move',direct:true},d),move:id=>act.current.start([id],'move'),
      done:id=>void act.current.run(()=>batchTasks(store,[id],'done'),'끝냈습니다.')});
  },[store]);
  // today-v4 (V11-2): a long press on a line that is not being written opens 자세히. A single tap still edits it;
  // the ··· handle keeps its own long press (drag to move).
  useEffect(()=>{
    const el=scope.current;if(!preview || !el)return;
    let hold:{id:string;x:number;y:number;timer:ReturnType<typeof setTimeout>}|null=null,fired=0,released=0;
    const stop=()=>{if(hold)clearTimeout(hold.timer);hold=null;};
    const down=(e:PointerEvent)=>{
      const field=e.target instanceof Element?e.target.closest<HTMLTextAreaElement>('[data-tu-line] textarea[data-tu-title]'):null;
      stop();if(!field || field===document.activeElement || field.dataset.tuBlank==='true' || live.current.selecting || live.current.transfer)return;
      const id=field.dataset.tuTitle!;
      hold={id,x:e.clientX,y:e.clientY,timer:setTimeout(()=>{const h=hold;hold=null;if(!h || !store.getTask(h.id))return;fired=performance.now();
        if(document.activeElement instanceof HTMLElement)document.activeElement.blur();setMenu(null);setDetail(h.id);},500)};
    };
    const move=(e:PointerEvent)=>{if(hold && Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>10)stop();};
    // The release after a long press must not start editing the line: what comes while the finger is still down, and the
    // click right after it is lifted. The next real tap (on 자세히's back button, say) is not swallowed.
    const up=()=>{stop();if(fired && released<fired)released=performance.now();};
    const swallow=(e:Event)=>{const now=performance.now();
      if(fired && (released<fired?now-fired<3000:now-released<150)){e.preventDefault();e.stopPropagation();if(e.type==='focusin' && e.target instanceof HTMLElement)e.target.blur();}};
    el.addEventListener('pointerdown',down,true);el.addEventListener('pointermove',move,true);
    el.addEventListener('pointerup',up,true);el.addEventListener('pointercancel',up,true);el.addEventListener('scroll',stop,true);
    el.addEventListener('click',swallow,true);el.addEventListener('focusin',swallow,true);el.addEventListener('contextmenu',swallow,true);
    return ()=>{stop();el.removeEventListener('pointerdown',down,true);el.removeEventListener('pointermove',move,true);
      el.removeEventListener('pointerup',up,true);el.removeEventListener('pointercancel',up,true);el.removeEventListener('scroll',stop,true);
      el.removeEventListener('click',swallow,true);el.removeEventListener('focusin',swallow,true);el.removeEventListener('contextmenu',swallow,true);};
  },[preview,store]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape' && !e.isComposing)cancel();};
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  },[]);
  useEffect(()=>{
    const host=scope.current;if(!host || !(menu || progress || transfer && !transfer.direct))return;
    const dialog=host.querySelector<HTMLElement>('[data-tu-actions-modal] [role="dialog"]');
    const all=()=>Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,summary')??[]);
    all()[0]?.focus({preventScroll:true});
    const trap=(e:KeyboardEvent)=>{
      if(e.key!=='Tab')return;const controls=all();
      if(document.activeElement===(e.shiftKey?controls[0]:controls.at(-1))){e.preventDefault();(e.shiftKey?controls.at(-1):controls[0])?.focus();}
    };dialog?.addEventListener('keydown',trap);return ()=>dialog?.removeEventListener('keydown',trap);
  },[menu,progress,transfer]);
  function setPercent(){
    const row=progress && store.getTask(progress);if(!row)return;
    savePercent(row.id,amount);
  }
  // today-v4 (V11-1): 100% asks first and writes nothing until answered; it never finishes by itself.
  // 끝냄 saves the day's 100% record (which finishes the task, as before); 그대로 keeps it open at 100%.
  function savePercent(id:string,percent:number){
    const row=store.getTask(id);if(!row)return;
    const record=()=>{const now=store.getTask(id);return now?[{kind:'record.put' as const,id,base:now.seq,opId:newOpId(),at:Date.now(),day:localToday(),percent}]:[];};
    if(preview && shouldAskDone(row,percent)){
      cancel();
      setHint({text:'100%가 됐어요. 끝냄으로 할까요?',label:'끝냄',close:'그대로',
        run:()=>{setHint(null);void run(record,'끝냈습니다.');},
        dismiss:()=>{const now=store.getTask(id);if(!now)return;
          void run(()=>[{kind:'task.set',group:'done',id,base:now.seq,opId:newOpId(),at:Date.now(),value:{status:'open',percent:100,done_on:null}}],'진행률 100%를 저장했습니다.');}});
      return;
    }
    void run(record,'진행률 '+percent+'%를 저장했습니다.');
  }
  // 다른 날 이어 하기 (V11-3, 정리 v1): one command, the day keeps "N%까지" (or the number) and where it went.
  const noteOf=(id:string)=>{const row=store.getTask(id);return row?continueNote(row,store.getDayRecords(id),localToday()):null;};
  function continueTo(id:string,when:{do_unit:'day'|'week'|'month'|'year'|'none';do_date:string|null;do_time:string|null}){
    const row=store.getTask(id),note=noteOf(id);setContinuing(null);setContinuePick(false);if(!row || !note)return;
    const recorded=store.getDayRecords(id).find(r=>!r.deleted_at && r.day===row.do_date)?.percent??null;
    const ops=continueOps(row,when,localToday(),recorded);
    continuedCommand.set(row.id,ops[0].opId);
    void run(()=>ops,note+' 했어요. '+(when.do_unit==='day'&&when.do_date?continueDay(when.do_date):whenLabel(when))+'에 이어 해요.');
  }
  return <Context.Provider value={{openMenu,childOf,memoId,removeFolder,closeMemo:id=>setMemo(old=>old===id?null:old),selecting,picking:!!transfer?.direct,selected,
    modal:!!(menu||progress||record||transfer&&!transfer.direct||continuing),
    detail,openDetail:id=>{if(store.getTask(id)){setMenu(null);setDetail(id);}},closeDetail:()=>setDetail(null),
    setPercentFor:savePercent,transfer:(id,mode)=>start([id],mode),
    remove:id=>{void run(()=>batchTasks(store,[id],'delete'),'지웠습니다.').then(()=>{if(!store.getTask(id)||store.getTask(id)?.deleted_at)setDetail(old=>old===id?null:old);});},
    beginSelect:()=>{if(!store.readOnly){cancel();setSelecting(true);}},moveGroup:ids=>start(ids)}}>
    <div ref={scope} className={styles.scope} onClickCapture={capture} data-tu-selecting={selecting || undefined}
      data-tu-picking={transfer?.direct || undefined}
      onPointerDownCapture={e=>{if((selecting || transfer?.direct) && e.target instanceof Element && e.target.closest('[data-tu-line]'))e.preventDefault();}}>
      {children}
      {(transfer?.direct || selecting || lifted) && <div className={styles.tools} data-tu-action-bar="" role="region" aria-label="줄 조작">
        {transfer?.direct?<span>놓을 자리를 눌러 주세요.</span>:lifted?<span>놓을 자리에서 손을 떼세요.</span>:<>
          <span aria-live="polite">{selected.size}개 선택</span>
          <button type="button" disabled={!selected.size} onClick={()=>start([...selected])}>옮기기</button>
          <button type="button" disabled={!selected.size} onClick={()=>void run(()=>batchTasks(store,[...selected],'done'),'고른 일을 끝냈습니다.')}>끝냄</button>
          <button type="button" disabled={!selected.size} onClick={()=>void run(()=>batchTasks(store,[...selected],'delete'),'고른 일을 지웠습니다.')}>지우기</button>
        </>}
        {!lifted && <button type="button" onClick={cancel}>취소</button>}
      </div>}
      <div data-tu-actions-modal="">
        {task && (preview?<LineMenuV4 anchor={wide?menuAnchor:null} pastNote={menuInPast?()=>{cancel();openOverdue();}:undefined} task={task} imported={!!folders.find(f=>f.id===task.folder_id)?.source} choose={chooseV4} when={quickWhen} close={cancel}
          today={localToday()} nextWeek={addDays(startOfWeek(localToday()),7)} dayLabel={groupTitle(task.do_unit,task.do_date)}
          continueNote={noteOf(task.id)}
          recordRow={recordTask(task)?<Suspense fallback={null}><RecordMenuRow store={store} id={task.id} close={cancel} className={v4.detailRow} subClass={v4.sub}/></Suspense>:undefined}/>:
          <LineMenu task={task} imported={!!folders.find(f=>f.id===task.folder_id)?.source} choose={choose} close={cancel}/>)}
        {current && transfer && !transfer.direct && <MoveSheet calendar={transfer.calendar} title={transfer.ids.length===1?current.title:'고른 할 일 '+transfer.ids.length+'개'}
          maxDay={transfer.mode==='move'&&flows?flows.limit(current):null} onAnchor={current.folder_id&&flows?()=>{cancel();flows.openRun(current.folder_id!,'anchor');}:undefined} mode={transfer.mode} when={current} folders={folders} close={cancel}
          direct={()=>setTransfer({...transfer,direct:true})} choose={when=>deliver(transfer,{when})} chooseFolder={folderId=>deliver(transfer,{folderId})}/>}
        {continuing && store.getTask(continuing) && <div className={sheet.overlay} onClick={()=>{setContinuing(null);setContinuePick(false);}}><section className={sheet.sheet+' '+v4.contSheet} role="dialog" aria-modal="true"
          aria-label="다른 날 이어 하기" data-v4-continue-sheet="" onClick={e=>e.stopPropagation()}><h2>다른 날 이어 하기</h2>
          <p>{store.getTask(continuing)!.title} · {noteOf(continuing)} 했어요. 이어 할 날을 고르세요.</p>
          {/* 정리 v1: 내일 · 모레 · 다음 주 월 · 날짜 고르기 (the date sheet). */}
          {!continuePick?<div className={v4.contDays} role="group" aria-label="이어 할 날">{continueDays(localToday()).map(d=>
            <button type="button" key={d.key} data-v4-continue-day={d.key} onClick={()=>continueTo(continuing,d.when)}>{d.label}<small>{continueDay(d.when.do_date!)}</small></button>)}
            <button type="button" data-v4-continue-day="pick" onClick={()=>setContinuePick(true)}>날짜 고르기</button></div>:
          <DateSheet startTomorrow value={addDays(localToday(),1)} when={{do_unit:'day',do_date:addDays(localToday(),1),do_time:null}}
            chooseWhen={when=>continueTo(continuing,when)}/>}
          <button type="button" onClick={()=>{setContinuing(null);setContinuePick(false);}}>닫기</button></section></div>}
        {record && <Suspense fallback={null}><RecordSheetFor store={store} id={record} close={()=>setRecord(null)}/></Suspense>}
        {progress && <div className={sheet.overlay} onClick={cancel}><section className={sheet.sheet} role="dialog" aria-modal="true"
          aria-label="진행률" onClick={e=>e.stopPropagation()}><h2>진행률</h2>
          <div>{[0,20,40,60,80,100].map(v=><button type="button" key={v} aria-pressed={v===amount} onClick={()=>setAmount(v)}>{v}%</button>)}</div>
          <label>진행률 <input type="number" min={0} max={100} step={1} value={amount} onChange={e=>setAmount(Number(e.target.value))}/>%</label>
          <button type="button" onClick={setPercent} disabled={!Number.isInteger(amount)||amount<0||amount>100}>저장</button><button type="button" onClick={cancel}>닫기</button>
        </section></div>}
      </div>
      {message && <TaskActionToast key={message.folderDelete?.deleteBatch} store={store} notice={message} dismiss={dismiss}
        failed={()=>setError('되돌리지 못했습니다.')}/>}
      {hint && <div role="status" className={v4.hintToast} data-tu-hint=""><span>{hint.text}</span>
        <button type="button" onClick={hint.run}>{hint.label}</button><button type="button" aria-label={hint.close??'닫기'} onClick={()=>{const h=hint;setHint(null);h.dismiss?.();}}>{hint.close??'✕'}</button></div>}
      {error && <div role="alert" className={styles.error} data-tu-action-bar="">{error} <button type="button" onClick={()=>setError('')}>닫기</button></div>}
    </div>
  </Context.Provider>;
}
