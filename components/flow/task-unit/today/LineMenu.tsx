import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { checkless, rowMark } from '../../../../lib/flow/task-unit/model/event-read';
import { placePopover, type PopoverPlace } from '../../../../lib/flow/task-unit/compute/wide-layout';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';

import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import styles from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';
import m from './TaskMenu.module.css';
import { originalLink } from '../migration/client';
import { SheetHead, SheetSection, useSheetClose } from './SheetShell';
import { UNDER_LABEL, UNDER_SUB } from '../actions/under-words';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { hm } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { followParentOp, followsParent, OWN_TIME_SUB, ownDateOp, ownTimeText, subPlaceOf, subRowWhenLabel, subWhenWords } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { blockDurationMinutes, readTaskDuration } from '../../../../lib/flow/task-unit/compute/time-grid';
import { monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { useFreeSlots } from './free-slots';
import { nextTaskOffered } from '../../../../lib/flow/task-unit/actions/next-task';
import { openNextTask } from './after/next-task-event';
export type MenuAction='move'|'copy'|'child'|'memo'|'progress'|'skip'|'folder'|'delete'|'detach'|'notify';
export function LineMenu({task,choose,close,imported=false}:{
  task:TuTask;choose:(action:MenuAction)=>void;close:()=>void;imported?:boolean;
}){
  const original=originalLink(task.origin);
  const button=(action:MenuAction,label:string)=><button type="button" onClick={()=>choose(action)}>{label}</button>;
  // 부품 규칙 시트: the shell holds it (TaskActions closes it on Esc).
  return <div className={styles.overlay} onClick={close}><SheetSection close={close} escape={false} className={styles.sheet} role="dialog" aria-modal="true"
    aria-label="할 일 메뉴" onClick={e=>e.stopPropagation()}>
    <h2>{task.title}</h2>
    {!task.parent_id && <>{button('move','옮기기')}{button('copy','복사')}{button('child','하위 할 일 추가')}</>}
    {button('memo',task.memo?'메모 고치기':'메모 추가')}{button('progress','진행률')}
    {button('skip',task.status==='skipped'?'다시 하기':'안 하기')}
    {task.parent_id?button('detach','따로 떼어 내기'):!imported && !task.origin && button('folder','폴더로 만들기')}
    {task.do_time && !task.parent_id && button('notify',task.notify_off?'알림 받기':'이 일은 알리지 않기')}
    {original&&<a href={original}>예전 글에서 보기</a>}{button('delete','지우기')}<button type="button" onClick={close}>닫기</button>
  </SheetSection></div>;
}

// 시간표 v5 (item 5): one extra first row a caller outside TaskActions hangs on the next menu of one task (the phone timetable's
// '오늘 빈 시간에 놓기'). Unset, nothing changes; the menu that showed it clears it when it closes.
export type MenuTop={id:string;render:(close:()=>void)=>React.ReactNode};
let menuTop:MenuTop|null=null;const topSubs=new Set<()=>void>();
export function setMenuTop(next:MenuTop|null){menuTop=next;topSubs.forEach(f=>f());}
const subscribeTop=(f:()=>void)=>{topSubs.add(f);return ()=>{topSubs.delete(f);};};
const readTop=()=>menuTop;

export type QuickWhen='today'|'tomorrow'|'next-week'|'pick';
const svg=(d:React.ReactNode)=><svg viewBox="0 0 24 24" aria-hidden="true">{d}</svg>;
// Two-tone icons (V10-6/7): a faint fill (class f) under the outline.
const FOLDER='M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z';
/** The menu's icons, shared by the four kinds (the repeat and 하는 중 menus use them too). */
export const menuIcons={
  done:svg(<><circle className={v4.f} cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7 5.3-5.6"/></>),
  progress:svg(<><circle cx="12" cy="12" r="9"/><path className={v4.half} d="M12 3a9 9 0 0 1 0 18z"/></>),
  memo:svg(<><path className={v4.f} d="M5.5 3.5h9l4 4v13h-13z"/><path d="M5.5 3.5h9l4 4v13h-13z"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/></>),
  below:svg(<><rect className={v4.f} x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="4" width="17" height="6.5" rx="2"/><path d="M12 14v6.5M8.8 17.2h6.4"/></>),
  child:svg(<><rect className={v4.f} x="9" y="13" width="11.5" height="6.5" rx="2"/><path d="M5 4v8.5a3 3 0 0 0 3 3h1"/><rect x="9" y="13" width="11.5" height="6.5" rx="2"/></>),
  bell:svg(<><path className={v4.f} d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></>),
  skip:svg(<><circle className={v4.f} cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M6 18L18 6"/></>),
  copy:svg(<><rect className={v4.f} x="8.5" y="8.5" width="11" height="11" rx="2"/><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></>),
  folder:svg(<><path className={v4.f} d={FOLDER}/><path d={FOLDER}/><path d="M12 11v5M9.5 13.5h5"/></>),
  move:svg(<><path className={v4.f} d={FOLDER}/><path d={FOLDER}/><path d="M9 13.5h6M12.8 11.2l2.3 2.3-2.3 2.3"/></>),
  detach:svg(<><path d="M4 7h9M4 12h6"/><path d="M14 13l5 5M19 13l-5 5"/></>),
  original:svg(<><path className={v4.f} d="M5 4.5h14v15H5z"/><path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/></>),
  cont:svg(<><path d="M5 6v6a4 4 0 0 0 4 4h9"/><path d="M15 12.5l3.5 3.5-3.5 3.5"/></>),
  trash:svg(<><path className={v4.f} d="M6.5 7l1 13h9l1-13z"/><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/></>),
  under:svg(<><path d="M4 6h16"/><path d="M8 11h12"/><path d="M8 16h8"/><path d="M4 11v5"/></>),
  pause:svg(<><circle className={v4.f} cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M10 8.5v7M14 8.5v7"/></>),
  play:svg(<><circle className={v4.f} cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="9"/><path d="M10 8.5l5.5 3.5-5.5 3.5z"/></>),
  rule:svg(<><path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9"/><path d="M19.5 4.5V9H15"/><path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4.5 15"/><path d="M4.5 19.5V15H9"/></>),
  stop:svg(<><circle cx="12" cy="12" r="9"/><rect className={v4.f} x="8.5" y="8.5" width="7" height="7" rx="1"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/></>),
  cal:svg(<><rect className={v4.f} x="4" y="5.5" width="16" height="14.5" rx="2"/><rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/></>),
  promote:svg(<><path d="M12 19V6M7 11l5-5 5 5"/><path d="M5 20h14"/></>),
  // F6 (mockup flow-task-send-v2 ①): 'Flow로 보내기'.
  send:svg(<><path className={v4.f} d="M21 3l-7 18-4-7-7-4z"/><path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/></>),
};

// 묶음 5 (DETAIL-MOVE-v1 1번, parts rules 3절): one menu skeleton for the four kinds (일반 · 반복 회차 · 하는 중 · 하위): head (title,
// badge, ✕; the date · folder line + '자세히 ›') → 4 tiles → 옮기기 (date chips) → 바꾸기 rows → a line, then danger rows. No
// second level. Phone: a bottom sheet; a wide screen with an anchor row: a 240px popover beside the row's ⋯, same order.
export type MenuKind='normal'|'sub'|'repeat'|'ongoing';
export type MenuTileSpec={key:string;label:string;glyph:React.ReactNode;onClick:()=>void;pressed?:boolean;disabled?:boolean};
export type MenuRowSpec={key:string;label:string;glyph:React.ReactNode;onClick?:()=>void;href?:string;em?:string|null;sub?:string|null;
  disabled?:boolean;dim?:boolean;expanded?:boolean;
  /** A row under the danger line that is not red (반복 그만두기). */
  calm?:boolean;attrs?:Record<string,string>};
export type MenuSlot={key:string;node:React.ReactNode};
export type MenuDateSpec={label:string;note?:string;chips:{key:string;label:string;pressed?:boolean;disabled?:boolean;onClick:()=>void}[]};
export type MenuRowItem=MenuRowSpec|MenuSlot;
const isSlot=(r:MenuRowItem):r is MenuSlot=>'node' in r;
const isDateSpec=(d:unknown):d is MenuDateSpec=>!!d && typeof d==='object' && 'chips' in d;
/** Drops the entries a condition turned off (false, null, undefined, ''). */
export function menuList<T>(items:readonly (T|false|null|undefined|'')[]):T[]{return items.filter((x):x is T=>!!x);}

function MenuRow({r}:{r:MenuRowSpec}){
  const body=<><span className={v4.ti}>{r.glyph}</span><span className={m.txt}><span className={m.lb}>{r.label}{r.em&&<em className={m.em}>{r.em}</em>}</span>
    {r.sub&&<span className={m.rs}>{r.sub}</span>}</span></>;
  if(r.href)return <a href={r.href} data-v4-menu-row={r.key} {...r.attrs}>{body}</a>;
  return <button type="button" disabled={r.disabled} data-dim={r.dim||undefined} aria-expanded={r.expanded} className={r.calm?m.calm:undefined}
    data-v4-menu-row={r.key} {...r.attrs} onClick={r.onClick}>{body}</button>;
}

export function TaskMenuSheet({kind,title,badge,meta,detail,detailSub,lead,link,top,tiles,date,dateMore,rows,after,danger,close,label='할 일 메뉴',anchor=null,escape=false,error}:{
  kind:MenuKind;title:React.ReactNode;badge?:React.ReactNode;meta:React.ReactNode;
  /** '자세히 ›' beside the date · folder line; absent: not offered. */
  detail?:()=>void;
  /** 다음 묶음 A①·G⑥ (12/8): the rows right under the tiles ('하위 할 일 추가', on a folder row '아래에 할 일 추가' too). */
  lead?:readonly MenuRowSpec[];
  /** 다음 묶음 A①·G⑥ (12/8): the last group above danger, '잇기' ('끝난 뒤 할 일 잇기', the 다음 할 일 sheet). */
  link?:MenuRowSpec|null;
  /** When set, moves '자세히' out of the head meta into a full-width 52px '자세히 보기' row below the tiles. */
  detailSub?:string;
  /** The 시간표 v5 slot (setMenuTop): one first row right under the head. */
  top?:React.ReactNode;
  tiles:readonly MenuTileSpec[];
  /** The 옮기기 group (date chips), or a note in its place (the past view's), or nothing (a 하위 할 일 follows its task). */
  date?:MenuDateSpec|React.ReactNode;
  /** Right under the 옮기기 group (a 하위 할 일's '시간 정하기'). */
  dateMore?:React.ReactNode;
  rows:readonly MenuRowItem[];
  /** Under the 바꾸기 rows, above the line (the 하는 중 date pick when it is opened). */
  after?:React.ReactNode;
  danger:readonly MenuRowSpec[];close:()=>void;label?:string;
  /** Wide screens (V10-9): the row the menu belongs to; the menu opens beside its ⋯ as a 240px popover. */
  anchor?:Element|null;
  /** false where a parent already closes the sheet on Esc (TaskActions). */
  escape?:boolean;
  error?:React.ReactNode;
}){
  const box=useRef<HTMLElement>(null),[place,setPlace]=useState<PopoverPlace|null>(null);
  const pop=!!anchor,qid=useId();
  // Parts rules v1.3 (2-1): the shared shell.
  useSheetClose(close,box,{escape});
  useLayoutEffect(()=>{
    const row=anchor instanceof HTMLElement && anchor.isConnected?anchor:null,el=box.current;
    if(!row || !el){setPlace(null);return;}
    const fit=()=>{const r=(row.firstElementChild??row).getBoundingClientRect(),col=(row.closest('[data-tu-pane]')??document.documentElement).getBoundingClientRect();
      setPlace(placePopover(r,col,window.innerHeight,el.scrollHeight,{maxWidth:240}));};
    fit();
    window.addEventListener('resize',fit);document.addEventListener('scroll',fit,true);
    return ()=>{window.removeEventListener('resize',fit);document.removeEventListener('scroll',fit,true);};
  },[anchor]);
  return <div className={styles.overlay+(pop?' '+v4.popScrim:'')} onClick={close}><section ref={box} className={styles.sheet+' '+v4.menu+(pop?' '+v4.pop+' '+m.pop:'')} role="dialog" aria-modal="true"
    data-v4-sheet="menu" data-v4-menu-kind={kind}
    style={pop?place?{top:place.top,left:place.left,width:place.width,maxHeight:place.maxHeight}:{opacity:0}:undefined} data-v4-pop={pop?place?.side??'below':undefined}
    aria-label={label} onClick={e=>e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title={title} close={close}>{badge}</SheetHead></div>
    <div className={v4.menuMeta+' '+m.meta} data-v4-menu-meta=""><span>{meta}</span>
      {detail&&!detailSub&&<button type="button" className={m.detail} data-v4-detail="" onClick={detail}>자세히 ›</button>}</div>
    {top}
    <div className={v4.tiles} data-v4-menu-group="tiles">{tiles.map(t=><button type="button" key={t.key} data-v4-menu-tile={t.key} aria-pressed={t.pressed}
      disabled={t.disabled} onClick={t.onClick}><span className={v4.ico}>{t.glyph}</span><span className={v4.tlb}>{t.label}</span></button>)}</div>
    {!!lead?.length&&<div className={v4.ls} data-v4-menu-group="lead">{lead.map(r=><MenuRow key={r.key} r={r}/>)}</div>}
    {detail&&detailSub&&<div className={m.detailWrap} data-v4-menu-group="detail"><button type="button" className={m.detailBig} data-v4-detail="" onClick={detail}>
      <span className={m.detailTitle}>자세히 보기</span><span className={m.detailSub}>{detailSub}</span><span className={m.detailChev} aria-hidden="true">›</span></button></div>}
    {isDateSpec(date)?<div data-v4-menu-group="date"><div className={v4.qlabel} id={qid}>{date.label}{date.note&&<span className={m.qnote}>{date.note}</span>}</div>
      <div className={v4.qd} role="group" aria-labelledby={qid}>{date.chips.map(c=>
        <button type="button" key={c.key} aria-pressed={c.key==='pick'?undefined:!!c.pressed} disabled={c.disabled} aria-label={pop && c.key==='pick'?c.label:undefined}
          title={pop && c.key==='pick'?c.label:undefined} className={c.key==='pick'?m.pick:undefined} onClick={c.onClick}>{pop && c.key==='pick'?menuIcons.cal:c.label}</button>)}</div></div>
      :date as React.ReactNode}
    {dateMore}
    {rows.length>0&&<div className={v4.ls} data-v4-menu-group="change">{rows.map(r=>isSlot(r)?<Fragment key={r.key}>{r.node}</Fragment>:<MenuRow key={r.key} r={r}/>)}</div>}
    {after}
    {link&&<div data-v4-menu-group="link"><div className={v4.qlabel}>잇기</div><div className={v4.ls}><MenuRow r={link}/></div></div>}
    {danger.length>0&&<div className={v4.ls+' '+v4.del} data-v4-menu-group="danger">{danger.map(r=><MenuRow key={r.key} r={r}/>)}</div>}
    {error}
  </section></div>;
}

/** The date chips: 오늘 · 내일 · 다음 주 · 날짜 고르기 (the menu's quick move). */
export function quickChips(pressed:Partial<Record<QuickWhen,boolean>>,pick:(q:QuickWhen)=>void,disabled:Partial<Record<QuickWhen,boolean>>={}):MenuDateSpec['chips']{
  return ([['today','오늘'],['tomorrow','내일'],['next-week','다음 주'],['pick','날짜 고르기']] as [QuickWhen,string][])
    .map(([key,label])=>({key,label,pressed:pressed[key],disabled:disabled[key],onClick:()=>pick(key)}));
}

/** What commits a subtask's own day and time (TaskActions: one command, a notice with 되돌리기). */
export type OwnTimeCommit=(make:()=>TuOp[],notice:{text:string;sub:string})=>void;
/** '위를 따르기' (12/8 use check d5, "시간해제가 안되었음"): the subtask's own day and time go; it follows its task again. */
export function subFollowOps(store:Pick<TuStore,'getTask'>,id:string,today:string):TuOp[]{
  const cur=store.getTask(id);
  return cur && !cur.deleted_at && cur.parent_id && !followsParent(cur)?[followParentOp(cur,today)]:[];
}
/**
 * 오늘 화면 정리 2 — D5 (규칙 3, mockup today2-v3 s3menu): a subtask's ⋯ '시간 정하기' — the day's free whole hours as the
 * timetable shows them ('빈 14:00 · 빈 15:00'), 내일, and 고르기 (every free half hour). Each gives this subtask alone its own
 * day and time through '따로 정하기' (ownDateOp); the task above stays where it is. One with its own day or time also gets
 * '위를 따르기' here (12/8), the same release as 자세히: back under its task, its '↳' label gone.
 */
function SubTimeGroup({store,task,today,commit}:{store:TuStore;task:TuTask;today:string;commit:OwnTimeCommit}){
  const at=subPlaceOf(task,id=>store.getTask(id)),day=at?.do_unit==='day' && at.do_date && at.do_date>=today?at.do_date:today;
  const free=useFreeSlots(store,day,today,blockDurationMinutes(readTaskDuration(task.own_values)),task.id);
  const [open,setOpen]=useState(false),qid=useId(),tomorrow=addDays(today,1),ro=store.readOnly;
  const put=(d:string,time:string|null)=>commit(()=>{const cur=store.getTask(task.id);return cur && !cur.deleted_at?[ownDateOp(cur,{do_unit:'day',do_date:d,do_time:time},today)]:[];},
    {text:ownTimeText(task.title,d,time,today),sub:OWN_TIME_SUB});
  const chip=(min:number)=><button type="button" key={min} data-v4-sub-time={hm(min)} disabled={ro} onClick={()=>put(day,hm(min))}>빈 {hm(min)}</button>;
  return <div data-v4-menu-group="date" data-v4-sub-time-group="">
    <div className={v4.qlabel} id={qid}>시간 정하기<span className={m.qnote}>이 하위만 {day===today?'그날':monthDay(day)} 그 시각으로 따로 정해져요</span></div>
    <div className={v4.qd} role="group" aria-labelledby={qid}>
      {free?.slots.map(chip)}
      <button type="button" data-v4-sub-time="tomorrow" aria-pressed={task.do_unit==='day' && task.do_date===tomorrow && !task.do_time} disabled={ro}
        onClick={()=>put(tomorrow,null)}>내일</button>
      {!!free?.more.length && <button type="button" data-v4-sub-time="pick" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>고르기</button>}
      {!followsParent(task) && <button type="button" data-v4-sub-time="follow" disabled={ro}
        onClick={()=>commit(()=>subFollowOps(store,task.id,today),{text:'위 할 일의 날짜를 따라요',sub:'“'+task.title+'”'})}>위를 따르기</button>}
    </div>
    {open && free && <div className={m.subMore} role="group" aria-label="시간 고르기" data-v4-sub-time-more="">{free.more.map(chip)}</div>}
  </div>;
}

export type LineMenuChoice=MenuAction|'done'|'below'|'detail'|'continue'|'ongoing'|'under'|'folderPick'|'flowSend';
/** today-v4 preview menu for an ordinary task and a 하위 할 일 (묶음 5 skeleton). */
export function LineMenuV4({task,choose,when,close,imported=false,today,nextWeek,dayLabel,continueNote=null,anchor=null,pastNote,recordRow,ongoing=null,folderName=null,parentTitle=null,store,ownTime,flowSend=null,inFolder=false}:{
  task:TuTask;choose:(action:LineMenuChoice)=>void;when:(quick:QuickWhen)=>void;close:()=>void;imported?:boolean;
  today:string;nextWeek:string;dayLabel:string;
  /** 다른 날 이어 하기 (정리 v1): "40%까지" · "120/300쪽까지" for a task with a record; null hides it (compute/task-detail continueNote). */
  continueNote?:string|null;
  /** V12-3: opened from the past view: a note and a link to 밀린 일 instead of the date row. */
  pastNote?:()=>void;
  /** Wide screens (V10-9): the row the menu belongs to; the menu opens beside it, inside its column. */
  anchor?:Element|null;
  /** 기록 종류 v3: "여기까지 하고 끝내기 (3/8잔)" for a goal or 진행률 task not ended (loaded with the record parts). */
  recordRow?:React.ReactNode;
  /** '하는 중' 1단계 (mockup ①): the 하는 중으로 row and its note; null hides it (switch off, a subtask, not open, already 하는 중). */
  ongoing?:string|null;
  /** The folder the task is in (폴더 바꾸기 shows it), and a 하위 할 일's task (하위 할 일 · …). */
  folderName?:string|null;parentTitle?:string|null;
  /** 오늘 화면 정리 2 — D5: with both, a 하위 할 일 gets '시간 정하기' (its own day and time; ownTime commits the ops). */
  store?:TuStore;ownTime?:OwnTimeCommit;
  /** F6 할 일에서 Flow 보내기 (mockup flow-task-send-v2 ①): the number of 하위 할 일 that become steps; null hides the row
   *  (no 하위 할 일, not a preview account, a repeat). It sits right under '폴더로 만들기'. */
  flowSend?:number|null;
  /** G⑥ (12/8): opened from a folder page's row; '아래에 할 일 추가' then sits right under '하위 할 일 추가'. */
  inFolder?:boolean;
}){
  const original=originalLink(task.origin);
  const root=!task.parent_id,done=task.status==='done',skipped=task.status==='skipped',flag=checkless(task);
  const tomorrow=new Date(today+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const tomorrowDay=tomorrow.toISOString().slice(0,10);
  const notify=!!task.do_time && root;
  const slot=useSyncExternalStore(subscribeTop,readTop,readTop),top=slot && slot.id===task.id?slot:null;
  useEffect(()=>top?()=>{if(menuTop===top)setMenuTop(null);}:undefined,[top]);
  const go=(a:LineMenuChoice)=>()=>choose(a);
  // D5 (mockup s3menu): a 하위 할 일 says where it shows — '하위 할 일 · 이사 준비 · 오늘' (its own day and time, else its task's).
  const meta=root?[dayLabel+(task.do_time?' '+task.do_time.slice(0,5):''),folderName].filter(Boolean).join(' · ')
    :['하위 할 일',parentTitle,store?subWhenWords(task,id=>store.getTask(id),today):subRowWhenLabel(task,today,true)].filter(Boolean).join(' · ');
  const badge=!root?<span className={m.badge}>하위</span>:isOpenOngoing(task)?<span className={m.badge+' '+m.flow}>하는 중</span>:null;
  const tiles:MenuTileSpec[]=[
    // P2: an 이정표 has no 끝내기 or 기록 (model/task-base milestoneFlag).
    {key:'done',label:done?'끝내기 취소':'끝내기',glyph:menuIcons.done,pressed:done,onClick:go('done'),disabled:flag},
    {key:'progress',label:'기록하기',glyph:menuIcons.progress,onClick:go('progress'),disabled:flag},
    {key:'skip',label:skipped?'다시 하기':'안 하기',glyph:menuIcons.skip,pressed:skipped,onClick:go('skip')},
    {key:'memo',label:'메모',glyph:menuIcons.memo,onClick:go('memo')}];
  // 12/4 rule A (mockup subtask-rule-a-v2): a 하위 할 일 gets the same 옮기기 chips; through TaskActions (transferTasks) a chip
  // gives it that date as its own and it stays under its task. A following one shows no chip pressed.
  const date:MenuDateSpec|React.ReactNode=pastNote
    ?<p className={v4.pastNote} data-v4-past-note="">날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={pastNote}>밀린 일 열기 ›</button></p>
    :{label:'옮기기',chips:quickChips({today:task.do_unit==='day'&&task.do_date===today,tomorrow:task.do_unit==='day'&&task.do_date===tomorrowDay,
      'next-week':task.do_unit==='week'&&task.do_date===nextWeek},when)};
  // A subtask's '시간 정하기' (D5); not under the timetable's own '빈 시간에 놓기' row, nor for a done or skipped one.
  const dateMore=!root && store && ownTime && !top && !done && !skipped && !pastNote?<SubTimeGroup store={store} task={task} today={today} commit={ownTime}/>:null;
  const under:MenuRowSpec={key:'under',label:UNDER_LABEL,sub:UNDER_SUB,glyph:menuIcons.under,onClick:go('under')};
  const kept=menuList<MenuRowItem>([
    continueNote&&{key:'continue',label:'다른 날 이어 하기',sub:continueNote,glyph:menuIcons.cont,attrs:{'data-v4-continue':''},onClick:go('continue')},
    recordRow?{key:'record',node:recordRow}:null,
  ]);
  // calendar-v1 K2: a past day's write line already adds below, so its … menu leaves this out.
  const below:MenuRowSpec|null=pastNote?null:{key:'below',label:'아래에 할 일 추가',sub:'같은 단계에 새 줄이 생겨요',glyph:menuIcons.below,onClick:go('below')};
  // 다음 묶음 A①·G⑥ (12/8): '하위 할 일 추가' is the first row under the tiles; on a folder row '아래에 할 일 추가' right under it.
  const lead=root?menuList<MenuRowSpec>([{key:'child',label:'하위 할 일 추가',sub:'이 할 일 안에 작은 단계를 넣어요',glyph:menuIcons.child,onClick:go('child')},
    inFolder&&below]):[];
  const rows=root?menuList<MenuRowItem>([
    {key:'folder-pick',label:'폴더 바꾸기',em:folderName??'폴더 없음',glyph:menuIcons.move,onClick:go('folderPick')},
    // A task with no date keeps its own note ('날짜 없이 이어 가고 …').
    ongoing&&{key:'ongoing',label:'하는 중으로 바꾸기',sub:task.do_date?'날짜는 두고 계속 진행해요':ongoing,glyph:menuIcons.progress,attrs:{'data-v4-to-ongoing':''},onClick:go('ongoing')},
    !inFolder&&below,
    under,
    ...kept,
    // Without a time it looks off but still answers: a short notice offers to set a time.
    {key:'notify',label:notify&&task.notify_off?'알림 받기':notify?'이 일은 알리지 않기':'알림',sub:notify?null:'시간을 정한 일만',dim:!notify,glyph:menuIcons.bell,onClick:go('notify')},
    {key:'copy',label:'복사',glyph:menuIcons.copy,onClick:go('copy')},
    !imported && !task.origin && {key:'folder',label:'폴더로 만들기',glyph:menuIcons.folder,onClick:go('folder')},
    !!flowSend && {key:'flow-send',label:'Flow로 보내기',sub:'하위 할 일 '+flowSend+'개를 단계로 묶어 보내요',glyph:menuIcons.send,attrs:{'data-v4-flow-send':''},onClick:go('flowSend')},
    original&&{key:'original',label:'예전 글에서 보기',href:original,glyph:menuIcons.original},
  ]):menuList<MenuRowItem>([
    under,
    {key:'detach',label:'따로 떼어 내기',sub:'위 할 일에서 빼서 같은 날 따로 둬요',glyph:menuIcons.detach,onClick:go('detach')},
    ...kept,
    below,
    original&&{key:'original',label:'예전 글에서 보기',href:original,glyph:menuIcons.original},
  ]);
  // 다음 할 일 v1 (mockup ②): an open top-level task can get its next one before it is finished; the sheet opens at once.
  // 다음 묶음 A① (12/8): named '끝난 뒤 할 일 잇기' and moved to the last group, '잇기', away from '아래에 할 일 추가'.
  const link:MenuRowSpec|null=root && task.status==='open' && store && nextTaskOffered(store,task.id)
    ?{key:'next-task',label:'끝난 뒤 할 일 잇기',sub:'이 일을 끝내면 이어서 할 일을 만들어요',glyph:<span aria-hidden="true">→</span>,attrs:{'data-v4-menu-next':''},
      onClick:()=>{openNextTask(task.id);close();}}:null;
  return <TaskMenuSheet kind={root?'normal':'sub'} title={task.title} badge={badge} meta={meta} detail={go('detail')} lead={lead} link={link} top={top?.render(close)}
    tiles={tiles} date={date} dateMore={dateMore} rows={rows} danger={[{key:'delete',label:'지우기',glyph:menuIcons.trash,onClick:go('delete')}]} close={close} anchor={anchor}/>;
}
