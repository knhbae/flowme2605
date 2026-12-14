import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useFlows } from '../flows/FlowContext';
import { RepeatOccurrenceRow } from '../repeat/RepeatList';
import type { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { originalWhen, pausedFolders } from '../flows/run-model';
import { pastBlockTail, periodTail, type TuDayBlock, type TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
// G-02: from subtask-own (first load), so subtask-date.ts and the screens' helpers stay in the lazy parts.
import { otherDaySubtasksLabel, ownDatedSubtasks, subtaskTail } from '../../../../lib/flow/task-unit/compute/subtask-own';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict, TuDayRecord } from '../../../../lib/flow/task-unit/model/types';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import {
  DONE_SETTLE_MS, newlyDone, settlingLines, shouldFoldDone, splitDoneLines,
} from '../../../../lib/flow/task-unit/compute/today-v4';
import { taskRecordMetaInput } from '../../../../lib/flow/task-unit/compute/record-kind';
import { resolvedDoneNoteLine } from '../../../../lib/flow/task-unit/model/record-extra';
import { LINK_MARK_LABEL, linkMarkText, taskHasLinks } from '../../../../lib/flow/task-unit/compute/link-mark';
import { useOptionalTaskActions } from '../actions/TaskActions';
import type { TodayLineOrder } from './today-line-order';
import { TuLineList, type LineGroup, type MixedListItem } from '../line/TuLineList';
import { usePreview, useShowDone, v4Part, type RepeatDetailTarget } from './preview-context';
import { RecordMeta } from './RecordMeta';
import { movedFrom } from '../../../../lib/flow/task-unit/compute/today-d4';
import { clashRowText, findTaskTimeClashes } from '../../../../lib/flow/task-unit/compute/when-direct';
import d4 from './TodayD4.module.css';
import { EVENT_ROW_READ } from '../../../../lib/flow/task-unit/model/event-read';
import { dayEventBand, todayBlockWithEvents } from '../../../../lib/flow/task-unit/compute/event-day';
import { EventCalendar } from '../line/EventMark';
import styles from './TuToday.module.css';
import { phoneScreen } from '../phone';

/** 하위 할 일 levels shown open (시안 v3.3 5절): phone 2, PC 3. */
function useSubLevels(){const [n,setN]=useState(2);useEffect(()=>{if(!phoneScreen())setN(3);},[]);return n;}

// Preview-only today inline repeats & done fold live inside the shared lazy v4-parts chunk.
const TodayInlineBlock = v4Part('TodayInlineBlock');
// 자세히·옮기기 v1 5절 (preview): subtasks with their own date on this day, '위 제목 › 하위 제목', at the top of the day.
const SubDayRows = v4Part('SubDayRows');
// 다음 할 일 v1 (12/5, mockup next-task-link-v1 ①): '→ 뒤 일 · 12:00' / '← 앞 일 다음' under a top-level row (lazy part).
const AfterTail = v4Part('AfterTail');

export type BlockOptions = {
  heading?: string; folderId?:string|null; doTime?:string|null; showBlank?:boolean; flat?:boolean; showGroupMove?:boolean;
  before?:React.ReactNode;children?:React.ReactNode;
  /** Optional trailing slot after the folder groups. */
  tail?:React.ReactNode; history?:readonly {title:string;record:TuDayRecord}[];
  /** today-v4 preview only: a header row that opens this block's write line, and done tasks folded. */
  v4?:{head:React.ReactNode;headClass:string;/** What the head button does, for its accessible name (default 할 일 쓰기). */headVerb?:string;onHead:(e:React.MouseEvent<HTMLButtonElement>)=>void;foldDone:boolean;foldClass:string;sectionClass?:string;
    /** Today Tidy v1.3 (phone only): drop the separate "오늘" day head so today starts directly with its tasks. */
    hideHead?:boolean;
    /** Legacy flag: hides done lines after settle wait unless showDone is on. */
    hideDone?:boolean;
    /** Today inline mode (11/26): fold done normal+repeat items from 1+ into "✓ 끝낸 일 N ▾" with device-local persistence. */
    todayFoldDone?:boolean;
    /** Optional test hook for initial expanded state of today's done fold. */
    initialDoneOpen?:boolean;
    /** Optional storage override for today's done fold state tests. */
    doneOpenStorage?:Pick<Storage, 'getItem' | 'setItem'>;
    /** 오늘 화면 정리 3 (12/5, phone): sits between today's open lines and its done fold (오늘 남은 일 → 하는 중 → 끝낸 일). */
    beforeDone?:React.ReactNode;
    /** 원하는 줄에 쓰기: the folder whose write line is open (shown even with nothing in it yet, as it will show once saved). */
    writeFolder?:string|null;
    /** Optional keyboard-nav attributes applied to the block header button (period write rows). */
    nav?:{stop:string;id:string;target?:string;collapsible?:string;section?:boolean};
    /** 폰 달력 (12/2): the head is words only (pressing it opens no keyboard) and this sits at its right (the '+' to write). */
    headAction?:React.ReactNode;
    /** 머리 3단계 v2 (12/5): a block under 다가오는 일 (or in a fold row) has no folder heads; each row shows its folder beside its time. */
    flatFolders?:boolean};
  /** calendar-v1 K2: a past day's write line makes its task done on that day (as the past view's list does). */
  createDone?:string;
  /** 폰 달력 (12/2): the words of this block's own write line ('+ 12월 5일에 할 일 쓰기'). */
  blankPlaceholder?:string;
  /** 오늘 폴더 머리 v2 (12/8): false — no own-dated 하위 rows on the day (the '폴더 없음' page lists top-level tasks only). */
  subRows?:boolean;
};
export type RenderBlock = (block:TuDayBlock,options?:BlockOptions)=>React.ReactNode;
type Props = BlockOptions & {
  block: TuDayBlock; today: string; store: TuStore; menu: (id:string,blockId:string) => void; menuBlock:string|null; childOf: string | null; memoId: string | null;
  onMemoClose: (id:string) => void; editing: (id:string|null, group:LineGroup) => void;
  heldIds: ReadonlySet<string>; conflicts: ReadonlyMap<string,TuConflict[]>; showHeld: () => void; choose: (id:string) => void;
  moveGroup:(ids:readonly string[])=>void;flowHead?:boolean;flowFolders?:readonly TuFolder[];flowRepeats?:ReturnType<typeof projectRepeats>;
  /** Preview today (11/26): all due day repeat occurrences for today (inline in folders and done fold). */
  expandedToday?: React.RefObject<{ day: string; ids: ReadonlySet<string> } | null>;
  onHasDoneRows?: (hasRows: boolean) => void;
  openTodayRecord?: () => void;
  todayRepeats?:ReturnType<typeof projectRepeats>;
  /** Preview today (11/26): opens task detail when tapping a done task's title. */
  openDetail?:(id:string)=>void;
  /** Preview today (11/26): optional override for opening repeat detail in tests. */
  onOpenRepeatDetail?:(target:RepeatDetailTarget)=>void;
  /** today-v4 D (review 11/23): a folder subtitle opens its menu: N건 옮기기 (two or more open tasks), 폴더 열기. */
  folderMove?:(folder:{id:string;title:string},ids:readonly string[],day:string|null)=>void;
  /** 오늘 폴더 머리 v2 (12/8): today's folder head name opens that folder (null: the '폴더 없음' page). */
  openFolder?:(id:string|null)=>void;
};
export function DayBlock({block:rawBlock, today, store, menu, menuBlock, childOf, memoId, onMemoClose, editing, heldIds,
  conflicts, showHeld, choose, heading, folderId:scope=null, doTime=null, showBlank=true, flat=false, showGroupMove=false, flowHead,flowFolders,flowRepeats,todayRepeats,expandedToday,onHasDoneRows,openTodayRecord,openDetail,onOpenRepeatDetail,moveGroup,before,children,v4,createDone,blankPlaceholder,folderMove,openFolder,tail,subRows:dayRows}: Props) {
  const flows=useFlows(),run=scope&&flows?.imports.find(i=>i.folderId===scope&&!i.undone);
  const taskActions=useOptionalTaskActions();
  const openTaskDetail=openDetail ?? taskActions?.openDetail;
  const subLevels=useSubLevels(),[shownBelow,setShownBelow]=useState<ReadonlySet<string>>(()=>new Set());
  // today-v4 (V11-1): the due date is the row's own status there, so it is not repeated under the row.
  const preview=usePreview();
  const showDone=useShowDone();
  // Today's all-day 일정 go to the purple band. Timed 일정 stay in the list.
  const rawUnit=rawBlock.unit ?? (rawBlock.date?'day':'none');
  const band=EVENT_ROW_READ && !flat && rawUnit==='day' && rawBlock.date ? dayEventBand(typeof store.getTasks==='function' ? store.getTasks() : [], rawBlock, scope) : [];
  // Codex 4차 3: a 일정 in the band leaves the list and the 하위 rows below (one ID once).
  const bandIds=new Set(band.map(b=>b.id));
  const block=EVENT_ROW_READ && rawUnit==='day' ? todayBlockWithEvents(rawBlock, bandIds) : rawBlock;
  const {date} = block;
  const unit=block.unit ?? (date?'day':'none');
  const instance=useId();
  const isTodayInline=Boolean(preview && !flat && (v4?.todayFoldDone || todayRepeats!==undefined));
  const [doneOpen,setDoneOpen]=useState(false);
  // today-v4: a line just marked done stays in place for a moment, then the day folds ("자리 정리").
  // While any line is composing (IME), defer moving the finished row into the done fold until compositionend + 1 frame.
  const settleOn=!!v4?.foldDone && !flat;
  const sectionRef=useRef<HTMLElement>(null);
  const seen=useRef(new Map<string,string>()),settleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const settleFrame=useRef<{ kind: 'raf'; id: number } | { kind: 'timeout'; id: ReturnType<typeof setTimeout> } | null>(null);
  const composingTargets=useRef(new Set<EventTarget>()),deferredSettleRef=useRef(false);
  const [settling,setSettling]=useState<ReadonlySet<string>>(()=>new Set());
  const clearSettleFrame=()=>{
    const pending=settleFrame.current;
    if(!pending)return;
    settleFrame.current=null;
    if(pending.kind==='raf' && typeof cancelAnimationFrame==='function')cancelAnimationFrame(pending.id);
    else if(pending.kind==='timeout')clearTimeout(pending.id);
  };
  const isAnyComposing=()=>{
    for(const target of [...composingTargets.current]){
      if(typeof Node!=='undefined' && target instanceof Node && !target.isConnected){
        composingTargets.current.delete(target);
      }
    }
    return composingTargets.current.size>0;
  };
  const flushSettle=()=>{
    if(isAnyComposing()){
      deferredSettleRef.current=true;
      return;
    }
    deferredSettleRef.current=false;
    clearSettleFrame();
    setSettling(new Set());
  };
  const markComposeStart=(target:EventTarget|null)=>{
    if(target)composingTargets.current.add(target);
    clearSettleFrame();
  };
  const markComposeEnd=(target:EventTarget|null)=>{
    if(target)composingTargets.current.delete(target);
    else composingTargets.current.clear();
    if(!deferredSettleRef.current || isAnyComposing())return;
    clearSettleFrame();
    const finish=()=>{
      settleFrame.current=null;
      if(isAnyComposing() || !deferredSettleRef.current)return;
      deferredSettleRef.current=false;
      setSettling(new Set());
    };
    settleFrame.current=typeof requestAnimationFrame==='function'
      ? {kind:'raf',id:requestAnimationFrame(finish)}
      : {kind:'timeout',id:setTimeout(finish,16)};
  };
  const composeHandlers=useRef({markComposeStart,markComposeEnd});
  composeHandlers.current={markComposeStart,markComposeEnd};
  useEffect(()=>{
    if(!settleOn || typeof document==='undefined')return;
    const isLineTarget=(target:EventTarget|null)=>{
      if(!(target instanceof Element))return false;
      return Boolean(sectionRef.current?.contains(target) || target.closest('[data-tu-line], [data-tu-scroll="days"]'));
    };
    const onCompStart=(e:CompositionEvent)=>{
      if(!isLineTarget(e.target))return;
      composeHandlers.current.markComposeStart(e.target);
    };
    const onCompEnd=(e:CompositionEvent)=>{
      if(!isLineTarget(e.target))return;
      composeHandlers.current.markComposeEnd(e.target);
    };
    document.addEventListener('compositionstart',onCompStart,true);
    document.addEventListener('compositionend',onCompEnd,true);
    return ()=>{
      document.removeEventListener('compositionstart',onCompStart,true);
      document.removeEventListener('compositionend',onCompEnd,true);
      composingTargets.current.clear();
      deferredSettleRef.current=false;
      clearSettleFrame();
    };
  },[settleOn]);
  const allLines=settleOn?[...block.unfiled,...block.folders.flatMap(g=>g.lines)]:[];
  const repeatKey=(r:NonNullable<typeof todayRepeats>[number])=>'rep|'+r.repeat.id+'|'+r.day;
  const justDoneTasks=settleOn?newlyDone(seen.current,allLines):[];
  const justDoneRepeats=settleOn && isTodayInline && todayRepeats
    ? todayRepeats.filter(r=>r.status==='done' && seen.current.get(repeatKey(r))==='open').map(repeatKey)
    : [];
  const justDone=justDoneTasks.length || justDoneRepeats.length ? [...justDoneTasks,...justDoneRepeats] : [];
  const settleNow=justDone.length?new Set([...settling,...justDone]):settling;
  useLayoutEffect(()=>{
    if(!settleOn)return;
    const nextSeen=new Map<string,string>(allLines.filter(l=>!l.depth).map(l=>[l.task.id,l.task.status]));
    if(isTodayInline && todayRepeats){
      for(const r of todayRepeats)nextSeen.set(repeatKey(r),r.status);
    }
    seen.current=nextSeen;
    // A line undone leaves the wait at once, so marking it done again (however soon) starts a fresh one.
    // A brief status flicker from a save confirmation can only delay the fold, never bring it forward.
    const reopened=[...settling].filter(id=>seen.current.get(id)!=='done');
    if(reopened.length){
      setSettling(old=>{
        const next=new Set(old);
        for(const id of reopened)next.delete(id);
        if(!next.size){deferredSettleRef.current=false;clearSettleFrame();}
        return next;
      });
    }
    // A save confirmation can re-emit a line that is already settling; only a newly done line restarts the wait.
    if(!justDone.some(id=>!settling.has(id)))return;
    setSettling(old=>new Set([...old,...justDone]));
    deferredSettleRef.current=false;
    clearSettleFrame();
    clearTimeout(settleTimer.current);
    settleTimer.current=setTimeout(flushSettle,DONE_SETTLE_MS);
  });
  useEffect(()=>()=>{clearTimeout(settleTimer.current);clearSettleFrame();},[]);
  const rootMetaById = new Map<string, TuTaskLine>();
  for (const l of [...block.unfiled, ...block.folders.flatMap(g => g.lines)]) {
    if (!l.depth && l.otherDaySubtasks) rootMetaById.set(l.task.id, l);
  }
  const common = {store, onMenu:(id:string)=>menu(id,instance), memoTaskId:menuBlock===instance?memoId:null, onMemoClose};
  function notice(id: string) {
    const issues = conflicts.get(id);
    const task=store.getTask(id);
    const dayRecords=store.getDayRecords(id);
    const records=dayRecords.filter(record=>!record.deleted_at && record.day<(task?.do_date ?? today) && record.percent!==null)
      .sort((a,b)=>a.day.localeCompare(b.day));
    const prior=!preview ? records.at(-1) : undefined;
    const recordMeta=preview && task ? taskRecordMetaInput(task, dayRecords, today) : null;
    const source=run&&run.items.find(i=>i.id===id&&!i.parentId),step=source&&run&&run.flow.steps.find(s=>s.id===source.stepId);
    const label=task?.ext.flow_today===today?'기준일이 바뀌어 오늘로':task?.ext.flow_capped===true?'기준일에 맞춤':null;
    const due=!preview && task?.due_date;
    // today-v4 D: a task moved out of 밀린 일 says where it came from ("11/21에서 옮김"), from the move's day record.
    const moved=preview && task?movedFrom(task,dayRecords):null;
    // 링크 칸 3절: '· 🔗' ends the preview meta line of a task with links (a mark only, not a button).
    const linked=preview && taskHasLinks(task);
    // 오늘 화면 정리 2 — D3: a period task placed on today says its period ('이번 주 안에'); on the opened period row its
    // last earlier block reads '어제 15:00 칸'; a subtask with its own date says when ('오늘 14:00', elsewhere '12/4 14:00').
    const onToday=unit==='day' && date===today;
    const placedTail=preview && task && !task.parent_id && onToday ? periodTail(task.do_unit,today) : null;
    const pastTail=preview && task && !task.parent_id && unit!=='day' && unit!=='none' ? pastBlockTail(task,store.getTimeBlocks?.()??[],today) : null;
    // 핵심 줄 A (12/9): a subtask's own day and time are its [언제] pill now (TuLine RowWhen), not a meta line.
    // Rule A (12/4): parent row meta for own-dated subtasks folded onto other days ('하위 0/3 · 다른 날 2').
    const otherMeta=preview && task && !task.parent_id ? rootMetaById.get(id) : undefined;
    const otherDayLabel=otherMeta ? otherDaySubtasksLabel(otherMeta.subtaskCount, otherMeta.otherDaySubtasks) : null;
    // Rule A (12/4): flat due rows (이번 주 마감 / 이번 달 마감) show '↳ 위 이름' on a subtask row.
    const flatParent=flat && task?.parent_id ? store.getTask(task.parent_id) : undefined;
    const subParentLabel=flatParent && !flatParent.deleted_at ? subtaskTail(flatParent.title) : null;
    const doneNote=task?.status==='done' ? resolvedDoneNoteLine(store,'task',id,task.done_on) : null;
    // r1-direct-time: live overlap label ('회의 준비와 같은 시간') calculated on render on both rows.
    const clashNote=preview && task && task.status==='open' && task.do_unit==='day' && task.do_date && task.do_time && typeof store.getTasks==='function'
      ? clashRowText(findTaskTimeClashes(store, id, task.do_date, task.do_time, task.own_values, today,
          pausedFolders(store.getFolders?.() ?? [], flows?.imports ?? [])))
      : '';
    if (!heldIds.has(id) && !issues?.length && !due && !prior && !recordMeta && !step && !label && !moved && !linked && !placedTail && !pastTail && !otherDayLabel && !subParentLabel && !doneNote && !clashNote) return null;
    return <div className={styles.issues} data-v4-meta-row={preview ? '' : undefined}>
      {clashNote && <span className={d4.clashNote} data-v4-time-clash="">{clashNote}</span>}
      {doneNote && <span className={d4.doneNote} data-v4-done-note={id}>{doneNote}</span>}
      {subParentLabel && (openTaskDetail && flatParent
        ? <button type="button" className={d4.periodTag} data-v4-sub-parent={flatParent.id} onClick={() => openTaskDetail(flatParent.id)}>{subParentLabel} ›</button>
        : <span className={d4.periodTag} data-v4-sub-parent={flatParent?.id ?? ''}>{subParentLabel}</span>)}
      {placedTail && <span className={d4.periodTag} data-v4-period-tail="">{placedTail}</span>}
      {pastTail && <span className={d4.pastBlock} data-v4-past-block="">{pastTail}</span>}
      {otherDayLabel && (openTaskDetail
        ? <button type="button" className={d4.periodTag} data-v4-other-day-subs={otherMeta?.otherDaySubtasks} onClick={() => openTaskDetail(id)}>{otherDayLabel}</button>
        : <span className={d4.periodTag} data-v4-other-day-subs={otherMeta?.otherDaySubtasks}>{otherDayLabel}</span>)}
      {recordMeta && <RecordMeta view={recordMeta.view} prior={recordMeta.prior} />}
      {moved && <span className={d4.movedFrom} data-v4-moved-from="">{moved}</span>}
      {due && task?.due_date && <span>{'마감일 '+(task.due_date===today?'오늘':groupTitle('day',task.due_date))}</span>}
      {step&&<span>원래 {originalWhen(step.when)}</span>}{label&&<span>{label}</span>}
      {prior && <span>{records.length+1}일째, 지난번 {prior.percent}%</span>}
      {linked && <span role="img" aria-label={LINK_MARK_LABEL} data-v4-link-mark="">{linkMarkText(!!(recordMeta || moved || step || label))}</span>}
      {heldIds.has(id) && <button type="button" className={styles.failed} onClick={showHeld}>저장 못 함</button>}
      {issues?.map(c => <button type="button" key={c.id} onClick={() => choose(c.id)}>두 기기에서 고침</button>)}
    </div>;
  }
  function renderLineList(lines: TuTaskLine[], base: LineGroup, place: LineGroup, beforeBlank?: React.ReactNode, blank=showBlank, key?: string, mixedItems?: readonly MixedListItem[], lineTag?: React.ReactNode, todayOrder?: TodayLineOrder) {
    const roots: string[] = [];
    const childrenMap = new Map<string,string[]>();
    for (const {task,depth} of lines) {
      if (!depth) roots.push(task.id);
      // 핵심 줄 A (시안 v3.3 5절, Codex FIX 2): every level is the same line; was the first level only.
      else if (task.parent_id) {
        const siblings = childrenMap.get(task.parent_id);
        if (siblings) siblings.push(task.id); else childrenMap.set(task.parent_id,[task.id]);
      }
    }
    return <TuLineList key={key} {...common} ids={roots} place={place} showBlank={blank} createDone={createDone} blankFirst={!!v4&&base.folder_id===scope}
      blankPlaceholder={blank && base.folder_id===scope && !base.parent_id ? blankPlaceholder : undefined}
      beforeBlank={beforeBlank} mixedItems={mixedItems} lineTag={lineTag} todayOrder={todayOrder} childrenMap={childrenMap}
      onEditing={id => editing(id, base)} renderAfter={id => <>{notice(id)}
          {preview && !flat && !v4?.todayFoldDone && !v4?.flatFolders && <AfterTail store={store} id={id} openDetail={openTaskDetail} />}
          {kids(id, 1)}</>} />;
    // Phone 2 levels, PC 3 (시안 5절); a deeper level folds into '› 아래 N개 더' (every line below), which opens there.
    function kids(id: string, level: number): React.ReactNode {
      const childIds = childrenMap.get(id) ?? [];
      const adding = menuBlock===instance && childOf===id;
      if (!childIds.length && !adding) return null;
      if (preview && level > subLevels && !adding && !shownBelow.has(id)) {
        const all: string[] = [], walk = (p: string) => { for (const c of childrenMap.get(p) ?? []) { all.push(c); walk(c); } };
        walk(id);
        return <button type="button" className={styles.moreBelow} data-tu-more-below={id}
          onClick={() => setShownBelow(old => new Set([...old, id, ...all]))}>› 아래 {all.length}개 더</button>;
      }
      const childPlace = {...base, parent_id:id};
      return <div className={styles.children} data-tu-place="" data-tu-unit={unit} data-tu-date={date??''} data-tu-folder-id={base.folder_id??''} data-tu-parent-id={id}>
        <TuLineList {...common} ids={childIds} place={childPlace} todayOrder={todayOrder} childrenMap={childrenMap} showBlank={adding} focusBlank={adding}
          onEditing={childId => editing(childId, childPlace)} renderAfter={cid => <>{notice(cid)}{kids(cid, level + 1)}</>} />
      </div>;
    }
  }
  function group(lines: TuTaskLine[], folderId: string|null, beforeBlank?: React.ReactNode, blank=showBlank, lineTag?: React.ReactNode) {
    const base = {do_unit:unit,do_date:date, folder_id:folderId, parent_id:null};
    const place = unit==='day' && doTime ? {...base, do_time:doTime} : base;
    return <div data-tu-place="" data-tu-unit={unit} data-tu-date={date??''} data-tu-folder-id={folderId??''} data-tu-parent-id="">
      {renderLineList(lines, base, place, beforeBlank, blank, undefined, undefined, lineTag)}</div>;
  }

  const dayName=heading ?? groupTitle(unit,date);
  // Rule A (12/4) & next14 #11: show own-dated standalone subtasks on both preview and classic day/period blocks,
  // A subtask is already inline only if its immediate parent made it into this block's tree.
  const shownParents=!flat && unit!=='none' && date ? new Set([...block.unfiled,...block.folders.flatMap(g=>g.lines)].map(l=>l.task.id)) : undefined;
  const hasSubRows=dayRows!==false && !flat && unit!=='none' && !!date && (preview || (typeof store.getTasks==='function' && ownDatedSubtasks(store.getTasks()).some(s =>
    s.task.do_unit === unit && s.task.do_date === date && !shownParents!.has(s.parent.id)
    && (!scope || (s.root.folder_id ?? s.task.folder_id) === scope))));
  const subRows=hasSubRows && !isTodayInline ? <SubDayRows store={store} unit={unit} date={date} today={today} openDetail={openTaskDetail} shownParents={shownParents} folderId={scope} hide={bandIds}/> : null;
  const beforeRows=subRows?<>{before}{subRows}</>:before;
  const headAttrs={'data-tu-place':'','data-tu-unit':unit,'data-tu-date':date??'','data-tu-folder-id':scope??undefined,
    'aria-current':unit==='day' && date === today ? 'date' as const : undefined};

  // 일정 줄 2a: the band goes first on today, on both paths (the inline today list draws `before` at its top). The lines it
  // shows are taken out of the block above, so it must draw wherever that block does.
  const bandNode=band.length>0 ? <div className={styles.eventBand} role="group" aria-label={rawBlock.date===today?'오늘 일정':'이날 일정'} data-tu-event-band="">
    <span className={styles.eventBandHead}><EventCalendar /> {rawBlock.date===today?'오늘':'이날'} 일정</span>
    {band.map(b=><button key={b.id} type="button" className={styles.eventBandItem} data-tu-event-band-item={b.id} disabled={!openTaskDetail} onClick={e=>{
      // Codex FIX 12: an 일정 in a folder opens that folder; one without opens the 언제 창 (자세히 where no TaskActions takes it).
      if(b.folderId && openFolder){openFolder(b.folderId);return;}
      if(e.currentTarget.dispatchEvent(new CustomEvent('tu-open-when',{bubbles:true,cancelable:true,detail:{id:b.id}})))openTaskDetail?.(b.id);}}>{b.title}{b.tail?<span className={styles.eventBandTail}> · {b.tail}</span>:null}</button>)}
  </div> : null;
  if (isTodayInline) {
    return (
      <TodayInlineBlock
        block={block}
        today={today}
        store={store}
        unit={unit}
        date={date}
        scope={scope}
        doTime={doTime}
        showBlank={showBlank}
        showGroupMove={showGroupMove}
        flowHead={flowHead}
        flowFolders={flowFolders}
        todayRepeats={todayRepeats}
        expandedToday={expandedToday}
        onHasDoneRows={onHasDoneRows}
        openTodayRecord={openTodayRecord}
        openTaskDetail={openTaskDetail}
        onOpenRepeatDetail={onOpenRepeatDetail}
        before={bandNode||beforeRows?<>{bandNode}{beforeRows}</>:undefined}
        subDay={hasSubRows ? { shownParents, hide: bandIds } : undefined}
        tail={tail}
        v4={v4}
        folderMove={folderMove}
        openFolder={openFolder}
        dayName={dayName}
        headAttrs={headAttrs}
        sectionRef={sectionRef}
        settleOn={settleOn}
        settleNow={settleNow}
        onCompositionStart={settleOn ? e => markComposeStart(e.target) : undefined}
        onCompositionEnd={settleOn ? e => markComposeEnd(e.target) : undefined}
        renderLineList={renderLineList}
      >
        {children}
      </TodayInlineBlock>
    );
  }

  const [unfiledLines,...folderLines]=settleOn?settlingLines([block.unfiled,...block.folders.map(g=>g.lines)],settleNow):[];
  const hideDone=!!v4?.hideDone;
  const fold=settleOn && (hideDone?!showDone && [unfiledLines,...folderLines].some(ls=>ls.some(l=>!l.depth && l.task.status==='done'))
    :shouldFoldDone([unfiledLines,...folderLines]));
  const folded=fold?{unfiled:splitDoneLines(unfiledLines),folders:block.folders.map((g,i)=>({folder:g.folder,...splitDoneLines(folderLines[i])}))}:null;
  const doneCount=folded?folded.unfiled.done.filter(l=>!l.depth).length+folded.folders.reduce((n,g)=>n+g.done.filter(l=>!l.depth).length,0):0;
  const groupFolders=folded?folded.folders.filter(g=>g.open.length).map(g=>({folder:g.folder,lines:g.open})):[...block.folders];
  const repeatsByFolder=new Map<string,NonNullable<typeof flowRepeats>>();
  for(const row of flowRepeats??[]){
    const id=row.repeat.folder_id;if(!id)continue;
    if(!repeatsByFolder.has(id)&&!groupFolders.some(g=>g.folder.id===id)){const folder=flowFolders?.find(f=>f.id===id&&!f.deleted_at);if(folder)groupFolders.push({folder,lines:[]});}
    const rows=repeatsByFolder.get(id)??[];rows.push(row);repeatsByFolder.set(id,rows);
  }
  if(v4?.writeFolder&&!groupFolders.some(g=>g.folder.id===v4.writeFolder)){const folder=store.getFolders().find(f=>f.id===v4.writeFolder&&!f.deleted_at);if(folder)groupFolders.push({folder,lines:[]});}
  // 머리 3단계 v2 (12/5): 다가오는 일 has the date as its group, so a folder adds no head there: its rows say '10:00 · FM'.
  const flatGroups = v4?.flatFolders ? groupFolders.map(({folder,lines}) => {
    const folderReps=repeatsByFolder.get(folder.id)??[];
    const blank=v4.writeFolder===folder.id;
    const repNodes=folderReps.map(r=><RepeatOccurrenceRow folderTag={folder.title} key={r.repeat.id+r.day} {...{store,today}} repeat={r.repeat} day={r.day} occurrence={r.occurrence} projected={r}/>);
    return <div key={folder.id} data-v4-folder-flat={folder.id}>{group(lines, folder.id, repNodes.length?repNodes:undefined, blank, folder.title)}</div>;
  }) : null;
  const groups = flatGroups ?? groupFolders.map(({folder,lines}) => <section key={folder.id} className={styles.folder} data-tu-folder={folder.id}>
    <div className={styles.groupHead} data-tu-folder-target={folder.id}>{preview && folderMove && showGroupMove && !store.readOnly
      ?<h3><button type="button" className={d4.folderHead} aria-haspopup="dialog" data-v4-folder-head="" aria-label={folder.title+' 폴더 메뉴'}
        onClick={()=>folderMove({id:folder.id,title:folder.title},lines.filter(line=>!line.depth && line.task.status==='open').map(line=>line.task.id),date)}>
        {folder.title}</button></h3>:<h3>{folder.title}</h3>}
      {flowHead&&flows?.imports.filter(i=>i.folderId===folder.id&&!i.undone).map(i=>{const ids=new Set(lines.filter(l=>!l.depth).map(l=>l.task.id));for(const r of repeatsByFolder.get(folder.id)??[])ids.add(r.repeat.id);const item=i.items.find(row=>ids.has(row.id));const index=i.flow.steps.findIndex(s=>s.id===item?.stepId);return index<0?null:<small key={i.id}> · {i.flow.steps.length}개 중 {index+1}번째</small>;})}
      {showGroupMove && lines.length>0 && !store.readOnly && !(preview && folderMove) &&
        <button type="button" aria-label={folder.title+' 묶음 옮기기'} onClick={()=>moveGroup(lines.filter(line=>!line.depth).map(line=>line.task.id))}>묶음 옮기기</button>}</div>{(()=>{
      const folderReps=repeatsByFolder.get(folder.id)??[];
      const blank=v4?v4.writeFolder===folder.id:showBlank;
      const repNodes=folderReps.map(r=><RepeatOccurrenceRow key={r.repeat.id+r.day} {...{store,today}} repeat={r.repeat} day={r.day} occurrence={r.occurrence} projected={r}/>);
      const beforeBlank=preview && folderReps.length>0 && !blank && !store.readOnly
        ? <>{repNodes}<button type="button" tabIndex={-1} className={d4.repeatBand} data-v4-repeat-band="" data-v4-repeat-band-folder={folder.id} aria-label="반복 아래에 할 일 쓰기" onMouseDown={e=>e.preventDefault()}/></>
        : repNodes;
      return group(lines, folder.id, beforeBlank, blank);
    })()}
  </section>);
  return <section ref={sectionRef} className={styles.day+(v4?.sectionClass?' '+v4.sectionClass:'')} data-tu-day={unit==='day' ? date : unit==='none'?'none':undefined} data-tu-block={unit} data-v4-settling={settleOn&&settleNow.size?settleNow.size:undefined} aria-label={dayName} onCompositionStart={settleOn ? e => markComposeStart(e.target) : undefined} onCompositionEnd={settleOn ? e => markComposeEnd(e.target) : undefined}>
    {!flat && (v4?(v4.hideHead?null:<h2 {...headAttrs} className={v4.headClass}>{v4.headAction?<><span data-v4-head-words="">{v4.head}</span>{v4.headAction}</>:<button type="button" aria-label={dayName+' '+(v4.headVerb??'할 일 쓰기')} data-v4-nav-stop={v4.nav?.stop} data-v4-nav-id={v4.nav?.id} data-v4-nav-target={v4.nav?.target} data-v4-nav-collapsible={v4.nav?.collapsible} data-v4-nav-section={v4.nav?.section?'true':undefined} onClick={v4.onHead}>{v4.head}</button>}</h2>):
      <h2 {...headAttrs}>{unit==='day' && date===today && !heading?'오늘 · ':''}{dayName}</h2>)}
    {bandNode}
    {beforeRows}{group(folded?folded.unfiled.open:block.unfiled, scope, tail?<>{groups}{tail}</>:groups)}
    {children}
    {folded && doneCount>0 && !hideDone && <div className={v4!.foldClass} data-open={doneOpen||undefined}>
      <button type="button" data-v4-day-done-toggle="" aria-expanded={doneOpen} aria-label={'끝낸 일 '+doneCount+(doneOpen?' 접기':' 펼치기')} onClick={()=>setDoneOpen(!doneOpen)}>
        <span>끝낸 일 {doneCount}</span><span aria-hidden="true">{doneOpen?'⌄':'›'}</span></button>
      {doneOpen && <>{folded.unfiled.done.length>0 && group(folded.unfiled.done, scope, undefined, false)}
        {folded.folders.filter(g=>g.done.length).map(g=><div key={g.folder.id}>{group(g.done, g.folder.id, undefined, false, v4?.flatFolders ? g.folder.title : undefined)}</div>)}</>}
    </div>}
  </section>;
}
