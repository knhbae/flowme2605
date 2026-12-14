'use client';
import { usePlusInsert } from './PlusInsert';
import { useMorningArrival } from '../settings/morning-arrival';
import type { PushCall } from '../settings/push-client';
import type { AlarmHost } from '../settings/alarm-arrival';
import { useWorkspaceTasks } from '../use-workspace-tasks';
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { addDays, localToday, startOfWeek } from '../../../../lib/flow/task-unit/compute/dates';
import { blockKey, buildTaskBlocks, extendWindow, placedTodayIds, todayWindow } from '../../../../lib/flow/task-unit/compute/today-window';
import { ownDated, ownDatedSubtasks } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { blockRowDays, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import { undatedRootTaskId } from '../../../../lib/flow/task-unit/compute/undated-root';
import { pastDoneCount, todayFolderMoves, todayTopLabel } from '../../../../lib/flow/task-unit/compute/today-v4';
import { monthDay, repeatOnDList, startsWithTomorrow, undoTarget, writePrefix } from '../../../../lib/flow/task-unit/compute/today-d4';
import { checkCommand, transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { calendarIndex, foldDueTasks, openTodayCount, getBlock, monthOf, periodStart, rootCount, shortDayWithWeekday, todayPeriodLabel, weekDueTasks, type PeriodUnit } from '../../../../lib/flow/task-unit/compute/workspace';
import { activeHeldOps, type TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { calendarListTasks, isOpenOngoing, todayListTasks } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuConflict, TuDayRecord } from '../../../../lib/flow/task-unit/model/types';
import { TaskActionsProvider, useTaskActions } from '../actions/TaskActions';
import { RepeatList } from '../repeat/RepeatList';
import { missedRepeats, projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
import { REPEAT_KEPT_NOTICE } from '../../../../lib/flow/task-unit/repeat/stop-day';
import { pastRepeatDays, pastRepeatDone, pastRepeatFrom } from '../../../../lib/flow/task-unit/compute/repeat-v12';
import type { NoticeRow } from '../../../../lib/flow/task-unit/compute/notification-plan';
import type { DailyTarget } from '../daily/daily-target';
import { DayHistory, useOverdue } from '../daily/overdue-core';
import type { ErasureAccess } from '../account/AccountDeletion';
import { CalendarView } from '../calendar/CalendarView';
import { DayMemo } from '../calendar/DayMemo';
import { MonthCalendar } from '../calendar/MonthCalendar';

import type { RequestBackup } from '../export/backup';
import type { TuExportScope } from '../../../../lib/flow/task-unit/export/types';
import type { LineGroup } from '../line/TuLineList';
import { DayBlock, type RenderBlock } from './DayBlock';
import { SaveBadge } from './SaveBadge';
import { useFlows } from '../flows/FlowContext';
import { upcomingFlows,pausedFolders,visibleTasks } from '../flows/run-model';
import { markJump, preserveAnchor, readTopVisible, scrollToDay } from './scroll-anchor';
import { folderHomeDay, opensPastView, sideShown, sideView, type SideView } from '../../../../lib/flow/task-unit/compute/wide-layout';
import { readPhoneView, writePhoneView, type PhoneTodayView } from '../../../../lib/flow/task-unit/compute/phone-today-view';
import { DWELL_BAND_TEXT, TT_SWITCH_EVENT } from '../../../../lib/flow/task-unit/actions/drag-ids';
import { revealLine } from './reveal';
import { useFirstCut } from '../FirstCut';
import { reviewSourceLine, REVIEW_SOURCE_MISSING } from '../../../../lib/flow/task-unit/flow/link-update';
import { loadV4Parts, OPEN_OVERDUE_EVENT, OPEN_REPEAT_DETAIL_EVENT, OPEN_SAVE_STATUS_EVENT, PreviewContext, ShowDoneContext, snack, SNACK_EVENT, v4Part, type RepeatDetailTarget, type Snack } from './preview-context';
import { undoLast } from './undo-last';
import d4 from './TodayD4.module.css';
import styles from './TuToday.module.css';
import { SheetHead, SheetSection } from './SheetShell';
import { markDonePop } from './done-count';
import v4 from './TuTodayV4.module.css';
import folderHead from '../folders/FolderHead.module.css';
import { I3_WEEK_PICK, V14_UI } from '../v14-flag';
import { FlowHints, todayBaseHints } from './FlowHints';
import { SHARE_TARGET_ON } from '../../../../lib/flow/integrated-poc/share-target/switch';
import { REWARD_V1 } from '../reward-flag';

// Non-initial workspace tab & sheets share the existing v4-parts lazy chunk (no extra webpack runtime entries).
const FoldersView = v4Part('FoldersView', <div className={styles.panel} aria-busy="true" />);
const FolderRail = v4Part('FolderRail');
const FolderForm = v4Part('FolderForm');
const SearchSheet = v4Part('SearchSheet'), CompletedSheet = v4Part('CompletedSheet'), TrashSheet = v4Part('TrashSheet'), AccountSheet = v4Part('AccountSheet');
const OverduePanel = v4Part('OverduePanel'), ExportSheet = v4Part('ExportSheet'), NotificationSettings = v4Part('NotificationSettings');
const AccountDeletionEntry = v4Part('AccountDeletionEntry'), ConflictPick = v4Part('ConflictPick'), SaveSheet = v4Part('SaveSheet');
const FolderHeadMenu = v4Part('FolderHeadMenu'), FolderMoveSheet = v4Part('FolderMoveSheet'), SideDayList = v4Part('SideDayList'), TopMenu = v4Part('TopMenu');

// today-v4 (preview accounts only): the day list, 지난 날 보기, 자세히 and ContinuedTrace live in the shared v4-parts chunk.
const D4Snackbar = v4Part('D4Snackbar'), FinishAskSetting = v4Part('FinishAskSetting');
const OngoingSection = v4Part('OngoingSection'), OngoingTrace = v4Part('OngoingTrace'), PcOngoingSection = v4Part('PcOngoingSection');
const V4Days = v4Part('V4Days'), PastDays = v4Part('PastDays'), TaskDetail = v4Part('TaskDetail'), RepeatDetail = v4Part('RepeatDetail'), ContinuedTrace = v4Part('ContinuedTrace'), PcTimePanel = v4Part('PcTimePanel'), RepeatDetailHost = v4Part('RepeatDetailHost');
// 모바일 시간표 (11/30, mockup v8): the phone 오늘 tab's [시간표], in the same lazy chunk.
const MobileTimetable = v4Part('MobileTimetable');
// 날짜 미정 일정 보관 규칙 10: the words of a refused series save (G-02: in the lazy parts).
const SeriesNotice = v4Part('SeriesNotice');
// v1.4 Today parts (M5 + e5 + adds B, gated behind V14_UI).
const MissedRepeatsBanner = v4Part('MissedRepeatsBanner');
const DueSoonPastRows = v4Part('DueSoonPastRows');
const DueWaitingFold = v4Part('DueWaitingFold');
const BusyTodayOverdue = v4Part('BusyTodayOverdue');
// 보상 장치 v1 (2026-12-05, gated behind REWARD_V1).
const TodayTraceBar = v4Part('TodayTraceBar'), TodayBaselineSetting = v4Part('TodayBaselineSetting'), BackGuard = v4Part('BackGuard');
const NO_BLOCKS:readonly TuTimeBlock[]=[];
type Tab='today'|'calendar'|'folders';
type Panel='overdue'|'week'|'month'|'other';
type Pin={id:string;group:LineGroup;sort_key?:string};
const tabs:Record<Tab,string>={today:'오늘',calendar:'캘린더',folders:'폴더'};
type MigrationLink={href:string;count:number};
type WorkspaceProps={preview?:boolean;erasure?:ErasureAccess;backup?:RequestBackup;push?:PushCall;migrationEntry?:(settings:boolean,onLink?:(link:MigrationLink|null)=>void)=>React.ReactNode;store:TuStore;owner:string;signOut:()=>Promise<void>};
type Sheet='search'|'completed'|'trash'|'account'|'erase'|'notifications'|'export';
// 공유 입구 (SHARE-ENTRY v1.1): only while the share switch is on, and then only its small entry loads with 오늘.
const ShareEntry=SHARE_TARGET_ON?lazy(()=>import('../share/ShareEntry')):null;
export function TuToday(props:WorkspaceProps) {
  const tree=<TaskActionsProvider store={props.store}><Workspace {...props}/>{ShareEntry&&<Suspense fallback={null}><ShareEntry store={props.store}/></Suspense>}</TaskActionsProvider>;
  // today-v4 is a test-account preview. Without the account flag the tree is exactly the default screen.
  return props.preview?<PreviewContext.Provider value={true}><div className={v4.root} data-tu-preview="today-v4">{tree}</div></PreviewContext.Provider>:tree;
}
const NAV_PATHS:Record<string,React.ReactNode>={
  today:<><rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M8 3v4M16 3v4M4 10h16"/><path d="M10 15l1.5 1.5L15 13"/></>,
  calendar:<><rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M8 3v4M16 3v4M4 10h16M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/></>,
  folders:<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>,
  search:<><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/></>,
  settings:<><circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/></>,
};
function navIcon(key:string){
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{NAV_PATHS[key]}</svg>;
}
function Workspace({store,owner,signOut,migrationEntry,backup,erasure,preview=false,push}:WorkspaceProps) {
  const allTasks=useWorkspaceTasks(store);
  const flows=useFlows();
  const folders=useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const allRepeats=useSyncExternalStore(store.subscribe,store.getRepeats,store.getRepeats);
  const paused=useMemo(()=>pausedFolders(folders,flows?.imports??[]),[folders,flows?.imports]);
  const tasks=useMemo(()=>visibleTasks(allTasks,paused),[allTasks,paused]);
  const repeats=useMemo(()=>paused.size?allRepeats.filter(r=>!r.folder_id||!paused.has(r.folder_id)):allRepeats,[allRepeats,paused]);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  // 오늘 화면 정리 2 — D3: a period task with a time block today is on today's list (placedTodayIds).
  const readBlocks=useCallback(()=>store.getTimeBlocks?.()??NO_BLOCKS,[store]);
  const timeBlocks=useSyncExternalStore(store.subscribe,readBlocks,readBlocks);
  const dayMemos=useSyncExternalStore(store.subscribe,store.getDayMemos,store.getDayMemos);
  const conflicts=useSyncExternalStore(store.subscribe,store.getConflicts,store.getConflicts);
  const held=useSyncExternalStore(store.subscribeStatus,store.getHeld,store.getHeld);
  const syncNotice=useSyncExternalStore(store.subscribeStatus,store.getSyncNotice,store.getSyncNotice);
  const actions=useTaskActions();
  const [today,setToday]=useState(localToday),[range,setRange]=useState(()=>todayWindow(today));
  const shownToday=useRef(today);shownToday.current=today;
  const [tab,setTab]=useState<Tab>('today'),[day,setDay]=useState(today),[viewDay,setViewDay]=useState(today),[topBucket,setTopBucket]=useState<string|null>(null),[calendarLabel,setCalendarLabel]=useState('');
  const [folderId,setFolderId]=useState<string|null>(null),[noDate,setNoDate]=useState<{focusId:string|null}|null>(null),[panel,setPanel]=useState<Panel|null>(null);
  // A rail menu can rename a different folder without navigating away from the current screen.
  const [renameId,setRenameId]=useState<string|null>(null);
  const rename=store.readOnly?undefined:setRenameId;
  const renaming=renameId && folders.find(f=>f.id===renameId && !f.deleted_at);
  // 오늘 폴더 머리 v2 (12/8): the folder tab's '폴더 없음' page, and where the today list was when a head's name opened a
  // folder page or that page (null: opened some other way). ‹ 오늘 and 뒤로 bring the list back to that place.
  const [unfiled,setUnfiled]=useState(false),[folderBack,setFolderBack]=useState<number|null>(null);
  const restoreTop=useRef<number|null>(null);
  // The day block unmounts on a folder visit. Restore its expanded rows before applying restoreTop.
  const expandedToday=useRef<{day:string; ids:ReadonlySet<string>} | null>(null);
  const [pin,setPin]=useState<Pin|null>(null),[conflictId,setConflictId]=useState<string|null>(null);
  const [menuBlock,setMenuBlock]=useState<string|null>(null);
  const [saveOpen,setSaveOpen]=useState(false),[noticeSeen,setNoticeSeen]=useState('');
  const [moveError,setMoveError]=useState('');
  useEffect(()=>{
    if(preview)return; // D4Snackbar owns this notice in the new workspace.
    const onSnack=(event:Event)=>{
      const notice=(event as CustomEvent<Snack>).detail;
      if(notice?.rejectedMoveId)setMoveError(notice.text);
    };
    window.addEventListener(SNACK_EVENT,onSnack);
    return ()=>window.removeEventListener(SNACK_EVENT,onSnack);
  },[preview]);
  const [settings,setSettings]=useState(()=>typeof window!=='undefined'&&window.location.pathname==='/alpha/settings');
  useEffect(()=>{
    if(!settings&&window.location.pathname==='/alpha/settings')window.history.replaceState(window.history.state,'','/alpha');
  },[settings]);
  const [sheet,setSheet]=useState<Sheet|null>(null);
  // today-v4 D (11/23): the 보기·되돌리기 menu, a folder's N건 옮기기, the old screen's link, the day + 할 일 aims at.
  const [topMenu,setTopMenu]=useState(false);
  const [folderMove,setFolderMove]=useState<{folder:{id:string;title:string};ids:readonly string[];day:string|null;step:'menu'|'move'}|null>(null);
  const [migLink,setMigLink]=useState<MigrationLink|null>(null),[aimDay,setAimDay]=useState<string|null>(null);
  const [askTomorrow,setAskTomorrow]=useState<string|null>(null);
  const [exportScope,setExportScope]=useState<TuExportScope>({kind:'all'});
  function openExport(scope:TuExportScope){setExportScope(scope);setSettings(false);setSheet('export');}
  // 오늘 화면 정리 2 — D4: with V14_UI the late-due and asked-today tasks leave the 밀린 일 count (shown on today instead).
  const overdue=useOverdue(store,today,paused,V14_UI && preview);
  const calendarFolders=useMemo(()=>{const runs=new Map(flows?.imports.filter(i=>!i.undone&&i.anchor).map(i=>[i.folderId,i.anchor]));return runs.size?folders.map(f=>runs.has(f.id)?{...f,end_date:runs.get(f.id)??null}:f):folders;},[folders,flows?.imports]);
  const nextFlows=useMemo(()=>upcomingFlows(folders,tasks,repeats,occurrences,today,paused),[folders,tasks,repeats,occurrences,today,paused]);
  const showTopHints=preview && V14_UI && I3_WEEK_PICK;
  const baseHints=useMemo(()=>showTopHints?todayBaseHints(folders,tasks,today,paused):[],[showTopHints,folders,tasks,today,paused]);
  const flowRuns=useMemo(()=>new Map(flows?.imports.filter(i=>!i.undone).map(i=>[i.folderId,i])),[flows?.imports]);
  const flowRepeatBlocks=useMemo(()=>{
    const blocks=new Map<string,ReturnType<typeof projectRepeats>>();
    if(tab!=='today'||!flowRuns.size)return blocks;
    const list=allRepeats.filter(r=>r.folder_id&&flowRuns.has(r.folder_id));
    for(const row of projectRepeats(list,occurrences,range.from,range.to,today)){
      if(row.status==='open'&&row.repeat.folder_id&&paused.has(row.repeat.folder_id))continue;
      const key=row.unit+row.day;const entries=blocks.get(key)??[];entries.push(row);blocks.set(key,entries);
    }
    return blocks;
  },[allRepeats,flowRuns,occurrences,range.from,range.to,tab,today,paused]);
  // next4 r1 FIX (12/4) + Rule A: a day holding only a live own-dated 하위 할 일 is not an empty day; SubDayRows shows it.
  // B 1단계: so is a day holding only a task placed there by a time block (SubDayRows, blockRowsOn).
  const subDays=useMemo(()=>{
    const keys=new Set<string>();
    for(const s of ownDatedSubtasks(tasks))keys.add(blockKey(s.task.do_unit,s.task.do_date!));
    if(preview)for(const d of blockRowDays(tasks,timeBlocks))keys.add(blockKey('day',d));
    return keys;
  },[tasks,preview,timeBlocks]);
  const memosByDay=useMemo(()=>{
    const groups=new Map<string|null,(typeof dayMemos)[number][]>();
    for(const memo of dayMemos)if(!memo.deleted_at){const list=groups.get(memo.day)??[];list.push(memo);groups.set(memo.day,list);}
    return groups;
  },[dayMemos]);
  const notificationRows=useMemo<readonly NoticeRow[]>(()=>{
    if(sheet!=='notifications')return [];
    const virtual=projectRepeats(repeats,occurrences,today,addDays(today,1),today).filter(item=>item.status==='open');
    return [...tasks,...virtual.map(item=>({id:item.repeat.id,title:item.title,parent_id:null,status:'open' as const,
      // 시각 알림 r2 (Codex P2-2): a round muted on its own (ext.notify_off) is left out like a muted repeat.
      do_unit:item.unit,do_date:item.day,do_time:item.time,due_date:null,notify_off:item.repeat.notify_off||item.occurrence?.ext.notify_off===true,deleted_at:null}))];
  },[sheet,tasks,repeats,occurrences,today]);
  const [wide,setWide]=useState(false),[desktop,setDesktop]=useState(false),[land,setLand]=useState(false);
  const [editingSide,setEditingSide]=useState(false),[editingDrawer,setEditingDrawer]=useState(false);
  const [editingLongPeriod,setEditingLongPeriod]=useState(false);
  const app=useRef<HTMLElement>(null),view=useRef<HTMLDivElement>(null),initialized=useRef(false);
  // Morning summary step 1: opened from the notification (/alpha?from=morning), due-today rows and 밀린 일 glow briefly
  // (r4: the address is read here; the tint runs in the lazy alarm kit below, which gets `app` and `morning`).
  const morning=useMorningArrival(preview);
  const [anchor,setAnchor]=useState(today);
  // today-v4: the list starts at today unless the person asked for an earlier day; midnight moves it on.
  const [v4Past,setV4Past]=useState<string|null>(null);
  // today-v4: the past-days view (a page inside 오늘) and the top bar shrunk to one line while the list is scrolled.
  const [past,setPast]=useState(false),[compact,setCompact]=useState(false);
  // Future View v1.2 (phone): host right under <header> where V4Days portals the phone date head and "다음 달까지 n개 ›".
  const [phoneHeadHost,setPhoneHeadHost]=useState<HTMLDivElement|null>(null);
  // 모바일 시간표: [목록 | 시간표] on the phone 오늘 tab (kept on this device; a tap on 목록에서 보기 or + 할 일 shows the list
  // without changing it), the day the timetable shows (null: today, so midnight moves it on) and the row its day nav goes in.
  const [phoneView,setPhoneView]=useState<PhoneTodayView>(()=>preview?readPhoneView(typeof localStorage!=='undefined'?localStorage:undefined):'list');
  const [ttDay,setTtDay]=useState<string|null>(null),[ttHead,setTtHead]=useState<HTMLDivElement|null>(null);
  // 오늘 화면 정리 2 — D5: a lifted line resting 0.5 s on the bottom band or on [시간표] shows the timetable (this time only;
  // the kept choice stays as it was).
  useEffect(()=>{if(!preview)return;const on=()=>setPhoneView('grid');window.addEventListener(TT_SWITCH_EVENT,on);return ()=>window.removeEventListener(TT_SWITCH_EVENT,on);},[preview]);
  // today v5 (묶음 4, phone): a day head in the list opens that day's screen inside 오늘 (‹ › to page, + writes there),
  // and the date head's '✓ N' (done today) can be turned off in ⋯ (on by default, kept on this device).
  const [dayScreen,setDayScreen]=useState<string|null>(null);
  const [recordOpen,setRecordOpen]=useState(false);
  const [hasDoneRows,setHasDoneRows]=useState(false);
  // Lines added under yesterday's date while writing carried on across midnight: offer to move them to today.
  const [lateLines,setLateLines]=useState<{day:string;ids:string[]}|null>(null);
  useEffect(()=>{if(!lateLines)return;const t=setTimeout(()=>setLateLines(null),10000);return ()=>clearTimeout(t);},[lateLines]);
  function moveLateLines(){
    const late=lateLines;setLateLines(null);if(!late || store.readOnly)return;
    const ids=late.ids.filter(id=>{const row=store.getTask(id);return row && !row.deleted_at && row.do_unit==='day' && row.do_date===late.day;});
    if(ids.length)void store.commitOps(checkCommand(transferTasks(store,ids,{when:{do_unit:'day',do_date:today,do_time:null}},'move'))).catch(()=>{});
  }
  const v4Write=useRef<((key:string,folder?:string)=>void)|null>(null);
  // Wide screens (V10-8~11): the right column's [달력 | 자세히], the month it shows, and a day picked on the calendar
  // (an empty one gets a temporary write line; once it goes away the day is no longer kept in the list).
  const [sideAsk,setSideAsk]=useState<SideView>('calendar'),[calDay,setCalDay]=useState<string|null>(null);
  const [repeatDetail,setRepeatDetail]=useState<RepeatDetailTarget|null>(null);
  const repeatDetailLatestRef=useRef<RepeatDetailTarget|null>(null);
  const openSideDetail=()=>{if(repeatDetailLatestRef.current){setRepeatDetail(repeatDetailLatestRef.current);repeatDetailLatestRef.current=null;}setSideAsk('detail');};
  const [temp,setTemp]=useState<{date:string;n:number}|null>(null),[reveal,setReveal]=useState<{day:string;n:number}|null>(null),[unpin,setUnpin]=useState<string|null>(null);
  // V12-D2: a past day picked on a wide calendar opens 지난 날 보기 there.
  const [pastFocus,setPastFocus]=useState<{date:string;n:number}|null>(null);
  // V12-D5: the PC folder page's calendar opens at the folder's own period.
  useEffect(()=>{
    if(!(preview && desktop && tab==='folders'))return;
    setCalDay(folderId?folderHomeDay(allTasks.filter(row=>row.folder_id===folderId && !row.deleted_at && !row.parent_id),today):null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[preview,desktop,tab,folderId]);
  // V11-5: "+ 새 폴더" lives in the folder tab's top bar; FoldersView opens its form when this counts up.
  const [newFolder,setNewFolder]=useState(0),[folderMenu,setFolderMenu]=useState(0),[folderView,setFolderView]=useState(0);
  // 폴더 화면 1차: counts up on the top bar's 전체 폴더 (700–959px); FoldersView opens its drawer.
  const [folderDrawer,setFolderDrawer]=useState(0);
  useEffect(()=>{
    // today-v4: a tablet held sideways stays at two columns; the PC layout starts at 1280px.
    const tablet=matchMedia('(min-width: 700px)'),pc=matchMedia(preview?'(min-width: 1280px)':'(min-width: 1100px)');
    // V12-D2: a tablet held sideways has the 밀린 일 badge on the first row, next to the title.
    const sideways=matchMedia('(orientation: landscape)');
    const update=()=>{setWide(tablet.matches);setDesktop(pc.matches);setLand(sideways.matches);};
    update();for(const q of [tablet,pc,sideways])q.addEventListener('change',update);
    return ()=>{for(const q of [tablet,pc,sideways])q.removeEventListener('change',update);};
  },[preview]);
  // D (11/23, 민정): a line written on today that starts with "내일" asks once, when the line is left, whether it goes to
  // tomorrow. Only lines made in this visit (an old task never asks), and never while it is still being written.
  const seenAtStart=useRef<Set<string>|null>(null),askedTomorrow=useRef(new Set<string>());
  useEffect(()=>{
    if(!preview)return;
    if(!seenAtStart.current)seenAtStart.current=new Set(store.getTasks().map(t=>t.id));
    const left=(e:FocusEvent)=>{
      const id=e.target instanceof HTMLTextAreaElement?e.target.dataset.tuTitle:undefined;if(!id)return;
      setTimeout(()=>{
        const row=store.getTask(id),day=localToday();
        if(!row || row.deleted_at || row.parent_id || row.status!=='open' || row.do_unit!=='day' || row.do_date!==day)return;
        if(seenAtStart.current?.has(id) || askedTomorrow.current.has(id) || !startsWithTomorrow(row.title))return;
        if(document.activeElement instanceof HTMLTextAreaElement && document.activeElement.dataset.tuTitle===id)return;
        askedTomorrow.current.add(id);setAskTomorrow(id);
      },60);
    };
    document.addEventListener('focusout',left,true);return ()=>document.removeEventListener('focusout',left,true);
  },[preview,store]);
  useEffect(()=>{if(!askTomorrow)return;const t=setTimeout(()=>setAskTomorrow(null),12000);return ()=>clearTimeout(t);},[askTomorrow]);
  async function tomorrowYes(id:string){
    setAskTomorrow(null);const row=store.getTask(id);if(!row || store.readOnly)return;
    const to=addDays(localToday(),1);
    try{const ops=checkCommand(transferTasks(store,[id],{when:{do_unit:'day',do_date:to}},'move'));if(!ops.length)return;
      await store.commitOps(ops);snack({text:monthDay(to)+'에 넣었어요',sub:'“'+row.title+'”',view:to,undo:{firstOpId:ops[0].opId}});}
    catch{snack({text:'옮기지 못했어요'});}
  }
  // 자세히 chosen: on a wide screen the right column turns to it, and its row is marked in the list.
  // 12/7 (Codex QA ②): the folder row's '하위 할 일 추가' asks again for a 자세히 already chosen (달력 shown): it turns to it too.
  useEffect(()=>{if(actions.detail){repeatDetailLatestRef.current=null;setRepeatDetail(null);setSideAsk('detail');}},[actions.detail,actions.subAsk]);
  const closeTaskDetailRef=useRef(actions.closeDetail);
  closeTaskDetailRef.current=actions.closeDetail;
  useEffect(()=>{
    if(!preview)return;
    const onOpen=(e:Event)=>{
      const detail=(e as CustomEvent<RepeatDetailTarget>).detail;
      if(detail?.repeatId && detail?.day){
        closeTaskDetailRef.current();
        repeatDetailLatestRef.current=null;
        setRepeatDetail(detail);
        setSideAsk('detail');
      }
    };
    window.addEventListener(OPEN_REPEAT_DETAIL_EVENT,onOpen);
    return ()=>window.removeEventListener(OPEN_REPEAT_DETAIL_EVENT,onOpen);
  },[preview]);
  // 저장 믿음 (12/1): "저장하지 못했어요 · 저장 상태" in a notice or the 끝낼 때 bar opens the save badge's sheet.
  useEffect(()=>{
    const open=()=>setSaveOpen(true);
    window.addEventListener(OPEN_SAVE_STATUS_EVENT,open);return ()=>window.removeEventListener(OPEN_SAVE_STATUS_EVENT,open);
  },[]);
  // V12-3: "밀린 일 열기" from the past view's notes.
  useEffect(()=>{
    if(!preview)return;
    // On a wide screen 밀린 일 opens in the right column, so the past view can stay (V12-D6).
    const open=()=>{if(!wide)setPast(false);setTab('today');setPanel('overdue');setSideAsk('calendar');};
    window.addEventListener(OPEN_OVERDUE_EVENT,open);return ()=>window.removeEventListener(OPEN_OVERDUE_EVENT,open);
  },[preview,wide]);
  // 오늘 화면 정리 3 (12/5): the chosen line is grey only while its 자세히 is the right column; when that closes (the
  // calendar comes back, another tab) the grey goes with it, even though the chosen task is remembered.
  const selShown=preview && wide && !!actions.detail && sideShown(desktop?'pc':'tablet',tab,actions.detail)
    && sideView(sideAsk,actions.detail,tab==='today' && panel==='overdue')==='detail';
  useEffect(()=>{
    const area=app.current,id=actions.detail;if(!selShown || !id || !area)return;
    const rows=[...area.querySelectorAll<HTMLElement>('[data-tu-line="'+CSS.escape(id)+'"]')].filter(el=>!el.closest('[data-v4-side]'));
    for(const el of rows)el.setAttribute('data-v4-sel','');
    return ()=>{for(const el of rows)el.removeAttribute('data-v4-sel');};
  },[selShown,actions.detail,tasks,tab,past]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // today-v4: while a line is being written, a new day waits until writing ends (the writing lock); timers sleep in
    // the background, so coming back (focus, pageshow) also recomputes today.
    // Lines added under the shown day after it ended (Enter carried on across midnight) are offered to move to today.
    let waiting=false,snap:{day:string;ids:Set<string>}|null=null;
    const dayRoots=(day:string)=>store.getTasks().filter(t=>!t.deleted_at && !t.parent_id && t.do_unit==='day' && t.do_date===day).map(t=>t.id);
    const writingNow=()=>preview && (()=>{const a=document.activeElement;return (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && !!a.closest('[data-tu-workspace]');})();
    const after=()=>{setTimeout(()=>{if(writingNow())return;waiting=false;document.removeEventListener('focusout',after);
      const s=snap;snap=null;update();
      if(s && localToday()!==s.day){const fresh=dayRoots(s.day).filter(id=>!s.ids.has(id));if(fresh.length)setLateLines({day:s.day,ids:fresh});}},350);};
    const gated=()=>{if(writingNow()){if(!waiting){waiting=true;const day=shownToday.current;snap={day,ids:new Set(dayRoots(day))};document.addEventListener('focusout',after);}return;}update();};
    const update = () => {
      clearTimeout(timer);
      const current = new Date();
      setToday(localToday(current));
      const midnight = new Date(current);
      midnight.setHours(24,0,0,0);
      timer = setTimeout(gated, Math.max(1,midnight.getTime() - current.getTime()));
    };
    const visible = () => { if (document.visibilityState === 'visible') gated(); };
    update(); document.addEventListener('visibilitychange', visible);
    if(!preview)return () => { clearTimeout(timer); document.removeEventListener('visibilitychange',visible); };
    const back=()=>{if(document.visibilityState==='visible')gated();};
    window.addEventListener('focus',back);window.addEventListener('pageshow',back);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('focus',back);window.removeEventListener('pageshow',back);document.removeEventListener('focusout',after); };
  }, [preview]);

  useEffect(()=>{setRange(old=>today<old.from || today>old.to?todayWindow(today):old);},[today]);
  // today-v4: when today moves on (midnight, coming back, or after writing ends), the month label follows it
  // unless the person was looking at another day (the list keeps its scroll).
  const lastToday=useRef(today);
  useEffect(()=>{
    const before=lastToday.current;lastToday.current=today;
    if(!preview || before===today)return;
    setViewDay(v=>v===before?today:v);
  },[today,preview]);
  // '하는 중' 1단계 (preview): a 하는 중 task lives in the folded row's 하는 중 list, not on a day, the 날짜 없음 list or 마감.
  const openOngoing=useMemo(()=>preview?tasks.filter(isOpenOngoing):[],[preview,tasks]);
  // One finished today stays in today's 끝낸 일 (shown on today) so 끝냄 취소 is reachable after the notice.
  const listed=useMemo(()=>preview?todayListTasks(tasks,today):tasks,[preview,tasks,today]);
  const display=useMemo(()=>pin?listed.map(row=>row.id===pin.id?{...row,...pin.group,sort_key:pin.sort_key??row.sort_key}:row):listed,[listed,pin]);
  // The folder tab keeps 하는 중 tasks in their folder (only the today list moves them to the folded row).
  const native=useMemo(()=>{const base=paused.size?allTasks:listed===tasks?null:tasks;
    return buildTaskBlocks(base?(pin?base.map(row=>row.id===pin.id?{...row,...pin.group,sort_key:pin.sort_key??row.sort_key}:row):base):display,folders);},[allTasks,tasks,listed,display,folders,paused,pin]);
  const placedToday=useMemo(()=>preview?placedTodayIds(listed,timeBlocks,today):undefined,[preview,listed,timeBlocks,today]);
  const projected=useMemo(()=>buildTaskBlocks(display,folders,today,placedToday),[display,folders,today,placedToday]);
  // 메뉴 나무 v2 ② (Codex r2): the 캘린더 lists a finished 하는 중 on the day it was finished (calendarListTasks), and counts from that list.
  const calendarBlocks=useMemo(()=>{
    if(!preview||tab!=='calendar')return projected;
    const rows=calendarListTasks(tasks),shown=pin?rows.map(row=>row.id===pin.id?{...row,...pin.group,sort_key:pin.sort_key??row.sort_key}:row):rows;
    return buildTaskBlocks(shown,folders,today,placedTodayIds(rows,timeBlocks,today));
  },[preview,tab,projected,tasks,pin,folders,today,timeBlocks]);
  // today-v4 hides empty days, so a later task must not wait for scrolling: the list reaches the last dated task (up to two years).
  const v4End=useMemo(()=>{
    if(!preview)return range.to;
    let last=range.to;const cap=addDays(today,730);
    for(const row of display)if(!row.deleted_at && row.do_date && row.do_date>last && row.do_date<=cap)last=row.do_date;
    return last;
  },[preview,display,range.to,today]);
  // V12-3/7 for repeats (QA P2, 11/22): the past view lists past occurrences (done, skipped, missed) on their days; only a
  // repeat's latest missed one is 밀림 (11/18). Done ones count in "어제까지 끝낸 일".
  const pastRepeats=useMemo(()=>{
    if(!preview||!past)return null;
    const live=repeats.filter(r=>!(r.folder_id&&paused.has(r.folder_id)));
    // As far back as the tasks go (Codex P2): the past view pages by day, so the whole history is fine here.
    const ids=new Set(live.map(r=>r.id)),from=pastRepeatFrom(live,occurrences.filter(o=>ids.has(o.repeat_id)),today);
    const rows=from?projectRepeats(live,occurrences,from,addDays(today,-1),today):[];
    const late=new Set(missedRepeats(live,occurrences,today).map(r=>r.repeat.id+'|'+r.day));
    return {days:pastRepeatDays(rows,late,today),done:pastRepeatDone(rows,today)};
  },[preview,past,repeats,occurrences,today,paused]);
  const pastDone=useMemo(()=>preview?pastDoneCount(tasks,today):0,[preview,tasks,today])+(pastRepeats?.done??0);
  // today-v4 + Rule A (12/4): open tasks (including subtasks with a due_date) due this week / later this month.
  const foldDue=useMemo(()=>preview?foldDueTasks(listed,today,V14_UI):undefined,[preview,listed,today]);
  const history=useMemo(()=>{
    const map=new Map<string,{title:string;record:TuDayRecord}[]>();
    for(const row of tasks)if(!row.deleted_at)for(const record of store.getDayRecords(row.id)){
      if(record.deleted_at || row.do_unit==='day' && record.day===row.do_date)continue;
      const list=map.get(record.day)??[];list.push({title:row.title,record});map.set(record.day,list);
    }
    return map;
  },[tasks,store]);
  const fixedDays=useMemo(()=>{
    const days:string[]=[];
    for(let date=range.from;date<=range.to;date=addDays(date,1))days.push(date);
    return days;
  },[range]);
  const heldIds=useMemo(()=>new Set(held.flatMap(command=>command.previousEpoch?[]:activeHeldOps(command).map(op=>op.id))),[held]);
  const issueMap=useMemo(()=>{
    const map=new Map<string,TuConflict[]>();for(const c of conflicts)if(!c.resolved_at)map.set(c.entity_id,[...(map.get(c.entity_id)??[]),c]);return map;
  },[conflicts]);
  const conflict=conflicts.find(c=>c.id===conflictId && !c.resolved_at);
  const chooseConflict=(id:string)=>{setSaveOpen(false);setConflictId(id);};
  function editing(id:string|null,group:LineGroup) {
    if(!id){setPin(null);return;}
    const row=store.getTask(id);
    // A deadline-only row is projected on today. Keep its real unit while the input is active.
    const base=row && row.do_unit==='none' && row.due_date===today && group.do_date===today?{...group,do_date:null,do_unit:'none' as const}
      // D3: so is a period task placed on today by its time block.
      : row && placedToday?.has(row.id) && group.do_date===today?{...group,do_date:row.do_date,do_unit:row.do_unit}:group;
    setPin({id,group:base,sort_key:row?.sort_key});
  }
  // Preview today (11/26): all due day repeat occurrences for today appear inline in their folders (and in today's done fold).
  const todayRepeats=useMemo(()=>{
    if(!preview || tab!=='today' || past)return undefined;
    return projectRepeats(allRepeats,occurrences,today,today,today)
      .filter(r=>r.unit==='day' && !(r.status==='open' && r.repeat.folder_id && paused.has(r.repeat.folder_id)));
  },[preview,tab,past,allRepeats,occurrences,today,paused]);
  const liveFolderIds=useMemo(()=>new Set(folders.filter(f=>!f.deleted_at).map(f=>f.id)),[folders]);
  // 오늘 폴더 머리 v2: the '폴더 없음' page's 고르기 shows while the page lists an open task.
  const unfiledOpen=preview && tab==='folders' && unfiled && tasks.some(t=>!t.deleted_at && !t.parent_id && t.status==='open' && (!t.folder_id || !liveFolderIds.has(t.folder_id)));
  const render:RenderBlock=(block,options={})=>{
    const unit=block.unit??'day';
    const isPreviewToday=preview && tab==='today' && !past && !options.flat && options.folderId===undefined && unit==='day' && block.date===today;
    // today v5: a day's screen lists that day's repeats like the calendar does (the today list shows only those due now).
    const listOnly=preview && tab==='today' && !past && !(dayScreen && block.date===dayScreen && unit==='day');
    // next14c #4: calendar day list groups folder repeats under their folder heads (including repeat-only folders) without duplicating them in RepeatList.
    const calRepeats=tab==='calendar' && !options.flat && block.date && unit!=='none' && unit!=='year'
      ? projectRepeats(allRepeats,occurrences,block.date,block.date,today)
        .filter(r=>r.unit===unit && !!r.repeat.folder_id && liveFolderIds.has(r.repeat.folder_id)
          && (options.folderId===undefined || r.repeat.folder_id===options.folderId)
          && !(r.status==='open' && paused.has(r.repeat.folder_id)))
      : undefined;
    const calOmit=calRepeats?.length?new Map(calRepeats.map(r=>[r.repeat.folder_id!,true])):undefined;
    return <DayBlock key={unit+'/'+block.date+'/'+(options.folderId??'')}
      {...options} openFolder={isPreviewToday?openFromToday:undefined} flowFolders={folders} flowRepeats={calRepeats?.length?calRepeats:!isPreviewToday && !options.flat && options.folderId===undefined && !(listOnly&&block.date&&!repeatOnDList(block.date,today,unit))?flowRepeatBlocks.get(unit+block.date):undefined}
      todayRepeats={isPreviewToday?todayRepeats:undefined} expandedToday={isPreviewToday?expandedToday:undefined}
      onHasDoneRows={isPreviewToday?setHasDoneRows:undefined}
      openTodayRecord={isPreviewToday && REWARD_V1?()=>setRecordOpen(true):undefined}
      openDetail={preview?actions.openDetail:undefined}
      flowHead={tab==='today'&&block.date===today} {...{block,store,today,editing,heldIds}} conflicts={issueMap}
      folderMove={preview?(folder,ids,day)=>setFolderMove({folder,ids,day,step:'menu'}):undefined}
      childOf={actions.childOf} memoId={actions.memoId} menuBlock={menuBlock} menu={(id,instance)=>{setMenuBlock(instance);actions.openMenu(id);}} moveGroup={actions.moveGroup}
      onMemoClose={actions.closeMemo} showHeld={()=>setSaveOpen(true)} choose={setConflictId}>
        {!isPreviewToday && !options.flat && tab!=='folders' && block.date && block.unit!=='none' && block.unit!=='year'
          && !(listOnly&&!repeatOnDList(block.date,today,unit)) && <RepeatList store={store} omitFolders={calOmit??(tab==='today'&&options.folderId===undefined&&flowRepeatBlocks.has(unit+block.date)?flowRuns:undefined)} hiddenFolders={paused} from={block.date} to={block.date} unit={unit} folderId={options.folderId}/>}
        {/* 오늘 폴더 머리 v2: the '폴더 없음' page (folderId null) lists tasks only, not the day's memos. */}
        {!options.flat && options.folderId!==null && (block.unit==='day'||block.unit==='none') && (memosByDay.get(block.date)??[])
          .filter(memo=>options.folderId===undefined || memo.folder_id===options.folderId)
          .map(memo=><DayMemo key={memo.id} store={store} owner={owner} row={memo}/>)}
        {options.history && block.date && <DayHistory entries={options.history} today={today} day={block.date}/>}
      </DayBlock>;
  };
  const weekDue=useMemo(()=>weekDueTasks(tasks,viewDay,today),[tasks,viewDay,today]);
  const calendar=useMemo(()=>calendarIndex(tasks,today,null),[tasks,today]);
  const repeatsOpenToday=useMemo(()=>tab==='today'?projectRepeats(repeats,occurrences,today,today,today)
    .filter(row=>row.unit==='day' && row.status==='open' && row.title.trim()).length:0,[tab,today,repeats,occurrences]);
  // D3: a period task placed on today counts in today's 남은 일 too (it is on today's list).
  const placedOpen=useMemo(()=>placedToday?listed.filter(row=>placedToday.has(row.id) && row.status==='open' && !!row.title.trim()).length:0,[placedToday,listed]);
  const remainingToday=repeatsOpenToday+openTodayCount(calendar,today)+placedOpen;
  function jump(date:string) {
    setTab('today');setPanel(null);setPast(false);setDayScreen(null);setFolderBack(null);setAnchor(date);setViewDay(date);setV4Past(date<today?date:null);setTtDay(date===today?null:date);
    if(preview){
      const inBucket=date>=addDays(today,8);
      setTopBucket(inBucket?monthOf(date):null);setCalDay(null);setUnpin(null);
      if(inBucket)setReveal(old=>({day:date,n:(old?.n??0)+1}));
    }
    const outside=date<range.from || date>range.to;
    if(outside)setRange(todayWindow(date));
    if(view.current && !outside)scrollToDay(view.current,date);
  }
  useLayoutEffect(()=>{
    if(tab==='today' && view.current){
      // 오늘 폴더 머리 v2: back from a page a head's name opened, the list is where it was (the effect below).
      if(preview && restoreTop.current!==null){/* restored below, once the phone date head has left the list */}
      // today-v4: the list opens at its top (the 지난 날 보기 row, then today).
      else if(preview && anchor===today){markJump(view.current);view.current.scrollTop=0;}else scrollToDay(view.current,anchor);
      initialized.current=true;}
  },[tab,anchor,past]);
  // On the way back the phone date head first sits atop the list until its host in the header is set (V4Days portals
  // it there); setting the place before that leaves the list short by the head's height.
  useLayoutEffect(()=>{
    const top=restoreTop.current;
    if(top===null || tab!=='today' || (view.current && !wide && !phoneHeadHost))return;
    restoreTop.current=null;
    if(view.current){markJump(view.current);view.current.scrollTop=top;}
    // On wide screens the remounted lines can grow before first paint. Native scroll anchoring
    // then adds that height to the saved position, which already included it.
    if(preview && wide && view.current){
      const el=view.current;
      const frame=requestAnimationFrame(()=>{if(el.scrollTop!==top){markJump(el);el.scrollTop=top;}});
      return ()=>cancelAnimationFrame(frame);
    }
  },[tab,phoneHeadHost]);
  // A day picked on the wide screens' calendar: scrolled to, and an empty one from today on opens a write line (V10-11).
  function pickDay(date:string){
    if(preview)setAimDay(date>today?date:null);
    if(preview && opensPastView(date,today,desktop?'pc':wide?'tablet':'phone')){
      setTab('today');setPanel(null);setPast(true);setCompact(false);setCalDay(date);setPastFocus(old=>({date,n:(old?.n??0)+1}));return;}
    // Review 11/23 (tablet/PC): a later day is listed under the calendar and the middle stays on today; today itself is
    // the middle list (not repeated on the right).
    if(preview && wide && date>today){setTab('today');setPast(false);setCalDay(date);return;}
    showDay(date);}
  /** today v5 (phone): a later day's own screen inside 오늘; today (or earlier) goes back to the list. */
  function openDayScreen(date:string){
    if(date<=today){setDayScreen(null);setTtDay(null);if(date<today)jump(date);return;}
    setDayScreen(date);setTtDay(date);
  }
  /** 오늘 화면 정리 2 — D6b: '지난 날' (yesterday at the top) — today's date head ‹ and the ⋯ row. */
  function openPast(){setDayScreen(null);setCompact(false);setPast(true);}
  /** The day in the list: scrolled to; an empty day from today on gets a temporary write line (V10-11). */
  function showDay(date:string){jump(date);setCalDay(date);setTemp(old=>({date,n:(old?.n??0)+1}));}
  function navigate(next:Tab) {
    actions.closeDetail();setRepeatDetail(null);setAimDay(null);setFolderBack(null);
    if(next==='today'){setNoDate(null);setUnfiled(false);jump(today);return;}
    setPanel(null);setTab(next);setPast(false);setCompact(false);setDayScreen(null);
    if(next!=='folders'){setNoDate(null);setUnfiled(false);}
    if(next==='folders' && (wide || tab==='folders')){setFolderId(null);setNoDate(null);setUnfiled(false);}
  }
  const openFolder=useCallback((id:string|null,back:number|null=null)=>{setFolderBack(back);setNoDate(null);setUnfiled(false);setFolderId(id);setTab('folders');},[]);
  // Switching folders, 다시 하기 and its 되돌리기 share the original return point. The hub ends that trip.
  const openInFolders=useCallback((id:string|null)=>openFolder(id,id===null?null:folderBack),[openFolder,folderBack]);
  const openNoDate=useCallback((focusId:string|null=null)=>{setFolderId(null);setUnfiled(false);setFolderBack(null);setNoDate({focusId});setPanel(null);setPast(false);setCompact(false);setDayScreen(null);setTab('folders');},[]);
  /** 오늘 폴더 머리 v2 (12/8): the '폴더 없음' page (the folder list's '폴더 없음 N' row, the today head's name). */
  const openUnfiled=useCallback(()=>{setFolderId(null);setNoDate(null);setUnfiled(true);setPanel(null);setPast(false);setCompact(false);setDayScreen(null);setTab('folders');},[]);
  /** A folder head or rail row opened from 오늘 keeps the list position for ‹ 오늘 and 뒤로. */
  const openFromToday=useCallback((id:string|null)=>{
    const top=view.current?.scrollTop??0;
    if(id===null)openUnfiled();else openFolder(id);
    setFolderBack(top);
  },[openFolder,openUnfiled]);
  const closeNoDate=useCallback(()=>setNoDate(null),[]);
  /** ‹ 오늘 and 뒤로 from a page a today head's name opened: 오늘 as it was, the list where it was (the folder tab back at its list). */
  const backToToday=()=>{restoreTop.current=folderBack;setFolderBack(null);setFolderId(null);setNoDate(null);setUnfiled(false);setTab('today');};
  // + : a new focused line at the end of today; on a folder page, that folder's line for today. Focus inside the tap (phone keyboard).
  // Always a new top-level line (never a stale subtask or folder-group blank line), and always back at today first.
  // D (11/23): the day + 할 일 writes into: the day picked on the calendar (phone calendar tab, or a wide screen's side
  // calendar), else today. Its button then reads "+ 12월 2일(수)에" with ✕ to go back to today.
  const aim=preview?(tab==='calendar'?(day!==today?day:null):tab==='today' && wide && aimDay && aimDay>today?aimDay:null):null;
  function writeNew(){
    // today v5: on a day's screen + writes on that day (its own write line at the end of the day).
    if(preview && dayScreen && tab==='today' && !past){
      flushSync(()=>setPhoneView('list'));
      const field=[...(app.current?.querySelectorAll<HTMLTextAreaElement>('[data-v4-day-screen] [data-tu-place][data-tu-parent-id=""][data-tu-folder-id=""] textarea[data-tu-blank="true"]')??[])].at(-1);
      if(field){field.focus({preventScroll:true});revealLine(field);}
      return;
    }
    if(preview && aim && tab==='calendar'){
      const area=app.current;
      const field=[...(area?.querySelectorAll<HTMLTextAreaElement>('[data-tu-place][data-tu-unit="day"][data-tu-date="'+aim+'"][data-tu-parent-id=""] textarea[data-tu-blank="true"]')??[])].at(-1);
      if(field){field.focus({preventScroll:true});revealLine(field);return;}
      area?.querySelector<HTMLButtonElement>('h2[data-tu-date="'+aim+'"] > button')?.click();return;
    }
    if(preview && aim && tab==='today'){showDay(aim);v4Write.current?.(blockKey('day',aim));return;}
    if(tab==='folders' && folderId){
      const top=app.current?.querySelector<HTMLTextAreaElement>('[data-v14-folder-write] textarea[data-tu-title]');
      if(top){top.focus({preventScroll:true});revealLine(top);return;}
      const all=app.current?.querySelectorAll<HTMLTextAreaElement>('[data-tu-place][data-tu-unit="day"][data-tu-date="'+today+'"][data-tu-folder-id="'+CSS.escape(folderId)+'"][data-tu-parent-id=""] textarea[data-tu-blank="true"]');
      const field=all?.[all.length-1];
      if(field){field.focus({preventScroll:true});revealLine(field);return;}
      // 폴더를 연 화면 v1: its own write line.
      const quick=app.current?.querySelector<HTMLButtonElement>('[data-journey-open] [data-journey-quick-add]');
      if(quick){quick.click();return;}
    }
    // 12/7 (첫 사용자 "폴더에서 할 일 추가가 쉽지 않네", Codex folder-add-sim ①): the folder page (v14) has no write line of its
    // own, so + 할 일 there writes today's line in that folder (the date stays today, as before) instead of 폴더 없음.
    const inFolder=tab==='folders' && folderId && folders.some(f=>f.id===folderId && !f.deleted_at)?folderId:undefined;
    flushSync(()=>{setSheet(null);setSettings(false);setPanel(null);setPast(false);setCompact(false);setTab('today');setV4Past(null);setAnchor(today);setViewDay(today);setTopBucket(null);setPhoneView('list');
      setRange(old=>today<old.from || today>old.to?todayWindow(today):old);});
    v4Write.current?.(blockKey('day',today),inFolder);
  }
  const highlight=(target:DailyTarget)=>{void loadV4Parts().then(m=>m.dailyTargetKit.highlight(target),()=>{});};
  function go(target:DailyTarget){
    setSheet(null);setSettings(false);
    if(target.kind==='folder')openFolder(target.id);
    else if(target.day && target.unit==='day'){setPhoneView('list');jump(target.day);}
    else if(target.day){setPhoneView('list');jump(target.day);setPanel(target.unit==='week'?'week':target.unit==='month'?'month':'other');}
    else if(preview && target.kind==='task' && target.unit==='none'){
      setPhoneView('list');
      const rootId=undatedRootTaskId(allTasks,target.id);
      if(rootId){openNoDate(rootId);highlight({...target,id:rootId});return;}
      if(target.folderId)openFolder(target.folderId);
      else {jump(today);setPanel('other');}
    }
    else if(target.folderId)openFolder(target.folderId);
    else {setPhoneView('list');jump(today);setPanel('other');}
    highlight(target);
  }
  // 시각 알림 1단계 (12/7): a tapped push and 자세히's '설정 ›' are wired in v4-parts (settings/alarm-arrival.ts; the chunk
  // the preview loads with its snackbar anyway).
  const arrive=useRef<AlarmHost|null>(null);
  arrive.current={store,owner,today,jump,setSheet,setSettings,openDetail:actions.openDetail,closeDetail:()=>{closeTaskDetailRef.current();setRepeatDetail(null);},area:app,morning};
  useEffect(()=>{if(!preview)return;let stop=()=>{},live=true;void loadV4Parts().then(m=>{if(live)stop=m.alarmKit.wire(arrive);},()=>{});return ()=>{live=false;stop();};},[preview]);
  const creator = useFirstCut().creator;
  const archiveJump=useRef<string|null>(null);
  useEffect(()=>{const id=new URLSearchParams(location.search).get('folderId');if(id&&archiveJump.current!==id&&folders.some(f=>f.id===id&&!f.deleted_at)){archiveJump.current=id;openFolder(id);}},[folders,openFolder]);
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get('task');if(!id||archiveJump.current===id)return;
    const task=store.getTask(id);if(!task||task.deleted_at)return;
    let row=task;
    const visited=new Set([id]);
    while(row.parent_id&&!visited.has(row.parent_id)){
      const parent=store.getTask(row.parent_id);if(!parent)break;visited.add(parent.id);row=parent;
    }
    if(row.deleted_at||row.parent_id)return;
    if (!creator && location.hash.startsWith('#editStep=')) return;
    archiveJump.current=id;
    if (creator && location.hash.startsWith('#editStep=')) {
      const children = store.getTasks().filter(t => t.parent_id === id && !t.deleted_at && t.status !== 'skipped');
      const line = reviewSourceLine(id, location.hash, children, creator);
      actions.openDetail(line ?? id);
      if (!line) snack({ text: REVIEW_SOURCE_MISSING });
      return;
    }
    const own=ownDated(task);
    go({kind:'task',id:task.id,day:own?task.do_date:row.do_date,unit:own?task.do_unit:row.do_unit,folderId:row.folder_id});
  },[tasks,store,creator]);
  const period=(unit:PeriodUnit,ref:string=viewDay)=>getBlock(projected,unit,periodStart(unit,ref));
  const none=getBlock(projected,'none',null);
  const weekRows=rootCount(period('week'))+weekDue.length,monthRows=rootCount(period('month')),otherRows=rootCount(period('year'))+rootCount(none);
  function periodPanel(unit:PeriodUnit) {
    return render(period(unit),{heading:todayPeriodLabel(unit,viewDay,today)});
  }
  function weekDetails() {
    return <>{periodPanel('week')}{weekDue.length>0 && <section className={styles.day}><h3>이번 주 마감</h3>
      {weekDue.map(row=><div key={row.id}>{render({unit:row.do_unit,date:row.do_date,unfiled:[{task:row,depth:0}],folders:[]},
        {folderId:row.folder_id,flat:true,showBlank:false})}</div>)}</section>}
      <div className={styles.weekDays}>{Array.from({length:7},(_,i)=>{const date=addDays(startOfWeek(viewDay),i);return <button type="button" key={date} onClick={()=>jump(date)}>
        {'월화수목금토일'[i]} {calendar.days.get(date)?.filter(row=>row.status==='open').length??0}</button>;})}</div></>;
  }
  function extend() {
    const el=view.current;if(!el || !initialized.current)return;
    const hit=readTopVisible(el,preview);
    if(hit.day)setViewDay(hit.day);
    if(preview && (hit.day || hit.bucket))setTopBucket(hit.bucket);
    if(preview && wide && !app.current?.querySelector('[data-plus-dragging]'))setCompact(was=>was?el.scrollTop>4:el.scrollTop>24);
    if(!preview && el.scrollTop<48)preserveAnchor(el,()=>flushSync(()=>setRange(old=>extendWindow(old,'before'))));
    else if(el.scrollHeight-el.clientHeight-el.scrollTop<48)setRange(old=>extendWindow(old,'after'));
  }
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if(event.isComposing || event.keyCode===229)return;
      if(wide && (event.ctrlKey||event.metaKey) && !event.isComposing && event.key.toLowerCase()==='k'){
        event.preventDefault();setSettings(false);setSheet('search');return;
      }
      if(event.key==='Escape'){setSheet(null);setSettings(false);setSaveOpen(false);setConflictId(null);setPanel(null);}
      if(event.defaultPrevented || event.isComposing || event.key.toLowerCase()!=='z' || !(event.ctrlKey||event.metaKey) || event.altKey || event.shiftKey)return;
      if(event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"], [role="dialog"]'))return;
      event.preventDefault();if(store.readOnly)return;
      void undoLast(store,preview);
    };
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[store,wide]);
  // Preview focus modality: keyboard navigation (Tab / ↑↓) marks the preview root so task lines show a thin 1.5px
  // app-colour inset only for keyboard focus, while pointer taps/clicks keep only the caret and faint --v4-tint fill.
  useEffect(()=>{
    if(!preview)return;
    const host=app.current?.closest<HTMLElement>('[data-tu-preview="today-v4"]');
    if(!host)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.isComposing || event.keyCode===229)return;
      const inText=event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement;
      if(event.key==='Tab' || event.key==='ArrowUp' || event.key==='ArrowDown' || (!inText && (event.key==='ArrowLeft' || event.key==='ArrowRight')))
        host.setAttribute('data-v4-kb-focus','');
    };
    const onPointer=()=>{host.removeAttribute('data-v4-kb-focus');};
    // today v5 (보상감): the check circle fills and pops for a moment when a line is finished.
    const onClick=(event:MouseEvent)=>markDonePop(event.target);
    host.addEventListener('click',onClick,true);
    window.addEventListener('keydown',onKey,true);window.addEventListener('pointerdown',onPointer,true);
    return()=>{window.removeEventListener('keydown',onKey,true);window.removeEventListener('pointerdown',onPointer,true);host.removeEventListener('click',onClick,true);host.removeAttribute('data-v4-kb-focus');};
  },[preview]);
  function nav() {return (Object.keys(tabs) as Tab[]).map(key=><button type="button" key={key} data-tu-tab={key} aria-current={tab===key && !(wide && key==='folders' && folderId)?'page':undefined} onClick={()=>navigate(key)}>{tabs[key]}</button>);}
  const panelButtons:[Panel,string,number][]=[
    ['overdue','밀린 일',overdue.total],['week',todayPeriodLabel('week',viewDay,today,true),weekRows],
    ['month',todayPeriodLabel('month',viewDay,today,true),monthRows],['other','그 밖',otherRows]];
  const syncVisible=syncNotice && syncNotice.id!==noticeSeen;
  // D: "● 밀린 일 N ›" and "● 예전 화면의 글 N개 ›" (gone once all are checked).
  function links(){
    return <>{(overdue.total>0 || panel==='overdue') && <button type="button" className={d4.link} aria-expanded={panel==='overdue'} data-v4-overdue-link=""
      onClick={()=>{setPanel(panel==='overdue'?null:'overdue');if(wide)setSideAsk('calendar');}}><i className={d4.dotLate} aria-hidden="true"/>밀린 일 {overdue.total}<span aria-hidden="true"> ›</span></button>}
      {migLink && <a className={d4.link} href={migLink.href} data-v4-migration-link=""><i className={d4.dotOld} aria-hidden="true"/>예전 화면의 글 {migLink.count}개<span aria-hidden="true"> ›</span></a>}</>;
  }
  const undoTitle=()=>{const p=store.peekUndo?.();if(!p)return null;
    return undoTarget(p.ids,id=>store.getTask(id)?.title??store.getRepeats().find(r=>r.id===id)?.title??store.getFolders().find(f=>f.id===id)?.title)??'';};
  function overdueBadge(){
    if(!(overdue.total>0 || panel==='overdue'))return null;
    return <button type="button" className={v4.odb} title={'밀린 일 '+overdue.total} aria-expanded={panel==='overdue'} onClick={()=>{setPanel(panel==='overdue'?null:'overdue');if(wide)setSideAsk('calendar');}}>밀린 일 <b>{overdue.total}</b></button>;
  }
  const activeDetail=actions.detail??(repeatDetail?'repeat:'+repeatDetail.repeatId+'|'+repeatDetail.day:null);
  // 12/7: a folder row's '하위 할 일 추가' opens 자세히 at its 하위 할 일 write line.
  const subAsk=actions.subAsk && actions.subAsk.id===actions.detail?actions.subAsk.n:0;
  const fabHidden=!!actions.weekFolderId || recordOpen || !!activeDetail || saveOpen || actions.modal || settings || !!sheet || topMenu || !!folderMove || !!conflict || panel==='overdue';
  const sideNow=sideView(sideAsk,activeDetail,preview && wide && tab==='today' && panel==='overdue');
  const sideOn=preview && wide && sideShown(desktop?'pc':'tablet',tab,activeDetail);
  // 뒤로 (next14d 0): after the open sheets (BackGuard), the newest thing first — 고르기, 자세히, a page inside 오늘 (밀린 일·
  // 기간, a day's screen, 지난 날), a folder page; then another tab or another day goes to today. False: nothing left.
  const backStep=()=>{
    if(actions.selecting||actions.picking)dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    else if(activeDetail && (!wide||sideNow==='detail')){actions.closeDetail();setRepeatDetail(null);}
    else if(panel)setPanel(null);else if(dayScreen){setDayScreen(null);setTtDay(null);}else if(past)setPast(false);
    // 오늘 폴더 머리 v2: a page a today head's name opened goes back to 오늘 (where the list was), not to the folder list.
    else if(tab==='folders'&&(folderId||noDate||unfiled)){if(folderBack!==null)backToToday();else{setFolderId(null);setNoDate(null);setUnfiled(false);}}
    else if(tab!=='today'||ttDay||v4Past||anchor!==today||viewDay!==today){navigate('today');if(view.current){markJump(view.current);view.current.scrollTop=0;}}
    else return false;
    return true;
  };
  // V12-D5: on PC the folder page's calendar shows only that folder's tasks.
  const sideFolder=preview && desktop && tab==='folders' && folderId?folders.find(row=>row.id===folderId):undefined;
  // On phone preview, the fixed top area never compacts or hides rows on scroll so the scroll container's top and height stay constant.
  const compactTop=preview && wide && compact && tab==='today';
  const ttOn=preview && !wide && tab==='today' && !past && phoneView==='grid';
  const plus=usePlusInsert(store,today,preview && tab==='today' && !past && !ttOn && !fabHidden && !store.readOnly,writeNew);
  const dragToGrid=preview && !wide && tab==='today' && !past && !panel && !ttOn && !!actions.lifted;
  return <ShowDoneContext.Provider value={false}><main ref={app} className={styles.workspace} data-tu-workspace="" data-v4-layout={preview?(desktop?'pc':wide?'tablet':'phone'):undefined}>
    <nav className={styles.rail} aria-label="화면 이동">{nav()}
      {/* 폴더 화면 1차 (12/14): the rail's folder names only on PC; a tablet's narrow rail cut them to 'QA1214…'. */}
      {desktop && <FolderRail folders={folders} tasks={allTasks} repeats={allRepeats} day={today} selected={tab==='folders'?folderId:null}
        rename={rename} open={tab==='today'?openFromToday:tab==='folders'?openInFolders:openFolder}/>}
      {wide && <button type="button" onClick={()=>setSheet('search')}>찾기</button>}
      <button type="button" className={styles.railSettings} onClick={()=>setSettings(true)}>설정</button></nav>
    <div className={styles.mainPane} data-tu-pane="">
      {preview && tab==='today' && past?<header className={v4.top}>
        <div className={v4.r1}><button type="button" className={v4.back} onClick={()=>setPast(false)}>‹ 오늘</button>
          {/* V12-D2: on PC and a tablet held sideways the badge sits on this row, as on 오늘 (it opens the right column). */}
          {(desktop || wide && land) && overdueBadge()}
          <div className={v4.rt}><div className={v4.save}><SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} inlineSheet={false}/></div></div></div>
        <div className={v4.pastTitle2}><h1>지난 날</h1><span>어제까지 끝낸 일 {pastDone}개</span></div>
      </header>:preview && tab==='today' && !wide?<header className={v4.top+' '+d4.top+' '+v4.top5} data-v4-top="v5">
        {/* today v5 (묶음 4, phone): 오늘 · ◷ 밀린 일 N · ⋯ only; + is the round button, 고르기 · 지난 날 are in ⋯ (D6b: 지난 날 also from the date head ‹). */}
        <div className={v4.r1}>
          {dayScreen?<button type="button" className={v4.back} data-v4-day-back="" onClick={()=>{setDayScreen(null);setTtDay(null);}}>‹ 오늘</button>:
            <button type="button" className={v4.title+' '+d4.title} onClick={()=>navigate(tab)}>{tabs[tab]}</button>}
          {!dayScreen && (overdue.total>0 || panel==='overdue') && <button type="button" className={v4.lateChip} aria-expanded={panel==='overdue'} data-v4-overdue-link=""
            onClick={()=>setPanel(panel==='overdue'?null:'overdue')}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>밀린 일 {overdue.total}</button>}
          <div className={v4.rt}><div className={v4.save}><SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} inlineSheet={false}/></div>
            <button type="button" className={v4.more} aria-haspopup="dialog" aria-label="더 보기" data-v4-top-menu="" onClick={()=>setTopMenu(true)}>⋯</button></div>
        </div>
        {!dayScreen && !!migLink && <div className={v4.r2+' '+d4.links}><a className={d4.link} href={migLink.href} data-v4-migration-link=""><i className={d4.dotOld} aria-hidden="true"/>예전 화면의 글 {migLink.count}개<span aria-hidden="true"> ›</span></a></div>}
      </header>:preview?<header className={v4.top+' '+d4.top+(compactTop?' '+v4.cmp:'')} data-v4-top={compactTop?'compact':'full'}>
        {/* D (11/23, review): 오늘 · + 할 일 · 보기 (the date is in the day header once); 밀린 일 and the old screen's lines are quiet links. */}
        <div className={v4.r1}>
          {/* 오늘 폴더 머리 v2: '‹ 오늘' on a page a today head's name opened (back where the list was), else '‹ 폴더'. */}
          {/* 폴더 화면 1차: on a tablet or PC the folder tab's back is always '‹ 폴더' (the list); a phone keeps '‹ 오늘'. */}
          {tab==='folders' && (folderId||unfiled)?<button type="button" className={v4.back} data-v4-folder-back={folderBack!==null && !wide?'today':'list'}
            onClick={folderBack!==null && !wide?backToToday:()=>openFolder(null)}>{folderBack!==null && !wide?'‹ 오늘':'‹ 폴더'}</button>:
          tab==='folders' && noDate?<><button type="button" className={v4.back} data-v4-nodate-back="" onClick={closeNoDate}>‹ 폴더</button><span className={v4.title+' '+d4.title+' '+v4.noDateTitle} data-v4-nodate-title="">날짜 없는 일</span></>:
          /* 머리 3단계 v2 (12/5, 장면 ③): '오늘 · 12월 5일 (토)' — the list below has no '오늘' head of its own; r1: this line also
             takes a block dragged out of the time panel (to today, no time), lit as the day head was. */
          tab==='today' && !dayScreen?<span className={v4.todayTop} data-v4-today-top="" data-v4-drop-day={today}>
            <button type="button" className={v4.title+' '+d4.title} onClick={()=>navigate(tab)}>{tabs[tab]}</button>
            <span className={v4.mon} data-v4-today-date="">· {todayTopLabel(today)}</span></span>:
          <button type="button" className={v4.title+' '+d4.title} onClick={()=>navigate(tab)}>{tabs[tab]}</button>}
          {tab==='calendar' && calendarLabel && <span className={v4.mon} title={calendarLabel}>· {calendarLabel}</span>}
          {tab==='today' && (compactTop || wide) && links()}
          <div className={v4.rt}><div className={v4.save}><SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} inlineSheet={false}/></div>
            {/* 태블릿은 바로 고르고 폰과 PC는 오늘 ⋯에서 고른다. */}
            {tab==='today' && !desktop && !store.readOnly && <button type="button" className={d4.menuBtn} data-v4-select-start="" onClick={actions.beginSelect}>고르기</button>}
            {/* 오늘 폴더 머리 v2 (시안 ③): the '폴더 없음' page's 고르기 (phone, tablet) → the 고르기 bar's '폴더' moves them. */}
            {unfiledOpen && !desktop && !store.readOnly && <button type="button" className={d4.menuBtn} data-v4-unfiled-select="" onClick={actions.beginSelect}>고르기</button>}
            {tab==='folders' && wide && !desktop && <button type="button" className={folderHead.treeBtn} aria-haspopup="dialog" data-folder-drawer-open=""
              onClick={()=>setFolderDrawer(n=>n+1)}>전체 폴더</button>}
            {tab==='folders' && folderId && <button type="button" className={v4.fmenu} aria-haspopup="dialog" aria-label="폴더 메뉴" data-v4-folder-menu-open="" onClick={()=>setFolderMenu(n=>n+1)}>⋯</button>}
            {tab==='folders' && !folderId && !noDate && !unfiled && <button type="button" className={v4.addbtn2} data-v4-new-folder="" disabled={store.readOnly} onClick={()=>setNewFolder(n=>n+1)}>+ 새 폴더</button>}
            {/* 정리 v1: the folder list's [보기] (정리하기 · 정렬 · 끝난 폴더 보기). 메뉴 2차 (G17): it is the list's ⋯, 되돌리기 its first row. */}
            {tab==='folders' && !folderId && !noDate && !unfiled && <button type="button" className={v4.fmenu} aria-haspopup="dialog" aria-label="폴더 목록 메뉴" data-v4-folder-view-open="" onClick={()=>setFolderView(n=>n+1)}>⋯</button>}
            {(tab!=='folders' || (wide && !noDate && !unfiled)) && <button type="button" className={v4.addbtn+' '+d4.add} data-v4-add="" {...plus.handlers} data-v4-aim={aim??undefined} disabled={store.readOnly} onClick={writeNew}>
              {aim?'+ '+writePrefix(aim):'+ 할 일'}</button>}
            {aim && tab==='today' && <button type="button" className={d4.aimX} aria-label="오늘에 쓰기로" onClick={()=>setAimDay(null)}>✕</button>}
            {tab!=='folders' && <button type="button" className={d4.menuBtn} aria-haspopup="dialog" data-v4-top-menu="" aria-label={tab==='today' && !ttOn?'더 보기':undefined}
              onClick={()=>setTopMenu(true)}>{tab==='today' && !ttOn?'⋯':'보기'}</button>}</div>
        </div>
        {tab==='today' && !compactTop && !wide && (overdue.total>0 || panel==='overdue' || !!migLink) && <div className={v4.r2+' '+d4.links}>{links()}</div>}
      </header>:<header className={styles.top}>
        <button type="button" className={styles.todayLink} onClick={()=>navigate(tab)}>{tabs[tab]}</button>
        {tab==='today' && !desktop && panelButtons.filter(([key,,count])=>count>0 || panel===key).map(([key,name,n])=>
          <button type="button" key={key} aria-expanded={panel===key} onClick={()=>setPanel(panel===key?null:key)}>{name} <small>{n}개</small></button>)}
        {tab==='folders' && wide && !desktop && <button type="button" className={folderHead.treeBtn} aria-haspopup="dialog" data-folder-drawer-open=""
          onClick={()=>setFolderDrawer(n=>n+1)}>전체 폴더</button>}
        <button type="button" aria-label="되돌리기" disabled={store.readOnly || !store.peekUndo?.()} onClick={()=>void store.undo()}>↶</button>
        <SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} inlineSheet={false}/>
        {!wide && !(tab==='folders' && folderId) && <button type="button" aria-label="설정" onClick={()=>setSettings(true)}>⚙</button>}
      </header>}
      {/* 폴더 화면 1차: the '확인할 것 N개' band stays off a folder's page (kept mounted: 설정 links come from it). */}
      <div style={{display:tab==='folders' && folderId && !settings?'none':'contents'}} data-tu-migration-slot="">{migrationEntry?.(settings,preview?setMigLink:undefined)}</div>
      {preview && !wide && actions.detail && <TaskDetail key={actions.detail} store={store} id={actions.detail} today={today} backLabel={tab==='folders'&&noDate?'날짜 없는 일':tab==='folders'&&unfiled?'폴더 없음':tabs[tab]} subAsk={subAsk}/>}
      {preview && !wide && !actions.detail && repeatDetail && <RepeatDetail key={repeatDetail.repeatId+'|'+repeatDetail.day} store={store} repeatId={repeatDetail.repeatId} day={repeatDetail.day} today={today} backLabel={tabs[tab]} historyDay={repeatDetail.history} onRetarget={next=>{repeatDetailLatestRef.current=next;}} close={()=>{repeatDetailLatestRef.current=null;setRepeatDetail(null);}}/>}
      {store.readOnly && <p>이 탭에서는 읽을 수만 있습니다.</p>}
      {moveError && <p role="status" className={styles.syncNotice}>{moveError} <button type="button" onClick={()=>setMoveError('')}>닫기</button></p>}
      {syncVisible && <p role="status" className={styles.syncNotice}>{syncNotice.kind==='series-refused'?<SeriesNotice store={store} {...syncNotice}/>:syncNotice.kind==='folder-removed'?'폴더가 삭제되어 할 일을 폴더 없이 저장했습니다.':syncNotice.kind==='repeat-kept'?REPEAT_KEPT_NOTICE:syncNotice.kind==='revived'?'다른 기기에서 지웠던 할 일입니다.':'다른 기기에서 나중에 고친 값을 남겼습니다.'}
        <button type="button" onClick={()=>setNoticeSeen(syncNotice.id)}>닫기</button></p>}
      {!preview && !store.readOnly && !actions.selecting && !actions.picking && <div className={styles.selectTools}><button type="button" onClick={actions.beginSelect}>여러 줄 고르기</button></div>}
      {tab==='today' && preview && past && <PastDays store={store} repeatDays={pastRepeats?.days} tasks={tasks} today={today} overdue={overdue.total} history={history} memos={memosByDay}
        percentOn={(id,day)=>store.getDayRecords(id).find(r=>!r.deleted_at && r.day===day && r.percent!==null && r.percent>0)?.percent??null}
        focus={wide?pastFocus:null} openOverdue={()=>{if(!wide)setPast(false);setPanel('overdue');setSideAsk('calendar');}}/>}
      {tab==='today' && !(preview && past) && <>{(preview || !desktop || editingDrawer) && panel && !(preview && wide && panel==='overdue') && <section className={styles.periodDrawer} data-tu-pane="" aria-label="기간 목록"
        onFocusCapture={e=>setEditingDrawer(e.target instanceof HTMLTextAreaElement)}
        onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setEditingDrawer(false);}}>
        {/* Flow 흐름 v1 (묶음 3): on a phone 밀린 일 opens as its own screen (Flow별 카드 + 일반·반복). */}
        {panel==='overdue'?<OverduePanel store={store} today={today} model={overdue} screen={preview && !wide?{onClose:()=>setPanel(null),backLabel:tabs[tab]}:undefined}/>:panel==='week'?weekDetails():panel==='month'?periodPanel('month'):<>{periodPanel('year')}{render(none)}</>}</section>}
        {preview && !wide && <div className={v4.ttRow+' '+v4.dhead5} data-v4-tt-row="">
          {dayScreen && !ttOn && <div className={v4.dayNav} data-v4-day-nav="">
            <button type="button" aria-label="앞 날" onClick={()=>openDayScreen(addDays(dayScreen,-1))}>‹</button>
            <b title={shortDayWithWeekday(dayScreen)}>{shortDayWithWeekday(dayScreen)}</b>
            <button type="button" aria-label="다음 날" onClick={()=>openDayScreen(addDays(dayScreen,1))}>›</button></div>}
          <div ref={setTtHead} className={v4.ttHead} hidden={!ttOn}/>
          <div className={d4.todayNav} data-v4-today-nav="" hidden={ttOn || !!dayScreen}>
            <button type="button" className={d4.dayStep} data-v4-today-step="past" aria-label="지난 날" onClick={openPast}>‹</button>
            <div ref={setPhoneHeadHost} className={v4.phoneHeadHost} data-v4-phone-head-host="" hidden={ttOn || !!dayScreen}/>
            <button type="button" className={d4.dayStep} data-v4-today-step="next" aria-label="내일" onClick={()=>openDayScreen(addDays(today,1))}>›</button></div>
          <div className={v4.ttSeg} role="group" aria-label="보기">{(['list','grid'] as const).map(key=><button type="button" key={key} data-v4-phone-view={key} aria-pressed={phoneView===key}
            data-tu-dwell={key==='grid' && dragToGrid?'seg':undefined}
            onClick={()=>{setPhoneView(key);writePhoneView(typeof localStorage!=='undefined'?localStorage:undefined,key);}}>{key==='list'?'목록':'시간표'}</button>)}</div></div>}
        {REWARD_V1 && ttOn && !dayScreen && !panel && !(v4Past && v4Past<today) && (ttDay??today)===today && (
          <TodayTraceBar store={store} owner={store.owner} tasks={tasks} repeats={repeats} occurrences={occurrences} timeBlocks={timeBlocks} today={today} paused={paused} openTask={actions.openDetail}/>
        )}
        {/* D5 (mockup s5a): while a line is lifted, the thumb's place at the bottom takes it to the timetable after 0.5 s. */}
        {dragToGrid && <div className={v4.dwellBand} data-tu-dwell="band" role="status">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>{DWELL_BAND_TEXT}</div>}
        {ttOn && <MobileTimetable key={store.owner} store={store} tasks={tasks} repeats={repeats} occurrences={occurrences} paused={paused} today={today} day={ttDay??today}
          setDay={date=>{setTtDay(date===today?null:date);if(dayScreen)setDayScreen(date>today?date:null);}} head={ttHead}
          showLine={target=>{setPhoneView('list');go(target);}} openFolder={id=>openFolder(id)}/>}
        {preview && !wide && dayScreen && <div className={styles.viewport+' '+v4.dayScreen} data-v4-day-screen={dayScreen} hidden={ttOn}>
          {render(getBlock(projected,'day',dayScreen),{showBlank:true,showGroupMove:true,history:history.get(dayScreen),
            v4:{head:null,hideHead:true,headClass:v4.dh,onHead:()=>{},foldDone:true,foldClass:v4.donef,sectionClass:v4.section}})}</div>}
        <div ref={view} className={styles.viewport} data-tu-scroll="days" onScroll={extend} hidden={ttOn || !!(preview && !wide && dayScreen)}>
          {showTopHints && (baseHints.length>0 || nextFlows.length>0) && <FlowHints rows={nextFlows} bases={baseHints} openFolder={openFromToday} go={go}/>}
          {(tasks.length>0 || repeats.length>0 || dayMemos.length>0) && preview && wide && <button type="button" className={v4.pastRow0} data-v4-row="past" onClick={()=>{setCompact(false);setPast(true);}}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/></svg>
            <span>지난 날 보기 ›</span></button>}
          {preview?<V4Days today={today} start={v4Past && v4Past<today?v4Past:today} end={v4End} repeatEnd={range.to} control={v4Write} blocks={projected} render={render} due={foldDue}
            phone={!wide} viewDay={viewDay} topBucket={topBucket} headHost={phoneHeadHost} onJumpPast={jump}
            onOpenPast={()=>{setCompact(false);setPast(true);}}
            onJumpToday={()=>{jump(today);if(view.current){markJump(view.current);view.current.scrollTop=0;}}}
            repeats={repeats} occurrences={occurrences} paused={paused} memoDays={memosByDay} subDays={subDays} remainingToday={remainingToday} pinned={anchor===unpin?undefined:anchor} temp={temp} reveal={reveal} dropTemp={setUnpin}
            ongoing={openOngoing.length?{count:openOngoing.length,body:<OngoingSection todayList store={store} tasks={openOngoing} folders={folders} today={today} limit={3}/>,pc:<PcOngoingSection store={store} tasks={openOngoing} folders={folders} today={today}/>}:null}
            onDayScreen={wide?undefined:openDayScreen}
            todayAfter={<>{!showTopHints && !wide && nextFlows.length>0 && <FlowHints rows={nextFlows} go={go}/>}
              {V14_UI && <DueWaitingFold store={store} tasks={tasks} folders={folders} today={today} openDetail={actions.openDetail}/>}</>}
            todayEnd={V14_UI?<MissedRepeatsBanner store={store} repeats={repeats} occurrences={occurrences} paused={paused} today={today}/>:null}
            dayOptions={date=>({history:history.get(date),before:date===today?<>{V14_UI && <><BusyTodayOverdue store={store} askItems={overdue.ask} dueItems={overdue.due} tasks={tasks} folders={folders} today={today} wide={wide} openDetail={actions.openDetail}/><DueSoonPastRows store={store} tasks={tasks} folders={folders} today={today} openDetail={actions.openDetail}/></>}{!showTopHints && wide && nextFlows.length>0&&<FlowHints rows={nextFlows} go={go}/>}<ContinuedTrace store={store} entries={history.get(date)} go={jump} today={today}/>{openOngoing.length>0&&<OngoingTrace store={store} tasks={openOngoing} folders={folders} today={today}/>}</>:null})}/>:
          fixedDays.map(date=><Fragment key={date}>{(['year','month','week'] as const).filter(unit=>periodStart(unit,date)===date).map(unit=>
            <div key={unit}>{render(getBlock(projected,unit,date),{heading:todayPeriodLabel(unit,date,today)})}</div>)}
            {render(getBlock(projected,'day',date),{heading:date===today?shortDayWithWeekday(date)+' · 오늘 · 남은 일 '+remainingToday+'개':shortDayWithWeekday(date),
              showGroupMove:true,history:history.get(date),before:date===today&&nextFlows.length>0?<FlowHints rows={nextFlows} go={go}/>:null})}</Fragment>)}
        </div></>}
      {tab==='calendar' && <CalendarView {...{day,today,tasks,occurrences,store}} onLabel={setCalendarLabel} folders={calendarFolders} repeats={allRepeats} hiddenFolders={paused} select={setDay} blocks={calendarBlocks} render={render}
        board={preview && desktop?at=><PcTimePanel mode="range" rangeView={at.view} onRange={at.range} day={at.day} select={at.select} folder={at.folder} store={store} tasks={tasks} repeats={repeats} occurrences={occurrences} paused={paused} today={today}
          onOpenTaskDetail={actions.openDetail} onBlockWhen={actions.openBlockWhen} onOpenFolder={id=>openFolder(id)} onShowDay={at.show}
          modalOpen={actions.modal || settings || !!sheet || topMenu || !!folderMove} monthCalendar={null}/>:undefined}/>}
      {tab==='folders' && <FoldersView folderDrawer={folderDrawer} newFolder={preview?newFolder:undefined} folderMenu={preview?folderMenu:undefined} folderView={preview?folderView:undefined} undoTitle={preview?undoTitle:undefined} noDate={preview?noDate:null} openNoDate={preview?()=>openNoDate(null):undefined}
        backToToday={wide && folderBack!==null?backToToday:undefined}
        unfiled={preview && unfiled} openUnfiled={preview?openUnfiled:undefined} exportFolder={id=>openExport({kind:'folder',folderId:id})} search={()=>setSheet('search')} {...{store,folders,wide,rename}} sideOpen={sideOn} tasks={allTasks} day={today} blocks={native} selected={folderId} open={openInFolders} render={render}/>}
    </div>
    {preview && wide?sideOn && <aside className={styles.rightPane+' '+v4.side} data-tu-pane="" data-v4-side={sideNow} aria-label="달력과 자세히">
      {/* [달력 | 자세히] (V10-8/V10-10): the same on tablet and PC; 자세히 swaps in here, with no close button. */}
      {sideNow==='overdue'?<div className={v4.sideOd} data-v4-side-overdue="">
        {/* V12-D6: 밀린 일 in the right column; the list stays in view. 닫기 goes back to the calendar. */}
        {/* The panel has its own "밀린 일 N" heading; only 닫기 is added, at its top right. */}
        <button type="button" className={v4.sideOdClose} onClick={()=>setPanel(null)}>닫기 ✕</button>
        <OverduePanel store={store} today={today} model={overdue}/></div>:sideNow==='calendar' && tab==='today'?
        <PcTimePanel store={store} tasks={tasks} repeats={repeats} occurrences={occurrences} paused={paused} today={today}
          hasDetail={!!activeDetail} onOpenDetail={openSideDetail} onOpenTaskDetail={actions.openDetail} onBlockWhen={actions.openBlockWhen} onOpenFolder={id=>openFolder(id)}
          onShowDay={date=>{if(date<today)pickDay(date);else showDay(date);}}
          modalOpen={actions.modal || settings || !!sheet || topMenu || !!folderMove}
          monthCalendar={<div className={v4.sidecal}><MonthCalendar day={calDay??viewDay} {...{today,occurrences}} repeats={allRepeats} hiddenFolders={paused}
            tasks={tasks} select={setCalDay} pick={pickDay} write={pickDay} small={!desktop} v4Dots/>
            {aimDay && aimDay>today && (()=>{const b=getBlock(projected,'day',aimDay);
              const rootLines=[...b.unfiled,...b.folders.flatMap(g=>g.lines)].filter(l=>!l.depth && !l.task.deleted_at);
              const shownRootIds=new Set(rootLines.map(l=>l.task.id));
              const subLines=ownDatedSubtasks(listed).filter(s=>s.task.do_unit==='day' && s.task.do_date===aimDay && !shownRootIds.has(s.root.id))
                .map(s=>({task:{...s.task,folder_id:s.root.folder_id??s.task.folder_id},parent:{id:s.parent.id,title:s.parent.title}}));
              const lines=[...rootLines,...subLines];
              const hasRepeats=projectRepeats(repeats,occurrences,aimDay,aimDay,today).some(r=>r.unit==='day' && !(r.repeat.folder_id&&paused.has(r.repeat.folder_id)));
              return <SideDayList store={store} day={aimDay} today={today} lines={lines} folderTitle={id=>folders.find(f=>f.id===id)?.title??null}
                repeats={hasRepeats?<RepeatList store={store} hiddenFolders={paused} from={aimDay} to={aimDay} unit="day"/>:null}
                openMenu={id=>actions.openMenu(id)} openDetail={id=>actions.openDetail(id)}/>;})()}</div>}/>:<>
      <div className={v4.seg} role="group" aria-label="오른쪽 칸">
        <button type="button" aria-pressed={sideNow==='calendar'} onClick={()=>setSideAsk('calendar')}>{tab==='today'?'그날 시간':'달력'}</button>
        <button type="button" aria-pressed={sideNow==='detail'} disabled={!activeDetail} onClick={openSideDetail}>자세히</button></div>
      {sideNow==='detail' && actions.detail?<TaskDetail key={actions.detail} store={store} id={actions.detail} today={today} backLabel={tabs[tab]} pane subAsk={subAsk}/>:
        sideNow==='detail' && repeatDetail?<RepeatDetail key={repeatDetail.repeatId+'|'+repeatDetail.day} store={store} repeatId={repeatDetail.repeatId} day={repeatDetail.day} today={today} backLabel={tabs[tab]} pane historyDay={repeatDetail.history} onRetarget={next=>{repeatDetailLatestRef.current=next;}} close={()=>{repeatDetailLatestRef.current=null;setRepeatDetail(null);setSideAsk('calendar');}}/>:
        <div className={v4.sidecal}><MonthCalendar day={calDay??viewDay} {...{today,occurrences}} repeats={allRepeats} hiddenFolders={paused}
          tasks={sideFolder?allTasks:tasks} folder={sideFolder} folderHome={sideFolder?folderHomeDay(allTasks.filter(row=>row.folder_id===sideFolder.id && !row.deleted_at && !row.parent_id),today):undefined}
          select={setCalDay} pick={sideFolder?setCalDay:pickDay} write={sideFolder?undefined:pickDay} small={!desktop} v4Dots/></div>}</>}
    </aside>:(wide && (desktop || tab==='today') || editingSide) && <aside className={styles.rightPane} data-tu-pane="" aria-label="기간별 할 일"
      data-keep-editor={editingSide}
      onFocusCapture={e=>{setEditingSide(e.target instanceof HTMLTextAreaElement);setEditingLongPeriod(!!(e.target instanceof HTMLTextAreaElement && e.target.closest('[data-tu-long-periods]')));}}
      onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null)){setEditingSide(false);setEditingLongPeriod(false);}}}>
      <MonthCalendar day={viewDay} {...{today,occurrences}} repeats={allRepeats} hiddenFolders={paused} tasks={tasks} select={jump} small/>
      {desktop && overdue.total>0 && <OverduePanel store={store} today={today} model={overdue}/>}{weekDetails()}{periodPanel('month')}{(desktop || editingLongPeriod) && <div data-tu-long-periods="">{periodPanel('year')}{render(none)}</div>}
    </aside>}
    {preview?<nav className={styles.bottomNav+' '+d4.nav} aria-label="탭">
      {/* D (11/23): 오늘 · 캘린더 · 폴더 · 찾기 · 설정. + 할 일 is in the top bar (no round button). */}
      {(Object.keys(tabs) as Tab[]).map(key=><button type="button" key={key} data-tu-tab={key} aria-current={tab===key?'page':undefined} onClick={()=>navigate(key)}>{navIcon(key)}<span>{tabs[key]}</span></button>)}
      <button type="button" data-v4-nav="search" onClick={()=>setSheet('search')}>{navIcon('search')}<span>찾기</span></button>
      <button type="button" data-v4-nav="settings" onClick={()=>setSettings(true)}>{navIcon('settings')}<span>설정</span></button></nav>
    :<nav className={styles.bottomNav} aria-label="탭">{nav()}</nav>}
    {preview && <D4Snackbar store={store} today={today} showDoneList={ttOn ? () => setPhoneView('list') : undefined}
      view={date=>{if(date<today)pickDay(date);else jump(date);}}/>}
    {preview && <RepeatDetailHost store={store} today={today}/>}
    {preview && <BackGuard step={backStep}/>}
    {renaming && <FolderForm key={renaming.id} store={store} folder={renaming} rename close={()=>setRenameId(null)}
      open={tab==='today'?openFromToday:tab==='folders'?openInFolders:openFolder}/>}
    {/* today v5 (phone): + is one round button at the bottom right (on a day's screen it writes on that day). */}
    {preview && !wide && tab==='today' && !past && !fabHidden && <button type="button" className={v4.fab5} data-v4-add="" data-v4-fab="" {...plus.handlers}
      aria-label={dayScreen?shortDayWithWeekday(dayScreen)+'에 할 일 쓰기':'할 일 쓰기'} disabled={store.readOnly} onClick={writeNew}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>}
    {plus.layers}
    {/* 폴더에서 할 일 추가 G① (12/8): on a folder's page the same + opens that folder's top write line. */}
    {preview && !wide && tab==='folders' && !!folderId && !noDate && !fabHidden && <button type="button" className={v4.fab5} data-v4-add="" data-v4-fab=""
      aria-label={(folders.find(f=>f.id===folderId)?.title??'폴더')+'에 할 일 쓰기'} disabled={store.readOnly} onClick={writeNew}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>}
    {preview && REWARD_V1 && recordOpen && <TodayTraceBar store={store} owner={store.owner} tasks={tasks} repeats={repeats} occurrences={occurrences}
      timeBlocks={timeBlocks} today={today} paused={paused} openTask={actions.openDetail} closeSheet={()=>setRecordOpen(false)}/>}
    {preview && topMenu && <TopMenu store={store} close={()=>setTopMenu(false)} pc={desktop} titleOf={undoTitle}
      rows={tab==='today'?[
        ...((!wide || desktop) && !store.readOnly?[{key:'select',label:'고르기',onClick:actions.beginSelect}]:[]),
        // 머리 3단계 v2 r1: a today folder head only folds now, so 'FM 3건 옮기기' (2+ open tasks) is here (phone ⋯, PC 보기).
        ...(store.readOnly?[]:todayFolderMoves(getBlock(projected,'day',today).folders).map(m=>({key:'move/'+m.folder.id,
          label:m.folder.title+' '+m.ids.length+'건 옮기기',onClick:()=>setFolderMove({folder:m.folder,ids:m.ids,day:today,step:'move'})}))),
        ...(!wide?[{key:'past',label:'지난 날',onClick:openPast}]:[]),
        ...(REWARD_V1 && !hasDoneRows && !past && !ttOn && !dayScreen?[{key:'today-record',label:'오늘의 기록 보기',onClick:()=>setRecordOpen(true)}]:[]),
      ]:undefined}/>}
    {preview && folderMove?.step==='menu' && <FolderHeadMenu folderTitle={folderMove.folder.title} day={folderMove.day} count={folderMove.ids.length} close={()=>setFolderMove(null)}
      move={()=>setFolderMove(m=>m && {...m,step:'move'})} open={()=>{const id=folderMove.folder.id;setFolderMove(null);openFolder(id);}}/>}
    {preview && folderMove?.step==='move' && <FolderMoveSheet store={store} folderTitle={folderMove.folder.title} day={folderMove.day} ids={folderMove.ids} close={()=>setFolderMove(null)}/>}
    {preview && askTomorrow && store.getTask(askTomorrow) && <div role="status" className={v4.hintToast+' '+d4.ask} data-v4-ask-tomorrow="">
      <span>내일({Number(addDays(today,1).slice(5,7))}/{Number(addDays(today,1).slice(8))})에 넣을까요?</span>
      <button type="button" onClick={()=>void tomorrowYes(askTomorrow)}>예</button><button type="button" onClick={()=>setAskTomorrow(null)}>오늘에 두기</button></div>}
    {preview && lateLines && <div role="status" className={v4.hintToast} data-tu-late-lines=""><span>어제 날짜에 넣었어요</span>
      <button type="button" onClick={moveLateLines}>오늘로</button><button type="button" aria-label="닫기" onClick={()=>setLateLines(null)}>✕</button></div>}
    {saveOpen && <SaveSheet store={store} open={saveOpen} setOpen={setSaveOpen} choose={chooseConflict}/>}
    {conflict && <ConflictPick store={store} conflict={conflict} close={()=>setConflictId(null)}/>}
    {sheet==='search' && <SearchSheet store={store} go={go} close={()=>setSheet(null)}/>}
    {sheet==='completed' && <CompletedSheet store={store} today={today} go={go} close={()=>setSheet(null)}/>}
    {sheet==='trash' && <TrashSheet store={store} close={()=>setSheet(null)}/>}
    {sheet==='export' && <ExportSheet {...{store,owner,today,backup}} initial={exportScope} openSave={()=>{setSheet(null);setSaveOpen(true);}} close={()=>setSheet(null)}/>}
    {sheet==='account' && <AccountSheet store={store} signOut={signOut} erase={erasure?()=>setSheet('erase'):undefined} close={()=>setSheet(null)}/>}
    {sheet==='erase'&&erasure&&<AccountDeletionEntry access={erasure} backup={backup} today={today} close={()=>setSheet('account')}/>}
    {sheet==='notifications' && <NotificationSettings store={store} owner={owner} push={push} day={today} rows={notificationRows} overdue={overdue.total} close={()=>setSheet(null)}
      open={item=>{setSheet(null);jump(item.targetDay);if(item.kind==='morning' && (preview || !desktop) && overdue.total)setPanel('overdue');
        if(item.taskId)highlight({kind:repeats.some(row=>row.id===item.taskId)?'repeat':'task',id:item.taskId,day:item.targetDay,unit:'day',folderId:null});
        else requestAnimationFrame(()=>{
          const area=app.current;if(!area)return;
          const elements=item.kind==='morning'?[...area.querySelectorAll<HTMLElement>('[aria-label="밀린 일"]'),
            ...tasks.filter(task=>task.due_date===today && task.status==='open' && !task.deleted_at).flatMap(task=>Array.from(area.querySelectorAll<HTMLElement>('[data-tu-line="'+CSS.escape(task.id)+'"]')))]:
            Array.from(area.querySelectorAll<HTMLElement>('[data-tu-day="'+item.targetDay+'"] h2'));
          for(const el of elements)if(el.getClientRects().length)el.animate([{backgroundColor:'var(--flowme-border)'},{backgroundColor:'transparent'}],1100);
        });
      }}/>}
    {settings && <div className={styles.overlay} data-v4-scrim={preview?'':undefined} onClick={()=>setSettings(false)}><SheetSection close={()=>setSettings(false)} escape={false} className={styles.sheet} role="dialog" aria-modal="true" aria-label="설정" data-v4-text-scale="" data-v4-sheet={preview?'box':undefined} onClick={e=>e.stopPropagation()}>
      {preview?<SheetHead title="설정" close={()=>setSettings(false)}/>:<h2>설정</h2>}{preview && !store.readOnly && <button type="button" onClick={()=>{setSettings(false);actions.beginSelect();}}>여러 줄 고르기</button>}
      <div id="tu-migration-settings"/>
      <button type="button" onClick={()=>{setSettings(false);setSheet('notifications');}}>알림</button>
      {preview && !store.readOnly && <FinishAskSetting owner={store.owner}/>}
      {REWARD_V1 && preview && !store.readOnly && <TodayBaselineSetting owner={store.owner}/>}
      <button type="button" disabled>캘린더 연결 · 준비 중</button>
      <button type="button" onClick={()=>{setSettings(false);setSheet('completed');}}>끝낸 기록</button>
      {/* 자세히·옮기기 v1 (10): one '복구' place (휴지통 · 저장 안 된 글 · 가져오기 취소한 Flow) for preview accounts. */}
      <button type="button" data-v4-settings-recovery={preview?'':undefined} onClick={()=>{setSettings(false);setSheet('trash');}}>{preview?'복구':'복구함'}</button>
      <button type="button" onClick={()=>openExport({kind:'all'})}>글로 내보내기</button>
      <button type="button" onClick={()=>{setSettings(false);setSheet('account');}}>계정</button>
      <div id="tu-migration-return"/>
      {!preview && <button type="button" onClick={()=>setSettings(false)}>닫기</button>}</SheetSection></div>}
  </main></ShowDoneContext.Provider>;
}
