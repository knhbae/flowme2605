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
import { hm } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { followParentOp, followsParent, OWN_TIME_SUB, ownDateOp, ownTimeText, subPlaceOf, subRowWhenLabel, subWhenWords } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { blockDurationMinutes, readTaskDuration } from '../../../../lib/flow/task-unit/compute/time-grid';
import { monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { TwoWeekCalendar } from '../line/TwoWeekCalendar';
import { useFreeSlots } from './free-slots';
export type MenuAction='move'|'copy'|'child'|'memo'|'progress'|'skip'|'folder'|'delete'|'detach'|'notify';
export function LineMenu({task,choose,close,imported=false,review}:{
  task:TuTask;choose:(action:MenuAction)=>void;close:()=>void;imported?:boolean;review?:()=>void;
}){
  const original=originalLink(task.origin);
  const button=(action:MenuAction,label:string)=><button type="button" onClick={()=>choose(action)}>{label}</button>;
  // 부품 규칙 시트: the shell holds it (TaskActions closes it on Esc).
  return <div className={styles.overlay} onClick={close}><SheetSection close={close} escape={false} className={styles.sheet} role="dialog" aria-modal="true"
    aria-label="할 일 메뉴" onClick={e=>e.stopPropagation()}>
    <h2>{task.title}</h2>
    {review&&<button type="button" onClick={review}>후기 쓰기</button>}
    {button('move','옮기기')}{button('copy','복사')}
    {task.parent_id?<button type="button" disabled>하위 할 일 추가 <small>하위 할 일 안에는 단계를 더 넣을 수 없어요</small></button>:button('child','하위 할 일 추가')}
    {button('memo',task.memo?'메모 고치기':'메모 추가')}{button('progress','진행률')}
    {button('skip',task.status==='skipped'?'다시 하기':'안 함')}
    {task.parent_id?<><button type="button" disabled>폴더로 만들기 <small>먼저 위 할 일에서 떼어 내세요</small></button>
      {button('detach','따로 떼어 내기')}</>:!imported && !task.origin && button('folder','폴더로 만들기')}
    {task.do_time ? button('notify',task.notify_off?'알림 받기':'이 일은 알리지 않기')
      : task.parent_id && <button type="button" disabled>알림 <small>시간을 정하면 알려 드려요</small></button>}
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
  return <button type="button" disabled={r.disabled} data-dim={r.dim||undefined} aria-expanded={r.expanded} className={r.calm?m.calm:r.disabled&&r.sub?m.unavailable:undefined}
    data-v4-menu-row={r.key} {...r.attrs} onClick={r.onClick}>{body}</button>;
}

export function TaskMenuSheet({kind,title,badge,meta,detail,detailSub,lead,link,top,tiles,date,dateMore,rows,after,danger,foot,close,label='할 일 메뉴',anchor=null,escape=false,error}:{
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
  /** 메뉴 정리 1차 (12/10): the closable one-line band at the very bottom ('드문 일은 자세히 맨 아래로 옮겼어요'). */
  foot?:React.ReactNode;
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
    // A first child without a box of its own (a folder row's ⋮⋮ holder, display: contents) is not the place: the row is.
    const first=row.firstElementChild,at=first && first.getClientRects().length?first:row;
    const fit=()=>{const r=at.getBoundingClientRect(),col=(row.closest('[data-tu-pane]')??document.documentElement).getBoundingClientRect();
      const folder=row.closest('[data-v4-layout="pc"] [data-journey-open], [data-v4-layout="pc"] [data-v14-folder-detail]');
      setPlace(folder ? placePopover(r,col,window.innerHeight,el.scrollHeight,{maxWidth:240,preferBelow:true})
        : placePopover(r,col,window.innerHeight,el.scrollHeight,{maxWidth:240}));};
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
    {foot}
    {error}
  </section></div>;
}

/** The date chips: 오늘 · 내일 · 다음 주 · 날짜 고르기 (the menu's quick move). */
export function quickChips(pressed:Partial<Record<QuickWhen,boolean>>,pick:(q:QuickWhen)=>void,disabled:Partial<Record<QuickWhen,boolean>>={}):MenuDateSpec['chips']{
  return ([['today','오늘'],['tomorrow','내일'],['next-week','다음 주'],['pick','날짜 고르기']] as [QuickWhen,string][])
    .map(([key,label])=>({key,label,pressed:pressed[key],disabled:disabled[key],onClick:()=>pick(key)}));
}

/** What commits a subtask's own day and time (TaskActions: one command, a notice with 되돌리기). */
export type OwnTimeCommit=(make:()=>TuOp[],notice:{text:string;sub:string;undoText?:string})=>void;
/** '위를 따르기' (12/8 use check d5, "시간해제가 안되었음"): the subtask's own day and time go; it follows its task again. */
export function subFollowOps(store:Pick<TuStore,'getTask'>,id:string,today:string):TuOp[]{
  const cur=store.getTask(id);
  return cur && !cur.deleted_at && cur.parent_id && !followsParent(cur)?[followParentOp(cur,today)]:[];
}
/** Clear the current time only. A concurrent edit may have moved the line or made it follow its parent. */
export function clearSubTimeOps(store:Pick<TuStore,'getTask'>,id:string,today:string):TuOp[]{
  const cur=store.getTask(id);
  if(!cur || cur.deleted_at || !cur.parent_id || cur.do_unit!=='day' || !cur.do_date || !cur.do_time)return [];
  return [ownDateOp(cur,{do_unit:'day',do_date:cur.do_date,do_time:null},today)];
}
/**
 * 메뉴 2차 (MENU-PLAN-v2 7·36·53행, 12/11): a subtask's ⋯ has one '언제' group in place of 옮기기 + 시간 정하기 ('내일' was there
 * twice). First line: the day's free whole hours as the timetable shows them ('빈 14:00'), '시간 고르기' (every free half hour)
 * and, when this subtask has its own time, '시간 빼기' (the time goes, its own day stays). Second line: 오늘 · 내일 · 다음 주 ·
 * 날짜 고르기 (TaskActions gives it that day as its own) and, with its own day or time, '위 할 일 날짜 따르기' (back under its
 * task). A time chip and 시간 빼기 go through '따로 정하기' (ownDateOp); the task above stays where it is.
 */
function SubWhenGroup({store,task,today,commit,onPickDay,parentTitle,maxDay,times}:{store:TuStore;task:TuTask;today:string;commit:OwnTimeCommit;
  onPickDay:(day:string)=>void;parentTitle:string|null;maxDay?:string|null;
  /** false: no time line (a done or skipped one, or under the timetable's own '빈 시간에 놓기' row). */
  times:boolean}){
  const at=subPlaceOf(task,id=>store.getTask(id)),day=at?.do_unit==='day' && at.do_date && at.do_date>=today?at.do_date:today;
  const free=useFreeSlots(store,times?day:null,today,blockDurationMinutes(readTaskDuration(task.own_values)),task.id);
  const [open,setOpen]=useState(false),qid=useId(),ro=store.readOnly;
  const put=(d:string,time:string)=>commit(()=>{const cur=store.getTask(task.id);return cur && !cur.deleted_at && cur.parent_id?[ownDateOp(cur,{do_unit:'day',do_date:d,do_time:time},today)]:[];},
    {text:ownTimeText(task.title,d,time,today),sub:OWN_TIME_SUB});
  const chip=(min:number)=><button type="button" key={min} data-v4-sub-time={hm(min)} disabled={ro} onClick={()=>put(day,hm(min))}>빈 {hm(min)}</button>;
  // 시간 빼기: only a subtask with its own day and time (one that follows its task has no time of its own).
  const timed=!followsParent(task) && task.do_unit==='day' && !!task.do_date && !!task.do_time;
  const accountOn=(store.getSettings?.() as {notifications?:{timed?:unknown}}|undefined)?.notifications?.timed!==false;
  const own=!followsParent(task);
  const clearTime=()=>{
    const prevClock=task.do_time?.slice(0,5)??'';
    const hadAlarm=timed && accountOn && !task.notify_off && !!prevClock;
    const stayText=parentTitle?parentTitle+' 아래에 그대로 있어요.':'날짜는 그대로예요.';
    commit(()=>clearSubTimeOps(store,task.id,today),{
      text:(task.title.trim()||'제목 없음')+' 시간을 뺐어요.',
      sub:(hadAlarm?prevClock+' 알림도 껐어요. ':'')+stayText,
      ...(hadAlarm?{undoText:'되돌렸어요 · '+prevClock+' 알림도 다시 켰어요'}:{}),
    });
  };
  return <div data-v4-menu-group="date" data-v4-sub-when="">
    <div className={v4.qlabel} id={qid}>언제<span className={m.qnote}>이 하위만 따로 정해져요</span></div>
    {times && (!!free?.slots.length || !!free?.more.length || timed) && <div className={v4.qd} role="group" aria-labelledby={qid} data-v4-sub-time-group="">
      {free?.slots.map(chip)}
      {!!free?.more.length && <button type="button" data-v4-sub-time="pick" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>시간 고르기</button>}
      {timed && <button type="button" data-v4-sub-time="clear" disabled={ro} onClick={clearTime}>시간 빼기</button>}
    </div>}
    {times && open && free && <div className={m.subMore} role="group" aria-label="시간 고르기" data-v4-sub-time-more="">{free.more.map(chip)}</div>}
    <div className={m.calWrap} data-v4-sub-day-group="">
      <TwoWeekCalendar
        today={today}
        selectedDay={own && task.do_unit==='day'?task.do_date:null}
        allowPast={task.status!=='done'}
        maxDay={maxDay}
        disabled={ro}
        extraChips={!followsParent(task)?[{
          key:'follow',label:'위 할 일 날짜 따르기',disabled:ro,
          run:()=>commit(()=>subFollowOps(store,task.id,today),{text:'위 할 일의 날짜를 따라요',sub:'“'+task.title+'”'}),
        }]:undefined}
        onPickDay={onPickDay}
      />
    </div>
  </div>;
}

// 메뉴 정리 1차 (MENU-PLAN-v2, 12/10): the line ⋯ keeps the everyday actions; the rare ones (하는 중으로, 다른 할 일 아래로,
// 알리지 않기, 복사, 폴더로 만들기, Flow로 보내기, 끝난 뒤 할 일 잇기, 예전 글에서 보기) live at the bottom of 자세히, and
// 다른 날 이어 하기 · 여기까지 하고 끝내기 in the 기록하기 window. A one-line band says so for a week from the first time it shows.
const BAND_KEY='flowme.menu1.band',BAND_DAYS=7;
type BandState={first:number;closed?:true};
function readBand():BandState|null{try{const v=JSON.parse(localStorage.getItem(BAND_KEY)??'null');return v && typeof v.first==='number'?v:null;}catch{return null;}}
function writeBand(v:BandState){try{localStorage.setItem(BAND_KEY,JSON.stringify(v));}catch{/* private mode: shows again next time */}}
/** Whether the band shows now (and the first showing starts the week). Exported for tests. */
export function movedBandShown(now=Date.now()):boolean{
  if(typeof localStorage==='undefined')return false;
  const v=readBand();
  if(!v){writeBand({first:now});return true;}
  return !v.closed && now-v.first<BAND_DAYS*86_400_000;
}
export const MOVED_BAND_TEXT='드문 일은 자세히 맨 아래로 옮겼어요';
function MovedBand(){
  const [shown,setShown]=useState(false);
  useEffect(()=>{setShown(movedBandShown());},[]);
  if(!shown)return null;
  return <div className={m.band} data-v4-menu-band="" role="note"><span>{MOVED_BAND_TEXT}</span>
    <button type="button" aria-label="안내 닫기" onClick={()=>{const v=readBand();writeBand({first:v?.first??Date.now(),closed:true});setShown(false);}}>✕</button></div>;
}

export type LineMenuChoice=MenuAction|'done'|'below'|'detail'|'under'|'folderPick';
/** today-v4 preview menu for an ordinary task and a 하위 할 일 (묶음 5 skeleton). */
export function LineMenuV4({task,choose,when,pickDay,maxDay=null,close,today,dayLabel,anchor=null,pastNote,folderName=null,parentTitle=null,store,ownTime,inFolder=false}:{
  task:TuTask;choose:(action:LineMenuChoice)=>void;when:(quick:QuickWhen)=>void;
  /** r4-calendar-same-place: moves the task directly to any date picked on the 2-week/month calendar. */
  pickDay?:(day:string)=>void;maxDay?:string|null;close:()=>void;
  today:string;nextWeek?:string;dayLabel:string;
  /** V12-3: opened from the past view: a note and a link to 밀린 일 instead of the date row. */
  pastNote?:()=>void;
  /** Wide screens (V10-9): the row the menu belongs to; the menu opens beside it, inside its column. */
  anchor?:Element|null;
  /** The folder the task is in (폴더 바꾸기 shows it), and a 하위 할 일's task (하위 할 일 · …). */
  folderName?:string|null;parentTitle?:string|null;
  /** 오늘 화면 정리 2 — D5: with both, a 하위 할 일 gets '시간 정하기' (its own day and time; ownTime commits the ops). */
  store?:TuStore;ownTime?:OwnTimeCommit;
  /** G⑥ (12/8): opened from a folder page's row; '아래에 할 일 추가' then sits right under '하위 할 일 추가'. */
  inFolder?:boolean;
}){
  const root=!task.parent_id,done=task.status==='done',skipped=task.status==='skipped',flag=checkless(task);
  const tomorrow=new Date(today+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const tomorrowDay=tomorrow.toISOString().slice(0,10);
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
    {key:'skip',label:skipped?'다시 하기':'안 함',glyph:menuIcons.skip,pressed:skipped,onClick:go('skip')},
    {key:'memo',label:'메모',glyph:menuIcons.memo,onClick:go('memo')}];
  // 12/4 rule A (mockup subtask-rule-a-v2): a 하위 할 일 gets the same day chips; through TaskActions (transferTasks) a chip
  // gives it that date as its own and it stays under its task. A following one shows no chip pressed.
  const own=root || !followsParent(task);
  const handlePickDay=(d:string)=>{
    if(own && task.do_unit==='day' && task.do_date===d){close();return;}
    if(pickDay){pickDay(d);return;}
    if(d===today)when('today');
    else if(d===tomorrowDay)when('tomorrow');
    else when('pick');
  };
  // 메뉴 2차 + r4-calendar-same-place: both normal and subtask ⋯ menus show the shared 2-week calendar in place.
  const subWhen=!root && store && ownTime && !pastNote;
  const date:MenuDateSpec|React.ReactNode=pastNote
    ?<p className={v4.pastNote} data-v4-past-note="">날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={pastNote}>밀린 일 열기 ›</button></p>
    :subWhen?<SubWhenGroup store={store} task={task} today={today} commit={ownTime} onPickDay={handlePickDay} parentTitle={parentTitle} maxDay={maxDay} times={!top && !done && !skipped}/>
    :<div data-v4-menu-group="date">
      <div className={v4.qlabel}>{root?'날짜':'언제'}</div>
      <div className={m.calWrap}>
        <TwoWeekCalendar
          today={today}
          selectedDay={own && task.do_unit==='day'?task.do_date:null}
          allowPast={task.status!=='done'}
          maxDay={maxDay}
          onPickDay={handlePickDay}
        />
      </div>
    </div>;
  // calendar-v1 K2: a past day's write line already adds below, so its … menu leaves this out.
  const below:MenuRowSpec|null=pastNote?null:{key:'below',label:'아래에 할 일 추가',sub:'같은 단계에 새 줄이 생겨요',glyph:menuIcons.below,onClick:go('below')};
  // 다음 묶음 A①·G⑥ (12/8): '하위 할 일 추가' is the first row under the tiles; on a folder row '아래에 할 일 추가' right under it.
  const lead=menuList<MenuRowSpec>([{key:'child',label:'하위 할 일 추가',glyph:menuIcons.child,
    ...(root?{sub:'이 할 일 안에 작은 단계를 넣어요',onClick:go('child')}:{disabled:true,sub:'하위 할 일 안에는 단계를 더 넣을 수 없어요'})},
    inFolder&&below]);
  // 메뉴 정리 1차: 폴더 바꾸기 and (outside a folder page) 아래에 할 일 추가 stay; '아래에 할 일 추가' waits for the phone check
  // of the gap between lines before it goes too (개발 전 체크 1), on a 하위 할 일's menu as well. 메뉴 2차: a 하위 할 일's
  // '다른 할 일 아래로' and '따로 떼어 내기' are at the bottom of its 자세히 (already there), not here.
  const rows=menuList<MenuRowItem>([
    {key:'folder-pick',label:'폴더 바꾸기',glyph:menuIcons.move,
      ...(root?{em:folderName??'폴더 없음',onClick:go('folderPick')}:{disabled:true,sub:'위 할 일과 같은 폴더를 써요'})},
    !inFolder&&below,
  ]);
  return <TaskMenuSheet kind={root?'normal':'sub'} title={task.title} badge={badge} meta={meta} detail={go('detail')} lead={lead} top={top?.render(close)}
    tiles={tiles} date={date} rows={rows} danger={[{key:'delete',label:'지우기',glyph:menuIcons.trash,onClick:go('delete')}]}
    foot={root?<MovedBand/>:null} close={close} anchor={anchor}/>;
}
