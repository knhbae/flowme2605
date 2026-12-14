import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isBaseDay } from '../../../../lib/flow/task-unit/model/event-read';
import { addDays, localToday, periodEnd } from '../../../../lib/flow/task-unit/compute/dates';
import { folderAnchor } from '../../../../lib/flow/task-unit/compute/folder-screen';
import { blockKey } from '../../../../lib/flow/task-unit/compute/today-window';
import { folderSummary, getBlock, shortDay, shortDayWithWeekday, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuRepeat, TuTask, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { repeatStopDay } from '../../../../lib/flow/task-unit/repeat/stop-day';
import { folderCards, journeyCards } from './folder-cards';
import { DateSheet } from '../line/DateSheet';
import { FolderRepeats } from '../repeat/RepeatList';
import type { RenderBlock } from '../today/DayBlock';
import { useOptionalTaskActions, useTaskActions } from '../actions/TaskActions';
import { FolderForm, FolderSettingsSheet, InlineFolderTitle } from './FolderForm';
import { PlanEntry } from '../authoring/PlanEntry';
import { useFlows, type FlowAccess } from '../flows/FlowContext';
import { useFirstCut } from '../FirstCut';
import { FolderIcon, folderColors } from './FolderIcon';
import styles from '../today/TuToday.module.css';
import { flushSync } from 'react-dom';
import { weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { folderPagePlan } from '../../../../lib/flow/task-unit/compute/tabs-v4';
import { periodRangeLabel } from '../../../../lib/flow/task-unit/compute/today-v4';
import { todayPeriodLabel, type PeriodUnit } from '../../../../lib/flow/task-unit/compute/workspace';
import { usePreview, snack, v4Part } from '../today/preview-context';
import { undoLast } from '../today/undo-last';
import { SheetHead, SheetSection, useSheetClose } from '../today/SheetShell';
import head from './FolderHead.module.css';
import v4 from '../today/TuTodayV4.module.css';
import { I3_WEEK_PICK, V14_FOLDER_ARCHIVE, V14_UI } from '../v14-flag';
import { weekPickRows } from '../actions/week-pick';
import { finishFolderInput } from '../line/folder-line-input';
import { readTaskSection } from '../v14-view';
import { archiveFolderOp, isFolderArchived } from './folder-archive';
import type { FolderV14ViewMode } from './FolderV2Detail';
// Flow 한곳 정리 1단계 (preview accounts only): the Flow hub screen and its 99 examples load only when opened,
// so non-preview accounts load the exact same files and preview folder list stays fast.
const FlowSendSheet = lazy(() => import('../flows/FlowSendSheet'));
const FlowHub = lazy(() => import('../authoring/PlanAuthoring'));
// 정리 v1 & 여정판 1단계 (preview accounts only): loaded lazily inside the shared v4-parts chunk.
const OrganizeMode = v4Part('OrganizeMode', <div aria-busy="true" />);
const FolderViewSheet = v4Part('FolderViewSheet', <div className={styles.overlay} aria-busy="true" />);
const FolderJourneyList = v4Part('FolderJourneyList', <div aria-busy="true" />);
const FolderJourneyDetail = v4Part('FolderJourneyDetail', <div aria-busy="true" />);
const UndatedView = v4Part('UndatedView', <div aria-busy="true" />);
const UnfiledView = v4Part('UnfiledView', <div aria-busy="true" />);
// Flow 흐름 v1 7 (PC): the folder tab's right column shows 밀린 일 grouped by Flow.
const OverdueSide = v4Part('OverdueSide', <div aria-busy="true" />);
// v1.4 Folder v2 (gated behind V14_UI).
const FolderV2Detail = v4Part('FolderV2Detail', <div aria-busy="true" />);
const FolderMenuV14Sheet = v4Part('FolderMenuV14Sheet');

type Props={store:TuStore; folders:readonly TuFolder[];tasks:readonly TuTask[];day:string;blocks:TaskBlocks;
  selected:string|null;open:(id:string|null)=>void;render:RenderBlock;wide:boolean;search:()=>void;exportFolder?:(id:string)=>void;
  rename?:(id:string)=>void;
  /** Codex 합친 후보 r2 FIX 3: the workspace's right column is showing (자세히 on PC), so an opened folder drops its own calendar. */
  sideOpen?:boolean;backToToday?:()=>void;
  /** today-v4: count up when the top bar's "+ 새 폴더" / "⋯ 폴더 메뉴" is pressed (only a change after mount acts). */
  newFolder?:number;folderMenu?:number;
  /** 폴더 화면 1차: count up when the top bar's 전체 폴더 (700–959px) is pressed: the folder drawer opens. */
  folderDrawer?:number;
  /** 정리 v1: count up when the folder list's [보기] is pressed (정리하기 · 정렬 · 끝난 폴더 보기). */
  folderView?:number;
  /** Folder list and detail use today's last change (null: nothing to undo, '': no title). */
  undoTitle?:()=>string|null;
  /** today2 D2: 폴더 탭 '날짜 없는 일' screen state (preview accounts only). */
  noDate?:{focusId:string|null}|null;
  openNoDate?:()=>void;
  /** 오늘 폴더 머리 v2 (12/8): the '폴더 없음' page is open, and how the list's '폴더 없음 N' row opens it (preview only). */
  unfiled?:boolean;openUnfiled?:()=>void};
function folderPath(folder:TuFolder,folders:readonly TuFolder[]) {
  const parent=folder.parent_id && folders.find(other=>other.id===folder.parent_id && !other.deleted_at);
  return (parent?parent.title+' › ':'')+folder.title;
}
function nextLabel(row:TuTask,today:string) {
  if(row.do_date===today)return '오늘: '+row.title;
  if(row.do_date===addDays(today,1))return '내일: '+row.title;
  return '다음: '+(row.do_date?shortDay(row.do_date)+' ':'')+row.title;
}
function folderTiming(folder:TuFolder,run?:FlowImport) {
  const source=folder.source;
  const imported=!!source&&typeof source==='object'&&!Array.isArray(source)&&typeof source.import_id==='string';
  return {imported,...folderAnchor(folder,run)};
}
function daysLabel(days:number,name:string|null=null,todayLabel='오늘') {
  if(days>0)return name?name+'까지 '+days+'일':days+'일 남음';
  if(days===0)return name?'오늘 '+name:todayLabel;
  return (name?name+' ':'')+(-days)+'일 지남';
}
/** 폴더 화면 1차: the head's one progress line ('4개 중 1개 끝냄 · 밀린 일 1 · 기준 날 1월 22일 (39일 남음)'), no count twice. */
export function folderProgressLine({total,done,late,base}:{total:number;done:number;late:number;base:{name:string;day:string;left:number|null}|null}) {
  return [total?total+'개 중 '+done+'개 끝냄':'아직 할 일 없음',late>0?'밀린 일 '+late:'',
    base?base.name+' '+base.day+(base.left!==null?' ('+daysLabel(base.left)+')':''):''].filter(Boolean).join(' · ');
}
function ProgressRing({done,total,color}:{done:number;total:number;color:string|null}) {
  const percent=total?Math.round(done*100/total):0;
  const tint=folderColors[color??'indigo']?.[1]??folderColors.indigo[1];
  return <span className={styles.progressRing} role="progressbar" aria-label="폴더 진행" aria-valuenow={percent}
    aria-valuemin={0} aria-valuemax={100} aria-valuetext={total+'개 중 '+done+'개 끝냄'}
    style={{background:'conic-gradient('+tint+' '+percent+'%, var(--line) 0)'}}><span>{percent}%</span></span>;
}
function sourceLink(folder:TuFolder) {
  const source=folder.source;
  if(!source || typeof source!=='object' || Array.isArray(source))return null;
  const url=source.url??source.source_url;
  if(typeof url!=='string')return null;
  try {const parsed=new URL(url);return ['https:','http:'].includes(parsed.protocol)?parsed.href:null;}catch{return null;}
}
/**
 * 폴더 탭 여정판 v2.3 → 폴더를 연 화면 v1 (묶음 3 r2, 12/2): the ⋯ folder menu. 고르기 · 정리하기 (when given) ->
 * 폴더 수정 -> Flow로 만들기 (or Flow 고치기 · 이 Flow로 새 폴더 만들기 once made; 답 10: it lives only here) ->
 * (가져온 Flow 옵션) · 날짜 골라 쓰기 · 내보내기 -> (빈 폴더) Flow 예시에서 가져오기, then 지우기 in red.
 * No hooks, so it can be checked as is.
 */
export function FolderMenuSheet({title,folderId,readOnly,imported,hasFlow=false,flows,edit,exportFolder,pickDate,remove,close,select,organize,reuse,examples}:{
  title:string;folderId:string;readOnly:boolean;imported:boolean;hasFlow?:boolean;flows:Pick<FlowAccess,'startDraft'|'openRun'>|null;
  edit:()=>void;exportFolder?:(id:string)=>void;pickDate:()=>void;remove:()=>void;close:()=>void;
  /** 고르기 (답 12): choose several of this folder's tasks; 정리하기: order and merge folders. */
  select?:()=>void;organize?:()=>void;
  /** Once this folder has its own Flow: make a new folder from it. */
  reuse?:()=>void;
  /** An empty folder: open the Flow examples (답 10). */
  examples?:()=>void;
}){
  const act=(run:()=>void)=>()=>{close();run();};
  return <div className={styles.overlay} data-v4-scrim="" onClick={close}><SheetSection close={close} className={styles.sheet+' '+v4.menu} role="dialog" aria-modal="true"
    aria-label="폴더 메뉴" data-v4-folder-menu="" data-v4-sheet="menu" onClick={e=>e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title={'폴더 메뉴 · '+title} close={close}/></div>
    <div className={v4.ls}>
      {select && <button type="button" disabled={readOnly} data-v4-folder-select="" onClick={act(select)}>
        <strong>고르기</strong><small>여러 할 일을 골라 날짜·폴더·다른 할 일 아래로 옮겨요</small></button>}
      {organize && <button type="button" disabled={readOnly} data-v4-folder-organize="" onClick={act(organize)}>
        <strong>정리하기</strong><small>순서 바꾸기, 다른 폴더와 합치기</small></button>}
      <button type="button" disabled={readOnly} onClick={act(edit)}>폴더 수정</button>
      {flows && <button type="button" className={v4.flowMi} disabled={readOnly} data-v4-flow-draft="" onClick={act(()=>flows.startDraft(folderId))}>
        <strong>{hasFlow?'Flow 고치기':'Flow로 만들기'}</strong>
        {!hasFlow && <small>지금까지 한 일로 다시 쓸 수 있는 계획을 만들어요. 공개하지 않고 나만 써도 돼요.</small>}
      </button>}
      {flows && hasFlow && reuse && <button type="button" disabled={readOnly} data-v4-flow-reuse="" onClick={act(reuse)}>이 Flow로 새 폴더 만들기</button>}
      {flows && imported && <button type="button" disabled={readOnly} onClick={act(()=>flows.openRun(folderId))}>가져온 Flow 옵션</button>}
      <button type="button" disabled={readOnly} onClick={act(pickDate)}>날짜 골라 쓰기</button>
      {exportFolder && <button type="button" onClick={act(()=>exportFolder(folderId))}>내보내기</button>}
      {examples && <button type="button" disabled={readOnly} data-v4-flow-examples="" onClick={act(examples)}>Flow 예시에서 가져오기</button>}
    </div>
    <div className={v4.ls+' '+v4.del}><button type="button" disabled={readOnly} onClick={act(remove)}>지우기</button></div>
  </SheetSection></div>;
}
/**
 * 폴더 화면 1차 (12/14): the folder page's ⋯ on the default screen. 이름 바꾸기 · 폴더 설정 · Flow로 보내기 · 내보내기, then
 * 폴더 지우기 in red under a line. Every action the old head showed as a button is here or on the head. No hooks.
 */
export function FolderMoreMenu({title,readOnly,rename,settings,sendFlow,exportFolder,remove,close}:{title:string;readOnly:boolean;
  rename:()=>void;settings:()=>void;sendFlow?:()=>void;exportFolder?:()=>void;remove:()=>void;close:()=>void}) {
  const act=(run:()=>void)=>()=>{close();run();};
  return <div className={styles.overlay} onClick={close}><SheetSection close={close} className={styles.sheet} role="dialog" aria-modal="true"
    aria-label="폴더 메뉴" data-folder-more="" onClick={e=>e.stopPropagation()}>
    <h2>{title}</h2>
    <div className={head.menu}>
      <button type="button" disabled={readOnly} data-folder-more-item="rename" onClick={act(rename)}>이름 바꾸기</button>
      <button type="button" disabled={readOnly} data-folder-more-item="settings" onClick={act(settings)}>폴더 설정</button>
      {sendFlow && <button type="button" disabled={readOnly} data-folder-more-item="send-flow" onClick={act(sendFlow)}>Flow로 보내기</button>}
      {exportFolder && <button type="button" data-folder-more-item="export" onClick={act(exportFolder)}>내보내기</button>}
      <hr/>
      <button type="button" className={head.danger} disabled={readOnly} data-folder-more-item="delete" onClick={act(remove)}>폴더 지우기</button>
    </div>
  </SheetSection></div>;
}
/** 폴더 화면 1차: '가져온 Flow ▾' on a folder made from a received Flow (기준 날 바꾸기 · 가져온 Flow 옵션 · 출처). No hooks. */
export function ImportedFlowMenu({authorDeleted,readOnly,anchorLabel,paused,anchor,options,copy,link,close}:{authorDeleted:boolean;readOnly:boolean;
  anchorLabel:string;paused:boolean;anchor?:()=>void;options?:()=>void;copy?:()=>void;link:string|null;close:()=>void}) {
  const act=(run:()=>void)=>()=>{close();run();};
  return <div className={styles.overlay} onClick={close}><SheetSection close={close} className={styles.sheet} role="dialog" aria-modal="true"
    aria-label="가져온 Flow" data-folder-flow-menu="" onClick={e=>e.stopPropagation()}>
    <h2>{authorDeleted?'작성자가 지운 Flow':'가져온 Flow'}</h2>
    <p className={head.info}>받은 Flow로 만든 폴더예요{paused?' · 잠시 멈춤':''}</p>
    <div className={head.menu}>
      {anchor && <button type="button" disabled={readOnly} onClick={act(anchor)}>{anchorLabel} · 바꾸기</button>}
      {options && <button type="button" disabled={readOnly} onClick={act(options)}>가져온 Flow 옵션</button>}
      {copy && <button type="button" onClick={act(copy)}>출처 보기</button>}
      {link && <a href={link} target="_blank" rel="noreferrer" onClick={close}>출처 링크 열기</a>}
    </div>
  </SheetSection></div>;
}
/**
 * 폴더 화면 1차: 전체 폴더 on a narrow tablet (700–959px), where the folder page is one column. A drawer from the left that
 * starts closed; picking a folder opens it and closes the drawer. Inner folders sit under their parent.
 */
export function FolderDrawer({folders,selected,open,close}:{folders:readonly TuFolder[];selected:string|null;open:(id:string)=>void;close:()=>void}) {
  const box=useRef<HTMLElement>(null);
  useSheetClose(close,box);
  const live=folders.filter(row=>!row.deleted_at && !isFolderArchived(row));
  const ids=new Set(live.map(row=>row.id));
  const order=(a:TuFolder,b:TuFolder)=>Number(!!b.pinned)-Number(!!a.pinned) || (a.sort_key<b.sort_key?-1:a.sort_key>b.sort_key?1:0);
  const tops=live.filter(row=>!row.parent_id || !ids.has(row.parent_id)).sort(order);
  const row=(item:TuFolder,sub:boolean)=><button type="button" key={item.id} className={sub?head.sub:undefined} aria-current={selected===item.id?'page':undefined}
    data-folder-drawer-item={item.id} onClick={()=>{close();open(item.id);}}><FolderIcon icon={item.icon} color={item.color} size={18}/><span>{item.title}</span></button>;
  return <><div className={head.drawerScrim} onClick={close}/>
    <aside ref={box} className={head.drawer} role="dialog" aria-modal="true" aria-label="전체 폴더" data-folder-drawer="">
      <div className={head.drawerHead}><h2>전체 폴더</h2><button type="button" aria-label="닫기" onClick={close}>✕</button></div>
      <div className={head.drawerBody}>{tops.length?tops.map(top=><div key={top.id}>{row(top,false)}
        {live.filter(child=>child.parent_id===top.id).sort(order).map(child=>row(child,true))}</div>):<p className={head.drawerEmpty}>아직 폴더가 없어요</p>}</div>
    </aside></>;
}
export function folderExtraWhens(previous: readonly TuWhen[], when: TuWhen): TuWhen[] {
  return [...previous.filter(item => item.do_unit !== when.do_unit || item.do_date !== when.do_date), when];
}
export function folderExtraTime(extras: readonly TuWhen[], when: Pick<TuWhen, 'do_unit' | 'do_date'>): string | null {
  if (when.do_unit !== 'day') return null;
  return extras.find(item => item.do_unit === 'day' && item.do_date === when.do_date)?.do_time ?? null;
}
/**
 * Finishes an active line edit inside the folder date-list the same way LineBoard's "완료" does
 * (clicking the toolbar's done button if mounted, then blurring any still-focused line field).
 */
export function finishFolderLineEdit(
  container: Pick<HTMLElement, 'querySelector' | 'contains'> | null,
  getActive: () => Element | null = () => (typeof document !== 'undefined' ? document.activeElement : null),
) {
  if (!container) return;
  const doneButton = container.querySelector<HTMLButtonElement>('[data-tu-line-board] button[data-board-key="done"]');
  if (doneButton) doneButton.click();
  const focused = getActive();
  if (focused && typeof (focused as HTMLElement).blur === 'function' && container.contains(focused) && focused.closest('[data-tu-line]')) {
    (focused as HTMLElement).blur();
  }
}
/**
 * Folder date-list shell: keeps the "‹ 요약 보기" bar outside and above the [data-tu-pane] scroll container
 * so LineBoard on wide screens (>=700px) anchors below it and never covers the summary button.
 */
export function FolderDateListShell({ title, onBack, children }: {
  title: string; onBack: () => void; children?: ReactNode;
}) {
  return <>
    <div className={v4.journeyModeBar}>
      <button type="button" data-journey-back-summary="" onClick={onBack}>‹ 요약 보기</button>
      <span>{title} · 날짜별 목록</span>
    </div>
    <div className={v4.fpageScroll} data-tu-pane="" data-tu-scroll="folder">{children}</div>
  </>;
}
type DeleteCount={tasks:number;repeats:number;stopping:number};
/** r5c (Codex r5b browser P1 1): what 폴더 지우기 takes: its tasks, its running repeats, and how many of those only stop (a record). */
export function folderDeleteCount(store:Pick<TuStore,'getRepeats'|'getOccurrences'|'getRecordNotes'|'getTimeBlocks'>,folderId:string,tasks:number,day:string):DeleteCount{
  const repeats=store.getRepeats().filter(r=>r.folder_id===folderId && !r.deleted_at && !r.stopped_on),notes=store.getRecordNotes?.()??[];
  // r2 P2-1: a time block is a record too (repeat/stop-day holdsRecord).
  return {tasks,repeats:repeats.length,stopping:repeats.filter(r=>repeatStopDay(r,store.getOccurrences(),notes,day,store.getTimeBlocks?.()??[])).length};
}
/** 폴더 지우기 when the folder holds tasks or repeats. 부품 규칙 시트: the shell holds it (focus, Tab inside, Esc and a swipe cancel). */
export function DeleteChoice({remove,cancel,count}:{remove:(withTasks:boolean)=>void;cancel:()=>void;count:DeleteCount}) {
  const what=[count.tasks?'할 일 '+count.tasks+'개':'',count.repeats?'반복 '+count.repeats+'개':''].filter(Boolean).join(' · ');
  return <div className={styles.overlay}><SheetSection close={cancel} className={styles.sheet} role="dialog" aria-modal="true" aria-label="폴더 지우기"><h2>폴더 안의 할 일은 어떻게 할까요?</h2>
    {what && <p data-v4-folder-delete-count="">{what}</p>}
    <button type="button" onClick={()=>remove(false)}>할 일은 폴더 없이 남기기</button><button type="button" onClick={()=>remove(true)}>할 일도 같이 지우기
      {count.stopping>0 && <small> · 기록이 있는 반복 {count.stopping}개는 멈추기만 해요</small>}</button>
    <button type="button" onClick={cancel}>취소</button></SheetSection></div>;
}
function FolderDetail({folder,store,folders,tasks,day,blocks,render,open,edit,rename,remove,exportFolder,folderMenu,wide,sideOpen,organize,openExamples,undoTitle}:Props & {folder:TuFolder;edit:()=>void;remove:(withTasks:boolean)=>void;
  organize?:()=>void;openExamples?:()=>void}) {
  const [extras,setExtras]=useState<TuWhen[]>([]), [past,setPast]=useState(false), [datePicker,setDatePicker]=useState(false);
  const [deleting,setDeleting]=useState(false);
  // 폴더 화면 1차: ⋯ → 이름 바꾸기 counts up to start the in-place rename; the default screen's ⋯ and 가져온 Flow ▾ sheets.
  const [renameAsk,setRenameAsk]=useState(0),[more,setMore]=useState(false),[flowMenu,setFlowMenu]=useState(false);
  const detail=useRef<HTMLElement>(null), initial=useRef(false);
  // today-v4 & 여정판 1단계: folder menu sheet, journey summary vs full date-grouped list, Flow edit sheet.
  const preview=usePreview();
  const [menu,setMenu]=useState(false),[writing,setWriting]=useState<string|null>(null);
  const [fullList,setFullList]=useState(false),[flowSheet,setFlowSheet]=useState(false),[reuseSheet,setReuseSheet]=useState(false);
  const [v14ViewMode,setV14ViewMode]=useState<FolderV14ViewMode>('date');
  const [v14RemoveSectionSignal,setV14RemoveSectionSignal]=useState(0);
  const [v14SendFlowSignal,setV14SendFlowSignal]=useState(0);
  // 끝이 있는 폴더 v1.2: folder ⋯ '기준 날 정하기' (FolderV2Detail opens its sheet).
  const [baseDaySignal,setBaseDaySignal]=useState(0);
  const taskActions=useOptionalTaskActions();
  const menuAsked=useRef(folderMenu);
  // Keep the title focused until the editor installs its compositionend listener.
  // Cancel the mouse focus change, since preventing touch pointerdown also loses the click in WebKit.
  useEffect(()=>{
    if(!I3_WEEK_PICK || !preview || !V14_UI)return;
    const down=(event:MouseEvent)=>{
      if(event.target instanceof Element && event.target.closest('[data-v4-folder-menu-open], [data-folder-rename]') &&
        document.activeElement?.matches('textarea[data-tu-title]') && detail.current?.contains(document.activeElement))event.preventDefault();
    };
    document.addEventListener('mousedown',down,true);
    return ()=>document.removeEventListener('mousedown',down,true);
  },[preview]);
  function afterInput(show:()=>void) {
    const page=detail.current;
    if(!I3_WEEK_PICK || !preview || !V14_UI || !page){show();return;}
    let current=true;
    void finishFolderInput(page).then(()=>{if(current && detail.current===page)show();},()=>{
      if(current && detail.current===page)snack({text:'입력한 줄을 저장하지 못했어요. 다시 눌러 주세요.'});
    });
    return ()=>{current=false;};
  }
  // 폴더 화면 1차: the title renames in place; a line being typed on the page is finished first (afterInput), as before.
  const beforeRename=(edit:()=>void)=>{afterInput(edit);};
  useEffect(()=>{
    if(folderMenu===menuAsked.current)return;
    menuAsked.current=folderMenu;
    return afterInput(()=>setMenu(true));
  },[folderMenu,folder.id,preview]);
  const endWeekSelect=taskActions?.endWeekSelect;
  useEffect(()=>()=>endWeekSelect?.(folder.id),[folder.id,endWeekSelect]);
  const flows=useFlows();
  const creator=useFirstCut().creator;
  const linkPublishOnly=flows?.publishing === false;
  const sendLink=linkPublishOnly && creator && !!flows?.links;
  const run=flows?.imports.find(i=>i.folderId===folder.id&&!i.undone);
  const ownedFlow=flows?.state?.flows.find(f=>f.folderId===folder.id&&!f.archived&&!!f.draft);
  const {date:end,name:endName,imported}=folderTiming(folder,run);
  const summary=useMemo(()=>folderSummary(end===folder.end_date?folder:{...folder,end_date:end},tasks,day),[folder,end,tasks,day]);
  const anchorLabel=(endName??'기준 날')+' '+(end?shortDayWithWeekday(end)+'요일':'없음')+
    (summary.remainingDays!==null&&!summary.finished&&!summary.ended?' · '+daysLabel(summary.remainingDays):'');
  const groups=useMemo(()=>{
    const dates=new Map<string,TuWhen>();
    const include=(when:TuWhen)=>dates.set(blockKey(when.do_unit,when.do_date),when);
    include({do_unit:'day',do_date:day,do_time:null});include({do_unit:'none',do_date:null,do_time:null});
    for(const row of summary.rows)include(row);
    for(const extra of extras)include(extra);
    const anchor=(when:TuWhen)=>when.do_date && when.do_date<=day && (periodEnd(when.do_unit,when.do_date)??'')>=day?day:(when.do_date??'9999-12-31');
    return [...dates.values()].sort((a,b)=>anchor(a).localeCompare(anchor(b)) || Number(a.do_unit==='day')-Number(b.do_unit==='day') || (a.do_date??'').localeCompare(b.do_date??''));
  },[summary,extras,day]);
  const pastGroups=new Set(groups.filter(when=>{
    const rows=getBlock(blocks,when.do_unit,when.do_date,folder.id).unfiled.filter(line=>line.depth===0);
    return rows.length && !!when.do_date && (periodEnd(when.do_unit,when.do_date)??day)<day && rows.every(line=>line.task.status!=='open');
  }).map(when=>blockKey(when.do_unit,when.do_date)));
  const countPast=summary.rows.filter(row=>pastGroups.has(blockKey(row.do_unit,row.do_date))).length;
  useLayoutEffect(()=>{
    if(initial.current || !detail.current)return;
    initial.current=true;
    const first=detail.current.querySelector<HTMLElement>('[data-tu-day="'+day+'"]');
    if(first && groups.some(when=>when.do_date && when.do_date<day && !pastGroups.has(blockKey(when.do_unit,when.do_date)))) {
      detail.current.scrollTop+=first.getBoundingClientRect().top-detail.current.getBoundingClientRect().top-48;
    }
  },[day,groups,pastGroups]);
  function choose(when:TuWhen) {
    setExtras(previous=>folderExtraWhens(previous,when));if(!preview)setPast(true);else setFullList(true);setDatePicker(false);
    requestAnimationFrame(()=>{
      const field=detail.current?.querySelector<HTMLTextAreaElement>('[data-tu-unit="'+when.do_unit+'"][data-tu-date="'+(when.do_date??'')+'"] textarea[data-tu-blank="true"]');
      field?.focus();
    });
  }
  // r5c: the choice opens when the folder holds tasks or running repeats (a repeat alone used to be left in a deleted folder).
  const deleteCount=()=>folderDeleteCount(store,folder.id,summary.rows.length,day);
  const askDelete=()=>{const c=deleteCount();if(c.tasks||c.repeats)setDeleting(true);else void remove(false);};
  const authorDeleted=!!folder.source&&typeof folder.source==='object'&&!Array.isArray(folder.source)&&folder.source.kind==='author-deleted';
  const link=authorDeleted?null:sourceLink(folder);
  if(preview){
    if (V14_UI) {
      const folderTasksOnly = tasks.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folder.id);
      const hasV14Bundles = folderTasksOnly.some(t => !!readTaskSection(t.own_values))
        || Array.isArray((folder.ext as { sections?: unknown } | null)?.sections) && ((folder.ext as { sections?: unknown[] }).sections?.length ?? 0) > 0;
      // 폴더 보관 and 다시 열기 are one switch (closed_on a day or null). A 보관한 폴더 stays in the list under 끝난 폴더
      // (compute/folder-journey reads closed_on as ended) and opens with [다시 열기] (Codex int-v14 r6 FIX 2).
      const archived = isFolderArchived(folder);
      const archiveFolder = () => {
        if (store.readOnly) return;
        const op = archiveFolderOp(folder, archived ? null : day);
        void store.commitOps([op]).then(() => {
          if (!archived) open(null);
          snack({
            text: archived ? `'${folder.title}' 폴더를 다시 열었어요` : `'${folder.title}' 폴더를 보관했어요`,
            sub: archived ? undefined : '끝난 폴더에서 다시 열 수 있어요',
            undo: { firstOpId: op.opId },
          });
        }, () => {
          snack({ text: archived ? '폴더를 다시 열지 못했어요' : '폴더를 보관하지 못했어요' });
        });
      };
      return <section className={styles.folderDetail+' '+v4.fpage} ref={detail} data-tu-pane="" aria-label={folder.title} data-v4-folder-page="" data-v14-folder-page="">
        <FolderV2Detail
          folder={folder}
          store={store}
          tasks={tasks}
          today={day}
          flows={flows}
          run={run}
          wide={wide}
          calendar={!sideOpen}
          viewMode={v14ViewMode}
          onChangeViewMode={setV14ViewMode}
          removeSectionSignal={v14RemoveSectionSignal}
          sendFlowSignal={v14SendFlowSignal}
          addBaseDaySignal={baseDaySignal}
          onLegacyExportFlow={flows ? () => flows.startDraft(folder.id) : undefined}
          onReopen={V14_FOLDER_ARCHIVE && archived ? archiveFolder : undefined}
          onOpenFolder={open}
          onRename={rename && !store.readOnly ? () => setRenameAsk(n => n + 1) : undefined}
          renameSignal={renameAsk}
          beforeRename={beforeRename}
        />
        {menu && <FolderMenuV14Sheet
          title={folder.title}
          readOnly={store.readOnly}
          hasBundles={hasV14Bundles}
          viewMode={v14ViewMode}
          undoLabel={undoTitle?.() ?? null}
          onUndo={() => void undoLast(store)}
          onSelect={taskActions?.beginSelect}
          weekPickCount={I3_WEEK_PICK ? weekPickRows(store.getTasks(),folder.id).length : undefined}
          onWeekSelect={I3_WEEK_PICK && taskActions && !archived ? () => {
            setV14ViewMode('date');
            taskActions.beginWeekSelect({folderId:folder.id, rows:()=>weekPickRows(store.getTasks(),folder.id)});
          } : undefined}
          onOrganize={organize}
          onExportFolder={exportFolder ? () => exportFolder(folder.id) : undefined}
          onRename={() => setRenameAsk(n => n + 1)}
          onEdit={edit}
          onToggleViewMode={() => setV14ViewMode(m => m === 'date' ? 'section' : 'date')}
          onExportFlow={flows ? () => setV14SendFlowSignal(n => n + 1) : undefined}
          onAddBaseDay={() => setBaseDaySignal(n => n + 1)}
          baseDayCount={tasks.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folder.id && isBaseDay(t)).length}
          onRemoveSection={hasV14Bundles ? () => setV14RemoveSectionSignal(n => n + 1) : undefined}
          onArchive={V14_FOLDER_ARCHIVE ? archiveFolder : undefined}
          archived={archived}
          onDelete={askDelete}
          close={() => setMenu(false)}
        />}
        {deleting && <DeleteChoice count={deleteCount()} remove={withTasks=>void remove(withTasks)} cancel={()=>setDeleting(false)}/>}
      </section>;
    }
    // 여정판 1단계: journey view by default; [남은 일 n개 ›] or 날짜 골라 쓰기 opens the date-grouped full list.
    const roots=(when:TuWhen)=>getBlock(blocks,when.do_unit,when.do_date,folder.id).unfiled.filter(line=>line.depth===0).map(line=>line.task);
    const plan=folderPagePlan(groups,roots,day);
    const empty=summary.rows.length===0;
    const extraKeys=new Set(extras.map(when=>blockKey(when.do_unit,when.do_date)));
    const write=(key:string)=>{
      flushSync(()=>setWriting(key));
      const all=detail.current?.querySelector('[data-v4-fblock="'+key+'"]')?.querySelectorAll<HTMLTextAreaElement>('[data-tu-place][data-tu-parent-id=""] textarea[data-tu-blank="true"]');
      all?.[all.length-1]?.focus();
    };
    const closeIfIdle=(key:string,el:HTMLElement)=>setTimeout(()=>{
      if(el.contains(document.activeElement))return;
      if([...el.querySelectorAll<HTMLTextAreaElement>('textarea[data-tu-blank="true"]')].some(t=>t.value))return;
      setWriting(w=>w===key?null:w);},0);
    const head=(when:TuWhen)=>{
      const n=roots(when).filter(t=>t.status==='open').length,meta=<span className={v4.meta}>{n?n+'개':''}</span>;
      if(!when.do_date || when.do_unit==='none')return <><span className={v4.lb}>날짜 없음</span>{meta}</>;
      if(when.do_unit!=='day')return <><span className={v4.lb}>{todayPeriodLabel(when.do_unit as PeriodUnit,when.do_date,day)}</span>
        <span className={v4.rg}>· {periodRangeLabel(when.do_unit as PeriodUnit,when.do_date)}</span>{meta}</>;
      const tag=when.do_date===day?'오늘':when.do_date===addDays(day,1)?'내일':null;
      return <><span className={v4.dn}>{Number(when.do_date.slice(8))}</span><span className={v4.wd}>{'월화수목금토일'[weekday(when.do_date)-1]}</span>
        {tag && <span className={v4.tag+(tag==='내일'?' '+v4.soft:'')}>{tag}</span>}{meta}</>;
    };
    const block=(when:TuWhen)=>{
      const key=blockKey(when.do_unit,when.do_date),isToday=when.do_unit==='day' && when.do_date===day;
      return <div key={key} data-v4-fblock={key} onBlurCapture={e=>{if(writing===key)closeIfIdle(key,e.currentTarget);}}>
        {render(getBlock(blocks,when.do_unit,when.do_date,folder.id),{folderId:folder.id,doTime:folderExtraTime(extras,when),
          showBlank:isToday || when.do_unit==='none' || writing===key || extraKeys.has(key),
          v4:{head:head(when),headClass:v4.dh+(isToday?' '+v4.today:''),onHead:()=>write(key),foldDone:when.do_unit==='day',foldClass:v4.donef,sectionClass:v4.section}})}</div>;
    };
    const backToSummary=()=>{finishFolderLineEdit(detail.current);setWriting(null);setFullList(false);};
    return <section className={styles.folderDetail+' '+v4.fpage+(fullList?' '+v4.fpageFull:'')} ref={detail} data-tu-pane="" aria-label={folder.title} data-v4-folder-page="">
      {!fullList ? (
        <FolderJourneyDetail
          folder={folder}
          store={store}
          tasks={tasks}
          today={day}
          flows={flows}
          run={run}
          owned={ownedFlow}
          sourceLink={link}
          authorDeleted={authorDeleted}
          openFolder={id => open(id)}
          openFullList={() => setFullList(true)}
          flowSheetOpen={flowSheet}
          setFlowSheetOpen={setFlowSheet}
          reuseSheetOpen={reuseSheet}
          setReuseSheetOpen={setReuseSheet}
          wide={wide}
          calendar={!sideOpen}
        />
      ) : (
        <FolderDateListShell title={folder.title} onBack={backToSummary}>
          {flows&&imported && <div className={v4.fph}><div className={v4.fps}><button type="button" disabled={store.readOnly} aria-label={anchorLabel+'. 기준일 바꾸기'}
            onClick={()=>flows.openRun(folder.id,'anchor')}>{anchorLabel}</button>{run?.pausedAt||folder.ext.flow_paused_at?' · 잠시 멈춤':''}</div></div>}
          <FolderRepeats store={store} folderId={folder.id} today={day}/>
          {!empty && plan.pastCount>0 && <button type="button" className={v4.pastf} aria-expanded={past} data-v4-row="folder-past" onClick={()=>setPast(!past)}>
            <span><b>지난 일 {plan.pastCount}개</b> · 끝냄 {plan.pastDone}, 밀림 {plan.pastLate}</span><span aria-hidden="true">{past?'▴':'›'}</span></button>}
          {!empty && past && plan.past.map(key=>{const when=groups.find(item=>blockKey(item.do_unit,item.do_date)===key);return when?block(when):null;})}
          {empty?block({do_unit:'day',do_date:day,do_time:null}):plan.rows.map(row=>row.kind==='month'?
            <div key={row.key} className={v4.month} role="separator" aria-label={Number(row.month.slice(5,7))+'월'}><b>{Number(row.month.slice(5,7))}월</b><i/></div>:block(row.when))}
        </FolderDateListShell>
      )}
      {menu && <FolderMenuSheet title={folder.title} folderId={folder.id} readOnly={store.readOnly} imported={imported} hasFlow={!!ownedFlow?.draft}
        flows={flows && {...flows,startDraft:()=>{setFullList(false);setFlowSheet(true);}}}
        select={taskActions && !fullList?()=>taskActions.beginSelect():undefined} organize={organize}
        reuse={ownedFlow?.draft?()=>{setFullList(false);setReuseSheet(true);}:undefined}
        examples={empty && openExamples?openExamples:undefined}
        edit={edit} exportFolder={exportFolder} pickDate={()=>setDatePicker(true)} close={()=>setMenu(false)}
        remove={askDelete}/>}
      {datePicker && <DateSheet value={day} when={{do_date:day,do_unit:'day',do_time:null}} chooseWhen={choose}/>}
      {deleting && <DeleteChoice count={deleteCount()} remove={withTasks=>void remove(withTasks)} cancel={()=>setDeleting(false)}/>}
    </section>;
  }
  return <section className={styles.folderDetail} ref={detail} data-tu-pane="" aria-label={folder.title}>
    {/* 폴더 화면 1차: the folder tab's own back ('‹ 폴더' to the list), never '‹ 오늘'. */}
    <div className={styles.folderSticky}><button type="button" data-folder-back="" onClick={()=>open(null)}>{wide?'‹ 폴더':'‹ 내 폴더'}</button>
      <span><FolderIcon icon={folder.icon}/> {folder.title}</span></div>
    {/* 폴더 화면 1차 (12/14): title (rename in place) · one progress line · [+ 날짜] [가져온 Flow ▾] · ⋯ for the rest. */}
    <header className={head.head} data-tu-folder-target={folder.id} data-folder-head="">
      <div className={head.trow}>
        <FolderIcon icon={folder.icon??(folder.source?'flow':'folder')} color={folder.color} size={28}/>
        <h2><InlineFolderTitle store={store} folder={folder} label={folderPath(folder,folders)} start={renameAsk}/></h2>
        <button type="button" className={head.more} aria-label="폴더 메뉴" aria-haspopup="dialog" aria-expanded={more} data-folder-more-open=""
          onClick={()=>setMore(true)}>⋯</button>
      </div>
      <div className={head.prog} data-folder-progress="">
        {summary.total>0 && <span className={head.pbar} role="progressbar" aria-label="폴더 진행" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(summary.done*100/summary.total)}><i style={{width:Math.round(summary.done*100/summary.total)+'%'}}/></span>}
        <span>{folderProgressLine({total:summary.total,done:summary.done,late:summary.late,
          base:end?{name:endName??'기준 날',day:shortDay(end),left:summary.remainingDays!==null&&!summary.finished&&!summary.ended?summary.remainingDays:null}:null})}</span>
      </div>
      {typeof folder.ext.memo==='string' && folder.ext.memo && <p className={head.memo}>{folder.ext.memo}</p>}
      <div className={head.acts}>
        <button type="button" disabled={store.readOnly} aria-expanded={datePicker} onClick={()=>setDatePicker(!datePicker)}>+ 날짜</button>
        {!!folder.source && <button type="button" className={head.chip} aria-haspopup="dialog" aria-expanded={flowMenu} data-folder-flow-chip=""
          onClick={()=>setFlowMenu(true)}>{authorDeleted?'작성자가 지운 Flow':'가져온 Flow'} ▾</button>}
      </div>
    </header>
    {more && <FolderMoreMenu title={folder.title} readOnly={store.readOnly} close={()=>setMore(false)}
      rename={()=>afterInput(()=>setRenameAsk(n=>n+1))} settings={edit}
      sendFlow={flows?()=>sendLink?setFlowSheet(true):flows.startDraft(folder.id):undefined}
      exportFolder={exportFolder?()=>exportFolder(folder.id):undefined} remove={askDelete}/>}
    {flowMenu && <ImportedFlowMenu authorDeleted={authorDeleted} readOnly={store.readOnly} anchorLabel={anchorLabel}
      paused={!!(run?.pausedAt||folder.ext.flow_paused_at)} close={()=>setFlowMenu(false)} link={link}
      anchor={flows&&imported?()=>flows.openRun(folder.id,'anchor'):undefined}
      options={flows&&imported?()=>flows.openRun(folder.id):undefined}
      copy={flows&&run?()=>flows.openRun(folder.id,'copy'):undefined}/>}
    {sendLink && flowSheet && !store.readOnly && <Suspense fallback={null}>
      <div className={v4.root}><FlowSendSheet folder={folder} store={store} today={day} tasks={tasks} repeats={store.getRepeats()}
        imports={flows.imports} series={store.getAnchorSeries?.()} close={()=>setFlowSheet(false)}
        onOpenFolder={id=>{setFlowSheet(false);open(id);}}/></div>
    </Suspense>}
    {datePicker && <DateSheet value={day} when={{do_date:day,do_unit:'day',do_time:null}} chooseWhen={choose}/>}
    {deleting && <DeleteChoice count={deleteCount()} remove={withTasks=>void remove(withTasks)} cancel={()=>setDeleting(false)}/>}
    <FolderRepeats store={store} folderId={folder.id} today={day}/>
    {countPast>0 && <button type="button" aria-expanded={past} onClick={()=>setPast(!past)}>지난 일 {countPast}개</button>}
    {groups.map(when=>{
      const key=blockKey(when.do_unit,when.do_date);
      return !past && pastGroups.has(key)?null:<div key={key}>{render(getBlock(blocks,when.do_unit,when.do_date,folder.id),{folderId:folder.id,doTime:folderExtraTime(extras,when)})}</div>;
    })}
  </section>;
}
export function FolderRail({folders,tasks,repeats,day,selected,open,rename}:Pick<Props,'folders'|'tasks'|'day'|'selected'|'open'|'rename'> & {repeats:readonly TuRepeat[]}) {
  const preview=usePreview(),imports=useFlows()?.imports;
  const [menuId,setMenuId]=useState<string|null>(null);
  const rows=useMemo(()=>{
    if(!preview)return folderCards(folders,tasks,day,imports).active.map(card=>card.item);
    // Repeat rules affect completion. Activity records only supply card text and the non-manual order.
    const {mine,following}=journeyCards({folders,tasks,repeats,today:day},imports);
    return [...mine,...following].map(card=>card.folder);
  },[preview,folders,tasks,repeats,day,imports]);
  // A finished folder can leave the hub's default list while its detail is still open.
  const extra=selected && !rows.some(row=>row.id===selected)?folders.find(row=>row.id===selected && !row.deleted_at):undefined;
  const visible=extra?[...rows,extra]:rows;
  const current=useRef<HTMLButtonElement>(null);
  useEffect(()=>{current.current?.scrollIntoView({block:'nearest'});},[selected,extra?.id]);
  if(!visible.length)return null;
  const menu=menuId && visible.find(row=>row.id===menuId);
  const close=()=>setMenuId(null);
  return <>
    <div className={styles.railFolders}>{visible.map(row=><div className={styles.railFolderRow} key={row.id}>
      <button type="button" ref={selected===row.id?current:undefined}
        data-tu-folder-target={row.id} title={row.title} aria-current={selected===row.id?'page':undefined}
        onClick={e=>{if(e.detail<2)open(row.id);}}
        onDoubleClick={()=>rename?.(row.id)}
        onContextMenu={e=>{if(rename){e.preventDefault();setMenuId(row.id);}}}>
        <FolderIcon icon={row.icon} color={row.color} size={18}/><span>{row.title}</span></button>
      {rename && <button type="button" className={styles.railFolderMenu} aria-label={row.title+' 폴더 메뉴'}
        aria-haspopup="dialog" onClick={()=>setMenuId(row.id)}>⋯</button>}
    </div>)}</div>
    {rename && menu && <div className={styles.overlay} data-v4-scrim="" onClick={close}>
      <SheetSection close={close} className={styles.sheet} role="dialog" aria-modal="true" aria-label="폴더 메뉴"
        data-v4-sheet="menu" onClick={e=>e.stopPropagation()}>
        <SheetHead title={menu.title} close={close}/>
        <button type="button" data-sheet-start="" onClick={()=>{close();rename(menu.id);}}>이름 바꾸기</button>
      </SheetSection>
    </div>}
  </>;
}

