'use client';
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { batchTasks, checkCommand, convertToFolder, copySubtask, detachTask, subEventRoots, transferTasks, type Destination, type TransferMode } from '../../../../lib/flow/task-unit/actions/commands';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { occurrenceOf } from '../../../../lib/flow/task-unit/repeat/commands';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { readBase, readDueBase } from '../../../../lib/flow/task-unit/model/task-base';
import { baseFollow, isBaseDay } from '../../../../lib/flow/task-unit/model/event-read';
import { linkNoticeNow } from '../../../../lib/flow/task-unit/store/link-rule';
import type { TuCommandUndoTarget, TuFolderUndoTarget, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import { whenLabel } from '../line/DateSheet';
import type { WhenTarget } from '../line/LineWhenEnd';
import { continueNote, shouldAskDone } from '../../../../lib/flow/task-unit/compute/task-detail';
import type { LineMenuChoice, MenuAction, QuickWhen } from '../today/LineMenu';
import { loadV4Parts, openOverdue, openRepeatDetail, openSaveStatus, snack, usePreview, v4Part, type Snack } from '../today/preview-context';
import { useFirstCut } from '../FirstCut';
import { FlowLineRow, repeatReviewTarget, taskReviewTarget } from '../loopa/MyFlowLine';
import { finishedFlowOf, ReviewEntryContext, useFlowNotesCall, type ReviewEntry } from '../loopa/notes-client';
import { PROGRESS_NOTES_WRITE } from '../../../../lib/flow/task-unit/model/record-extra';
import type { BlockTarget } from '../today/BlockWhenSheet';
import { doneText, movedText, movingText, subMovedText } from '../../../../lib/flow/task-unit/compute/today-d4';
import { clashToastText, findTaskTimeClashes } from '../../../../lib/flow/task-unit/compute/when-direct';
import { addDays, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { isOpenOngoing, ONGOING_WRITE } from '../../../../lib/flow/task-unit/model/ongoing-read';
import { slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
// Codex 4차 FIX 5 (G-02): the 옮기기·복사 sheet opens only after a choice in the menu, so it loads then, not with the first page.
const MoveSheet = lazy(() => import('../today/MoveSheet').then(m => ({ default: m.MoveSheet })));
import { SheetSection } from '../today/SheetShell';
import { insertLineBelow } from '../line/TuLineList';
import { followLine, lastEditEnd, recordTask } from '../line/TuLine';
// 기록 종류 v3 (preview accounts): the record sheet and the menu's 여기까지 row load only for them.
const RecordSheetFor = lazy(() => import('../today/record/RecordSlots').then(m => ({ default: m.RecordSheetFor })));
import v4 from '../today/TuTodayV4.module.css';
import {pausedFolders} from '../flows/run-model';
import {useFlows} from '../flows/FlowContext';
import { I3_WEEK_PICK, V14_UI } from '../v14-flag';
import type { BaseDateEdit } from '../line/BaseDateChange';
const BaseDateChange = lazy(() => import('../line/BaseDateChange'));
import { REWARD_V1 } from '../reward-flag';
// F6 할 일에서 Flow 보내기 (preview accounts, V14_UI): the send sheet and its draft builder load only when it opens (G-02).
const LazyFlowSendSheet = lazy(() => import('../flows/FlowSendSheet'));
import { Toast } from '../today/Toast';
import { useSendPhase } from '../today/use-send-phase';
import { DELETE_KEPT_TEXT, deleteKept, SAVE_STATUS_LABEL, sendNoticeText, startSendWatch, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { dropTarget, listenGestures } from './gestures';
import { deleteWithSubsText, liveSubCount, openSubIds } from '../../../../lib/flow/task-unit/actions/parent-done';
import { deleteTaskConfirmText, followersOf } from '../../../../lib/flow/task-unit/model/task-after';
import { parentDoneSnack, SWIPE_DONE_TEXT, swipeDoneSnack } from './parent-done-snack';
import { subDoneSnack } from '../today/sub-finish';
import { dragIds, pickWithModifiers } from '../../../../lib/flow/task-unit/actions/move-v2';
import { ownSubsLeft, readDragId, staysNote } from '../../../../lib/flow/task-unit/actions/drag-ids';
import type { MoveV2Kit } from './move-v2-drag';
import { deleteFolderForUndo,isFolderDeletionCurrent } from './folder-delete';
import sheet from '../today/TuToday.module.css';
// 묶음 5: '다른 할 일 아래로' (결정 #7: a task with subtasks is blocked first) and '폴더 바꾸기' load with the preview parts.
import { UNDER_BLOCK, underBlocked } from './under-words';
const UnderSheet=lazy(()=>loadV4Parts().then(m=>({default:m.moveV2Kit.UnderSheet})));
const FolderFind=lazy(()=>loadV4Parts().then(m=>({default:m.moveV2Kit.FolderFind})));
import styles from './TaskActions.module.css';
// 다른 날 이어 하기 (preview accounts only): loaded from the shared v4-parts chunk; non-interactive overlay while loading.
const ContinueSheet = v4Part('ContinueSheet', <div className={sheet.overlay} aria-busy="true" />);
const TaskWhenSheet = v4Part('TaskWhenSheet');
const BlockWhenSheet = v4Part('BlockWhenSheet');
// 옮기기 v2 (preview accounts): the [고르기] bars load with the preview parts.
const SelectBarV2 = v4Part('SelectBarV2');
// G-02 (Codex combined r4/r5): the ⋯ menus (both screens) are not on the first load. useLineMenu fetches their module while
// idle after the first screen and keeps it, so a press draws the menu at once, with no Suspense step.
import { useLineMenu } from '../today/line-menu-load';

type FollowSnap=import('./follow-deliver').FollowSnap;
let followKit:typeof import('./follow-deliver')|null=null;
type Transfer={ids:readonly string[];mode:TransferMode;direct:boolean;
  /** today-v4 D: opened from the menu's 날짜 고르기, so the month is shown at once. */
  calendar?:boolean;
  /** 묶음 3 Codex r1 FIX 3: from the [고르기] bar, so a picked day or folder first shows what changes. */
  confirm?:boolean};
/** watch (저장 믿음 12/1, Codex FIX): the change on its way to the server; the toast says 보내는 중 until it has an answer. */
// undo: the command the notice is about (Codex 3차 FIX 3): its 되돌리기 takes that one back, not a later edit.
type Notice={text:string;folderDelete?:TuFolderUndoTarget;undo?:TuCommandUndoTarget;watch?:SendWatch|null;
  /** 12/8 (반복 P2 QA): a 할 일 지우기's task.delete op ids; the server may keep the task (DELETE_KEPT_TEXT). */
  deletes?:readonly string[]};
/** 'folder-row': opened from a folder page row (12/7), which is not a write line: '하위 할 일 추가' goes to 자세히 there. */
type MenuFrom='folder-row';
type WeekSelection = {folderId:string; rows:()=>TuTask[]};
type Controls={openMenu:(id:string,from?:MenuFrom)=>void;childOf:string|null;memoId:string|null;closeMemo:(id:string)=>void;
  /** The 자세히 asked to start a 하위 할 일 (id, a number unique to the ask); TaskDetail's subAsk. */
  subAsk:{id:string;n:number}|null;
  removeFolder:(id:string,withTasks:boolean)=>Promise<boolean>;
  beginSelect:()=>void;selecting:boolean;picking:boolean;selected:ReadonlySet<string>;moveGroup:(ids:readonly string[])=>void;
  beginWeekSelect:(scope:WeekSelection)=>void;endWeekSelect:(folderId:string)=>void;weekFolderId:string|null;
  /** A menu, move or progress sheet is open (the today-v4 + button hides). */
  modal:boolean;
  /** today-v4 (V11-2): the task shown in 자세히, and what that page does through the same paths as the menu. */
  detail:string|null;openDetail:(id:string,block?:BlockTarget)=>void;closeDetail:()=>void;
  detailBlock?:BlockTarget;openBlockWhen:(block:BlockTarget)=>void;
  setPercentFor:(id:string,percent:number)=>void;transfer:(id:string,mode:TransferMode)=>void;remove:(id:string)=>void;
  /** 폴더 고르기 v1: 자세히 '폴더' moves the task straight to the folder picked (the same path as 옮기기 '다른 폴더로'). */
  toFolder:(id:string,folderId:string|null)=>void;
  /** 묶음 5 (하는 중 메뉴): the menu's date chips, 폴더 바꾸기 and 다른 할 일 아래로 for a task shown outside the list. */
  moveWhen:(id:string,quick:QuickWhen)=>void;pickFolder:(id:string)=>void;
  /** 핵심 줄 A (Codex FIX 1): the [언제] 알약 opens the 언제 창; 'due' from the red ~M/D (its 마감 line open). */
  openWhen:(id:string,part?:'due')=>void;
  changeBaseWhen:(id:string,when:NonNullable<Destination['when']>)=>void;
  /** 다음 묶음 E③: the 하는 중 nudge '폴더로 옮기기' asks as the menu's 폴더로 만들기 does. */
  folderConvert?:(id:string)=>void;
  /** 다른 할 일 아래로 from anywhere (the menu, 자세히): the 결정 #7 notice for a task with subtasks, else the pick sheet. */
  moveUnder:(id:string)=>void;
  /** F6 할 일에서 Flow 보내기: the 하위 할 일 that would become steps (0: not offered — no 하위 할 일, a 하위 할 일 itself, a
   *  repeat's task, not a preview account), and the send sheet over 자세히 or the menu. */
  flowSendCount?:(id:string)=>number;sendFlow?:(id:string)=>void;
  /** 메뉴 정리 1차 (12/10): 자세히's '하는 중으로' (only while ONGOING_WRITE is on) and the 기록하기 window's '다른 날 이어 하기'
   *  (preview accounts), the paths the line ⋯ used before. */
  toOngoing?:(id:string)=>void;continueTask?:(id:string)=>void;
  /** 오늘 화면 정리 2 — D5: the line (or repeat row, drag-timetable repeatDragId) being dragged; the phone shows its bottom
   *  band '여기 잠깐 두면 시간표로' while it is up. */
  lifted:string|null};
const Context=createContext<Controls|null>(null);
export function useOptionalTaskActions(){return useContext(Context);}
export function useTaskActions(){const context=useContext(Context);if(!context)throw new Error('TaskActionsProvider');return context;}
export function TaskActionToast({store,notice,dismiss,failed}: {store:TuStore;notice:Notice;dismiss:()=>void;failed:()=>void}){
  const folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const held=useSyncExternalStore(store.subscribeStatus,store.getHeld,store.getHeld);
  const target=notice.folderDelete;
  const current=!target || isFolderDeletionCurrent(target,folders,held);
  const phase=useSendPhase(store,notice.watch);
  const trouble=phase==='failed'||phase==='waiting'||phase==='unknown';
  // 12/8 (반복 P2 QA): a delete the server kept says so, once it has the answer, and stays so for this notice (a later sync
  // notice takes the store's one slot). Nothing is left to undo then (its history entry went with the answer, store/outbox
  // keepOthers), so no 되돌리기: a plain undo would take back an older change.
  const readSync=()=>store.getSyncNotice?.()??null;
  const sync=useSyncExternalStore(store.subscribeStatus,readSync,readSync);
  const keptNow=phase==='sent' && deleteKept(sync,notice.deletes);
  const [keptFor,setKeptFor]=useState<Notice|null>(null);
  useEffect(()=>{if(keptNow)setKeptFor(notice);},[keptNow,notice]);
  const kept=keptNow || keptFor===notice;
  // A refused folder delete is no longer "current", but its failure still shows (with 저장 상태).
  useEffect(()=>{if(!current && phase!=='failed')dismiss();},[current,phase,dismiss]);
  return current||phase==='failed'?<Toast message={kept?DELETE_KEPT_TEXT:notice.watch?sendNoticeText(phase,notice.text):notice.text} dismiss={dismiss} hold={phase==='sending'}
    extra={trouble?{label:SAVE_STATUS_LABEL,run:openSaveStatus}:undefined}
    undo={phase==='failed'||kept?undefined:()=>{dismiss();void store.undo(target??notice.undo).catch(failed);}}/>:null;
}
export function shouldDismissReview(args: {
  reviews: boolean;
  review: ReviewEntry | null;
  target: unknown;
  reviewed: TuTask | undefined;
  repeat: TuRepeat | undefined;
  round: TuOccurrence | undefined;
  importsLoaded: boolean;
}): boolean {
  const { reviews, review, target, reviewed, repeat, round, importsLoaded } = args;
  if (!review || target) return false;
  if (!reviews) return true;
  if (review.target === 'task') {
    if (!reviewed || reviewed.deleted_at || reviewed.status !== 'done' || reviewed.done_on !== review.day) return true;
    return importsLoaded;
  }
  if (!repeat || repeat.deleted_at || !round || round.deleted_at || round.status !== 'done') return true;
  return importsLoaded;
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
  const [confirmMove,setConfirmMove]=useState<{t:Transfer;d:Destination}|null>(null);
  const [baseEdit,setBaseEdit]=useState<BaseDateEdit|null>(null);
  const [transfer,setTransfer]=useState<Transfer|null>(null),[selecting,setSelecting]=useState(false),[selected,setSelected]=useState<ReadonlySet<string>>(new Set());
  const [week,setWeek]=useState<WeekSelection|null>(null);
  const weekScope=useRef<WeekSelection|null>(null);
  const pickedRows=useRef(new Map<string,TuTask>());
  const endWeekSelect=useCallback((folderId:string)=>{
    if(weekScope.current?.folderId!==folderId)return;
    weekScope.current=null;pickedRows.current.clear();setWeek(null);setSelecting(false);setSelected(new Set());
    setTransfer(null);setConfirmMove(null);setError('');
  },[]);
  const [progress,setProgress]=useState<string|null>(null),[amount,setAmount]=useState(0),[record,setRecord]=useState<string|null>(null);
  const [lifted,setLifted]=useState<string|null>(null),[message,setMessage]=useState<Notice|null>(null),[error,setError]=useState('');
  // today-v4: a short notice with one action (알림 on a task without a time).
  const [hint,setHint]=useState<{text:string;label:string;run:()=>void;close?:string;dismiss?:()=>void}|null>(null);
  const [detailTarget,setDetail]=useState<string|{id:string;block:BlockTarget}|null>(null),[whenFor,setWhenFor]=useState<WhenTarget|null>(null),[continuing,setContinuing]=useState<string|null>(null);
  const detail=typeof detailTarget==='string'?detailTarget:detailTarget?.id??null;
  const [blockWhen,setBlockWhen]=useState<BlockTarget|null>(null);
  const [subAsk,setSubAsk]=useState<{id:string;n:number}|null>(null),menuFrom=useRef<MenuFrom|null>(null);
  // An ask belongs to the 자세히 it opened: another task's 자세히 (or none) drops it.
  useEffect(()=>{setSubAsk(old=>old && old.id!==detail?null:old);},[detail]);
  const [under,setUnder]=useState<string[]|null>(null),[folderPick,setFolderPick]=useState<string|null>(null);
  // 12/4 rule A (mockup s7): the task 폴더로 만들기 asks about (the sheet comes with the preview parts).
  const [folderAsk,setFolderAsk]=useState<string|null>(null);
  // 일정 줄 2a (Codex FIX 10): the task whose 지우기 asks what to do with the 일정 under it.
  const [eventAsk,setEventAsk]=useState<string|null>(null);
  // Codex 4차 FIX 5 (G-02): the sheet and its keep command load on first use, not with the first page.
  const [eventKit,setEventKit]=useState<typeof import('./EventDeleteSheet')|null>(null);
  const loadEventKit=()=>import('./EventDeleteSheet').then(m=>{setEventKit(m);return m;});
  // F6 (mockup flow-task-send-v2): the task whose 하위 할 일 are being sent; ask = a task of a folder taken from a Flow (⑤).
  const [flowSend,setFlowSend]=useState<{id:string;ask:boolean}|null>(null);
  // A question that waits for an answer (100%) does not close by itself; plain notices close after 6 s.
  useEffect(()=>{if(!hint || hint.dismiss)return;const t=setTimeout(()=>setHint(null),6000);return ()=>clearTimeout(t);},[hint]);
  // The … menu was opened from a line being written (its edit ended a moment ago): a date change brings focus back to it.
  const fromEditing=useRef(false);
  const scope=useRef<HTMLDivElement>(null),busy=useRef(false),anchor=useRef<string|null>(null);
  // 핵심 줄 A (Codex FIX 1): a [언제] 알약 inside (TuLine, which cannot reach this context) asks for the 언제 창 (askWhen).
  useEffect(()=>{const el=scope.current;if(!el)return;
    const on=(e:Event)=>{const d=(e as CustomEvent<WhenTarget>).detail;if(store.readOnly||!store.getTask(d.id))return;
      e.preventDefault();e.stopPropagation();setMenu(null);setWhenFor({id:d.id,part:d.part});};
    el.addEventListener('tu-open-when',on);return ()=>el.removeEventListener('tu-open-when',on);},[store]);
  // 옮기기 v2: the lines on screen, top to bottom (Shift ranges, a drag of chosen lines, 모두 고르기).
  const lineOrder=()=>{const seen=new Set<string>();
    const eligible=week?new Set(week.rows().map(row=>row.id)):null;
    for(const el of scope.current?.querySelectorAll<HTMLElement>('[data-tu-line]')??[]){const id=el.dataset.tuLine,row=id?store.getTask(id):undefined;
      if(id && row && !row.deleted_at && (!eligible||eligible.has(id)) && el.getClientRects().length)seen.add(id);}
    if(eligible)for(const id of eligible)seen.add(id);
    return [...seen];};
  function selectMany(next:Set<string>){
    if(week){
      const before=pickedRows.current, eligible=new Map(week.rows().map(row=>[row.id,row]));
      const after=new Map<string,TuTask>();
      for(const id of next){const row=eligible.get(id);if(row)after.set(id,before.get(id)??row);}
      pickedRows.current=after;setSelected(new Set(after.keys()));
    }else setSelected(next);
  }
  const dismiss=useCallback(()=>setMessage(null),[]);
  const task=tasks.find(r=>r.id===menu && !r.deleted_at);
  const menus=useLineMenu(!!menu);
  const cut=useFirstCut(), notes=useFlowNotesCall();
  const reviews=!preview && !!notes && PROGRESS_NOTES_WRITE && !store.readOnly && store.durable!==false;
  const [review,setReview]=useState<ReviewEntry|null>(null);
  const offerReview=useCallback((entry:ReviewEntry|null)=>{
    setReview(entry);
    // The default screen uses a toast. Report only a new check, never a visit to the review editor.
    if(!notes || !entry || entry.open || entry.target!=='task')return;
    const row=store.getTask(entry.id);
    if(row?.done_on!==entry.day || !taskReviewTarget(row,flows?.imports,cut))return;
    const flowId=finishedFlowOf(store,flows?.imports,entry.id);
    if(flowId)void notes({kind:'follow',flowId,counted:null,finished:true}).catch(()=>null);
  },[store,notes,flows?.imports,cut]);
  const dismissReview=useCallback(()=>setReview(null),[]);
  const menuReview=reviews && taskReviewTarget(task,flows?.imports,cut);
  const reviewed=review?.target==='task'?store.getTask(review.id):undefined;
  const readRepeat=()=>review?.target==='repeat'?store.getRepeats().find(r=>r.id===review.id):undefined;
  const readRound=()=>review?.target==='repeat'?occurrenceOf(store,review.id,review.day):undefined;
  const repeat=useSyncExternalStore(store.subscribe,readRepeat,readRepeat);
  const round=useSyncExternalStore(store.subscribe,readRound,readRound);
  const target=reviews && review && (review.target==='repeat'?repeatReviewTarget(repeat,round,flows?.imports,cut):
    reviewed?.done_on===review.day && taskReviewTarget(reviewed,flows?.imports,cut));
  const importsLoaded=!!flows?.state || (flows?.imports?.length ?? 0)>0;
  const dropReview=shouldDismissReview({reviews,review,target,reviewed,repeat,round,importsLoaded});
  useEffect(()=>{if(dropReview)dismissReview();},[dropReview,dismissReview]);
  const current=transfer && tasks.find(r=>r.id===transfer.ids[0] && !r.deleted_at);
  useEffect(()=>{
    if(!selecting)return;
    const update=()=>{const eligible=week?new Set(week.rows().map(row=>row.id)):null;
      for(const button of scope.current?.querySelectorAll<HTMLElement>('[data-tu-select-line]')??[]){
      const id=button.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine??'';
      button.setAttribute('aria-pressed',String(selected.has(id)));
      if(eligible&&!eligible.has(id)&&!selected.has(id))button.setAttribute('aria-disabled','true');
      else button.removeAttribute('aria-disabled');
    }};
    update();const el=scope.current;if(!el)return;
    const observer=new MutationObserver(update);observer.observe(el,{childList:true,subtree:true});return ()=>observer.disconnect();
  },[selecting,selected,week,tasks]);
  function cancel(){weekScope.current=null;pickedRows.current.clear();setWeek(null);setConfirmMove(null);setMenu(null);setTransfer(null);setProgress(null);setRecord(null);setSelecting(false);setSelected(new Set());setLifted(null);setError('');setUnder(null);setFolderPick(null);setFolderAsk(null);setEventAsk(null);setFlowSend(null);anchor.current=null;}
  async function run(make:()=>TuOp[],success:string,d4?:(target:{firstOpId:string},ops:readonly TuOp[])=>Snack){
    if(busy.current || store.readOnly)return;
    setError('');busy.current=true;
    try{const ops=checkCommand(make());if(ops.length){const watch=startSendWatch(store,[...new Set(ops.map(op=>op.id))],ops[0].opId);await store.commitOps(ops);
      // today-v4 D: the shared 5 s notice ("11월 30일로 옮겼어요 · 보기", 되돌리기) instead of the toast.
      // 12/8: a 지우기 (only task.delete ops) tells the toast its ops, to read whether the server kept the task.
      const deletes=ops.every(op=>op.kind==='task.delete')?ops.map(op=>op.opId):undefined;
      if(preview && d4)snack(d4({firstOpId:ops[0].opId},ops));else setMessage({text:success,undo:{firstOpId:ops[0].opId},watch,...(deletes?{deletes}:{})});}cancel();}
    catch(e){setError(e instanceof RangeError?(e.message==='linked-too-many'?linkNoticeNow()?.LINKED_TOO_MANY_TEXT??e.message:e.message):'저장하지 못했습니다. 다시 시도해 주세요.');}
    finally{busy.current=false;}
  }
  async function removeFolder(folderId:string,withTasks:boolean){
    if(busy.current || store.readOnly)return false;
    busy.current=true;dismiss();setError('');
    try{
      const watch=startSendWatch(store,[folderId]);
      const folderDelete=await deleteFolderForUndo(store,folderId,withTasks);
      setMessage({text:'폴더를 지웠습니다.',folderDelete,watch});
      return true;
    }catch(e){
      // r4 rule 3 (날짜 미정 일정 보관): a folder holding date rules is not deleted until they are turned off ('규칙 먼저 끄기',
      // series-folder-hint, loaded only then for G-02).
      if(e instanceof RangeError && e.message==='series-folder')void import('./series-folder-hint').then(m=>m.seriesFolderHint(store,(e as RangeError&{series?:string[]}).series??[],setHint,setError),()=>setError('폴더를 지우지 못했습니다.'));
      else setError('폴더를 지우지 못했습니다.');
      return false;
    }
    finally{busy.current=false;}
  }
  function remaining(ids:readonly string[]){
    const live=new Set(lineOrder());
    const kept=ids.filter(id=>live.has(id));
    if(kept.length<ids.length){
      selectMany(new Set(kept));
      snack({text:(ids.length-kept.length)+'개는 다른 기기에서 바뀌어 뺐어요'});
      if(!kept.length)cancel();
    }
    return kept;
  }
  // A date picker can outlive its first selected row. Trim both the picker and
  // the confirmation, including when the final row leaves while either is open.
  useEffect(()=>{
    if(!transfer?.confirm || busy.current)return;
    const ids=remaining(transfer.ids);
    if(!ids.length || ids.length===transfer.ids.length)return;
    setTransfer({...transfer,ids});
    setConfirmMove(old=>old?{...old,t:{...old.t,ids}}:null);
  },[tasks,transfer]);
  function deliver(t:Transfer,d:Destination,baseSheet=false){
    if(t.confirm){
      t={...t,ids:remaining(t.ids)};
      if(!t.ids.length)return;
    }
    if(week && t.mode==='move' && d.when){
      void saveWeekSelection(t.ids,d,whenLabel({...d.when,do_time:d.when.do_time??null}));
      return;
    }
    const when=d.when;
    if(baseSheet && preview && I3_WEEK_PICK && t.mode==='move' && when && t.ids.some(id=>isBaseDay(store.getTask(id)))){
      if(when.do_unit!=='day' && when.do_unit!=='none'){
        snack({text:'기준 날은 하루를 고르거나 날짜를 뺄 수 있어요.'});return;
      }
      // A repeating anchor with no follow-up question takes the original sender
      // and 5-second notice directly, without even preparing a second set of ops.
      if(store.getAnchorSeries?.().some(s=>!s.deleted_at && s.anchor_task_id && t.ids.includes(s.anchor_task_id))
        && !tasks.some(row=>!row.deleted_at && [readBase(row.own_values),readDueBase(row.own_values)]
          .some(link=>link && t.ids.includes(link.id)))){
        deliverLegacy(t,d);return;
      }
      // A pre-v1.4 import may still use its server anchor edit. Keep that owner's date limit.
      for(const id of t.ids){
        const row=store.getTask(id),limit=row && flows?.limit(row);
        if(row && limit && when.do_date && when.do_date>limit){
          flows?.move(row,{do_unit:when.do_unit,do_date:when.do_date,do_time:when.do_time??null});return;
        }
      }
      try{
        const ops=transferTasks(store,t.ids,d,'move');
        if(ops.length)setBaseEdit({rows:tasks,ops,ids:t.ids,saveSeries:()=>deliverLegacy(t,d)});
        setWhenFor(null);cancel();
      }catch(e){snack({text:e instanceof RangeError?e.message:'기준 날을 바꾸지 못했어요.'});}
      return;
    }
    deliverLegacy(t,d);
  }
  function deliverLegacy(t:Transfer,d:Destination){
    if(!baseFollow()){deliverNow(t,d,null);return;}
    if(followKit){deliverNow(t,d,followKit.followSnap(store,t,d));return;}
    void import('./follow-deliver').then(m=>{followKit=m;deliverNow(t,d,m.followSnap(store,t,d));},()=>deliverNow(t,d,null));
  }
  /** snap: the notice's words for the move (a snap, or a 기준 날's followers) and the snapped task's link (add). */
  function deliverNow(t:Transfer,d:Destination,snap:FollowSnap|null){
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
    // 오늘 화면 정리 2 — D5 (규칙 3, 질문 5): a subtask with its own time stays where it is when the task above moves away.
    const to=d.when??(d.rowId?store.getTask(d.rowId):undefined);
    const stays=t.mode==='move' && !d.parentId?staysNote(ownSubsLeft(store.getTasks(),t.ids,to?{do_unit:to.do_unit,do_date:to.do_date??null}:undefined)):null;
    // 12/4 rule A (mockup s4): one 하위 할 일 put on a day keeps its task — "견적 받기를 12/5 금요일로 옮겼어요".
    const lone=t.ids.length===1 && !!store.getTask(t.ids[0])?.parent_id && !d.parentId && !(d.rowId && store.getTask(d.rowId)?.parent_id);
    const prevSingle=t.ids.length===1 && t.mode==='move'?store.getTask(t.ids[0]):undefined;
    const todayNow=localToday();
    const isClearTime=!!prevSingle && d.when?.do_unit==='day' && d.when.do_date===prevSingle.do_date && d.when.do_time===null && !!prevSingle.do_time;
    const isSetTime=!!prevSingle && d.when?.do_unit==='day' && !!d.when.do_date && !!d.when.do_time
      && ((prevSingle.do_unit==='day' && prevSingle.do_date===d.when.do_date) || prevSingle.do_unit==='none');
    const setClashes=isSetTime && prevSingle && d.when?.do_date && d.when.do_time
      ? findTaskTimeClashes(store,prevSingle.id,d.when.do_date,d.when.do_time,prevSingle.own_values,todayNow,pausedFolders(folders,flows?.imports??[]))
      : [];
    const accountTimedOn=(store.getSettings?.() as {notifications?:{timed?:unknown}}|undefined)?.notifications?.timed!==false;
    const clearHadAlarm=isClearTime && !!prevSingle && accountTimedOn && !prevSingle.notify_off;
    const clearPrevClock=isClearTime && prevSingle?.do_time?prevSingle.do_time.slice(0,5):'';
    const clearParent=isClearTime && prevSingle?.parent_id?store.getTask(prevSingle.parent_id):undefined;
    const clearParentName=clearParent && !clearParent.deleted_at?(clearParent.title.trim()||'제목 없음'):null;
    void run(()=>{
      const ops=transferTasks(store,t.ids,d,t.mode);
      snap?.add?.(ops);
      return ops;
    },prefix+action,
      (target,ops)=>{
        if(isClearTime && prevSingle){
          const title=prevSingle.title.trim()||'제목 없음';
          const stay=clearParentName?clearParentName+' 아래에 그대로 있어요.':prevSingle.do_date===todayNow?'오늘 목록에 그대로 있어요.':'날짜는 그대로예요.';
          return {
            text:title+' 시간을 뺐어요.',
            sub:(clearHadAlarm && clearPrevClock?clearPrevClock+' 알림도 껐어요. ':'')+stay,
            undo:target,
            ...(clearHadAlarm && clearPrevClock?{undoText:'되돌렸어요 · '+clearPrevClock+' 알림도 다시 켰어요'}:{}),
          };
        }
        if(isSetTime && prevSingle && d.when?.do_time){
          const clock=d.when.do_time.slice(0,5);
          return {
            text:clock+'에 하기로 했어요.',
            sub:setClashes.length?clashToastText(setClashes):(prevSingle.title.trim()||'제목 없음'),
            undo:target,
          };
        }
        const dropped=ops.filter(op=>op.kind==='block.delete').length;
        const droppedNote=dropped>0?`나눠 둔 시간 ${dropped}개는 뺐어요`:null;
        const onDay=lone?day ?? (to?.do_unit==='day' && t.mode==='move'?to.do_date??null:null):null;
        const fullSub=[onDay?null:sub,snap?snap.words:null,droppedNote,stays].filter(Boolean).join(' · ')||undefined;
        if(onDay)return {text:subMovedText(first,onDay),pending:movingText(onDay,1),sub:fullSub,view:onDay,undo:target};
        return day
          ? {text:movedText(day,t.ids.length),pending:movingText(day,t.ids.length),sub:fullSub,view:day,undo:target}
          : {text:(prefix+action).replace('옮겼습니다.','옮겼어요').replace('복사했습니다.','복사했어요'),sub:fullSub,undo:target};
      });
  }
  function start(ids:readonly string[],mode:TransferMode='move',confirm=false){
    if(mode==='copy' && ids.length===1 && store.getTask(ids[0])?.parent_id){
      if(store.readOnly)return;
      setDetail(null);
      void run(()=>copySubtask(store,ids[0]),'하위 할 일을 복사했어요.',undo=>({text:'같은 할 일 아래에 복사했어요',undo}));
      return;
    }
    if(!ids.length || store.readOnly)return;setMenu(null);setTransfer({ids:[...ids],mode,direct:false,...(confirm?{confirm:true}:{})});dismiss();setError('');
  }
  function openMenu(id:string,origin?:MenuFrom){if(store.readOnly)return;fromEditing.current=lastEditEnd.id===id && Date.now()-lastEditEnd.at<1500;
    menuFrom.current=origin??null;
    const from=[lastPress.current,document.activeElement].map(el=>el instanceof Element?el.closest<HTMLElement>('[data-tu-line]'):null)
      .find(el=>el?.dataset.tuLine===id)??null;
    setMenuAnchor(from);setMenuInPast(!!from?.closest('[data-tu-scroll="past"]'));setMenu(id);setChild(null);setMemo(null);setError('');dismiss();dismissReview();}
  function choose(action:MenuAction){
    if(!task || store.readOnly)return;const id=task.id,base=task.seq;
    setMenu(null);
    if(action==='move' || action==='copy'){start([id],action);return;}
    if(action==='memo'){setMemo(id);return;}
    if(action==='child'){if(menuFrom.current==='folder-row'){openSubWrite(id);return;}setChild(id);return;}
    if(action==='progress'){setAmount(task.percent);setProgress(id);return;}
    const h={id,at:Date.now(),opId:newOpId(),base};
    if(action==='skip'){
      const skipped=task.status!=='skipped';
      void run(()=>[{...h,kind:'task.set',group:'done',value:{status:skipped?'skipped':'open',percent:task.percent===100?0:task.percent,done_on:null}}],
        skipped?'안 하기로 했습니다.':'다시 하기로 했습니다.');return;
    }
    if(action==='notify'){void run(()=>[{...h,kind:'task.set',group:'notify',value:{notify_off:!task.notify_off}}],
      task.notify_off?'알림을 켰습니다.':'이 일의 알림을 껐습니다.');return;}
    // 12/4 rule A (mockup s7): preview accounts see what changes first (FolderConvertSheet); the button runs the same command.
    if(action==='folder'){if(preview && kit)setFolderAsk(id);else void run(()=>convertToFolder(store,task),'폴더로 만들었습니다.');return;}
    if(action==='detach'){void run(()=>detachTask(store,task),'하위 할 일을 따로 떼어 냈습니다.');return;}
    if(action==='delete'){
      if(followersOf(tasks,id).length>0 && !window.confirm(deleteTaskConfirmText(tasks,id)))return;
      askDelete(id);
    }
  }
  // 일정 줄 2a (Codex FIX 10): a task with 일정 under it asks first ([일정은 남기기] is the default; without the preview parts it
  // simply keeps them). Either way one command, one 되돌리기.
  function askDelete(id:string){
    if(!subEventRoots(store.getTasks(),id).length){void deleteNow(id);return;}
    // Codex 4차 FIX 5 (G-02): the sheet, its keep command and its notice come in one module on first use.
    loadEventKit().then(m=>{if(preview)setEventAsk(id);else void deleteKeeping(m,id);},()=>setError('저장하지 못했습니다. 다시 시도해 주세요.'));
  }
  const goneDetail=(id:string)=>()=>{if(!store.getTask(id)||store.getTask(id)?.deleted_at)setDetail(old=>(typeof old==='string'?old:old?.id)===id?null:old);};
  function deleteNow(id:string){return run(()=>batchTasks(store,[id],'delete'),deletedText(id)).then(goneDetail(id));}
  function deleteKeeping(m:NonNullable<typeof eventKit>,id:string){return run(()=>m.deleteKeepingEvents(store,id),m.keptDeleteText(store,id)).then(goneDetail(id));}
  // F6 (mockup flow-task-send-v2 ①, 기획 §4–5): offered for a top task with live 하위 할 일 (preview accounts, V14_UI, Flow
  // access); never for a 하위 할 일 or a task made from a repeat (반복 보내기 is hidden in the first version).
  function flowSendCount(id:string){
    if(!preview || !V14_UI || !flows || store.readOnly)return 0;
    const row=store.getTask(id);if(!row || row.deleted_at || row.parent_id || row.repeat_from)return 0;
    return store.getTasks().filter(t=>t.parent_id===id && !t.deleted_at).length;
  }
  function sendFlow(id:string){
    if(!flowSendCount(id))return;const row=store.getTask(id)!;
    const folder=row.folder_id?folders.find(f=>f.id===row.folder_id && !f.deleted_at):undefined;
    setMenu(null);setFlowSend({id,ask:!!folder?.source});
  }
  // 12/4 rule A (mockup s11): a task with 하위 할 일 takes them along — "이사 준비와 하위 3개를 지웠어요" (the same 되돌리기).
  function deletedText(id:string){const row=store.getTask(id);
    return (row && deleteWithSubsText(row.title,liveSubCount(store.getTasks(),id)))??'지웠습니다.';}
  // today-v4 menu: the quick date row moves through the same path as 옮기기; 날짜 정하기 opens the move sheet.
  function quickWhen(quick:QuickWhen){if(task)moveWhen(task.id,quick);}
  function moveWhen(id:string,quick:QuickWhen){
    const task=store.getTask(id);
    if(!task || task.deleted_at || store.readOnly)return;
    if(quick==='pick'){start([task.id],'move');if(preview)setTransfer(old=>old?{...old,calendar:true}:old);return;}
    const day=localToday();
    const when=quick==='today'?{do_unit:'day' as const,do_date:day}:quick==='tomorrow'?{do_unit:'day' as const,do_date:addDays(day,1)}:
      {do_unit:'week' as const,do_date:addDays(startOfWeek(day),7)};
    setMenu(null);deliver({ids:[task.id],mode:'move',direct:false},{when});
    if(preview && fromEditing.current)followLine(task.id,when.do_unit,when.do_date);
  }
  function moveUnder(id:string){
    if(store.readOnly || !store.getTask(id))return;setMenu(null);
    if(underBlocked(store.getTasks(),[id]))snack({text:UNDER_BLOCK});else setUnder([id]);
  }
  function chooseV4(action:LineMenuChoice){
    if(action==='below'){addBelow();return;}
    // 묶음 5: 다른 할 일 아래로 — blocked with a notice for a task that has subtasks (결정 #7), else the pick sheet.
    if(action==='under'){
      if(task)moveUnder(task.id);
      return;
    }
    if(action==='folderPick'){if(task && !store.readOnly){setMenu(null);setFolderPick(task.id);}return;}
    if(action==='detail'){if(task){setMenu(null);setDetail(task.id);}return;}
    // 기록하기 (다음 묶음 C②): the record window for any task — a check task writes a percent or a line there too; a 하위 할 일
    // opens the window of the task above with it chosen (RecordSheetFor).
    if(action==='progress'){if(task && !store.readOnly){setMenu(null);setRecord(task.id);}return;}
    if(action!=='done'){choose(action);return;}
    if(!task || store.readOnly)return;
    const done=task.status!=='done';setMenu(null);
    const title=task.title,id=task.id;
    // 기록 종류 v3: 끝냄 on a goal or 진행률 task is the ring (fills to the goal and ends; an ended one reopens with its number).
    if(preview && recordTask(task)){void import('../today/record/RecordSlots').then(m=>m.ringTask(store,id),()=>setError('저장하지 못했습니다. 다시 시도해 주세요.'));return;}
    const day=localToday();
    // 다음 묶음 C①: a 하위 할 일 gets the 끝내기 막대 too (its last one asks to end the task above).
    void store.setDone(task.id,done,day).then(()=>preview?snack(subDoneSnack(store,id,done,parentDoneSnack(store,id,title,done,{text:doneText(title,done),undo:'last',redoDone:done?id:undefined,
      ...(done?{finish:{taskId:id,day}}:{})}))):setMessage({text:done?'끝냈습니다.':'끝냄을 취소했습니다.',watch:startSendWatch(store,[id])}),
      ()=>setError('저장하지 못했습니다. 다시 시도해 주세요.'));
  }
  // '하는 중' 모델 v2 (12/1): the date and time stay; the task moves to the 하는 중 row and is never 밀림. 되돌리기 undoes it.
  // 메뉴 정리 1차 (12/10): asked from 자세히 (the line ⋯ no longer has it).
  function toOngoing(id:string){
    const t=store.getTask(id);
    if(!t || t.deleted_at || store.readOnly)return;
    const day=localToday(),start=slashDay(t.first_date??t.do_date??day);
    // The command module loads here, off the initial path (G-02).
    void import('../../../../lib/flow/task-unit/model/ongoing').then(m=>run(()=>{const now=store.getTask(id);return now && !now.deleted_at?[m.startOngoingOp(now,{opId:newOpId(),at:Date.now(),today:day})]:[];},'하는 중으로 옮겼어요.',
      target=>({text:'하는 중으로 옮겼어요',sub:'“'+t.title+'” · 시작 '+start,undo:target})),()=>setError('저장하지 못했습니다. 다시 시도해 주세요.'));
  }
  // 아래에 할 일 추가: a new unsaved line right under the task (same day, folder and parent), focused inside the tap so
  // the phone keyboard opens. No keystroke is sent and the task itself is never written (title or deleted state).
  function addBelow(){
    if(!task || store.readOnly)return;
    const id=task.id;
    flushSync(()=>setMenu(null));
    if(!insertLineBelow(id))setError('이 줄 아래에 새 줄을 열지 못했습니다.');
  }
  // 하위 할 일 추가 from a folder page row (12/7, Codex folder-add-sim ④): no write line is under that row, so the task's
  // 자세히 opens with 하위 할 일 and its write line, as its '+ 하위 할 일' chip does; inside the tap (a phone keyboard comes up).
  function openSubWrite(id:string){
    flushSync(()=>setMenu(null));
    flushSync(()=>{setDetail(id);setSubAsk(old=>({id,n:Math.max(Date.now(),(old?.n??0)+1)}));});
  }
  async function saveWeekSelection(ids:readonly string[],destination:Destination,label:string){
    const selection=weekScope.current;
    if(!selection || busy.current || store.readOnly || !ids.length)return;
    busy.current=true;
    try{
      const {submitI3}=await import('../i3-command');
      if(selection!==weekScope.current)return;
      ids=remaining(ids);
      if(!ids.length)return;
      const rows=ids.map(id=>pickedRows.current.get(id)).filter((row):row is TuTask=>!!row);
      if(rows.length!==ids.length)return;
      const date=destination.when?.do_date;
      if(date && rows.some(row=>{const limit=flows?.limit(row);return !!limit && date>limit;})){
        setError('폴더의 기준일 안에서 날짜를 골라 주세요.');return;
      }
      const ops=transferTasks(store,ids,destination,'move');
      const saved=await submitI3(store,{rows,ops,text:label+' · '+ids.length+'개 옮겼어요',
        validate:()=>{const live=new Set(selection.rows().map(row=>row.id));return rows.every(row=>live.has(row.id));}});
      if(saved && selection===weekScope.current)cancel();
    }catch(error){setError(error instanceof RangeError?error.message:'저장하지 못했어요. 다시 눌러 주세요.');}
    finally{busy.current=false;}
  }
  function toggle(id:string){const next=new Set(selected);if(!next.delete(id))next.add(id);selectMany(next);}
  // 옮기기 v2 (PC): Ctrl (Cmd) click adds or drops a line, Shift click adds the range; never on a line being written.
  const modifierPick=(e:{target:EventTarget|null;shiftKey:boolean;ctrlKey:boolean;metaKey:boolean})=>{
    if(!preview || store.readOnly || !(e.shiftKey || e.ctrlKey || e.metaKey) || !(e.target instanceof Element) || transfer || menu)return null;
    const line=e.target.closest<HTMLElement>('[data-tu-line]'),id=line?.dataset.tuLine,active=document.activeElement;
    // Being written = a text field of the line has focus; a focused button (a 하위 할 일 row's name, back from 자세히) is not.
    if(!line || !id || !store.getTask(id) || active && active!==document.body && line.contains(active) && active.matches('textarea,input,select,[contenteditable]:not([contenteditable="false"])'))return null;
    return id;
  };
  function capture(e:MouseEvent){
    if(!(e.target instanceof Element) || e.target.closest('[data-tu-action-bar],[role="dialog"]'))return;
    const picked=modifierPick(e);
    if(picked){
      e.preventDefault();e.stopPropagation();
      if(week && !selected.has(picked) && !lineOrder().includes(picked))return;
      const next=pickWithModifiers(selecting?selected:new Set(),selecting?anchor.current:null,lineOrder(),picked,{shift:e.shiftKey,toggle:e.ctrlKey || e.metaKey});
      anchor.current=next.anchor;setSelecting(true);selectMany(next.selected);return;
    }
    if(transfer?.direct){
      const hit=dropTarget(e.target,store);if(!hit)return;
      e.preventDefault();e.stopPropagation();deliver(transfer,hit.target);return;
    }
    if(week && e.target.closest('[data-v14-repeat-row],[data-v14-ms-menu-open]')){e.preventDefault();e.stopPropagation();return;}
    if(selecting){
      const id=e.target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine;if(!id || !store.getTask(id))return;
      e.preventDefault();e.stopPropagation();toggle(id);
    }
  }
  const live=useRef({selecting,transfer,menu,progress});
  live.current={selecting,transfer,menu,progress};
  const chosen=useRef(selected);chosen.current=selected;
  // 옮기기 v2: the drag's look loads with the preview parts (not on the first load); until then gestures work as before.
  const [kit,setKit]=useState<MoveV2Kit|null>(null);
  useEffect(()=>{if(preview)void loadV4Parts().then(m=>setKit(()=>m.moveV2Kit),()=>{});},[preview]);
  // A swipe's 끝냄: 12/4 rule A (mockup s5) — a task with open 하위 할 일 gets the notice with [같이 끝내기] (preview accounts);
  // next14 #12 — on phone with reward enabled, a plain single-task swipe also routes through D4Snackbar so the first footprint attaches on the 2nd line.
  function swipeDone(id:string){
    const title=store.getTask(id)?.title??'';
    const offer=preview && openSubIds(store.getTasks(),id).length>0;
    const useD4=offer || (preview && !wide && REWARD_V1);
    void run(()=>batchTasks(store,[id],'done'),SWIPE_DONE_TEXT,
      useD4?target=>swipeDoneSnack(store,id,title,target,{preview,phone:!wide,reward:REWARD_V1})!:undefined);
  }
  const act=useRef({deliver,start,run,lineOrder,swipeDone});act.current={deliver,start,run,lineOrder,swipeDone};
  useEffect(()=>{
    const el=scope.current;if(!el)return;
    return listenGestures(el,{store,lift:setLifted,
      // 옮기기 v2 (preview): chosen lines can still be dragged, all of them together; otherwise choosing stops gestures.
      active:()=>{const {selecting:on,...open}=live.current;return !weekScope.current && !store.readOnly && !Object.values(open).some(Boolean) && (preview || !on);},
      drop:(id,d)=>act.current.deliver({ids:dragIds(id,chosen.current,act.current.lineOrder()),mode:'move',direct:true},d),move:id=>act.current.start([id],'move'),
      done:id=>act.current.swipeDone(id),
      ...(preview && kit?{view:kit.dragView(el,store,id=>dragIds(id,chosen.current).length),
        // Let go where it lifted: 자세히 (a repeat row: its 반복 자세히 on this occurrence).
        hold:(id:string)=>{const s=readDragId(id);if(s.kind==='repeat'){setMenu(null);openRepeatDetail({repeatId:s.repeatId,day:s.day});}else if(store.getTask(id)){setMenu(null);setDetail(id);}},
        selecting:()=>live.current.selecting,label:(target:Destination)=>kit.label(target,store)}:{})});
  },[store,preview,kit]);
  // today-v4 (V11-2): a long press on a line that is not being written opens 자세히. A single tap still edits it;
  // the ··· handle keeps its own long press (drag to move).
  useEffect(()=>{
    const el=scope.current;if(!preview || !el)return;
    let hold:{id:string;x:number;y:number;timer:ReturnType<typeof setTimeout>}|null=null,fired=0,released=0;
    const stop=()=>{if(hold)clearTimeout(hold.timer);hold=null;};
    const down=(e:PointerEvent)=>{
      // 옮기기 v2: a finger's long press lifts the line (gestures.ts); let go where it lifted, it opens 자세히 there.
      if(e.pointerType==='touch'){stop();return;}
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
  // 다른 날 이어 하기 (V11-3, 정리 v1): the menu's side text; the sheet itself loads lazily from v4-parts.
  const folderNameOf=(row:{folder_id:string|null})=>row.folder_id?folders.find(f=>f.id===row.folder_id && !f.deleted_at)?.title??null:null;
  const closeWhen=()=>setWhenFor(null);
  const noteOf=(id:string)=>{const row=store.getTask(id);return row?continueNote(row,store.getDayRecords(id),localToday()):null;};
  return <Context.Provider value={{openMenu,childOf,subAsk,memoId,removeFolder,closeMemo:id=>setMemo(old=>old===id?null:old),selecting,picking:!!transfer?.direct,selected,
    modal:!!(review?.open||baseEdit||whenFor||blockWhen||menu||progress||record||transfer&&!transfer.direct||continuing||under||folderPick||folderAsk||eventAsk||flowSend),
    detail,openDetail:(id,block)=>{if(store.getTask(id)){setMenu(null);setDetail(block?{id,block}:id);}},closeDetail:()=>setDetail(null),
    detailBlock:typeof detailTarget==='object'?detailTarget?.block:undefined,openBlockWhen:setBlockWhen,
    setPercentFor:savePercent,transfer:(id,mode)=>start([id],mode),
    toFolder:(id,folderId)=>{if(!store.readOnly)deliver({ids:[id],mode:'move',direct:false},{folderId});},
    remove:id=>askDelete(id),
    beginSelect:()=>{if(!store.readOnly){cancel();setSelecting(true);}},moveGroup:ids=>start(ids),
    beginWeekSelect:next=>{if(I3_WEEK_PICK && preview && !store.readOnly){cancel();weekScope.current=next;setWeek(next);setSelecting(true);}},
    endWeekSelect,weekFolderId:week?.folderId??null,
    changeBaseWhen:(id,when)=>deliver({ids:[id],mode:'move',direct:false},{when},true),
    moveWhen,openWhen:(id,part)=>{if(!store.readOnly && store.getTask(id)){setMenu(null);setWhenFor({id,part});}},moveUnder,flowSendCount,sendFlow,
    ...(ONGOING_WRITE?{toOngoing}:{}),...(preview?{continueTask:(id:string)=>{if(store.getTask(id) && !store.readOnly){setMenu(null);setContinuing(id);}}}:{}),pickFolder:id=>{if(!store.readOnly && store.getTask(id)){setMenu(null);setFolderPick(id);}},lifted,
    folderConvert:id=>{const t=store.getTask(id);if(!t || t.deleted_at || store.readOnly)return;setMenu(null);
      if(preview && kit)setFolderAsk(id);else void run(()=>convertToFolder(store,t),'폴더로 만들었습니다.');}}}>
    <div ref={scope} className={styles.scope} onClickCapture={capture} data-tu-selecting={selecting || undefined} data-tu-week-pick={week?.folderId}
      data-tu-picking={transfer?.direct || undefined} data-tu-move-v2={preview || undefined}
      onPointerDownCapture={e=>{
        if(!(e.target instanceof Element) || !e.target.closest('[data-tu-line]'))return;
        // WebKit needs the native tap to synthesize the click captured above.
        if(selecting && e.pointerType==='touch' && e.target.closest('[data-tu-select-line]'))return;
        if(selecting || transfer?.direct || e.pointerType==='mouse' && modifierPick(e))e.preventDefault();
      }}>
      <ReviewEntryContext.Provider value={reviews?offerReview:null}>{children}</ReviewEntryContext.Provider>
      {preview && selecting && !transfer && <SelectBarV2 store={store} selected={selected} setSelected={selectMany} order={lineOrder}
        weekMove={week?(ids,period)=>void saveWeekSelection(ids,{when:{do_unit:'week',do_date:period.start,do_time:null}},period.label):undefined}
        cancel={cancel} moveDate={ids=>start(ids,'move',true)}/>}
      {(transfer?.direct || !preview && (selecting || lifted)) && <div className={styles.tools} data-tu-action-bar="" role="region" aria-label="줄 조작">
        {transfer?.direct?<span>놓을 자리를 눌러 주세요.</span>:lifted?<span>놓을 자리에서 손을 떼세요.</span>:<>
          <span aria-live="polite">{selected.size}개 선택</span>
          <button type="button" disabled={!selected.size} onClick={()=>start([...selected])}>옮기기</button>
          <button type="button" disabled={!selected.size} onClick={()=>void run(()=>batchTasks(store,[...selected],'done'),'고른 일을 끝냈습니다.')}>끝냄</button>
          <button type="button" disabled={!selected.size} onClick={()=>void run(()=>batchTasks(store,[...selected],'delete'),'고른 일을 지웠습니다.')}>지우기</button>
        </>}
        {!lifted && <button type="button" onClick={cancel}>취소</button>}
      </div>}
      <div data-tu-actions-modal="">
        {task && menus && (preview?<menus.LineMenuV4 anchor={wide?menuAnchor:null} pastNote={menuInPast && !isOpenOngoing(task)?()=>{cancel();openOverdue();}:undefined} task={task} choose={chooseV4} when={quickWhen}
          pickDay={d=>{setMenu(null);deliver({ids:[task.id],mode:'move',direct:false},{when:{do_unit:'day',do_date:d}},true);if(preview && fromEditing.current)followLine(task.id,'day',d);}}
          maxDay={flows?flows.limit(task):null} close={cancel}
          today={localToday()} nextWeek={addDays(startOfWeek(localToday()),7)} dayLabel={groupTitle(task.do_unit,task.do_date)}
          folderName={folderNameOf(task)} parentTitle={task.parent_id?store.getTask(task.parent_id)?.title??null:null}
          store={store} ownTime={(make,notice)=>void run(make,notice.text,target=>({...notice,undo:target}))}
          inFolder={menuFrom.current==='folder-row'}/>:
          <menus.LineMenu task={task} imported={!!folders.find(f=>f.id===task.folder_id)?.source} choose={choose} close={cancel}
            review={menuReview?()=>{setMenu(null);setReview({...menuReview,open:true});}:undefined}/>)}
        {review && target && (review.open?
          <div className={sheet.overlay} onClick={dismissReview}><SheetSection close={dismissReview} className={sheet.sheet} role="dialog"
            aria-modal="true" aria-label="후기 쓰기" onClick={e=>e.stopPropagation()}>
            <h2>{round?.title_snapshot || repeat?.title || reviewed?.title}</h2>
            <FlowLineRow key={target.id+target.day} taskId={target.id} store={store} target={target} canPublish startWriting/>
            <button type="button" onClick={dismissReview}>닫기</button>
          </SheetSection></div>:
          <Toast key={target.id+target.day} message="끝냈어요" dismiss={dismissReview}
            extra={{label:'후기 쓰기',run:()=>setReview({...review,open:true})}}/>)}
        {current && transfer && !transfer.direct && <Suspense fallback={null}><MoveSheet calendar={transfer.calendar} title={transfer.ids.length===1?current.title:'고른 할 일 '+transfer.ids.length+'개'}
          dayOnly={preview && I3_WEEK_PICK && transfer.mode==='move' && transfer.ids.some(id=>isBaseDay(store.getTask(id)))}
          maxDay={transfer.mode==='move'&&flows?flows.limit(current):null} onAnchor={current.folder_id&&flows?()=>{cancel();flows.openRun(current.folder_id!,'anchor');}:undefined} mode={transfer.mode} when={current} folders={folders} close={cancel} store={store} current={current.folder_id} preview={preview}
          direct={()=>setTransfer({...transfer,direct:true})}
          choose={when=>transfer.confirm && kit?setConfirmMove({t:transfer,d:{when}}):deliver(transfer,{when},true)}
          chooseFolder={folderId=>transfer.confirm && kit?setConfirmMove({t:transfer,d:{folderId}}):deliver(transfer,{folderId})}/></Suspense>}
        {preview && kit && confirmMove && (()=>{
          const {t,d}=confirmMove;
          let shown;
          try{shown=d.when?kit.chosenDatePreview(store,t.ids,d.when):kit.chosenFolderPreview(store,t.ids,d.folderId??null);}catch{return null;}
          return <kit.MoveConfirmSheet title={(t.ids.length===1?'':'고른 '+t.ids.length+'개 ')+(d.when?'날짜 옮기기':'폴더 옮기기')} preview={shown}
            close={()=>setConfirmMove(null)} go={()=>{setConfirmMove(null);deliver(t,d);}}/>;
        })()}
        {preview && kit && folderAsk && (()=>{
          const row=store.getTask(folderAsk);
          if(!row || row.deleted_at)return null;
          let shown;
          try{shown=kit.folderConvertPreview(store,row,localToday());}catch{return null;}
          return <kit.FolderConvertSheet preview={shown} close={()=>setFolderAsk(null)}
            go={()=>{const now=store.getTask(folderAsk);setFolderAsk(null);if(now && !now.deleted_at)void run(()=>convertToFolder(store,now),'폴더로 만들었습니다.');}}/>;
        })()}
        {preview && eventKit && eventAsk && <eventKit.EventDeleteHost store={store} id={eventAsk} close={()=>setEventAsk(null)}
          keep={()=>{const id=eventAsk;setEventAsk(null);void deleteKeeping(eventKit,id);}} all={()=>{const id=eventAsk;setEventAsk(null);void deleteNow(id);}}/>}
        {flowSend && flows && store.getTask(flowSend.id) && (()=>{
          const row=store.getTask(flowSend.id)!,folder=row.folder_id?folders.find(f=>f.id===row.folder_id && !f.deleted_at)??null:null;
          return <Suspense fallback={null}><LazyFlowSendSheet taskId={flowSend.id} askScope={flowSend.ask} folder={folder} tasks={tasks}
            repeats={store.getRepeats()} imports={flows.imports} close={()=>setFlowSend(null)} store={store} today={localToday()}/></Suspense>;
        })()}
        {preview && under && <Suspense fallback={null}><UnderSheet store={store} ids={under} close={()=>setUnder(null)}/></Suspense>}
        {folderPick && <Suspense fallback={null}><FolderFind folders={folders} tasks={tasks} value={store.getTask(folderPick)?.folder_id??null} title="폴더 바꾸기" sub="날짜는 그대로예요."
          store={store} anchor={wide && menuAnchor instanceof HTMLElement?menuAnchor:null} close={()=>setFolderPick(null)}
          pick={folderId=>{const id=folderPick;setFolderPick(null);if(store.getTask(id))deliver({ids:[id],mode:'move',direct:false},{folderId});}}/></Suspense>}
        {baseEdit && <Suspense fallback={null}><BaseDateChange key={baseEdit.ops[0].opId} store={store} edit={baseEdit} close={()=>setBaseEdit(null)}/></Suspense>}
        {blockWhen && <BlockWhenSheet store={store} target={blockWhen} today={localToday()} close={()=>setBlockWhen(null)}/>}
        {whenFor && <TaskWhenSheet store={store} id={whenFor.id} part={whenFor.part} close={closeWhen} detail={()=>setDetail(whenFor.id)}
          pick={()=>moveWhen(whenFor.id,'pick')} move={when=>deliver({ids:[whenFor.id],mode:'move',direct:false},{when},true)}/>}
        {preview && continuing && <ContinueSheet store={store} id={continuing} note={noteOf(continuing)} close={()=>setContinuing(null)} run={(make,text)=>void run(make,text)}/>}
        {record && <Suspense fallback={null}><RecordSheetFor store={store} id={record} close={()=>setRecord(null)}/></Suspense>}
        {/* 부품 규칙 시트: the menu, move and 진행률 sheets are held by the shell (focus, Tab inside, on the keyboard). */}
        {progress && <div className={sheet.overlay} onClick={cancel}><SheetSection close={cancel} escape={false} className={sheet.sheet} role="dialog" aria-modal="true"
          aria-label="진행률" onClick={e=>e.stopPropagation()}><h2>진행률</h2>
          <div>{[0,20,40,60,80,100].map(v=><button type="button" key={v} aria-pressed={v===amount} onClick={()=>setAmount(v)}>{v}%</button>)}</div>
          <label>진행률 <input type="number" min={0} max={100} step={1} value={amount} onChange={e=>setAmount(Number(e.target.value))}/>%</label>
          <button type="button" onClick={setPercent} disabled={!Number.isInteger(amount)||amount<0||amount>100}>저장</button><button type="button" onClick={cancel}>닫기</button>
        </SheetSection></div>}
      </div>
      {message && <TaskActionToast key={message.folderDelete?.deleteBatch} store={store} notice={message} dismiss={dismiss}
        failed={()=>setError('되돌리지 못했습니다.')}/>}
      {hint && <div role="status" className={v4.hintToast} data-tu-hint=""><span>{hint.text}</span>
        <button type="button" onClick={hint.run}>{hint.label}</button><button type="button" aria-label={hint.close??'닫기'} onClick={()=>{const h=hint;setHint(null);h.dismiss?.();}}>{hint.close??'✕'}</button></div>}
      {error && <div role="alert" className={styles.error} data-tu-action-bar="">{error} <button type="button" onClick={()=>setError('')}>닫기</button></div>}
    </div>
  </Context.Provider>;
}