export function FoldersView(props:Props) {
  const {store,folders,tasks,selected,open,day,wide,newFolder,folderView}=props;
  const preview=usePreview();
  const {removeFolder,openDetail}=useTaskActions(),flows=useFlows();
  const setFoldersVisible=flows?.setFoldersVisible;
  useEffect(()=>{
    setFoldersVisible?.(true);
    return ()=>setFoldersVisible?.(false);
  },[setFoldersVisible]);
  const imports=flows?.imports;
  const creator = useFirstCut().creator;
  const owned=flows?.state?.flows;
  const publishedFolders=useMemo(()=>new Set(owned?.filter(flow=>flow.published&&!flow.archived&&!flow.link).map(flow=>flow.folderId)),[owned]);
  const libraryLabel=owned?.some(flow=>(!creator||!flow.link)&&(flow.draft||flow.published))?'내가 낸 Flow':
    imports?.some(item=>item.undone)?'가져오기 취소한 Flow':null;
  const currentFolder=useRef(selected);currentFolder.current=selected;
  const [form,setForm]=useState<'new'|'edit'|null>(null),[completed,setCompleted]=useState(false),[grid,setGrid]=useState(true),[sort,setSort]=useState('순서');
  const folder=folders.find(row=>row.id===selected && !row.deleted_at);
  const {active,ended}=useMemo(()=>folderCards(folders,tasks,day,imports,sort),[folders,tasks,day,imports,sort]);
  useEffect(()=>{if(selected && !folder)open(null);},[selected,folder,open]);
  // Only a press after this view mounted opens the form (the count survives tab switches).
  const newAsked=useRef(newFolder);
  useEffect(()=>{if(newFolder!==newAsked.current){newAsked.current=newFolder;setForm('new');}},[newFolder]);
  const [viewSheet,setViewSheet]=useState(false),[organizing,setOrganizing]=useState(false);
  const [flowHubOpen,setFlowHubOpen]=useState<false|'examples'|'mine'|'auto'>(false),[draftTick,setDraftTick]=useState(0);
  const viewAsked=useRef(folderView);
  useEffect(()=>{if(folderView!==viewAsked.current){viewAsked.current=folderView;setViewSheet(true);}},[folderView]);
  // 폴더 화면 1차: the top bar's 전체 폴더 (700–959px) opens the drawer; closed whenever the folder tab is opened again.
  const [drawerOpen,setDrawerOpen]=useState(false),drawerAsked=useRef(props.folderDrawer);
  useEffect(()=>{if(props.folderDrawer!==drawerAsked.current){drawerAsked.current=props.folderDrawer;setDrawerOpen(true);}},[props.folderDrawer]);
  function card({item,endName,summary}:typeof active[number]) {
    const updated=localToday(new Date(item.updated_at));
    return <button type="button" key={item.id} className={styles.folderCard} aria-current={folder?.id===item.id?'true':undefined}
      data-tu-folder-target={item.id} onClick={()=>open(item.id)}>
      <FolderIcon icon={item.icon??(item.source?'flow':'folder')} color={item.color}/>
      <span><strong>{item.pinned?'⌖ ':''}{folderPath(item,folders)}</strong>
      {!!item.source && <small>가져온 Flow</small>}{publishedFolders.has(item.id)&&<small>공개 중</small>}{summary.late>0 && <small>밀린 일 {summary.late}개</small>}
      <small>{summary.finished || summary.ended?'끝남'+(summary.ended?' · '+shortDay(summary.ended):''):item.end_date || item.source?
        (summary.remainingDays!==null?daysLabel(summary.remainingDays,endName,'오늘 끝남')+' · ':'')+summary.total+'개 중 '+summary.done+'개 끝냄':
        '이번 주 남은 일 '+summary.week+'개 · '+(updated===day?'오늘 고침':shortDay(updated)+' 고침')}</small>
      {summary.open[0] && <small>{nextLabel(summary.open[0],day)}</small>}</span>
      {(item.end_date||item.source) && <ProgressRing done={summary.done} total={summary.total} color={item.color}/>}
    </button>;
  }
  return <div className={styles.foldersLayout} data-detail={!!folder || (preview && (!!props.noDate || !!props.unfiled))}>
    <section className={styles.folderList} aria-label="폴더 목록" data-tu-pane="">
      {creator && !(preview && organizing) && <PlanEntry store={store} today={day} flows={flows} folders={folders} tasks={tasks}
        onOpenTask={openDetail} onOpenFolder={id=>open(id)} onDraftsChange={()=>setDraftTick(n=>n+1)}/>}
      {preview && organizing?<OrganizeMode store={store} folders={folders} tasks={tasks} published={publishedFolders} close={()=>setOrganizing(false)}/>:
      preview?<FolderJourneyList store={store} folders={folders} tasks={tasks} today={day} imports={imports} ownedFlows={owned} selected={selected} sort={sort}
        completed={completed} setCompleted={setCompleted} open={open} draftTick={draftTick}
        onOpenFlowHub={tab=>setFlowHubOpen(creator?'auto':tab??'examples')} onOpenUndated={props.openNoDate} undatedSelected={!!props.noDate && !folder}
        onOpenUnfiled={props.openUnfiled} unfiledSelected={!!props.unfiled && !folder}
        side={wide?<OverdueSide store={store} today={day}/>:undefined}/>:<>
      {!wide&&<button type="button" aria-label="찾기" onClick={props.search}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg></button>}
      {flows&&!store.readOnly&&libraryLabel&&<button onClick={flows.openLibrary}>{libraryLabel}</button>}
      <div className={styles.tools}><h2>내 폴더</h2><button type="button" disabled={store.readOnly} onClick={()=>setForm('new')}>＋ 새 폴더</button>
      <select aria-label="폴더 정렬" value={sort} onChange={e=>setSort(e.target.value)}>{['순서','이름','최근 고침'].map(label=><option key={label}>{label}</option>)}</select>
      {wide && <button type="button" onClick={()=>setGrid(!grid)}>{grid?'목록 보기':'카드 보기'}</button>}</div>
      <div className={wide && grid?styles.cardGrid:styles.cardList}>{active.map(card)}</div>
      {ended.length>0 && <><button type="button" onClick={()=>setCompleted(!completed)} aria-expanded={completed}>끝난 폴더</button>
        {completed && ended.map(card)}</>}
      </>}
    </section>
    {preview && viewSheet && <FolderViewSheet readOnly={store.readOnly} sort={sort} completed={completed}
      undoLabel={props.undoTitle?.() ?? null} onUndo={()=>{setViewSheet(false);void undoLast(store);}}
      hasCompleted={ended.length>0}
      onOrganize={()=>{setViewSheet(false);open(null);setOrganizing(true);}}
      onSort={label=>{setSort(label);setViewSheet(false);}}
      onToggleCompleted={()=>{setCompleted(!completed);setViewSheet(false);}}
      close={()=>setViewSheet(false)}/>}
    {!folder && preview && props.noDate && <UndatedView store={store} folders={folders} tasks={tasks} today={day} focusTaskId={props.noDate.focusId}/>}
    {!folder && preview && !props.noDate && props.unfiled && <UnfiledView store={store} blocks={props.blocks} today={day} render={props.render}/>}
    {folder && <FolderDetail key={folder.id} {...props} folder={folder} edit={()=>setForm('edit')}
      organize={preview?()=>{open(null);setOrganizing(true);}:undefined} openExamples={preview?()=>setFlowHubOpen('examples'):undefined} remove={async withTasks=>{
      if(await removeFolder(folder.id,withTasks) && currentFolder.current===folder.id)open(null);
    }}/>}
    {/* 폴더 화면 1차: '폴더 설정' (색 · 아이콘 · 기준 날 · 고정) replaces 폴더 고치기; the name is renamed in place.
      Its key must differ from FolderDetail's (a sibling with the same key duplicated the detail after saving, 12/14 review). */}
    {form==='edit' && folder && <FolderSettingsSheet key={'settings-'+folder.id} store={store} folder={folder} close={()=>setForm(null)}/>}
    {form==='new' && <FolderForm store={store} open={open} close={()=>setForm(null)}/>}
    {drawerOpen && <FolderDrawer folders={folders} selected={selected} open={open} close={()=>setDrawerOpen(false)}/>}
    {preview && flowHubOpen && <Suspense fallback={null}>
      <FlowHub store={store} today={day} flows={flows} folders={folders} tasks={tasks} initialTab={flowHubOpen} onOpenTask={openDetail}
        onOpenFolder={id=>open(id)}
        onDraftsChange={()=>setDraftTick(n=>n+1)}
        onClose={()=>{setFlowHubOpen(false);setDraftTick(n=>n+1);}}/>
    </Suspense>}
  </div>;
}
